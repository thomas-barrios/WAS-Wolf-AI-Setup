#!/usr/bin/env node
// Standing usage rules for the monitor (WAS-Decision11-context-cap, WAS-Decision13-pace, global CLAUDE.md § Usage).
//   node ~/.claude/hooks/pace-check.js [--json]
// Prints { pace:{ d7, reset, cap, usedToday, allowed, status }, big:[{ name, k }] }
//   pace.cap        = daily cap in 7-day points: remaining % at midnight / days left to the reset (from usage-history.jsonl)
//   pace.allowed    = cap × share of the day gone (at least a quarter, so an early burst still counts)
//   pace.status     = 'ok' (≤ allowed), 'over' (> allowed), 'warn' (> allowed × 1.2: the monitor warns everyone)
//   big             = live sessions whose context is over 150k tokens (last assistant turn: input + cache read + cache write)
// Read-only except ~/.claude/state/pace.json (the day's starting point). No model cost.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = path.join(os.homedir(), '.claude');
const CAP_TOKENS = 150000;
const TAIL = 512 * 1024;
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Day start = the 7-day % at local midnight: the last reading before midnight in usage-history.jsonl (every check appends
// one, at most every 5 min). Without one (no reading since yesterday), the first reading of the day is used and marked partial:
// usage before it is missed (2026-12-01: day start taken at 17:36 as 76 %, while the day began near 66 %).
function history(pct, now) {
  const f = path.join(HOME, 'state', 'usage-history.jsonl');
  const NL = String.fromCharCode(10);
  let rows = []; try { rows = fs.readFileSync(f, 'utf8').split(NL).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch {}
  const last = rows[rows.length - 1];
  if (!last || now - Date.parse(last.t) > 5 * 60e3 || last.d7 !== pct) {
    try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify({ t: now.toISOString(), d7: pct }) + NL); } catch {}
    if (rows.length > 5000) { try { fs.writeFileSync(f, rows.slice(-3000).map((r) => JSON.stringify(r)).join(NL) + NL); } catch {} }
  }
  return rows;
}

function pace(u) {
  const pct = u.d7 && u.d7.pct, reset = u.d7 && u.d7.reset;
  if (pct == null || !reset) return { status: 'unknown' };
  const now = new Date(), f = path.join(HOME, 'state', 'pace.json');
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const rows = history(pct, now);
  let s = readJson(f);
  if (!s || s.day !== localDay(now) || pct < s.start) {   // new day, or the week reset
    const before = rows.filter((r) => Date.parse(r.t) < midnight && midnight - Date.parse(r.t) < 36 * 3600e3 && r.d7 <= pct).pop();
    const start = before ? before.d7 : pct;
    const daysLeft = Math.max((new Date(reset) - midnight) / 864e5, 0.5);
    s = { day: localDay(now), start, cap: +((100 - start) / daysLeft).toFixed(1), at: now.toISOString(), partial: !before };
    try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(s)); } catch {}
  }
  const gone = Math.max((now - midnight) / 864e5, 0.25);
  const usedToday = +(pct - s.start).toFixed(1), allowed = +(s.cap * gone).toFixed(1);
  const status = usedToday > allowed * 1.2 ? 'warn' : usedToday > allowed ? 'over' : 'ok';
  return { d7: pct, reset: new Date(reset).toISOString(), cap: s.cap, usedToday, allowed, status, partial: !!s.partial };
}

function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

function contextOf(file) {
  let fd; try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, len = Math.min(size, TAIL), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"usage"')) continue;
      let j; try { j = JSON.parse(lines[i]); } catch { continue; }
      const u = j.type === 'assistant' && j.message && j.message.usage;
      if (u) return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    }
  } catch { /* unreadable: unknown */ } finally { if (fd !== undefined) fs.closeSync(fd); }
  return null;
}

function big() {
  const out = [], sdir = path.join(HOME, 'sessions'), pdir = path.join(HOME, 'projects');
  let projects = []; try { projects = fs.readdirSync(pdir); } catch {}
  let files = []; try { files = fs.readdirSync(sdir).filter((f) => f.endsWith('.json')); } catch {}
  for (const f of files) {
    const s = readJson(path.join(sdir, f));
    if (!s || !s.sessionId || !s.pid || !alive(s.pid)) continue;
    const tp = projects.map((p) => path.join(pdir, p, s.sessionId + '.jsonl')).find((p) => fs.existsSync(p));
    const n = tp && contextOf(tp);
    if (n && n > CAP_TOKENS) out.push({ name: s.name || s.sessionId.slice(0, 8), k: Math.round(n / 1000) });
  }
  return out.sort((a, b) => b.k - a.k);
}

async function check() {
  let u = {}; try { u = await require('./usage-check.js').get({ maxAgeMs: 5 * 60e3 }); } catch {}
  return { pace: pace(u), big: big() };
}

module.exports = { check };

if (require.main === module) {
  check().then((r) => {
    if (process.argv.includes('--json')) return console.log(JSON.stringify(r));
    const p = r.pace;
    console.log(p.status === 'unknown' ? 'pace unknown' : `pace ${p.status}: today ${p.usedToday} of ${p.allowed} pts allowed so far (cap ${p.cap}/day, 7d ${p.d7}%)${p.partial ? ' · day start taken late, usage before it not counted' : ''}`);
    for (const b of r.big) console.log(`over 150k: ${b.name} ${b.k}k`);
  });
}
