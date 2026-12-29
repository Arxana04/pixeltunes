import React, { useState, useEffect } from 'react';
import { isSoundEffectsEnabled, playClickSound } from '../../shared/services/soundEffects';
import { RetroCapsuleWidget } from './RetroCapsuleWidget';

export interface SharedPlaybackState {
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string;
  durationMs: number;
  progressMs: number;
  isPlaying: boolean;
  volumePercent: number;
  shuffleState: boolean;
  repeatState: 'off' | 'track' | 'context';
  isSpotifyConnected: boolean;
}

export function MenuBarCapsuleView() {
  const [state, setState] = useState<SharedPlaybackState | null>(null);
  const content = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const api = window.electronAPI;
    const unsub = api?.onPlaybackStateSync?.(setState);
    api?.playbackReady?.();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') api?.hidePopover?.(true);
    };
    const release = () => {
      api?.popupInteraction?.('pointer', false);
      api?.popupInteraction?.('drag', false);
      api?.popupInteraction?.('slider', false);
    };
    const observer = new ResizeObserver(([entry]) => {
      api?.setPopoverHeight?.(entry.target.scrollHeight);
    });
    observer.observe(content.current!);
    window.addEventListener('keydown', escape);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('dragend', release);
    window.addEventListener('lostpointercapture', release, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('dragend', release);
      window.removeEventListener('lostpointercapture', release, true);
      unsub?.();
    };
  }, []);

  const handleTogglePlay = () => {
    window.electronAPI?.sendPlaybackAction?.('toggle');
  };

  const handleNext = () => {
    window.electronAPI?.sendPlaybackAction?.('next');
  };

  const handlePrevious = () => {
    window.electronAPI?.sendPlaybackAction?.('previous');
  };

  const handleSeek = (positionMs: number) => {
    window.electronAPI?.sendPlaybackAction?.('seek', { positionMs });
  };

  const handleVolumeChange = (volumePercent: number) => {
    window.electronAPI?.sendPlaybackAction?.('volume', { volumePercent });
  };

  const handleExpand = () => {
    window.electronAPI?.showPlayer?.();
  };

  const handleClose = () => {
    window.electronAPI?.hidePopover?.();
  };

  const handleOpenSettings = () => {
    window.electronAPI?.sendPlaybackAction?.('open-settings');
    window.electronAPI?.showPlayer?.();
  };

  return (
    <div
      ref={content}
      onClickCapture={event => {
        if (event.target instanceof Element && event.target.closest('button') && isSoundEffectsEnabled()) {
          playClickSound();
        }
      }}
      onPointerDownCapture={event => {
        // Capture on the control itself to preserve its click and release outside.
        const control = event.target instanceof Element && event.target.closest('button, input');
        if (control) control.setPointerCapture(event.pointerId);
        else event.currentTarget.setPointerCapture(event.pointerId);
        window.electronAPI?.popupInteraction?.('pointer', true);
        if (event.target instanceof HTMLInputElement) {
          if (isSoundEffectsEnabled()) playClickSound();
          window.electronAPI?.popupInteraction?.('slider', true);
        }
      }}
      onDragStart={() => window.electronAPI?.popupInteraction?.('drag', true)}
      className="w-full flex items-center justify-center bg-transparent select-none p-1"
      style={{
        minHeight: '106px',
        fontFamily: '"Press Start 2P", monospace',
        WebkitAppRegion: 'no-drag' as any,
      }}
    >
      {!state ? <span role="status">Player unavailable</span> : <RetroCapsuleWidget
        popup
        isPlaying={state.isPlaying}
        onTogglePlay={handleTogglePlay}
        onNext={handleNext}
        onPrevious={handlePrevious}
        onOpenSettings={handleOpenSettings}
        progressMs={state.progressMs}
        durationMs={state.durationMs}
        seekTo={handleSeek}
        volume={state.volumePercent}
        onVolumeChange={handleVolumeChange}
        currentTitle={state.title}
        currentArtist={state.artist}
        onCloseWindow={handleClose}
        onExpand={handleExpand}
      />}
    </div>
  );
}

export default MenuBarCapsuleView;

