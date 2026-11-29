#!/usr/bin/env node
// Shared WAS copy (SFL-Apex version, newest). Run from the project root: node ~/.claude/hooks/gsd-gantt.js [--plain]
// Wall-clock Gantt of GSD phase progress. gsd-autonomous appends `node ~/.claude/hooks/gsd-gantt.js --plain` output to its final message.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const git = args => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });

const ROOT = process.env.CLAUDE_PROJECT_DIR || process.cwd(); // shared WAS copy: run from the project root
const W = 48, SHOW_DONE = 3, SHOW_NEXT = 3, DEF_DP = 15 * 60, CHAIN_GAP = 90 * 60;
const NOW = process.env.GSD_GANTT_NOW ? Date.parse(process.env.GSD_GANTT_NOW) / 1000 : Date.now() / 1000;
const STAGES =['D/P', 'exec', 'review', 'fix', 'verify'];

function trigger(raw) {
  if (process.argv.includes('--force') || process.argv.includes('--plain') || process.env.GSD_GANTT === '1') return true;
  try {
    const { transcript_path } = JSON.parse(raw || '{}');
    return !!transcript_path && fs.readFileSync(transcript_path, 'utf8').match(/"skill":"gsd-autonomous"|<command-name>\/gsd-autonomous</);
  } catch { return false; }
}

function firstCommits() {
  const out = git(['log', '--reverse', '--format=@%at', '--name-only', '--', '.planning/phases']);
  const first = new Map(), last = new Map();
  let t = 0;
  for (const l of out.split('\n')) {
    if (l[0] === '@') { t = +l.slice(1); continue; }
    if (!l) continue;
    if (t > NOW) continue;
    if (!first.has(l)) first.set(l, t);
    last.set(l, t);
  }
  return { first, last };
}

function fixCommits(num) {
  const out = git(['log', '--format=%at^%s', '--fixed-strings', `--grep=fix(${num})`]);
  const m = new Map();
  for (const l of out.split('\n')) {
    const [t, s] = l.split('^');
    const id = /\b((?:CR|WR|IN)-\d+)/.exec(s || '');
    if (id && +t <= NOW) m.set(id[1], +t);
  }
  return m;
}

function roadmapPhases() {
  const txt = fs.readFileSync(path.join(ROOT, '.planning/ROADMAP.md'), 'utf8');
  const out = [];
  for (const m of txt.matchAll(/^- \[([ x])\] \*\*Phase (\d+(?:\.\d+)?): ([^*]+)\*\*/gm)) out.push({ checked: m[1] === 'x', num: m[2], name: m[3].trim() });
  for (const m of txt.matchAll(/^#{2,4} Phase (\d+(?:\.\d+)?): (.+?)\s*(?:\(INSERTED\))?\s*$/gm))
    if (!out.some(p => p.num === m[1])) out.push({ checked: false, num: m[1], name: m[2].trim() });
  const key = n => n.split('.').map(Number);
  return out.sort((a, b) => { const x = key(a.num), y = key(b.num); return x[0] - y[0] || (x[1] || 0) - (y[1] || 0); });
}

function phaseData(dir, num, fc) {
  const rel = `.planning/phases/${dir}`;
  const t = f => fc.first.get(`${rel}/${f}`);
  const files = fs.readdirSync(path.join(ROOT, rel));
  const pick = re => files.filter(f => re.test(f)).map(t).filter(Boolean);
  const plans = pick(/-PLAN\.md$/), sums = pick(/-SUMMARY\.md$/);
  const ctx = t(`${num}-CONTEXT.md`);
  const dpEnd = Math.min(...[ctx, ...plans].filter(Boolean));
  const ends = [
    isFinite(dpEnd) ? dpEnd : undefined,
    sums.length && sums.length >= plans.length ? Math.max(...sums) : undefined,
    t(`${num}-REVIEW.md`),
    t(`${num}-REVIEW-FIX.md`),
    t(`${num}-VERIFICATION.md`),
  ];
  let hi = 0;
  for (let i = 0; i < ends.length; i++) if (ends[i]) hi = ends[i] = Math.max(ends[i], hi);
  return { ends, progress: sums.length ? Math.max(...sums) : undefined, plans: plans.length, sums: sums.length, dir: rel };
}

function main(raw) {
  if (!trigger(raw)) return;
  const now = NOW;
  const fc = firstCommits();
  const dirs = fs.readdirSync(path.join(ROOT, '.planning/phases'));
  const road = roadmapPhases().filter(p => !p.num.startsWith('999'));
  const rows = [];
  let prevEnd;
  for (const p of road) {
    const dir = dirs.find(d => d.startsWith(p.num.padStart(2, '0') + '-') || d.startsWith(p.num + '-'));
    const r = { num: p.num, name: p.name, ends: [], state: 'todo' };
    if (dir) {
      Object.assign(r, phaseData(dir, p.num, fc));
      const known = r.ends.filter(Boolean);
      if (known.length) {
        const firstEnd = Math.min(...known);
        r.start = prevEnd && firstEnd - prevEnd <= CHAIN_GAP && firstEnd > prevEnd ? prevEnd : firstEnd - DEF_DP;
        r.state = r.ends[4] || p.checked ? 'done' : 'active';
        r.end = r.ends[4] || Math.max(...known, r.progress || 0);
        // planned while the previous phase was still running: the clock starts when that one ended
        if (prevEnd && r.start < prevEnd && r.end > prevEnd) { r.start = prevEnd; r.ends = r.ends.map(e => e && Math.max(e, prevEnd)); }
        prevEnd = r.end;
      }
    }
    rows.push(r);
  }
  const lastData = rows.map(r => r.state !== 'todo').lastIndexOf(true);
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].state === 'todo' && i < lastData) rows.splice(i, 1);
  const done = rows.filter(r => r.state === 'done');
  const durs = done.slice(-5).map(r => r.end - r.start);
  const avg = durs.length ? durs.reduce((a, b) => a + b, 0) / durs.length : 3600;
  const stageAvg = STAGES.map((_, i) => {
    const v = done.slice(-5).filter(r => r.ends[i]).map(r => r.ends[i] - Math.max(r.start, ...r.ends.slice(0, i).filter(Boolean))).filter(x => x > 0);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : avg / 5;
  });

  let active = rows.find(r => r.state === 'active');
  let cursor = now;
  if (active) {
    let eta = active.start, open = true;
    for (let i = 0; i < 5; i++) {
      if (active.ends[i]) { eta = active.ends[i]; continue; }
      eta = open ? Math.max(now, eta + stageAvg[i]) : eta + stageAvg[i];
      open = false;
    }
    active.eta = eta;
    cursor = active.eta;
  }
  for (const r of rows.filter(r => r.state === 'todo')) { r.start = cursor; r.end = cursor + avg; r.eta = r.end; cursor = r.end; }

  const ai = rows.indexOf(active || done[done.length - 1]);
  const shown = rows.filter((r, i) => (r.state === 'done' && i >= ai - SHOW_DONE) || r === active || (r.state === 'todo' && rows.slice(0, i).filter(x => x.state === 'todo').length < SHOW_NEXT));
  if (!shown.length) return;
  const hh = t => new Date(t * 1000).toTimeString().slice(0, 5);
  const LBL = 26;
  const pad = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s.padEnd(n));
  const GAPW = 0.04;

  function scale(spans) {
    const t0 = Math.min(...spans.map(s => s[0])), t1 = Math.max(...spans.map(s => s[1]));
    const busy = spans.slice().sort((a, b) => a[0] - b[0]);
    const gaps = [];
    let reach = busy[0][1];
    for (const [a, z] of busy.slice(1)) { if (a - reach > CHAIN_GAP) gaps.push([reach, a]); reach = Math.max(reach, z); }
    const live = (t1 - t0) - gaps.reduce((s, [a, z]) => s + z - a, 0);
    const g = live * GAPW / (1 - GAPW * gaps.length || 1);
    const pos = t => { let x = t - t0; for (const [a, z] of gaps) { if (t >= z) x -= (z - a) - g; else if (t > a) x -= (t - a) - g * (t - a) / (z - a); } return x / (live + g * gaps.length || 1); };
    const col = t => Math.max(0, Math.min(W - 1, Math.round(pos(t) * (W - 1))));
    const gapCols = gaps.map(([a, z]) => Math.round((col(a) + col(z)) / 2));
    const nowC = col(now);
    const step = ([5 / 60, 0.25, 0.5, 1, 2, 3, 4, 6, 12, 24].find(h => live / 3600 / h <= 7) || 24) * 3600;
    const axis = Array(W).fill(' '), ticks = Array(W).fill(' ');
    for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
      if (gaps.some(([a, z]) => t > a && t < z)) continue;
      const c = col(t), s = hh(t);
      ticks[c] = '┊';
      if (c + s.length <= W && axis.slice(Math.max(0, c - 1), c + s.length + 1).every(x => x === ' ')) for (let k = 0; k < s.length; k++) axis[c + k] = s[k];
    }
    for (const c of gapCols) ticks[c] = '≈';
    const finish = b => { if (now >= t0 && now <= t1 && b[nowC] === ' ') b[nowC] = '┃'; for (const c of gapCols) if (b[c] === ' ') b[c] = '≈'; return b.join(''); };
    return {
      head: (label = '') => [pad(label, LBL) + axis.join(''), ' '.repeat(LBL) + ticks.join('')],
      bar: segs => { const b = Array(W).fill(' '); for (const [a, z, ch] of segs) for (let c = col(a); c <= col(z); c++) b[c] = ch; return finish(b); },
      ticksAt: ts => { const b = Array(W).fill(' '); for (const t of ts) b[col(t)] = '│'; return finish(b); },
    };
  }

  const M = scale(shown.map(r => [r.start, r.eta || r.end]).concat([[now, now]]));
  const lines = M.head();
  for (const r of shown) {
    const mark = r.state === 'done' ? '✓' : r.state === 'active' ? '◐' : '·';
    const segs = r.state === 'done' ? [[r.start, r.end, '█']]
      : r.state === 'active' ? [[r.start, r.end, '█'], [r.end, now, '▓'], [now, r.eta, '░']]
      : [[r.start, r.end, '░']];
    const tail = r.state === 'active' ? ` ETA ${hh(r.eta)}` : r.state === 'done' ? ` ${Math.round((r.end - r.start) / 60)}m` : '';
    lines.push(pad(`P${r.num} ${mark} ${r.name}`, LBL) + M.bar(segs) + tail);
  }

  const focus = active || done[done.length - 1];
  if (focus) {
    const st = [];
    let prev = focus.start, open = focus === active;
    STAGES.forEach((s, i) => {
      const e = focus.ends[i];
      if (e) { st.push([s, '✓', [[prev, e, '█']], Math.round((e - prev) / 60) + 'm']); prev = e; }
      else if (open) { const z = Math.max(now, prev + stageAvg[i]); st.push([s, '◐', [[prev, now, '▓'], [now, z, '░']], `running ${Math.round((now - prev) / 60)}m`]); prev = z; open = false; }
      else if (focus !== active) st.push([s, '·', [], '']);
      else { st.push([s, '·', [[prev, prev + stageAvg[i], '░']], '']); prev += stageAvg[i]; }
    });
    const spans = [[focus.start, prev]];
    if (focus === active) spans.push([now, now]);
    const S = scale(spans);
    lines.push('', ...S.head(`P${focus.num} ${focus === active ? '◐' : '✓'} stages`));
    for (const [s, mark, segs, note] of st) {
      const extra = s === 'exec' && focus.plans ? ` · ${focus.sums}/${focus.plans} plans` : '';
      lines.push(pad(`  ${s} ${mark}`, LBL) + S.bar(segs) + ' ' + note + extra);
    }
    const revPath = path.join(ROOT, focus.dir, `${focus.num}-REVIEW.md`);
    if (fs.existsSync(revPath)) {
      const ids = [...new Set(fs.readFileSync(revPath, 'utf8').match(/^#+ *(?:CR|WR|IN)-\d+/gm) || [])].map(s => s.replace(/^#+ */, ''));
      const fixPath = path.join(ROOT, focus.dir, `${focus.num}-REVIEW-FIX.md`);
      const fixTxt = fs.existsSync(fixPath) ? fs.readFileSync(fixPath, 'utf8') : '';
      const fx = fixCommits(focus.num);
      const glyph = id => fx.has(id) ? '✓' : focus.ends[3] && fixTxt.includes(id) ? '⊘' : '·';
      const grp = k => ids.filter(i => i.startsWith(k)).map(glyph).join('');
      lines.push(pad(`  fixes ${fx.size}/${ids.length}`, LBL) + S.ticksAt([...fx.values()]) + ` CR ${grp('CR')} WR ${grp('WR')} IN ${grp('IN')}`);
    }
  }

  const last = shown[shown.length - 1];
  lines.push(' '.repeat(LBL) + `┃ now ${hh(now)} · ${rows.filter(r => r.state === 'done').length}/${rows.length} phases · ETA P${last.num} ${hh(last.eta || last.end)}`);
  process.stdout.write(process.argv.includes('--plain') ? lines.join('\n') + '\n' : JSON.stringify({ systemMessage: '\n' + lines.join('\n') }));
}

let raw = '';
if (process.stdin.isTTY) main('');
else { process.stdin.on('data', d => (raw += d)); process.stdin.on('end', () => { try { main(raw); } catch (e) { if (process.env.DBG) console.error(e); } }); }
