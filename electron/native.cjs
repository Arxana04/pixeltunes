const fs = require('node:fs');
const path = require('node:path');
const { listen, atomic } = require('./widgetQueue.cjs');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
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
  const disallow = spotify ? s.disallows ?? {} : {};
  const deviceState = ['active','available','restricted','unknown'].includes(s.deviceState) ? s.deviceState : 'unknown';
  const canSkip = enabled && s.hasTrack;
  const canSetMode = enabled && (!spotify ? s.hasTrack : s.modesKnown !== false && (s.hasTrack || deviceState === 'active'));
  return {
    deviceState, original: s.original === true,
    trackId: typeof s.trackId === 'string' && /^[a-z0-9_-]{1,128}$/i.test(s.trackId) ? s.trackId : '',
    shuffle: s.shuffleState === true, repeatMode: ['track','context'].includes(s.repeatState) ? s.repeatState : 'off',
    connected: spotify, restricted: s.restricted,
    canPrevious: canSkip && !disallow.skipping_prev,
    canNext: canSkip && !disallow.skipping_next,
    canShuffle: canSetMode && !disallow.toggling_shuffle,
    canRepeat: canSetMode && !(s.repeatState === 'context' ? disallow.toggling_repeat_track : disallow.toggling_repeat_context),
    schemaVersion: 1, title: s.hasTrack ? s.title : '', artist: s.hasTrack ? s.artist : '',
    album: s.album, artwork: s.hasTrack ? s.artwork : '', themeId: s.themeId,
    source: spotify ? 'spotify' : s.hasTrack ? 'lofi' : 'none',
    status: offline ? 'offline' : !s.hasTrack ? spotify ? 'idle' : 'disconnected' : s.isPlaying ? 'playing' : 'paused',
    canToggle: enabled && !disallow[s.isPlaying ? "pausing" : "resuming"], canSkip,
    progressMs: Math.min(s.progressMs, s.durationMs), durationMs: s.durationMs,
    updatedAt: now, isPlaying: s.isPlaying };
}

function allowed(action, state) {
  if (!state) return false;
  if (action === 'connect') return state.status === 'disconnected';
  if (action === 'toggle') return state.canToggle;
  if (!['next','previous','repeat','shuffle'].includes(action)) return false;
  return state['can'+action[0].toUpperCase()+action.slice(1)] === true;
}

function start(app, dispatch) {
  const bridge = path.join(process.resourcesPath, '../MacOS/WidgetBridge');
  const session = randomUUID();
  let root, group, last, timer, watcher, stopQueue, reloadWidget;
  try {
    if (process.platform === 'darwin' && fs.existsSync(bridge)) {
      group = fs.readFileSync(path.join(process.resourcesPath, 'widget-group'), 'utf8').trim();
      reloadWidget = require(path.join(process.resourcesPath,'../Frameworks/WidgetReload.node'));
      root = group === 'development' ? path.join(app.getPath('home'),'Library/Application Support/io.github.mxhi04.pixeltunes.widget-dev') :
        execFileSync(bridge, [group], { encoding:'utf8', timeout:5000 }).trim();
    } else if (process.windowsStore) {
      const provider = path.join(path.dirname(process.execPath), 'Widgets', 'Provider.exe');
      root = execFileSync(provider, ['--folder'], {encoding:'utf8', windowsHide:true, timeout:10000}).trim();
    }
    if (!root || !path.isAbsolute(root)) return;
    fs.mkdirSync(root, {recursive:true, mode:0o700});
    if (group) {
      stopQueue = listen(root, (action,token) => token === session && allowed(action,last),dispatch,() => schedule(true));
    } else {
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
    }
    const dest = path.join(root, 'state.json');
    function write(state) {
      try {
        atomic(dest, {...state,session});
        last = state;
      } catch (error) { console.warn('[widget] write',error.code); }
    }
    function reload() {
      timer = undefined;
      if (reloadWidget) {
        console.info('[widget]', JSON.stringify({stage:'reload',source:last?.source,status:last?.status}));
        reloadWidget();
      }
    }
    function schedule(urgent = false) {
      if (!group) return;
      if (urgent) clearTimeout(timer);
      if (urgent || !timer) timer = setTimeout(reload, urgent ? 35 : 180);
    }
    // A paused renderer may emit no events. Keep liveness separate from playback time.
    const heartbeat = setInterval(() => {
      if (last) try { fs.utimesSync(dest, new Date(), new Date()); } catch {}
    }, 60000);
    app.once('before-quit', () => {
      clearInterval(heartbeat);
      watcher?.close();
      stopQueue?.();
      clearTimeout(timer);
      if (last) { write({...last,status:'closed',canToggle:false,canSkip:false}); reload(); }
    });
    return state => {
      const next = snapshot(state);
      if (!next) return;
      // Never flash the bundled fallback while refreshing the same album.
      if (next.original && next.trackId && last?.original && last.trackId === next.trackId && !next.artwork)
        next.artwork = last.artwork;
      const elapsed = last ? next.updatedAt-last.updatedAt : 0;
      const changed = !last || Object.keys(next).some(k =>
        !['progressMs','updatedAt'].includes(k) && next[k] !== last[k]) ||
        Math.abs(next.progressMs-last.progressMs-(last.isPlaying ? elapsed : 0)) > 4000;
      if (!changed && elapsed < 60000) return;
      write(next);
      if (changed) schedule();
    };
  } catch (error) { console.warn('[widget] startup',error.code); }
}
module.exports = { start, snapshot, allowed };
