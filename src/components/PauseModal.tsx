import { DestructionStats, InputDevice } from '../game/types';
import { FullscreenIcon, GearIcon } from './GameHud';

interface PauseModalProps {
  destruction: DestructionStats;
  inputDevice: InputDevice;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  onResume: () => void;
  onOpenSettings: () => void;
  onReset: () => void;
  onTitle: () => void;
  onToggleFullscreen: () => void;
}

export function PauseModal({
  destruction,
  inputDevice,
  isFullscreen,
  fullscreenSupported,
  onResume,
  onOpenSettings,
  onReset,
  onTitle,
  onToggleFullscreen,
}: PauseModalProps) {
  const isXbox = inputDevice === 'xbox';
  return (
    <div
      className="fixed inset-0 z-30 bg-[#09080e]/65 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Game Paused"
    >
      <div className="w-full max-w-sm bg-[#141020] border-2 border-[#3d2f5e] p-6 pixel-box text-[#f6f1df]">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h2 className="font-pixel text-2xl text-[#ffd93b] tracking-wider">
            PAUSED
          </h2>
          {fullscreenSupported && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleFullscreen();
              }}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              title={isFullscreen ? 'Exit Fullscreen [F]' : 'Fullscreen [F]'}
              className={`pixel-btn flex items-center gap-1.5 px-2.5 py-1.5 border-2 font-pixel text-[10px] cursor-pointer touch-manipulation ${
                isFullscreen
                  ? 'bg-[#2a1d47] border-[#ffd93b] text-[#ffd93b]'
                  : 'bg-[#1e1730] hover:bg-[#2a2042] border-[#3d2f5e] text-[#f5efdc]'
              }`}
            >
              <FullscreenIcon active={isFullscreen} className="w-3.5 h-3.5" />
              <span>{isFullscreen ? 'EXIT' : 'FULL'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-4 gap-2 mb-6 bg-[#0d0a15] border border-[#2a2042] p-3 text-center">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9d92ba]">Total</div>
            <div className="font-pixel tabular-nums text-base text-[#ffd93b]">
              {Math.round(destruction.total)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9d92ba]">Builds</div>
            <div className="font-pixel tabular-nums text-base text-[#ffd93b]">
              {destruction.buildings}
              {destruction.totalBuildings > 0 ? `/${destruction.totalBuildings}` : ''}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9d92ba]">Poles</div>
            <div className="font-pixel tabular-nums text-base">{destruction.poles}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9d92ba]">Fences</div>
            <div className="font-pixel tabular-nums text-base">{destruction.fences}</div>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onResume();
            }}
            className="font-pixel pixel-btn bg-[#ffd93b] hover:bg-[#ffe56e] text-[#110d1b] font-bold text-sm py-3 border-2 border-[#09080e] cursor-pointer"
          >
            RESUME{isXbox ? ' [A]' : ''}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenSettings();
            }}
            className="font-pixel pixel-btn bg-[#271e3f] hover:bg-[#362a57] text-[#ffd93b] text-xs py-2.5 border-2 border-[#4c3a75] cursor-pointer flex items-center justify-center gap-2"
          >
            <GearIcon className="w-3.5 h-3.5" />
            <span>GRAPHICS SETTINGS</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onReset();
            }}
            className="font-pixel pixel-btn bg-[#231b37] hover:bg-[#31264c] text-[#f5efdc] text-sm py-2.5 border-2 border-[#3d2f5e] cursor-pointer"
          >
            RESET FARM{isXbox ? ' [X]' : ''}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.currentTarget.blur();
              onTitle();
            }}
            className="font-pixel pixel-btn bg-[#181326] hover:bg-[#251d3a] text-[#c7bddf] text-xs py-2.5 border-2 border-[#2d2344] cursor-pointer"
          >
            TITLE SCREEN{isXbox ? ' [Y]' : ''}
          </button>
        </div>
      </div>
    </div>
  );
}
