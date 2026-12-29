// Appended by the runner in place of UI startup. Never shipped.
app.whenReady().then(async () => {
  const assert = require('node:assert/strict');
  assert(app.isPackaged && macStore);
  const step = process.env.CHECK_SESSION;
  const clientId = 'a'.repeat(32);
  const session = {clientId, refreshToken:'fixture+0'};
  if (step === 'connect') {
    assert.equal((await performPkceTokenRefresh()).error, 'no_refresh_token');
    assert.equal(await saveRefreshToken(session, sessionVersion), true);
  } else if (step === 'logout') {
    assert.equal(await clearSession(), true);
    assert.equal((await performPkceTokenRefresh()).error, 'no_refresh_token');
  } else if (step === 'legacy') {
    fs.writeFileSync(getSecureTokenPath(), Buffer.from('simulated-ciphertext'));
    safeStorage.isAsyncEncryptionAvailable = async () => true;
    safeStorage.decryptStringAsync = async () => ({result:JSON.stringify(session)});
    assert.equal((await performPkceTokenRefresh()).access_token,'access-0');
  } else if (step.startsWith('deny')) {
    let attempts = 0;
    if (step === 'deny1') fs.writeFileSync(getSecureTokenPath(), Buffer.from('simulated-ciphertext'));
    safeStorage.isAsyncEncryptionAvailable = async () => true;
    safeStorage.decryptStringAsync = async () => { attempts++; throw Error('refused'); };
    for (let n=0;n<4;n++) assert.equal((await performPkceTokenRefresh()).error,'secure_storage_locked');
    assert.equal(attempts,step === 'deny1' ? 1 : 0);
    assert(fs.existsSync(getSecureTokenPath()));
    if (step === 'deny2') assert.equal(await clearSession(),true);
  } else {
    const results = await Promise.all(Array.from({length:4},()=>performPkceTokenRefresh()));
    for (const result of results) {
      assert.equal(result.error, undefined);
      assert.equal(result.access_token, 'access-'+step);
      assert(!('refresh_token' in result));
    }
    assert.equal((await macStore('has')).ok,true);
  }
  if (!step.startsWith('deny')) assert(!fs.existsSync(getSecureTokenPath()));
  console.log('SESSION PASS',step);
  app.exit(0);
}).catch(err=>{ console.error(err); app.exit(1); });
