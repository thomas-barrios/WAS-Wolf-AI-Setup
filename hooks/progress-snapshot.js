#!/usr/bin/env node
// Shared WAS copy. Snapshot of every project listed in ~/.claude/progress-projects.json for the central
// "Projects Progress" dashboard (skill: progress-board). Reads only: GSD .planning/STATE.md + ROADMAP.md,
// .planning/phases/, the supervisor board .planning/prompts/SUPERVISOR-STATUS.md, and git. Writes
// <out>/projects.json, phases.json and board.json ({rows, meta}) for upload as the dashboard's three data files.
//
//   node ~/.claude/hooks/progress-snapshot.js            -> writes files, prints {changed, files, board, oldAssets}
//   node ~/.claude/hooks/progress-snapshot.js --pushed <projectsId> <phasesId> <boardId>
//                                                        -> records what was uploaded (next run compares to it)
//   options: --config <file>  --out <dir>  --force (report changed even if equal)  --no-fetch (skip git fetch)
// A repo whose HEAD is behind its upstream (worked on another PC) is read from the upstream commit.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const HOME = path.join(os.homedir(), '.claude');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const CONFIG = opt('--config', [path.join(HOME, 'progress-projects.json'), path.join(__dirname, '..', 'progress-projects.json')].find((f) => fs.existsSync(f)));
const STATE = path.join(HOME, 'state', 'progress-board.json');
const OUT = opt('--out', path.join(HOME, 'state', 'progress-board'));
let NOW = new Date(); // reset by collect(), so a long-running server (progress-serve.js) gets fresh times

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : null;

if (require.main === module && argv[0] === '--pushed') {
  const st = readJson(STATE, {});
  const cur = readJson(path.join(OUT, 'snapshot.json'), {});
  // accepts asset ids or /_blob/<id> urls (Git Bash rewrites a leading /_blob, so only the id is kept)
  const id = (u) => (/([0-9a-f]{32})/.exec(u || '') || [])[1] || null;
  const ids = [id(argv[1]), id(argv[2]), id(argv[3])];
  if (ids.some((x) => !x)) { console.error('usage: --pushed <projectsId> <phasesId> <boardId> (asset ids or /_blob/<id>)'); process.exit(2); }
  st.lastHash = cur.hash; st.pushedAt = iso(NOW);
  st.assets = { projects: `/_blob/${ids[0]}`, phases: `/_blob/${ids[1]}`, board: `/_blob/${ids[2]}` };
  st.assetIds = ids;
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify(st, null, 2));
  console.log(JSON.stringify({ recorded: st.assets, hash: st.lastHash }));
  process.exit(0);
}

function loadConfig(file = CONFIG) {
  if (!file) throw new Error('No progress-projects.json in ~/.claude or the WAS repo');
  const c = readJson(file, null);
  if (!c || !Array.isArray(c.projects)) throw new Error(`Bad config ${file}`);
  // Machines keep repos in different places (Note5 C:\Projects, DCS4 D:\Projects): first root that exists wins,
  // and each relative dir (or one of its "alt" names) is resolved to an absolute path that has a .git.
  const roots = [c.root, ...(c.roots || []), 'C:\\Projects', 'D:\\Projects'].filter(Boolean);
  c.root = roots.find((r) => fs.existsSync(r)) || c.root;
  for (const p of c.projects) {
    if (!p.dir || path.isAbsolute(p.dir)) continue;
    const hit = roots.flatMap((r) => [p.dir, ...(p.alt || [])].map((d) => path.join(r, d)))
      .find((d) => fs.existsSync(path.join(d, '.git')));
    if (hit) p.dir = hit;
  }
  return c;
}

function git(dir, args) {
  try { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return ''; }
}

// A repo worked on another PC (e.g. SFL, GTM on DCS4) can be far behind its upstream here. When HEAD is behind
// @{u}, every read below comes from the upstream commit instead of the working tree (fetchAll keeps it fresh).
const REFS = new Map(); // root -> upstream sha, or null = read the working tree
function pickRef(root) {
  const behind = Number(git(root, ['rev-list', '--count', 'HEAD..@{u}']) || 0);
  const ref = behind > 0 ? git(root, ['rev-parse', '@{u}']) || null : null;
  REFS.set(root, ref);
  return { ref, behind };
}
const tip = (root) => REFS.get(root) || 'HEAD';
function rd(root, rel) {
  const ref = REFS.get(root);
  if (!ref) return read(path.join(root, rel));
  return git(root, ['show', ref + ':' + rel]) || null;
}
// git fetch in every configured repo (remote refs only; working trees untouched). sync: for the CLI.
function fetchAll(cfg, { sync = false } = {}) {
  const { execFile } = require('child_process');
  for (const p of cfg.projects) {
    const root = path.isAbsolute(p.dir) ? p.dir : path.join(cfg.root || 'C:\Projects', p.dir);
    if (!fs.existsSync(path.join(root, '.git'))) continue;
    if (sync) { try { execFileSync('git', ['fetch', '-q'], { cwd: root, timeout: 30000, stdio: 'ignore' }); } catch { /* offline */ } }
    else execFile('git', ['fetch', '-q'], { cwd: root, timeout: 60000 }, () => {});
  }
}

function frontmatter(txt) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(txt || '');
  const out = {};
  if (!m) return out;
  let parent = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^(\s*)([\w-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const v = kv[3].replace(/^["']|["']$/g, '').trim();
    if (!kv[1] && v === '') { parent = kv[2]; out[parent] = {}; continue; }
    if (kv[1] && parent) out[parent][kv[2]] = v; else { parent = null; out[kv[2]] = v; }
  }
  return out;
}

// "### Phase N: ..." section + its "**Depends on**: ..." line -> {num: text}
function roadmapDeps(txt) {
  const out = {};
  if (!txt) return out;
  let cur = null;
  for (const l of txt.split(/\r?\n/)) {
    const h = /^#{2,4}\s*Phase (\d+(?:\.\d+)?)\b/.exec(l);
    if (h) { cur = h[1]; continue; }
    const d = cur && /^\*{0,2}Depends on\*{0,2}:?\*{0,2}:?\s*(.+)$/i.exec(l);
    if (d) { out[cur] = d[1].trim(); cur = null; }
  }
  return out;
}

function roadmapPhases(txt) {
  const out = [];
  if (!txt) return out;
  const re = /^- \[([ x])\] (~~)?\*{0,2}Phase (\d+(?:\.\d+)?):\s*([^*~\n]+?)\s*(?:\*\*|~~|\s-\s|\s—\s|\(|$)(.*)$/gm;
  for (const m of txt.matchAll(re)) {
    if (out.some((p) => p.num === m[3])) continue;
    const rest = m[0];
    out.push({ num: m[3], name: m[4].replace(/\s*\(.*$/, '').trim(), checked: m[1] === 'x',
      deferred: m[1] !== 'x' && (!!m[2] || /\(DEFERRED/i.test(rest)) });
  }
  return out;
}

function phaseDirs(root) {
  const ref = REFS.get(root);
  if (ref) {
    const map = new Map();
    for (const l of git(root, ['ls-tree', '-r', '--name-only', ref, '--', '.planning/phases']).split('\n')) {
      const m = /^\.planning\/phases\/((\d+(?:\.\d+)?)-[^/]+)\/([^/]+)$/.exec(l);
      if (!m) continue;
      const k = String(parseFloat(m[2]));
      const d = map.get(k) || { dir: m[1], plans: 0, summaries: 0, verified: false };
      if (/-PLAN\.md$/.test(m[3])) d.plans++;
      if (/-SUMMARY\.md$/.test(m[3])) d.summaries++;
      if (/-VERIFICATION\.md$/.test(m[3])) d.verified = true;
      map.set(k, d);
    }
    return map;
  }
  const dir = path.join(root, '.planning', 'phases');
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return new Map(); }
  const map = new Map();
  for (const n of names) {
    const m = /^(\d+(?:\.\d+)?)-/.exec(n);
    if (!m) continue;
    const files = fs.readdirSync(path.join(dir, n));
    map.set(String(parseFloat(m[1])), {
      dir: n,
      plans: files.filter((f) => /-PLAN\.md$/.test(f)).length,
      summaries: files.filter((f) => /-SUMMARY\.md$/.test(f)).length,
      verified: files.some((f) => /-VERIFICATION\.md$/.test(f)),
    });
  }
  return map;
}

function phaseTimes(root) {
  // first / last commit time per .planning/phases/<dir>
  const out = git(root, ['log', '--reverse', '--format=@%at', '--name-only', tip(root), '--', '.planning/phases']);
  const t = new Map();
  let at = 0;
  for (const l of out.split('\n')) {
    if (l[0] === '@') { at = +l.slice(1); continue; }
    const m = /^\.planning\/phases\/([^/]+)\//.exec(l);
    if (!m || !at) continue;
    const cur = t.get(m[1]) || { first: at, last: at };
    cur.first = Math.min(cur.first, at); cur.last = Math.max(cur.last, at);
    t.set(m[1], cur);
  }
  return t;
}

const clean = (t) => String(t || '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[`*]/g, '').trim();
function mdTables(txt) {
  // [{heading, cols, rows}] for every markdown table; heading = nearest ## above it ('' = top of file)
  const out = []; let heading = ''; let cur = null;
  for (const line of txt.split(/\r?\n/)) {
    const h = /^##\s+(.+)$/.exec(line);
    if (h) { heading = h[1].trim(); cur = null; continue; }
    if (!/^\s*\|/.test(line)) { cur = null; continue; }
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(clean);
    if (!cur) { cur = { heading, cols: cells, rows: [] }; out.push(cur); continue; }
    if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
    cur.rows.push(cells);
  }
  return out;
}
function boardRows(root, code) {
  const txt = rd(root, '.planning/prompts/SUPERVISOR-STATUS.md');
  if (!txt) return [];
  const rows = [];
  for (const t of mdTables(txt)) {
    const lc = t.cols.map((c) => c.toLowerCase());
    const at = (re) => lc.findIndex((c) => re.test(c));
    const isTimeline = /timeline/i.test(t.heading) || (at(/^start/) >= 0 && at(/^end/) >= 0);
    const isLanes = !t.heading && !isTimeline;
    if (!isTimeline && !isLanes) continue;
    t.rows.forEach((r, i) => {
      const get = (re) => { const k = at(re); return k >= 0 ? (r[k] || '') : ''; };
      if (isTimeline) {
        rows.push({ id: `${code}-t${i + 1}`, project: code, section: 'timeline', order: i + 1,
          name: get(/^task/) || r[0], lane: get(/^lane/), start: get(/^start/), end: get(/^end/), state: (get(/^state/) || '').slice(0, 120) });
      } else {
        const used = new Set([0, 1, at(/heartbeat/)]);
        const detail = t.cols.map((c, k) => (used.has(k) || !r[k] || r[k] === '—' ? '' : `${c}: ${r[k]}`)).filter(Boolean).join(' · ');
        rows.push({ id: `${code}-l${i + 1}`, project: code, section: 'lanes', order: i + 1,
          name: r[0], state: (r[1] || '').slice(0, 200), heartbeat: get(/heartbeat/), detail: detail.slice(0, 300) });
      }
    });
  }
  return rows;
}
// plan-lite: root PLAN.md, first table with a Status column (todo / doing / blocked / done <date> <commit>).
// Rows without a value in the first column (sub-rows) are not steps. Returns {fields, rows} or null.
function planLite(root, code) {
  const txt = rd(root, 'PLAN.md');
  if (!txt) return null;
  const t = mdTables(txt).find((x) => x.cols.some((c) => /^status$/i.test(c)));
  if (!t) return null;
  const lc = t.cols.map((c) => c.toLowerCase());
  const iStatus = lc.findIndex((c) => c === 'status');
  const iWhen = lc.findIndex((c) => /done when|gate/.test(c));
  const iStep = lc.findIndex((c, k) => k > 0 && k !== iStatus && k !== iWhen);
  const steps = t.rows.filter((r) => (r[0] || '').trim()).map((r, i) => {
    const st = (r[iStatus] || '').trim();
    const m = /^(done|doing|blocked|todo)\b\s*(\d{4}-\d{2}-\d{2})?\s*([0-9a-f]{6,40})?/i.exec(st);
    const full = r[iStep >= 0 ? iStep : 1] || '';
    const name = (/^(.{1,90}?)(?:\.\s|:\s|$)/.exec(full) || [, full])[1].replace(/\.$/, '');
    return { id: `${code}-p${i + 1}`, project: code, section: 'plan', order: i + 1, num: r[0], name,
      state: m ? m[1].toLowerCase() : (st ? st.slice(0, 40) : 'todo'), start: m && m[2] ? m[2] : '', lane: m && m[3] ? m[3] : '',
      end: iWhen >= 0 ? (r[iWhen] || '').slice(0, 200) : '' };
  });
  if (!steps.length) return null;
  const done = steps.filter((s) => s.state === 'done').length;
  const cur = steps.find((s) => s.state === 'doing') || steps.find((s) => s.state === 'blocked') || steps.find((s) => s.state === 'todo');
  return {
    rows: steps,
    fields: {
      plan_steps_done: done, plan_steps_total: steps.length, plan_pct: Math.round((100 * done) / steps.length),
      plan_step: cur ? `${cur.num} ${cur.name}` : 'all steps done', plan_step_state: cur ? cur.state : 'done',
      plan_done_when: cur ? cur.end : '',
    },
  };
}

function commitRows(root, code) {
  return git(root, ['log', '-8', '--format=%at|%h|%s', tip(root)]).split(/\n/).filter(Boolean).map((l, i) => {
    const [t, h, ...m] = l.split('|');
    return { id: `${code}-c${i + 1}`, project: code, section: 'commits', order: i + 1, name: m.join('|').slice(0, 140), lane: h, start: iso(new Date(+t * 1000)) };
  });
}

function board(root) {
  const txt = rd(root, '.planning/prompts/SUPERVISOR-STATUS.md');
  if (!txt) return {};
  const head = txt.split(/\r?\n/)[0] || '';
  const upd = /updated\s+([0-9-]+\s+[0-9:]+)/.exec(head);
  const state = (/^State:\s*(.+)$/m.exec(txt) || [])[1] || '';
  const sec = /^## Needs the user\s*\r?\n([\s\S]*?)(?:\r?\n## |$)/m.exec(txt);
  let needs = '';
  if (sec) {
    const items = sec[1].split(/\r?\n/).map((l) => l.replace(/^\s*[-*\d.]+\s*/, '').trim()).filter((l) => l && !/^(nothing|none|—|-)\b/i.test(l) && !/^(owner|supervisor):/i.test(l));
    needs = items.length ? items[0].slice(0, 160) + (items.length > 1 ? ` (+${items.length - 1} more)` : '') : '';
  }
  const lastL = (/^Last:\s*(.+)$/m.exec(txt) || [])[1] || '';
  const budget = (/^Budget:\s*(.+)$/m.exec(txt) || [])[1] || '';
  const title = clean(head.replace(/^#\s*/, '').split('·')[0].replace(/^Run status:\s*/i, ''));
  return { board_updated: upd ? upd[1] : '', run_title: title.slice(0, 120), run_state: clean(state).slice(0, 200),
    run_last: clean(lastL).slice(0, 300), run_budget: clean(budget).slice(0, 200), needs: clean(needs) };
}

// Reads every project in cfg now. Returns {projects, phases, board, snapshot_at, hash} (rows of the 3 datasets).
function collect(cfg) {
NOW = new Date();
const projects = [];
const phases = [];
const boardOut = [];
cfg.projects.forEach((p, idx) => {
  const root = path.isAbsolute(p.dir) ? p.dir : path.join(cfg.root || 'C:\\Projects', p.dir);
  const row = { code: p.code, name: p.name || p.code, order: idx + 1, kind: 'git', status: 'missing' };
  if (!fs.existsSync(root)) { projects.push(row); return; }

  const src = pickRef(root);
  const last = git(root, ['log', '-1', '--format=%at|%s', tip(root)]);
  const [lt, ...ls] = last.split('|');
  const since = Math.floor(NOW / 1000) - 7 * 86400;
  Object.assign(row, {
    branch: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    last_commit: lt ? iso(new Date(+lt * 1000)) : null,
    last_commit_msg: ls.join('|').slice(0, 120),
    commits_7d: Number(git(root, ['rev-list', '--count', `--since=${since}`, tip(root)]) || 0),
    dirty: git(root, ['status', '--porcelain']).split('\n').filter(Boolean).length,
    // 'upstream' = this PC's clone is behind; everything shown is read from the upstream commit
    source: src.ref ? 'upstream' : 'local', behind: src.behind,
  });
  const idleDays = row.last_commit ? (NOW - new Date(row.last_commit)) / 86400000 : 999;
  row.status = idleDays <= 2 ? 'active' : idleDays <= 14 ? 'quiet' : 'idle';

  const stateTxt = rd(root, '.planning/STATE.md');
  const fm = frontmatter(stateTxt);
  const rmPhases = roadmapPhases(rd(root, '.planning/ROADMAP.md'));
  if (stateTxt || rmPhases.length) {
    row.kind = 'gsd';
    const pr = fm.progress || {};
    Object.assign(row, {
      milestone: [fm.milestone, fm.milestone_name].filter(Boolean).join(' '),
      phase: fm.current_phase || '',
      phase_name: fm.current_phase_name || '',
      gsd_status: fm.status || '',
      next: (fm.stopped_at || '').slice(0, 160),
      plans_done: pr.completed_plans != null ? Number(pr.completed_plans) : null,
      plans_total: pr.total_plans != null ? Number(pr.total_plans) : null,
    });
    row.pct = row.plans_total ? Math.round((100 * row.plans_done) / row.plans_total) : null;
    const rdeps = roadmapDeps(rd(root, '.planning/ROADMAP.md'));
    const dirs = phaseDirs(root);
    const times = phaseTimes(root);
    const live = rmPhases.filter((x) => !x.deferred && parseFloat(x.num) < 999);
    row.phases_total = live.length;
    row.phases_done = live.filter((x) => x.checked).length;
    for (const ph of rmPhases) {
      const key = String(parseFloat(ph.num));
      const d = dirs.get(key) || {};
      const tm = d.dir ? times.get(d.dir) : null;
      let state = ph.checked ? 'done' : 'planned';
      if (ph.deferred) state = 'deferred';
      else if (parseFloat(ph.num) >= 999) state = 'backlog';
      else if (!ph.checked && String(parseFloat(fm.current_phase)) === key && /exec|plan|progress|verif/i.test(fm.status || '')) state = 'running';
      phases.push({
        id: `${p.code}-${ph.num}`, project: p.code, num: ph.num, name: ph.name.slice(0, 90), state,
        plans: d.plans || 0, plans_done: d.summaries || 0,
        start: tm ? iso(new Date(tm.first * 1000)) : null,
        end: tm ? iso(new Date((state === 'running' ? Math.floor(NOW / 1000) : tm.last) * 1000)) : null,
        depends: (rdeps[ph.num] || '').slice(0, 300),
        order: idx * 10000 + Math.round(parseFloat(ph.num) * 10),
      });
    }
  }
  if (row.kind === 'git') {
    const pl = planLite(root, p.code);
    if (pl) {
      row.kind = 'plan';
      Object.assign(row, pl.fields);
      row.pct = pl.fields.plan_pct;
      boardOut.push(...pl.rows);
    }
  }
  // Standard: every project is GSD or plan-lite. Anything else is flagged, not shown as plain git.
  row.plan = row.kind === 'gsd' ? 'GSD' : row.kind === 'plan' ? 'plan-lite' : 'no plan';
  Object.assign(row, board(root));
  boardOut.push(...boardRows(root, p.code), ...commitRows(root, p.code));
  if (row.run_state) row.kind = row.kind === 'git' ? 'run' : `${row.kind}+run`;
  if (row.needs) row.status = 'needs you';
  else if (/running/i.test(row.run_state || '') || row.gsd_status === 'executing') row.status = idleDays <= 2 ? 'running' : row.status;
  projects.push(row);
});

const snapshot_at = iso(NOW);
projects.forEach((r) => { r.snapshot_at = snapshot_at; });
// hash leaves out the snapshot time and a running phase's end (= now), so only real changes trigger a push
const hash = crypto.createHash('sha256').update(JSON.stringify([
  projects.map(({ snapshot_at: _, ...r }) => r),
  phases.map((r) => (r.state === 'running' ? { ...r, end: null } : r)),
  boardOut,
])).digest('hex').slice(0, 16);
return { projects, phases, board: boardOut, snapshot_at, hash };
}

module.exports = { collect, loadConfig, fetchAll, CONFIG };

if (require.main === module) {
let cfg;
try { cfg = loadConfig(); } catch (e) { console.error(e.message); process.exit(2); }
if (!argv.includes('--no-fetch')) fetchAll(cfg, { sync: true });
const { projects, phases, board: boardOut, snapshot_at, hash } = collect(cfg);
const meta = [
  { label: 'Made by', value: 'node ~/.claude/hooks/progress-snapshot.js (WAS repo hooks/progress-snapshot.js)' },
  { label: 'Inputs', value: 'Each repo: .planning/STATE.md, ROADMAP.md, phases/, prompts/SUPERVISOR-STATUS.md, git log/status' },
  { label: 'Snapshot', value: snapshot_at },
];
fs.mkdirSync(OUT, { recursive: true });
const fP = path.join(OUT, 'projects.json'), fPh = path.join(OUT, 'phases.json'), fB = path.join(OUT, 'board.json');
fs.writeFileSync(fB, JSON.stringify({ rows: boardOut, meta }, null, 1));
fs.writeFileSync(fP, JSON.stringify({ rows: projects, meta }, null, 1));
fs.writeFileSync(fPh, JSON.stringify({ rows: phases, meta }, null, 1));
fs.writeFileSync(path.join(OUT, 'snapshot.json'), JSON.stringify({ hash, snapshot_at }));
const st = readJson(STATE, {});
console.log(JSON.stringify({
  changed: argv.includes('--force') || st.lastHash !== hash,
  board: cfg.board || null,
  files: [fP, fPh, fB],
  oldAssets: st.assetIds || [],
  projects: projects.map((r) => `${r.code}: ${r.status}${r.pct != null ? ` ${r.pct}%` : ''}${r.needs ? ' · needs: ' + r.needs : ''}`),
}, null, 1));
}
