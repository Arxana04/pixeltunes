import { expect, test } from '@playwright/test';
import { createRequire } from 'node:module';
const { snapshot, allowed } = createRequire(import.meta.url)('../electron/native.cjs');
const sample = { title:'Test', artist:'Artist', album:'Album', themeId:'inspo', artwork:'',
  offline:false, restricted:false, hasTrack:true, isSpotifyConnected:true, isPlaying:true,
  progressMs:1200, durationMs:1000, token:'private', artworkUrl:'private' };

test('widget snapshot minimizes data and clamps position', () => {
  const state = snapshot(sample, 42);
  expect(state).toMatchObject({schemaVersion:1, updatedAt:42, progressMs:1000, source:'spotify'});
  expect(JSON.stringify(state)).not.toContain('private');
  for (const invalid of [{themeId:'constructor'}, {artwork:'file:///foo'}, {offline:0}])
    expect(snapshot({...sample,...invalid})).toBeUndefined();
});
test('native transport follows playback capabilities', () => {
  for (const action of ['next','previous','toggle']) {
    expect(allowed(action,snapshot(sample))).toBe(true);
    expect(allowed(action,snapshot({...sample,offline:true}))).toBe(false);
    expect(allowed(action,snapshot({...sample,restricted:true}))).toBe(false);
    expect(allowed(action,snapshot({...sample,isSpotifyConnected:false}))).toBe(true);
  }
  expect(allowed('open-settings',snapshot(sample))).toBe(false);
  expect(allowed('connect',snapshot({...sample,isSpotifyConnected:false,hasTrack:false}))).toBe(true);
});
