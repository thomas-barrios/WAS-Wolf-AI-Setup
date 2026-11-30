#!/usr/bin/env node
// Shared WAS copy. Writes the Projects Progress v2 board as ONE self-contained HTML file (data baked in, no server):
//   ~/.claude/state/progress.html   (open it in a browser; it reloads itself every 60 s and shows what the file holds)
// Same data as /v2 of progress-serve.js: progress-snapshot.js collect() + progress-v2.js enrich(). No model, no upload.
//   node ~/.claude/hooks/progress-page.js [--out <file>] [--config <file>] [--every <min>]
//   Kept fresh by the scheduled task "WAS-Progress-Page" (pwsh -File ~/.claude/progress-page.ps1 -Install).
// git fetch runs at most every 5 min (stamp next to the output), so repos worked on another PC show their upstream state.
const fs = require('fs');
const path = require('path');
const os = require('os');
const snap = require('./progress-snapshot.js');
const v2 = require('./progress-v2.js');

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const OUT = opt('--out', path.join(os.homedir(), '.claude', 'state', 'progress.html'));
const EVERY = Number(opt('--every', 2));
const STAMP = OUT + '.fetch';

let cfg, data;
const t = Date.now();
try {
  cfg = snap.loadConfig(opt('--config', snap.CONFIG));
  let last = 0; try { last = fs.statSync(STAMP).mtimeMs; } catch { /* first run */ }
  if (!argv.includes('--no-fetch') && Date.now() - last > 5 * 60e3) {
    snap.fetchAll(cfg, { sync: true });
    fs.mkdirSync(path.dirname(STAMP), { recursive: true }); fs.writeFileSync(STAMP, new Date().toISOString());
  }
  data = { ...snap.collect(cfg), board_url: cfg.board || null, error: null };
  data = v2.enrich(cfg, data);
} catch (e) {
  data = { projects: [], phases: [], board: [], snapshot_at: null, error: String(e.message || e) };
}
data.took_ms = Date.now() - t;
data.every_min = EVERY;

// JSON inside <script>: escape "<" so "</script>" in any repo text cannot end the block
const json = JSON.stringify(data).replace(/</g, String.fromCharCode(92) + 'u003c'); // = backslash-u003c
const html = v2.PAGE.replace('<script>', `<script>window.PROGRESS_DATA = ${json};</script>\n<script>`);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT + '.tmp', html); fs.renameSync(OUT + '.tmp', OUT); // atomic: a reload never sees half a file
const line = `${new Date().toISOString()} wrote ${OUT} (${(html.length / 1024).toFixed(0)} KB, ${data.took_ms} ms${data.error ? ', error: ' + data.error : ''})`;
console.log(line);
const LOG = opt('--log', null); // the scheduled task logs here (no shell redirection under conhost --headless)
if (LOG) { try { fs.appendFileSync(LOG, line + String.fromCharCode(10)); } catch { /* log is best effort */ } }
