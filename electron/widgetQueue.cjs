const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function atomic(file, value) {
  const tmp = file + '.' + randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), {mode:0o600, flag:'wx'});
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, {force:true}); }
}

const filename = /^(\d{16})-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.json$/i;
function listen(root, permitted, dispatch, refresh) {
  const dir = path.join(root, 'commands');
  fs.mkdirSync(dir, {recursive:true, mode:0o700});
  let running = false, stopped = false, pending = false;
  const seen = new Set();
  async function drain() {
    if (running) { pending = true; return; }
    running = true;
    try {
      do {
        pending = false;
        const files = fs.readdirSync(dir).filter(f => filename.test(f)).sort();
        for (const file of files) {
          if (stopped) return;
          const [,stamp,id] = filename.exec(file);
          const target = path.join(dir,file);
          const ack = path.join(dir,id+'.ack');
          let cmd;
          try {
            const info = fs.lstatSync(target);
            if (info.isFile() && info.size < 1024) cmd = JSON.parse(fs.readFileSync(target,'utf8'));
          } catch { /* Reject malformed input below. */ }
          // Claim once before sending an action that cannot be replayed safely.
          fs.rmSync(target,{force:true});
          if (seen.has(id) || fs.existsSync(ack)) continue;
          seen.add(id);
          if (seen.size > 256) seen.delete(seen.values().next().value);
          let result = 'invalid';
          const now = Date.now();
          if (cmd?.id === id && Number.isSafeInteger(cmd.created) &&
              Math.floor(Number(stamp)/1000) === cmd.created && cmd.expires === cmd.created + 15000 &&
              cmd.created <= now + 1000 && typeof cmd.action === 'string') {
            if (cmd.expires <= now) result = 'expired';
            else if (!permitted(cmd.action,cmd.session)) result = 'unavailable';
            else {
              console.info('[widget]', JSON.stringify({stage:'dispatch',id,action:cmd.action}));
              try { result = await dispatch(cmd.action,id) === true ? 'ok' : 'rejected'; }
              catch { result = 'failed'; }
              refresh();
            }
          }
          atomic(ack,{id,result});
          console.info('[widget]',JSON.stringify({stage:'ack',id,result}));
        }
        for (const f of fs.readdirSync(dir).filter(f => /^[a-f0-9-]{36}\.ack$/i.test(f))) {
          const p = path.join(dir,f);
          if (Date.now()-fs.lstatSync(p).mtimeMs > 30000) fs.rmSync(p,{force:true});
        }
      } while (pending && !stopped);
    } catch (error) { console.warn('[widget] queue',error.code); }
    finally { running = false; }
  }
  const watcher = fs.watch(dir, (_,file) => { if (!file || filename.test(file)) void drain(); });
  watcher.on('error', () => console.warn('[widget] watch failed'));
  const sweep = setInterval(drain, 5000);
  void drain();
  return () => { stopped = true; watcher.close(); clearInterval(sweep); };
}
module.exports = { atomic, listen };
