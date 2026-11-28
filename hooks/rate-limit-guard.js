// UserPromptSubmit / PostToolUse / SubagentStart: injects live 5h/7d usage + the pause/resume routine.
// Main session: hourly, on level change, every call at >=99%. Subagents: routine once at start, then same throttle.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { get, line, WARN, STOP, STOP_7D } = require('./usage-check.js');

const STATE = path.join(os.homedir(), '.claude', 'rate-limit-guard.state.json');
const HOUR = 3600e3;
const CHECK = 'node ~/.claude/hooks/usage-check.js';

const ROUTINE_AGENT =
  `[usage-limits routine — subagent] Before each task/plan step run \`${CHECK}\` (exit 0 ok, 1 warn >=${WARN}%, 2 stop >=${STOP}%). ` +
  `warn: finish only the current atomic step. stop: do not start new work; commit/save WIP, write a handoff (what is done, what is next, files touched) ` +
  `into the plan/STATE/session file you own, then end with a final line exactly \`LIMIT-PAUSE resume_at=<ISO from the check> handoff=<path>\`. ` +
  `If you have CronCreate/ScheduleWakeup, also schedule your own one-shot continuation at resume_at.`;

const ROUTINE_MAIN = at =>
  `STOP new work now. Commit/save WIP, write a handoff note (.planning/STATE.md or session file), ` +
  `then schedule ONE one-shot continuation at ${at ? at.toLocaleString() + ' (' + at.toISOString() + ')' : 'reset + 5 min'} via CronCreate (or ScheduleWakeup inside /loop) ` +
  `whose prompt resumes from the handoff and re-runs \`${CHECK}\` first; tell the user in one line. ` +
  `Any subagent returning \`LIMIT-PAUSE resume_at=...\` gets the same: schedule continuation at its resume_at, don't respawn now.`;

let input = '';
const t = setTimeout(() => process.exit(0), 4500);
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => input += c);
process.stdin.on('end', async () => {
  let ev = {};
  try { ev = JSON.parse(input); } catch {}
  const hookEventName = ev.hook_event_name || 'UserPromptSubmit';
  const s = await get({ timeoutMs: 2500 });
  clearTimeout(t);

  let st = {};
  try { st = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch {}
  const key = (ev.session_id || 'x') + (ev.agent_id ? ':' + ev.agent_id : '');
  const last = st[key] || { at: 0, level: 'ok' };
  const start = hookEventName === 'SubagentStart';
  const pause = hookEventName === 'PostToolUse' && /^(Agent|Task)$/.test(ev.tool_name || '') &&
    (JSON.stringify(ev.tool_response || '').match(/LIMIT-PAUSE resume_at=(\S+?)(?:\s|\\n|"|`|$)(?:handoff=(\S+?)(?:\s|\\n|"|`|$))?/) || null);
  if (pause) {
    const at = new Date(pause[1]);
    const when = isNaN(at) ? (s.resumeAt || null) : at;
    const msg = line(s) + `\nSubagent paused on the usage limit (handoff ${pause[2] || 'in its result'}). ` + ROUTINE_MAIN(when);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: msg } }));
    return;
  }
  const due = start || Date.now() - last.at >= HOUR || (s.level !== last.level && s.level !== 'unknown') || s.level === 'stop';
  if (!due) return;
  st[key] = { at: Date.now(), level: s.level };
  for (const k of Object.keys(st)) if (Date.now() - st[k].at > 7 * 24 * HOUR) delete st[k];
  try { fs.writeFileSync(STATE, JSON.stringify(st)); } catch {}

  let msg = line(s);
  if (start) msg += '\n' + ROUTINE_AGENT;
  if (s.level === 'warn') msg += ` ≥${WARN}%: finish the current atomic step only, keep work small.`;
  if (s.level === 'stop') msg += ` stop (≥${STOP}%): ` + (start || ev.agent_id ? 'apply the stop branch of the routine now.' : ROUTINE_MAIN(s.resumeAt));
  if (s.level === 'unknown' && !start) msg += ` Usage unknown: run \`${CHECK} --fresh\`.`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: msg } }));
});
