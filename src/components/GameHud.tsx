import { ReactNode } from 'react';
import {
  BEAST_SLAM_STAGE2_COOLDOWN,
  BEAST_WING_DASH_COOLDOWN,
  HudSnapshot,
  SkillId,
} from '../game/types';

interface GameHudProps {
  hud: HudSnapshot;
  touchControlsEnabled: boolean;
  isFullscreen: boolean;
  fullscreenSupported: boolean;
  showFps: boolean;
  onTriggerSkill: (skill: SkillId) => void;
  onResetFarm: () => void;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onOpenSettings: () => void;
  onToggleTouchControls: () => void;
  onToggleFullscreen: () => void;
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
      {/* Swirling jagged black meteor with golden eye */}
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
      {/* Three parallel serrated dark smoke claw waves */}
      <path d="M3 19 L9 5 L12 6 L7 20 Z" fill="#2c2246" stroke="#09080e" strokeWidth="1.4" />
      <path d="M9 19 L15 4 L18 5 L13 20 Z" fill="#ffd93b" stroke="#09080e" strokeWidth="1.4" />
      <path d="M15 19 L20 6 L22 8 L18 20 Z" fill="#2c2246" stroke="#09080e" strokeWidth="1.4" />
    </svg>
  );
}

export function CometIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      {/* Elongated pointed jagged dark smoke spear with golden eye tip */}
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
      {/* Upper & lower snapping golden-white fangs */}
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
      {/* Pitch-black jagged flame with vivid violet rim & glowing core */}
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

export function GameHud({
  hud,
  touchControlsEnabled,
  isFullscreen,
  fullscreenSupported,
  showFps,
  onTriggerSkill,
  onResetFarm,
  onToggleMute,
  onTogglePause,
  onOpenSettings,
  onToggleTouchControls,
  onToggleFullscreen,
}: GameHudProps) {
  const isXbox = hud.inputDevice === 'xbox';
  const skills: Array<{
    id: SkillId;
    name: string;
    keyLabel: string;
    keyColor: string;
    remaining: number;
    max: number;
    icon: ReactNode;
  }> = [
    {
      id: 'slam',
      name: 'Meteor Slam',
      keyLabel: isXbox ? 'A' : 'SPACE',
      keyColor: isXbox ? '#52d96c' : '#ffd93b',
      remaining: hud.cooldowns.slam,
      max: hud.maxCooldowns.slam,
      icon: <MeteorIcon />,
    },
    {
      id: 'slash',
      name: 'Smoke Slash',
      keyLabel: isXbox ? 'X / RT' : 'E',
      keyColor: isXbox ? '#4db8ff' : '#ffd93b',
      remaining: hud.cooldowns.slash,
      max: hud.maxCooldowns.slash,
      icon: <SlashIcon />,
    },
    {
      id: 'dash',
      name: 'Comet Dash',
      keyLabel: isXbox ? 'B / RB' : 'RMB / K',
      keyColor: isXbox ? '#ff6b6b' : '#ffd93b',
      remaining: hud.cooldowns.dash,
      max: hud.maxCooldowns.dash,
      icon: <CometIcon />,
    },
    {
      id: 'bite',
      name: 'Bite',
      keyLabel: isXbox ? 'R3 TAP' : 'TAP LMB',
      keyColor: isXbox ? '#ffd93b' : '#ffd93b',
      remaining: hud.cooldowns.bite,
      max: hud.maxCooldowns.bite,
      icon: <BiteIcon />,
    },
    {
      id: 'breath',
      name: 'Black Flame',
      keyLabel: isXbox ? 'HOLD R3' : 'HOLD LMB',
      keyColor: isXbox ? '#c792ea' : '#c084fc',
      remaining: hud.cooldowns.breath,
      max: hud.maxCooldowns.breath,
      icon: <BlackFlameIcon />,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-2.5 sm:p-4"
      style={{
        paddingTop: 'max(0.625rem, env(safe-area-inset-top))',
        paddingBottom: 'max(0.625rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(0.625rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.625rem, env(safe-area-inset-right))',
      }}
    >
      {/* Top Perimeter Row: Destruction Counter + Optional FPS Badge (left) & Compact Utility Controls (right) */}
      <div className="flex items-start justify-between gap-1.5 sm:gap-4">
        <div className="flex flex-col items-start gap-1">
          {/* Destruction Counter */}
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

        {/* Top-Right Compact Utility Actions */}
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

          {/* Fullscreen Toggle (PC & Android) */}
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
              title={isFullscreen ? 'Exit Fullscreen [F]' : 'Fullscreen [F]'}
              className={`pixel-btn w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center border-2 cursor-pointer touch-manipulation ${
                isFullscreen
                  ? 'bg-[#2a1d47] border-[#ffd93b] text-[#ffd93b]'
                  : 'bg-[#191427]/94 hover:bg-[#271f3d] border-[#3a2d5a] text-[#f5efdc]'
              }`}
            >
              <FullscreenIcon active={isFullscreen} className="w-4 h-4" />
            </button>
          )}

          {/* Toggle Android / Touch Controls */}
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleTouchControls();
            }}
            aria-label={touchControlsEnabled ? 'Hide Android Touch Controls' : 'Show Android Touch Controls'}
            title="Toggle Android Touch Controls"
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
            onClick={(e) => {
              e.currentTarget.blur();
              onResetFarm();
            }}
            aria-label="Reset Farm"
            className="font-pixel pixel-btn bg-[#191427]/94 hover:bg-[#271f3d] text-[#f5efdc] text-[9px] sm:text-[10px] px-2 py-1.5 sm:px-2.5 sm:py-2 border-2 border-[#3a2d5a] cursor-pointer whitespace-nowrap touch-manipulation"
          >
            Reset{!touchControlsEnabled && (
              <span className="text-[#ffd93b] ml-1">{isXbox ? '[VIEW]' : '[R]'}</span>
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
            title="Mute [M]"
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

          {/* Graphics Settings Gear Button */}
          <button
            type="button"
            tabIndex={-1}
            data-testid="graphics-settings-button"
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              onOpenSettings();
            }}
            aria-label="Graphics Settings"
            title="Graphics Settings"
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
            title="Pause [P / Esc]"
            className="pixel-btn bg-[#191427]/94 hover:bg-[#271f3d] text-[#f5efdc] w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center border-2 border-[#3a2d5a] cursor-pointer touch-manipulation"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor">
              <rect x="6" y="5" width="4" height="14" />
              <rect x="14" y="5" width="4" height="14" />
            </svg>
          </button>
        </div>
      </div>

      {/* Bottom-Center Compact Pixel Skill Bar (hidden when Android touch controls are active) */}
      {!touchControlsEnabled && (
        <div className="flex flex-col items-center gap-1">
          <div className="pointer-events-auto flex items-stretch gap-1.5 bg-[#120e1c]/92 border-2 border-[#31264a] p-1.5 pixel-box">
            {skills.map((skill) => {
              const isBreath = skill.id === 'breath';
              const isSlam = skill.id === 'slam';
              const isDash = skill.id === 'dash';
              const breathCharging = isBreath && hud.breathCharging;
              const breathFiring = isBreath && hud.breathFiring;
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
              const fullCharge = (breathCharging && hud.breathCharge >= 0.95) || slamStage2Ready;
              const chargePct = isBreath
                ? Math.round(Math.min(1, Math.max(0, hud.breathCharge)) * 100)
                : isSlam
                  ? Math.round(Math.min(1, Math.max(0, hud.slamCharge)) * 100)
                  : 0;
              const onCd = !charging && !firing && !wingComboPrompt && skill.remaining > 0.04;
              const effectiveMax =
                isSlam && hud.slamStage === 2
                  ? Math.max(skill.max, BEAST_SLAM_STAGE2_COOLDOWN)
                  : isDash && hud.dashStage === 2
                    ? Math.max(skill.max, BEAST_WING_DASH_COOLDOWN)
                    : skill.max;
              const pct = onCd ? Math.min(100, (skill.remaining / effectiveMax) * 100) : 0;
              return (
                <button
                  key={skill.id}
                  type="button"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onTriggerSkill(skill.id);
                  }}
                  aria-label={`${skill.name} (${skill.keyLabel})`}
                  className={`relative overflow-hidden flex items-center gap-1.5 px-2 py-1 border-2 cursor-pointer transition-colors ${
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
                  {/* Cooldown sweep curtain */}
                  {onCd && (
                    <span
                      className="absolute inset-x-0 bottom-0 bg-[#09080e]/75 pointer-events-none"
                      style={{ height: `${pct}%` }}
                    />
                  )}

                  {/* Live Black Flame / Meteor Slam Stage 2 charge gauge fill */}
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
                        {skill.remaining.toFixed(1)}
                      </span>
                    ) : (
                      skill.icon
                    )}
                  </span>

                  <span className="relative z-10 flex flex-col items-start text-left leading-tight">
                    <span className="font-pixel text-[9px] whitespace-nowrap">
                      {skill.name}
                    </span>
                    <span
                      className="text-[8px] font-bold tracking-wider whitespace-nowrap"
                      style={{
                        color:
                          slamStage2Ready || slamStage2Active || wingComboPrompt || wingDashActive
                            ? '#ffd93b'
                            : fullCharge || firing
                              ? '#fff3b0'
                              : skill.keyColor,
                      }}
                    >
                      {isSlam
                        ? slamStage2Ready || slamStage2Active
                          ? 'STAGE 2'
                          : slamCharging
                            ? `${chargePct}%`
                            : skill.keyLabel
                        : isDash
                          ? wingComboPrompt
                            ? 'WING SKIM!'
                            : wingDashActive
                              ? 'STAGE 2'
                              : skill.keyLabel
                          : firing
                            ? 'FIRE!'
                            : fullCharge
                              ? 'MAX!'
                              : charging
                                ? `${chargePct}%`
                                : skill.keyLabel}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          <p
            className="text-[10px] font-semibold text-[#faf6e8] tracking-wide"
            style={{ textShadow: '0 1px 0 #09080e, 0 -1px 0 #09080e, 1px 0 0 #09080e, -1px 0 0 #09080e' }}
          >
            {isXbox
              ? 'LS Walk · Hold LT / LB / L3 Run · A Slam · X / RT Slash · B / RB Dash · Hold R3 Flame'
              : 'WASD Walk · Shift Run · Space Slam · E Slash · RMB / K Dash · Tap LMB Bite · Hold LMB Flame'}
          </p>
        </div>
      )}
    </div>
  );
}
