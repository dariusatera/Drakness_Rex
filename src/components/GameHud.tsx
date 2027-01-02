import { ReactNode } from 'react';
import {
  formatPcCode,
  formatXboxButton,
  InputConfig,
  XBOX_BUTTON_COLORS,
} from '../game/inputConfig';
import {
  findSkillSlot,
  SKILL_REGISTRY_MAP,
  SkillIconKind,
  SLOT_INDICES,
  SlotIndex,
} from '../game/skillRegistry';
import {
  BEAST_SLAM_STAGE2_COOLDOWN,
  BEAST_WING_DASH_COOLDOWN,
  HudSnapshot,
} from '../game/types';

interface GameHudProps {
  hud: HudSnapshot;
  inputConfig: InputConfig;
  touchControlsEnabled: boolean;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  showFps: boolean;
  onTriggerSlot: (slotIndex: SlotIndex) => void;
  onResetFarm: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onOpenSettings: () => void;
  onOpenSkillTree: () => void;
  onToggleTouchControls: () => void;
  onToggleFullscreen: () => void;
  onToggleCameraMode: () => void;
}

export function LockIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="square"
      aria-hidden="true"
    >
      <rect x="5" y="11" width="14" height="10" rx="1" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export function GearIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3.4" />
      <path d="M12 2.5v2.6M12 18.9v2.6M4.9 4.9l1.9 1.9M17.2 17.2l1.9 1.9M2.5 12h2.6M18.9 12h2.6M4.9 19.1l1.9-1.9M17.2 6.8l1.9-1.9" />
    </svg>
  );
}

export function FullscreenIcon({
  active,
  className = 'w-4 h-4',
}: {
  active: boolean;
  className?: string;
}) {
  return active ? (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="square"
      aria-hidden="true"
    >
      <path d="M9 4v5H4" />
      <path d="M15 4v5h5" />
      <path d="M9 20v-5H4" />
      <path d="M15 20v-5h5" />
    </svg>
  ) : (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="square"
      aria-hidden="true"
    >
      <path d="M4 9V4h5" />
      <path d="M20 9V4h-5" />
      <path d="M4 15v5h5" />
      <path d="M20 15v5h-5" />
    </svg>
  );
}

export function MeteorIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M12 2 L15 6 L20 5 L18 10 L22 14 L17 16 L18 21 L12 19 L6 21 L7 16 L2 14 L6 10 L4 5 L9 6 Z"
        fill="#1a142a"
        stroke="#09080e"
        strokeWidth="1.8"
      />
      <polygon points="8,11 11.5,12.5 10,14.5 7.5,13" fill="#ffd93b" />
      <polygon points="16,11 12.5,12.5 14,14.5 16.5,13" fill="#ffd93b" />
      <path d="M5 22 L19 22" stroke="#ffd93b" strokeWidth="2" strokeLinecap="square" />
    </svg>
  );
}

export function SlashIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path d="M3 19 L9 5 L12 6 L7 20 Z" fill="#2c2246" stroke="#09080e" strokeWidth="1.4" />
      <path d="M9 19 L15 4 L18 5 L13 20 Z" fill="#ffd93b" stroke="#09080e" strokeWidth="1.4" />
      <path d="M15 19 L20 6 L22 8 L18 20 Z" fill="#2c2246" stroke="#09080e" strokeWidth="1.4" />
    </svg>
  );
}

export function CometIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M2 15 L8 10 L6 7 L14 8 L22 12 L14 16 L6 17 L9 14 Z"
        fill="#241b3c"
        stroke="#09080e"
        strokeWidth="1.6"
      />
      <polygon points="15,10.5 19.5,12 15,13.5" fill="#ffd93b" />
      <line x1="2" y1="19" x2="15" y2="19" stroke="#e4b86a" strokeWidth="2" />
    </svg>
  );
}

export function BiteIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M3 5 L7 11 L10 7 L12 12 L14 7 L17 11 L21 5 L18 3 L6 3 Z"
        fill="#fff3b0"
        stroke="#09080e"
        strokeWidth="1.2"
      />
      <path
        d="M3 19 L7 13 L10 17 L12 12 L14 17 L17 13 L21 19 L18 21 L6 21 Z"
        fill="#ffd93b"
        stroke="#09080e"
        strokeWidth="1.2"
      />
    </svg>
  );
}

export function BlackFlameIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M12 2 L14 7 L18 6 L17 11 L20 14 L17 20 L12 22 L7 20 L4 14 L7 11 L6 6 L10 7 Z"
        fill="#0a0710"
        stroke="#a855f7"
        strokeWidth="1.6"
      />
      <path
        d="M12 7 L14.5 12 L16.5 14 L14 19 L12 20 L10 19 L7.5 14 L9.5 12 Z"
        fill="#ffd93b"
      />
      <polygon points="12,12 14,15.5 12,18.5 10,15.5" fill="#fff3b0" />
    </svg>
  );
}

export function SkillGlyph({
  kind,
  className = 'w-4 h-4',
}: {
  kind: SkillIconKind;
  className?: string;
}): ReactNode {
  switch (kind) {
    case 'slam':
      return <MeteorIcon className={className} />;
    case 'slash':
      return <SlashIcon className={className} />;
    case 'dash':
      return <CometIcon className={className} />;
    case 'flame':
      return <BlackFlameIcon className={className} />;
    case 'bite':
    default:
      return <BiteIcon className={className} />;
  }
}

export function GameHud({
  hud,
  inputConfig,
  touchControlsEnabled,
  isFullscreen,
  fullscreenSupported,
  showFps,
  onTriggerSlot,
  onResetFarm,
  onToggleMute,
  onTogglePause,
  onOpenSettings,
  onOpenSkillTree,
  onToggleTouchControls,
  onToggleFullscreen,
  onToggleCameraMode,
}: GameHudProps) {
  const isXbox = hud.inputDevice === 'xbox';
  const isTouch = hud.inputDevice === 'touch';
  const isTpp = hud.cameraMode === 'tpp';
  const unlocked = hud.unlockedSkills;
  const camKeyLabel = formatPcCode(inputConfig.pc.cameraToggle);

  const treeKeyLabel = isXbox
    ? formatXboxButton(inputConfig.xbox.skillTree.primary)
    : formatPcCode(inputConfig.pc.skillTree.primary);

  const biteSlotIdx = findSkillSlot(hud.equippedLoadout, 'bite');
  const biteHint =
    biteSlotIdx !== -1
      ? isXbox
        ? formatXboxButton(inputConfig.xbox.slots[biteSlotIdx].primary)
        : formatPcCode(inputConfig.pc.slots[biteSlotIdx].primary)
      : '—';

  return (
    <div
      className="fixed inset-0 z-[25] pointer-events-none flex flex-col justify-between p-2.5 sm:p-4"
      style={{
        paddingTop: 'max(0.625rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.625rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(0.625rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.625rem, env(safe-area-inset-right))',
      }}
    >
      {/* Cataclysmic Aftershock Cinematic Letterbox & Molten Edge Pulse */}
      {hud.cataclysmCinematic > 0.01 && (
        <div aria-hidden="true" className="fixed inset-0 pointer-events-none z-[18]">
          <div
            className="absolute inset-0"
            style={{
              opacity: hud.cataclysmCinematic * 0.35,
              background:
                'radial-gradient(ellipse at center, rgba(255,140,36,0) 52%, rgba(255,106,0,0.42) 86%, rgba(16,8,24,0.78) 100%)',
            }}
          />
          <div
            className="absolute top-0 left-0 right-0 bg-[#09070f]/92 border-b border-[#ffd93b]/55"
            style={{ height: `${Math.round(hud.cataclysmCinematic * 30)}px` }}
          />
          <div
            className="absolute bottom-0 left-0 right-0 bg-[#09070f]/92 border-t border-[#ffd93b]/55"
            style={{ height: `${Math.round(hud.cataclysmCinematic * 30)}px` }}
          />
        </div>
      )}

      {/* Top Perimeter Row */}
      <div className="flex items-start justify-between gap-1.5 sm:gap-4">
        <div className="flex flex-col items-start gap-1">
          <div
            className="bg-[#120e1c]/90 border-2 border-[#31264a] px-2.5 py-1.5 sm:px-3.5 sm:py-2 pixel-box"
            data-testid="destruction-counter"
          >
            <div className="flex items-baseline gap-1.5 sm:gap-2">
              <span className="font-pixel text-[8px] sm:text-[10px] uppercase tracking-wider text-[#b9add4]">
                Destruction
              </span>
              <span
                className="font-pixel tabular-nums text-lg sm:text-2xl leading-none text-[#ffd93b]"
                style={{ textShadow: '0 2px 0 #09080e' }}
                data-testid="destruction-total"
              >
                {Math.round(hud.destruction.total)}
              </span>
              {hud.combo >= 3 && (
                <span className="font-pixel tabular-nums text-[10px] sm:text-[11px] text-[#c084fc]">
                  x{hud.combo}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1 sm:gap-1.5 text-[9px] sm:text-[10px] font-semibold text-[#c5badf] tabular-nums">
              <span className="text-[#ffd93b]">
                Structures {hud.destruction.buildings}
                {hud.destruction.totalBuildings > 0 ? `/${hud.destruction.totalBuildings}` : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span>Poles {hud.destruction.poles}</span>
              <span aria-hidden="true">·</span>
              <span>Fences {hud.destruction.fences}</span>
              <span aria-hidden="true">·</span>
              <span>Crops {hud.destruction.crops}</span>
            </div>
            {/* Level & XP Bar toward next Skill Point */}
            <div className="mt-1.5 flex items-center gap-1.5">
              <span className="font-pixel text-[8px] text-[#c084fc] whitespace-nowrap">
                LV {hud.skillTree.level}
              </span>
              <div className="flex-1 h-1.5 bg-[#090710] border border-[#3a2d5a] overflow-hidden min-w-[70px]">
                <div
                  className="h-full bg-gradient-to-r from-[#a855f7] to-[#ffd93b] transition-[width] duration-150"
                  style={{ width: `${Math.round(hud.skillTree.xpProgress * 100)}%` }}
                />
              </div>
              {hud.skillTree.availablePoints > 0 && (
                <span className="font-pixel text-[8px] text-[#ffd93b] animate-pulse whitespace-nowrap">
                  +{hud.skillTree.availablePoints} PT
                </span>
              )}
            </div>
          </div>

          {showFps && (
            <div
              data-testid="fps-badge"
              className="bg-[#120e1c]/90 border-2 border-[#31264a] px-2 py-0.5 pixel-box flex items-center gap-1.5"
            >
              <span
                className={`w-1.5 h-1.5 inline-block ${
                  hud.fps >= 50 ? 'bg-[#6ee777]' : hud.fps >= 30 ? 'bg-[#ffd93b]' : 'bg-[#ff6b6b]'
                }`}
                aria-hidden="true"
              />
              <span className="font-pixel tabular-nums text-[10px] text-[#f5efdc]">
                {hud.fps} FPS
              </span>
            </div>
          )}
        </div>

        {/* Top-Right Compact Utility Actions + TPP Helper Pill */}
        <div className="flex flex-col items-end gap-1.5 min-w-0">
        <div className="flex items-center gap-1 sm:gap-1.5 pointer-events-auto">
          {isXbox && (
            <div
              data-testid="xbox-badge"
              className="flex items-center gap-1 bg-[#121f16]/94 border-2 border-[#52d96c]/80 px-2 py-1.5 text-[#c8f7d1] font-pixel text-[9px] tracking-wider whitespace-nowrap"
            >
              <span className="w-1.5 h-1.5 bg-[#52d96c] inline-block" aria-hidden="true" />
              XBOX
            </div>
          )}

          {fullscreenSupported && (
            <button
              type="button"
              tabIndex={-1}
              data-testid="fullscreen-toggle"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleFullscreen();
              }}
              aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
              title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              className={`pixel-btn w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center border-2 cursor-pointer touch-manipulation ${
                isFullscreen
                  ? 'bg-[#2a1d47] border-[#ffd93b] text-[#ffd93b]'
                  : 'bg-[#191427]/94 hover:bg-[#271f3d] border-[#3a2d5a] text-[#f5efdc]'
              }`}
            >
              <FullscreenIcon active={isFullscreen} className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleTouchControls();
            }}
            aria-label={touchControlsEnabled ? 'Hide Touch Controls' : 'Show Touch Controls'}
            title="Toggle Touch Controls"
            className={`pixel-btn w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center border-2 cursor-pointer touch-manipulation ${
              touchControlsEnabled
                ? 'bg-[#2a1d47] border-[#a855f7] text-[#ffd93b]'
                : 'bg-[#191427]/94 hover:bg-[#271f3d] border-[#3a2d5a] text-[#f5efdc]'
            }`}
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.1">
              <rect x="6" y="2" width="12" height="20" rx="2" />
              <line x1="10" y1="18" x2="14" y2="18" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            data-testid="camera-mode-toggle"
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              onToggleCameraMode();
            }}
            aria-label={isTpp ? 'Switch to Isometric Camera' : 'Switch to 360 TPP Camera'}
            title={`Toggle Camera Mode [${camKeyLabel}]`}
            className={`font-pixel pixel-btn text-[9px] sm:text-[10px] px-2 py-1.5 sm:px-2.5 sm:py-2 border-2 cursor-pointer whitespace-nowrap touch-manipulation ${
              isTpp
                ? 'bg-[#173042] hover:bg-[#20425a] border-[#38bdf8] text-[#bfe9ff]'
                : 'bg-[#191427]/94 hover:bg-[#271f3d] border-[#3a2d5a] text-[#f5efdc]'
            }`}
          >
            {isTpp ? 'TPP 360°' : 'ISO'}
            {!touchControlsEnabled && (
              <span className="text-[#ffd93b] ml-1">[{camKeyLabel}]</span>
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            data-testid="skill-tree-button"
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              onOpenSkillTree();
            }}
            aria-label="Open Passive Skill Tree"
            title={`Passive Skill Tree [${treeKeyLabel}]`}
            className={`relative font-pixel pixel-btn text-[9px] sm:text-[10px] px-2 py-1.5 sm:px-2.5 sm:py-2 border-2 cursor-pointer whitespace-nowrap touch-manipulation ${
              hud.skillTree.availablePoints > 0
                ? 'bg-[#36260d] hover:bg-[#4a3412] border-[#ffd93b] text-[#ffd93b] shadow-[0_0_12px_rgba(255,217,59,0.65)] animate-pulse'
                : 'bg-[#191427]/94 hover:bg-[#271f3d] border-[#3a2d5a] text-[#f5efdc]'
            }`}
          >
            Tree
            {!touchControlsEnabled && (
              <span className="text-[#c084fc] ml-1">[{treeKeyLabel}]</span>
            )}
            {hud.skillTree.availablePoints > 0 && (
              <span className="ml-1 px-1 py-0.5 bg-[#ffd93b] text-[#09080e] text-[8px] leading-none">
                +{hud.skillTree.availablePoints}
              </span>
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onResetFarm();
            }}
            aria-label="Reset Farm"
            className="font-pixel pixel-btn bg-[#191427]/94 hover:bg-[#271f3d] text-[#f5efdc] text-[9px] sm:text-[10px] px-2 py-1.5 sm:px-2.5 sm:py-2 border-2 border-[#3a2d5a] cursor-pointer whitespace-nowrap touch-manipulation"
          >
            Reset{!touchControlsEnabled && !isXbox && (
              <span className="text-[#ffd93b] ml-1">
                [{formatPcCode(inputConfig.pc.resetFarm)}]
              </span>
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            aria-label={hud.muted ? 'Unmute Sound' : 'Mute Sound'}
            title={`Mute [${formatPcCode(inputConfig.pc.mute)}]`}
            className="pixel-btn bg-[#191427]/94 hover:bg-[#271f3d] text-[#f5efdc] w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center border-2 border-[#3a2d5a] cursor-pointer touch-manipulation"
          >
            {hud.muted ? (
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <line x1="22" y1="9" x2="16" y2="15" />
                <line x1="16" y1="9" x2="22" y2="15" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                <path d="M19 5a9.5 9.5 0 0 1 0 14" />
              </svg>
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            data-testid="graphics-settings-button"
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              onOpenSettings();
            }}
            aria-label="Settings (Graphics & Controls)"
            title="Settings (Graphics & Controls)"
            className="pixel-btn bg-[#191427]/94 hover:bg-[#271f3d] text-[#ffd93b] w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center border-2 border-[#3a2d5a] cursor-pointer touch-manipulation"
          >
            <GearIcon className="w-4 h-4" />
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onTogglePause();
            }}
            aria-label="Pause Game"
            title="Pause"
            className="pixel-btn bg-[#191427]/94 hover:bg-[#271f3d] text-[#f5efdc] w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center border-2 border-[#3a2d5a] cursor-pointer touch-manipulation"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor">
              <rect x="6" y="5" width="4" height="14" />
              <rect x="14" y="5" width="4" height="14" />
            </svg>
          </button>
        </div>

        {isTpp && !hud.pointerLocked && !touchControlsEnabled && (
          <div className="pointer-events-none hidden md:flex flex-wrap items-center justify-end gap-x-1.5 gap-y-0.5 bg-[#120e1c]/88 border border-[#38bdf8]/70 px-2.5 py-1 text-[8px] lg:text-[9px] font-pixel text-[#bfe9ff] tracking-wide max-w-full">
            <span>TPP 360°</span>
            <span className="text-[#ffd93b]">·</span>
            <span>Click to lock mouse</span>
            <span className="text-[#ffd93b]">·</span>
            <span>MMB/Alt orbit</span>
            <span className="text-[#ffd93b]">·</span>
            <span>Scroll Zoom</span>
            <span className="text-[#ffd93b]">·</span>
            <span>[{camKeyLabel}] Iso</span>
          </div>
        )}
        </div>
      </div>

      {/* Bottom-Center Dynamic 5-Slot Active Loadout Bar */}
      {!touchControlsEnabled && (
        <div className="flex flex-col items-center gap-1">
          <div
            data-testid="hud-skill-bar"
            className="pointer-events-auto flex items-stretch gap-1.5 bg-[#120e1c]/92 border-2 border-[#31264a] p-1.5 pixel-box"
          >
            {SLOT_INDICES.map((slotIdx) => {
              const skillId = hud.equippedLoadout[slotIdx];
              const def = skillId ? SKILL_REGISTRY_MAP.get(skillId) : undefined;
              const pcCode = inputConfig.pc.slots[slotIdx].primary;
              const xboxBtn = inputConfig.xbox.slots[slotIdx].primary;
              const keyLabel = isTouch
                ? `S${slotIdx + 1}`
                : isXbox
                  ? formatXboxButton(xboxBtn)
                  : formatPcCode(pcCode);
              const keyColor = isXbox ? XBOX_BUTTON_COLORS[xboxBtn] : '#ffd93b';

              if (!def) {
                return (
                  <button
                    key={slotIdx}
                    type="button"
                    tabIndex={-1}
                    data-testid={`skill-slot-${slotIdx}`}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onOpenSkillTree();
                    }}
                    aria-label={`Slot ${slotIdx + 1} Empty — Open Skill Tree`}
                    className="relative flex items-center gap-1.5 px-2 py-1 border-2 bg-[#120e1c]/75 border-[#29203d] hover:border-[#38bdf8]/60 text-[#6d628a] opacity-75 cursor-pointer min-w-[96px]"
                  >
                    <span className="flex items-center justify-center w-6 h-6 bg-[#0a0710] border border-[#2a2042] shrink-0">
                      <LockIcon className="w-3.5 h-3.5 text-[#5f547a]" />
                    </span>
                    <span className="flex flex-col items-start text-left leading-tight">
                      <span className="font-pixel text-[8px] whitespace-nowrap">
                        SLOT {slotIdx + 1}
                      </span>
                      <span className="text-[8px] font-bold tracking-wider whitespace-nowrap text-[#7c7199]">
                        {keyLabel} · EMPTY
                      </span>
                    </span>
                  </button>
                );
              }

              const isBite = def.id === 'bite';
              const isSlam = def.id === 'meteor_slam';
              const isDash = def.id === 'comet_dash';

              const breathCharging = isBite && unlocked.breath && hud.breathCharging;
              const breathFiring = isBite && unlocked.breath && hud.breathFiring;
              const slamCharging = isSlam && hud.slamCharging;
              const slamStage2Ready = slamCharging && hud.slamCharge >= 0.95;
              const slamStage2Active =
                isSlam &&
                hud.slamStage === 2 &&
                (hud.action === 'leap_up' || hud.action === 'leap_slam');
              const wingComboPrompt = isDash && hud.wingComboReady;
              const wingDashActive =
                isDash && (hud.action === 'wing_dash' || hud.action === 'wing_skid');
              const charging = breathCharging || slamCharging;
              const firing = breathFiring || slamStage2Active || wingDashActive;
              const fullCharge =
                (breathCharging && hud.breathCharge >= 0.95) || slamStage2Ready;
              const chargePct = isBite
                ? Math.round(Math.min(1, Math.max(0, hud.breathCharge)) * 100)
                : isSlam
                  ? Math.round(Math.min(1, Math.max(0, hud.slamCharge)) * 100)
                  : 0;

              const baseRemaining = hud.cooldowns[def.cooldownKey];
              const holdRemaining =
                isBite && unlocked.breath && def.holdCooldownKey
                  ? hud.cooldowns[def.holdCooldownKey]
                  : 0;
              const showingHoldCd = isBite && holdRemaining > baseRemaining;
              const remaining = showingHoldCd ? holdRemaining : baseRemaining;
              const maxCd = showingHoldCd && def.holdCooldownKey
                ? hud.maxCooldowns[def.holdCooldownKey]
                : isSlam && hud.slamStage === 2
                  ? Math.max(hud.maxCooldowns.slam, BEAST_SLAM_STAGE2_COOLDOWN)
                  : isDash && hud.dashStage === 2
                    ? Math.max(hud.maxCooldowns.dash, BEAST_WING_DASH_COOLDOWN)
                    : hud.maxCooldowns[def.cooldownKey];

              const onCd = !charging && !firing && !wingComboPrompt && remaining > 0.04;
              const pct = onCd ? Math.min(100, (remaining / Math.max(0.1, maxCd)) * 100) : 0;

              const displayLabel = isBite && unlocked.breath ? 'Bite / Flame' : def.shortLabel;
              const iconKind: SkillIconKind =
                isBite && (breathCharging || breathFiring) ? 'flame' : def.icon;

              const subText = isSlam
                ? slamStage2Ready || slamStage2Active
                  ? 'STAGE 2'
                  : slamCharging
                    ? `${chargePct}%`
                    : unlocked.slamStage2
                      ? `${keyLabel} / HOLD`
                      : keyLabel
                : isDash
                  ? wingComboPrompt
                    ? 'WING SKIM!'
                    : wingDashActive
                      ? 'STAGE 2'
                      : keyLabel
                  : isBite && unlocked.breath
                    ? breathFiring
                      ? 'FIRE!'
                      : fullCharge
                        ? 'MAX!'
                        : breathCharging
                          ? `${chargePct}%`
                          : `${keyLabel} / HOLD`
                    : keyLabel;

              return (
                <button
                  key={slotIdx}
                  type="button"
                  tabIndex={-1}
                  data-testid={`skill-slot-${slotIdx}`}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onTriggerSlot(slotIdx);
                  }}
                  aria-label={`${def.name} (${keyLabel})`}
                  className={`relative overflow-hidden flex items-center gap-1.5 px-2 py-1 border-2 cursor-pointer transition-colors min-w-[96px] ${
                    slamStage2Ready || slamStage2Active || wingComboPrompt || wingDashActive
                      ? 'bg-[#3c1d10] border-[#ff6a00] text-[#fff8d6] animate-pulse shadow-[0_0_12px_rgba(255,106,0,0.85)]'
                      : slamCharging
                        ? 'bg-[#2c1918] border-[#ffd93b] text-[#faf4e1]'
                        : fullCharge || firing
                          ? 'bg-[#2e2048] border-[#ffd93b] text-[#fff8d6] animate-pulse shadow-[0_0_10px_rgba(255,217,59,0.75)]'
                          : charging
                            ? 'bg-[#251a3d] border-[#a855f7] text-[#faf4e1]'
                            : onCd
                              ? 'bg-[#1a1528] border-[#29203d] text-[#8d82a8]'
                              : 'bg-[#211a34] hover:bg-[#2d2448] border-[#ffd93b]/75 text-[#faf4e1]'
                  }`}
                >
                  {onCd && (
                    <span
                      className="absolute inset-x-0 bottom-0 bg-[#09080e]/75 pointer-events-none"
                      style={{ height: `${pct}%` }}
                    />
                  )}

                  {(charging || firing) && (
                    <>
                      <span
                        className="absolute inset-y-0 left-0 pointer-events-none"
                        style={{
                          width: `${firing ? 100 : chargePct}%`,
                          backgroundColor: isSlam
                            ? slamStage2Ready || slamStage2Active
                              ? 'rgba(255, 106, 0, 0.42)'
                              : 'rgba(255, 184, 46, 0.30)'
                            : 'rgba(168, 85, 247, 0.30)',
                        }}
                      />
                      <span className="absolute inset-x-0 bottom-0 h-1 bg-[#09080e]/85 pointer-events-none">
                        <span
                          className="block h-full transition-[width] duration-75"
                          style={{
                            width: `${firing ? 100 : chargePct}%`,
                            backgroundColor: isSlam
                              ? slamStage2Ready || slamStage2Active
                                ? '#ff6a00'
                                : '#ffd93b'
                              : fullCharge || firing
                                ? '#fff3b0'
                                : '#ffd93b',
                          }}
                        />
                      </span>
                    </>
                  )}

                  <span className="relative z-10 flex items-center justify-center w-6 h-6 bg-[#0e0b16] border border-[#3a2d5a] shrink-0">
                    {onCd ? (
                      <span className="font-pixel tabular-nums text-[9px] text-[#ffd93b]">
                        {remaining.toFixed(1)}
                      </span>
                    ) : (
                      <SkillGlyph kind={iconKind} className="w-4 h-4" />
                    )}
                  </span>

                  <span className="relative z-10 flex flex-col items-start text-left leading-tight">
                    <span className="font-pixel text-[9px] whitespace-nowrap">
                      {displayLabel}
                    </span>
                    <span
                      className="text-[8px] font-bold tracking-wider whitespace-nowrap"
                      style={{
                        color:
                          slamStage2Ready || slamStage2Active || wingComboPrompt || wingDashActive
                            ? '#ffd93b'
                            : fullCharge || firing
                              ? '#fff3b0'
                              : keyColor,
                      }}
                    >
                      {subText}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <p
            className="text-[10px] font-semibold text-[#faf6e8] tracking-wide"
            style={{
              textShadow: '0 1px 0 #09080e, 0 -1px 0 #09080e, 1px 0 0 #09080e, -1px 0 0 #09080e',
            }}
          >
            {isXbox
              ? `LS Move · ${formatXboxButton(inputConfig.xbox.sprint)} Run · ${biteHint} Bite · ${treeKeyLabel} Skill Web`
              : `${formatPcCode(inputConfig.pc.moveUp)}${formatPcCode(inputConfig.pc.moveLeft)}${formatPcCode(inputConfig.pc.moveDown)}${formatPcCode(inputConfig.pc.moveRight)} Move · ${formatPcCode(inputConfig.pc.sprint)} Run · ${biteHint} Bite · ${treeKeyLabel} Skill Web`}
          </p>
        </div>
      )}
    </div>
  );
}
