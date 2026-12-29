const fs = require('node:fs');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const themes = require('../src/types/themes.json');

function snapshot(s, now = Date.now()) {
  if (!Object.hasOwn(themes, s.themeId) || typeof s.themeId !== 'string' ||
      !['offline','restricted','hasTrack'].every(k => typeof s[k] === 'boolean') ||
      typeof s.artwork !== 'string' || s.artwork.length > 200000 ||
      (s.artwork && !/^iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(s.artwork)) ||
      s.durationMs >= 1e10) return;
  const spotify = s.isSpotifyConnected;
  const offline = spotify && s.offline;
  const enabled = !offline && !(spotify && s.restricted);
  return { schemaVersion: 1, title: s.hasTrack ? s.title : '', artist: s.hasTrack ? s.artist : '',
    album: s.album, artwork: s.hasTrack ? s.artwork : '', themeId: s.themeId,
    source: spotify ? 'spotify' : s.hasTrack ? 'lofi' : 'none',
    status: offline ? 'offline' : !s.hasTrack ? spotify ? 'idle' : 'disconnected' : s.isPlaying ? 'playing' : 'paused',
    canToggle: enabled && (spotify || s.hasTrack), canSkip: enabled && s.hasTrack,
    progressMs: Math.min(s.progressMs, s.durationMs), durationMs: s.durationMs,
    updatedAt: now, isPlaying: s.isPlaying };
}

function allowed(action, state) {
  if (!state) return false;
  if (action === 'connect') return state.status === 'disconnected';
  if (action === 'toggle') return state.canToggle;
  return (action === 'next' || action === 'previous') && state.canSkip;
}

function start(app, dispatch) {
  const bridge = path.join(process.resourcesPath, '../MacOS/WidgetBridge');
  let root, group, last, timer, watcher;
  try {
    if (process.platform === 'darwin' && fs.existsSync(bridge)) {
      group = fs.readFileSync(path.join(process.resourcesPath, 'widget-group'), 'utf8').trim();
      root = execFileSync(bridge, [group], { encoding:'utf8', timeout:5000 }).trim();
    } else if (process.windowsStore) {
      const provider = path.join(path.dirname(process.execPath), 'Widgets', 'Provider.exe');
      root = execFileSync(provider, ['--folder'], {encoding:'utf8', windowsHide:true, timeout:10000}).trim();
    }
    if (!root || !path.isAbsolute(root)) return;
    fs.mkdirSync(root, {recursive:true, mode:0o700});
    const command = path.join(root, 'command');
    fs.rmSync(command, {force:true});
    watcher = fs.watch(root, (_, file) => {
      if (file && file !== 'command') return;
      try {
        const info = fs.lstatSync(command);
        if (!info.isFile() || info.size > 12 || Math.abs(Date.now()-info.mtimeMs)>15000) return;
        const action = fs.readFileSync(command, 'utf8');
        fs.unlinkSync(command);
        if (allowed(action, last)) dispatch(action);
      } catch (e) { if (e.code !== 'ENOENT') console.warn('Widget command unavailable'); }
    });
    watcher.on('error', () => console.warn('Widget command watcher stopped'));
    const dest = path.join(root, 'state.json');
    function write(state) {
      try {
        const tmp = dest + '.' + require('node:crypto').randomUUID();
        fs.writeFileSync(tmp, JSON.stringify(state), {mode:0o600, flag:'wx'});
        fs.renameSync(tmp, dest);
        last = state;
      } catch { console.warn('Native widget state unavailable'); }
    }
    function reload() {
      timer = undefined;
      if (group) execFile(bridge, [group,'--reload'], error => {
        if (error) console.warn('Widget reload unavailable');
      });
    }
    // A paused renderer may emit no events. Keep liveness separate from playback time.
    const heartbeat = setInterval(() => {
      if (last) try { fs.utimesSync(dest, new Date(), new Date()); } catch {}
    }, 60000);
    app.once('before-quit', () => {
      clearInterval(heartbeat);
      watcher.close();
      clearTimeout(timer);
      if (last) { write({...last,status:'closed',canToggle:false,canSkip:false}); reload(); }
    });
    return state => {
      const next = snapshot(state);
      if (!next) return;
      const elapsed = last ? next.updatedAt-last.updatedAt : 0;
      const changed = !last || Object.keys(next).some(k =>
        !['progressMs','updatedAt'].includes(k) && next[k] !== last[k]) ||
        Math.abs(next.progressMs-last.progressMs-(last.isPlaying ? elapsed : 0)) > 4000;
      if (!changed && elapsed < 60000) return;
      write(next);
      if (changed && !timer) timer = setTimeout(reload, 850);
    };
  } catch { console.warn('Native widget container unavailable'); }
}
module.exports = { start, snapshot, allowed };
