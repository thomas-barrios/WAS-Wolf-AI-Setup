// Statusline wrapper: snapshots rate_limits from statusline stdin, then delegates to gsd-statusline.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

let input = '';
const t = setTimeout(() => process.exit(0), 3000);
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => input += c);
process.stdin.on('end', () => {
  clearTimeout(t);
  try {
    const d = JSON.parse(input);
    fs.writeFileSync(path.join(os.homedir(), '.claude', 'statusline-heartbeat.json'),
      JSON.stringify({ at: Date.now(), session: d.session_id, keys: Object.keys(d) }));
    if (d.rate_limits) {
      fs.writeFileSync(path.join(os.homedir(), '.claude', 'rate-limits.json'),
        JSON.stringify({ at: Date.now(), session: d.session_id, rate_limits: d.rate_limits }));
    }
  } catch {}
  const r = spawnSync(process.execPath, [path.join(__dirname, 'gsd-statusline.js')], { input, encoding: 'utf8', timeout: 2800 });
  process.stdout.write(r.stdout || '');
});
