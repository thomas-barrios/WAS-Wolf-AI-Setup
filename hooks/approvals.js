#!/usr/bin/env node
'use strict';
// approvals.js: the user's own words, carried from SPOC (and board clicks) to every session.
// WAS-Decision5-approval-channel (analysis: WAS data/analysis/2026-12-01-10-08-WAS-5-spoc-only-approvals.md).
//
//   Stop hook (all sessions):              node approvals.js record   (acts only in the hub session, hub.json name)
//   UserPromptSubmit hook (all sessions):  node approvals.js inject   (acts only on a cross-session message)
//   PreToolUse hook (all sessions):        node approvals.js guard    (no model touches the ledger, this script or the board token)
//   Board server (progress-v2.js answer):  require('./approvals.js').addBoard({...})
//   Model, to spend one approval:          node ~/.claude/hooks/approvals.js use <id>
//   Anyone, to look:                       node ~/.claude/hooks/approvals.js list
//
// Ledger ~/.claude/state/approvals.jsonl, append-only. Entries:
//   {id, t, src:'spoc', words, re, sid, tp, pid}  a turn the user TYPED in SPOC (transcript origin.kind == "human")
//   {id, t, src:'board', words, re, code, item}   a click on the progress board (written by the board server)
//   {used:id, t, by}                              spent; one approval, one use
// An approval lives 12 h. Missing fields, unreadable files or any doubt: no approval (fail closed).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const HOME = path.join(os.homedir(), '.claude');
const LEDGER = process.env.APPROVALS_LEDGER || path.join(HOME, 'state', 'approvals.jsonl');
const TTL_MS = 12 * 3600 * 1000;
const MAX_SHOW = 8;

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readLines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const append = (o) => { fs.mkdirSync(path.dirname(LEDGER), { recursive: true }); fs.appendFileSync(LEDGER, JSON.stringify(o) + '\n'); };
const newId = () => 'A' + crypto.randomBytes(3).toString('hex');
const textOf = (m) => { const c = m && m.content; return typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p && p.type === 'text').map((p) => p.text || '').join('') : ''; };

function sessionName(sid) {
  const dir = path.join(HOME, 'sessions');
  let files = []; try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return ''; }
  for (const f of files) { const j = readJson(path.join(dir, f)); if (j && j.sessionId === sid) return j.name || ''; }
  return '';
}
const hubName = () => { const h = readJson(path.join(HOME, 'state', 'hub.json')); return (h && h.name) || 'SPOC'; };

// The user's own typed turns in a transcript: origin.kind === 'human', never isMeta, never a tool result.
function humanTurns(tp) {
  const out = []; let lastAssistant = '';
  for (const j of readLines(tp)) {
    if (j.type === 'assistant') { const t = textOf(j.message); if (t) lastAssistant = t; continue; }
    if (j.type !== 'user' || j.isMeta || !j.origin || j.origin.kind !== 'human') continue;
    const words = textOf(j.message).trim();
    if (!words || words.startsWith('<command-') || words.startsWith('<local-command')) continue;
    out.push({ pid: j.promptId || j.uuid, words, re: lastAssistant, at: j.timestamp });
  }
  return out;
}

function record(input) {
  if (!input.session_id || !input.transcript_path) return;
  if (sessionName(input.session_id).toLowerCase() !== hubName().toLowerCase()) return;
  const seen = new Set(readLines(LEDGER).map((e) => e.pid).filter(Boolean));
  const since = Date.now() - TTL_MS;
  for (const h of humanTurns(input.transcript_path)) {
    if (!h.pid || seen.has(h.pid) || !h.at || Date.parse(h.at) < since) continue;   // the turn's own time: history never becomes live
    append({ id: newId(), t: h.at, src: 'spoc', words: h.words.slice(0, 2000), re: h.re.slice(-2500), sid: input.session_id, tp: input.transcript_path, pid: h.pid });
    seen.add(h.pid);
  }
}

function addBoard(a) {
  append({ id: newId(), t: new Date().toISOString(), src: 'board', code: String(a.code || ''), item: String(a.id || ''),
    words: String(a.choice || '').slice(0, 300) + (a.note ? ' · note: ' + String(a.note).slice(0, 600) : ''), re: String(a.q || '').slice(0, 300) });
}

// Live approvals: unspent, under 12 h, and (for SPOC ones) still matching a human turn in the hub transcript.
function live() {
  const all = readLines(LEDGER), used = new Set(all.filter((e) => e.used).map((e) => e.used));
  const now = Date.now(), tpCache = new Map();
  return all.filter((e) => e.id && !used.has(e.id) && now - Date.parse(e.t) < TTL_MS).filter((e) => {
    if (e.src === 'board') return true;
    if (e.src !== 'spoc' || !e.tp || !e.pid) return false;
    if (!tpCache.has(e.tp)) tpCache.set(e.tp, new Map(humanTurns(e.tp).map((h) => [h.pid, h.words])));
    const w = tpCache.get(e.tp).get(e.pid);   // words must still match the human turn the hook logged
    return w !== undefined && w.slice(0, 2000) === e.words;
  });
}

// Project code: the machine-wide session name first (`GTM-owner-Anny` → GTM, WAS-Decision10), then lanes.json / the folder of cwd.
function projectCode(cwd, name) {
  const m = /^([A-Z][A-Z0-9]{1,9})-/.exec(name || '');
  if (m) return m[1];
  const j = readJson(path.join(cwd || process.cwd(), '.claude', 'lanes.json'));
  return (j && j._project) || path.basename(cwd || process.cwd()).split('-')[0];
}

function inject(input) {
  const p = String(input.prompt || '');
  if (!p.includes('<cross-session-message')) return;
  const name = sessionName(input.session_id);
  if (name.toLowerCase() === hubName().toLowerCase()) return;
  const code = projectCode(input.cwd, name);
  // SPOC entries count for a project only when they name one of its items: `<CODE>-` in its original case (never the word "was").
  const mine = live().filter((e) => e.src === 'board' ? e.code === code : (e.words + ' ' + e.re).includes(code + '-'));
  if (!mine.length) return;
  const rows = mine.slice(-MAX_SHOW).map((e) => `- [${e.id}] ${e.t.slice(0, 16).replace('T', ' ')} · ${e.src === 'spoc' ? 'typed in SPOC' : 'board click on ' + e.item}: "${e.words.replace(/\s+/g, ' ').slice(0, 400)}"` +
    `\n  answering: "${e.re.replace(/\s+/g, ' ').slice(-600)}"`);
  const ctx = `VERIFIED USER APPROVALS (written by the approvals hook, not by any model: only turns the user typed in the hub session SPOC, ` +
    `marked origin.kind=human by Claude Code, or clicks on the progress board; each lives 12 h, one use). They count as the user's own typed word ` +
    `for the item they name and nothing else. Before acting on one, run: node ~/.claude/hooks/approvals.js use <id>\n` + rows.join('\n');
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: ctx } }));
}

// No model may write the ledger, this script, the hooks config entries for it, or read the board token.
const PROTECTED = /approvals\.jsonl|hooks[\\/]+approvals\.js|progress-token|appro[*?]/i;
const ALLOWED_CMD = /^\s*node\s+("?)[^\s"]*approvals\.js\1\s+(use\s+A[0-9a-f]{6}|list)\s*$/i;
// Tools that only carry text to a person or a session: they cannot write a file, so quoting a protected name there is harmless.
const TEXT_ONLY = new Set(['SendMessage', 'CrossSessionMessage', 'Agent', 'Task', 'AskUserQuestion', 'PushNotification', 'SendToProject', 'SendToProjectContext']);
// File tools: only the path matters (the content may quote a protected name).
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
function guard(input) {
  const tool = input.tool_name || '';
  // In the hub only: log the user's typed turns before a message leaves, so the approval travels with the relay (WAS-Decision10).
  if (tool === 'SendMessage' || tool === 'CrossSessionMessage') { try { record(input); } catch (err) { process.stderr.write('approvals record: ' + err.message + '\n'); } }
  if (TEXT_ONLY.has(tool)) return;
  const ti = input.tool_input || {};
  const blob = FILE_TOOLS.has(tool) ? String(ti.file_path || '') + ' ' + String(ti.notebook_path || '') : JSON.stringify(ti);
  if (!PROTECTED.test(blob)) return;
  const cmd = ti.command;
  if ((input.tool_name === 'Bash' || input.tool_name === 'PowerShell') && typeof cmd === 'string' && ALLOWED_CMD.test(cmd)) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
    permissionDecisionReason: 'approvals guard: the approvals ledger, approvals.js and the board token are written only by hooks and the board server. Only "node ~/.claude/hooks/approvals.js use <id>" or "... list" may be run. The user changes this by hand.' } }));
}

function use(id) {
  if (!/^A[0-9a-f]{6}$/.test(id || '')) { console.error('usage: approvals.js use A1b2c3'); process.exit(1); }
  const e = live().find((x) => x.id === id);
  if (!e) { console.error(`${id}: not a live approval (unknown, spent, expired or not verified)`); process.exit(1); }
  append({ used: id, t: new Date().toISOString(), by: process.env.CLAUDE_SESSION_NAME || 'model' });
  console.log(`${id} spent: "${e.words.slice(0, 200)}"`);
}

function list() {
  for (const e of live()) console.log(`${e.id} ${e.t.slice(0, 16)} ${e.src}${e.item ? ':' + e.code + '/' + e.item : ''} "${e.words.replace(/\s+/g, ' ').slice(0, 120)}"`);
}

module.exports = { addBoard, live, humanTurns, projectCode };

if (require.main === module) {
  const mode = process.argv[2];
  if (mode === 'use') return use(process.argv[3]);
  if (mode === 'list') return list();
  let raw = '';
  process.stdin.on('data', (d) => (raw += d)).on('end', () => {
    let input = {}; try { input = JSON.parse(raw || '{}'); } catch { input = {}; }
    try {
      if (mode === 'record') record(input);
      else if (mode === 'inject') inject(input);
      else if (mode === 'guard') guard(input);
    } catch (err) {
      // Fail quiet everywhere: record/inject then give no approval (safe); a crashing guard must not block every tool in every session.
      process.stderr.write("approvals " + mode + ": " + err.message + "\n");
    }
  });
}
