#!/usr/bin/env node
// Shared WAS copy. Wakes a session when the user answers on the progress board.
// Prints one line per NEW line in <project>/.planning/prompts/USER-ANSWERS.md (written by progress-serve.js
// when the user clicks an option, a to-do action or types an answer), then keeps watching. Meant for the Monitor tool:
//   Monitor({ command: 'node ~/.claude/hooks/answers-watch.js', description: 'progress-board answers', timeout_ms: 1800000 })
// Re-arm it when it expires (every 30 min). Output per answer:
//   ANSWER KAS-D1: 14b — q: Fact check model for step 5 …
//   ANSWER KAS-A2: do it — q: Note5: remove gpu.lock …          (to-do actions: do it · I'll do it · later · drop)
//   MESSAGE to the owner: "…" — reply in .planning/prompts/OWNER-REPLIES.md   (the user wrote in the board's message box)
//   [--project <dir>] (default: cwd)   [--every <s>] (default 3)   [--from-start] (also print lines already there)
const fs = require('fs');
const path = require('path');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const ROOT = path.resolve(opt('--project', process.cwd()));
const FILE = path.join(ROOT, '.planning', 'prompts', 'USER-ANSWERS.md');
const EVERY = Number(opt('--every', 3)) * 1000;
const size = () => { try { return fs.statSync(FILE).size; } catch { return 0; } };
let pos = argv.includes('--from-start') ? 0 : size();
const LINE = /^- (\d{4}-\d\d-\d\d \d\d:\d\d) · ([\w.-]+) · (.*?) · (open|done[^·]*?)(?: · q: (.*?))?(?: · note: (.*))?$/;

function check() {
  const s = size();
  if (s < pos) pos = 0; // file replaced or trimmed: read it again
  if (s === pos) return;
  const fd = fs.openSync(FILE, 'r');
  const buf = Buffer.alloc(s - pos);
  fs.readSync(fd, buf, 0, buf.length, pos);
  fs.closeSync(fd);
  const text = buf.toString('utf8');
  const cut = text.lastIndexOf('\n') + 1; // only whole lines; a half-written one waits for the next check
  pos += Buffer.byteLength(text.slice(0, cut));
  for (const l of text.slice(0, cut).split(/\r?\n/)) {
    const m = LINE.exec(l);
    if (!m || m[4] !== 'open') continue;
    if (m[2] === 'MSG') { // the user wrote to the owner from the board
      console.log(`MESSAGE to the owner: "${m[6] || ''}" — reply in ONE line in .planning/prompts/OWNER-REPLIES.md [${m[1]}, ${path.basename(ROOT)}]`);
      continue;
    }
    const ans = m[3] === 'other' ? `other: "${m[6] || ''}"` : m[3] + (m[6] ? ` (note: ${m[6]})` : '');
    console.log(`ANSWER ${m[2]}: ${ans} — q: ${(m[5] || '').slice(0, 120)} [${m[1]}, ${path.basename(ROOT)}]`);
  }
}
console.error(`answers-watch: ${FILE} (from byte ${pos})`);
setInterval(check, EVERY);
check();
