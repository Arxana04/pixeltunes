const { contextBridge, ipcRenderer } = require('electron');

try {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.classList.add('is-electron');
  }
} catch {
  // ignore
}

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  isWindows: process.platform === 'win32',
  nativePlatform: ipcRenderer.sendSync('native:platform'),
  isMenuBarApp: new URLSearchParams(location.search).get('view') === 'menubar',
  minimize: () => ipcRenderer.send('window:minimize'),
  close: () => ipcRenderer.send('window:close'),
  toggleAlwaysOnTop: () => ipcRenderer.invoke('window:toggle-always-on-top'),
  getAlwaysOnTop: () => ipcRenderer.invoke('window:get-always-on-top'),
  setScale: (scale) => ipcRenderer.send('window:set-scale', scale),
  onScaleChanged: (callback) => {
    const handler = (_event, scale) => callback(scale);
    ipcRenderer.on('window:scale-changed', handler);
    return () => ipcRenderer.removeListener('window:scale-changed', handler);
  },
  setSize: (width, height, options) => ipcRenderer.send('window:set-size', { width, height, ...options }),
  dockToMenuBar: () => ipcRenderer.invoke('window:dock-to-menubar'),
  setLayoutMode: (mode) => ipcRenderer.send('window:set-layout-mode', mode),
  onLayoutModeChanged: (callback) => {
    const handler = (_event, mode) => callback(mode);
    ipcRenderer.on('window:layout-changed', handler);
    return () => ipcRenderer.removeListener('window:layout-changed', handler);
  },
  widgetWait: (id,step) => ipcRenderer.invoke('native:wait',id,step),
  widgetResult: (id,ok) => ipcRenderer.send('native:result',id,ok),
  playbackReady: () => ipcRenderer.send('playback:ready'),
  broadcastPlaybackState: (state) => ipcRenderer.send('playback:broadcast-state', state),
  onPlaybackPoll: process.platform === 'darwin' ? callback => {
    const handler = () => callback();
    ipcRenderer.on('playback:poll', handler);
    return () => ipcRenderer.removeListener('playback:poll', handler);
  } : undefined,
  onPlaybackStateSync: (callback) => {
    let last = -1;
    const handler = (_event, state, revision) => {
      if (!Number.isSafeInteger(revision) || revision <= last) return;
      last = revision;
      callback(state);
    };
    ipcRenderer.on('playback:state-sync', handler);
    return () => ipcRenderer.removeListener('playback:state-sync', handler);
  },
  sendPlaybackAction: (action, payload) => ipcRenderer.send('playback:action-send', { action, payload }),
  onPlaybackAction: (callback) => {
    const handler = (_event, action, payload) => callback(action, payload);
    ipcRenderer.on('playback:action', handler);
    return () => ipcRenderer.removeListener('playback:action', handler);
  },
  showPlayer: () => ipcRenderer.send('window:show-player'),
  setPopoverHeight: (height) => ipcRenderer.send('popover:set-height', height),
  hidePopover: escape => ipcRenderer.send('popover:hide', escape),
  popupInteraction: (kind, active) => ipcRenderer.send('popover:interaction', kind, active),
  // Spotify PKCE Auth (Keychain Secured - No Client Secret)
  authLogin: (clientId, presentation) => ipcRenderer.invoke('auth:login', clientId, presentation),
  authRefresh: (rejectedToken) => ipcRenderer.invoke('auth:refresh', rejectedToken),
  authLogout: () => ipcRenderer.invoke('auth:logout'),
  authHasSession: () => ipcRenderer.invoke('auth:has-session'),
  onAuthTokenUpdated: (callback) => {
    const handler = (event, data) => callback(data);
    ipcRenderer.on('auth:token-updated', handler);
    return () => ipcRenderer.removeListener('auth:token-updated', handler);
  },
  openSpotify: () => ipcRenderer.invoke('spotify:open'),
  launchSpotifyInBackground: () => ipcRenderer.invoke('spotify:launch-background'),
});
