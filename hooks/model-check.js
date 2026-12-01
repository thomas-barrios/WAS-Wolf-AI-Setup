#!/usr/bin/env node
// model-check.js: warn when a session runs on another model than its role's (WAS-Decision12; user: "restart on correct
// models, make this permanent and persistent on session starting"). Covers every session that loads ~/.claude settings:
// terminal lanes, VS Code tabs, Desktop.
//   SessionStart hook:  node model-check.js start   (uses the hook input's model when Claude Code sends one)
//   Stop hook:          node model-check.js stop    (reads the model of the last reply; warns once per session and model)
//   Anyone:             node model-check.js expect <session name> [cwd]   -> prints the expected model
// Expected model: the project's .claude/lanes.json "_models"[code], else ~/.claude/models.json roles[code], else its default.
// Role code = the middle of <PRJ>-<code>-<Name>; "SPOC" for the hub. Read-only except ~/.claude/state/model-check.json.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME = path.join(os.homedir(), '.claude');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const family = (m) => { const s = String(m || '').toLowerCase(); return ['fable', 'opus', 'sonnet', 'haiku'].find((f) => s.includes(f)) || s; };

function sessionName(sid) {
  const dir = path.join(HOME, 'sessions');
  let files = []; try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return ''; }
  for (const f of files) { const j = readJson(path.join(dir, f)); if (j && j.sessionId === sid) return j.name || ''; }
  return '';
}

function expected(name, cwd) {
  const cfg = readJson(path.join(HOME, 'models.json')) || {};
  const roles = cfg.roles || {}, def = cfg.default || 'sonnet';
  const hub = (readJson(path.join(HOME, 'state', 'hub.json')) || {}).name || 'SPOC';
  if (name && name.toLowerCase() === hub.toLowerCase()) return { code: 'SPOC', model: roles.SPOC || def };
  const m = /^([A-Za-z0-9]+)-(.+)-[A-Z][a-z]+$/.exec(name || '');
  if (!m) return { code: '', model: def };
  const prj = m[1], code = m[2];
  const reg = readJson(path.join(HOME, 'state', 'lanes-registry.json')) || {};
  const key = Object.keys(reg).find((k) => k.toLowerCase() === prj.toLowerCase());
  const repo = (key && reg[key].repo) || cwd;
  const lanes = repo && readJson(path.join(repo, '.claude', 'lanes.json'));
  const pm = lanes && lanes._models || {};
  const k2 = Object.keys(pm).find((k) => k.toLowerCase() === code.toLowerCase());
  const k3 = Object.keys(roles).find((k) => k.toLowerCase() === code.toLowerCase());
  return { code, model: (k2 && pm[k2]) || (k3 && roles[k3]) || def };
}

function lastModel(tp) {
  let fd; try {
    fd = fs.openSync(tp, 'r');
    const size = fs.fstatSync(fd).size, len = Math.min(size, 256 * 1024), buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split(String.fromCharCode(10));
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"model"')) continue;
      let j; try { j = JSON.parse(lines[i]); } catch { continue; }
      if (j.type === 'assistant' && j.message && j.message.model && j.message.model !== '<synthetic>') return j.message.model;
    }
  } catch { } finally { if (fd !== undefined) fs.closeSync(fd); }
  return '';
}

function check(mode, input) {
  const name = sessionName(input.session_id);
  const want = expected(name, input.cwd);
  const actual = (mode === 'start' && input.model && (input.model.id || input.model.display_name || input.model)) || (input.transcript_path && lastModel(input.transcript_path)) || '';
  if (!actual || family(actual) === family(want.model)) return;
  const f = path.join(HOME, 'state', 'model-check.json'), seen = readJson(f) || {};
  const key = input.session_id + ':' + family(actual);
  if (mode === 'stop' && seen[key]) return;                                   // once per session and model
  seen[key] = new Date().toISOString();
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(seen)); } catch { }
  const who = name ? `${name}${want.code ? ' (role ' + want.code + ')' : ''}` : 'this session';
  const msg = `Model check: ${who} runs on ${family(actual)}, its role's model is ${want.model}. Type: /model ${want.model}`;
  const out = { systemMessage: msg };
  if (mode === 'start') out.hookSpecificOutput = { hookEventName: 'SessionStart', additionalContext: msg + ' (tell the user this in your first reply).' };
  process.stdout.write(JSON.stringify(out));
}

module.exports = { expected, family };

if (require.main === module) {
  const mode = process.argv[2];
  if (mode === 'expect') { console.log(expected(process.argv[3], process.argv[4]).model); return; }
  let raw = '';
  process.stdin.on('data', (d) => (raw += d)).on('end', () => {
    let input = {}; try { input = JSON.parse(raw || '{}'); } catch { }
    try { if (mode === 'start' || mode === 'stop') check(mode, input); } catch (err) { process.stderr.write('model-check: ' + err.message + '\n'); }
  });
}
