// Collapse completed ([x]) phases in ROADMAP.md Phase Details; full text appended to ROADMAP-archive.md.
const fs=require('fs');const p='.planning/ROADMAP.md',a='.planning/ROADMAP-archive.md';const L=fs.readFileSync(p,'utf8').split('\n');
const done=new Set();L.forEach(l=>{const m=l.match(/^- \[x\] (?:~~)?\*\*Phase ([\d.]+):/);if(m)done.add(m[1]);});
const out=[],arch=[];const start=L.indexOf('## Phase Details');let n=0;
for(let i=0;i<L.length;){const m=i>start&&L[i].match(/^### Phase ([\d.]+):/);
 if(m&&done.has(m[1])){let e=i+1;while(e<L.length&&!/^##+ /.test(L[e]))e++;const body=L.slice(i,e);
  if(body.some(l=>l.startsWith('**Detail:**'))){out.push(...body);i=e;continue;}
  arch.push(...body);out.push(L[i],'',...body.filter(l=>/^\*\*(Goal|Depends on|Status|Plans):?\*\*/.test(l)),'**Detail:** [ROADMAP-archive.md](ROADMAP-archive.md)','');n++;i=e;}
 else out.push(L[i++]);}
if(!n){console.log('ROADMAP.md: nothing to collapse');process.exit(0);}
if(!fs.existsSync(a))fs.writeFileSync(a,'# ROADMAP archive\n\nFull detail of completed phases. Phase directories stay in `.planning/phases/`.\n\n');
fs.appendFileSync(a,arch.join('\n')+'\n');fs.writeFileSync(p,out.join('\n'));console.log('ROADMAP.md: collapsed',n,'phases');
