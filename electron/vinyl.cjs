// The template's disc is centered at (6.5, 7.5) in a 16-point canvas.
// Keep the tonearm still. A broad cutout makes a full turn visible at 16pt.
const count = 24;
function frame(source, scale, index) {
  const out = Buffer.from(source);
  const size = 16 * scale;
  const angle = index * 2 * Math.PI / count;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 4 + 3;
      let alpha = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const dx = (x + (sx + 0.5) / 4) / scale - 6.5;
          const dy = (y + (sy + 0.5) / 4) / scale - 7.5;
          const u = dx * cos + dy * sin;
          const v = dy * cos - dx * sin;
          const radius2 = dx * dx + dy * dy;
          // A single radial break avoids the quarter-turn symmetry of the
          // original square. The short opposite groove trails the same angle.
          if (dx >= 5.5 || radius2 > 42.25) alpha += source[offset];
          else if (radius2 < 1.5) continue;
          else if (radius2 < 6.25) alpha += 255;
          else if (v < 0 && Math.abs(u) < 0.27 * -v + 0.35) continue;
          else if (radius2 >= 27 || (radius2 >= 12 && radius2 <= 19)
              || (v > 0 && Math.abs(u) < 0.9)) alpha += 255;
        }
      }
      out[offset] = Math.round(alpha / 16);
    }
  }
  return out;
}

// Windows does not tint template images. Use opaque contrasting grooves
// inside the disc so it reads against both light and dark taskbars.
function colorize(bitmap, scale) {
  for (let i = 0; i < bitmap.length; i += 4) {
    const pixel = i / 4;
    const x = (pixel % (16 * scale) + 0.5) / scale - 6.5;
    const y = (Math.floor(pixel / (16 * scale)) + 0.5) / scale - 7.5;
    const r = x*x + y*y;
    const coverage = bitmap[i+3] / 255;
    const inside = r < 42.25;
    const pink = r < 7 || x > 6;
    const ink = pink ? [202, 148, 255] : [255, 235, 214]; // BGRA
    const base = inside ? [67, 25, 27] : [0,0,0];
    for (let c = 0; c < 3; c++) bitmap[i+c] = Math.round(base[c]*(1-coverage) + ink[c]*coverage);
    if (inside) bitmap[i+3] = 255;
  }
  return bitmap;
}

function windowsIcon(nativeImage, source) {
  const image = nativeImage.createFromBitmap(colorize(source.toBitmap({scaleFactor:1}),1), {width:16,height:16});
  const retina = source.toBitmap({scaleFactor:2});
  if (retina.length === 32*32*4) image.addRepresentation({
    scaleFactor:2, width:32, height:32, buffer:colorize(retina,2),
  });
  return image;
}

function frames(nativeImage, icon, windows) {
  const normal = icon.toBitmap({ scaleFactor: 1 });
  const retina = icon.toBitmap({ scaleFactor: 2 });
  if (normal.length !== 16 * 16 * 4) return [];
  return Array.from({ length: count }, (_, index) => {
    const image = nativeImage.createFromBitmap(frame(normal, 1, index), { width: 16, height: 16 });
    if (retina.length === 32 * 32 * 4) {
      image.addRepresentation({ scaleFactor: 2, width: 32, height: 32, buffer: frame(retina, 2, index) });
    }
    if (windows) return windowsIcon(nativeImage, image);
    image.setTemplateImage(true);
    return image;
  });
}

function animator(nativeImage, icon, clock = globalThis, windows = false) {
  const still = windows ? windowsIcon(nativeImage, icon) : icon;
  let cache, timer, target, index = 0;
  function stop() {
    if (timer !== undefined) clock.clearInterval(timer);
    if (target && !target.isDestroyed()) target.setImage(still);
    timer = undefined;
    target = null;
  }
  function tick() {
    if (!target || target.isDestroyed()) return stop();
    target.setImage(cache[index]);
    index = (index + 1) % cache.length;
  }
  function sync(tray, playing) {
    if (!playing || !tray || tray.isDestroyed()) return stop();
    if (target === tray) return;
    stop();
    cache ??= frames(nativeImage, icon, windows);
    if (!cache.length) return;
    target = tray;
    tick();
    timer = clock.setInterval(tick, 100);
  }
  return { sync, stop, still };
}
module.exports = { animator };
