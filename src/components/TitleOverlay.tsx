import { InputDevice } from '../game/types';
import { FullscreenIcon } from './GameHud';

interface TitleOverlayProps {
  onStart: () => void;
  inputDevice: InputDevice;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  onToggleFullscreen: () => void;
}

export function TitleOverlay({
  onStart,
  inputDevice,
  isFullscreen,
  fullscreenSupported,
  onToggleFullscreen,
}: TitleOverlayProps) {
  const isXbox = inputDevice === 'xbox';
  return (
    <div
      className="fixed inset-0 z-20 pointer-events-none flex flex-col justify-between p-4 sm:p-10"
      style={{
        paddingTop: 'max(1rem, env(safe-area-inset-top))',
        paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(1rem, env(safe-area-inset-left))',
        paddingRight: 'max(1rem, env(safe-area-inset-right))',
      }}
    >
      {/* Top Row: Upper-left Title Lockup & Top-right Fullscreen Button */}
      <div className="flex items-start justify-between gap-3">
      <div className="max-w-md pointer-events-auto">
        <div className="inline-block bg-[#100d19]/92 border-2 border-[#2d2344] px-6 py-5 pixel-box">
          {/* Custom inline pixel-art SVG Title Emblem */}
          <svg
            viewBox="0 0 320 96"
            className="w-64 sm:w-80 h-auto block mb-3"
            role="img"
            aria-label="Smoke Beast"
          >
            {/* Jagged dark smoke dorsal crest */}
            <path
              d="M12 42 L26 20 L38 30 L56 12 L72 26 L94 8 L112 24 L138 14 L154 26 L180 12 L204 26 L232 16 L254 28 L280 14 L302 36 L308 60 L286 78 L24 78 L8 58 Z"
              fill="#191329"
              stroke="#3a2d5a"
              strokeWidth="3"
              shapeRendering="crispEdges"
            />
            <path
              d="M22 46 L38 30 L56 36 L82 22 L106 34 L140 24 L168 34 L208 24 L244 36 L278 26 L296 48 L282 70 L32 70 Z"
              fill="#0b0912"
              shapeRendering="crispEdges"
            />
            {/* Glowing golden-yellow Smoke Beast eyes */}
            <polygon points="118,32 146,38 134,46 116,40" fill="#ffd93b" />
            <polygon points="124,35 138,39 132,43 122,39" fill="#fff7b2" />
            <polygon points="202,32 174,38 186,46 204,40" fill="#ffd93b" />
            <polygon points="196,35 182,39 188,43 198,39" fill="#fff7b2" />

            {/* Crisp retro pixel display lettering */}
            <text
              x="160"
              y="72"
              textAnchor="middle"
              fill="#f8f2dc"
              stroke="#09080e"
              strokeWidth="5"
              paintOrder="stroke fill"
              style={{
                fontFamily: "'Silkscreen', monospace",
                fontSize: '27px',
                fontWeight: 700,
                letterSpacing: '2px',
              }}
            >
              SMOKE BEAST
            </text>
          </svg>

          <p className="text-sm text-[#d6cee8] leading-snug mb-5 max-w-xs">
            Rampage through a sunlit countryside farm as a living storm of pitch-black smoke.
          </p>

          <button
            type="button"
            data-start="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onStart();
            }}
            className="font-pixel pixel-btn bg-[#ffd93b] hover:bg-[#ffe56e] text-[#110d1b] font-bold text-sm sm:text-base tracking-wider px-7 py-3 border-2 border-[#09080e] cursor-pointer whitespace-nowrap"
          >
            PLAY NOW{isXbox ? ' [A]' : ''}
          </button>
        </div>
      </div>

        {fullscreenSupported && (
          <button
            type="button"
            tabIndex={-1}
            data-testid="title-fullscreen-toggle"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleFullscreen();
            }}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            title={isFullscreen ? 'Exit Fullscreen [F]' : 'Fullscreen [F]'}
            className={`pointer-events-auto pixel-btn flex items-center gap-1.5 px-2.5 py-2 border-2 font-pixel text-[10px] tracking-wider cursor-pointer touch-manipulation shrink-0 ${
              isFullscreen
                ? 'bg-[#2a1d47] border-[#ffd93b] text-[#ffd93b]'
                : 'bg-[#191427]/94 hover:bg-[#271f3d] border-[#3a2d5a] text-[#f5efdc]'
            }`}
          >
            <FullscreenIcon active={isFullscreen} className="w-4 h-4" />
            <span className="hidden sm:inline">
              {isFullscreen ? 'EXIT FULL' : 'FULLSCREEN'}
            </span>
          </button>
        )}
      </div>

      {/* Flat, borderless single-line control hint in the bottom safe margin */}
      <div className="flex justify-center">
        <p
          className="text-xs sm:text-sm font-semibold text-[#fdf9eb] tracking-wide text-center"
          style={{ textShadow: '0 2px 0 #0b0912, 0 -1px 0 #0b0912, 1px 0 0 #0b0912, -1px 0 0 #0b0912' }}
        >
          {isXbox
            ? 'LS Walk · LT / LB / L3 Run · A Slam · X / RT Slash · B / RB Dash · Hold R3 Black Flame'
            : 'WASD Walk · Shift Run · Space Slam · E Slash · RMB / K Dash · Tap LMB Bite · Hold LMB Black Flame'}
        </p>
      </div>
    </div>
  );
}
