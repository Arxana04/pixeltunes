const fs = require('node:fs');
const path = require('node:path');

// Serialize mutations so an in-flight refresh cannot restore a logged-out user.
module.exports = function createSessionStore(tokenPath, readLegacy) {
  const bridge = path.join(process.resourcesPath, '../Frameworks/Session.node');
  const blocked = tokenPath + '.migration-attempted';
  const loggedOut = tokenPath + '.logged-out';
  const locked = { error: 'secure_storage_locked' };
  const missing = { error: 'no_refresh_token' };
  let queue = Promise.resolve();
  const request = async (op, params) => JSON.parse(await require(bridge)(JSON.stringify({ op, ...params })));
  const remove = file => fs.rmSync(file, { force: true });
  async function save(session) {
    const result = await request('save', session);
    if (!result.ok) return locked;
    remove(tokenPath);
    remove(blocked);
    remove(loggedOut);
    return result;
  }
  async function run(op, session) {
    if (op === 'save') return save(session);
    if (op === 'logout') {
      // Keep logout effective across restarts even when Keychain is locked.
      fs.writeFileSync(loggedOut, '', { mode: 0o600 });
      remove(tokenPath);
      remove(blocked);
      const result = await request('logout');
      if (result.ok) remove(loggedOut);
      return result;
    }
    if (fs.existsSync(loggedOut)) return missing;
    if (op === 'has' && fs.existsSync(tokenPath)) return { ok: true };
    const result = await request(op);
    if (op !== 'refresh' || result.error !== 'no_refresh_token' || !fs.existsSync(tokenPath)) return result;
    // Only legacy safeStorage can prompt. Never retry automatically after a refusal.
    fs.writeFileSync(blocked, '', { flag: 'wx', mode: 0o600 });
    const legacy = await readLegacy();
    if (!legacy || !(await save(legacy)).ok) return locked;
    return request('refresh');
  }
  return (op, session) => {
    queue = queue.then(() => run(op, session)).catch(() => locked);
    return queue;
  };
};
