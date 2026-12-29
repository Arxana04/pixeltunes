import { _electron as electron, expect, test } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import path from 'node:path';
import { createHash } from 'node:crypto';

test.describe.configure({ mode: 'default' }); // Desktop tests share the loopback OAuth port.

const personalClientId = '0123456789abcdef0123456789abcdef';

test('Electron sandbox, window controls, and loopback OAuth work with an isolated profile', async ({ browser }, testInfo) => {
  test.setTimeout(90000);
  const userData = testInfo.outputPath('profile');
  await mkdir(userData, { recursive: true });
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env;

  const electronPathFile = path.resolve('node_modules', 'electron', 'path.txt');
  if (!existsSync(electronPathFile)) {
    try {
      execSync('node node_modules/electron/install.js', { stdio: 'inherit' });
    } catch (e) {
      console.warn('Could not run electron install script:', e);
    }
  }

  let app;
  try {
    app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env });
  } catch (err: any) {
    if (err?.message?.includes('Electron failed to install correctly')) {
      test.skip(true, 'Electron binary unavailable in this CI environment');
      return;
    }
    throw err;
  }
  try {
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    const prefs = await app.evaluate(({ app, BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0];
      const preferences = window.webContents.getLastWebPreferences();
      return { userData: app.getPath('userData'), sandbox: preferences.sandbox,
        contextIsolation: preferences.contextIsolation, nodeIntegration: preferences.nodeIntegration,
        webSecurity: preferences.webSecurity };
    });
    expect(prefs).toEqual({ userData, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true });
    const connect = page.getByRole('dialog', { name: 'Connect Spotify' });
    await expect(connect).toBeVisible({ timeout: 20000 });
    if (process.platform === 'darwin') {
      const visible = () => app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        return win ? (win.isVisible() && !win.isMinimized()) : false;
      });
      const show = () => app.evaluate(({ app, Tray }) => {
        const original = Tray.prototype.setToolTip;
        Tray.prototype.setToolTip = function (text) {
          (globalThis as typeof globalThis & { testTray?: typeof this }).testTray = this;
          return original.call(this, text);
        };
        try { app.emit('activate'); } finally { Tray.prototype.setToolTip = original; }
      });
      expect(await visible()).toBe(false);
      expect(await app.evaluate(({ app, nativeImage }) => {
        const icon = nativeImage.createFromPath(`${app.getAppPath()}/electron/assets/PixelTunesTemplate.png`);
        const bitmap = icon.toBitmap({ scaleFactor: 2 });
        return {
          template: icon.isTemplateImage(),
          scales: icon.getScaleFactors(),
          hasArtwork: bitmap.some((value, index) => index % 4 === 3 && value === 255),
          hasTransparentCorner: bitmap[3] === 0,
        };
      })).toEqual({ template: true, scales: [1, 2], hasArtwork: true, hasTransparentCorner: true });

      await show();
      await expect.poll(visible).toBe(true);
      await connect.getByRole('button', { name: /continue in lo-fi/i }).click();
      const play = page.getByTestId('main-play-btn');
      await play.click();
      await expect(play).toHaveAttribute('title', 'Pause');
      await page.getByRole('button', { name: /Minimize Window|Hide to Menu Bar/ }).click();
      await expect.poll(visible).toBe(false);
      await expect.poll(async () => Number(await page.getByRole('slider', { name: 'Playback position' }).inputValue()))
        .toBeGreaterThan(0);
      await show();
      await expect.poll(visible).toBe(true);
      await expect(play).toHaveAttribute('title', 'Pause');
      await page.getByRole('button', { name: 'Close Window' }).click();
      await expect.poll(visible).toBe(false);
      await show();
      await page.reload();
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].focus());
      await expect(connect).toBeVisible({ timeout: 20000 });
    }

    const callback = 'http://127.0.0.1:8888';
    for (const endpoint of ['/login', '/api/eval', '/api/capture', '/api/auth/refresh', '/api/auth/logout']) {
      const result = await fetch(callback + endpoint);
      expect(result.status).toBe(404);
      expect(result.headers.get('Access-Control-Allow-Origin')).toBeNull();
    }
    const forged = await fetch(callback + '/callback?code=forged&state=wrong');
    expect(forged.status).toBe(400);

    await app.evaluate(({ shell, safeStorage }) => {
      const state = globalThis as typeof globalThis & {
        testUrl?: string; testTokenBody?: string; allowSpotify?: boolean; testSavedSession?: string;
      };
      shell.openExternal = async (url) => { state.testUrl = url; };
      safeStorage.isAsyncEncryptionAvailable = async () => true;
      safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
      safeStorage.encryptStringAsync = async (plainText) => {
        state.testSavedSession = plainText;
        return Buffer.from('fake-encrypted-blob');
      };
      safeStorage.decryptStringAsync = async () => ({ result: 'restored-refresh', shouldReEncrypt: false });
      globalThis.fetch = async (input, init) => {
        if (input === 'https://api.spotify.com/v1/me/player/devices') {
          return new Response(null, { status: state.allowSpotify ? 204 : 403 });
        }
        if (input === 'https://accounts.spotify.com/api/token') {
          state.testTokenBody = String(init?.body);
          return Response.json({ access_token: 'mock-native-token', refresh_token: 'mock-native-refresh', expires_in: 3600 });
        }
        return new Response(null, { status: 404 });
      };
    });
    await page.route('https://api.spotify.com/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/v1/me') return route.fulfill({ json: { id: 'native-user', display_name: 'Native Test' } });
      if (path === '/v1/me/tracks') return route.fulfill({ json: { items: [] } });
      return route.fulfill({ status: 204 });
    });
    await page.getByRole('button', { name: /connect spotify \(1-click\)/i }).press('Enter');
    let authorization = '';
    await expect.poll(async () => {
      authorization = await app.evaluate(() => (globalThis as typeof globalThis & { testUrl?: string }).testUrl || '');
      return authorization;
    }).toBeTruthy();
    const params = new URL(authorization).searchParams;
    expect(params.get('redirect_uri')).toBe(callback + '/callback');
    expect(params.get('code_challenge_method')).toBe('S256');

    const denied = await fetch(callback + `/callback?code=denied-code&state=${params.get('state')}`);
    expect(denied.status).toBe(403);
    expect(new URL(denied.url).pathname).toBe('/callback/result');
    expect(denied.url).not.toContain('denied-code');
    await expect(connect.getByRole('status')).toContainText('Spotify approved sign-in but denied playback access');
    await expect(connect.getByRole('button', { name: /reopen spotify/i })).toHaveCount(0);

    await connect.getByRole('button', { name: 'Spotify Setup' }).click();
    const setup = page.getByRole('dialog', { name: 'Spotify', exact: true });
    await setup.getByLabel('Spotify Client ID').fill(personalClientId);
    await page.evaluate(() => {
      localStorage.setItem('pixeltunes_theme', 'mint');
      localStorage.setItem('pixeltunes_motion', 'off');
    });
    await app.evaluate(() => { (globalThis as typeof globalThis & { allowSpotify?: boolean }).allowSpotify = true; });
    await setup.getByRole('button', { name: /connect my spotify/i }).click();
    const personalParams = new URL(await app.evaluate(() =>
      (globalThis as typeof globalThis & { testUrl: string }).testUrl)).searchParams;
    expect(personalParams.get('client_id')).toBe(personalClientId);
    const accepted = await fetch(callback + `/callback?code=mock-code&state=${personalParams.get('state')}`);
    expect(accepted.status).toBe(200);
    expect(accepted.url).toBe(callback + '/callback/result?status=connected&theme=mint&motion=off');
    expect(accepted.headers.get('Content-Type')).toContain('text/html');
    expect(accepted.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    const result = await browser.newPage();
    await result.goto(accepted.url);
    await expect(result.getByRole('heading', { name: 'Spotify connected' })).toBeVisible();
    await expect(result.locator('body')).toHaveCSS('background-color', 'rgb(16, 39, 32)');
    await expect(result.locator('main')).toHaveCSS('animation-name', 'none');
    await expect.poll(() => result.locator('.disc img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
    await result.goto(callback + '/callback/result?status=connected');
    await result.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(result.locator('main')).toHaveCSS('animation-name', 'appear');
    await result.emulateMedia({ reducedMotion: 'reduce' });
    await expect(result.locator('main')).toHaveCSS('animation-name', 'none');
    await result.close();
    const replay = await fetch(callback + `/callback?code=mock-code&state=${personalParams.get('state')}`);
    expect(replay.status).toBe(400);

    const tokenBody = new URLSearchParams(await app.evaluate(() =>
      (globalThis as typeof globalThis & { testTokenBody: string }).testTokenBody));
    expect(createHash('sha256').update(tokenBody.get('code_verifier')!).digest('base64url'))
      .toBe(personalParams.get('code_challenge'));
    expect(tokenBody.get('client_id')).toBe(personalClientId);
    await expect.poll(async () => await readFile(`${userData}/spotify_refresh.token`, 'utf8').catch(() => ''))
      .toBe('fake-encrypted-blob');
    expect(JSON.parse(await app.evaluate(() =>
      (globalThis as typeof globalThis & { testSavedSession: string }).testSavedSession))).toEqual({
      clientId: personalClientId, refreshToken: 'mock-native-refresh',
    });

    await expect(page.getByRole('dialog', { name: 'Spotify background launch' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByTitle('Menu / Settings').click();
    await page.getByRole('button', { name: /compact/i }).click();
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()))
      .toEqual([540, 308]);

    if (process.platform === 'darwin') {
      const labels = await app.evaluate(({ Tray, Menu }) => {
        const tray = (globalThis as typeof globalThis & { testTray: InstanceType<typeof Tray> }).testTray;
        const popup = tray.popUpContextMenu;
        let menu: InstanceType<typeof Menu> | undefined;
        tray.popUpContextMenu = (value) => { menu = value; };
        try { tray.emit('right-click'); } finally { tray.popUpContextMenu = popup; }
        const sizes = menu!.items.find((item) => item.label === 'Window Size')!.submenu!.items;
        sizes.find((item) => item.label.startsWith('Tiny'))!.click();
        return menu!.items.map((item) => item.label);
      });
      expect(labels).toEqual(expect.arrayContaining(['Window Size', 'Keep Player on Top', 'Open Spotify']));
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize()))
        .toEqual([480, 273]);
      await expect.poll(() => page.evaluate(() => localStorage.getItem('pixeltunes_scale'))).toBe('tiny');
    }

    await page.evaluate(() => window.electronAPI!.authLogout!());
    expect(await readFile(`${userData}/spotify_client_id`, 'utf8')).toBe(personalClientId);
    await page.evaluate(() => window.electronAPI!.authLogin!());
    const reconnectParams = new URL(await app.evaluate(() =>
      (globalThis as typeof globalThis & { testUrl: string }).testUrl)).searchParams;
    expect(reconnectParams.get('client_id')).toBe(personalClientId);
    await writeFile(`${userData}/spotify_refresh.token`, 'mock-encrypted-persisted-session');
    await page.evaluate(() => window.electronAPI!.authRefresh!());
    const refreshBody = new URLSearchParams(await app.evaluate(() =>
      (globalThis as typeof globalThis & { testTokenBody: string }).testTokenBody));
    expect(refreshBody.get('grant_type')).toBe('refresh_token');
    expect(refreshBody.get('refresh_token')).toBe('restored-refresh');

    await page.evaluate(() => window.electronAPI!.authLogout!());
    await writeFile(`${userData}/spotify_refresh.token`, 'locked-session');
    await app.evaluate(({ safeStorage }) => {
      let reads = 0;
      safeStorage.decryptStringAsync = async () => {
        (globalThis as any).testStorageReads = ++reads;
        throw new Error('Access denied');
      };
    });
    expect(await page.evaluate(() => window.electronAPI!.authHasSession!())).toBe(true);
    for (let i = 0; i < 3; i++) {
      expect(await page.evaluate(() => window.electronAPI!.authRefresh!())).toEqual({ error: 'secure_storage_locked' });
    }
    expect(await app.evaluate(() => (globalThis as any).testStorageReads)).toBe(1);
    expect(await readFile(`${userData}/spotify_refresh.token`, 'utf8')).toBe('locked-session');
  } finally {
    await app.close();
  }
});

test('secure Spotify session survives process exits, offline startup and rotation', async ({}, info) => {
  test.skip(!['darwin', 'win32'].includes(process.platform), 'Requires OS secure storage');
  test.setTimeout(180000);
  const profile = info.outputPath('restart-profile');
  await mkdir(profile, { recursive: true });
  const tokenPath = path.join(profile, 'spotify_refresh.token');
  const entry = info.outputPath('restart.cjs');
  // Install Spotify doubles before startup. Leave Electron safeStorage and disk I/O intact.
  await writeFile(entry, `
    const { shell } = require('electron');
    shell.openExternal = async url => { globalThis.authorization = url };
    globalThis.grants = [];
    const ready = new Promise(resolve => { globalThis.routesReady = resolve; });
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/devices')) return Response.json({ devices: [] });
      await ready;
      const grant = init.body.get('refresh_token');
      grants.push(grant);
      if (process.env.RUN === '1' && grants.length === 1) throw Error('offline');
      const next = grant === null ? 'initial-test-secret' : grant === 'initial-test-secret' ? 'rotated-test-secret' : undefined;
      return Response.json({ access_token: 'access-' + grants.length, expires_in: 3600, refresh_token: next });
    };
    require(${JSON.stringify(path.resolve('electron/main.cjs'))});
  `);
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
  for (let run = 0; run < 4; run++) {
    const app = await electron.launch({ args: [entry, `--user-data-dir=${profile}`], env: { ...env, RUN: String(run) } });
    try {
      const page = await app.firstWindow();
      let playing = false;
      await page.route('https://api.spotify.com/v1/**', route => {
        const pathname = new URL(route.request().url()).pathname;
        const track = { id: 'abc', uri: 'spotify:track:abc', name: 'Restored song',
          artists: [{ name: 'Artist' }], album: { images: [] }, duration_ms: 180000 };
        if (pathname === '/v1/me/playlists') return route.fulfill({ json: {
          items: [{ id: 'mix', uri: 'spotify:playlist:mix', name: 'Restored mix' }], next: null,
        } });
        if (pathname === '/v1/me/tracks') return route.fulfill({ json: { items: [{ track }] } });
        if (pathname === '/v1/playlists/mix/items') return route.fulfill({ json: { items: [{ item: track }] } });
        if (pathname === '/v1/me/player') {
          playing = true;
          return route.fulfill({ status: 204 });
        }
        return route.fulfill({ json: { id: 'tester', devices: [], items: [] } });
      });
      await app.evaluate(() => (globalThis as any).routesReady());
      const connect = page.getByRole('dialog', { name: 'Connect Spotify' });
      if (run === 0) {
        await expect(connect).toBeVisible({ timeout: 20000 });
        await page.evaluate(() => localStorage.setItem('pixeltunes_has_prompted_auto_launch', 'true'));
        await page.evaluate(() => window.electronAPI!.authLogin!());
        const url = await app.evaluate(() => (globalThis as any).authorization);
        const state = new URL(url).searchParams.get('state');
        const response = await fetch(`http://127.0.0.1:8888/callback?code=test&state=${state}`);
        expect(response.ok).toBeTruthy();
      } else {
        await expect.poll(() => playing, { timeout: 20000 }).toBe(true);
        expect(await app.evaluate(() => (globalThis as any).authorization)).toBeUndefined();
        expect(await app.evaluate(() => (globalThis as any).grants)).toEqual(
          run === 1 ? ['initial-test-secret', 'initial-test-secret'] : ['rotated-test-secret']);
      }
      const bytes = await readFile(tokenPath);
      expect(bytes.includes('test-secret')).toBe(false);
      if (run === 1 || run === 2) {
        await app.evaluate(({ app }) => { app.emit('activate'); });
        await page.getByTestId('toggle-playlist-btn').click({ timeout: 30000 });
        await page.getByRole('button', { name: run === 1 ? 'Open Restored mix' : 'Liked songs', exact: true }).click({ timeout: 30000 });
        await expect(page.getByText('Restored song', { exact: true }).first()).toBeVisible();
      }
      if (run === 3) {
        await page.evaluate(() => window.electronAPI!.authLogout!());
        expect(existsSync(tokenPath)).toBe(false);
        expect(await page.evaluate(() => window.electronAPI!.authHasSession!())).toBe(false);
      }
    } finally {
      await app.close();
    }
  }
});

test('tray and widget share playback while hidden and restore independent settings', async ({}, info) => {
  test.setTimeout(100000);
  const userData = info.outputPath('widget-profile');
  await mkdir(userData, { recursive: true });
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
  const start = () => electron.launch({ args: ['.', `--user-data-dir=${userData}`], env });
  let app = await start();
  const bounds = () => app.evaluate(({ BrowserWindow }) => (globalThis as any).player.getBounds());
  const openPopup = () => app.evaluate(({ screen }) => {
    const tray = (globalThis as any).tray;
    if (process.platform !== 'darwin') return void tray.emit('click');
    const { x, y } = tray.getBounds();
    screen.getCursorScreenPoint = () => ({ x: x + 2, y: y + 2 });
    tray.emit('mouse-enter');
  });
  try {
    const player = await app.firstWindow();
    await player.getByRole('button', { name: /continue in lo-fi/i }).evaluate(e => e.click());
    await app.evaluate(({ Tray, BrowserWindow, app }) => {
      const original = Tray.prototype.setToolTip;
      Tray.prototype.setToolTip = function (text) {
        (globalThis as any).tray = this;
        return original.call(this, text);
      };
      try { app.emit('activate'); } finally { Tray.prototype.setToolTip = original; }
      (globalThis as any).player = BrowserWindow.getAllWindows()[0];
    });
    const defaultTop = process.platform !== 'darwin';
    expect(await player.evaluate(() => window.electronAPI!.getAlwaysOnTop())).toBe(defaultTop);
    if (!defaultTop) {
      expect(await app.evaluate(() => (globalThis as any).player.isAlwaysOnTop())).toBe(false);
      expect(await player.evaluate(() => window.electronAPI!.toggleAlwaysOnTop())).toBe(true);
    }
    await player.evaluate(() => window.electronAPI!.toggleAlwaysOnTop());
    const layout = (mode: string) => app.evaluate((_, mode) => {
      (globalThis as any).player.webContents.send('window:layout-changed', mode);
    }, mode);
    await layout('capsule');
    await expect.poll(bounds).toMatchObject({ width: 400, height: 106 });
    await layout('classic');
    await expect.poll(bounds).toMatchObject({ width: 480, height: 273 });
    expect(await app.evaluate(() => (globalThis as any).player.isAlwaysOnTop())).toBe(false);
    await layout('capsule');
    await expect.poll(bounds).toMatchObject({ width: 400, height: 106 });
    await app.evaluate(() => { (globalThis as any).player.setPosition(110, 180); });
    const saved = await bounds();
    await player.evaluate(() => window.electronAPI!.minimize());
    const nextPopup = app.waitForEvent('window');
    if (process.platform === 'win32') {
      await app.evaluate(({ screen }) => {
        // Hosted desktops may keep tray icons in overflow. Simulate its anchor.
        const tray = (globalThis as any).tray;
        const {workArea} = screen.getPrimaryDisplay();
        const x = workArea.x + workArea.width - 100;
        const y = workArea.y + workArea.height;
        tray.getBounds = () => ({ x, y, width: 24, height: 24 });
        screen.getCursorScreenPoint = () => ({ x:x+2, y:y+2 });
        tray.emit('mouse-enter');
      });
    } else await openPopup();
    const capsule = await nextPopup;
    if (process.platform === 'win32') {
      await expect.poll(() => app.evaluate(({BrowserWindow,screen}) => {
        const player = (globalThis as any).player;
        const popup = BrowserWindow.getAllWindows().find(w => w !== player)!;
        const b = popup.getBounds();
        const area = screen.getPrimaryDisplay().workArea;
        return popup.isVisible() && !player.isVisible() && b.y+b.height <= area.y+area.height;
      })).toBe(true);
      await openPopup(); // Pin the existing hover panel.
      await app.evaluate(({screen}) => {
        screen.getCursorScreenPoint = () => ({x:-100000,y:-100000});
        (globalThis as any).tray.emit('mouse-leave');
      });
    }
    await expect(capsule.getByTitle('Play', { exact: true })).toBeVisible();
    if (process.platform === 'darwin') {
      // Count the short sine taps separately in each renderer before music starts.
      for (const win of [player, capsule]) {
        await win.evaluate(() => {
          const start = OscillatorNode.prototype.start;
          const stop = OscillatorNode.prototype.stop;
          const starts = new WeakMap<OscillatorNode, number>();
          (window as any).menuSounds = [];
          OscillatorNode.prototype.start = function (when = 0) {
            starts.set(this, when);
            start.call(this, when);
          };
          OscillatorNode.prototype.stop = function (when = 0) {
            const duration = Math.round(1000 * (when - (starts.get(this) ?? NaN)));
            if (duration === 15 || duration === 220 || duration === 80) {
              (window as any).menuSounds.push([this.type, duration]);
            }
            stop.call(this, when);
          };
        });
      }
      await app.evaluate(() => (globalThis as any).tray.emit('click'));
      await expect.poll(() => player.evaluate(() => (window as any).menuSounds)).toEqual([['sine', 15]]);
    }
    // macOS may temporarily order an inactive panel out during a Space change.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(w => w !== (globalThis as any).player)!.hide();
    });
    await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().find(w => w !== (globalThis as any).player)?.isVisible())).toBe(true);
    await capsule.evaluate(() => {
      const api = window.electronAPI!;
      api.setSize(800, 600);
      api.setPopoverHeight!(NaN);
      api.sendPlaybackAction!('volume', { volumePercent: 456 });
      api.broadcastPlaybackState!({ title: 'invalid' });
    });
    expect(await bounds()).toEqual(saved);
    if (['darwin','win32'].includes(process.platform)) {
      await app.evaluate(({Tray}) => {
        const samples = (globalThis as any).vinylFrames = [new Set(), new Set()];
        const original = Tray.prototype.setImage;
        Tray.prototype.setImage = function (image) {
          const result = original.call(this, image);
          if (typeof image !== 'string') {
            for (const scaleFactor of [1,2]) {
              samples[scaleFactor-1].add(image.toPNG({scaleFactor}).toString('base64'));
            }
          }
          return result;
        };
      });
    }
    await capsule.getByTitle('Play', { exact: true }).click();
    await expect(capsule.getByTitle('Pause', { exact: true })).toBeVisible();
    if (['darwin','win32'].includes(process.platform)) {
      await expect.poll(() => app.evaluate(() => Math.min(...(globalThis as any).vinylFrames.map((set: Set<string>) => set.size))),
        { timeout: 6000, message: 'Expected distinct standard and Retina frames delivered to the native tray' }).toBeGreaterThan(8);
    }
    if (process.platform === 'win32' && process.env.PIXELTUNES_TRAY_SCREENSHOT) {
      await capsule.screenshot({path:process.env.PIXELTUNES_TRAY_SCREENSHOT,omitBackground:true});
    }
    const title = await capsule.locator('span[title]').first().innerText();
    await capsule.getByTitle('Next Track').click();
    await expect(capsule.locator('span[title]').first()).not.toHaveText(title);
    if (process.platform === 'darwin') {
      expect(await capsule.evaluate(() => (window as any).menuSounds)).toEqual([['sine',15], ['sine',15]]);
      expect(await player.evaluate(() => (window as any).menuSounds)).toEqual([['sine',15]]);
    }
    expect(await app.evaluate(() => {
      const win = (globalThis as any).player;
      return win.isMinimized() || !win.isVisible();
    })).toBe(true);
    await capsule.evaluate(() => window.electronAPI!.setPopoverHeight!(204));
    await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().find(w => w !== (globalThis as any).player)?.getBounds().height)).toBe(204);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(w => w !== (globalThis as any).player)!;
      win.webContents.send('playback:state-sync', { title: 'stale' }, 0);
      win.emit('blur');
    });
    await expect(capsule.getByTitle('Pause', { exact: true })).toBeVisible();
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find(w => w !== (globalThis as any).player)!.destroy();
    });
    const reopened = app.waitForEvent('window');
    await openPopup();
    const reopenedPage = await reopened;
    await expect(reopenedPage.getByTitle('Pause', { exact: true })).toBeVisible();
    if (process.platform === 'darwin') {
      await app.evaluate(({ screen }) => {
        const tray = (globalThis as any).tray;
        tray.emit('click');
        screen.getCursorScreenPoint = () => ({ x: -100000, y: -100000 });
        tray.emit('mouse-leave');
      });
      await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some(w => w.isVisible()))).toBe(false);
    } else {
      await reopenedPage.evaluate(() => window.electronAPI!.hidePopover!());
    }
    await app.evaluate(({ app }) => { app.emit('activate'); });
    await expect.poll(() => app.evaluate(() => (globalThis as any).player.isVisible())).toBe(true);
    await openPopup();
    await expect.poll(() => app.evaluate(() => (globalThis as any).player.isVisible())).toBe(false);
    await app.close();
    if (process.platform === 'darwin') {
      // Even a stale pin from a previous release must not auto-open the panel.
      const file = path.join(userData, 'widget.json');
      const settings = JSON.parse(await readFile(file, 'utf8'));
      await writeFile(file, JSON.stringify({ ...settings, pinned: true }));
    }
    app = await start();
    if (process.platform === 'darwin') {
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w =>
        ({ bounds: w.getBounds(), visible: w.isVisible(), top: w.isAlwaysOnTop() }))), { timeout: 20000 }).toEqual([{ bounds: saved, visible: true, top: false }]);
      return;
    }
    await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w =>
      ({ bounds: w.getBounds(), visible: w.isVisible(), top: w.isAlwaysOnTop() }))), { timeout: 20000 }).toEqual(expect.arrayContaining([
      { bounds: saved, visible: false, top: false },
      expect.objectContaining({ visible: true, top: true }),
    ]));
    const restoredPopup = app.windows().find(page => page.url().includes('view=menubar'))!;
    await restoredPopup.evaluate(() => window.electronAPI!.hidePopover!());
    await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().filter(w => w.isVisible()).map(w => w.getBounds()))).toEqual([saved]);
  } finally { await app.close(); }
});
