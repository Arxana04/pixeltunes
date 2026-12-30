const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, shell, screen, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const playerSizes = require('../src/types/playerSizes.json');
const { results: authResults, sendSpotifyResult } = require('./spotify-result.cjs');

const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';
const appIconPath = fs.existsSync(path.join(__dirname, 'assets', 'icon.png'))
  ? path.join(__dirname, 'assets', 'icon.png')
  : path.join(__dirname, '../assets/pixeltunes-icon.png');
const appIconIcnsPath = path.join(__dirname, 'assets', 'icon.icns');

function applyDockIcon() {
  if (!isMac || !app.dock) return;
  try {
    const iconSource = fs.existsSync(appIconIcnsPath) ? appIconIcnsPath : appIconPath;
    if (fs.existsSync(iconSource)) {
      const img = nativeImage.createFromPath(iconSource);
      if (!img.isEmpty()) {
        app.dock.setIcon(img);
      } else if (fs.existsSync(appIconPath)) {
        app.dock.setIcon(appIconPath);
      }
    }
  } catch (e) {
    console.warn('[PixelTunes] Could not set dock icon:', e.message);
  }
}
let mainWindow = null;
let popoverWindow = null;
let tray = null;
let isQuitting = false;
let isAlwaysOnTop = !isMac;
let playerScale = 'standard';
let playerLayoutMode = 'classic';

let persistentAuthServer = null;

let showInDock = false;
let currentPlaybackState = null;

// Spotify PKCE Public Client (No Client Secret Required Anywhere!)
const SPOTIFY_CLIENT_ID = process.env.VITE_SPOTIFY_CLIENT_ID ||
  require('../package.json').config?.spotifyClientId || '0e51fa9c7bfb4df7b72cfa5d72d87df0';
const SPOTIFY_CALLBACK_ORIGIN = 'http://127.0.0.1:8888';
const SPOTIFY_REDIRECT_URI = 'http://127.0.0.1:8888/callback';
const SPOTIFY_SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-library-read',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-read-recently-played',
];

const tokenEndpoint = 'https://accounts.spotify.com/api/token';
let pendingLogin = null;
let sessionVersion = 0;
let activeRefresh = null;
let savedSession = null;
let currentAccess = null;
let retryAfter = 0;
let storageBlocked = false;

function cacheAccess(data) {
  const lifetime = data.expires_in || 3600;
  currentAccess = { token: data.access_token, scope: data.scope, expires: Date.now() + lifetime * 1000 };
  retryAfter = 0;
}
let lastClientId = SPOTIFY_CLIENT_ID;

function getSpotifyClientIdPath() {
  return path.join(app.getPath('userData'), 'spotify_client_id');
}

function rememberSpotifyClientId(clientId) {
  lastClientId = clientId;
  try {
    // Write unconditionally: a check-then-write sequence is a TOCTOU race.
    fs.writeFileSync(getSpotifyClientIdPath(), clientId, { mode: 0o600 });
  } catch {
    console.warn('[Spotify] Could not save the Spotify Client ID preference.');
  }
}

function getSecureTokenPath() {
  return path.join(app.getPath('userData'), 'spotify_refresh.token');
}

const macStore = isMac && app.isPackaged &&
  fs.existsSync(path.join(process.resourcesPath, '../Frameworks/Session.node'))
  ? require('./mac-session.cjs')(getSecureTokenPath(), loadRefreshToken) : null;

async function saveRefreshToken(session, version) {
  if (version !== sessionVersion) return;
  if (macStore) {
    const result = await macStore('save', session);
    if (!result.ok || version !== sessionVersion) return false;
    rememberSpotifyClientId(session.clientId);
    return true;
  }
  savedSession = session;
  rememberSpotifyClientId(session.clientId);
  if (storageBlocked) return;
  try {
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Storage unavailable');
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return;
    const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(session));
    if (version === sessionVersion && savedSession === session) {
      const tokenPath = getSecureTokenPath();
      fs.writeFileSync(`${tokenPath}.tmp`, encrypted, { mode: 0o600 });
      fs.renameSync(`${tokenPath}.tmp`, tokenPath);
    }
  } catch {
    if (version !== sessionVersion || savedSession !== session) return;
    // Retrying secure storage can raise another OS password dialog.
    storageBlocked = true;
    console.warn('[Spotify] Secure token storage is unavailable. This session is in memory.');
  }
}

async function loadRefreshToken() {
  const version = sessionVersion;
  if (savedSession) return savedSession;
  try {
    const buffer = fs.readFileSync(getSecureTokenPath());
    if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Storage unavailable');
    if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return null;
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(buffer);
    if (!result || version !== sessionVersion) return null;
    // Older releases encrypted the token by itself.
    const session = result.startsWith('{') ? JSON.parse(result) : { refreshToken: result, clientId: lastClientId };
    if (typeof session.refreshToken !== 'string' || !/^[a-f0-9]{32}$/i.test(session.clientId)) return null;
    if (macStore) return session;
    savedSession = session;
    rememberSpotifyClientId(session.clientId);
    if (shouldReEncrypt) await saveRefreshToken(session, version);
    return session;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function clearSession() {
  sessionVersion++;
  currentAccess = null;
  retryAfter = 0;
  storageBlocked = false;
  pendingLogin = null;
  savedSession = null;
  const tokenPath = getSecureTokenPath();
  if (!macStore) fs.rmSync(tokenPath, { force: true });
  fs.rmSync(`${tokenPath}.tmp`, { force: true });
  return macStore ? macStore('logout').then(result => Boolean(result.ok)) : true;
}

async function requestToken(params, clientId) {
  const response = await fetch(tokenEndpoint, {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, ...params }),
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 429) {
    return { error: 'rate_limited', delay: Math.max(1, Number(response.headers.get('Retry-After')) || 5) * 1000 };
  }
  if (response.status >= 500) return { error: 'temporarily_unavailable' };
  const data = await response.json();
  return response.ok ? data : { error: data.error || 'token_request_failed' };
}

function performPkceTokenRefresh(rejectedToken) {
  if (pendingLogin?.exchanging) return { error: 'session_changed' };
  if (currentAccess && currentAccess.token === rejectedToken) currentAccess = null;
  if (currentAccess && currentAccess.expires > Date.now() + 60000) {
    return { access_token: currentAccess.token, scope: currentAccess.scope, expires_in: Math.floor((currentAccess.expires - Date.now()) / 1000) };
  }
  if (Date.now() < retryAfter) return { error: 'temporarily_unavailable' };
  const version = sessionVersion;
  if (activeRefresh?.version === version) return activeRefresh.promise;
  if (!savedSession && storageBlocked) return { error: 'secure_storage_locked' };
  const promise = (async () => {
    try {
      let session, data;
      if (macStore) {
        data = await macStore('refresh');
        if (version !== sessionVersion) return { error: 'session_changed' };
        if (data.error === 'secure_storage_locked' || data.error === 'no_refresh_token') {
          storageBlocked = data.error === 'secure_storage_locked';
          return data;
        }
        if (data.clientId) rememberSpotifyClientId(data.clientId);
      } else {
        try {
          session = await loadRefreshToken();
        } catch {
          if (version !== sessionVersion) return { error: 'session_changed' };
          storageBlocked = true;
          return { error: 'secure_storage_locked' };
        }
        if (!session || version !== sessionVersion) return { error: 'no_refresh_token' };
        data = await requestToken({
          grant_type: 'refresh_token', refresh_token: session.refreshToken,
        }, session.clientId);
      }
      if (version !== sessionVersion) return { error: 'session_changed' };
      if (data.error === 'invalid_grant') {
        await clearSession();
        return data;
      }
      if (!data.access_token) {
        retryAfter = Date.now() + (data.delay || 5000);
        return { error: data.error || 'token_request_failed' };
      }
      if (session && data.refresh_token && data.refresh_token !== session.refreshToken) await saveRefreshToken({ ...session, refreshToken: data.refresh_token }, version);
      if (version !== sessionVersion) return { error: 'session_changed' };
      cacheAccess(data);
      return { access_token: data.access_token, scope: data.scope, expires_in: data.expires_in, error: data.error };
    } catch {
      if (version === sessionVersion) retryAfter = Date.now() + 5000;
      return { error: 'network_error' };
    } finally {
      if (activeRefresh?.version === version) activeRefresh = null;
    }
  })();
  activeRefresh = { version, promise };
  return promise;
}

let spotifyLaunch;
function launchSpotifyInBackground(callback) {
  if (!spotifyLaunch) {
    spotifyLaunch = new Promise(startSpotifyHidden);
    spotifyLaunch.finally(() => {
      setTimeout(() => { spotifyLaunch = undefined; }, 5000).unref();
    });
  }
  spotifyLaunch.then(callback, () => callback(false));
}
function startSpotifyHidden(callback) {
  const cb = typeof callback === 'function' ? callback : () => { };
  if (process.env.PIXELTUNES_SKIP_SPOTIFY_LAUNCH === '1') return cb(false);
  const { exec, execFile, spawn } = require('child_process');
  if (process.platform === 'darwin') {
    // Leave an existing Spotify window alone. Only request a hidden launch once.
    execFile('/usr/bin/pgrep', ['-x', 'Spotify'], (error) => {
      if (!error) return cb(true);
      if (error.code !== 1 || isQuitting) return cb(false);
      execFile('/usr/bin/open', ['-j', '-g', '-b', 'com.spotify.client'], (launchError) => cb(!launchError));
    });
  } else if (process.platform === 'win32') {
    execFile('tasklist.exe', ['/FI', 'IMAGENAME eq Spotify.exe', '/NH'], { windowsHide:true }, (err, output) => {
      if (err || isQuitting) return cb(false);
      if (/spotify[.]exe/i.test(output)) return cb(true);
      exec('start "" /min "spotify:"', { windowsHide:true }, error => cb(!error));
    });
  } else if (process.platform === 'linux') {
    const child = spawn('spotify', ['--minimized'], { detached: true, stdio: 'ignore' });
    child.once('error', () => cb(false));
    child.once('spawn', () => {
      child.unref();
      cb(true);
    });
  } else {
    cb(false);
  }
}

async function openSpotify() {
  try {
    if (isMac) {
      const { execFile } = require('child_process');
      await new Promise((resolve, reject) => {
        execFile('/usr/bin/open', ['-b', 'com.spotify.client'], (error) => error ? reject(error) : resolve());
      });
    } else {
      await shell.openExternal('spotify:');
    }
    return 'desktop';
  } catch {
    try {
      await shell.openExternal('https://open.spotify.com/');
      return 'web';
    } catch {
      return 'unavailable';
    }
  }
}

function redirectSpotifyResult(res, outcome, login) {
  const params = new URLSearchParams({ status: outcome });
  if (login?.theme) params.set('theme', login.theme);
  if (login?.motion === 'off') params.set('motion', 'off');
  res.writeHead(303, { Location: `/callback/result?${params}` }).end();
}

function finishSpotifyAuth(res, outcome, login, payload = {}) {
  if (pendingLogin === login) pendingLogin = null;
  mainWindow?.webContents.send('auth:token-updated', {
    ...payload,
    error: outcome === 'connected' ? undefined : authResults[outcome].detail,
    forbidden: outcome === 'forbidden',
  });
  showPlayer();
  redirectSpotifyResult(res, outcome, login);
}

function startPersistentAuthServer() {
  if (persistentAuthServer && persistentAuthServer.listening) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    if (persistentAuthServer) {
      try { persistentAuthServer.close(); } catch {}
      persistentAuthServer = null;
    }
    const server = http.createServer(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:8888' || !req.url) {
        res.writeHead(404).end('Not found');
        return;
      }

      const url = new URL(req.url, SPOTIFY_CALLBACK_ORIGIN);
      const params = url.searchParams;
      if (url.pathname === '/callback/result') {
        const outcome = params.get('status');
        if (Object.hasOwn(authResults, outcome)) {
          sendSpotifyResult(res, outcome, params.get('theme'), params.get('motion'));
        } else {
          res.writeHead(404).end('Not found');
        }
        return;
      }
      if (url.pathname === '/callback/logo.png') {
        try {
          const logo = await fs.promises.readFile(appIconPath);
          res.writeHead(200, { 'Content-Type': 'image/png', 'X-Content-Type-Options': 'nosniff' }).end(logo);
        } catch {
          res.writeHead(404).end('Not found');
        }
        return;
      }
      if (url.pathname !== '/callback' || !url.search) {
        res.writeHead(404).end('Not found');
        return;
      }
      const login = pendingLogin;
      if (!login || login.expiresAt <= Date.now() || params.get('state') !== login.state) {
        redirectSpotifyResult(res, 'expired', login);
        return;
      }

      if (login.exchanging) return redirectSpotifyResult(res, 'expired', login);
      login.exchanging = true;
      const code = params.get('code');
      if (!code || params.has('error')) {
        finishSpotifyAuth(res, 'cancelled', login);
        return;
      }

      try {
        const data = await requestToken({
          grant_type: 'authorization_code',
          code,
          redirect_uri: SPOTIFY_REDIRECT_URI,
          code_verifier: login.verifier,
        }, login.clientId);
        if (login.version !== sessionVersion) {
          redirectSpotifyResult(res, 'expired', login);
          return;
        }
        if (!data.access_token || !data.refresh_token) {
          finishSpotifyAuth(res, 'unavailable', login);
          return;
        }

        const access = await fetch('https://api.spotify.com/v1/me/player/devices', {
          headers: { Authorization: `Bearer ${data.access_token}` },
          signal: AbortSignal.timeout(8000),
        });
        if (login.version !== sessionVersion) {
          redirectSpotifyResult(res, 'expired', login);
          return;
        }
        if (!access.ok) {
          finishSpotifyAuth(res, access.status === 403 ? 'forbidden' : 'unavailable', login);
          return;
        }

        const version = ++sessionVersion;
        storageBlocked = false;
        const saved = await saveRefreshToken({ clientId: login.clientId, refreshToken: data.refresh_token }, version);
        if (saved === false && version === sessionVersion) {
          storageBlocked = true;
          return finishSpotifyAuth(res, 'unavailable', login);
        }
        if (version !== sessionVersion) return redirectSpotifyResult(res, 'expired', login);
        cacheAccess(data);
        finishSpotifyAuth(res, 'connected', login, { access_token: data.access_token, scope: data.scope, expires_in: data.expires_in || 3600 });
      } catch {
        if (login.version === sessionVersion) finishSpotifyAuth(res, 'unavailable', login);
        else redirectSpotifyResult(res, 'expired', login);
      }
    });

    server.once('error', (err) => {
      console.warn('[Spotify] Could not start the loopback callback:', err.code);
      try { server.close(); } catch {}
      if (persistentAuthServer === server) persistentAuthServer = null;
      resolve(false);
    });
    server.listen(8888, '127.0.0.1', () => {
      persistentAuthServer = server;
      resolve(true);
    });
  });
}

function ensureAuthServerReady() {
  if (persistentAuthServer && persistentAuthServer.listening) {
    return Promise.resolve(true);
  }
  return startPersistentAuthServer();
}

let authServerReady;

const widget = require('./widget.cjs');
const { powerMonitor, systemPreferences } = require('electron');
const layouts = { classic: [480, 273], card: [256, 368], ipod: [230, 405], capsule: [400, 106] };
const preferences = { visible: !isMac, pinned: false, showTitle: false, bounds: {} };
let saveTimer, displayTimer, moveTimer, popupRecovery, playerRecovery;
let suspended = false;
function suspendWindows() { suspended = true; vinyl?.stop(); }
function resumeWindows() { suspended = false; scheduleRecovery(); refreshMenuBar(); }
function canRestore() {
  return !isQuitting && !suspended && !(isMac && app.isHidden());
}
let geometryKey;
let controllerReady = false;
const queuedActions = [];
let revision = 0;
let popupReady = false;
let popupHeight = 106;
let popupWidth = 400;

function preferencePath() { return path.join(app.getPath('userData'), 'widget.json'); }
function restorePreferences() {
  try {
    const data = JSON.parse(fs.readFileSync(preferencePath(), 'utf8'));
    for (const key of isMac ? ['visible', 'showTitle'] : ['visible', 'pinned']) {
      if (typeof data[key] === 'boolean') preferences[key] = data[key];
    }
    if (typeof data.top === 'boolean') isAlwaysOnTop = data.top;
    for (const [key, r] of Object.entries(data.bounds || {})) {
      if (widget.rect(r) && r.width <= 8192 && r.height <= 8192 && /^[a-z]+-[a-z]+$/.test(key)) preferences.bounds[key] = r;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Could not read widget preferences');
  }
}
function savePreferences() {
  clearTimeout(saveTimer);
  const file = preferencePath();
  try {
    fs.writeFileSync(file + '.tmp', JSON.stringify({ ...preferences, top: isAlwaysOnTop }), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  } catch { console.warn('Could not save widget preferences'); }
}
function rememberWindow() {
  if (isQuitting) return;
  if (geometryKey && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
    preferences.bounds[geometryKey] = mainWindow.getBounds();
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(savePreferences, 250);
}
function applyLevel() {
  if (!mainWindow) return;
  mainWindow.setAlwaysOnTop(isAlwaysOnTop, isAlwaysOnTop ? 'floating' : 'normal');
  if (isMac) mainWindow.setVisibleOnAllWorkspaces(isAlwaysOnTop, {
    visibleOnFullScreen: isAlwaysOnTop, skipTransformProcessType: true,
  });
}
function resizePlayer(width, height, dock = false) {
  if (!mainWindow) return;
  const current = mainWindow.getBounds();
  const anchor = dock && trayAnchor();
  const area = screen.getDisplayMatching(anchor || current).workArea;
  const [minW, minH] = layouts[playerLayoutMode];
  mainWindow.setMinimumSize(Math.min(minW, area.width), Math.min(minH, area.height));
  const size = { width: Math.max(minW, width), height: Math.max(minH, height) };
  const target = anchor ? widget.place(anchor, size, area) : widget.fit({ ...current, ...size }, area);
  if (Object.keys(target).some(k => current[k] !== target[k])) mainWindow.setBounds(target);
  rememberWindow();
}
// A temporary popup masks the player without changing its saved visibility.
function popupActive() {
  return !['HIDDEN', 'OPENING'].includes(popup.state());
}
function restorePlayerIfNeeded() {
  if (preferences.visible && !popupActive() && canRestore() && mainWindow &&
      !mainWindow.isDestroyed() && !mainWindow.isMinimized() && !mainWindow.isVisible()) {
    mainWindow.showInactive();
  }
}
function recoverWindows() {
  if (isQuitting || suspended) return;
  if (!tray || tray.isDestroyed()) createMenuBar();
  updateTrayDisplay();
  if (mainWindow && !mainWindow.isMinimized()) {
    const b = mainWindow.getBounds();
    resizePlayer(b.width, b.height);
    applyLevel();
    restorePlayerIfNeeded();
  }
  if (popoverWindow?.isVisible()) positionPopover();
  if (popup.pinned() && !popoverWindow?.isVisible()) showPopover();
  else popup.check();
}
function scheduleRecovery() {
  clearTimeout(displayTimer);
  displayTimer = setTimeout(recoverWindows, 300);
}

function createWindow() {
  geometryKey = undefined;
  const { workArea } = screen.getPrimaryDisplay();
  mainWindow = new BrowserWindow({
    width: 480,
    height: 273,
    minWidth: 480,
    minHeight: 273,
    x: workArea.x + Math.max(0, workArea.width - 500),
    y: workArea.y + 40,
    show: false,
    frame: false,
    acceptFirstMouse: true,
    transparent: true,
    hasShadow: false,
    // The renderer draws its own rounded frame; OS corner masking would
    // clip through the 4px pixel border and leave uneven corners.
    roundedCorners: false,
    resizable: true,
    minimizable: true,
    fullscreenable: false,
    alwaysOnTop: isAlwaysOnTop,
    backgroundColor: '#00000000',
    title: 'Pixeltunes v1.2.2 - Pixel Music Player',
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  applyLevel();
  mainWindow.webContents.on('did-start-loading', () => {
    controllerReady = false;
    currentPlaybackState = null;
    syncPlaybackPoll(false);
    currentPlaybackInfo.isPlaying = false;
    vinyl?.stop();
    revision++;
    sendSnapshot();
  });
  mainWindow.webContents.on('render-process-gone', () => {
    controllerReady = false;
    currentPlaybackState = null;
    syncPlaybackPoll(false);
    currentPlaybackInfo.isPlaying = false;
    vinyl?.stop();
    revision++;
    sendSnapshot();
    if (!isQuitting) mainWindow.reload();
  });
  mainWindow.on('resize', rememberWindow);
  mainWindow.on('hide', () => {
    if (isQuitting || !preferences.visible || popupActive()) return;
    clearTimeout(playerRecovery);
    playerRecovery = setTimeout(restorePlayerIfNeeded, 100);
  });
  mainWindow.on('move', () => {
    rememberWindow();
    clearTimeout(moveTimer);
    moveTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isMinimized() || isQuitting) return;
      const b = mainWindow.getBounds();
      const a = screen.getDisplayMatching(b).workArea;
      const overlap = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
      if (overlap < 80 || b.y < a.y || b.y > a.y + a.height - 40) resizePlayer(b.width, b.height);
    }, 500);
  });
  for (const event of ['minimize', 'restore']) {
    mainWindow.on(event, () => {
      if (isQuitting) return;
      if (event === 'restore' && popupActive()) popup.close();
      preferences.visible = event === 'restore';
      rememberWindow();
    });
  }

  const distHtmlPath = path.join(__dirname, '../dist/index.html');
  const requestedDevUrl = URL.parse(process.env.VITE_DEV_SERVER_URL || '');
  const devServerUrl = requestedDevUrl?.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(requestedDevUrl.hostname)
    ? requestedDevUrl.origin : 'http://127.0.0.1:5173';
  const forceDev = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';

  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL) => {
    if (URL.parse(validatedURL)?.origin === devServerUrl) {
      if (fs.existsSync(distHtmlPath)) {
        console.log('[Electron] Dev server not reachable, falling back to dist/index.html');
        mainWindow.loadFile(distHtmlPath);
      } else {
        mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`
          <!DOCTYPE html>
          <html>
          <body style="background:#191244;color:#fec5db;font-family:-apple-system,BlinkMacSystemFont,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:24px;box-sizing:border-box;-webkit-app-region:drag;">
            <div style="background:#261b5c;border:3px solid #fec5db;border-radius:12px;padding:24px;max-width:440px;box-shadow:0 8px 24px rgba(0,0,0,0.5);">
              <h2 style="margin:0 0 12px;font-size:18px;color:#fec5db;">📻 Dev Server Not Detected</h2>
              <p style="font-size:13px;color:#cbd5e1;line-height:1.6;margin:0 0 16px;">
                No Vite dev server is running at <code style="background:#191244;padding:2px 6px;border-radius:4px;color:#8fa2d4;">${devServerUrl}</code>.
              </p>
              <div style="background:#191244;border-radius:8px;padding:12px;text-align:left;font-family:monospace;font-size:12px;color:#8fa2d4;line-height:1.8;">
                <div><span style="color:#fec5db;"># For live development mode:</span></div>
                <div>npm run electron:dev</div>
                <div style="margin-top:8px;"><span style="color:#fec5db;"># Or to build and run production:</span></div>
                <div>npm run app</div>
              </div>
            </div>
          </body>
          </html>
        `)}`);
      }
    }
  });

  if (forceDev || !fs.existsSync(distHtmlPath)) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadFile(distHtmlPath);
  }

  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.on('will-redirect', (event) => event.preventDefault());
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (URL.parse(url)?.protocol === 'https:') {
      shell.openExternal(url).catch(() => { });
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (tray && !isQuitting) {
      event.preventDefault();
      hidePlayer();
    }
  });

  mainWindow.on('closed', () => {
    controllerReady = false;
    mainWindow = null;
    if (!isQuitting && tray) {
      createWindow();
      restorePlayerIfNeeded();
    }
  });
}

function hidePlayer() {
  preferences.visible = false;
  rememberWindow();
  mainWindow?.hide();
}

function showPlayer() {
  if (popup.state() !== 'HIDDEN') popup.close();
  preferences.visible = true;
  if (!mainWindow) createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  recoverWindows();
  if (!mainWindow.isVisible()) mainWindow.showInactive();
}

let currentPlaybackInfo = { title: '', artist: '', isPlaying: false };

function buildTrayMenu() {
  const isPlayerActive = mainWindow?.isVisible() && !mainWindow?.isMinimized();
  const trackLabel = currentPlaybackInfo.title
    ? `${currentPlaybackInfo.isPlaying ? '▶' : '❚❚'} ${currentPlaybackInfo.title}${currentPlaybackInfo.artist ? ` - ${currentPlaybackInfo.artist}` : ''}`
    : 'PixelTunes: Nothing Playing';

  return Menu.buildFromTemplate([
    { label: trackLabel, enabled: false },
    { type: 'separator' },
    {
      label: currentPlaybackInfo.isPlaying ? '❚❚ Pause' : '▶ Play',
      click: () => forwardAction('toggle', (isMac || isWindows) ? { source: 'tray' } : undefined),
    },
    {
      label: '▶▶ Next Track',
      click: () => forwardAction('next', (isMac || isWindows) ? { source: 'tray' } : undefined),
    },
    {
      label: '◀◀ Previous Track',
      click: () => forwardAction('previous', (isMac || isWindows) ? { source: 'tray' } : undefined),
    },
    { type: 'separator' },
    isPlayerActive
      ? { label: 'Hide Player', click: hidePlayer }
      : { label: 'Show Player', click: () => showPlayer() },
    {
      label: 'Layout Mode',
      submenu: [
        {
          label: 'Classic Player',
          type: 'radio',
          checked: playerLayoutMode === 'classic',
          click: () => {
            playerLayoutMode = 'classic';
            mainWindow?.webContents.send('window:layout-changed', 'classic');
            showPlayer();
          },
        },
        {
          label: 'Music Card',
          type: 'radio',
          checked: playerLayoutMode === 'card',
          click: () => {
            playerLayoutMode = 'card';
            mainWindow?.webContents.send('window:layout-changed', 'card');
            showPlayer();
          },
        },
        {
          label: 'iPod Mini',
          type: 'radio',
          checked: playerLayoutMode === 'ipod',
          click: () => {
            playerLayoutMode = 'ipod';
            mainWindow?.webContents.send('window:layout-changed', 'ipod');
            showPlayer();
          },
        },
        {
          label: 'Capsule Widget',
          type: 'radio',
          checked: playerLayoutMode === 'capsule',
          click: () => {
            playerLayoutMode = 'capsule';
            mainWindow?.webContents.send('window:layout-changed', 'capsule');
            showPlayer();
          },
        },
      ],
    },
    {
      label: 'Window Size',
      submenu: Object.entries(playerSizes).map(([id, { label, width, height }]) => ({
        label: `${label} (${width} × ${height})`,
        type: 'radio',
        checked: playerScale === id,
        click: () => {
          applyPlayerScale(id);
          showPlayer();
        },
      })),
    },
    {
      label: 'Keep Player on Top',
      type: 'checkbox',
      checked: isAlwaysOnTop,
      click: () => setAlwaysOnTop(!isAlwaysOnTop),
    },
    {
      label: 'Show Song Title in Menu Bar',
      visible: isMac,
      type: 'checkbox',
      checked: preferences.showTitle,
      click: () => {
        preferences.showTitle = !preferences.showTitle;
        rememberWindow();
        updateTrayDisplay();
      },
    },
    {
      label: 'Show in macOS Dock',
      visible: isMac,
      type: 'checkbox',
      checked: showInDock,
      click: () => {
        showInDock = !showInDock;
        if (process.platform === 'darwin') {
          if (showInDock) {
            app.setActivationPolicy('regular');
            applyDockIcon();
            app.dock?.show();
          } else {
            app.setActivationPolicy('accessory');
            app.dock?.hide();
          }
        }
      },
    },
    ...(isWindows ? [{
      label: popup.pinned() ? 'Unpin Mini Player' : 'Pin Mini Player', click: popup.pin,
    }] : []),
    { label: 'Open Spotify', click: () => { void openSpotify(); } },
    { type: 'separator' },
    { label: 'PixelTunes v1.2.2', enabled: false },
    {
      label: 'Quit PixelTunes',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

let trayTimer, titleTimer, repairTimer, trayImage, vinyl, playbackPoll;
function syncPlaybackPoll(connected) {
  if (!isMac) return;
  if (!connected) {
    clearInterval(playbackPoll);
    playbackPoll = undefined;
  } else if (!playbackPoll) {
    // Chromium can throttle timers in hidden windows to one tick per minute.
    playbackPoll = setInterval(() => {
      if (!isQuitting && !suspended && controllerReady && mainWindow &&
          !mainWindow.isDestroyed() && !mainWindow.webContents.isCrashed()) {
        mainWindow.webContents.send('playback:poll');
      }
    }, 5000);
  }
}
let repairAttempted = false;
const workspaceObservers = [];
function trayHasRoom() {
  const bounds = tray.getBounds();
  return widget.rect(bounds) && screen.getAllDisplays().some(d => widget.intersects(bounds, d.bounds));
}
function refreshMenuBar() {
  if (!isMac) return;
  clearTimeout(trayTimer);
  clearTimeout(repairTimer);
  trayTimer = setTimeout(() => {
    if (isQuitting || suspended) return;
    if (!tray || tray.isDestroyed()) createMenuBar();
    else {
      tray.setImage(trayImage);
      updateTrayDisplay();
    }
    if (trayHasRoom()) {
      repairAttempted = false;
      return;
    }
    // Let AppKit finish a Space transition and try the compact icon first.
    tray.setTitle('');
    if (popupActive()) popup.close(false);
    repairTimer = setTimeout(() => {
      if (isQuitting || suspended || popupActive()) return;
      if (!tray || tray.isDestroyed()) return createMenuBar();
      if (trayHasRoom()) {
        repairAttempted = false;
        return;
      }
      // At most one re-registration per outage. Never poll or relaunch the app.
      if (repairAttempted) return;
      repairAttempted = true;
      vinyl?.stop();
      tray.destroy();
      tray = null;
      createMenuBar();
      tray.setTitle('');
    }, 1200);
  }, 350);
}
function updateTrayDisplay() {
  if (!tray || tray.isDestroyed()) return;
  vinyl?.sync(tray, currentPlaybackInfo.isPlaying && !suspended && !isQuitting);
  const tooltipText = currentPlaybackInfo.title
    ? `${currentPlaybackInfo.isPlaying ? '▶' : '❚❚'} ${currentPlaybackInfo.artist ? `${currentPlaybackInfo.artist} - ` : ''}${currentPlaybackInfo.title}`
    : 'PixelTunes: No Track Playing';
  tray.setToolTip(isWindows ? Array.from(tooltipText).slice(0, 62).join('') : tooltipText);

  if (isMac) {
    // Prefer the template icon over the title when the active app crowds the menu bar.
    const chars = Array.from(currentPlaybackInfo.title.replace(/\s+/g, ' '));
    const label = chars.length > 12 ? chars.slice(0, 11).join('') + '…' : chars.join('');
    const title = preferences.showTitle && label ? ` ${currentPlaybackInfo.isPlaying ? '▶' : '❚❚'} ${label}` : '';
    if (tray.getTitle() !== title) tray.setTitle(title);
    clearTimeout(titleTimer);
    if (title) titleTimer = setTimeout(() => {
      if (!isQuitting && tray && !tray.isDestroyed() && !trayHasRoom()) tray.setTitle('');
    }, 150);
    if (popoverWindow?.isVisible() && popup.state() !== 'INTERACTING') positionPopover();
  }
}

function createPopoverWindow() {
  if (popoverWindow && !popoverWindow.isDestroyed()) return popoverWindow;

  popupHeight = 106;

  popoverWindow = new BrowserWindow({
    width: popupWidth,
    height: popupHeight,
    show: false,
    frame: false,
    acceptFirstMouse: true,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    title: 'PixelTunes Menu Bar Player',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  if (process.platform === 'darwin') {
    popoverWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    popoverWindow.setAlwaysOnTop(true, 'floating', 1);
  }

  const distHtmlPath = path.join(__dirname, '../dist/index.html');
  const forceDev = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';
  const requestedDevUrl = URL.parse(process.env.VITE_DEV_SERVER_URL || '');
  const devServerUrl = requestedDevUrl?.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(requestedDevUrl.hostname)
    ? requestedDevUrl.origin : 'http://127.0.0.1:5173';

  if (forceDev || !fs.existsSync(distHtmlPath)) {
    popoverWindow.loadURL(`${devServerUrl}?view=menubar`);
  } else {
    popoverWindow.loadFile(distHtmlPath, { query: { view: 'menubar' } });
  }

  const contents = popoverWindow.webContents;
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('will-redirect', event => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('did-start-loading', () => {
    popupReady = false;
    for (const kind of ['pointer', 'slider', 'drag', 'menu']) popup.hold(kind, false);
  });
  contents.on('render-process-gone', () => {
    popupReady = false;
    if (!isQuitting) contents.reload();
  });
  contents.on('before-input-event', (event, input) => {
    if ((isMac || isWindows) && input.type === 'keyDown' && input.key === 'Escape') {
      event.preventDefault();
      popup.close();
    }
  });
  popoverWindow.on('blur', popup.check);
  // A Space transition can order out a non-key panel without a user dismissal.
  popoverWindow.on('hide', () => {
    if (isQuitting || popup.state() === 'HIDDEN') return;
    clearTimeout(popupRecovery);
    popupRecovery = setTimeout(() => {
      if (!canRestore() || !popoverWindow || popoverWindow.isVisible()) return;
      popup.check();
      if (['HOVER_VISIBLE', 'INTERACTING', 'PINNED_VISIBLE'].includes(popup.state())) {
        popoverWindow.showInactive();
        sendSnapshot();
      }
    }, 100);
  });
  popoverWindow.on('show', sendSnapshot);
  popoverWindow.on('closed', () => {
    popoverWindow = null;
    popupReady = false;
    if (!isQuitting) popup.close(false);
  });
  return popoverWindow;
}

function trayAnchor() {
  const anchor = tray && !tray.isDestroyed() && tray.getBounds();
  if (widget.rect(anchor) && screen.getAllDisplays().some(d => widget.intersects(anchor, d.bounds))) return anchor;
  return { ...screen.getCursorScreenPoint(), width: 1, height: 1 };
}

function positionPopover() {
  if (!popoverWindow || popoverWindow.isDestroyed()) return;
  const anchor = trayAnchor();
  const area = screen.getDisplayMatching(anchor).workArea;
  const bounds = popoverWindow.getBounds();
  if (bounds.width > 0 && bounds.width < area.width && bounds.width >= 400) popupWidth = bounds.width;
  const target = widget.place(anchor, { width: popupWidth, height: popupHeight }, area);
  if (Object.keys(target).some(k => target[k] !== bounds[k])) popoverWindow.setBounds(target);
}

function sendSnapshot() {
  if (popupReady && popoverWindow?.isVisible()) {
    popoverWindow.webContents.send('playback:state-sync', currentPlaybackState, revision);
  }
}
function showPopover() {
  createPopoverWindow();
  clearTimeout(playerRecovery);
  if (mainWindow?.isVisible() && !mainWindow.isMinimized()) mainWindow.hide();
  positionPopover();
  if (!popoverWindow.isVisible()) popoverWindow.showInactive();
  sendSnapshot();
}
function hidePopover() {
  clearTimeout(popupRecovery);
  if (popoverWindow && !popoverWindow.isDestroyed()) popoverWindow.hide();
  restorePlayerIfNeeded();
}
const popup = widget.visibility({
  locate() {
    const anchor = tray && !tray.isDestroyed() && tray.getBounds();
    const point = screen.getCursorScreenPoint();
    const bounds = popoverWindow && !popoverWindow.isDestroyed() ? popoverWindow.getBounds() : null;
    if (isMac && !widget.rect(anchor)) return null;
    if (!widget.rect(anchor)) return bounds && widget.intersects({ ...point, width: 1, height: 1 }, bounds) ? 'popup' : null;
    return widget.region(point, anchor, bounds);
  },
  show: showPopover, hide: hidePopover,
  changed(pinned) {
    if (preferences.pinned !== pinned) {
      preferences.pinned = pinned;
      rememberWindow();
    }
  },
});

// Keep this lowercase UUID stable. Electron uses it as the NSStatusItem autosave name.
const macTrayId = 'df371ccd-b163-47fb-89b9-f555af144bc6';

function createMenuBar() {
  if (tray && !tray.isDestroyed()) return tray;
  const icon = nativeImage.createFromPath(isMac || isWindows
    ? path.join(__dirname, 'assets', 'PixelTunesTemplate.png') : appIconPath);
  if (isMac && !icon.isEmpty()) icon.setTemplateImage(true);
  const image = icon.isEmpty() ? appIconPath : icon;
  if (isMac) {
    // AppKit's position hint is measured from the right edge. A registered
    // default lets the user's Command-drag placement take precedence.
    systemPreferences.registerDefaults({
      [`NSStatusItem Preferred Position ${macTrayId}`]: 220,
    });
    trayImage = image;
    if (!icon.isEmpty()) vinyl ??= require('./vinyl.cjs').animator(nativeImage, icon);
    tray = new Tray(image, macTrayId);
  } else {
    if (isWindows && !icon.isEmpty()) vinyl ??= require('./vinyl.cjs').animator(nativeImage, icon, globalThis, true);
    tray = new Tray(vinyl?.still ?? image);
  }
  updateTrayDisplay();
  if (isMac) {
    tray.setIgnoreDoubleClickEvents(true);
    tray.on('mouse-enter', popup.enter);
    tray.on('mouse-leave', popup.leave);
    // A click in the status item must never latch a hover panel open.
    tray.on('click', () => {
      popup.check();
      if (controllerReady) forwardAction('menu-click');
    });
  } else {
    if (isWindows) {
      tray.on('mouse-enter', popup.enter);
      tray.on('mouse-leave', popup.leave);
    }
    tray.on('click', () => {
      if (isWindows && controllerReady) forwardAction('menu-click');
      popup.pin();
    });
  }
  tray.on('right-click', () => {
    const menu = buildTrayMenu();
    menu.once('menu-will-show', () => popup.hold('native', true));
    menu.once('menu-will-close', () => popup.hold('native', false));
    tray.popUpContextMenu(menu);
  });
}

function fromWindow(event, win) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
}
const fromApp = event => fromWindow(event, mainWindow);
const fromPopup = event => fromWindow(event, popoverWindow);

function handle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromApp(event)) throw new Error('Invalid IPC sender');
    return handler(...args);
  });
}

ipcMain.on('window:minimize', event => {
  if (!fromApp(event)) return;
  if (isMac) hidePlayer();
  else mainWindow.minimize();
});
ipcMain.on('window:close', event => {
  if (fromApp(event)) mainWindow.close();
});

function setAlwaysOnTop(enabled) {
  isAlwaysOnTop = enabled;
  applyLevel();
  rememberWindow();
  return enabled;
}
handle('window:toggle-always-on-top', () => setAlwaysOnTop(!isAlwaysOnTop));
handle('window:get-always-on-top', () => isAlwaysOnTop);

function applyPlayerScale(scale) {
  if (!Object.hasOwn(playerSizes, scale)) return;
  playerScale = scale;
  mainWindow?.webContents.send('window:scale-changed', scale);
}
ipcMain.on('window:set-scale', (event, scale) => {
  if (fromApp(event) && typeof scale === 'string') applyPlayerScale(scale);
});
ipcMain.on('window:set-layout-mode', (event, mode) => {
  if (!fromApp(event) || typeof mode !== 'string' || !Object.hasOwn(layouts, mode)) return;
  playerLayoutMode = mode;
  applyLevel();
});
ipcMain.on('window:set-size', (event, dimensions) => {
  if (!fromApp(event) || !dimensions) return;
  const { width, height, scale } = dimensions;
  if (![width, height].every(n => Number.isFinite(n) && n > 0 && n <= 8192)) return;
  if (scale !== undefined) {
    if (typeof scale !== 'string' || !Object.hasOwn(playerSizes, scale)) return;
    playerScale = scale;
    const key = playerLayoutMode + '-' + (playerLayoutMode === 'capsule' ? 'fixed' : scale);
    if (geometryKey === key) return;
    rememberWindow();
    geometryKey = key;
    const saved = preferences.bounds[key];
    if (saved) {
      const area = screen.getDisplayMatching(saved).workArea;
      mainWindow.setMinimumSize(1, 1);
      mainWindow.setBounds(widget.fit(saved, area));
      resizePlayer(saved.width, saved.height);
      return;
    }
  }
  resizePlayer(width, height);
});

let publishNative;
const widgetRequests = new Map();
// Hidden Chromium windows throttle short timers to seconds. Keep only the
// bounded Spotify reconciliation delays in the main process.
handle('native:wait', async (id, step) => {
  if (!widgetRequests.has(id) || !Number.isInteger(step) || step < 0 || step > 3) return false;
  await new Promise(resolve => setTimeout(resolve, [65, 180, 500, 25][step]));
  return widgetRequests.has(id);
});
ipcMain.on('native:result', (event, id, ok) => {
  if (fromApp(event)) widgetRequests.get(id)?.(ok === true);
});
function nativeCommand(action, id) {
  if (action === 'connect') {
    showPlayer();
    forwardAction('connect');
    return true;
  }
  if (!id) return forwardAction(action);
  if (!controllerReady || !mainWindow || mainWindow.webContents.isCrashed()) return false;
  return new Promise(resolve => {
    const finish = ok => {
      clearTimeout(timer);
      widgetRequests.delete(id);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 13500);
    widgetRequests.set(id, finish);
    forwardAction(action, {widgetRequest:id});
  });
}

ipcMain.on('native:platform', event => {
  event.returnValue = fromApp(event) && publishNative ? process.platform : '';
});
function forwardAction(action, payload) {
  if (action === 'show-player') return showPlayer();
  if (!mainWindow) createWindow();
  if (!controllerReady || mainWindow.webContents.isCrashed()) {
    if (queuedActions.length < 16) queuedActions.push([action, payload]);
    else console.warn('Playback controller unavailable');
    return;
  }
  mainWindow.webContents.send('playback:action', action, payload);
}
ipcMain.on('playback:ready', event => {
  if (fromPopup(event)) {
    popupReady = true;
    sendSnapshot();
  } else if (fromApp(event)) {
    controllerReady = true;
    for (const args of queuedActions.splice(0)) forwardAction(...args);
  }
});
ipcMain.on('playback:broadcast-state', (event, state) => {
  if (!fromApp(event) || !widget.validState(state)) return;
  const { title, artist, isPlaying, album, artworkUrl, progressMs, durationMs,
    volumePercent, shuffleState, repeatState, isSpotifyConnected } = state;
  currentPlaybackState = { title, artist, isPlaying, album, artworkUrl, progressMs, durationMs,
    volumePercent, shuffleState, repeatState, isSpotifyConnected };
  syncPlaybackPoll(isSpotifyConnected);
  publishNative?.(state);
  revision++;
  if (currentPlaybackInfo.title !== title || currentPlaybackInfo.artist !== artist || currentPlaybackInfo.isPlaying !== isPlaying) {
    currentPlaybackInfo = { title, artist, isPlaying };
    updateTrayDisplay();
  }
  sendSnapshot();
});
ipcMain.on('playback:action-send', (event, message) => {
  if (!fromPopup(event) || !message) return;
  const { action, payload } = message;
  if (!widget.validAction(action, payload, currentPlaybackState?.durationMs)) return;
  const value = action === 'volume' ? { volumePercent: payload.volumePercent }
    : action === 'seek' ? { positionMs: payload.positionMs } : undefined;
  forwardAction(action, (isMac || isWindows) ? { ...value, source: 'popover' } : value);
});
ipcMain.on('window:show-player', event => {
  if (!fromPopup(event) && !fromApp(event)) return;
  if (fromPopup(event) && playerLayoutMode === 'capsule') {
    mainWindow?.webContents.send('window:layout-changed', 'classic');
  }
  showPlayer();
});
ipcMain.on('popover:hide', (event, escape) => {
  if (fromPopup(event) && (isWindows || !escape || !popup.pinned())) popup.close();
});
ipcMain.on('popover:interaction', (event, kind, active) => {
  // The volume overlay is inside the panel bounds. It mustn't keep the panel
  // alive after the cursor leaves it. Native context menus have their own hold.
  if (!popupActive() || (isMac && kind === 'menu')) return;
  if (fromPopup(event) && ['pointer','drag','slider','menu'].includes(kind) && typeof active === 'boolean') {
    popup.hold(kind, active);
  }
});
ipcMain.on('popover:set-height', (event, height) => {
  if (!fromPopup(event) || !Number.isFinite(height) || height <= 0 || height > 4096) return;
  popupHeight = Math.max(106, Math.ceil(height));
  positionPopover();
});
handle('window:dock-to-menubar', () => {
  const { width, height } = mainWindow.getBounds();
  resizePlayer(width, height, true);
  return true;
});

handle('auth:has-session', async () => macStore ? Boolean((await macStore('has')).ok) : Boolean(savedSession) || fs.existsSync(getSecureTokenPath()));

handle('auth:login', async (clientId, presentation) => {
  if (!await ensureAuthServerReady()) {
    return {
      success: false,
      error: 'Spotify callback port 8888 is unavailable. Please quit any other running PixelTunes app or process using port 8888.',
    };
  }

  if (clientId !== undefined && (typeof clientId !== 'string' || !/^[a-f0-9]{32}$/i.test(clientId))) {
    return { success: false, error: 'Enter the 32-character Client ID from your Spotify Developer Dashboard.' };
  }
  if (pendingLogin?.exchanging || pendingLogin?.expiresAt > Date.now()) return { success: true };
  const selectedClientId = clientId || lastClientId;
  const requested = presentation?.scopes;
  const scopes = Array.isArray(requested) && requested.length && requested.every(scope => SPOTIFY_SCOPES.includes(scope))
    ? requested : SPOTIFY_SCOPES;
  const state = crypto.randomBytes(32).toString('base64url');
  const verifier = crypto.randomBytes(64).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const theme = typeof presentation?.theme === 'string' && /^[a-z]{1,16}$/.test(presentation.theme) ? presentation.theme : null;
  const login = {
    state, verifier, clientId: selectedClientId, version: ++sessionVersion, expiresAt: Date.now() + 5 * 60_000,
    theme, motion: presentation?.motion === 'off' ? 'off' : 'system',
  };
  pendingLogin = login;

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: selectedClientId,
    scope: scopes.join(' '),
    redirect_uri: SPOTIFY_REDIRECT_URI,
    state,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });
  try {
    await shell.openExternal(`https://accounts.spotify.com/authorize?${params}`);
    return { success: true };
  } catch {
    if (pendingLogin === login) pendingLogin = null;
    return { success: false, error: 'Could not open the browser for Spotify authorization.' };
  }
});

handle('auth:refresh', performPkceTokenRefresh);
handle('auth:logout', clearSession);
handle('spotify:open', openSpotify);
handle('spotify:launch-background', () => new Promise(launchSpotifyInBackground));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (app.isReady()) { showPlayer(); refreshMenuBar(); }
  });
  const displays = ['display-added', 'display-removed', 'display-metrics-changed'];
  const wakes = ['resume', 'unlock-screen'];
  const pauses = ['suspend', 'lock-screen'];
  app.on('before-quit', () => {
    isQuitting = true;
    popup.stop();
    syncPlaybackPoll(false);
    vinyl?.stop();
    clearTimeout(repairTimer);
    clearTimeout(titleTimer);
    clearTimeout(trayTimer);
    for (const id of workspaceObservers) systemPreferences.unsubscribeWorkspaceNotification(id);
    clearTimeout(moveTimer);
    clearTimeout(popupRecovery);
    clearTimeout(playerRecovery);
    clearTimeout(displayTimer);
    savePreferences();
    for (const name of displays) screen.off(name, scheduleRecovery);
    for (const name of wakes) powerMonitor.off(name, resumeWindows);
    for (const name of pauses) powerMonitor.off(name, suspendWindows);
  });
  app.on('will-quit', () => {
    tray?.destroy();
    popoverWindow?.destroy();
    persistentAuthServer?.close();
  });
  app.on('window-all-closed', () => {
    if (!tray && !isMac) app.quit();
  });

  let widgetURL;
  app.on('open-url', (event, url) => {
    if (!['pixeltunes-widget://open','pixeltunes-widget://connect'].includes(url)) return;
    event.preventDefault();
    if (!mainWindow) { widgetURL = url; return; }
    showPlayer();
    if (url.endsWith('connect')) forwardAction('connect');
  });
  app.whenReady().then(async () => {
    publishNative = require('./native.cjs').start(app, nativeCommand);
    try {
      const configured = fs.readFileSync(getSpotifyClientIdPath(), 'utf8').trim();
      if (/^[a-f0-9]{32}$/i.test(configured)) lastClientId = configured;
    } catch { }
    restorePreferences();
    createMenuBar();
    refreshMenuBar();
    for (const name of displays) screen.on(name, scheduleRecovery);
    for (const name of wakes) powerMonitor.on(name, resumeWindows);
    for (const name of pauses) powerMonitor.on(name, suspendWindows);
    if (isMac) {
      applyDockIcon();
      for (const name of ['NSWorkspaceActiveSpaceDidChangeNotification', 'NSWorkspaceDidActivateApplicationNotification']) {
        workspaceObservers.push(systemPreferences.subscribeWorkspaceNotification(name, refreshMenuBar));
      }
      // Start in accessory activation policy: enables floating above full-screen apps
      // and eliminates unwanted space-switching when toggled from the menu bar
      try {
        app.setActivationPolicy('accessory');
      } catch (err) {
        console.warn('[PixelTunes] Could not set activation policy:', err.message);
      }
    }
    authServerReady = startPersistentAuthServer();
    await authServerReady;
    createWindow();
    if (!isMac && preferences.pinned) popup.pin();
    else if (preferences.visible || widgetURL) showPlayer();
    if (widgetURL?.endsWith('connect')) forwardAction('connect');
    app.on('activate', () => {
      if (!popupActive()) showPlayer();
    });
    if (isMac) app.on('did-become-active', scheduleRecovery);
  });
}
