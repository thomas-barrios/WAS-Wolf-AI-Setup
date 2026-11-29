// Size of files read every session or every GSD command. >limit = slim it. Run from the project root.
// Shared WAS copy (from SFL-Apex / GTM). Project extras: .claude/context-slim.json
//   { "files": [[".planning/DOMAIN-RULES.md", 4000], ["ARCHITECTURE.md", 20000]] }   (same path = override limit)
const fs = require('fs'), os = require('os'), path = require('path');
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const projects = path.join(os.homedir(), '.claude', 'projects');
const slugs = [root.replace(/[^a-zA-Z0-9]/g, '-'), root.replace(/[:\\/]/g, '-')].map(s => s.toLowerCase());
let slug; try { slug = fs.readdirSync(projects).find(d => slugs.includes(d.toLowerCase())); } catch {}
const F = new Map([
  ['CLAUDE.md', 10000], [path.join(os.homedir(), '.claude', 'CLAUDE.md'), 4000],
  ...(slug ? [[path.join(projects, slug, 'memory', 'MEMORY.md'), 4000]] : []),
  ['.planning/STATE.md', 12000], ['.planning/ROADMAP.md', 40000],
]);
try { for (const [f, lim] of JSON.parse(fs.readFileSync(path.join(root, '.claude', 'context-slim.json'), 'utf8')).files || []) F.set(f, lim); } catch {}
for (const [f, lim] of F) {
  let s = 0; try { s = fs.statSync(path.isAbsolute(f) ? f : path.join(root, f)).size; } catch { continue; }
  console.log(`${s > lim ? 'OVER' : 'ok  '} ${String(s).padStart(7)} B  ~${Math.round(s / 4)} tok  (limit ${lim})  ${f}`);
}
