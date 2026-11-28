#!/usr/bin/env node
// Usage ledger: derives CSVs from Claude Code transcripts into ~/.claude/usage/.
//   node usage-ledger.js stop            Stop hook (stdin: hook JSON) — refresh this session
//   node usage-ledger.js rate            UserPromptSubmit hook — "rate 1-5 [note]" logs a rating, blocks the prompt
//   node usage-ledger.js rebuild [--force]  re-derive every transcript under ~/.claude/projects
// Transcripts are the source of truth; everything here is regenerable.
const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = os.homedir();
const PROJECTS = path.join(HOME, '.claude', 'projects');
const OUT = process.env.USAGE_DIR || path.join(HOME, '.claude', 'usage');
const PARTS = path.join(OUT, 'parts');
const W = { in: 1, cw5m: 1.25, cw1h: 2, cr: 0.1, out: 5 }; // cost_eq weights, in input-token units

const COLS = {
  turns: ['ts_start', 'ts_end', 'wall_s', 'project', 'session_id', 'turn', 'model', 'phase', 'skill', 'prompt_kind', 'calls', 'tools_n', 'in', 'cw5m', 'cw1h', 'cr', 'out', 'ctx_end', 'ctx_pct', 'cost_eq', 'agents_n', 'agents_cost_eq', 'compacted'],
  agents: ['ts', 'project', 'session_id', 'parent_turn', 'agent_id', 'agent_type', 'description', 'model', 'wall_s', 'calls', 'tools_n', 'in', 'cw5m', 'cw1h', 'cr', 'out', 'cost_eq'],
  outcomes: ['ts', 'session_id', 'turn', 'kind', 'value', 'ref'],
  sessions: ['session_id', 'project', 'title', 'first_ts', 'last_ts', 'turns', 'cwd'],
};
const SEED = {
  'prices.csv':
    'model,in,cw5m,cw1h,cr,out\n' +
    'claude-opus-5-5,4,5,8,0.2,20\n' +
    'claude-sonnet-5-5,2,2.5,4,0.2,10\n' +
    'claude-haiku-5-5,0.1,0.125,0.2,0.01,0.5\n' +
    'claude-fable-5-1,10,12.5,20,0.25,50\n' +
    'claude-opus-5,5,6.25,10,0.5,25\n' +
    'claude-sonnet-5,2,2.5,4,0.2,10\n' +
    'default,4,5,8,0.2,20\n',
  'targets.csv':
    'metric,op,value,label\n' +
    'cache_write_pct,<,30,Cache-write share of cost\n' +
    'agent_share_pct,<,25,Subagent share of cost\n' +
    'hot_turns_pct,<,20,Turns ending above 50% context\n' +
    'test_fail_pct,<,15,Test runs failing\n' +
    'rework_pct,<,10,Turns re-editing a recent file\n' +
    'user_fix_pct,<,5,Turns corrected by the next prompt\n',
};

const CTX_MAX = +process.env.CTX_MAX || 200000;
const FIX_RE = /^\s*(no\b|nope|wrong|revert|undo|again\b|that'?s not|not what|doesn'?t work|still (broken|wrong|fails?)|fix it)/i;
const PHASE_PATH_RE = /\.planning[\\/]+phases[\\/]+(\d+(?:\.\d+)?)-/;
const PHASE_CMD_RE = /<command-name>\/?gsd-[a-z-]*phase[^<]*<\/command-name>[\s\S]*?<command-args>\s*(\d+(?:\.\d+)?)/;
const TEST_RE = /automated-tests[\\/]|run-all\.js|_test_[\w-]+\.js|\bnpm (run )?test\b|\bpytest\b/;
const LOCAL_CMDS = new Set(['/clear', '/compact', '/model', '/usage', '/usage-credits', '/autocompact', '/context', '/cost', '/config', '/help', '/status', '/resume', '/login', '/logout', '/memory', '/permissions', '/hooks', '/mcp', '/fast', '/effort', '/exit', '/ide', '/agents', '/plugin', '/doctor', '/rewind', '/export', '/statusline', '/theme', '/vim', '/terminal-setup', '/add-dir', '/init']);

const z = () => ({ in: 0, cw5m: 0, cw1h: 0, cr: 0, out: 0, calls: 0 });
const addU = (a, u) => {
  const cw = u.cache_creation_input_tokens || 0;
  const cc = u.cache_creation || {};
  const cw1h = cc.ephemeral_1h_input_tokens || 0;
  const cw5m = cc.ephemeral_5m_input_tokens != null ? cc.ephemeral_5m_input_tokens : Math.max(0, cw - cw1h);
  a.in += u.input_tokens || 0; a.cw5m += cw5m; a.cw1h += cw1h; a.cr += u.cache_read_input_tokens || 0; a.out += u.output_tokens || 0; a.calls++;
};
const eq = a => Math.round(a.in * W.in + a.cw5m * W.cw5m + a.cw1h * W.cw1h + a.cr * W.cr + a.out * W.out);
const secs = (a, b) => (a && b ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000)) : 0);
const textOf = c => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b && b.type === 'text').map(b => b.text).join('\n') : '');
const csvCell = v => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const csvRow = (cols, o) => cols.map(c => csvCell(o[c])).join(',');
const readLines = f => { try { return fs.readFileSync(f, 'utf8').split('\n'); } catch { return []; } };
const parseLine = l => { if (!l) return null; try { return JSON.parse(l); } catch { return null; } };

function kindOf(skill, prompt) {
  const s = (skill || '').replace(/^\//, '');
  if (/^gsd-(quick|fast)/.test(s)) return 'quick';
  if (/^gsd-debug/.test(s)) return 'debug';
  if (/^gsd-/.test(s)) return 'phase';
  if (/analysis|artifacts/.test(s)) return 'analysis';
  if (s) return 'skill';
  return /^\s*(why|what|how|is|are|can|does|should)\b/i.test(prompt || '') ? 'question' : 'inline';
}

function relRef(p, cwd) {
  if (!p) return '';
  let r = String(p).replace(/\\/g, '/');
  const c = (cwd || '').replace(/\\/g, '/');
  if (c && r.toLowerCase().startsWith(c.toLowerCase() + '/')) r = r.slice(c.length + 1);
  return r.replace(new RegExp('^' + HOME.replace(/\\/g, '/').replace(/[.*+?^${}()|[\]]/g, '\\$&') + '/', 'i'), '~/');
}

// Parses one usage-bearing jsonl stream. Dedupes streamed chunks by message.id.
function scanCalls(lines, onEntry) {
  const seen = new Set();
  for (const l of lines) {
    const e = parseLine(l);
    if (!e) continue;
    const m = e.message;
    let fresh = false;
    if (e.type === 'assistant' && m && m.usage) {
      const id = m.id || e.uuid;
      if (!seen.has(id)) { seen.add(id); fresh = true; }
    }
    onEntry(e, fresh);
  }
}

function parseSession(file) {
  const sid = path.basename(file, '.jsonl');
  const projectDir = path.basename(path.dirname(file));
  const turns = [], outcomes = [], toolTurn = new Map(), pending = new Map();
  const editsByTurn = [];
  let cur = null, n = 0, phase = '', title = '', cwd = '', first = '', last = '', lastModel = '', lastU = null;

  const open = (e, prompt, skill) => {
    n++;
    const ph = (prompt.match(PHASE_CMD_RE) || [])[1];
    if (ph) phase = ph;
    cur = { n, ts_start: e.timestamp, ts_end: e.timestamp, skill, prompt, phase, models: {}, tools: 0, agents: 0, compacted: 0, u: z(), ctx: 0, edits: new Set() };
    turns.push(cur);
    editsByTurn[n] = cur.edits;
  };

  scanCalls(readLines(file), (e, fresh) => {
    if (e.timestamp) { if (!first) first = e.timestamp; last = e.timestamp; }
    if (e.cwd) cwd = e.cwd;
    if (e.aiTitle || e.customTitle) title = e.customTitle || e.aiTitle;
    if (e.type === 'summary' && e.summary && !title) title = e.summary;
    if (e.type === 'system' && e.subtype === 'compact_boundary' && cur) cur.compacted = 1;
    const m = e.message;
    if (e.type === 'user' && m && !e.isMeta && !e.isCompactSummary) {
      const c = m.content;
      if (Array.isArray(c) && c.some(b => b && b.type === 'tool_result')) {
        for (const b of c) {
          if (!b || b.type !== 'tool_result') continue;
          const p = pending.get(b.tool_use_id);
          if (!p) continue;
          pending.delete(b.tool_use_id);
          const err = b.is_error === true;
          if (p.kind === 'test') outcomes.push({ ts: e.timestamp, session_id: sid, turn: p.turn, kind: err ? 'test_fail' : 'test_pass', value: 1, ref: p.ref });
          else if (!err) outcomes.push({ ts: e.timestamp, session_id: sid, turn: p.turn, kind: p.kind, value: 1, ref: p.ref });
        }
        if (cur) cur.ts_end = e.timestamp || cur.ts_end;
        return;
      }
      const t = textOf(c);
      if (/^\s*\[Request interrupted by user/.test(t)) {
        if (cur) outcomes.push({ ts: e.timestamp, session_id: sid, turn: cur.n, kind: 'interrupt', value: 1, ref: '' });
        return;
      }
      if (/^\s*<(local-command-stdout|local-command-stderr|local-command-caveat|bash-stdout|bash-stderr)/.test(t) || /^Caveat: The messages below/.test(t)) return;
      if (!t.trim()) return;
      const cmd = (t.match(/<command-name>\s*(\/?[^<\s]+)\s*<\/command-name>/) || [])[1] || '';
      if (cmd && LOCAL_CMDS.has(cmd.startsWith('/') ? cmd : '/' + cmd)) {
        if (/compact/.test(cmd) && cur) cur.compacted = 1;
        return;
      }
      if (cur && FIX_RE.test(t)) outcomes.push({ ts: e.timestamp, session_id: sid, turn: cur.n, kind: 'user_fix', value: 1, ref: '' });
      open(e, t, cmd.replace(/^\//, ''));
      return;
    }
    if (e.type !== 'assistant' || !m || !cur) return;
    cur.ts_end = e.timestamp || cur.ts_end;
    if (fresh) {
      addU(cur.u, m.usage);
      lastU = m.usage;
      cur.ctx = (m.usage.input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0) + (m.usage.cache_read_input_tokens || 0);
      if (m.model && m.model !== '<synthetic>') { cur.models[m.model] = (cur.models[m.model] || 0) + 1; lastModel = m.model; }
    }
    if (!Array.isArray(m.content)) return;
    for (const b of m.content) {
      if (!b || b.type !== 'tool_use') continue;
      cur.tools++;
      const inp = b.input || {};
      const js = JSON.stringify(inp);
      const ph = (js.match(PHASE_PATH_RE) || [])[1];
      if (ph) { phase = ph; cur.phase = ph; }
      if (b.name === 'Skill' && inp.skill) {
        if (!cur.skill) cur.skill = String(inp.skill);
        if (/phase/.test(inp.skill)) { const a = String(inp.args || '').match(/^\s*(\d+(?:\.\d+)?)/); if (a) { phase = a[1]; cur.phase = a[1]; } }
      }
      if (b.name === 'Agent' || b.name === 'Task') { cur.agents++; toolTurn.set(b.id, cur.n); }
      if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name)) {
        const f = relRef(inp.file_path || inp.notebook_path, cwd);
        if (f) cur.edits.add(f);
      }
      if (b.name === 'Bash' || b.name === 'PowerShell') {
        const cmd = String(inp.command || '');
        const ref = cmd.replace(/\s+/g, ' ').slice(0, 80);
        if (TEST_RE.test(cmd)) pending.set(b.id, { kind: 'test', turn: cur.n, ref });
        else if (/\bgit\s+commit\b/.test(cmd)) pending.set(b.id, { kind: 'commit', turn: cur.n, ref: '' });
        else if (/\bgit\s+(revert|reset\s+--hard)\b/.test(cmd)) pending.set(b.id, { kind: 'revert', turn: cur.n, ref: '' });
      }
    }
  });

  // Edit + rework outcomes (rework: file edited in this turn and in one of the previous 3 turns)
  for (const t of turns) {
    for (const f of t.edits) {
      outcomes.push({ ts: t.ts_end, session_id: sid, turn: t.n, kind: 'edit', value: 1, ref: f });
      for (let k = t.n - 1; k >= Math.max(1, t.n - 3); k--) {
        if (editsByTurn[k] && editsByTurn[k].has(f)) { outcomes.push({ ts: t.ts_end, session_id: sid, turn: t.n, kind: 'rework', value: 1, ref: f }); break; }
      }
    }
  }

  // Subagents
  const agents = [];
  const subDir = path.join(path.dirname(file), sid, 'subagents');
  let subFiles = [];
  try { subFiles = fs.readdirSync(subDir).filter(f => /^agent-.*\.jsonl$/.test(f)); } catch {}
  const parsed = [];
  for (const f of subFiles) {
    const id = f.replace(/^agent-|\.jsonl$/g, '');
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(subDir, f.replace(/\.jsonl$/, '.meta.json')), 'utf8')); } catch {}
    const u = z(); const models = {}; let a0 = '', a1 = '', tools = 0; const own = [];
    scanCalls(readLines(path.join(subDir, f)), (e, fresh) => {
      if (e.timestamp) { if (!a0) a0 = e.timestamp; a1 = e.timestamp; }
      if (e.type !== 'assistant' || !e.message) return;
      if (fresh) { addU(u, e.message.usage); const md = e.message.model; if (md && md !== '<synthetic>') models[md] = (models[md] || 0) + 1; }
      if (Array.isArray(e.message.content)) for (const b of e.message.content) if (b && b.type === 'tool_use') { tools++; if (b.name === 'Agent' || b.name === 'Task') own.push(b.id); }
    });
    if (!u.calls) continue;
    parsed.push({ id, meta, u, models, a0, a1, tools, own });
  }
  for (let pass = 0; pass < 4; pass++) for (const p of parsed) {
    const t = toolTurn.get(p.meta.toolUseId);
    if (t != null) for (const o of p.own) if (!toolTurn.has(o)) toolTurn.set(o, t);
  }
  const agentEqByTurn = {}, agentNByTurn = {};
  for (const p of parsed) {
    const pt = toolTurn.get(p.meta.toolUseId);
    const model = Object.entries(p.models).sort((a, b) => b[1] - a[1])[0];
    const ce = eq(p.u);
    if (pt != null) { agentEqByTurn[pt] = (agentEqByTurn[pt] || 0) + ce; agentNByTurn[pt] = (agentNByTurn[pt] || 0) + 1; }
    agents.push({
      ts: p.a0, project: '', session_id: sid, parent_turn: pt == null ? '' : pt, agent_id: p.id,
      agent_type: p.meta.agentType || 'unknown', description: (p.meta.description || '').slice(0, 80),
      model: model ? model[0] : '', wall_s: secs(p.a0, p.a1), calls: p.u.calls, tools_n: p.tools,
      in: p.u.in, cw5m: p.u.cw5m, cw1h: p.u.cw1h, cr: p.u.cr, out: p.u.out, cost_eq: ce,
    });
  }

  const project = cwd ? path.basename(cwd) : projectDir;
  for (const a of agents) a.project = project;
  const turnRows = turns.filter(t => t.u.calls > 0).map(t => {
    const model = Object.entries(t.models).sort((a, b) => b[1] - a[1])[0];
    return {
      ts_start: t.ts_start, ts_end: t.ts_end, wall_s: secs(t.ts_start, t.ts_end), project, session_id: sid, turn: t.n,
      model: model ? model[0] : lastModel, phase: t.phase || '', skill: t.skill || '', prompt_kind: kindOf(t.skill, t.prompt),
      calls: t.u.calls, tools_n: t.tools, in: t.u.in, cw5m: t.u.cw5m, cw1h: t.u.cw1h, cr: t.u.cr, out: t.u.out,
      ctx_end: t.ctx, ctx_pct: Math.round((t.ctx / CTX_MAX) * 100), cost_eq: eq(t.u),
      agents_n: agentNByTurn[t.n] || 0, agents_cost_eq: agentEqByTurn[t.n] || 0, compacted: t.compacted,
    };
  });
  // Orphan subagents (no resolvable parent turn) are kept in agents.csv with parent_turn blank.
  const session = { session_id: sid, project, title: (title || '').replace(/\s+/g, ' ').slice(0, 100), first_ts: first, last_ts: last, turns: turnRows.length, cwd };
  return { sid, turns: turnRows, agents, outcomes, session, lastTurn: turnRows.length ? turnRows[turnRows.length - 1].turn : n };
}

function writeAtomic(f, s) { const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, s); fs.renameSync(tmp, f); }

function ensureDirs() {
  fs.mkdirSync(PARTS, { recursive: true });
  for (const [f, s] of Object.entries(SEED)) { const p = path.join(OUT, f); if (!fs.existsSync(p)) fs.writeFileSync(p, s); }
}

function savePart(r) {
  if (!r.turns.length && !r.agents.length) return false;
  writeAtomic(path.join(PARTS, r.sid + '.json'), JSON.stringify({ v: 1, session: r.session, turns: r.turns, agents: r.agents, outcomes: r.outcomes }));
  return true;
}

function combine() {
  const all = { turns: [], agents: [], outcomes: [], sessions: [] };
  for (const f of fs.readdirSync(PARTS)) {
    if (!f.endsWith('.json')) continue;
    let p; try { p = JSON.parse(fs.readFileSync(path.join(PARTS, f), 'utf8')); } catch { continue; }
    all.turns.push(...p.turns); all.agents.push(...p.agents); all.outcomes.push(...p.outcomes); all.sessions.push(p.session);
  }
  for (const l of readLines(path.join(OUT, 'ratings.csv')).slice(1)) {
    const c = parseCsvLine(l);
    if (c.length >= 4) all.outcomes.push({ ts: c[0], session_id: c[1], turn: c[2], kind: 'rating', value: c[3], ref: c[4] || '' });
  }
  const by = k => (a, b) => String(a[k]).localeCompare(String(b[k]));
  all.turns.sort(by('ts_start')); all.agents.sort(by('ts')); all.outcomes.sort(by('ts')); all.sessions.sort(by('first_ts'));
  const text = {};
  for (const k of Object.keys(COLS)) {
    text[k] = [COLS[k].join(','), ...all[k].map(o => csvRow(COLS[k], o))].join('\n') + '\n';
    writeAtomic(path.join(OUT, k + '.csv'), text[k]);
  }
  for (const k of ['prices', 'targets']) { try { text[k] = fs.readFileSync(path.join(OUT, k + '.csv'), 'utf8'); } catch { text[k] = SEED[k + '.csv']; } }
  const gen = new Date().toISOString();
  writeAtomic(path.join(OUT, 'ledger.js'), 'window.__LEDGER=' + JSON.stringify({ generated: gen, files: text }) + ';\n');
  return all;
}

function parseCsvLine(l) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const ch = l[i];
    if (q) { if (ch === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else if (ch !== '\r') cur += ch;
  }
  if (l.length) out.push(cur);
  return out;
}

function readStdin() { return new Promise(r => { let s = ''; process.stdin.on('data', d => (s += d)); process.stdin.on('end', () => r(s)); }); }

async function main() {
  const mode = process.argv[2] || 'stop';
  ensureDirs();
  if (mode === 'rebuild') {
    const force = process.argv.includes('--force');
    let n = 0, skipped = 0;
    for (const d of fs.readdirSync(PROJECTS)) {
      const dir = path.join(PROJECTS, d);
      let files; try { files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')); } catch { continue; }
      for (const f of files) {
        const src = path.join(dir, f), part = path.join(PARTS, f.replace(/\.jsonl$/, '.json'));
        if (!force && fs.existsSync(part) && fs.statSync(part).mtimeMs >= fs.statSync(src).mtimeMs) { skipped++; continue; }
        if (savePart(parseSession(src))) n++;
      }
    }
    const all = combine();
    console.log(`parsed ${n}, up-to-date ${skipped}; ${all.sessions.length} sessions, ${all.turns.length} turns, ${all.agents.length} agents, ${all.outcomes.length} outcomes -> ${OUT}`);
    return;
  }
  const raw = await readStdin();
  let h = {}; try { h = JSON.parse(raw || '{}'); } catch {}
  if (mode === 'rate') {
    const m = String(h.prompt || '').match(/^\s*\/?rate\s+([1-5])\b\s*([\s\S]*)$/i);
    if (!m) return;
    let turn = '';
    if (h.transcript_path && fs.existsSync(h.transcript_path)) turn = parseSession(h.transcript_path).lastTurn;
    const rf = path.join(OUT, 'ratings.csv');
    if (!fs.existsSync(rf)) fs.writeFileSync(rf, 'ts,session_id,turn,value,note\n');
    fs.appendFileSync(rf, [new Date().toISOString(), h.session_id || '', turn, m[1], m[2].trim().replace(/\s+/g, ' ').slice(0, 200)].map(csvCell).join(',') + '\n');
    try { combine(); } catch {}
    process.stdout.write(JSON.stringify({ decision: 'block', reason: `Rated ${m[1]}/5 for turn ${turn || '?'} (logged to usage ledger, no model call).` }));
    return;
  }
  if (!h.transcript_path || !fs.existsSync(h.transcript_path)) return;
  savePart(parseSession(h.transcript_path));
  combine();
}

main().catch(e => { if (process.env.DBG) console.error(e); });
