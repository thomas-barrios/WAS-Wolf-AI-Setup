// Shared WAS copy. Projects Progress v2 (local): served by progress-serve.js at /v2, data at /api/v2.
// enrich(cfg, data) adds, per project, what the v2 page needs on top of progress-snapshot.js collect():
//   x.needs[]     every item under "## Needs the user" in .planning/prompts/SUPERVISOR-STATUS.md
//   x.blockers[]  lanes whose state starts with blocked / waiting on, a non-empty "Blocker" column, PLAN.md steps marked blocked,
//                 GSD STATE status "blocked"
//   x.stale[]     reasons the data may be out of date (status file > 90 min with an open run, GSD STATE
//                 "executing" at 100 % or with no commits for 14 days, running lane heartbeat > 60 min)
//   x.sessions[]  live Claude sessions named <PRJ>-* (~/.claude/sessions/<pid>.json): name, status, where,
//                 + lane, now (handoff "Now:" / handoff state / board lane state), now_src, wait, stale
//   x.board_age_min  minutes since the status file's "updated" time
// Reads only. No model, no upload.
const fs = require('fs');
const path = require('path');
const os = require('os');

const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const clean = (t) => String(t || '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').trim();
const EMPTY = /^(nothing|none|n\/a|—|-|–)?\.?$/i;

function parseLocal(s) { // "2026-11-30 15:20" or "2026-11-30T15:20" → Date (local)
  const m = /(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(s || '');
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : null;
}
function hhmmToday(s, now) { // "14:53" → Date today (yesterday if that would be > 1 h in the future)
  const m = /^(\d{1,2}):(\d{2})$/.exec((s || '').trim());
  if (!m) return null;
  const d = new Date(now); d.setHours(+m[1], +m[2], 0, 0);
  if (d - now > 3600e3) d.setDate(d.getDate() - 1);
  return d;
}

function liveSessions() {
  const dir = path.join(os.homedir(), '.claude', 'sessions');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    let s; try { s = JSON.parse(read(path.join(dir, f))); } catch { continue; }
    if (!s || !s.pid || !s.name) continue;
    try { process.kill(s.pid, 0); } catch (e) { if (e.code !== 'EPERM') continue; }
    out.push({ name: s.name, sessionId: s.sessionId || '', status: s.status || '', where: s.entrypoint === 'cli' ? 'terminal' : /vscode/.test(s.entrypoint || '') ? 'VS Code' : (s.entrypoint || ''), cwd: s.cwd || '' });
  }
  return out;
}

function enrich(cfg, data) {
  const now = new Date();
  const sessions = liveSessions();
  const rowsBy = (code, section) => data.board.filter((r) => r.project === code && r.section === section);
  for (const p of data.projects) {
    const cp = cfg.projects.find((x) => x.code === p.code) || {};
    const root = cp.dir ? (path.isAbsolute(cp.dir) ? cp.dir : path.join(cfg.root || 'C:\\Projects', cp.dir)) : null;
    const x = { needs: [], blockers: [], stale: [], sessions: [], msgs: [], replies: [], board_age_min: null };
    const txt = root ? read(path.join(root, '.planning', 'prompts', 'SUPERVISOR-STATUS.md')) : null;
    const upd = parseLocal(p.board_updated);
    if (upd) x.board_age_min = Math.round((now - upd) / 60000);
    const runOpen = p.run_state && !/\b(done|closed|finished|complete[d]?)\b/i.test(p.run_state);

    if (txt) x.needs = parseNeeds(txt, p.board_updated || '');
    const answers = root ? readAnswers(root) : [];
    for (const n of x.needs) n.answer = answers.filter((a) => a.id === n.id).pop() || null; // the latest answer wins
    // messages the user wrote to the owner (USER-ANSWERS id MSG) and the owner's replies (OWNER-REPLIES.md)
    x.msgs = answers.filter((a) => a.id === 'MSG').slice(-10).map((a) => ({ at: a.at, text: a.note }));
    x.replies = root ? readReplies(root).slice(-10) : [];
    // The snapshot sets status "needs you" when the section has ANY text (notes, answered items too). The Project
    // column shows activity only; needs / blocked live in their own column. Recompute activity here.
    if (p.status === 'needs you') {
      const idleDays = p.last_commit ? (now - parseLocal(p.last_commit)) / 86400e3 : 999;
      const act = idleDays <= 2 ? 'active' : idleDays <= 14 ? 'quiet' : 'idle';
      p.status = (/running/i.test(p.run_state || '') || p.gsd_status === 'executing') && idleDays <= 2 ? 'running' : act;
    }
    for (const r of rowsBy(p.code, 'lanes')) {
      const who = (r.name || '').split('·')[0].replace(/\(.*?\)/g, '').trim();
      const bm = /Blocker[^:]*:\s*([^·]+)/i.exec(r.detail || '');
      // "Blocker → who, next step" columns: only the part before "→" is the blocker ("— → next step" = none),
      // and a done / closed / idle lane's column holds notes, not blockers.
      const btxt = bm ? bm[1].split('→')[0].trim() : '';
      const laneDone = /^\s*(done|closed|idle)\b/i.test(r.state || '');
      if (bm && btxt && !EMPTY.test(btxt) && !/^none\b/i.test(btxt) && !laneDone) x.blockers.push({ who, text: clean(bm[1]).slice(0, 200) });
      // Only a lane whose state IS blocked counts; "blocked" mentioned inside a done lane's notes (a test
      // deferred to the final audit, a tester's summary) is not a blocker.
      else if (/^\s*(blocked|stuck|waiting on|waits for)\b/i.test(r.state || '')) {
        x.blockers.push({ who, text: clean(r.state).slice(0, 200) });
      }
      const hb = hhmmToday(r.heartbeat, now);
      if (hb && /\b(running|doing|working|in progress|transcrib|queue)\b/i.test(r.state || '') && !/^(done|closed)\b/i.test(r.state || '') && now - hb > 60 * 60e3) {
        x.stale.push(`${who}: heartbeat ${r.heartbeat} (${Math.round((now - hb) / 60000)} min ago) while running`);
      }
    }
    for (const s of rowsBy(p.code, 'plan')) if (s.state === 'blocked') x.blockers.push({ who: `step ${s.num}`, text: s.name });
    if (/block/i.test(p.gsd_status || '')) x.blockers.push({ who: 'GSD', text: p.next || 'STATE status: blocked' });

    if (upd && runOpen && x.board_age_min > 90) x.stale.push(`status file updated ${p.board_updated} (${fmtAge(x.board_age_min)} ago) while the run is open`);
    if (upd && x.needs.length && x.board_age_min > 90) x.needs.forEach((n) => { n.stale = true; });
    if (p.kind && p.kind.startsWith('gsd') && /exec/i.test(p.gsd_status || '')) {
      if (p.pct === 100) x.stale.push('GSD STATE says executing at 100 %: close the phase or milestone');
      const idle = p.last_commit ? (now - parseLocal(p.last_commit)) / 86400e3 : 999;
      if (idle > 14) x.stale.push(`GSD STATE says executing, but no commits for ${Math.round(idle)} days`);
    }
    x.sessions = sessions.filter((s) => s.name.toUpperCase().startsWith(`${p.code.toUpperCase()}-`))
      .map((s) => ({ ...s, ...sessionNow(s, p.code, root, rowsBy(p.code, 'lanes'), x.stale) }))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    p.x = x;
  }
  return data;
}
const rank = (n) => (/-owner-/i.test(n) ? 0 : /-supervisor-/i.test(n) ? 1 : 2);

// "## Needs the user" → [{ id, text, options[{ label, desc, def }], since }]. Format (agents/supervisor.md § Status board):
//   - [KAS-D1] <question, one line, evidence path>
//     - keep (default): 32b check + guard, step 5 ends 12-01 ~10:00
//     - 14b: qwen3:14b check + guard, ends tonight ~21:30
// Older prose items with "Option <label> (default): <text>." inline are split the same way. No options = an action
// item (the page offers "Done" / "Other"). The id is the [tag], else a hash of the question, so it survives reorders.
function parseNeeds(txt, since) {
  // to the next "## " or the end of the FILE ("$" with /m stopped at the first line end: only one need was ever read)
  const sec = /^## Needs the user[ \t]*\r?\n([\s\S]*?)(?=\r?\n## |(?![\s\S]))/m.exec(txt);
  if (!sec) return [];
  const out = [];
  for (const l of sec[1].split(/\r?\n/)) {
    const m = /^(\s*)(?:[-*]|\d+\.)\s+(.*)$/.exec(l);
    if (!m) continue;
    const t = clean(m[2]);
    if (m[1].length >= 2 && out.length) { // nested bullet = an option of the item above
      const o = /^(.+?)(\s*\(default\))?\s*:\s*(.*)$/i.exec(t) || [null, t, '', ''];
      out[out.length - 1].options.push({ label: o[1].trim().slice(0, 40), desc: o[3].trim().slice(0, 200), def: !!o[2] });
      continue;
    }
    if (!t || EMPTY.test(t) || /^(nothing|none)\b/i.test(t)) continue;
    const tag = /^\[([\w.-]{1,40})\]\s*/.exec(t);
    let text = tag ? t.slice(tag[0].length) : t;
    const options = [];
    const inl = text.split(/\s(?=Option\s+[^:]{1,30}:)/);
    if (inl.length > 1) {
      text = inl.shift().trim();
      for (const s of inl) {
        const o = /^Option\s+(.+?)(\s*\(default\))?\s*:\s*(.*)$/i.exec(s.trim());
        if (o) options.push({ label: o[1].trim().slice(0, 40), desc: o[3].trim().replace(/\.$/, '').slice(0, 300), def: !!o[2] });
      }
    }
    const id = tag ? tag[1] : 'n' + require('crypto').createHash('sha1').update(text.slice(0, 80)).digest('hex').slice(0, 6);
    // kind: decision (has options) · todo (something to do, no options) · note (FYI / decided / closed: no buttons, not counted)
    const info = /^(FYI|Info|Note|Decided|Decisions in force|Closed|Done|Alerts?)\b/i.test(text);
    let kind = info ? 'note' : 'todo'; // becomes 'decision' below once nested option bullets are read
    // title: "<title> — <detail>" as the supervisor writes it; else the first clause, cut at a sentence / colon / dash
    const dm = /^(.{8,80}?)\s+[—–]\s+/.exec(text) || /^(.{15,80}?)(?:[:.;]\s|\s\(|\s-\s|\s→\s)/.exec(text);
    const title = (dm ? dm[1] : text).replace(/^(optional, any time|your call|fyi)\s*[:,]\s*/i, '').slice(0, 80);
    out.push({ id, text: text.slice(0, 600), title, options, since, kind, info });
  }
  for (const n of out) if (n.options.length) n.kind = 'decision';
  return out;
}

// .planning/prompts/USER-ANSWERS.md: append-only, one line per click on the board, read by supervisor / owner:
//   - 2026-11-30 22:10 · KAS-D1 · keep · open · q: Speed vs. check quality … · note: <free text>
// The run marks a line done by replacing "open" with "done <sha or HH:MM>". run-watch.js flags open lines (ANSWER).
const ANSWERS = (root) => path.join(root, '.planning', 'prompts', 'USER-ANSWERS.md');
function readAnswers(root) {
  const t = read(ANSWERS(root));
  if (!t) return [];
  return t.split(/\r?\n/).map((l) => /^- (\d{4}-\d\d-\d\d \d\d:\d\d) · ([\w.-]+) · (.*?) · (open|done[^·]*?)(?: · q: (.*?))?(?: · note: (.*))?$/.exec(l))
    .filter(Boolean).map((m) => ({ at: m[1], id: m[2], choice: m[3], open: m[4] === 'open', state: m[4].trim(), note: m[6] || '' }));
}
// .planning/prompts/OWNER-REPLIES.md: the owner's answers to board messages, append-only, "- YYYY-MM-DD HH:MM · <text>"
function readReplies(root) {
  const t = read(path.join(root, '.planning', 'prompts', 'OWNER-REPLIES.md'));
  if (!t) return [];
  return t.split(/\r?\n/).map((l) => /^- (\d{4}-\d\d-\d\d \d\d:\d\d) · (.+)$/.exec(l)).filter(Boolean).map((m) => ({ at: m[1], text: clean(m[2]).slice(0, 500) }));
}
function answer(cfg, a) {
  const one = (s, n) => String(s || '').replace(/[\r\n]+/g, ' ').replace(/·/g, ',').trim().slice(0, n);
  const cp = (cfg.projects || []).find((x) => x.code === a.code);
  if (!cp || !cp.dir) throw new Error('unknown project ' + a.code);
  if (!/^[\w.-]{1,40}$/.test(a.id || '')) throw new Error('bad id');
  const choice = one(a.choice, 120);
  if (!choice) throw new Error('empty answer');
  const root = path.isAbsolute(cp.dir) ? cp.dir : path.join(cfg.root || 'C:\\Projects', cp.dir);
  const f = ANSWERS(root);
  const d = new Date(), z = (n) => String(n).padStart(2, '0');
  const at = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
  let head = '';
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    head = '# User answers from the progress board\n\nAppend-only. One line per click: time · item id · answer · open|done · q: question · note: free text.\n' +
      'The supervisor (or owner, with no run) acts on each open line, then replaces "open" with "done <sha or HH:MM>" and updates ## Needs the user.\n\n';
  }
  const line = `- ${at} · ${a.id} · ${choice} · open · q: ${one(a.q, 140)}${a.note ? ' · note: ' + one(a.note, a.id === 'MSG' ? 2000 : 600) : ''}\n`;
  fs.appendFileSync(f, head + line);
  try { require("./approvals.js").addBoard(a); } catch { /* the click still lands in USER-ANSWERS.md */ }
  return { at, file: f };
}
// What a session is doing / waiting on, for the Run · sessions column. Session <PRJ>-<code>-<Name> → lane <code>-<Name>.
// Text, first hit wins: handoff "Now:" line → handoff "state:" (when more than one word) → the lane's state on the
// supervisor board. lane = short name shown on the page; wait = the text says it cannot move; stale = heartbeat note.
const WAIT = /^\s*(waiting|waits|awaiting|holds?|on hold|blocked|stopped|paused|parked)\b/i;
function sessionNow(s, code, root, lanes, stale) {
  const lane = s.name.replace(new RegExp(`^${code}-`, 'i'), '');
  const out = { lane, now: '', now_src: '', wait: false, stale: '' };
  if (!/^[A-Za-z0-9]+-[A-Z][a-z]+$/.test(lane)) { // unnamed session (e.g. was-wolf-ai-setup-59): no lane, no handoff
    // its Now line, if it wrote one: ~/.claude/state/now/<sessionId>.txt (first line, written by the session itself)
    const nf = s.sessionId ? read(path.join(os.homedir(), '.claude', 'state', 'now', `${s.sessionId}.txt`)) : null;
    if (nf && nf.trim()) { out.now = clean(nf.trim().split(/\r?\n/)[0]).slice(0, 200); out.now_src = 'its Now file'; out.full = out.now; }
    return out;
  }
  // handoff file: <lane>.md, else the same name with the code lower-cased and digits dropped (Supervisor2-Sofia →
  // supervisor-Sofia.md), else the only handoff file ending in -<Name>.md
  const hdir = root ? path.join(root, '.planning', 'handoff') : null;
  const [lc, ln] = lane.split('-');
  let ho = hdir ? read(path.join(hdir, `${lane}.md`)) || read(path.join(hdir, `${lc.toLowerCase().replace(/\d+$/, '')}-${ln}.md`)) : null;
  if (!ho && hdir) { let fs_ = []; try { fs_ = fs.readdirSync(hdir).filter((f) => f.endsWith(`-${ln}.md`)); } catch {} if (fs_.length === 1) ho = read(path.join(hdir, fs_[0])); }
  if (ho) {
    const nm = /^Now:\s*(.+)$/m.exec(ho);
    const sm = /^Updated:.*?·\s*state:\s*([^·\r\n]+)/m.exec(ho);
    if (nm && !/^</.test(nm[1].trim())) { out.now = clean(nm[1]); out.now_src = 'handoff Now'; }
    else if (sm && /\s/.test(sm[1].trim())) { out.now = clean(sm[1]); out.now_src = 'handoff state'; }
  }
  if (!out.now) {
    const r = lanes.find((l) => (l.name || '').includes(s.name) || (l.name || '').trim().startsWith(lane));
    if (r && r.state) { out.now = clean(String(r.state).split('·')[0]); out.now_src = 'supervisor board'; }
  }
  // A handoff "Now:" line is written for the user; anything else (state text, board cell) reads like a log. Keep
  // its first clause in plain words: no PIDs, shas, clock times, ETAs, parentheses or "on DCS4". Full text → tooltip.
  out.full = out.now.slice(0, 400);
  if (out.now_src !== 'handoff Now') out.now = plain(out.now);
  out.now = out.now.slice(0, 200);
  out.wait = WAIT.test(out.now) || s.status === 'waiting';
  out.stale = (stale.find((t) => t.startsWith(lane + ':')) || '').slice(lane.length + 1).trim();
  return out;
}
// Fallback text (no handoff "Now:" line) is a log, not a sentence: show only its state word; the full text is the tooltip.
function plain(t) {
  const m = /^\s*(running|active|in progress|working|idle|done|closed|paused|blocked|waiting(?: on [^(.;,]{1,40})?|stopped|on hold)\b/i.exec(String(t || ''));
  return (m ? m[1].toLowerCase() : 'running') + ' · no Now line';
}const fmtAge = (m) => (m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`);

const PAGE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Projects Progress v2</title>
<style>
:root { --bg:#f6f5f1; --panel:#fff; --fg:#1f1e1d; --muted:#6b6a66; --faint:#9a978f; --line:#e3e0d8; --row:#faf9f6;
  --ok:#2f7d4f; --bad:#b3261e; --warn:#a86a00; --run:#3b6fd4; --todo:#c9c6be; --badbg:#fbeceb; --warnbg:#fbf3e2; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg:#1c1b1a; --panel:#252422; --fg:#ecebe7; --muted:#a3a19b; --faint:#77746e; --line:#3a3835; --row:#2a2927;
  --ok:#5fb37f; --bad:#ef6b62; --warn:#e7a33b; --run:#7ea4f0; --todo:#4a4844; --badbg:#3a2422; --warnbg:#3a3020; } }
:root[data-theme="dark"] { --bg:#1c1b1a; --panel:#252422; --fg:#ecebe7; --muted:#a3a19b; --faint:#77746e; --line:#3a3835; --row:#2a2927;
  --ok:#5fb37f; --bad:#ef6b62; --warn:#e7a33b; --run:#7ea4f0; --todo:#4a4844; --badbg:#3a2422; --warnbg:#3a3020; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
.wrap { margin: 0; padding: 12px 20px 20px; display: grid; gap: 12px; }
header { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; border-bottom: 1px solid var(--line); padding-bottom: 8px; }
h1 { font: 400 22px Georgia, serif; margin: 0; }
.meta { color: var(--muted); font-size: 12px; } .meta a { color: inherit; }
.live { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--ok); margin-right: 5px; }
.live.err { background: var(--bad); }
nav { display: flex; gap: 2px; margin-left: auto; flex-wrap: wrap; }
nav button { font: inherit; background: none; border: 0; border-bottom: 2px solid transparent; padding: 4px 10px; color: var(--muted); cursor: pointer; }
nav button.on { color: var(--fg); border-bottom-color: var(--fg); font-weight: 600; }
nav .n { display: inline-block; min-width: 16px; padding: 0 4px; margin-left: 4px; border-radius: 8px; background: var(--bad); color: #fff; font-size: 11px; line-height: 16px; text-align: center; }
.alerts { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.box { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; min-width: 0; }
.box h2 { font-size: 12px; letter-spacing: .06em; text-transform: uppercase; margin: 0 0 6px; color: var(--muted); font-weight: 600; }
.box.needs.has { border-color: var(--bad); } .box.needs.has h2 { color: var(--bad); }
.box.blocked.has { border-color: var(--faint); } .box.blocked.has h2 { color: var(--faint); }
.box.needs.blk { border-color: var(--faint); } .box.needs.blk h2 { color: var(--faint); } .bh { color: var(--faint); font-weight: 500; }
.item { display: grid; grid-template-columns: 44px 1fr auto; gap: 8px; padding: 4px 0; border-top: 1px solid var(--line); align-items: baseline; cursor: pointer; }
.item:first-of-type { border-top: 0; } .item:hover .txt { text-decoration: underline; }
.item .prj { font-weight: 600; } .item .txt { overflow-wrap: anywhere; } .item .age { color: var(--faint); font-size: 12px; white-space: nowrap; }
.ok { color: var(--ok); }
.tag { font-size: 11px; padding: 0 6px; border-radius: 8px; border: 1px solid currentColor; white-space: nowrap; }
.tag.stale { color: var(--warn); }
table { width: 100%; border-collapse: collapse; }
.ptable { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
.ptable th { text-align: left; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); font-weight: 600; padding: 8px 10px; border-bottom: 1px solid var(--line); }
.ptable td { padding: 10px; border-top: 1px solid var(--line); vertical-align: top; }
.ptable tr.p { cursor: pointer; } .ptable tr.p:hover td { background: var(--row); }
.code { font: 400 20px Georgia, serif; line-height: 1; } .sub { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.st { font-size: 12px; white-space: nowrap; } .st::before { content: '●'; margin-right: 4px; }
.st.running, .st.active { color: var(--run); } .st.needs { color: var(--bad); } .st.quiet, .st.idle, .st.missing { color: var(--faint); }
.steps { display: flex; gap: 3px; flex-wrap: wrap; align-items: flex-end; }
.s { display: grid; justify-items: center; gap: 2px; min-width: 18px; }
.s i { display: block; width: 16px; height: 16px; border-radius: 4px; background: var(--todo); }
.s.done i { background: var(--ok); } .s.doing i, .s.running i { background: var(--run); box-shadow: 0 0 0 2px var(--panel), 0 0 0 3px var(--run); }
.s.blocked i { background: var(--faint); } .s.deferred i, .s.backlog i { background: transparent; border: 1px dashed var(--todo); }
.s b { font-size: 10px; font-weight: 400; color: var(--faint); max-width: 64px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.steps.many .s { min-width: 12px; } .steps.many .s i { width: 10px; height: 14px; border-radius: 2px; }
.pct { font-variant-numeric: tabular-nums; color: var(--muted); font-size: 12px; margin-top: 4px; }
.now { font-weight: 600; } .when { color: var(--muted); font-size: 12px; margin-top: 2px; }
.flags { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 4px; }
.sess { display: flex; gap: 3px; flex-wrap: wrap; } .sess span { width: 9px; height: 9px; border-radius: 50%; background: var(--faint); }
.sess span.busy, .sess span.shell { background: var(--run); } .sess span.waiting { background: var(--warn); }
.chips { display: flex; flex-wrap: wrap; gap: 3px 8px; margin-bottom: 3px; } .chip { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; white-space: nowrap; }
.slist { display: grid; grid-template-columns: 9px max-content max-content minmax(0, 1fr); column-gap: 6px; row-gap: 4px; align-items: start; font-size: 12px; }
.sl { display: contents; } .sl > * { min-width: 0; } .sl .sess { margin-top: 4px; } .sl b { font-weight: 600; white-space: nowrap; } .sl .tag { white-space: nowrap; } .sl .sdo { color: var(--muted); overflow: hidden; min-width: 0; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.sl .sdo.w { color: var(--warn); } .sl.idle { color: var(--faint); } .sl.idle .sess span { background: var(--todo); }
.git { font-variant-numeric: tabular-nums; white-space: nowrap; cursor: help; border-bottom: 1px dotted var(--faint); } .git.warn { color: var(--warn); }
.ptable tr.p:hover td { background: none; } .ptable td.go { cursor: pointer; } .ptable td.go:hover { background: var(--row); }
.gitl { margin-top: 4px; } .ptitle { font-size: 11px; letter-spacing: .05em; text-transform: uppercase; color: var(--muted); font-weight: 600; margin-bottom: 2px; }
.ptable .dt td { padding: 3px 8px 3px 0; font-size: 13px; } .dt tr.fold td { color: var(--faint); font-size: 12px; font-style: italic; }
.ptable td.nd.has { box-shadow: inset 3px 0 0 var(--bad); } .ptable td.nd.blk-has { box-shadow: inset 3px 0 0 var(--faint); }
.need { padding: 6px 0; min-width: 0; } .need + .need, .fold-h { border-top: 1px solid var(--line); }
.nhead { display: flex; gap: 8px; align-items: baseline; } .nt { font-size: 13px; font-weight: 600; min-width: 0; }
.nhead .age { margin-left: auto; color: var(--faint); font-size: 11px; white-space: nowrap; }
.pills { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-top: 4px; }
.pill { font: inherit; font-size: 12px; padding: 2px 10px; border: 1px solid var(--line); border-radius: 999px; background: var(--panel); color: var(--fg); cursor: pointer; white-space: nowrap; }
.pill:hover:not([disabled]) { border-color: var(--run); background: var(--row); } .pill.def { border-color: var(--run); color: var(--run); }
.pill.sm { font-size: 11px; padding: 0 8px; color: var(--muted); } .pill[disabled], .oin[disabled] { cursor: not-allowed; opacity: .55; }
.oin { font: inherit; font-size: 12px; flex: 1 1 120px; min-width: 90px; max-width: 220px; padding: 2px 8px; border: 0; border-bottom: 1px solid var(--line); background: transparent; color: var(--fg); }
.oin:focus { outline: none; border-bottom-color: var(--run); } .oin.sm { flex: 0 1 70px; min-width: 50px; font-size: 11px; }
.ndet { font-size: 11px; color: var(--faint); margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kd.b { color: var(--faint); } .need.blkd { font-size: 12px; }
.kd { font-size: 10px; text-transform: uppercase; letter-spacing: .05em; color: var(--faint); margin-right: 6px; }
.need.todo .nt, .need.note .nt { font-weight: 400; font-size: 12px; } .need.note .nt { color: var(--faint); }
.need.todo .pills { margin-top: 2px; } .need.ans { font-size: 12px; } .need.ans .nt { font-weight: 400; color: var(--muted); }
.fold-h { padding-top: 4px; } .fold-h .lnk { padding: 0; color: var(--faint); } .fold-h.has .lnk { color: var(--run); } .fold-b { padding-left: 10px; }
.lnk { font: inherit; font-size: 12px; background: none; border: 0; color: var(--run); cursor: pointer; padding: 0 4px; }
.nerr { color: var(--bad); font-size: 12px; } .nerr:empty { display: none; }
.blk { font-size: 12px; color: var(--faint); margin-top: 4px; } .stl { font-size: 12px; color: var(--warn); margin-top: 4px; }
.toolbar { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
.segs { display: inline-flex; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
.seg { font: inherit; font-size: 12px; padding: 3px 10px; border: 0; background: var(--panel); color: var(--muted); cursor: pointer; } .seg + .seg { border-left: 1px solid var(--line); }
.seg.on { background: var(--fg); color: var(--bg); }
.fchips { display: flex; gap: 4px; flex-wrap: wrap; }
.fchip { font: inherit; font-size: 12px; padding: 1px 9px; border: 1px solid var(--line); border-radius: 999px; background: none; color: var(--muted); cursor: pointer; }
.fchip.on { border-color: var(--fg); color: var(--fg); font-weight: 600; } .fchip.t-needsyou { color: var(--bad); } .fchip.t-blocked { color: var(--faint); }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 12px; align-items: stretch; }
.card { display: flex; flex-direction: column; } .card .cmsg { margin-top: auto; }
a.code { color: var(--fg); text-decoration: none; } a.code:hover { text-decoration: underline; } .pline { font-size: 12px; margin-top: 2px; } .ptl { margin-top: 2px; }
.dt tr.fold a { color: var(--faint); } .talk { margin-top: 6px; display: grid; gap: 1px; } .tl { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .tl.owner { color: var(--run); }
.msgbox.sm textarea { flex-basis: 160px; font-size: 12px; min-height: 26px; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; min-width: 0; } .card.has { border-color: var(--bad); } .card.blk-has { border-color: var(--faint); }
.csec { border-top: 1px solid var(--line); margin-top: 8px; padding-top: 6px; } .csec.nd.has, .csec.nd.blk-has { box-shadow: none; }
.msgbox { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.msgbox select { font: inherit; font-size: 12px; padding: 3px 6px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); color: var(--fg); }
.msgbox textarea { font: inherit; font-size: 13px; flex: 1 1 280px; min-height: 30px; padding: 4px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); color: var(--fg); resize: vertical; }
.msgbox textarea:focus { outline: none; border-color: var(--run); } .msgbox .lastr { flex-basis: 100%; }
.thread { display: grid; gap: 3px; margin-bottom: 8px; font-size: 13px; } .tm.owner { color: var(--run); }
.legend { color: var(--faint); font-size: 12px; display: flex; gap: 14px; flex-wrap: wrap; justify-content: center; text-align: center; }
.sess-l { display: inline-flex; align-items: center; gap: 4px; } .sess-l .sess { display: inline-flex; }
.legend .s { display: inline-grid; vertical-align: middle; margin-right: 4px; }
/* project view */
.ph { display: flex; align-items: baseline; gap: 14px; flex-wrap: wrap; }
.ph .code { font-size: 28px; } .back { font: inherit; background: none; border: 0; color: var(--run); cursor: pointer; padding: 0; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.dt { width: 100%; } .dt th { text-align: left; font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; font-weight: 600; padding: 4px 8px 4px 0; border-bottom: 1px solid var(--line); }
.dt td { padding: 5px 8px 5px 0; border-top: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
.dt tr.cur td { background: var(--row); } .dt td.n { color: var(--faint); width: 34px; white-space: nowrap; }
.mark { font-weight: 600; white-space: nowrap; } .mark.done { color: var(--ok); } .mark.doing, .mark.running { color: var(--run); } .mark.blocked { color: var(--faint); } .mark.todo, .mark.planned { color: var(--faint); }
.kv { display: grid; grid-template-columns: 90px 1fr; gap: 3px 10px; font-size: 13px; } .kv dt { color: var(--muted); } .kv dd { margin: 0; overflow-wrap: anywhere; }
.empty { color: var(--faint); }
.warnline { background: var(--warnbg); color: var(--warn); border-radius: 6px; padding: 6px 10px; font-size: 13px; }
@media (max-width: 900px) { .alerts, .cols { grid-template-columns: 1fr; } .ptable .hide-s { display: none; } }
</style></head><body><div class="wrap" id="app">Loading…</div>
<script>
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let D = null, view = (location.hash || '#').slice(1) || 'dash', err = null, lastOk = null;
const parse = (s) => { const m = /(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : null; };
const ago = (s) => { const d = parse(s); if (!d) return ''; const m = Math.round((Date.now() - d) / 60000); return m < 1 ? 'now' : m < 60 ? m + ' min' : m < 2880 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' d'; };
const short = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

const STATIC = !!window.PROGRESS_DATA; // single-file page written by progress-page.js: data baked in, no server
const TOKEN = window.ANSWER_TOKEN || ''; // set by progress-serve.js; answers can only be sent from the served page
const LIVE = 'http://127.0.0.1:7788/';
const typing = () => { const a = document.activeElement; return !!(a && a.closest && a.closest('.need, .msgbox') && /INPUT|TEXTAREA/.test(a.tagName) && a.value); };
async function load() {
  if (STATIC) { D = window.PROGRESS_DATA; err = D.error || null; render(); return; }
  try { const r = await fetch('/api/v2', { cache: 'no-store' }); D = await r.json(); err = D.error || null; lastOk = new Date(); }
  catch (e) { err = String(e); }
  // board code updated (page file changed or server restarted) → reload the page, unless an answer is half typed
  if (D && D.build) { if (window.__build && D.build !== window.__build && !typing()) return location.reload(); window.__build = window.__build || D.build; }
  if (!typing()) render(); // never wipe a half-typed "Other" answer
}
window.addEventListener('hashchange', () => { view = (location.hash || '#').slice(1) || 'dash'; render(); });
function go(v) { location.hash = v === 'dash' ? '' : v; }

// Roadmap / plan as a table: PLAN.md steps (# · Step · Status · Done when) or GSD phases (# · Phase · Status · Plans).
// win = rows shown each side of the current one on the dashboard; the rest fold into "… n done" / "… n more" rows.
function planRows(p) {
  if (p.kind && p.kind.startsWith('gsd')) {
    const ph = D.phases.filter((x) => x.project === p.code && x.state !== 'backlog');
    const rows = ph.map((r) => ({ num: r.num, name: r.name, state: r.state, mark: r.state, tip: (r.start || '').slice(0, 10) + (r.end ? ' → ' + r.end.slice(0, 10) : ''), last: r.plans ? r.plans_done + '/' + r.plans : '' }));
    if (p.phase && !ph.some((r) => String(r.num) === String(p.phase))) // ROADMAP rows the collector missed: show the current phase anyway
      rows.push({ num: p.phase, name: p.phase_name || '', state: 'running', mark: String(p.gsd_status || 'current').replace(/_/g, ' '), tip: 'not in the parsed roadmap rows', last: '' });
    return { rows, head: ['#', 'Phase', 'Status', 'Plans'], short: (p.milestone || 'GSD').replace(/\s*milestone$/i, '') + ' · phase ' + (p.phases_done || 0) + '/' + (p.phases_total || 0) + (p.plans_total ? ' · plans ' + p.plans_done + '/' + p.plans_total + ' (' + p.pct + ' %)' : ''), title: 'Roadmap · ' + (p.milestone || 'GSD') + ' · phase ' + (p.phases_done || 0) + '/' + (p.phases_total || 0) + (p.plans_total ? ' · plans ' + p.plans_done + '/' + p.plans_total + ' (' + p.pct + ' %)' : '') };
  }
  const st = D.board.filter((x) => x.project === p.code && x.section === 'plan');
  return { rows: st.map((r) => ({ num: r.num, name: r.name, state: r.state, mark: r.state === 'done' ? '✓ ' + (r.start || '').slice(5) : r.state, tip: r.lane || '', last: r.end || '', lastTip: r.end })),
    head: ['#', 'Step', 'Status', 'Done when'], short: st.length ? 'plan ' + p.plan_steps_done + '/' + p.plan_steps_total + ' steps (' + p.plan_pct + ' %)' : 'no plan Status', title: 'Plan · PLAN.md · ' + (st.length ? p.plan_steps_done + '/' + p.plan_steps_total + ' steps (' + p.plan_pct + ' %)' : 'no Status table') };
}
function planTable(p, win, noTitle) {
  const t = planRows(p), rows = t.rows;
  if (!rows.length) return (noTitle ? '' : '<div class="ptitle">' + esc(t.title) + '</div>') + '<div class="empty">' + (p.kind && p.kind.startsWith('gsd') ? 'No roadmap rows.' : 'Add a Status column to PLAN.md (plan-lite).') + '</div>';
  let cur = rows.findIndex((r) => /^(doing|running|active|blocked)$/.test(r.state));
  if (cur < 0) cur = rows.findIndex((r) => r.state !== 'done' && r.state !== 'deferred');
  if (cur < 0) cur = rows.length - 1;
  const lo = win == null ? 0 : Math.max(0, cur - win), hi = win == null ? rows.length - 1 : Math.min(rows.length - 1, cur + win);
  const fold = (rs, word) => { const n = rs.length, d = rs.filter((r) => r.state === 'done').length; const lbl = n + ' ' + (word === 'before' && d === n ? 'done' : word === 'before' ? 'earlier (' + d + ' done)' : 'more'); return '<tr class="fold"><td class="n">…</td><td colspan="2">' + (win == null ? lbl : '<a href="#' + p.code + '">' + lbl + '</a>') + '</td></tr>'; };
  const body = (lo > 0 ? fold(rows.slice(0, lo), 'before') : '') +
    rows.slice(lo, hi + 1).map((r, i) => '<tr' + (lo + i === cur ? ' class="cur"' : '') + '><td class="n">' + esc(r.num) + '</td><td title="' + esc(r.lastTip ? 'done when: ' + r.lastTip : r.last ? 'plans ' + r.last : '') + '">' + esc(r.name) + (r.lastTip || !r.last ? '' : ' <span class="sub">' + esc(r.last) + '</span>') + '</td><td><span class="mark ' + esc(r.state) + '" title="' + esc(r.tip) + '">' + esc(r.mark) + '</span></td></tr>').join('') +
    (hi < rows.length - 1 ? fold(rows.slice(hi + 1), 'after') : '');
  return (noTitle ? '' : '<div class="ptitle">' + esc(t.title) + '</div>') + '<table class="dt"><thead><tr>' + t.head.slice(0, 3).map((h) => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' + body + '</tbody></table>';
}

// "Needs you". Decisions (items with options): title, option pills (★ = default), a small always-visible field for
// another answer, one muted line with the options' details. To-dos (no options) and notes fold into one line; each
// to-do gets small action pills, so it leaves the list as an action for the run (or the backlog, or nowhere).
// A click → POST /api/answer → <project>/.planning/prompts/USER-ANSWERS.md; the owner (answers-watch.js) and the
// supervisor (run-watch ANSWER) pick it up.
const TODO_OPTS = [
  { label: 'do it', desc: 'the run does it now' },
  { label: "I'll do it", desc: 'I do it myself; the run waits for me' },
  { label: 'later', desc: 'move it to the backlog' },
  { label: 'drop', desc: 'cancel it, nobody does it' }
];
const reopen = {}; // "<code>:<id>" → the user clicked "change" on an answered item
const unfold = {}; // project code → to-dos / notes list open
const optsOf = (n) => (n.kind === 'decision' ? n.options : TODO_OPTS);
function title(n, cls) {
  return '<span class="' + cls + '" title="' + esc(n.text) + '">' + esc(n.title || short(n.text, 80)) + '</span>' +
    (n.stale ? ' <span class="tag stale" title="status file older than 90 min: may already be done">stale?</span>' : '');
}
function answered(p, n) {
  const a = n.answer, k = p.code + ':' + n.id;
  const st = a.open ? 'sent to owner + supervisor' : esc(a.state);
  return '<div class="need ans">' + title(n, 'nt') + ' <span class="ok">✓ <b>' + esc(a.choice === 'other' ? short(a.note, 60) : a.choice) + '</b></span> <span class="sub">' + esc(ago(a.at)) + ' ago · ' + st + '</span> <button class="lnk" onclick="change(\'' + k + '\')">change</button></div>';
}
function pills(p, n, small) {
  const k = p.code + ':' + n.id, dis = STATIC ? ' disabled' : '';
  return optsOf(n).map((o, i) => '<button class="pill' + (o.def ? ' def' : '') + (small ? ' sm' : '') + '"' + dis + ' title="' + esc(o.label + (o.desc ? ': ' + o.desc : '')) + '" onclick="pick(\'' + k + '\',' + i + ')">' + esc(o.label) + (o.def ? ' ★' : '') + '</button>').join('') +
    '<input class="oin' + (small ? ' sm' : '') + '" id="o-' + esc(k) + '"' + dis + ' placeholder="' + (small ? 'or…' : 'or type an answer…') + '" onkeydown="if(event.key===\'Enter\')sendOther(\'' + k + '\')">';
}
function needCard(p, n) {
  const k = p.code + ':' + n.id;
  if (n.answer && !reopen[k]) return answered(p, n);
  const err = '<div class="nerr" id="e-' + esc(k) + '"></div>';
  if (n.kind === 'decision') {
    const det = n.options.filter((o) => o.desc).map((o) => o.label + ': ' + o.desc).join(' · ');
    return '<div class="need dec"><div class="nhead">' + title(n, 'nt') + '<span class="age">' + esc(n.since ? ago(n.since) : '') + '</span></div>' +
      '<div class="pills">' + pills(p, n, false) + '</div>' + (det ? '<div class="ndet" title="' + esc(det) + '">' + esc(det) + '</div>' : '') + err + '</div>';
  }
  if (n.kind === 'todo') return '<div class="need todo"><span class="kd">to-do</span>' + title(n, 'nt') + '<div class="pills">' + pills(p, n, true) + '</div>' + err + '</div>';
  return '<div class="need note"><span class="kd">note</span>' + title(n, 'nt') + '</div>';
}
function needsCell(p, open, bare) { // bare: needs only (the project view shows blockers / stale in their own boxes)
  const k = (n) => p.code + ':' + n.id;
  const dec = p.x.needs.filter((n) => n.kind === 'decision');
  const rest = p.x.needs.filter((n) => n.kind !== 'decision');
  const todo = rest.filter((n) => n.kind === 'todo' && (!n.answer || reopen[k(n)])), done = rest.filter((n) => n.kind === 'todo' && n.answer && !reopen[k(n)]), notes = rest.filter((n) => n.kind === 'note');
  const blk = bare ? '' : p.x.blockers.map((b) => '<div class="need blkd"><span class="kd b">⚠ blocked</span><b>' + esc(b.who) + '</b>: <span title="' + esc(b.text) + '">' + esc(short(b.text, 110)) + '</span></div>').join('');
  let html = dec.map((n) => needCard(p, n)).join('') + blk;
  if (rest.length) {
    const isOpen = open || (p.code in unfold ? unfold[p.code] : todo.length > 0); // open to-dos show by default
    const parts = [todo.length ? todo.length + ' to-do' + (todo.length > 1 ? 's' : '') : '', done.length ? done.length + ' handled' : '', notes.length ? notes.length + ' note' + (notes.length > 1 ? 's' : '') : ''].filter(Boolean).join(' · ');
    html += '<div class="fold-h' + (todo.length ? ' has' : '') + '" data-fold="' + p.code + '" data-open="' + (isOpen ? 1 : 0) + '"><button class="lnk" onclick="toggleFold(\'' + p.code + '\')">' + (isOpen ? '▾ ' : '▸ ') + parts + '</button></div>';
    if (isOpen) html += '<div class="fold-b">' + todo.map((n) => needCard(p, n)).join('') + done.map((n) => answered(p, n)).join('') + notes.map((n) => needCard(p, n)).join('') + '</div>';
  }
  if (STATIC && p.x.needs.some((n) => n.kind !== 'note')) html += '<div class="sub">read-only file · <a href="' + LIVE + '" target="_blank">answer on the live page ↗</a></div>';
  const st = p.x.stale.length ? '<div class="stl" title="' + esc(p.x.stale.join('\n')) + '">⚠ ' + p.x.stale.length + ' stale: ' + esc(short(p.x.stale[0], 70)) + '</div>' : '';
  return (bare ? html : html + st) || '<span class="empty">—</span>';
}
const pending = (p) => p.x.needs.filter((n) => n.kind !== 'note' && !n.answer).length; // decisions + to-dos not yet answered
function findNeed(k) { const i = k.indexOf(':'), c = k.slice(0, i), id = k.slice(i + 1); const p = D.projects.find((x) => x.code === c); return { p, n: p && p.x.needs.find((x) => x.id === id) }; }
function toggleFold(code) { const h = document.querySelector('[data-fold="' + code + '"]'); unfold[code] = h ? h.dataset.open !== '1' : !unfold[code]; render(); }
function change(k) { reopen[k] = true; const { p } = findNeed(k); if (p) unfold[p.code] = true; render(); }
function pick(k, i) { const { p, n } = findNeed(k); send(p, n, optsOf(n)[i].label, ''); }
function sendOther(k) { const { p, n } = findNeed(k); const t = (document.getElementById('o-' + k) || {}).value || ''; if (t.trim()) send(p, n, 'other', t.trim()); }
async function send(p, n, choice, note) {
  const k = p.code + ':' + n.id, e = document.getElementById('e-' + k);
  try {
    const r = await fetch('/api/answer', { method: 'POST', headers: { 'content-type': 'application/json', 'x-answer-token': TOKEN }, body: JSON.stringify({ code: p.code, id: n.id, q: n.text, kind: n.kind, choice, note }) });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || r.status);
    n.answer = { at: j.at, choice, note, open: true, state: 'open' }; delete reopen[k]; render(); load();
  } catch (x) { if (e) e.textContent = 'Not sent: ' + (x.message || x); }
}
const first = (t, n) => short(String(t || '').split('·')[0].trim(), n);
// One line per working or waiting session (dot · lane · what it does / waits on); idle ones grouped on one line.
function chips(p, n) {
  const s = p.x.sessions;
  if (!s.length) return '';
  n = n || 44;
  const word = { busy: 'working', shell: 'running a command', waiting: 'waiting for input', idle: 'idle' };
  const src = { 'handoff Now': 'its handoff file (Now line)', 'handoff state': 'its handoff file (state)', 'supervisor board': 'the supervisor board' };
  // "waiting (A; B)" → "waiting: A · B" so the line reads as a sentence, not a code dump
  const human = (t) => String(t || '').replace(/^(\w+)\s*\((.*)\)\s*$/, '$1: $2').replace(/\s*;\s*/g, ' · ');
  const tip = (z) => z.name + ' — ' + (word[z.status] || z.status) + (z.where ? ' in ' + z.where : '') +
    (z.now ? '\nNow: ' + human(z.full || z.now) + '\n(from ' + (src[z.now_src] || z.now_src) + ')' : '') + (z.stale ? '\n⚠ ' + z.stale : '');
  const act = s.filter((z) => z.wait || z.stale || (z.status && z.status !== 'idle'));
  const idle = s.filter((z) => act.indexOf(z) < 0);
  const label = (z) => /^[A-Za-z0-9]+-[A-Z][a-z]+$/.test(z.lane) ? z.lane : 'session ' + z.lane.replace(/^.*-/, '');
  // 4 aligned grid columns (dot · lane · stale age · what it does); .sl is display:contents, so every child
  // carries the tooltip itself and every line emits all 4 cells (empty ones keep the columns aligned).
  const lines = act.map((z) => { const t = ' title="' + esc(tip(z)) + '"'; return '<div class="sl"><span class="sess"' + t + '><span class="' + (z.wait ? 'waiting' : esc(z.status)) + '"></span></span><b' + t + '>' + esc(label(z)) + '</b>' +
    '<span' + t + '>' + (z.stale ? '<span class="tag stale">⚠ ' + esc((/\((\d+ min)/.exec(z.stale) || [, 'stale'])[1]) + '</span>' : '') + '</span>' +
    '<span class="sdo' + (z.wait ? ' w' : '') + '"' + t + '>' + esc(short(human(z.now) || (word[z.status] || z.status) + ' · no Now line', n * 3)) + '</span></div>'; });
  if (idle.length) {
    const named = idle.filter((z) => /^[A-Za-z0-9]+-[A-Z][a-z]+$/.test(z.lane)).map((z) => z.lane.replace(/-[A-Z][a-z]+$/, ''));
    const t = ' title="' + esc(idle.map(tip).join('\n\n')) + '"';
    lines.push('<div class="sl idle"><span class="sess"' + t + '><span></span></span><b' + t + '>' + idle.length + ' idle</b><span></span><span class="sdo"' + t + '>' + esc(named.join(', ')) + '</span></div>');
  }
  return '<div class="slist">' + lines.join('') + '</div>';
}
function runCell(p) {
  const c = chips(p);
  const rs = first(String(p.run_state || '').replace(/\(.*?\)/g, '').split(/[,;]/)[0], 28);
  if (!rs) return c || '<span class="empty">no sessions</span>';
  return '<div class="sub" title="' + esc((p.run_title ? p.run_title + ': ' : '') + p.run_state) + '">run: ' + esc(rs) + '</div>' + c;
}
// Git cell: last commit time only (HH:MM today, MM-DD older); ⚠ when much is uncommitted or the clone is behind.
// Everything else goes into a plain-language tooltip.
function gitCell(p) {
  const d = parse(p.last_commit), today = d && d.toDateString() === new Date().toDateString();
  const t = !d ? '—' : today ? p.last_commit.slice(11, 16) : p.last_commit.slice(5, 10);
  const warn = (p.dirty || 0) >= 20 || p.source === 'upstream';
  const note = [
    d ? 'Last commit ' + (today ? 'today ' : '') + p.last_commit.replace('T', ' ') + ' (' + ago(p.last_commit) + ' ago) on ' + p.branch + ':' : 'No commits found.',
    p.last_commit_msg ? '"' + p.last_commit_msg + '"' : '',
    (p.commits_7d || 0) + ' commits in the last 7 days.',
    p.dirty ? p.dirty + ' file' + (p.dirty > 1 ? 's' : '') + ' changed but not committed' + (p.dirty >= 20 ? ': check before a machine move.' : '.') : 'Nothing uncommitted.',
    p.source === 'upstream' ? 'The clone on this PC is ' + p.behind + ' commits behind: shown from GitHub.' : ''
  ].filter(Boolean).join('\n');
  return '<span class="git' + (warn ? ' warn' : '') + '" title="' + esc(note) + '">' + esc(t) + (warn ? ' ⚠' : '') + '</span>';
}
function flags(p) {
  const f = p.x.stale.map((s) => '<span class="tag stale" title="' + esc(s) + '">⚠ stale</span>');
  if (p.source === 'upstream') f.push('<span class="tag" title="The clone on this PC is ' + p.behind + ' commits behind: shown from GitHub (origin), fetched every 5 min">from GitHub</span>');
  if (p.plan === 'no plan') f.push('<span class="tag stale">no plan</span>');
  return f.length ? '<div class="flags">' + f.join('') + '</div>' : '';
}
// Dashboard: Table or Cards, a status filter and a project picker; all remembered per browser (localStorage).
const pref = (k, d) => { try { const v = localStorage.getItem('pb.' + k); return v == null ? d : v; } catch { return d; } };
const setPref = (k, v) => { try { localStorage.setItem('pb.' + k, v); } catch { /* private window: not remembered */ } };
let layout = pref('layout', 'table'); if (layout !== 'cards') layout = 'table';
let filt = new Set(pref('filter', '').split(',').filter(Boolean));
let hidden = new Set(pref('hide', '').split(',').filter(Boolean)); // project codes the user switched off
const tagsOf = (p) => [p.status.replace(/\s.*/, ''), pending(p) ? 'needs you' : '', p.x.blockers.length ? 'blocked' : ''].filter(Boolean);
const shown = () => D.projects.filter((p) => !hidden.has(p.code) && (!filt.size || tagsOf(p).some((t) => filt.has(t))));
function setLayout(l) { layout = l; setPref('layout', l); render(); }
function toggleFilt(t) { if (t === '*') filt.clear(); else if (filt.has(t)) filt.delete(t); else filt.add(t); setPref('filter', [...filt].join(',')); render(); }
function toggleProj(c) { if (c === '*') hidden.clear(); else if (hidden.has(c)) hidden.delete(c); else hidden.add(c); setPref('hide', [...hidden].join(',')); render(); }
function toolbar() {
  const all = ['needs you', 'blocked', 'running', 'active', 'quiet', 'idle'];
  const count = (t) => D.projects.filter((p) => !hidden.has(p.code) && tagsOf(p).includes(t)).length;
  const lay = [['table', 'Table'], ['cards', 'Cards']].map(([k, l]) => '<button class="seg' + (layout === k ? ' on' : '') + '" onclick="setLayout(\'' + k + '\')">' + l + '</button>').join('');
  const chips = '<button class="fchip' + (!filt.size ? ' on' : '') + '" onclick="toggleFilt(\'*\')">any status</button>' +
    all.filter((t) => count(t) || filt.has(t)).map((t) => '<button class="fchip' + (filt.has(t) ? ' on' : '') + ' t-' + t.replace(' ', '') + '" onclick="toggleFilt(\'' + t + '\')">' + t + ' ' + count(t) + '</button>').join('');
  const projs = D.projects.map((p) => '<button class="fchip pj' + (hidden.has(p.code) ? '' : ' on') + '" title="' + esc(p.name) + ': click to ' + (hidden.has(p.code) ? 'show' : 'hide') + '" onclick="toggleProj(\'' + p.code + '\')">' + p.code + '</button>').join('') +
    (hidden.size ? '<button class="lnk" onclick="toggleProj(\'*\')">show all</button>' : '');
  return '<div class="toolbar"><div class="segs">' + lay + '</div><div class="fchips">' + projs + '</div><div class="fchips">' + chips + '</div></div>';
}
// blocks shared by both layouts
const link = (p) => '<a class="code" href="#' + p.code + '" title="open ' + esc(p.name) + '">' + p.code + '</a>';
const cProject = (p) => '<div>' + link(p) + ' <span class="sub">' + esc(p.name) + '</span></div><div class="pline"><span class="st ' + esc(p.status.replace(/\s.*/, '')) + '">' + esc(p.status) + '</span> · commit ' + gitCell(p) + '</div>' +
  '<div class="sub ptl" title="' + esc(planRows(p).title) + '">' + esc(planRows(p).short) + '</div>' + flags(p);
const cPlan = (p) => planTable(p, 2, true);
const ndCls = (p) => (pending(p) ? ' has' : p.x.blockers.length ? ' blk-has' : '');
const NDH = '⚠ Needs you · <span class="bh">⚠ Blocked</span>';
// last message / reply with the owner, one line each
function lastTalk(p) {
  const m = p.x.msgs[p.x.msgs.length - 1], r = p.x.replies[p.x.replies.length - 1];
  if (!m && !r) return '';
  const ln = (who, x, cls) => '<div class="tl ' + cls + '" title="' + esc(x.at + ' ' + who + ': ' + x.text) + '"><span class="sub">' + who + ' ' + esc(ago(x.at)) + '</span> ' + esc(x.text) + '</div>';
  const waiting = m && (!r || r.at < m.at);
  return '<div class="talk">' + (m ? ln('you', m, 'you') : '') + (r && (!m || r.at >= m.at) ? ln('owner', r, 'owner') : waiting ? '<div class="tl sub">owner: no reply yet</div>' : '') + '</div>';
}
function dash() {
  const ps = shown();
  const nN = ps.reduce((s, p) => s + pending(p), 0), nB = ps.reduce((s, p) => s + p.x.blockers.length, 0);
  const ndh = NDH + (nN || nB ? ' (' + nN + ' · ' + nB + ')' : '');
  let body;
  if (!ps.length) body = '<div class="box empty">No project matches. <button class="lnk" onclick="toggleProj(\'*\');toggleFilt(\'*\')">show all</button></div>';
  else if (layout === 'cards') {
    body = '<div class="cards">' + ps.map((p) => '<div class="card' + ndCls(p) + '">' + cProject(p) +
      ((pending(p) || p.x.blockers.length || p.x.needs.length) ? '<div class="csec nd' + ndCls(p) + '"><div class="ptitle">' + NDH + '</div>' + needsCell(p) + '</div>' : '') +
      '<div class="csec">' + cPlan(p) + '</div><div class="csec"><div class="ptitle">Run · sessions</div>' + runCell(p) + '</div>' +
      '</div>').join('') + '</div>';
  } else {
    body = '<table class="ptable"><thead><tr><th style="width:200px">Project</th><th style="width:30%">Roadmap / plan</th><th class="hide-s" style="width:24%">Run · sessions</th><th>' + ndh + '</th></tr></thead><tbody>' +
      ps.map((p) => '<tr class="p"><td>' + cProject(p) + '</td><td>' + cPlan(p) + '</td><td class="hide-s">' + runCell(p) + '</td><td class="nd' + ndCls(p) + '">' + needsCell(p) + '</td></tr>').join('') + '</tbody></table>';
  }
  return toolbar() + body +
    '<div class="legend"><span>plan: <span class="mark done">✓ done</span> · <span class="mark doing">doing</span> · <span class="mark todo">todo</span> · <span class="mark blocked">blocked</span></span><span class="sess-l">sessions: <span class="sess"><span></span></span> idle <span class="sess"><span class="busy"></span></span> working <span class="sess"><span class="waiting"></span></span> waiting</span><span>click a project code for its page</span></div>';
}
// Messages to owners: one line in the project's USER-ANSWERS.md (id MSG); the owner's answers-watch wakes it and it
// replies in ONE line in .planning/prompts/OWNER-REPLIES.md, shown here. code null = the dashboard box (one or all).
let msgTo = pref('msgTo', '*');
function thread(p, n) {
  const t = [...p.x.msgs.map((m) => ({ at: m.at, who: 'you', text: m.text })), ...p.x.replies.map((r) => ({ at: r.at, who: 'owner', text: r.text }))]
    .sort((a, b) => (a.at < b.at ? -1 : 1)).slice(-n);
  return t.length ? '<div class="thread">' + t.map((m) => '<div class="tm ' + m.who + '"><span class="sub">' + esc(m.at.slice(5)) + ' ' + m.who + '</span> ' + esc(m.text) + '</div>').join('') + '</div>' : '';
}
function composer(code, small) {
  const dis = STATIC ? ' disabled' : '', id = code || 'all', arg = code ? '\'' + code + '\'' : 'null';
  const sel = code ? '' : '<select id="msg-to" onchange="msgTo=this.value;setPref(\'msgTo\',this.value)"' + dis + '><option value="*"' + (msgTo === '*' ? ' selected' : '') + '>all owners</option>' + D.projects.map((p) => '<option value="' + p.code + '"' + (msgTo === p.code ? ' selected' : '') + '>' + p.code + ' owner</option>').join('') + '</select>';
  return '<div class="msgbox' + (small ? ' sm' : '') + '">' + sel + '<textarea id="msg-' + id + '" rows="1"' + dis + ' placeholder="' + (code ? 'Message to ' + code + ' owner' : 'Message to the owner(s)') + '… (Ctrl+Enter)" onkeydown="if(event.key===\'Enter\'&&(event.ctrlKey||event.metaKey))sendMsg(' + arg + ')"></textarea><button class="pill def"' + dis + ' onclick="sendMsg(' + arg + ')">Send</button>' +
    '<span class="nerr" id="msg-e-' + id + '"></span></div>';
}
async function sendMsg(code) {
  const id = code || 'all', box = document.getElementById('msg-' + id), e = document.getElementById('msg-e-' + id);
  const text = (box && box.value || '').trim();
  if (!text) return;
  const to = code ? [code] : msgTo === '*' ? D.projects.filter((p) => !hidden.has(p.code)).map((p) => p.code) : [msgTo];
  try {
    for (const c of to) {
      const r = await fetch('/api/answer', { method: 'POST', headers: { 'content-type': 'application/json', 'x-answer-token': TOKEN }, body: JSON.stringify({ code: c, id: 'MSG', q: 'message to the owner, reply in ONE line', kind: 'message', choice: 'message', note: text }) });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(c + ': ' + (j.error || r.status));
    }
    box.value = ''; if (e) e.textContent = ''; load();
  } catch (x) { if (e) e.textContent = 'Not sent: ' + (x.message || x); }
}
function project(code) {
  const p = D.projects.find((x) => x.code === code);
  if (!p) return '<p>Unknown project ' + esc(code) + '</p>';
  const x = p.x, gsd = p.kind && p.kind.startsWith('gsd');
  const head = '<div class="ph"><button class="back" onclick="go(\'dash\')">← Dashboard</button><span class="code">' + p.code + '</span><span>' + esc(p.name) + '</span><span class="st ' + esc(p.status.replace(/\s.*/, '')) + '">' + esc(p.status) + '</span><span class="sub">' + esc(p.plan) + (p.run_state ? ' + run' : '') + '</span></div>';
  const needs = '<div class="box needs' + (pending(p) ? ' has' : x.blockers.length ? ' blk' : '') + '"><h2>⚠ Needs you · <span class="bh">⚠ Blocked</span></h2>' + (x.needs.length || x.blockers.length || x.stale.length ? needsCell(p, true) : '<div class="ok">Nothing ✓</div>') + '</div>';
  const plan = '<div class="box">' + planTable(p, null) + (gsd ? '<dl class="kv" style="margin-top:8px"><dt>Status</dt><dd>' + esc(String(p.gsd_status || '').replace(/_/g, ' ')) + '</dd><dt>Last plan</dt><dd title="' + esc(p.next) + '">' + esc(short(p.next, 90)) + '</dd></dl>' : '') + '</div>';
  const lanes = D.board.filter((r) => r.project === code && r.section === 'lanes');
  const run = '<div class="box"><h2>Run' + (p.run_title ? ' · ' + esc(p.run_title) : '') + (p.board_updated ? ' · status ' + esc(p.board_updated.slice(11) || p.board_updated) + ' (' + esc(ago(p.board_updated)) + ' ago)' : '') + '</h2>' +
    (chips(p, 90) || '<div class="empty">no live sessions</div>') +
    (p.run_state ? '<dl class="kv" style="margin-top:6px"><dt>State</dt><dd title="' + esc(p.run_state) + '">' + esc(first(p.run_state, 80)) + '</dd>' + (p.run_budget ? '<dt>Budget</dt><dd title="' + esc(p.run_budget) + '">' + esc(first(p.run_budget, 60)) + '</dd>' : '') + '</dl>' : '<div class="empty">No supervisor status file.</div>') +
    (lanes.length ? '<table class="dt" style="margin-top:8px"><thead><tr><th>Lane</th><th>State</th><th>Beat</th></tr></thead><tbody>' + lanes.map((r) => '<tr><td title="' + esc(r.name) + '">' + esc(short(r.name.split('·')[0].replace(/\(.*?\)/g, '').trim(), 22)) + '</td><td title="' + esc(r.state + (r.detail ? '\n' + r.detail : '')) + '">' + esc(first(r.state, 60)) + '</td><td class="sub">' + esc(r.heartbeat) + '</td></tr>').join('') + '</tbody></table>' : '') + '</div>';
  const commits = D.board.filter((r) => r.project === code && r.section === 'commits');
  const gitb = '<div class="box"><h2>Git · ' + esc(p.branch) + ' · ' + (p.commits_7d || 0) + ' commits / 7 d · ' + (p.dirty || 0) + ' uncommitted</h2><table class="dt"><tbody>' +
    commits.slice(0, 6).map((c) => '<tr><td class="n">' + esc((c.start || '').slice(5).replace('T', ' ')) + '</td><td class="sub" style="white-space:nowrap">' + esc(c.lane) + '</td><td title="' + esc(c.name) + '">' + esc(short(c.name, 70)) + '</td></tr>').join('') + '</tbody></table></div>';
  const owner = '<div class="box"><h2>Owner</h2>' + (thread(p, 8) || '<div class="empty">No messages yet.</div>') + composer(p.code) + '</div>';
  return head + needs + '<section class="cols"><div style="display:grid;gap:12px;align-content:start">' + plan + gitb + '</div>' + run + '</section>';
}
// Dependencies tab: per project, phases in order, each with what it waits on. "Phase N" refs show met (done) or open;
// anything else (user action, GPU slot, another project) is an external wait.
function depsOf(r) {
  const t = String(r.depends || ''), nums = [...t.matchAll(/\bPhase\s+(\d+(?:\.\d+)?)/gi)].map((m) => m[1]);
  const ext = t.split(/[;,]/).map((x) => x.trim()).filter((x) => x && !/^(nothing|none)\b/i.test(x) && !/^Phase\s+\d+(\.\d+)?(\s+plans?\b.*)?$/i.test(x));
  if (/^(nothing|none)\b/i.test(t)) nums.length = 0; // "Nothing (Phase 1 deferred)" is a note, not a dependency
  return { nums, ext, none: /^(nothing|none)\b/i.test(t) || !t };
}
function depsView() {
  const out = D.projects.map((p) => {
    const ph = D.phases.filter((r) => r.project === p.code && r.state !== 'backlog');
    const byNum = {}; ph.forEach((r) => { byNum[String(parseFloat(r.num))] = r; });
    const blockers = p.x.blockers.map((b) => '<div class="need blkd"><span class="kd b">blocked</span><b>' + esc(b.who) + '</b>: ' + esc(b.text) + '</div>').join('');
    if (!ph.length) {
      const st = D.board.filter((r) => r.project === p.code && r.section === 'plan');
      return '<div class="box"><h2>' + esc(p.code) + ' · ' + esc(p.name) + '</h2>' + (st.length ? '<div class="sub">plan-lite: steps run in order; the first open step is current.</div>' + st.map((r, i) => '<div class="dep"><span class="dn ' + esc(r.state) + '">' + esc(r.num) + '</span> ' + esc(r.name) + ' <span class="tag">' + esc(r.state) + '</span>' + (i && st[i - 1].state !== 'done' && r.state !== 'done' ? ' <span class="sub">← waits on step ' + esc(st[i - 1].num) + '</span>' : '') + '</div>').join('') : '<div class="empty">no phases</div>') + blockers + '</div>';
    }
    const rows = ph.map((r) => {
      const d = depsOf(r), st = (n) => (byNum[String(parseFloat(n))] || {}).state;
      const links = d.nums.map((n) => { const ok = st(n) === 'done'; return '<span class="tag ' + (ok ? 'ok' : 'open') + '" title="' + esc((byNum[String(parseFloat(n))] || {}).name || '') + '">' + (ok ? '✓ ' : '⏳ ') + 'Phase ' + esc(n) + '</span>'; }).join(' ');
      const ex = d.ext.map((e) => '<span class="tag ext" title="' + esc(e) + '">⛓ ' + esc(e.length > 70 ? e.slice(0, 68) + '…' : e) + '</span>').join(' ');
      const wait = r.state !== 'done' && (d.nums.some((n) => st(n) !== 'done') || d.ext.length);
      return '<div class="dep' + (r.state === 'running' ? ' cur' : '') + '"><span class="dn ' + esc(r.state) + '">' + esc(r.num) + '</span> <b>' + esc(r.name) + '</b> <span class="tag">' + esc(r.state) + '</span>' + (wait ? ' <span class="kd b">waiting</span>' : '') +
        '<div class="needs-line">' + (d.none && !ex ? '<span class="sub">no dependencies</span>' : '<span class="sub">needs →</span> ' + links + ' ' + ex) + '</div></div>';
    }).join('');
    return '<div class="box"><h2>' + esc(p.code) + ' · ' + esc(p.name) + '</h2>' + rows + blockers + '</div>';
  }).join('');
  return '<section style="display:grid;gap:12px">' + out + '</section><style>.dep{padding:6px 0;border-top:1px solid #8884}.dn{display:inline-block;min-width:26px;text-align:center;border-radius:4px;background:#8883;padding:0 4px}.dn.done{background:#2a7}.dn.running{background:#d90}.needs-line{margin-left:34px;font-size:12px}.tag.ok{color:#2a7}.tag.open{color:#d90}.tag.ext{color:#c55}.dep.cur{background:#d902}</style>';
}
function render() {
  if (!D) { $('#app').textContent = err ? 'Error: ' + err : 'Loading…'; return; }
  const nNeeds = (p) => pending(p) + p.x.blockers.length;
  const tabs = '<nav><button class="' + (view === 'dash' ? 'on' : '') + '" onclick="go(\'dash\')">Dashboard</button><button class="' + (view === 'deps' ? 'on' : '') + '" onclick="go(\'deps\')">Dependencies</button>' + D.projects.map((p) => '<button class="' + (view === p.code ? 'on' : '') + '" onclick="go(\'' + p.code + '\')">' + p.code + (nNeeds(p) ? '<span class="n">' + nNeeds(p) + '</span>' : '') + '</button>').join('') + '</nav>';
  const metaTip = 'read ' + (D.snapshot_at || '').slice(11) + ' in ' + D.took_ms + ' ms' + (STATIC ? ', file rewritten every ' + (D.every_min || 2) + ' min, page reloads every 60 s' : ', refresh every 5 s');
  const meta = '<span class="meta" title="' + esc(metaTip) + '"><span class="live' + (err ? ' err' : '') + '"></span>' + (err ? 'error: ' + esc(err) + ' · ' : '') + esc((D.snapshot_at || '').slice(11)) + (STATIC ? ' · <a href="' + LIVE + '" target="_blank">live ↗</a>' : '') + '</span>';
  const y = window.scrollY;
  $('#app').innerHTML = '<header><h1>Projects progress</h1>' + meta + tabs + '</header>' + (view === 'dash' ? dash() : view === 'deps' ? depsView() : project(view));
  window.scrollTo(0, y);
}
load(); if (STATIC) setInterval(() => location.reload(), 60000); else setInterval(load, 5000);
</script></body></html>`;

module.exports = { enrich, answer, PAGE };
