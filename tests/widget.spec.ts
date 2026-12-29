import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
const widget = createRequire(import.meta.url)('../electron/widget.cjs');

test('hover crosses the gap in both directions, holds through interaction and cancels stale dismissal', async () => {
  // Exercise the actual controller with deterministic timers and native-style DIP samples.
  const { visibility, region } = widget;
  const clock = (await import('node:test')).mock;
  clock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const tray = { x: -200, y: 0, width: 120, height: 24 };
    const box = { x: -400, y: 28, width: 400, height: 106 };
    let point = { x: -150, y: 5 }, shown = 0;
    const popup = visibility({
      locate: () => region(point, tray, box), show: () => shown++, hide: () => shown--, changed() {},
    });
    const tick = (ms: number) => clock.timers.tick(ms);
    popup.enter();
    expect(popup.state()).toBe('OPENING');
    tick(125);
    expect(shown).toBe(1);
    point.y = 26;
    popup.leave();
    tick(1000);
    expect(popup.state()).toBe('HOVER_VISIBLE');
    point.y = 60;
    tick(61000);
    expect(popup.state()).toBe('INTERACTING');
    point.y = 5;
    popup.enter();
    expect(shown).toBe(1);
    point.y = 500;
    popup.leave();
    expect(popup.state()).toBe('PENDING_DISMISSAL');
    tick(300);
    point.y = 65;
    popup.check();
    tick(500);
    expect(shown).toBe(1);
    for (const hold of ['pointer', 'drag', 'slider', 'menu']) {
      popup.hold(hold, true);
      point.y = 500;
      tick(1000);
      expect(popup.state()).toBe('INTERACTING');
      point.y = 65;
      popup.hold(hold, false);
    }
    point.y = 500;
    popup.check();
    tick(421);
    expect(shown).toBe(0);
    point.y = 5;
    popup.enter();
    tick(125);
    popup.pin();
    point.y = 600;
    tick(60000);
    expect(popup.state()).toBe('PINNED_VISIBLE');
    point.y = 5;
    popup.pin();
    popup.enter();
    tick(1000);
    expect(popup.state()).toBe('HIDDEN');
    popup.leave();
    popup.enter();
    tick(125);
    expect(popup.state()).toBe('HOVER_VISIBLE');
    popup.stop();
  } finally { clock.timers.reset(); }
});

test('work-area geometry supports negative displays, expansion and each taskbar edge', () => {
  const area = { x: -1600, y: -900, width: 1600, height: 900 };
  for (const height of [106, 320]) {
    const place = (x: number, y: number) => widget.place({ x, y, width: 24, height: 24 }, { width: 400, height }, area);
    expect(place(-700, -924).y).toBe(-896);
    expect(place(-700, 0).y).toBe(-height - 4);
    expect(place(-1624, -120).x).toBe(-1596);
    expect(place(0, -120).x).toBe(-404);
    expect(place(-24, 0).x).toBe(-400);
  }
  expect(widget.fit({ x: -1450, y: -900, width: 480, height: 273 },
    { x: 0, y: 30, width: 1440, height: 850 })).toEqual({ x: 0, y: 30, width: 480, height: 273 });
});

test('rejects invalid playback state and out of range actions', () => {
  expect(widget.validAction('volume', { volumePercent: Infinity })).toBe(false);
  expect(widget.validAction('seek', { positionMs: 1001 }, 1000)).toBe(false);
  expect(widget.validAction('seek', { positionMs: 900 }, 1000)).toBe(true);
  expect(widget.validAction('toggle', { unexpected: true })).toBe(false);
  expect(widget.validAction('unknown')).toBe(false);
  expect(widget.validState({ title: 42 })).toBe(false);
});
