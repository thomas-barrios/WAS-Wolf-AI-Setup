// Move older STATE.md rows to STATE-archive.md (appended). Keeps 5 Decisions / 5 Quick Tasks; whole-moves Deferred Items, Pending Todos (files in .planning/todos/), Roadmap Evolution, Performance by-phase rows. Target: STATE.md < 100 lines.
const fs=require('fs');const p='.planning/STATE.md',a='.planning/STATE-archive.md';const L=fs.readFileSync(p,'utf8').split('\n');
function sec(h){const s=L.indexOf(h);if(s<0)return null;let e=s+1;while(e<L.length&&!/^##+ /.test(L[e]))e++;return [s,e];}
const arch=[],cut=new Set(),day=new Date().toISOString().slice(0,10);
function trim(h,isRow,keep){const r=sec(h);if(!r)return;const rows=[];for(let i=r[0]+1;i<r[1];i++)if(isRow(L[i]))rows.push(i);
 const drop=rows.slice(0,Math.max(0,rows.length-keep));if(!drop.length)return;
 arch.push(`${h} (moved ${day})`,'',...drop.map(i=>L[i]),'');drop.forEach(i=>cut.add(i));}
trim('## Performance Metrics',l=>/^\| (Phase |[\d.]+ \|)/.test(l),0);
trim('### Decisions',l=>/^- /.test(l),5);
trim('### Quick Tasks Completed',l=>/^\| \d{6}/.test(l),5);
for(const h of ['## Deferred Items (v2.0 + v3.0 close)','## Deferred Items','### Pending Todos','### Roadmap Evolution'])
  trim(h,l=>l.trim()!==''&&!l.includes('STATE-archive.md'),0);
if(!cut.size){console.log('STATE.md: nothing to move');process.exit(0);}
const res=L.filter((_,i)=>!cut.has(i)).filter((l,i,a)=>!(l.trim()===""&&i>0&&a[i-1].trim()===""));
if(!res.some(l=>l.includes('STATE-archive.md'))){const r=res.indexOf('# Project State');res.splice(r+1,0,'','Older metrics, decisions and quick tasks: [STATE-archive.md](STATE-archive.md).');}
if(!fs.existsSync(a))fs.writeFileSync(a,'# STATE archive\n\nAppend-only history moved out of STATE.md.\n\n');
fs.appendFileSync(a,arch.join('\n')+'\n');fs.writeFileSync(p,res.join('\n'));console.log('STATE.md: moved',cut.size,'lines');
