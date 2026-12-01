#!/usr/bin/env node
// Shared WAS copy. OPTIONAL: the default local view is the single file from progress-page.js (no server).
// Live view of the Projects Progress board: http://127.0.0.1:7788 on this PC, http://<this PC>:7788 on the LAN (no passcode;
// see LAN access below). The only view where "Needs you" can be answered.
// Same data as the artifact (progress-snapshot.js collect()), read live; the page polls every 5 s. No model, no upload.
//   Start detached:  pwsh -File ~/.claude/progress-serve.ps1         (logs to ~/.claude/state/progress-serve.log)
//   Direct:          node ~/.claude/hooks/progress-serve.js [--port 7788] [--host 0.0.0.0] [--config <file>]
//   Endpoints:       / and /v2 (board; POST /api/answer records a click)  /v1 (old page)   /api/data  (JSON {projects, phases, board, snapshot_at, hash, took_ms})   /health
const http = require('http');
const snap = require('./progress-snapshot.js');
let v2 = require('./progress-v2.js'); // /v2 page + /api/v2 (needs, blockers, stale flags, live sessions)
// Hot reload: when progress-v2.js changes on disk it is re-required, and /api/v2 carries a build id
// (page file mtime + server start) so open browsers reload themselves after any board update.
const V2_FILE = require.resolve('./progress-v2.js'), SERVE_START = Date.now();
let v2m = 0; try { v2m = require('fs').statSync(V2_FILE).mtimeMs; } catch {}
function freshV2() {
  try {
    const m = require('fs').statSync(V2_FILE).mtimeMs;
    if (m !== v2m) { delete require.cache[V2_FILE]; v2 = require('./progress-v2.js'); v2m = m; }
  } catch (e) { console.error('v2 reload failed, keeping the old page:', e.message); }
  return v2;
}
const buildId = () => Math.round(v2m) + '-' + SERVE_START;

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(opt('--port', process.env.PROGRESS_PORT || 7788));
const CONFIG = opt('--config', snap.CONFIG);
const TTL = 4000; // one collect (~1 s of git calls) serves every request within 4 s
// git fetch every repo now and every 5 min (async), so repos worked on another PC show their upstream state
const fetchNow = () => { try { snap.fetchAll(snap.loadConfig(CONFIG)); } catch { /* bad config: page shows it */ } };
fetchNow(); setInterval(fetchNow, 5 * 60 * 1000);

let cache = null, cacheAt = 0, busy = null;
async function data() {
  if (cache && Date.now() - cacheAt < TTL) return cache;
  if (busy) return busy;
  busy = new Promise((resolve) => setImmediate(() => {
    const t = Date.now();
    try {
      const cfg = snap.loadConfig(CONFIG); // re-read so config edits apply without a restart
      cache = { ...snap.collect(cfg), board_url: cfg.board || null, took_ms: Date.now() - t, error: null };
    } catch (e) {
      cache = { ...(cache || { projects: [], phases: [], board: [] }), error: String(e.message || e) };
    }
    cacheAt = Date.now(); busy = null; resolve(cache);
  }));
  return busy;
}

// POST /api/answer {code, id, q, choice, note}: a click on a "Needs you" option. Appends one line to
// <project>/.planning/prompts/USER-ANSWERS.md (progress-v2.js answer()). Only from this server's own page:
// same-origin Origin header + the token baked into the served page, so another site cannot post.
// The token is kept in ~/.claude/state/progress-token so a server restart does not break pages already open.
const crypto = require('crypto');
const TOKEN = (() => {
  const f = require('path').join(require('os').homedir(), '.claude', 'state', 'progress-token');
  try { const t = require('fs').readFileSync(f, 'utf8').trim(); if (/^[0-9a-f]{32}$/.test(t)) return t; } catch {}
  const t = crypto.randomBytes(16).toString('hex');
  try { require('fs').mkdirSync(require('path').dirname(f), { recursive: true }); require('fs').writeFileSync(f, t); } catch {}
  return t;
})();
function answer(req, res) {
  const out = (code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (req.method !== 'POST') return out(405, { error: 'POST only' });
  if ((req.headers.origin || '') !== 'http://' + req.headers.host || req.headers['x-answer-token'] !== TOKEN) return out(403, { error: 'reload the page (token or origin mismatch)' });
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 8192) req.destroy(); });
  req.on('end', () => {
    try {
      const a = JSON.parse(body);
      const r = v2.answer(snap.loadConfig(CONFIG), a);
      console.log(`${new Date().toISOString()} answer ${a.code} ${a.id}: ${String(a.choice).slice(0, 60)} -> ${r.file}`);
      out(200, { ok: true, at: r.at });
    } catch (e) { out(400, { error: String(e.message || e) }); }
  });
}

// LAN access: open to anyone on the LAN at http://<this PC>:7788 (no passcode, by the user's choice).
// Only Host names of this PC are served, so a web page elsewhere cannot reach the board through DNS rebinding.
const os = require('os');
// Read per request: IPs change (Wi-Fi/DHCP after start), and LAN names come as dcs4, dcs4.local or dcs4.<dns suffix>.
const okHost = (host) => {
  const me = os.hostname().toLowerCase();
  if (['localhost', '127.0.0.1', '[::1]', me].includes(host) || host.startsWith(me + '.')) return true;
  return Object.values(os.networkInterfaces()).flat().some((i) => i && i.family === 'IPv4' && i.address === host);
};

const server = http.createServer(async (req, res) => {
  const url = (req.url || '/').split('?')[0];
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  if (!okHost(host)) { res.writeHead(421, { 'content-type': 'text/plain' }); return res.end('unknown host'); }
  if (url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
  try {
    if (url === '/api/data') {
      const d = await data();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(d));
    }
    if (url === '/api/v2') {
      const d = await data();
      const cfg = snap.loadConfig(CONFIG);
      const out = freshV2().enrich(cfg, JSON.parse(JSON.stringify(d)));
      out.build = buildId();
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(out));
    }
    if (url === '/api/answer') return answer(req, res);
    if (url === '/' || url === '/index.html' || url === '/v2') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(freshV2().PAGE.replace('<script>', `<script>window.ANSWER_TOKEN = ${JSON.stringify(TOKEN)};</script>\n<script>`));
    }
    if (url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('ok'); }
    if (url === '/v1') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(PAGE);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    res.writeHead(500, { 'content-type': 'text/plain' }); res.end(String(e));
  }
});
server.on('error', (e) => { console.error(`${new Date().toISOString()} ${e.code === 'EADDRINUSE' ? `port ${PORT} in use (already running?)` : e.message}`); process.exit(1); });
const HOST = opt('--host', '0.0.0.0'); // 0.0.0.0 = LAN too (no passcode); --host 127.0.0.1 = this PC only
server.listen(PORT, HOST, () => console.log(`${new Date().toISOString()} progress board live at http://127.0.0.1:${PORT} and http://${os.hostname().toLowerCase()}:${PORT} (listen ${HOST}, config ${CONFIG})`));

const PAGE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Projects Progress (live)</title>
<style>
:root { --bg:#faf9f5; --panel:#fff; --fg:#1f1e1d; --muted:#6b6a66; --line:#e5e3dc; --ok:#2f7d4f; --bad:#b3261e; --warn:#c77d05; --run:#3b6fd4; --mute:#b8b5ad; --grid:#eeece6; }
@media (prefers-color-scheme: dark) { :root { --bg:#1f1e1d; --panel:#2a2927; --fg:#ecebe7; --muted:#a3a19b; --line:#3d3b38; --ok:#5fb37f; --bad:#ef6b62; --warn:#e7a33b; --run:#7ea4f0; --mute:#5c5a55; --grid:#34322f; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
.wrap { max-width: 1280px; margin: 0 auto; padding: 16px; display: grid; gap: 18px; }
h1 { font: 400 26px Georgia, serif; margin: 0; } h2 { font-size: 16px; font-weight: 600; margin: 0 0 8px; }
.meta { color: var(--muted); font-size: 12px; }
.live { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--ok); margin-right: 6px; vertical-align: middle; }
.live.err { background: var(--bad); }
.tabs { display: flex; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--line); }
.tab { font: inherit; background: none; border: 0; border-bottom: 2px solid transparent; padding: 6px 10px; color: var(--muted); cursor: pointer; }
.tab.on { color: var(--fg); border-bottom-color: var(--fg); font-weight: 600; }
.dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--bad); margin-left: 5px; vertical-align: middle; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px; min-width: 0; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
.proj { cursor: pointer; display: grid; gap: 4px; align-content: start; } .proj:hover { border-color: var(--run); }
.head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.code { font: 400 24px Georgia, serif; }
.sub { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.needs { color: var(--bad); overflow-wrap: anywhere; }
.chip { font-size: 12px; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); white-space: nowrap; }
.chip.active, .chip.running { color: var(--fg); border-color: var(--run); } .chip.needs { color: var(--bad); border-color: var(--bad); }
.bar { height: 8px; background: var(--grid); border-radius: 4px; overflow: hidden; } .bar > i { display: block; height: 100%; border-radius: 4px; background: var(--run); }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
.facts div span:first-child { display: block; color: var(--muted); font-size: 12px; } .facts div span:last-child { overflow-wrap: anywhere; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-weight: 500; font-size: 12px; } td.n { text-align: right; font-variant-numeric: tabular-nums; } td.w { min-width: 220px; overflow-wrap: anywhere; }
.gantt { display: grid; gap: 3px; }
.grow { display: grid; grid-template-columns: minmax(90px, 230px) 1fr; gap: 8px; align-items: center; font-size: 12px; }
.glbl { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gtrack { position: relative; height: 14px; background: var(--grid); border-radius: 3px; }
.gbar { position: absolute; top: 2px; bottom: 2px; border-radius: 3px; min-width: 3px; }
.gnow { position: absolute; top: -2px; bottom: -2px; width: 2px; background: var(--warn); }
.empty { color: var(--muted); }
[hidden] { display: none !important; }
</style></head>
<body><div class="wrap">
<nav class="tabs" id="tabs"></nav>
<section id="overview">
  <h1>Projects progress <span class="meta">(live on this PC)</span></h1>
  <p class="meta"><span class="live" id="live"></span><span id="status">loading…</span></p>
  <div class="grid" id="cards"></div>
  <div class="card" style="margin-top:18px"><h2>Phase timeline, last 90 days</h2><div class="gantt" id="gantt"></div></div>
  <div class="card" style="margin-top:18px"><h2>Open phases</h2><div class="scroll"><table><thead><tr><th>Project</th><th>Phase</th><th>Name</th><th>State</th><th>Plans done</th><th>Plans</th></tr></thead><tbody id="open"></tbody></table></div></div>
</section>
<section id="project" hidden>
  <h1 id="ptitle"></h1>
  <p class="meta"><span class="live" id="live2"></span><span id="psub"></span></p>
  <div class="card"><h2>Status</h2><div class="facts" id="pfacts"></div></div>
  <div class="card" style="margin-top:18px"><h2>Phase timeline, last 90 days</h2><div class="gantt" id="pgantt"></div></div>
  <div class="card" style="margin-top:18px"><h2>Roadmap phases</h2><div class="scroll"><table><thead><tr><th>Phase</th><th>Name</th><th>State</th><th>Plans done</th><th>Plans</th><th>First commit</th><th>Last commit</th></tr></thead><tbody id="pphases"></tbody></table></div></div>
  <div class="card" style="margin-top:18px"><h2>Plan steps (PLAN.md)</h2><div class="scroll"><table><thead><tr><th>#</th><th>Step</th><th>Status</th><th>Done on</th><th>Commit</th><th>Done when</th></tr></thead><tbody id="pplan"></tbody></table></div></div>
  <div class="card" style="margin-top:18px"><h2>Supervisor board: lanes</h2><div class="scroll"><table><thead><tr><th>Lane / job</th><th>State</th><th>Heartbeat</th><th>Details</th></tr></thead><tbody id="planes"></tbody></table></div></div>
  <div class="card" style="margin-top:18px"><h2>Supervisor board: run timeline</h2><div class="scroll"><table><thead><tr><th>Task</th><th>Lane</th><th>Start</th><th>End</th><th>State</th></tr></thead><tbody id="ptimeline"></tbody></table></div></div>
  <div class="card" style="margin-top:18px"><h2>Recent commits</h2><div class="scroll"><table><thead><tr><th>When</th><th>Commit</th><th>Message</th></tr></thead><tbody id="pcommits"></tbody></table></div></div>
</section>
</div>
<script>
let D = null, tab = decodeURIComponent(location.hash.slice(1));
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
const when = (s) => { if (!s) return '—'; const d = new Date(s); return isNaN(d) ? s : d.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const ord = (a, b) => Number(a.order) - Number(b.order);
function rowsInto(tb, rows, cols, cells, numCols = [], wrapFrom = 99, empty = '—') {
  if (!rows.length) { const tr = el('tr'); const td = el('td', 'empty', empty); td.colSpan = cols; tr.append(td); tb.replaceChildren(tr); return; }
  tb.replaceChildren(...rows.map((d) => { const tr = el('tr'); cells(d).forEach((t, i) => tr.append(el('td', numCols.includes(i) ? 'n' : i >= wrapFrom ? 'w' : '', t ?? ''))); return tr; }));
}
function gantt(box, rows, label) {
  const now = Date.now(), lo = now - 90 * 86400000;
  rows = rows.map((d) => ({ ...d, s: Date.parse(d.start), e: Date.parse(d.end) })).filter((d) => d.s && d.e && d.e >= lo).sort(ord);
  if (!rows.length) { box.replaceChildren(el('p', 'empty', 'No phase work in the last 90 days.')); return; }
  const min = Math.max(lo, Math.min(...rows.map((d) => d.s))), span = Math.max(1, now - min);
  const pc = (t) => ((Math.max(t, min) - min) / span) * 100;
  const color = { done: 'var(--ok)', running: 'var(--run)' };
  box.replaceChildren(...rows.map((d) => {
    const r = el('div', 'grow'); const l = el('div', 'glbl', label(d)); l.title = label(d);
    const tr = el('div', 'gtrack'); const b = el('i', 'gbar');
    b.style.left = pc(d.s) + '%'; b.style.width = Math.max(0.5, pc(d.e) - pc(d.s)) + '%'; b.style.background = color[d.state] || 'var(--mute)';
    b.title = d.project + ' ' + d.num + ': ' + d.name + '\n' + when(d.start) + ' → ' + when(d.end) + ' · ' + d.state;
    const n = el('i', 'gnow'); n.style.left = 'calc(100% - 2px)';
    tr.append(b, n); r.append(l, tr); return r;
  }));
}
function show(code) { tab = code || ''; history.replaceState(null, '', tab ? '#' + tab : location.pathname); render(); }
function render() {
  if (!D) return;
  const P = D.projects.slice().sort(ord);
  if (tab && !P.some((p) => p.code === tab)) tab = '';
  const mkTab = (v, t, dot) => { const b = el('button', 'tab' + (v === tab ? ' on' : ''), t); if (dot) b.append(el('i', 'dot')); b.onclick = () => show(v); return b; };
  $('tabs').replaceChildren(mkTab('', 'Dashboard'), ...P.map((p) => mkTab(p.code, p.code, !!p.needs)));
  $('overview').hidden = !!tab; $('project').hidden = !tab;
  const st = (D.error ? 'Error: ' + D.error + ' · showing last data · ' : '') + 'Read ' + when(D.snapshot_at) + ' in ' + D.took_ms + ' ms · refreshes every 5 s' + (D.board_url ? ' · remote copy: ' + D.board_url : '');
  $('status').textContent = st; $('psub').textContent = st;
  $('live').className = $('live2').className = 'live' + (D.error ? ' err' : '');
  if (!tab) {
    $('cards').replaceChildren(...P.map((p) => {
      const c = el('div', 'card proj'); c.onclick = () => show(p.code);
      const h = el('div', 'head'); const t = el('div'); t.append(el('div', 'code', p.code), el('div', 'sub', p.name)); if (p.plan) t.append(el('span', 'chip' + (p.plan === 'no plan' ? ' needs' : ''), p.plan));
      h.append(t, el('span', 'chip ' + (p.status === 'needs you' ? 'needs' : p.status), p.status)); c.append(h);
      if (p.needs) c.append(el('div', 'needs', 'Needs you: ' + p.needs));
      if (p.phase) c.append(el('div', '', [p.milestone, 'Phase ' + p.phase + ': ' + (p.phase_name || '')].filter(Boolean).join(' · ')));
      if (p.pct != null) { const b = el('div', 'bar'); const i = el('i'); i.style.width = Math.min(100, p.pct) + '%'; if (p.pct >= 100) i.style.background = 'var(--ok)'; b.append(i); c.append(b, el('div', 'sub', p.plans_done + ' of ' + p.plans_total + ' plans in the milestone')); }
      if (p.plan_step) { c.append(el('div', '', 'Plan step ' + p.plan_step + ' (' + p.plan_step_state + ')')); const b = el('div', 'bar'); const i = el('i'); i.style.width = Math.min(100, p.plan_pct) + '%'; if (p.plan_pct >= 100) i.style.background = 'var(--ok)'; b.append(i); c.append(b, el('div', 'sub', p.plan_steps_done + ' of ' + p.plan_steps_total + ' plan steps done')); }
      if (p.run_title) c.append(el('div', '', 'Run: ' + p.run_title));
      if (p.run_state) c.append(el('div', 'sub', p.run_state));
      if (p.status === 'missing') { c.append(el('div', 'sub', 'Repo folder not found.')); return c; }
      c.append(el('div', 'sub', 'Last commit ' + when(p.last_commit) + ': ' + (p.last_commit_msg || '')), el('div', 'sub', p.commits_7d + ' commits in 7 days · ' + p.dirty + ' uncommitted files'));
      return c;
    }));
    gantt($('gantt'), D.phases, (d) => d.project + ' ' + d.num + ' ' + d.name);
    rowsInto($('open'), D.phases.filter((d) => d.state === 'running' || d.state === 'planned').sort(ord), 6, (d) => [d.project, d.num, d.name, d.state, d.plans_done, d.plans], [4, 5], 99, 'No open phases.');
    return;
  }
  const p = P.find((x) => x.code === tab);
  $('ptitle').textContent = p.code + ' · ' + p.name;
  const facts = [['Needs you', p.needs || 'Nothing'], ['Plan', p.plan === 'no plan' ? 'no plan: add a PLAN.md with a Status column (plan-lite) or use GSD' : p.plan], ['Status', p.status], ['Milestone', p.milestone],
    ['Current phase', p.phase ? p.phase + ': ' + (p.phase_name || '') + ' (' + (p.gsd_status || '') + ')' : ''],
    ['Plans done in the milestone', p.pct != null ? p.plans_done + ' of ' + p.plans_total + ' (' + p.pct + '%)' : ''],
    ['Phases done', p.phases_total ? p.phases_done + ' of ' + p.phases_total : ''], ['Last step', p.next],
    ['Plan step', p.plan_step ? p.plan_step + ' (' + p.plan_step_state + ')' : ''], ['Step done when', p.plan_done_when],
    ['Plan steps done', p.plan_steps_total ? p.plan_steps_done + ' of ' + p.plan_steps_total + ' (' + p.plan_pct + '%)' : ''],
    ['Run', p.run_title], ['Run state', p.run_state], ['Last progress line', p.run_last], ['Budget', p.run_budget],
    ['Supervisor board updated', p.board_updated], ['Last commit', p.last_commit ? when(p.last_commit) + ': ' + (p.last_commit_msg || '') : ''],
    ['Commits in 7 days', p.commits_7d], ['Uncommitted files', p.dirty], ['Branch', p.branch]].filter((f) => f[1] !== '' && f[1] != null);
  $('pfacts').replaceChildren(...facts.map(([k, v]) => { const d = el('div'); const b = el('span', (k === 'Needs you' && p.needs) || (k === 'Plan' && p.plan === 'no plan') ? 'needs' : '', v); d.append(el('span', '', k), b); return d; }));
  const ph = D.phases.filter((d) => d.project === tab);
  gantt($('pgantt'), ph, (d) => d.num + ' ' + d.name);
  rowsInto($('pphases'), ph.slice().sort((a, b) => ord(b, a)), 7, (d) => [d.num, d.name, d.state, d.plans_done, d.plans, when(d.start), when(d.end)], [3, 4], 99, 'This project has no GSD roadmap.');
  const B = (s) => D.board.filter((d) => d.project === tab && d.section === s).sort(ord);
  rowsInto($('pplan'), B('plan'), 6, (d) => [d.num, d.name, d.state, d.start, d.lane, d.end], [], 5, 'No PLAN.md with a Status column.');
  rowsInto($('planes'), B('lanes'), 4, (d) => [d.name, d.state, d.heartbeat, d.detail], [], 1, 'No supervisor board in this repo.');
  rowsInto($('ptimeline'), B('timeline'), 5, (d) => [d.name, d.lane, d.start, d.end, d.state], [], 4, 'The supervisor board has no timeline.');
  rowsInto($('pcommits'), B('commits'), 3, (d) => [when(d.start), d.lane, d.name], [], 2, 'No commits.');
}
async function poll() {
  try { const r = await fetch('/api/data', { cache: 'no-store' }); D = await r.json(); }
  catch (e) { if (D) D.error = 'server not reachable'; }
  render();
}
window.addEventListener('hashchange', () => { tab = decodeURIComponent(location.hash.slice(1)); render(); });
poll(); setInterval(poll, 5000);
</script></body></html>`;
