#!/usr/bin/env node
// Live 5h/7d usage. CLI: node ~/.claude/hooks/usage-check.js [--json] [--fresh]
//   prints one line; exit 0 ok (<80%), 1 warn (>=80%), 2 stop (>=99%), 3 unknown.
// Module: require(...).get({ maxAgeMs }) -> { at, h5:{pct,reset}, d7:{pct,reset}, level, resumeAt }
// Source: account usage endpoint (OAuth token from ~/.claude/.credentials.json), cached in ~/.claude/rate-limits.json.
const fs = require('fs');
const path = require('path');
const os = require('os');

const DIR = path.join(os.homedir(), '.claude');
const SNAP = path.join(DIR, 'rate-limits.json');
const WARN = 80, STOP = 99, STOP_7D = 99, RESUME_PAD = 5 * 60e3;

function readSnap() { try { return JSON.parse(fs.readFileSync(SNAP, 'utf8')); } catch { return null; } }

async function fetchLive(timeoutMs) {
  const c = JSON.parse(fs.readFileSync(path.join(DIR, '.credentials.json'), 'utf8'));
  const tok = (c.claudeAiOauth || {}).accessToken;
  if (!tok) throw new Error('no oauth token');
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: 'Bearer ' + tok, 'anthropic-beta': 'oauth-2025-04-20' }, signal: ac.signal,
    });
    if (!r.ok) throw new Error('http ' + r.status);
    const d = await r.json();
    const snap = { at: Date.now(), source: 'oauth-usage', rate_limits: { five_hour: d.five_hour, seven_day: d.seven_day } };
    try { fs.writeFileSync(SNAP, JSON.stringify(snap)); } catch {}
    return snap;
  } finally { clearTimeout(t); }
}

function summarize(snap) {
  const rl = (snap && snap.rate_limits) || {};
  const pick = w => {
    const o = rl[w] || {};
    const pct = o.used_percentage ?? o.utilization ?? o.percent ?? null;
    let reset = o.resets_at ?? o.reset_at ?? null;
    if (typeof reset === 'number' && reset < 1e12) reset *= 1000;
    return { pct: pct == null ? null : Number(pct), reset: reset ? new Date(reset) : null };
  };
  const h5 = pick('five_hour'), d7 = pick('seven_day');
  const known = h5.pct != null || d7.pct != null;
  const top = Math.max(h5.pct ?? 0, d7.pct ?? 0);
  const stop = (h5.pct ?? 0) >= STOP || (d7.pct ?? 0) >= STOP_7D;
  const level = !known ? 'unknown' : stop ? 'stop' : top >= WARN ? 'warn' : 'ok';
  const hit = (h5.pct ?? 0) >= STOP ? h5 : d7;
  const resumeAt = level === 'stop' && hit.reset ? new Date(hit.reset.getTime() + RESUME_PAD) : null;
  return { at: snap ? snap.at : null, h5, d7, level, resumeAt };
}

async function get({ maxAgeMs = 5 * 60e3, timeoutMs = 3000 } = {}) {
  let snap = readSnap();
  if (!snap || Date.now() - (snap.at || 0) > maxAgeMs) {
    try { snap = await fetchLive(timeoutMs); } catch {}
  }
  return summarize(snap);
}

function line(s) {
  const f = w => w.pct == null ? 'n/a' : `${w.pct.toFixed(0)}%` + (w.reset ? ` (resets ${w.reset.toLocaleString()})` : '');
  const age = s.at ? Math.round((Date.now() - s.at) / 60000) + ' min old' : 'no data';
  let m = `[usage-limits] 5h: ${f(s.h5)} · 7d: ${f(s.d7)} · ${age} · level=${s.level}`;
  if (s.resumeAt) m += ` · resume_at=${s.resumeAt.toISOString()} (${s.resumeAt.toLocaleString()})`;
  return m;
}

module.exports = { get, line, summarize, WARN, STOP, STOP_7D };

if (require.main === module) {
  const fresh = process.argv.includes('--fresh');
  get({ maxAgeMs: fresh ? 0 : 5 * 60e3 }).then(s => {
    if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(s) + '\n');
    else process.stdout.write(line(s) + '\n');
    process.exit({ ok: 0, warn: 1, stop: 2 }[s.level] ?? 3);
  });
}
