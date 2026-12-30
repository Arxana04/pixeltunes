import { expect, test } from '@playwright/test';
import { playWidgetTrack } from '../src/app/services/widgetPlayback';
import type { SpotifyPlaybackState } from '../src/types/spotify';

const device = { id:'desktop', is_active:true, is_restricted:false, is_private_session:false,
  name:'Desktop', type:'Computer', volume_percent:50 };
const id = '3n3Ppam7vgaVa1iaRUc9Lp';
const state: SpotifyPlaybackState = {device, item:{id, uri:'spotify:track:'+id, name:'Example',
  duration_ms:200000, artists:[], album:{id:'',name:'',uri:'',images:[]}},
  progress_ms:31500, is_playing:false, repeat_state:'off', shuffle_state:false};

function mock() {
  const requests: unknown[] = [];
  return {
    requests, valid:async () => true,
    launch:async () => { requests.push('launch'); return true; },
    devices:async () => [device],
    start:async (target:string, body?:unknown) => { requests.push([target,body]); return 204; },
  };
}

test('widget launches once and starts the shown song when desktop appears', async () => {
  const player = mock();
  let probes = 0;
  player.devices = async () => ++probes > 1 ? [device] : [];
  expect(await playWidgetTrack({...state,device:undefined}, player)).toBe(true);
  expect(player.requests).toEqual(['launch',['desktop',{uris:['spotify:track:'+id],position_ms:31500}]]);
});
test('live widget resume preserves queue and duplicate play never pauses', async () => {
  const player = mock();
  expect(await playWidgetTrack(state,player)).toBe(true);
  expect(await playWidgetTrack({...state,is_playing:true},player)).toBe(true);
  expect(player.requests).toEqual(['launch',['desktop',undefined]]);
});
test('widget blocks restricted sessions, expired requests and unrelated phones', async () => {
  const player = mock();
  expect(await playWidgetTrack({...state,device:{...device,is_restricted:true}},player)).toBe(false);
  expect(await playWidgetTrack(state,{...player,valid:async()=>false})).toBe(false);
  expect(await playWidgetTrack({...state,device:undefined},{...player,launch:async()=>false,
    devices:async()=>[{...device,type:'Smartphone'}]})).toBe(false);
  expect(player.requests).toEqual([]);
});

test('widget starts the desktop instead of an active phone and drops changed tracks', async () => {
  const phone = {...device, id:'phone', type:'Smartphone'};
  const player = mock();
  player.devices = async () => [phone, {...device,is_active:false}];
  expect(await playWidgetTrack({...state, device:phone},player)).toBe(true);
  expect(player.requests).toEqual(['launch',['desktop',{uris:['spotify:track:'+id],position_ms:31500}]]);
  const changed = mock();
  changed.valid = async () => !changed.requests.length;
  expect(await playWidgetTrack({...state, device:undefined},changed)).toBe(false);
  expect(changed.requests).toEqual(['launch']);
});
