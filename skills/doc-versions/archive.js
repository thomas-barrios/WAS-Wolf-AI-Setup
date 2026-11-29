#!/usr/bin/env node
// Archive a project doc before editing it (Document versions convention, from GTM / SFL-Apex).
//   node ~/.claude/skills/doc-versions/archive.js <file.md> [<file.md> ...]
// Copies each file unchanged to <its folder>/revised/<name>-vNN.md, NN = the version being archived:
// the top row of its "## Document versions" table, or v01 if it has none. Never overwrites an archive.
// Prints, per file: the archive path and the row to add on top of the table (next version, local time).
"use strict";
const fs = require("fs");
const path = require("path");

const files = process.argv.slice(2);
if (!files.length) { console.error("usage: archive.js <file.md> [...]"); process.exit(64); }
const pad = n => String(n).padStart(2, "0");
const d = new Date();
const now = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
let bad = 0;

for (const f of files) {
  if (!fs.existsSync(f)) { console.log(`MISSING ${f}`); bad++; continue; }
  const text = fs.readFileSync(f, "utf8");
  if (/[\\/]revised[\\/]/.test(path.resolve(f))) { console.log(`REFUSED ${f}: files in revised/ are never edited`); bad++; continue; }
  const sec = text.split(/^## Document versions\s*$/m)[1];
  const top = sec && sec.match(/^\|\s*v(\d+)\s*\|/m);
  const cur = top ? Number(top[1]) : 1;
  const ext = path.extname(f), base = path.basename(f, ext);
  const dir = path.join(path.dirname(f), "revised");
  const out = path.join(dir, `${base}-v${pad(cur)}${ext}`);
  if (fs.existsSync(out)) {
    if (fs.readFileSync(out, "utf8") === text) { console.log(`ALREADY ${out} (unchanged since archive; edit the live file)`); }
    else { console.log(`CONFLICT ${out} exists and differs: add the v${pad(cur)} row for the last edit first, then rerun`); bad++; continue; }
  } else {
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(f, out);
    console.log(`ARCHIVED ${out}`);
  }
  const row = `| v${pad(cur + 1)} | ${now} | Claude | <what changed> |`;
  console.log(top ? `ROW (on top of the table): ${row}`
    : `NO TABLE: append\n\n## Document versions\n\n| Version | Date (local) | By | What changed |\n| --- | --- | --- | --- |\n${row}\n| v01 | <first date> | <by> | Earlier history |`);
}
process.exit(bad ? 1 : 0);
