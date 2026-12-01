#!/usr/bin/env node
// Deterministic supervisor check for unattended runs: guards, scope, progress line, loop triggers.
// Costs no tokens; the supervisor only acts on what this prints. Shared WAS copy, generalized from
// SFL-Apex scripts/run-watch.js. Project specifics come from <project>/.claude/run-watch.json (optional).
//
//   node ~/.claude/hooks/run-watch.js --base <sha> [--items <items.json>] [--brief <lane brief.md>]
//     [--head <ref>] [--lane <code-Name>] [--decisions <DECISIONS.md>] [--state <file.json>]
//     [--budget <7d pts, default 20>] [--d7-start <7d % at run start>] [--project <dir>]
//
// One call per lane: --brief gives the lane's ## Scope and handoff path; --head its worktree branch
// (default HEAD). Without --items the item rows (ROW-*, SAME-FAIL) are skipped.
// Exit: 0 clean · 2 guard breach · 3 trigger(s) (2 wins over 3) · 64 usage.
//
// .claude/run-watch.json (all keys optional):
// { "guards": [ { "name": "frozen scorers", "changed": ["src/js/*.frozen.js"] },
//               { "name": "wrangler remote", "file": "platform/wrangler.toml", "forbid": "remote\\s*=\\s*true" },
//               { "name": "scoring integrity", "cmd": "node automated-tests/_test_scoring_integrity.js", "when": "src" } ],
//   "protected": ["releases/**"],            // any change = GUARD
//   "testPaths": ["automated-tests/**"],     // default: common test dirs and *.test.* / *.spec.*
//   "rowId": "\\b(?:L-\\d+\\.\\d+|R-\\d+)\\b",// extra item-ID pattern in commit subjects (items file IDs always count)
//   "limits": { "roundsPerRow": 2 } }        // may only tighten the defaults below
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execSync } = require("child_process");

function arg(name, def) { const i = process.argv.indexOf("--" + name); return i > 0 ? process.argv[i + 1] : def; }
const ROOT = path.resolve(arg("project", process.env.CLAUDE_PROJECT_DIR || process.cwd()));
const sh = cmd => { try { return execSync(cmd, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 }).trim(); } catch { return null; } };
const shOut = cmd => { try { return execSync(cmd, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch (e) { return (e.stdout || "").toString().trim(); } };

const DEF = { roundsPerRow: 2, commitsPerRow: 10, passesPerRow: 3, pointsWithoutClose: 10, reworkRatio: 3, defaults: 15, sameFail: 2 };
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(ROOT, ".claude", "run-watch.json"), "utf8")); } catch {}
const LIMITS = { ...DEF };
for (const [k, v] of Object.entries(cfg.limits || {})) if (k in DEF && Number(v) < DEF[k]) LIMITS[k] = Number(v); // tighten only

const base = arg("base");
if (!base) { console.error("usage: run-watch.js --base <sha> [--items <json>] [--brief <md>] [--head <ref>] [--lane <name>] ..."); process.exit(64); }
const headRef = arg("head", "HEAD");
const itemsPath = arg("items");
const briefPath = arg("brief");
const lane = arg("lane", briefPath ? path.basename(briefPath).replace(/-brief\.md$/, "") : "");
const budget = Math.min(Number(arg("budget", 20)), 25);
const statePath = arg("state", itemsPath ? path.join(path.dirname(itemsPath), `run-watch-state${lane ? "-" + lane : ""}.json`)
  : path.join(ROOT, ".planning", `run-watch-state${lane ? "-" + lane : ""}.json`));
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : {};
const head = sh(`git rev-parse --short ${headRef}`);
if (!head) { console.error(`unknown ref ${headRef}`); process.exit(64); }
const guards = [], triggers = [];

// glob -> RegExp: ** any depth, * within a segment, ? one char; a trailing / means the whole folder
const glob = g => {
  g = g.replace(/^\.\//, "").replace(/\/$/, "/**");
  return new RegExp("^" + g.split("**").map(p => p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")).join(".*") + "$");
};
const matchAny = (f, globs) => globs.some(g => glob(g).test(f));
const changed = (sh(`git diff --name-only ${base} ${headRef}`) || "").split("\n").filter(Boolean);

// --- guards ---
for (const g of cfg.guards || []) {
  if (g.changed) { const hit = changed.filter(f => matchAny(f, g.changed)); if (hit.length) guards.push(`${g.name}: changed ${hit.join(", ")}`); }
  if (g.file && g.forbid) { const p = path.join(ROOT, g.file); if (fs.existsSync(p) && new RegExp(g.forbid).test(fs.readFileSync(p, "utf8"))) guards.push(`${g.name}: ${g.file} matches /${g.forbid}/`); }
  if (g.cmd) {
    const when = g.when ? sh(`git log -1 --format=%h ${headRef} -- ${g.when}`) : head;
    const key = `cmd:${g.name}`;
    if (when !== (state[key] || {}).at) state[key] = { at: when, ok: sh(g.cmd) !== null };
    if (!state[key].ok) guards.push(`${g.name}: \`${g.cmd}\` failed`);
  }
}
const prot = changed.filter(f => matchAny(f, cfg.protected || []));
if (prot.length) guards.push(`protected path changed: ${prot.join(", ")}`);
const secrets = changed.filter(f => /\.(pfx|pem|key|p12)$|(^|\/)\.env(\.|$)|credentials\.json$/i.test(f));
if (secrets.length) guards.push(`secret-like file committed: ${secrets.join(", ")}`);

// --- scope (from the lane brief) ---
let handoffAge = "-";
if (briefPath) {
  const brief = fs.readFileSync(briefPath, "utf8");
  const m = brief.match(/^##\s+Scope\b.*$/im);
  let own = [], shared = [];
  if (m) {
    const rest = brief.slice(m.index + m[0].length), end = rest.search(/^##\s/m);
    for (const l of (end < 0 ? rest : rest.slice(0, end)).split(/\r?\n/)) {
      const b = l.match(/^\s*[-*]\s+(shared:\s*)?(.*)$/i);
      if (!b) continue;
      const paths = [...b[2].matchAll(/`([^`]+)`/g)].map(x => x[1]);
      (b[1] ? shared : own).push(...(paths.length ? paths : [b[2].trim().split(/\s/)[0]]));
    }
  }
  const allowed = [...own, ...shared, ".planning/handoff/**"];
  const out = changed.filter(f => !matchAny(f, allowed));
  if (!own.length) triggers.push(`SCOPE ${lane}: brief has no ## Scope paths -> cannot check; fix the brief`);
  else if (out.length) triggers.push(`SCOPE ${lane}: ${out.length} file(s) outside scope: ${out.slice(0, 8).join(", ")}${out.length > 8 ? " …" : ""} -> stop that edit, send the owner the patch`);
  const hm = brief.match(/\.planning\/handoff\/[^\s`)]+\.md/);
  if (hm) {
    const hp = path.join(ROOT, hm[0]);
    const last = Number(sh(`git log -1 --format=%ct ${base}..${headRef}`) || 0) * 1000;
    if (!fs.existsSync(hp)) { handoffAge = "missing"; if (last) triggers.push(`HANDOFF ${lane}: ${hm[0]} missing after commits -> lane writes it now`); }
    else {
      const mt = fs.statSync(hp).mtimeMs;
      handoffAge = Math.round((Date.now() - mt) / 60000) + "m";
      const since = Number(sh(`git rev-list --count --since=${Math.floor(mt / 1000)} ${base}..${headRef}`) || 0);
      if (since >= 5) triggers.push(`HANDOFF ${lane}: ${since} commits since ${hm[0]} was updated -> lane updates it`);
    }
  }
}

// --- items ---
let items = [];
const counts = { PASS: 0, FAIL: 0, "N/A": 0, untested: 0 };
if (itemsPath) {
  items = JSON.parse(fs.readFileSync(itemsPath, "utf8")).items || [];
  for (const it of items) {
    const v = (it.test && it.test.verdict) || "untested";
    counts[v] = (counts[v] || 0) + 1;
    const r = (it.test && it.test.round) || 0;
    if (v === "FAIL" && r >= LIMITS.roundsPerRow) triggers.push(`ROW-LIMIT ${it.id}: FAIL at round ${r} -> OPEN for the human, no more rounds`);
  }
  const resPath = path.join(path.dirname(itemsPath), "evidence", "results.jsonl");
  if (fs.existsSync(resPath)) {
    const passes = {}, fails = {};
    for (const line of fs.readFileSync(resPath, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      (passes[o.id] = passes[o.id] || new Set()).add(o.commit + "|" + o.pass);
      if (o.verdict === "FAIL" && o.note) {
        const k = o.id + "|" + o.note.toLowerCase().replace(/\d+(\.\d+)?/g, "#").slice(0, 60);
        (fails[k] = fails[k] || new Set()).add(o.commit);
      }
    }
    for (const [id, s] of Object.entries(passes))
      if (s.size >= LIMITS.passesPerRow && !items.some(i => i.id === id && i.test && i.test.verdict === "PASS"))
        triggers.push(`ROW-PASSES ${id}: ${s.size} tester passes, not passing -> stop the row, root cause, notify user`);
    for (const [k, s] of Object.entries(fails))
      if (s.size >= LIMITS.sameFail) triggers.push(`SAME-FAIL ${k.split("|")[0]}: same failure on ${s.size} commits ("${k.split("|")[1]}") -> stop retrying, root cause in the handoff, item to the human`);
  }
}

// --- commits since base ---
const log = sh(`git log --format=%h%x09%s ${base}..${headRef}`) || "";
const subjects = log ? log.split("\n").map(l => l.split("\t")) : [];
const kind = { feat: 0, fix: 0, test: 0, docs: 0, other: 0 };
const perRow = {};
const ids = new Set(items.map(i => i.id));
const extra = cfg.rowId ? new RegExp(cfg.rowId, "g") : null;
for (const [, s] of subjects) {
  const k = (s.match(/^(\w+)/) || [])[1];
  kind[k in kind ? k : "other"]++;
  const found = new Set([...(extra ? s.match(extra) || [] : []), ...[...ids].filter(id => new RegExp(`(^|[^\\w.-])${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.-])`).test(s))]);
  for (const id of found) perRow[id] = (perRow[id] || 0) + 1;
}
for (const [id, n] of Object.entries(perRow))
  if (n > LIMITS.commitsPerRow) triggers.push(`ROW-CHURN ${id}: in ${n} commit subjects -> stop the row, root cause, notify user`);
if (kind.feat > 0 && kind.fix + kind.test > LIMITS.reworkRatio * kind.feat)
  triggers.push(`REWORK ${kind.fix + kind.test} fix+test vs ${kind.feat} feat -> build the next unbuilt plan before more rounds`);

// loosened tests: test files edited after base whose subject or diff loosens a check
const testGlobs = cfg.testPaths || ["test/**", "tests/**", "automated-tests/**", "**/__tests__/**", "spec/**", "**/*.test.*", "**/*.spec.*"];
const testFiles = changed.filter(f => matchAny(f, testGlobs));
if (testFiles.length) {
  const tl = sh(`git log --format=%h%x09%s ${base}..${headRef} -- ${testFiles.map(f => `"${f}"`).join(" ")}`) || "";
  for (const l of tl.split("\n").filter(Boolean)) {
    const [h, s] = l.split("\t");
    const diff = sh(`git show --format= -U0 ${h} -- ${testFiles.map(f => `"${f}"`).join(" ")}`) || "";
    const removedAsserts = (diff.match(/^-(?!--).*\b(assert|expect|toBe|toEqual|should)\b/gm) || []).length;
    const addedSkips = (diff.match(/^\+(?!\+\+).*\b(\.skip|xit\(|xdescribe|test\.todo|@skip|pytest\.mark\.skip)\b/gm) || []).length;
    if ((/\b(exempt|loosen|relax|allow|toleran|re-?record|skip|baseline)\w*/i.test(s) || removedAsserts > 0 || addedSkips > 0) && !(state.ackTests || []).includes(h))
      triggers.push(`TEST-LOOSENED ${h}: "${s.slice(0, 80)}" (-${removedAsserts} asserts, +${addedSkips} skips) -> human decides; add the sha to state.ackTests once approved`);
  }
}

// worker defaults in DECISIONS
let decisions = 0, defaults = 0;
const decisionsPath = arg("decisions");
if (decisionsPath && fs.existsSync(decisionsPath)) {
  const heads = fs.readFileSync(decisionsPath, "utf8").split(/\r?\n/).filter(l => /^#{2,3}\s*D-\d+/.test(l));
  decisions = heads.length;
  defaults = heads.filter(l => /default|may override/i.test(l)).length;
  if (defaults > LIMITS.defaults) triggers.push(`DEFAULTS ${defaults} worker defaults -> pause, batch them to the user`);
}

// user answers clicked on the progress board (progress-serve.js → .planning/prompts/USER-ANSWERS.md)
const answersPath = path.join(ROOT, ".planning", "prompts", "USER-ANSWERS.md");
if (fs.existsSync(answersPath)) {
  const open = fs.readFileSync(answersPath, "utf8").split(/\r?\n/).filter(l => /^- \d{4}-\d\d-\d\d \d\d:\d\d · [\w.-]+ · .*? · open\b/.test(l) && !/ · MSG · /.test(l)); // MSG = a message to the owner, not a decision
  if (open.length) triggers.push(`ANSWER ${open.length} user answer(s) open in .planning/prompts/USER-ANSWERS.md (${open.map(l => l.split(" · ")[1]).join(", ")}) -> act on each, mark it "done <sha|HH:MM>", update ## Needs the user`);
}

// --- usage vs progress ---
let d7 = null;
try { d7 = JSON.parse(shOut(`node "${path.join(os.homedir(), ".claude", "hooks", "usage-check.js")}" --fresh --json`)).d7.pct; } catch {}
const summaries = subjects.length ? (sh(`git diff --name-only --diff-filter=A ${base} ${headRef}`) || "").split("\n").filter(f => /-SUMMARY\.md$/.test(f)).length : 0;
const closed = counts.PASS + summaries;
if (d7 != null) {
  if (state.d7Start == null) state.d7Start = arg("d7-start") != null ? Number(arg("d7-start")) : d7;
  if (state.closedAt == null || closed > state.closedAt) { state.closedAt = closed; state.d7AtClose = d7; }
  const sinceClose = d7 - state.d7AtClose;
  if (sinceClose >= LIMITS.pointsWithoutClose) triggers.push(`NO-PROGRESS ${sinceClose} pts of 7d since the last new PASS or SUMMARY -> pause the worker, notify user`);
  if (d7 - state.d7Start >= budget) triggers.push(`PHASE-BUDGET ${d7 - state.d7Start} pts spent of ${budget} -> finish the step, final pass, hand off`);
}

const spent = d7 != null ? d7 - state.d7Start : "?";
const perPass = d7 != null && counts.PASS ? (spent / counts.PASS).toFixed(2) : "?";
console.log(
  `PROGRESS${lane ? " lane=" + lane : ""} head=${head} pass=${counts.PASS} fail=${counts.FAIL} untested=${counts.untested} of=${items.length}` +
  ` summaries=${summaries} commits feat=${kind.feat} fix=${kind.fix} test=${kind.test} docs=${kind.docs} other=${kind.other}` +
  ` decisions=${decisions} defaults=${defaults} d7=${d7 ?? "?"} spent=${spent} pts/pass=${perPass} handoff=${handoffAge}`
);
for (const g of guards) console.log("GUARD " + g);
for (const t of triggers) console.log("TRIGGER " + t);

state.lastHead = head;
fs.mkdirSync(path.dirname(statePath), { recursive: true });
fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
process.exit(guards.length ? 2 : triggers.length ? 3 : 0);
