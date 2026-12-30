import type { SpotifyDevice, SpotifyPlaybackState } from '../../types/spotify';

interface WidgetPlayer {
  launch: () => Promise<boolean>;
  devices: () => Promise<SpotifyDevice[]>;
  start: (deviceId: string, body?: {uris: string[]; position_ms: number}) => Promise<number>;
  valid: () => Promise<boolean>;
}

// Only called for explicit widget Play. Keep a live Connect queue intact.
export async function playWidgetTrack(state: SpotifyPlaybackState | null, player: WidgetPlayer) {
  const device = state?.device;
  if (device?.is_private_session || device?.is_restricted) return false;
  if (state?.is_playing) return true;
  if (state?.actions?.disallows?.resuming || !await player.valid()) return false;

  const deadline = Date.now() + 9000;
  const launched = await player.launch();
  if (device?.is_active && device.id && device.type?.toLowerCase() === 'computer' && await player.valid()) {
    const status = await player.start(device.id);
    if (status !== 404) return status >= 200 && status < 300;
  }

  const item = state?.item;
  const body = item && /^spotify:(track|episode):[a-zA-Z0-9]{22}$/.test(item.uri)
    ? {uris: [item.uri], position_ms: Math.max(0, Math.min(Math.floor(state?.progress_ms ?? 0), item.duration_ms - 1))}
    : undefined;
  if (item && !body) return false; // Never substitute another song for a local-only item.
  do {
    if (!await player.valid()) return false;
    const devices = (await player.devices()).filter(d => d.id && !d.is_restricted && !d.is_private_session);
    const computers = devices.filter(d => d.type?.toLowerCase() === 'computer');
    const target = computers.find(d => d.id === device?.id) ??
      computers.find(d => d.is_active) ?? (computers.length === 1 ? computers[0] : undefined);
    if (target?.id && Date.now() < deadline && await player.valid()) {
      const status = await player.start(target.id, body);
      if (status !== 404) return status >= 200 && status < 300;
    }
    if (!launched) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  } while (Date.now() < deadline);
  return false;
}
