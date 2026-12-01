// Usage-limit poll for the monitor agent (~/.claude/agents/monitor.md). Shared by all projects.
// Reads the account usage every 15 minutes and exits as soon as the level changes, printing
// one JSON line. Run as a background command: the quiet ticks cost no model usage and the
// exit is what wakes the hosting session.
//
//   node ~/.claude/hooks/usage-watch.js --last warn --pace ok --big NameA,NameB
//     --last: usage level (ok, warn, stop, unknown); --pace: pace status (ok, over, warn, unknown);
//     --big: sessions already nudged for context over 150k. It also exits when the pace status changes
//     or a session not in --big goes over 150k (pace-check.js; WAS-Decision11 and WAS-Decision13).
"use strict";

const { spawnSync } = require("child_process");
const os = require("os");
const path = require("path");

const CHECK = path.join(os.homedir(), ".claude", "hooks", "usage-check.js");
const TICK_MS = 15 * 60 * 1000;
const i = process.argv.indexOf("--last");
const last = i > 0 ? process.argv[i + 1] : "ok";
const arg = (k, d) => { const j = process.argv.indexOf(k); return j > 0 ? process.argv[j + 1] || "" : d; };
const lastPace = arg("--pace", "ok");
const nudged = new Set(arg("--big", "").split(",").filter(Boolean));
let pace; try { pace = require("./pace-check.js"); } catch (_) { pace = null; }

function read() {
  const out = spawnSync(process.execPath, [CHECK, "--fresh", "--json"], { encoding: "utf8" });
  try { return JSON.parse(out.stdout); } catch (_) { return { level: "unknown" }; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let unknown = 0;
  for (;;) {
    const now = read();
    unknown = now.level === "unknown" ? unknown + 1 : 0;
    if ((now.level !== "unknown" && now.level !== last) || unknown === 3) {
      console.log(JSON.stringify({ was: last, ...now }));
      return;
    }
    if (pace) {
      let p = null; try { p = await pace.check(); } catch (_) { p = null; }
      const fresh = p ? p.big.filter((b) => !nudged.has(b.name)) : [];
      if (p && ((p.pace.status !== "unknown" && p.pace.status !== lastPace) || fresh.length)) {
        console.log(JSON.stringify({ was: last, ...now, pace: p.pace, big: p.big, newBig: fresh }));
        return;
      }
    }
    let wait = TICK_MS;
    const until = now.level === "stop" && now.resumeAt ? Date.parse(now.resumeAt) - Date.now() : NaN;
    if (until < TICK_MS) wait = Math.max(60 * 1000, until);
    await sleep(wait);
  }
})();
