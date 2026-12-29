import '@fontsource-variable/pixelify-sans';
import { CapsuleArt, TransportIcon } from './CapsuleArt';
import React, { useState } from 'react';
import { playClickSound } from '../../shared/services/soundEffects';

interface RetroCapsuleWidgetProps {
  popup?: boolean;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onOpenSettings?: (opener?: HTMLElement | null) => void;
  progressMs: number;
  durationMs: number;
  seekTo?: (ms: number) => void;
  volume: number;
  onVolumeChange: (vol: number) => void;
  currentTitle: string;
  currentArtist: string;
  onCloseWindow?: () => void;
  onExpand?: () => void;
}

function formatTime(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export const RetroCapsuleWidget: React.FC<RetroCapsuleWidgetProps> = ({
  popup = false,
  isPlaying,
  onTogglePlay,
  onNext,
  onPrevious,
  onOpenSettings,
  progressMs,
  durationMs,
  seekTo,
  volume,
  onVolumeChange,
  currentTitle,
  currentArtist,
  onCloseWindow,
  onExpand,
}) => {
  const [showVolumeSlider, setShowVolumeSlider] = useState(false);

  const [draft, setDraft] = useState<number | null>(null);
  const [seek, setSeek] = useState<number | null>(null);
  const start = React.useRef<number | null>(null);
  const volumeBox = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (popup) window.electronAPI?.popupInteraction?.('menu', showVolumeSlider);
    if (!showVolumeSlider) return;
    const dismiss = (e: Event) => {
      if (!volumeBox.current?.contains(e.target as Node)) setShowVolumeSlider(false);
    };
    const leave = (e: MouseEvent) => {
      if (!e.relatedTarget && !e.buttons) setShowVolumeSlider(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('visibilitychange', dismiss);
    document.addEventListener('mouseout', leave);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('visibilitychange', dismiss);
      document.removeEventListener('mouseout', leave);
      if (popup) window.electronAPI?.popupInteraction?.('menu', false);
    };
  }, [showVolumeSlider, popup]);

  const displayArtist = currentArtist.startsWith('PRESS PLAY') ? 'PixelTunes' : currentArtist;
  const displayTitle = currentTitle === 'NOTHING PLAYING' ? 'Lo-Fi Chill Radio' : currentTitle;

  return (
    <div className="w-full h-full flex items-center justify-center select-none overflow-hidden" style={{ WebkitAppRegion: 'no-drag' as any }}>
      <div
        className="relative w-[358px] h-[98px] shrink-0 text-[#211a2b]"
        style={{ fontFamily: '"Pixelify Sans Variable", monospace', WebkitAppRegion: popup ? 'no-drag' : 'drag' }}
      >
        <CapsuleArt />
        {/* Top Floating Mini Actions: Settings, Expand to Full Window, Close */}
        <div
          className="absolute top-1 right-8 flex items-center gap-1.5 z-20 opacity-90 hover:opacity-100 focus-within:opacity-100 bg-[#e8bbc1] transition-opacity"
          style={{ WebkitAppRegion: 'no-drag' as any }}
        >
          {onOpenSettings && (
            <button
              type="button"
              onClick={(e) => {
                if (!popup) playClickSound();
                onOpenSettings(e.currentTarget);
              }}
              className="w-4 h-4 rounded-full bg-[#191244]/15 hover:bg-[#191244] hover:text-white flex items-center justify-center text-[7.5px] text-[#191244] cursor-pointer transition-colors"
              title="Settings"
            >
              ⚙
            </button>
          )}
          {onExpand && (
            <button
              type="button"
              onClick={() => {
                if (!popup) playClickSound();
                onExpand();
              }}
              className="w-4 h-4 rounded-full bg-[#191244]/15 hover:bg-[#191244] hover:text-white flex items-center justify-center text-[8px] text-[#191244] cursor-pointer transition-colors"
              title="Expand to Full Player Window"
            >
              ⤢
            </button>
          )}
          {onCloseWindow && (
            <button
              type="button"
              onClick={onCloseWindow}
              className="w-4 h-4 rounded-full bg-[#191244]/15 hover:bg-[#d81e35] hover:text-white flex items-center justify-center text-[7.5px] text-[#191244] cursor-pointer transition-colors"
              title={popup ? 'Hide Menu Bar Popover' : 'Close Window'}
            >
              ✕
            </button>
          )}
        </div>

        <span
          className="absolute left-[126px] top-[16px] w-[162px] truncate border-r-[3px] border-[#ae7983] pr-1 text-[14px] tracking-[-0.4px] font-medium leading-[25px]"
          title={`${displayArtist} / ${displayTitle}`}
        >
          {displayArtist} / {displayTitle}
        </span>
        <div className="app-no-drag absolute left-[123px] top-[42px] flex items-center gap-[8px]">
          {([
            ['previous', 'Previous Track', onPrevious],
            [isPlaying ? 'pause' : 'play', isPlaying ? 'Pause' : 'Play', onTogglePlay],
            ['next', 'Next Track', onNext],
          ] as const).map(([action, label, run], index) => (
            <button
              key={index}
              type="button"
              title={label}
              className={`hover:brightness-110 active:translate-y-px ${index === 1 ? 'w-[37px]' : 'w-[34px]'}`}
              onClick={() => { if (!popup) playClickSound(); run(); }}
            >
              <TransportIcon action={action} />
            </button>
          ))}
        </div>
        <div className="app-no-drag absolute left-[249px] top-[47px] w-[70px] text-center whitespace-nowrap text-[12px] font-medium leading-6 focus-within:outline">
          {formatTime(seek ?? progressMs)} / {formatTime(durationMs)}
          <input type="range" aria-label="Playback position" title="Click to skip 10s or drag to seek"
            min={0} max={durationMs} value={seek ?? progressMs} disabled={!durationMs}
            className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
            onPointerDown={e => {
              start.current = e.clientX;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onChange={e => {
              const target = Number(e.target.value);
              if (start.current === null) seekTo?.(target);
              else setSeek(target);
            }}
            onPointerUp={e => {
              if (start.current !== null && durationMs) {
                seekTo?.(Math.abs(e.clientX - start.current) < 3
                  ? Math.floor((progressMs + 10000) % durationMs) : Number(e.currentTarget.value));
              }
              start.current = null;
              setSeek(null);
            }}
            onPointerCancel={() => { start.current = null; setSeek(null); }}
          />
        </div>

        {/* Volume Icon & Popover */}
        <div ref={volumeBox} className="absolute right-[12px] top-[37px] app-no-drag">
          <button
            type="button"
            onClick={() => setShowVolumeSlider((prev) => !prev)}
            className="block w-[24px] p-[2px] hover:scale-110 active:scale-95 transition-transform cursor-pointer"
            title={`Volume: ${volume}%`}
          >
            <svg aria-hidden="true" viewBox="0 0 7 6" fill="currentColor" shapeRendering="crispEdges">
              <path d="M0 2h2V1h1V0h1v6H3V5H2V4H0z"/>
              {volume > 0 && <path d="M5 2h1v2H5z"/>}
              {volume >= 50 && <path d="M5 0h1v1H5zM6 1h1v4H6zM5 5h1v1H5z"/>}
              {!volume && <path d="M5 2h2v2H5z" fill="#a51d3d"/>}
            </svg>
          </button>

          {/* Floating Volume Slider on Click */}
          {showVolumeSlider && (
            <div
              className="absolute bottom-6 right-3 bg-[#fffdf5] border-2 border-[#191244] rounded-md p-1.5 shadow-pixel-sm z-30 flex items-center gap-1.5"
            >
              <input
                type="range"
                min="0"
                max="100"
                aria-label="Volume"
                value={draft ?? volume}
                onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDraft(volume); }}
                onChange={e => draft === null ? onVolumeChange(Number(e.target.value)) : setDraft(Number(e.target.value))}
                onPointerUp={e => {
                  onVolumeChange(Number(e.currentTarget.value));
                  setDraft(null);
                  if (!volumeBox.current?.contains(document.elementFromPoint(e.clientX, e.clientY))) setShowVolumeSlider(false);
                }}
                onPointerCancel={() => { setDraft(null); setShowVolumeSlider(false); }}
                className="w-16 h-1.5 accent-[#d81e35] cursor-pointer"
              />
              <span className="font-pixel text-[6.5px] font-bold text-[#191244] min-w-[20px]">
                {draft ?? volume}%
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default RetroCapsuleWidget;
