import 'react';
import type { PlayerScale, PlayerLayoutMode } from './scale';

declare module 'react' {
  interface CSSProperties {
    WebkitAppRegion?: 'drag' | 'no-drag' | string;
  }
}

export interface ElectronAPI {
  isElectron: boolean;
  isWindows?: boolean;
  nativePlatform?: string;
  isMenuBarApp: boolean;
  minimize: () => void;
  close: () => void;
  toggleAlwaysOnTop: () => Promise<boolean>;
  getAlwaysOnTop: () => Promise<boolean>;
  setScale: (scale: PlayerScale) => void;
  onScaleChanged: (callback: (scale: PlayerScale) => void) => () => void;
  setSize: (width: number, height: number, options?: { scale?: PlayerScale }) => void;
  dockToMenuBar?: () => Promise<boolean>;
  setLayoutMode?: (mode: PlayerLayoutMode) => void;
  onLayoutModeChanged?: (callback: (mode: PlayerLayoutMode) => void) => () => void;
  widgetWait?: (id:string, step:number) => Promise<boolean>;
  widgetResult?: (id:string, ok:boolean) => void;
  playbackReady?: () => void;
  broadcastPlaybackState?: (state: any) => void;
  onPlaybackPoll?: (callback: () => void) => () => void;
  onPlaybackStateSync?: (callback: (state: any) => void) => () => void;
  sendPlaybackAction?: (action: string, payload?: any) => void;
  onPlaybackAction?: (callback: (action: string, payload?: any) => void) => () => void;
  showPlayer?: () => void;
  setPopoverHeight?: (height: number) => void;
  hidePopover?: (escape?: boolean) => void;
  popupInteraction?: (kind: 'pointer' | 'drag' | 'slider' | 'menu', active: boolean) => void;
  authLogin?: (clientId?: string, presentation?: { scopes?: string[]; theme: string | null; motion: string | null }) =>
    Promise<{ success: boolean; error?: string }>;
  authRefresh?: (rejectedToken?: string) => Promise<{ access_token?: string; scope?: string; expires_in?: number; error?: string }>;
  authLogout?: () => Promise<boolean>;
  authHasSession?: () => Promise<boolean>;
  onAuthTokenUpdated?: (callback: (data: { access_token?: string; scope?: string; expires_in?: number; error?: string; forbidden?: boolean }) => void) => () => void;
  openSpotify?: () => Promise<'desktop' | 'web' | 'unavailable'>;
  launchSpotifyInBackground?: () => Promise<boolean>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
