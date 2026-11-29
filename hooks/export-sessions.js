#!/usr/bin/env node
// Export Claude Code session transcripts of this project to data/sessions/<user>/<YYYY-MM-DD-HH-MM>-<title>.md.
// <user> = lowercased OS user name, so several people's exports can live in one repo.
// Incremental: a session is rewritten only when its .jsonl is newer than the last export.
// Shared WAS copy (from GTM / SFL-Apex scripts/export-sessions.js). Runs from the global Stop hook.
//   node ~/.claude/hooks/export-sessions.js [--project <dir>] [--all]
// Project = --project, else $CLAUDE_PROJECT_DIR, else the current directory.
// Opt-in: does nothing unless <project>/data/sessions/ exists (create the folder to turn it on).
// A project with its own scripts/export-sessions.js keeps it; this hook then skips (no double export).
const fs = require('fs'), path = require('path'), os = require('os');

const pIdx = process.argv.indexOf('--project');
const ROOT = path.resolve(pIdx > 0 ? process.argv[pIdx + 1] : process.env.CLAUDE_PROJECT_DIR || process.cwd());
const BASE = path.join(ROOT, 'data', 'sessions');
if (!fs.existsSync(BASE)) process.exit(0);
if (fs.existsSync(path.join(ROOT, 'scripts', 'export-sessions.js')) && !process.argv.includes('--force')) process.exit(0);
const USER = os.userInfo().username.toLowerCase().replace(/[^a-z0-9._-]+/g, '-') || 'user';
const OUT = path.join(BASE, USER);
const MANIFEST = path.join(OUT, '.manifest.json');
// Transcript folder = project path with every non-alphanumeric char turned into '-'; older builds kept '.'.
const slugs = [ROOT.replace(/[^a-zA-Z0-9]/g, '-'), ROOT.replace(/[:\\/]/g, '-')].map(s => s.toLowerCase());
const projects = path.join(os.homedir(), '.claude', 'projects');
let srcName; try { srcName = fs.readdirSync(projects).find(d => slugs.includes(d.toLowerCase())); } catch {}
if (!srcName) process.exit(0);
const SRC = path.join(projects, srcName);
const ALL = process.argv.includes('--all');

fs.mkdirSync(OUT, { recursive: true });
// One-time move of a pre-<user> flat export (files directly under data/sessions/) into this user's folder.
if (!fs.existsSync(MANIFEST) && fs.existsSync(path.join(BASE, '.manifest.json')))
  for (const e of fs.readdirSync(BASE, { withFileTypes: true }))
    if (e.isFile() && e.name !== '.redact') fs.renameSync(path.join(BASE, e.name), path.join(OUT, e.name));
let man = {};
try { man = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch {}
// data/sessions/.redact: one substring per line; any message containing one is dropped from the export.
let REDACT = [];
try { REDACT = fs.readFileSync(path.join(BASE, '.redact'), 'utf8').split(/\r?\n/).map(x => x.trim()).filter(Boolean); } catch {}
const redacted = t => REDACT.some(x => t.includes(x));

const cut = (s, n) => (s.length > n ? s.slice(0, n) + `\n… [${s.length - n} chars truncated]` : s);
const fence = s => '```\n' + s.replace(/```/g, '`​``') + '\n```';
const safe = t => t.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 110);
const pad = n => String(n).padStart(2, '0');
const local = iso => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}-${pad(d.getMinutes())}`; };
const textOf = c => typeof c === 'string' ? c : Array.isArray(c)
  ? c.map(b => b.type === 'text' ? b.text : b.type === 'image' ? '[image]' : '').filter(Boolean).join('\n') : '';

// One-phrase summary = first sentence of the session's last substantive Claude reply (no LLM: offline, zero-dep).
function summarize(t) {
  const sentences = t.replace(/```[\s\S]*?```/g, '').split('\n').map(l => l.trim())
    .filter(l => l && !/^(#|\||>|<|---|Written for:)/.test(l))
    .map(l => l.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/^[-+\d.)\s]+/, '').trim())
    .flatMap(l => l.split(/(?<=[.!?])\s+(?=[A-Z"'(])/)).map(x => x.trim()).filter(Boolean);
  const generic = /^(done|ok|fixed|all (three|two|changes|done)\b.*|.*\b(is|are) (in place|done)\.?)$/i;
  const first = sentences.find(x => x.split(/\s+/).length >= 5 && !generic.test(x) && !/:$/.test(x))
    || (sentences[0] || '').replace(/:$/, '.');
  return first.length > 160 ? first.slice(0, 157).replace(/\s+\S*$/, '') + '…' : first;
}

function parse(file, id, side = false) {
  let custom = '', ai = '', firstPrompt = '', start = '', end = '', lastReply = '';
  const body = [];
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!l) continue;
    let r; try { r = JSON.parse(l); } catch { continue; }
    if (r.type === 'custom-title') custom = r.customTitle;
    if (r.type === 'ai-title') ai = r.aiTitle;
    if (r.type === 'queue-operation' && typeof r.content === 'string' && r.content.includes('<task-notification>')) {
      const g = k => (r.content.match(new RegExp(`<${k}>([\\s\\S]*?)</${k}>`)) || [])[1] || '';
      const ts = r.timestamp ? local(r.timestamp).replace(/-(\d\d)-(\d\d)$/, ' $1:$2') : '';
      body.push(`**⚙️ Task ${g('task-id')} — ${g('status')} — ${ts}:** ${g('summary')}\n`);
      continue;
    }
    if ((r.type !== 'user' && r.type !== 'assistant') || (r.isSidechain && !side)) continue;
    if (r.timestamp) { start = start || r.timestamp; end = r.timestamp; }
    const ts = r.timestamp ? local(r.timestamp).replace(/-(\d\d)-(\d\d)$/, ' $1:$2') : '';
    const c = r.message && r.message.content;
    if (r.type === 'user') {
      if (r.isMeta) continue;
      if (typeof c === 'string' || (Array.isArray(c) && c.some(b => b.type === 'text'))) {
        const t = textOf(c).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
        if (!t || redacted(t)) continue;
        if (!firstPrompt) { const p = t.replace(/<\/?pasted_content[^>]*>/g, '').trim(); if (!p.startsWith('<')) firstPrompt = p; }
        const ctx = [];
        const own = t.replace(/<(browser_instruction|ide_opened_file|ide_selection)>([\s\S]*?)<\/\1>/g, (_, tag, inner) => {
          ctx.push(`<details><summary>Injected: ${tag}</summary>\n\n${fence(inner.trim())}\n\n</details>\n`);
          return '';
        }).trim();
        const quoted = own ? own.split('\n').map(x => x ? `> ${x}` : '>').join('\n') : '> _(no typed text)_';
        body.push(`---\n\n## 🧑 User — ${ts}\n\n${quoted}\n\n${ctx.length ? `---\n\n${ctx.join('\n')}\n---\n` : ''}`);
      }
      if (Array.isArray(c)) for (const b of c) if (b.type === 'tool_result') {
        const t = textOf(b.content);
        if (redacted(t)) continue;
        body.push(`<details><summary>Tool result${b.is_error ? ' (error)' : ''}</summary>\n\n${fence(cut(t.trim(), 2000))}\n\n</details>\n`);
      }
    } else if (Array.isArray(c)) {
      for (const b of c) {
        if (b.type === 'text' && redacted(b.text)) continue;
        if (b.type === 'text' && b.text.trim().length > 20) lastReply = b.text;
        if (b.type === 'text' && b.text.trim()) body.push(`## 🤖 Claude — ${ts}\n\n${b.text.trim()}\n`);
        else if (b.type === 'tool_use' && !redacted(JSON.stringify(b.input))) body.push(`**Tool: ${b.name}**\n\n${fence(cut(JSON.stringify(b.input, null, 1), 1500))}\n`);
      }
    }
  }
  if (!body.length) return null;
  const title = custom || ai || firstPrompt.split('\n')[0].slice(0, 80) || id;
  return { title, start, end, body, summary: summarize(lastReply) };
}

// Background task outputs live in %TEMP%/claude/<root>/<session>/tasks/*.output and are wiped by the OS; copy them.
const TMP = path.join(os.tmpdir(), 'claude');
const tmpRoots = (() => { try { return fs.readdirSync(TMP).map(d => path.join(TMP, d)); } catch { return []; } })();
const ls = d => { try { return fs.readdirSync(d); } catch { return []; } };
const TASK_MAX = 500000;

function companions(id) {
  const subDir = path.join(SRC, id, 'subagents');
  const agents = ls(subDir).filter(f => /^agent-.*\.jsonl$/.test(f)).map(f => {
    const aid = f.slice(6, -6), file = path.join(subDir, f);
    let meta = {}; try { meta = JSON.parse(fs.readFileSync(path.join(subDir, `agent-${aid}.meta.json`), 'utf8')); } catch {}
    return { aid, file, meta, mtime: fs.statSync(file).mtimeMs };
  });
  const aids = new Set(agents.map(a => a.aid));
  const tasks = tmpRoots.flatMap(r => ls(path.join(r, id, 'tasks')).filter(f => f.endsWith('.output'))
    .map(f => ({ tid: f.slice(0, -7), file: path.join(r, id, 'tasks', f) })))
    .filter(t => !aids.has(t.tid)).map(t => ({ ...t, st: fs.statSync(t.file) })).filter(t => t.st.isFile() && t.st.size);
  return { agents, tasks };
}

// Flat, hierarchy-encoded names (byte, VS Code and Explorer sort agree: only digits differ at branch points):
//   <session start YYYY-MM-DD-HH-MM-SS>---00-<title>.md                     session
//   <session start>---<HH-MM-SS>-agent-<type>.md                             level-1 leaf
//   <session start>---<HH-MM-SS>---00-agent-<type>.md                        level-1 with children
//   <session start>---<parent HH-MM-SS>---<HH-MM-SS>-task-<id>.txt           level 2
// "00" heads a group so it sorts above its children. Agent/task time = start (first transcript record).
const lts = iso => { const d = new Date(iso); return `${local(d.toISOString())}-${pad(d.getSeconds())}`; };
// Hours count from the session's local midnight so runs past midnight keep sorting after (24-xx-xx, 48-…).
let day0 = 0;
const hms = iso => { const d = new Date(iso), h = Math.floor((d - day0) / 3600000); return `${pad(h)}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`; };
const dash = t => safe(t).replace(/\s+/g, '-');
const LVL = '---';

let changed = 0;
for (const f of fs.readdirSync(SRC).filter(f => f.endsWith('.jsonl'))) {
  const id = f.slice(0, -6), file = path.join(SRC, f);
  const comp = companions(id);
  const mtime = Math.max(fs.statSync(file).mtimeMs, ...comp.agents.map(a => a.mtime), ...comp.tasks.map(t => t.st.mtimeMs));
  if (!ALL && man[id] && man[id].mtime >= mtime) continue;
  const s = parse(file, id);
  if (!s) continue;
  day0 = new Date(s.start).setHours(0, 0, 0, 0);
  const root = lts(s.start), name = `${root}${LVL}00-${dash(s.title)}.md`;
  const old = man[id] || {};
  if (old.file && old.file !== name) fs.rmSync(path.join(OUT, old.file), { force: true });

  // Nodes: agents + tasks (live in temp, or archived from a previous export). Parent = transcript that mentions it.
  const raw = { [id]: fs.readFileSync(file, 'utf8') };
  const nodes = [];
  for (const a of comp.agents) {
    const sa = parse(a.file, a.aid, true);
    if (!sa) continue;
    raw[a.aid] = fs.readFileSync(a.file, 'utf8');
    nodes.push({ kind: 'agent', key: a.aid, a, sa, start: sa.start });
  }
  const oldTasks = new Map((old.comps || []).filter(c => c.kind === 'task').map(c => [c.key || c.short, c.file]));
  const liveTasks = new Map(comp.tasks.map(t => [t.tid, t]));
  for (const tid of new Set([...liveTasks.keys(), ...oldTasks.keys()])) nodes.push({ kind: 'task', key: tid, t: liveTasks.get(tid), oldFile: oldTasks.get(tid) });
  const findLine = (needle, prefer) => {
    for (const k of [...prefer, id]) for (const l of raw[k].split('\n')) if (l.includes(needle)) {
      const ts = (l.match(/"timestamp":"([^"]+)"/) || [])[1];
      return { owner: k, ts };
    }
    return null;
  };
  const agentKeys = nodes.filter(n => n.kind === 'agent').map(n => n.key);
  for (const n of nodes) {
    if (n.kind === 'agent') {
      const tu = n.a.meta.toolUseId;
      const hit = tu && (n.a.meta.spawnDepth || 1) > 1 ? findLine(`"id":"${tu}"`, agentKeys.filter(k => k !== n.key)) : null;
      n.parent = hit && hit.owner !== id ? hit.owner : null;
    } else {
      const hit = findLine(n.key, agentKeys);
      n.parent = hit && hit.owner !== id ? hit.owner : null;
      n.start = (hit && hit.ts) || (n.t ? new Date(n.t.st.birthtimeMs || n.t.st.mtimeMs).toISOString() : s.start);
    }
  }
  const byKey = new Map(nodes.map(n => [n.key, n]));
  const hasKids = new Set(nodes.filter(n => n.parent).map(n => n.parent));
  const prefixOf = n => n.parent && byKey.has(n.parent) ? `${prefixOf(byKey.get(n.parent))}${LVL}${hms(byKey.get(n.parent).start)}` : root;
  const depthOf = n => n.parent && byKey.has(n.parent) ? 1 + depthOf(byKey.get(n.parent)) : 1;
  const used = new Set();
  const comps = [];
  for (const n of nodes) {
    const head = `${prefixOf(n)}${LVL}${hms(n.start)}${hasKids.has(n.key) ? `${LVL}00` : ''}`;
    let fn = n.kind === 'agent' ? `${head}-agent-${dash(n.a.meta.agentType || 'agent')}` : `${head}-task-${n.key}`;
    if (used.has(fn)) fn += `-${n.key.slice(0, 6)}`;
    used.add(fn);
    fn += n.kind === 'agent' ? '.md' : '.txt';
    if (n.kind === 'agent') {
      const type = n.a.meta.agentType || 'agent', desc = n.a.meta.description || n.sa.title;
      fs.writeFileSync(path.join(OUT, fn), `# Subagent: ${type} — ${desc}\n\n- Session: [${s.title}](<${name}>)\n- Agent: \`${n.key}\`\n- Model: ${n.a.meta.model || '?'}\n- Mode: ${n.a.meta.requestShape || '?'}\n- Start: ${n.sa.start}\n- End: ${n.sa.end}\n\n` + n.sa.body.join('\n'));
      comps.push({ kind: 'agent', key: n.key, depth: depthOf(n), label: `${type} — ${desc}`, short: type, file: fn });
    } else if (n.t) {
      const txt = fs.readFileSync(n.t.file, 'utf8');
      fs.writeFileSync(path.join(OUT, fn), txt.length > TASK_MAX ? txt.slice(-TASK_MAX) + `\n… [first ${txt.length - TASK_MAX} chars dropped]` : txt);
      comps.push({ kind: 'task', key: n.key, depth: depthOf(n), label: `task ${n.key} (${n.t.st.size} bytes)`, short: n.key, file: fn });
    } else if (n.oldFile && fs.existsSync(path.join(OUT, n.oldFile))) {
      if (n.oldFile !== fn) fs.renameSync(path.join(OUT, n.oldFile), path.join(OUT, fn));
      comps.push({ kind: 'task', key: n.key, depth: depthOf(n), label: `task ${n.key} (archived)`, short: n.key, file: fn });
    }
  }
  const keep = new Set(comps.map(c => c.file));
  for (const c of old.comps || []) if (!keep.has(c.file)) fs.rmSync(path.join(OUT, c.file), { force: true });
  comps.sort((x, y) => (x.file < y.file ? -1 : 1));
  const icon = k => k === 'agent' ? '🤖' : '⚙️';
  fs.writeFileSync(path.join(OUT, name),
    `# ${s.title}\n\n- Session: \`${id}\`\n- Start: ${s.start}\n- End: ${s.end}\n- Summary: ${s.summary}\n\n`
    + (comps.length ? `## Subagents & background tasks\n\n${comps.map(c => `${'  '.repeat(c.depth - 1)}- ${icon(c.kind)} [${c.label.replace(/[[\]]/g, '')}](<${c.file}>)`).join('\n')}\n\n` : '') + s.body.join('\n'));
  man[id] = { file: name, comps: comps.map(({ kind, key, depth, short, file }) => ({ kind, key, depth, short, file })), title: s.title, start: s.start, summary: s.summary, mtime };
  changed++;
}

// Mirror auto-memory (lives outside the repo) as data/sessions/<user>/00-memory-<file>.
const MEM = path.join(SRC, 'memory'), memFiles = [];
if (fs.existsSync(MEM)) {
  const src = new Set(ls(MEM).filter(f => fs.statSync(path.join(MEM, f)).isFile()));
  for (const f of src) {
    const a = path.join(MEM, f), b = path.join(OUT, `00-memory-${f}`);
    memFiles.push(`00-memory-${f}`);
    if (!fs.existsSync(b) || fs.readFileSync(a, 'utf8') !== fs.readFileSync(b, 'utf8')) { fs.copyFileSync(a, b); changed++; }
  }
  for (const f of ls(OUT)) if (f.startsWith('00-memory-') && !src.has(f.slice(10))) { fs.rmSync(path.join(OUT, f), { force: true }); changed++; }
}

if (changed) {
  fs.writeFileSync(MANIFEST, JSON.stringify(man, null, 1));
  const cell = cs => (cs || []).map(c => `${'↳'.repeat((c.depth || 1) - 1)}${c.kind === 'agent' ? '🤖' : '⚙️'} [${c.short}](<${c.file}>)`).join(' · ');
  const rows = Object.entries(man).sort((a, b) => b[1].start.localeCompare(a[1].start))
    .map(([id, m]) => `| ${local(m.start)} | [${m.title.replace(/\|/g, '/')}](<${m.file}>) | ${(m.summary || '').replace(/\|/g, '/')} | ${cell(m.comps)} | \`${id}\` |`);
  const mem = memFiles.sort().map(f => `[${f.slice(10, -3)}](<${f}>)`).join(' · ');
  fs.writeFileSync(path.join(OUT, '00-README.md'),
    `# Claude Code sessions — ${path.basename(ROOT)} — ${USER}\n\nGenerated by \`node ~/.claude/hooks/export-sessions.js\` (auto via the global Stop hook). Titles = VS Code plugin session names; prefix = local start time. Summary = first sentence of the last Claude reply. Tool inputs/results truncated; thinking omitted. Session = \`<start>---00-<title>.md\`; each \`---<HH-MM-SS>\` adds one level (subagent \`-agent-\`, background task \`-task-\`); \`---00\` heads a group with children. Auto-memory mirrored as \`00-memory-*\`.\n\n**Memory:** ${mem}\n\n| Start (local) | Session | Summary | Subagents / tasks | ID |\n|---|---|---|---|---|\n${rows.join('\n')}\n`);
}
if (process.stdout.isTTY) console.log(`${changed} session(s) exported`);
