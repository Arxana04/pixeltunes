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

import { mkdtempSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
const {atomic,listen} = createRequire(import.meta.url)('../electron/widgetQueue.cjs');

test('widget queue serializes bursts and waits for confirmation', async () => {
  const root = mkdtempSync(join(tmpdir(),'pixel-commands-'));
  const dir = join(root,'commands');
  mkdirSync(dir);
  const now = Date.now();
  function put(action:string, index:number, created=now, id:string=randomUUID()) {
    atomic(join(dir,`${created*1000+index}-${id}.json`),{action,id,created,expires:created+15000,session:'active'});
    return join(dir,id+'.ack');
  }
  const previous = put('previous',2);
  const next = put('next',1);
  const expired = put('toggle',0,now-16000);
  const invalid = put('shell',3);
  const calls:string[] = [];
  let release!: (ok:boolean)=>void;
  const waitForPlayer = new Promise<boolean>(resolve => { release = resolve; });
  const stop = listen(root,(action:string) => allowed(action,snapshot(sample)),async (action:string) => {
    calls.push(action);
    return action === 'next' ? waitForPlayer : false;
  },()=>{});
  try {
    expect(calls).toEqual(['next']);
    expect(existsSync(next)).toBe(false);
    release(true);
    await expect.poll(()=>existsSync(invalid)).toBe(true);
    const result = (file:string)=>JSON.parse(readFileSync(file,'utf8')).result;
    expect([next,previous,expired,invalid].map(result)).toEqual(['ok','rejected','expired','unavailable']);
    expect(calls).toEqual(['next','previous']);
  } finally { stop(); rmSync(root,{recursive:true,force:true}); }
});

test('directional Spotify restrictions and mode flags survive the snapshot', () => {
  const state=snapshot({...sample,trackId:'abc',shuffleState:true,repeatState:'context',
    disallows:{skipping_prev:true,toggling_shuffle:true,toggling_repeat_track:true}});
  expect(state).toMatchObject({trackId:'abc',shuffle:true,repeatMode:'context'});
  expect(['next','previous','shuffle','repeat'].map(action=>allowed(action,state))).toEqual([true,false,false,false]);
});

test('idle and paused Spotify sessions retain supported widget controls', () => {
  const idle = snapshot({...sample,isPlaying:false,hasTrack:false,deviceState:'available',modesKnown:false});
  expect(idle).toMatchObject({status:'idle',canToggle:true,canNext:false,canShuffle:false,canRepeat:false});
  const paused = snapshot({...sample,isPlaying:false,deviceState:'available',original:true});
  expect(paused).toMatchObject({status:'paused',canToggle:true,canNext:true,canPrevious:true,original:true});
  expect(snapshot({...sample,isPlaying:false,disallows:{resuming:true}}).canToggle).toBe(false);
  expect(snapshot({...sample,disallows:{pausing:true}}).canToggle).toBe(false);
  for (const state of [{restricted:true},{offline:true}]) {
    for (const action of ['toggle','next','previous','shuffle','repeat'])
      expect(allowed(action,snapshot({...sample,...state}))).toBe(false);
  }
});

test('widget body plays only eligible paused Spotify snapshots', () => {
  expect(allowed('play', snapshot({...sample, isPlaying:false}))).toBe(true);
  for (const changes of [{isPlaying:true}, {offline:true}, {restricted:true},
    {isSpotifyConnected:false}, {disallows:{resuming:true}}]) {
    expect(allowed('play', snapshot({...sample, isPlaying:false, ...changes}))).toBe(false);
  }
});
