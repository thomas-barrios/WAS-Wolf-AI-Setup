#!/usr/bin/env node
// Launch gate for an unattended / supervised run (shared WAS; generalized from SFL-Apex scripts/brief-lint.js
// plus ECC loop-design-check). The supervisor runs it before its first check; exit 1 = do not start.
//
//   node ~/.claude/hooks/brief-lint.js <worker brief.md> [<supervisor prompt.md> ...] [--phase <phase dir>]
//
// Brief shape: ~/.claude/templates/worker-brief.md. The first file is the worker brief (all checks);
// further files (supervisor prompt) get the limit checks only. A project's own scripts/brief-lint.js runs too.
"use strict";
const fs = require("fs");
const path = require("path");

const LIMITS = { rounds: 2, plans: 3, items: 25, budgetMax: 25 };
const SIZES = ["trivial", "small", "large"];
const args = process.argv.slice(2);
const pi = args.indexOf("--phase");
const phaseDir = pi >= 0 ? args.splice(pi, 2)[1] : null;
if (!args.length) { console.error("usage: brief-lint.js <brief> [<supervisor prompt> ...] [--phase <dir>]"); process.exit(64); }

const fails = [];
let budgetSeen = false;

// --- limit checks: every file (a brief or prompt may tighten limits, never loosen them) ---
for (const f of args) {
  const t = fs.readFileSync(f, "utf8");
  const name = path.basename(f);
  t.split(/\r?\n/).forEach((line, i) => {
    const at = `${name}:${i + 1}`;
    for (const m of line.matchAll(/\bround\s+(\d+)\b/gi))
      if (Number(m[1]) > LIMITS.rounds && !/never|no round|not allowed/i.test(line))
        fails.push(`${at} names round ${m[1]}; the limit is ${LIMITS.rounds} per item. A brief may lower it, never raise it.`);
    const rl = line.match(/round limit[^\d]*(\d+)/i);
    if (rl && Number(rl[1]) > LIMITS.rounds) fails.push(`${at} round limit ${rl[1]} > ${LIMITS.rounds}.`);
    if (/model\s*[:=]\s*`?(fable|opus)`?/i.test(line) && /tester|supervisor|monitor|owner/i.test(line))
      fails.push(`${at} puts a watcher (tester/supervisor/monitor/owner) on a top model; use sonnet.`);
    if (/prompt wins|brief wins|overrides? (the )?(project )?CLAUDE\.md|ignore (the )?(cost|loop) (limits|triggers)/i.test(line))
      fails.push(`${at} claims precedence over CLAUDE.md or the supervisor limits; those always win.`);
    const b = line.match(/phase budget[^\d]*(\d+)\s*(?:pts|points|%)/i);
    if (b) {
      budgetSeen = true;
      if (Number(b[1]) > LIMITS.budgetMax) fails.push(`${at} phase budget ${b[1]} pts exceeds ${LIMITS.budgetMax}; split the run.`);
    }
  });
}
if (!budgetSeen) fails.push(`no "Phase budget: <N> pts" line (7-day points this run may spend; default 20, max ${LIMITS.budgetMax}).`);

// --- design checks: the worker brief only (ECC loop-design-check failure modes 1-4) ---
const brief = fs.readFileSync(args[0], "utf8");
const bname = path.basename(args[0]);
function section(title) {
  const re = new RegExp(`^##\\s+${title}\\b.*$`, "im");
  const m = brief.match(re);
  if (!m) return null;
  const rest = brief.slice(m.index + m[0].length);
  const end = rest.search(/^##\s/m);
  return (end < 0 ? rest : rest.slice(0, end)).split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("<!--"));
}
const bullets = lines => (lines || []).filter(l => /^[-*]\s+|^\d+[.)]\s+/.test(l)).map(l => l.replace(/^([-*]|\d+[.)])\s+/, ""));

const done = section("Done when");
if (!done) fails.push(`${bname}: no "## Done when" section. Each line = a check a script can decide (command + exit code, a count, a number).`);
else {
  const items = bullets(done);
  if (!items.length) fails.push(`${bname}: "## Done when" has no bullets.`);
  for (const d of items)
    if (!/`[^`]+`|\d/.test(d) || /\b(looks? (good|right|ok|fine)|clean(er)?|nice|better|sharper|well)\b/i.test(d) && !/`[^`]+`/.test(d))
      fails.push(`${bname}: done condition not machine-checkable: "${d.slice(0, 90)}". Name the command, count or number.`);
}
const mustNot = bullets(section("Must not"));
if (!mustNot.length) fails.push(`${bname}: no "## Must not" bullets (boundaries next to the done condition: no deleting or weakening tests, no files outside scope, ...).`);

const scope = section("Scope");
const scopePaths = bullets(scope);
if (!scopePaths.length) fails.push(`${bname}: no "## Scope" bullets (paths this lane may write; anything else triggers SCOPE).`);

const open = section("Open questions");
if (open) {
  const o = bullets(open).filter(l => !/^none\b/i.test(l));
  const prose = open.filter(l => !/^[-*]|^\d+[.)]/.test(l) && !/^none\b/i.test(l));
  if (o.length || prose.length) fails.push(`${bname}: ${o.length + prose.length} open question(s). Settle them before launch (move to "## Decided before launch"); a worker will not ask mid-run, it guesses.`);
}
brief.split(/\r?\n/).forEach((l, i) => {
  if (/\b(TBD|TODO|to be decided|ask the user)\b/i.test(l) && !/^##/.test(l) && !/never|do not/i.test(l))
    fails.push(`${bname}:${i + 1} unresolved: "${l.trim().slice(0, 80)}". Decide before launch.`);
});

const plans = section("Plans");
const planLines = bullets(plans);
for (const p of planLines) {
  const s = p.match(/\[size:\s*(\w+)\]/i);
  if (!s || !SIZES.includes(s[1].toLowerCase())) fails.push(`${bname}: plan line without [size: ${SIZES.join("|")}]: "${p.slice(0, 80)}".`);
}

if (!/\.planning\/handoff\/\S+\.md/.test(brief)) fails.push(`${bname}: no handoff path (.planning/handoff/<lane>.md).`);

// --- phase size (from SFL-Apex): unbuilt plans and review items in scope ---
if (phaseDir) {
  const files = fs.readdirSync(phaseDir);
  const ids = new Map();
  for (const p of planLines) { const m = p.match(/^(\d{2})\b[^:]*:\s*(.+?)\.?\s*$/); if (m) ids.set(m[1], m[2]); }
  const unbuilt = files.filter(f => /-PLAN\.md$/.test(f) && !files.includes(f.replace(/-PLAN\.md$/, "-SUMMARY.md")));
  const inScope = ids.size ? unbuilt.filter(f => ids.has((f.match(/-(\d{2})-PLAN\.md$/) || [])[1])) : unbuilt;
  const where = ids.size ? `${bname} plans (unbuilt)` : `${phaseDir} (unbuilt)`;
  if (inScope.length > LIMITS.plans) fails.push(`${inScope.length} plans in ${where}; at most ${LIMITS.plans} per unattended run. Split it.`);
  const rj = files.find(f => /-REVIEW\.json$/.test(f));
  if (rj) {
    const items = JSON.parse(fs.readFileSync(path.join(phaseDir, rj), "utf8")).items || [];
    let n = items.length;
    if (ids.size) {
      const text = [...ids.values()].join(" , ");
      const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      n = items.filter(i => new RegExp(`(^|[^\\w.-])${esc(i.id)}(?![\\w.-])`).test(text)).length;
    }
    if (n > LIMITS.items) fails.push(`${n} review items in ${where}; at most about ${LIMITS.items} per unattended run. Split it.`);
  }
}

if (fails.length) { console.log("BRIEF-LINT FAIL"); fails.forEach(f => console.log("- " + f)); process.exit(1); }
console.log(`BRIEF-LINT OK scope=${scopePaths.join(",")} plans=${planLines.length}`);
