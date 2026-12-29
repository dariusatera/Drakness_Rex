import { DestructionStats, InputDevice } from '../game/types';

interface PauseModalProps {
  destruction: DestructionStats;
  inputDevice: InputDevice;
  onResume: () => void;
  onReset: () => void;
  onTitle: () => void;
}

export function PauseModal({
  destruction,
  inputDevice,
  onResume,
  onReset,
  onTitle,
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
        <h2 className="font-pixel text-2xl text-[#ffd93b] tracking-wider mb-4">
          PAUSED
        </h2>

        <div className="grid grid-cols-3 gap-2 mb-6 bg-[#0d0a15] border border-[#2a2042] p-3 text-center">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9d92ba]">Total</div>
            <div className="font-pixel tabular-nums text-lg text-[#ffd93b]">
              {Math.round(destruction.total)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9d92ba]">Poles</div>
            <div className="font-pixel tabular-nums text-lg">{destruction.poles}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#9d92ba]">Fences</div>
            <div className="font-pixel tabular-nums text-lg">{destruction.fences}</div>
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
