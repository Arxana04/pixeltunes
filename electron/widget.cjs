// All geometry is in Electron screen DIP coordinates, including negative origins.
const right = r => r.x + r.width;
const bottom = r => r.y + r.height;
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
const rect = r => r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0;
const inside = (p, r) => rect(r) && p.x >= r.x && p.x < right(r) && p.y >= r.y && p.y < bottom(r);
const intersects = (a, b) => rect(a) && a.x < right(b) && right(a) > b.x && a.y < bottom(b) && bottom(a) > b.y;

function fit(r, area) {
  const width = Math.min(area.width, Math.round(r.width));
  const height = Math.min(area.height, Math.round(r.height));
  return { x: clamp(Math.round(r.x), area.x, right(area) - width),
    y: clamp(Math.round(r.y), area.y, bottom(area) - height), width, height };
}

function place(anchor, size, area) {
  const x = anchor.x + (anchor.width - size.width) / 2;
  const y = anchor.y + (anchor.height - size.height) / 2;
  // Prefer the nearest work-area edge, then the next side that fits.
  const candidates = [
    [anchor.y - area.y, x, bottom(anchor) + 4],
    [bottom(area) - bottom(anchor), x, anchor.y - size.height - 4],
    [anchor.x - area.x, right(anchor) + 4, y],
    [right(area) - right(anchor), anchor.x - size.width - 4, y],
  ].sort((a, b) => a[0] - b[0]).map(([, x, y]) => fit({ ...size, x, y }, area));
  return candidates.find(r => !intersects(r, anchor)) || candidates[0];
}

function region(point, anchor, popup) {
  if (inside(point, anchor)) return 'tray';
  if (!rect(popup)) return null;
  if (inside(point, popup)) return 'popup';
  // Bridge only the actual gap, including diagonal crossings near a corner.
  const left = Math.min(anchor.x, popup.x), top = Math.min(anchor.y, popup.y);
  const end = Math.max(right(anchor), right(popup)), base = Math.max(bottom(anchor), bottom(popup));
  const gapX = Math.max(anchor.x, popup.x) - Math.min(right(anchor), right(popup));
  const gapY = Math.max(anchor.y, popup.y) - Math.min(bottom(anchor), bottom(popup));
  if ((gapY >= 0 && gapY <= 16 && gapX <= 0 && point.y >= Math.min(bottom(anchor), bottom(popup)) &&
       point.y < Math.max(anchor.y, popup.y) && point.x >= left && point.x < end) ||
      (gapX >= 0 && gapX <= 16 && gapY <= 0 && point.x >= Math.min(right(anchor), right(popup)) &&
       point.x < Math.max(anchor.x, popup.x) && point.y >= top && point.y < base)) return 'gap';
  return null;
}

function visibility({ locate, show, hide, changed, clock = globalThis }) {
  let state = 'HIDDEN', blocked = false, activation, dismissal, watch;
  const holds = new Set();
  const pinned = () => state === 'PINNED_VISIBLE';
  function stop() {
    clock.clearTimeout(activation);
    clock.clearTimeout(dismissal);
    clock.clearInterval(watch);
    dismissal = undefined;
  }
  function close(explicit = true) {
    stop();
    blocked = explicit && locate() === 'tray';
    holds.clear();
    state = 'HIDDEN';
    hide();
    changed(false);
  }
  function check() {
    if (pinned() || state === 'HIDDEN' || state === 'OPENING') return;
    const where = locate();
    if (where || holds.size) {
      clock.clearTimeout(dismissal);
      dismissal = undefined;
      state = holds.size || where === 'popup' ? 'INTERACTING' : 'HOVER_VISIBLE';
    } else if (!dismissal) {
      state = 'PENDING_DISMISSAL';
      dismissal = clock.setTimeout(() => {
        if (state !== 'PENDING_DISMISSAL') return;
        if (locate() || holds.size) check();
        else close(false);
      }, 420);
    }
  }
  function pin() {
    if (pinned()) return close();
    stop();
    state = 'PINNED_VISIBLE';
    show();
    changed(true);
  }
  function enter() {
    if (blocked || state !== 'HIDDEN') return check();
    state = 'OPENING';
    activation = clock.setTimeout(() => {
      if (state !== 'OPENING') return;
      if (locate() !== 'tray') { state = 'HIDDEN'; return; }
      state = 'HOVER_VISIBLE';
      show();
      watch = clock.setInterval(check, 75);
    }, 125);
  }
  function leave() {
    blocked = false;
    if (state === 'OPENING') { stop(); state = 'HIDDEN'; }
    else check();
  }
  function hold(kind, active) {
    if (active) holds.add(kind);
    else holds.delete(kind);
    check();
  }
  return { enter, leave, check, hold, close, pin, pinned, stop, state: () => state };
}

const number = (v, max) => Number.isFinite(v) && v >= 0 && v <= max;
function validAction(action, payload, duration) {
  if (action === 'seek') return duration > 0 && number(payload?.positionMs, duration);
  if (action === 'volume') return number(payload?.volumePercent, 100);
  return ['toggle', 'next', 'previous', 'open-settings', 'show-player'].includes(action) && payload == null;
}
function validState(s) {
  return s && ['title','artist','album','artworkUrl'].every(k => typeof s[k] === 'string' && s[k].length <= 4096) &&
    ['isPlaying','shuffleState','isSpotifyConnected'].every(k => typeof s[k] === 'boolean') &&
    ['off','context','track'].includes(s.repeatState) && number(s.volumePercent, 100) &&
    number(s.durationMs, Number.MAX_SAFE_INTEGER) && number(s.progressMs, Number.MAX_SAFE_INTEGER);
}
module.exports = { rect, intersects, fit, place, region, visibility, validAction, validState };
