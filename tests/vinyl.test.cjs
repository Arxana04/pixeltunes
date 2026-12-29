const test = require('node:test');
const assert = require('node:assert/strict');
const { animator } = require('../electron/vinyl.cjs');

test('vinyl rotates only during playback and reuses template frames across trays', () => {
  const timers = new Set();
  const clock = {
    setInterval(fn, delay) { assert.equal(delay, 100); timers.add(fn); return fn; },
    clearInterval(fn) { timers.delete(fn); },
  };
  const tick = () => timers.forEach(fn => fn());
  let created = 0;
  const source = { toBitmap: ({ scaleFactor }) => Buffer.alloc((16 * scaleFactor) ** 2 * 4) };
  const nativeImage = {
    createFromBitmap(normal) {
      created++;
      return {
        normal,
        addRepresentation({ buffer, scaleFactor }) { assert.equal(scaleFactor, 2); this.retina = buffer; },
        setTemplateImage(value) { this.template = value; },
      };
    },
  };
  const images = [];
  const tray = { isDestroyed: () => false, setImage: image => images.push(image) };
  const vinyl = animator(nativeImage, source, clock);
  vinyl.sync(tray, false);
  assert.equal(created, 0);
  vinyl.sync(tray, true);
  for (let i = 0; i < 24; i++) { vinyl.sync(tray, true); tick(); }
  assert.equal(timers.size, 1);
  assert.equal(images.length, 25);
  assert.equal(images[0], images[24]);
  assert(images.every(image => image.template));
  for (const key of ['normal', 'retina']) {
    assert.equal(new Set(images.map(image => image[key].toString('base64'))).size, 24);
    const size = key === 'normal' ? 16 : 32;
    for (const image of images) {
      assert.equal(image[key].length, size * size * 4);
      for (let y = 0; y < size; y++) {
        const start = (y * size + size * 0.75) * 4;
        assert(!image[key].subarray(start, (y+1)*size*4).some(Boolean));
      }
    }
  }
  vinyl.sync(tray, false);
  tick();
  assert.equal(images.length, 26);
  assert.equal(images.at(-1), source);
  assert.equal(timers.size, 0);
  vinyl.sync(tray, true);
  const replacement = { ...tray };
  vinyl.sync(replacement, true);
  assert.equal(created, 24);
  assert.equal(timers.size, 1);
  replacement.isDestroyed = () => true;
  tick();
  assert.equal(timers.size, 0);
});
