// Run only in a disposable macOS runner. Use the app's real token store, with
// deterministic Spotify responses and no renderer, browser or user account.
const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const profile = process.env.PROBE_PROFILE;
assert(profile && process.env.GITHUB_ACTIONS === 'true');
app.setPath('userData', profile);
const SPOTIFY_CLIENT_ID = 'a'.repeat(32);
const fetch = async (url, options) => {
  console.log('Received refresh request');
  assert.equal(options.body.get('refresh_token'), 'probe-' + (Number(process.env.PROBE_VERSION) - 1));
  return Response.json({ access_token: 'restored', expires_in: 3600, refresh_token: 'probe-2' });
};
app.whenReady().then(async () => {
  const version = Number(process.env.PROBE_VERSION);
  assert.equal(app.getVersion(), '1.0.' + version);
  console.log('Starting session check', version);
  if (version === 1) {
    await saveRefreshToken({ clientId: SPOTIFY_CLIENT_ID, refreshToken: 'probe-1' }, sessionVersion);
  } else {
    assert.equal((await performPkceTokenRefresh()).access_token, 'restored');
  }
  assert.equal(storageBlocked, false);
  const encrypted = fs.readFileSync(getSecureTokenPath());
  assert(!encrypted.includes('probe-'));
  const stored = JSON.parse((await safeStorage.decryptStringAsync(encrypted)).result);
  assert.equal(stored.refreshToken, version === 1 ? 'probe-1' : 'probe-2');
  console.log('Keychain session verified for build', version);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
