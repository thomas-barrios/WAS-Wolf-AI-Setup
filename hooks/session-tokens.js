const fs = require('fs');
const CTX_MAX = +process.env.CTX_MAX || 1000000;
// Suspended while this flag file exists (user, 2026-12-01). Delete it to bring the Stop line back.
if (fs.existsSync(require('path').join(require('os').homedir(), '.claude', 'state', 'stopline.off'))) process.exit(0);
let raw = '';
process.stdin.on('data', d => (raw += d));
process.stdin.on('end', () => {
  try {
    const { transcript_path, session_id } = JSON.parse(raw || '{}');
    if (!transcript_path || !fs.existsSync(transcript_path)) return;
    const seen = new Map();
    let turn = 0;
    for (const line of fs.readFileSync(transcript_path, 'utf8').split('\n')) {
      if (!line) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      const m = e.message;
      if (e.type === 'user' && m && !e.isMeta) {
        const c = m.content;
        const isToolResult = Array.isArray(c) && c.some(b => b && b.type === 'tool_result');
        if (!isToolResult) turn++;
        continue;
      }
      if (e.type !== 'assistant' || !m || !m.usage) continue;
      seen.set(m.id || e.uuid, { u: m.usage, turn });
    }
    const z = () => ({ in: 0, out: 0, cw1h: 0, cw5m: 0, cr: 0, calls: 0 });
    const all = z(), cur = z();
    let last = null;
    for (const { u, turn: t } of seen.values()) {
      const cw = u.cache_creation_input_tokens || 0;
      const cc = u.cache_creation || {};
      const cw1h = cc.ephemeral_1h_input_tokens || 0;
      const cw5m = cc.ephemeral_5m_input_tokens != null ? cc.ephemeral_5m_input_tokens : cw - cw1h;
      for (const a of t === turn ? [all, cur] : [all]) {
        a.in += u.input_tokens || 0;
        a.out += u.output_tokens || 0;
        a.cw1h += cw1h;
        a.cw5m += cw5m;
        a.cr += u.cache_read_input_tokens || 0;
        a.calls++;
      }
      last = u;
    }
    const cost = a => {
      const p = { fresh: a.in, write: a.cw5m * 1.25 + a.cw1h * 2, read: a.cr * 0.1, out: a.out * 5 };
      p.total = p.fresh + p.write + p.read + p.out;
      return p;
    };
    const k = n => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n)));
    const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0) + '%';
    const ctx = last ? (last.input_tokens || 0) + (last.cache_creation_input_tokens || 0) + (last.cache_read_input_tokens || 0) : 0;
    const A = cost(all), C = cost(cur);
    const TIERS = [[1e6, '▰', ''], [1e7, '▉', ' '], [1e8, '██', ' ']];
    const logBar = v => {
      const [hi, g, sep] = TIERS.find(t => v < t[0]) || TIERS[TIERS.length - 1];
      const f = v <= 0 ? 0 : Math.max(1, Math.min(10, Math.round((v / hi) * 10)));
      return [...Array(f).fill(g), ...Array(10 - f).fill('▱')].join(sep);
    };
    const r = ctx / CTX_MAX;
    const cf = Math.min(10, Math.round(r * 10));
    const lbl = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n / 1e3) + 'k');
    const d = new Date(), p2 = v => String(v).padStart(2, '0');
    const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const stamp = `${p2(d.getDate())}/${MON[d.getMonth()]} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    let tab = '';
    try {
      const os = require('os'), path = require('path');
      const dir = path.join(os.homedir(), '.claude', 'sessions');
      for (const fn of fs.readdirSync(dir)) {
        if (!fn.endsWith('.json')) continue;
        try { const j = JSON.parse(fs.readFileSync(path.join(dir, fn), 'utf8')); if (j.sessionId === session_id && j.name) { tab = j.name; break; } } catch {}
      }
    } catch {}
    let task = '';
    const clip = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
    for (const line of fs.readFileSync(transcript_path, 'utf8').split('\n')) {
      if (!line.includes('Skill') && !line.includes('TodoWrite') && !line.includes('<command-name>')) continue;
      try {
        const e = JSON.parse(line), c = e.message && e.message.content;
        if (e.type === 'user' && !e.isMeta) {
          const t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(x => x.type === 'text').map(x => x.text).join(' ') : '';
          const m = t.match(/<command-name>\/?([^<]+)<\/command-name>[\s\S]*?(?:<command-args>([\s\S]*?)<\/command-args>)?/);
          if (m && !/^(clear|compact|rename|config|model|status|usage|context)$/.test(m[1].trim())) task = `${m[1].trim()}${m[2] && m[2].trim() ? ': ' + m[2] : ''}`;
        }
        if (e.type === 'assistant' && Array.isArray(c)) for (const x of c) {
          if (x.type !== 'tool_use') continue;
          if (x.name === 'Skill' && x.input && x.input.skill) task = `${x.input.skill}${x.input.args ? ': ' + x.input.args : ''}`;
          if (x.name === 'TodoWrite' && x.input && Array.isArray(x.input.todos)) {
            const ip = x.input.todos.find(t => t.status === 'in_progress');
            if (ip) task = ip.activeForm || ip.content;
          }
        }
      } catch {}
    }
    let role = '';
    try {
      const rf = require('path').join(require('os').homedir(), '.claude', 'tab-roles.json');
      const R = fs.existsSync(rf) ? JSON.parse(fs.readFileSync(rf, 'utf8')) : {};
      role = R[tab] || R[tab.split('-')[0]] || '';
    } catch {}
    const what = [role, clip(task, 60)].filter(Boolean).join(' · ');
    const parts = [tab || (session_id || '').slice(0, 8), stamp, `${lbl(A.total)} ${logBar(A.total)}`, `${lbl(ctx)} ${'▰'.repeat(cf)}${'▱'.repeat(10 - cf)}`];
    if (what) parts.push(what);
    const lines = [parts.join(' - ')];
    process.stdout.write(JSON.stringify({ systemMessage: lines.join('\n') }));
  } catch (e) { if (process.env.DBG) console.error(e); }
});
