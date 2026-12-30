import { PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import {
  BEAST_SLAM_STAGE2_COOLDOWN,
  BEAST_WING_DASH_COOLDOWN,
  HudSnapshot,
} from '../game/types';
import { BlackFlameIcon, CometIcon, MeteorIcon, SlashIcon } from './GameHud';

interface TouchControlsProps {
  hud: HudSnapshot;
  onMove: (axisX: number, axisY: number, sprint: boolean) => void;
  onAimedSkill: (skill: 'slash' | 'dash', axisX: number, axisY: number) => void;
  onBreathHold: (held: boolean) => void;
  onBreathAim: (axisX: number, axisY: number) => void;
  onSlamHold: (held: boolean) => void;
  onSlamAim: (axisX: number, axisY: number) => void;
}

interface AimDragState {
  active: boolean;
  x: number;
  y: number;
  axisX: number;
  axisY: number;
}

const EMPTY_AIM: AimDragState = { active: false, x: 0, y: 0, axisX: 0, axisY: 0 };

const JOYSTICK_MAX_RADIUS = 36;
const JOYSTICK_DEADZONE = 0.14;
const JOYSTICK_RUN_THRESHOLD = 0.84;
const SKILL_AIM_MAX_RADIUS = 50;
const SKILL_AIM_DEADZONE = 0.12;

function computeDragAim(
  el: HTMLElement | null,
  clientX: number,
  clientY: number,
  maxRadius: number,
): AimDragState {
  if (!el) return { ...EMPTY_AIM, active: true };
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = clientX - cx;
  const dy = clientY - cy;
  const dist = Math.hypot(dx, dy);
  const clamped = Math.min(dist, maxRadius);
  const angle = Math.atan2(dy, dx);
  const x = dist > 0.5 ? Math.cos(angle) * clamped : 0;
  const y = dist > 0.5 ? Math.sin(angle) * clamped : 0;

  const normMag = clamped / maxRadius;
  if (normMag <= SKILL_AIM_DEADZONE || clamped < 0.5) {
    return { active: true, x, y, axisX: 0, axisY: 0 };
  }
  const scaled = (normMag - SKILL_AIM_DEADZONE) / (1 - SKILL_AIM_DEADZONE);
  return {
    active: true,
    x,
    y,
    axisX: (x / clamped) * scaled,
    axisY: -(y / clamped) * scaled, // Invert Y so dragging thumb up aims screen-up
  };
}

function AimRingOverlay({
  drag,
  ringClass,
  knobClass,
  sizePx = 104,
}: {
  drag: AimDragState;
  ringClass: string;
  knobClass: string;
  sizePx?: number;
}) {
  const hasDir = Math.hypot(drag.axisX, drag.axisY) > 0.05;
  const angleDeg = (Math.atan2(drag.y, drag.x) * 180) / Math.PI;
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute rounded-full border-2 flex items-center justify-center transition-colors ${ringClass}`}
      style={{ width: sizePx, height: sizePx }}
    >
      {/* Crisp directional pointer arrow when thumb is dragged off center */}
      {hasDir && (
        <span
          className="pointer-events-none absolute left-1/2 top-1/2 origin-left h-1 rounded-full bg-[#fff3b0]/85"
          style={{
            width: Math.min(sizePx * 0.44, Math.hypot(drag.x, drag.y)),
            transform: `translateY(-50%) rotate(${angleDeg}deg)`,
          }}
        />
      )}
      <span
        className={`w-5 h-5 rounded-full border-2 ${knobClass}`}
        style={{
          transform: `translate3d(${drag.x}px, ${drag.y}px, 0)`,
        }}
      />
    </div>
  );
}

export function TouchControls({
  hud,
  onMove,
  onAimedSkill,
  onBreathHold,
  onBreathAim,
  onSlamHold,
  onSlamAim,
}: TouchControlsProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const slamBtnRef = useRef<HTMLButtonElement | null>(null);
  const slashBtnRef = useRef<HTMLButtonElement | null>(null);
  const dashBtnRef = useRef<HTMLButtonElement | null>(null);
  const breathBtnRef = useRef<HTMLButtonElement | null>(null);

  const stickPointerId = useRef<number | null>(null);
  const slamPointerId = useRef<number | null>(null);
  const slashPointerId = useRef<number | null>(null);
  const dashPointerId = useRef<number | null>(null);
  const breathPointerId = useRef<number | null>(null);

  // Latest drag aim refs so release reads exact final drag vector without stale closure
  const slashAimRef = useRef({ axisX: 0, axisY: 0 });
  const dashAimRef = useRef({ axisX: 0, axisY: 0 });

  const [knob, setKnob] = useState({ x: 0, y: 0, running: false, active: false });
  const [slamDrag, setSlamDrag] = useState<AimDragState>(EMPTY_AIM);
  const [slashDrag, setSlashDrag] = useState<AimDragState>(EMPTY_AIM);
  const [dashDrag, setDashDrag] = useState<AimDragState>(EMPTY_AIM);
  const [breathDrag, setBreathDrag] = useState<AimDragState>(EMPTY_AIM);

  // === LEFT ANALOG THUMBSTICK (WALK + PUSH RUN) ===
  const updateStickFromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, JOYSTICK_MAX_RADIUS);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0.5 ? Math.cos(angle) * clamped : 0;
    const ky = dist > 0.5 ? Math.sin(angle) * clamped : 0;

    const normMag = clamped / JOYSTICK_MAX_RADIUS;
    if (normMag <= JOYSTICK_DEADZONE) {
      setKnob({ x: kx, y: ky, running: false, active: true });
      onMove(0, 0, false);
      return;
    }

    const scaled = (normMag - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
    const axisX = (kx / clamped) * scaled;
    const axisY = -(ky / clamped) * scaled;
    const running = normMag >= JOYSTICK_RUN_THRESHOLD;

    setKnob({ x: kx, y: ky, running, active: true });
    onMove(axisX, axisY, running);
  };

  const resetStick = () => {
    stickPointerId.current = null;
    setKnob({ x: 0, y: 0, running: false, active: false });
    onMove(0, 0, false);
  };

  const handleStickDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (stickPointerId.current !== null) return;
    stickPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateStickFromEvent(e);
  };

  const handleStickMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    updateStickFromEvent(e);
  };

  const handleStickUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    resetStick();
  };

  // === METEOR SLAM (TAP STAGE 1 / HOLD + DRAG-AIM STAGE 2) ===
  const resetSlamHold = () => {
    if (slamPointerId.current === null) return;
    slamPointerId.current = null;
    setSlamDrag(EMPTY_AIM);
    onSlamHold(false);
  };

  const handleSlamDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (slamPointerId.current !== null) return;
    slamPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSlamDrag({ ...EMPTY_AIM, active: true });
    onSlamAim(0, 0);
    onSlamHold(true);
  };

  const handleSlamMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== slamPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    const next = computeDragAim(slamBtnRef.current, e.clientX, e.clientY, SKILL_AIM_MAX_RADIUS);
    setSlamDrag(next);
    onSlamAim(next.axisX, next.axisY);
  };

  const handleSlamUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== slamPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    resetSlamHold();
  };

  // === SMOKE SLASH (TAP OR HOLD + DRAG-AIM 360°) ===
  const finishSlashDrag = (fire: boolean) => {
    if (slashPointerId.current === null) return;
    slashPointerId.current = null;
    const { axisX, axisY } = slashAimRef.current;
    slashAimRef.current = { axisX: 0, axisY: 0 };
    setSlashDrag(EMPTY_AIM);
    if (fire) {
      onAimedSkill('slash', axisX, axisY);
    }
  };

  const handleSlashDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (slashPointerId.current !== null) return;
    slashPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    slashAimRef.current = { axisX: 0, axisY: 0 };
    setSlashDrag({ ...EMPTY_AIM, active: true });
  };

  const handleSlashMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== slashPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    const next = computeDragAim(slashBtnRef.current, e.clientX, e.clientY, SKILL_AIM_MAX_RADIUS);
    slashAimRef.current = { axisX: next.axisX, axisY: next.axisY };
    setSlashDrag(next);
  };

  const handleSlashUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== slashPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    finishSlashDrag(true);
  };

  const handleSlashCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== slashPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    finishSlashDrag(false);
  };

  // === COMET DASH (TAP OR HOLD + DRAG-AIM 360°) ===
  const finishDashDrag = (fire: boolean) => {
    if (dashPointerId.current === null) return;
    dashPointerId.current = null;
    const { axisX, axisY } = dashAimRef.current;
    dashAimRef.current = { axisX: 0, axisY: 0 };
    setDashDrag(EMPTY_AIM);
    if (fire) {
      onAimedSkill('dash', axisX, axisY);
    }
  };

  const handleDashDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (dashPointerId.current !== null) return;
    dashPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    dashAimRef.current = { axisX: 0, axisY: 0 };
    setDashDrag({ ...EMPTY_AIM, active: true });
  };

  const handleDashMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== dashPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    const next = computeDragAim(dashBtnRef.current, e.clientX, e.clientY, SKILL_AIM_MAX_RADIUS);
    dashAimRef.current = { axisX: next.axisX, axisY: next.axisY };
    setDashDrag(next);
  };

  const handleDashUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== dashPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    finishDashDrag(true);
  };

  const handleDashCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== dashPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    finishDashDrag(false);
  };

  // === FEROCIOUS BITE (TAP / FLICK-AIM) + BLACK FLAME BREATH (HOLD + DRAG-AIM 360°) ===
  const resetBreathHold = () => {
    if (breathPointerId.current === null) return;
    breathPointerId.current = null;
    setBreathDrag(EMPTY_AIM);
    onBreathHold(false);
  };

  const handleBreathDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (breathPointerId.current !== null) return;
    breathPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setBreathDrag({ ...EMPTY_AIM, active: true });
    onBreathAim(0, 0);
    onBreathHold(true);
  };

  const handleBreathMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== breathPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    const next = computeDragAim(breathBtnRef.current, e.clientX, e.clientY, SKILL_AIM_MAX_RADIUS + 4);
    setBreathDrag(next);
    onBreathAim(next.axisX, next.axisY);
  };

  const handleBreathUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== breathPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    resetBreathHold();
  };

  // Live cooldown & charge visual states
  const breathCharging = hud.breathCharging;
  const breathFiring = hud.breathFiring;
  const breathFull = breathCharging && hud.breathCharge >= 0.95;
  const breathPct = Math.round(Math.min(1, Math.max(0, hud.breathCharge)) * 100);
  const breathOnCd = !breathCharging && !breathFiring && hud.cooldowns.breath > 0.04;
  const breathCdPct = breathOnCd
    ? Math.min(100, (hud.cooldowns.breath / hud.maxCooldowns.breath) * 100)
    : 0;

  const slamCharging = hud.slamCharging;
  const slamStage2Ready = slamCharging && hud.slamCharge >= 0.95;
  const slamStage2Active =
    hud.slamStage === 2 && (hud.action === 'leap_up' || hud.action === 'leap_slam');
  const slamPct = Math.round(Math.min(1, Math.max(0, hud.slamCharge)) * 100);
  const slamOnCd = !slamCharging && !slamStage2Active && hud.cooldowns.slam > 0.04;
  const slamMaxCd =
    hud.slamStage === 2
      ? Math.max(hud.maxCooldowns.slam, BEAST_SLAM_STAGE2_COOLDOWN)
      : hud.maxCooldowns.slam;
  const slamCdPct = slamOnCd ? Math.min(100, (hud.cooldowns.slam / slamMaxCd) * 100) : 0;

  const slashOnCd = hud.cooldowns.slash > 0.04;
  const slashCdPct = slashOnCd
    ? Math.min(100, (hud.cooldowns.slash / hud.maxCooldowns.slash) * 100)
    : 0;

  const wingComboPrompt = hud.wingComboReady;
  const wingDashActive = hud.action === 'wing_dash' || hud.action === 'wing_skid';
  const dashOnCd = !wingComboPrompt && !wingDashActive && hud.cooldowns.dash > 0.04;
  const dashMaxCd =
    hud.dashStage === 2
      ? Math.max(hud.maxCooldowns.dash, BEAST_WING_DASH_COOLDOWN)
      : hud.maxCooldowns.dash;
  const dashCdPct = dashOnCd
    ? Math.min(100, (hud.cooldowns.dash / dashMaxCd) * 100)
    : 0;

  return (
    <div
      data-testid="android-touch-controls"
      className="fixed inset-x-0 bottom-0 z-20 pointer-events-none flex items-end justify-between px-4 pb-4 sm:px-6 sm:pb-6"
      style={{
        paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(1rem, env(safe-area-inset-left))',
        paddingRight: 'max(1rem, env(safe-area-inset-right))',
      }}
    >
      {/* Left Thumb: Virtual 360° Analog Joystick (Walk + Push Outer Ring to Run) */}
      <div className="pointer-events-auto touch-none flex flex-col items-center gap-1">
        <div
          ref={padRef}
          onPointerDown={handleStickDown}
          onPointerMove={handleStickMove}
          onPointerUp={handleStickUp}
          onPointerCancel={handleStickUp}
          onLostPointerCapture={resetStick}
          role="slider"
          aria-label="Virtual Movement Joystick"
          aria-valuenow={Math.round(Math.hypot(knob.x, knob.y))}
          className={`relative w-[108px] h-[108px] rounded-full border-2 flex items-center justify-center touch-none select-none transition-colors ${
            knob.running
              ? 'bg-[#241b3c]/75 border-[#ffd93b] shadow-[0_0_12px_rgba(255,217,59,0.45)]'
              : knob.active
                ? 'bg-[#171226]/75 border-[#a855f7]/80'
                : 'bg-[#120e1c]/62 border-[#3b2f59]/85'
          }`}
        >
          <span className="w-12 h-12 rounded-full border border-[#584a70]/45 pointer-events-none" />
          <span
            className={`absolute w-10 h-10 rounded-full border-2 pointer-events-none transition-colors ${
              knob.running
                ? 'bg-[#ffd93b]/90 border-[#09080e]'
                : 'bg-[#2a2042]/92 border-[#c084fc]/85'
            }`}
            style={{
              transform: `translate3d(${knob.x}px, ${knob.y}px, 0)`,
            }}
          />
        </div>
        <span
          className="font-pixel text-[8px] tracking-wider text-[#faf6e8]"
          style={{ textShadow: '0 1px 0 #09080e, 0 -1px 0 #09080e' }}
        >
          {knob.running ? 'RUN' : 'WALK / PUSH RUN'}
        </span>
      </div>

      {/* Right Thumb: All 4 Skill Buttons Support Hold + 360° Drag-to-Aim! */}
      <div className="pointer-events-auto touch-none relative w-[160px] h-[150px] mr-1 mb-1">
        {/* Top-Right: Meteor Slam (Tap Stage 1, Hold + Drag to Aim Stage 2!) */}
        <div
          className={`absolute top-0 right-1 w-[54px] h-[54px] flex items-center justify-center ${
            slamDrag.active || slamCharging ? 'z-30' : 'z-10'
          }`}
        >
          {(slamCharging || slamDrag.active) && !slamOnCd && (
            <AimRingOverlay
              drag={slamDrag}
              sizePx={108}
              ringClass={
                slamStage2Ready
                  ? 'bg-[#3c1b0c]/48 border-[#ff6a00] shadow-[0_0_14px_rgba(255,106,0,0.65)]'
                  : 'bg-[#1a1329]/48 border-[#ffd93b]/85'
              }
              knobClass={
                slamStage2Ready
                  ? 'bg-[#ff6a00] border-[#fff3b0]'
                  : 'bg-[#ffd93b] border-[#09080e]'
              }
            />
          )}

          <button
            ref={slamBtnRef}
            type="button"
            tabIndex={-1}
            data-testid="touch-slam-btn"
            onPointerDown={handleSlamDown}
            onPointerMove={handleSlamMove}
            onPointerUp={handleSlamUp}
            onPointerCancel={handleSlamUp}
            onLostPointerCapture={resetSlamHold}
            aria-label="Meteor Slam (Tap Stage 1, Hold and Drag to Aim Stage 2)"
            className={`relative w-[54px] h-[54px] rounded-full overflow-hidden touch-none select-none flex flex-col items-center justify-center border-2 pixel-box cursor-pointer ${
              slamStage2Ready || slamStage2Active
                ? 'bg-[#3c1d10] border-[#ff6a00] text-[#fff8d6] animate-pulse shadow-[0_0_14px_rgba(255,106,0,0.85)]'
                : slamCharging
                  ? 'bg-[#2c1918] border-[#ffd93b] text-[#faf4e1]'
                  : slamOnCd
                    ? 'bg-[#171224]/85 border-[#32274d] text-[#8d82a8]'
                    : 'bg-[#1e1730]/90 border-[#ffd93b]/85 text-[#faf4e1]'
            }`}
          >
            {slamOnCd && (
              <span
                className="absolute inset-x-0 bottom-0 bg-[#09080e]/75 pointer-events-none"
                style={{ height: `${slamCdPct}%` }}
              />
            )}
            {(slamCharging || slamStage2Active) && (
              <span
                className="absolute inset-x-0 bottom-0 pointer-events-none"
                style={{
                  height: `${slamStage2Active ? 100 : slamPct}%`,
                  backgroundColor:
                    slamStage2Ready || slamStage2Active
                      ? 'rgba(255, 106, 0, 0.45)'
                      : 'rgba(255, 184, 46, 0.35)',
                }}
              />
            )}
            <span className="relative z-10 flex items-center justify-center">
              {slamOnCd ? (
                <span className="font-pixel tabular-nums text-[10px] text-[#ffd93b]">
                  {hud.cooldowns.slam.toFixed(1)}
                </span>
              ) : (
                <MeteorIcon className="w-4 h-4" />
              )}
            </span>
            {!slamOnCd && (
              <span
                className="relative z-10 font-pixel text-[7px] leading-none mt-0.5"
                style={{
                  color: slamStage2Ready || slamStage2Active ? '#fff3b0' : '#ffd93b',
                }}
              >
                {slamStage2Ready || slamStage2Active
                  ? 'STG 2'
                  : slamCharging
                    ? `${slamPct}%`
                    : 'SLAM'}
              </span>
            )}
          </button>
        </div>

        {/* Upper-Left: Smoke Slash (Tap or Hold + Drag to Aim 360°) */}
        <div
          className={`absolute top-8 left-5 w-12 h-12 flex items-center justify-center ${
            slashDrag.active ? 'z-30' : 'z-10'
          }`}
        >
          {slashDrag.active && !slashOnCd && (
            <AimRingOverlay
              drag={slashDrag}
              sizePx={100}
              ringClass="bg-[#211538]/50 border-[#c084fc] shadow-[0_0_12px_rgba(192,132,252,0.55)]"
              knobClass="bg-[#c084fc] border-[#fff3b0]"
            />
          )}

          <button
            ref={slashBtnRef}
            type="button"
            tabIndex={-1}
            data-testid="touch-slash-btn"
            onPointerDown={handleSlashDown}
            onPointerMove={handleSlashMove}
            onPointerUp={handleSlashUp}
            onPointerCancel={handleSlashCancel}
            onLostPointerCapture={() => finishSlashDrag(false)}
            aria-label="Smoke Slash (Tap or Hold and Drag to Aim)"
            className={`relative w-12 h-12 rounded-full overflow-hidden touch-none select-none flex flex-col items-center justify-center border-2 pixel-box cursor-pointer ${
              slashDrag.active && !slashOnCd
                ? 'bg-[#2a1c47] border-[#c084fc] text-[#fff8d6]'
                : slashOnCd
                  ? 'bg-[#171224]/85 border-[#32274d] text-[#8d82a8]'
                  : 'bg-[#1e1730]/90 border-[#ffd93b]/80 text-[#faf4e1]'
            }`}
          >
            {slashOnCd && (
              <span
                className="absolute inset-x-0 bottom-0 bg-[#09080e]/75 pointer-events-none"
                style={{ height: `${slashCdPct}%` }}
              />
            )}
            <span className="relative z-10 flex items-center justify-center">
              {slashOnCd ? (
                <span className="font-pixel tabular-nums text-[10px] text-[#ffd93b]">
                  {hud.cooldowns.slash.toFixed(1)}
                </span>
              ) : (
                <SlashIcon className="w-4 h-4" />
              )}
            </span>
            {!slashOnCd && (
              <span className="relative z-10 font-pixel text-[7px] leading-none mt-0.5 text-[#ffd93b]">
                {slashDrag.active ? 'AIM' : 'SLASH'}
              </span>
            )}
          </button>
        </div>

        {/* Bottom-Left: Comet Dash (Tap or Hold + Drag to Aim 360°) */}
        <div
          className={`absolute bottom-1 left-0 w-12 h-12 flex items-center justify-center ${
            dashDrag.active ? 'z-30' : 'z-10'
          }`}
        >
          {dashDrag.active && !dashOnCd && (
            <AimRingOverlay
              drag={dashDrag}
              sizePx={100}
              ringClass="bg-[#34161e]/50 border-[#ff7a59] shadow-[0_0_12px_rgba(255,122,89,0.55)]"
              knobClass="bg-[#ffd93b] border-[#ff6b6b]"
            />
          )}

          <button
            ref={dashBtnRef}
            type="button"
            tabIndex={-1}
            data-testid="touch-dash-btn"
            onPointerDown={handleDashDown}
            onPointerMove={handleDashMove}
            onPointerUp={handleDashUp}
            onPointerCancel={handleDashCancel}
            onLostPointerCapture={() => finishDashDrag(false)}
            aria-label="Comet Dash (Tap or Hold and Drag to Aim)"
            className={`relative w-12 h-12 rounded-full overflow-hidden touch-none select-none flex flex-col items-center justify-center border-2 pixel-box cursor-pointer ${
              wingComboPrompt || wingDashActive
                ? 'bg-[#3c1d10] border-[#ff6a00] text-[#fff8d6] animate-pulse shadow-[0_0_14px_rgba(255,106,0,0.85)]'
                : dashDrag.active && !dashOnCd
                  ? 'bg-[#361b26] border-[#ff7a59] text-[#fff8d6]'
                  : dashOnCd
                    ? 'bg-[#171224]/85 border-[#32274d] text-[#8d82a8]'
                    : 'bg-[#1e1730]/90 border-[#ffd93b]/80 text-[#faf4e1]'
            }`}
          >
            {dashOnCd && (
              <span
                className="absolute inset-x-0 bottom-0 bg-[#09080e]/75 pointer-events-none"
                style={{ height: `${dashCdPct}%` }}
              />
            )}
            <span className="relative z-10 flex items-center justify-center">
              {dashOnCd ? (
                <span className="font-pixel tabular-nums text-[10px] text-[#ffd93b]">
                  {hud.cooldowns.dash.toFixed(1)}
                </span>
              ) : (
                <CometIcon className="w-4 h-4" />
              )}
            </span>
            {!dashOnCd && (
              <span
                className="relative z-10 font-pixel text-[7px] leading-none mt-0.5"
                style={{ color: wingComboPrompt || wingDashActive ? '#fff3b0' : '#ffd93b' }}
              >
                {wingComboPrompt ? 'WING!' : wingDashActive ? 'STG 2' : dashDrag.active ? 'AIM' : 'DASH'}
              </span>
            )}
          </button>
        </div>

        {/* Primary Bottom-Right: Tap/Flick = Ferocious Bite, Hold + Drag = Aim Black Flame Breath! */}
        <div
          className={`absolute bottom-0 right-0 w-[72px] h-[72px] flex items-center justify-center ${
            breathDrag.active || breathCharging ? 'z-30' : 'z-10'
          }`}
        >
          {(breathDrag.active || breathCharging) && !breathOnCd && (
            <AimRingOverlay
              drag={breathDrag}
              sizePx={116}
              ringClass={
                breathFull
                  ? 'bg-[#2c1d4a]/52 border-[#ffd93b] shadow-[0_0_16px_rgba(255,217,59,0.65)]'
                  : 'bg-[#201438]/48 border-[#a855f7]/85'
              }
              knobClass={
                breathFull
                  ? 'bg-[#fff3b0] border-[#a855f7]'
                  : 'bg-[#c084fc] border-[#09080e]'
              }
            />
          )}

          <button
            ref={breathBtnRef}
            type="button"
            tabIndex={-1}
            data-testid="touch-breath-btn"
            onPointerDown={handleBreathDown}
            onPointerMove={handleBreathMove}
            onPointerUp={handleBreathUp}
            onPointerCancel={handleBreathUp}
            onLostPointerCapture={resetBreathHold}
            aria-label="Tap Bite or Hold and Drag to Aim Black Flame Breath"
            className={`relative w-[72px] h-[72px] rounded-full overflow-hidden touch-none select-none flex flex-col items-center justify-center border-2 pixel-box cursor-pointer ${
              breathFull || breathFiring
                ? 'bg-[#2e2048] border-[#ffd93b] text-[#fff8d6] animate-pulse shadow-[0_0_14px_rgba(255,217,59,0.8)]'
                : breathCharging
                  ? 'bg-[#261a40] border-[#a855f7] text-[#faf4e1]'
                  : breathOnCd
                    ? 'bg-[#171224]/85 border-[#32274d] text-[#8d82a8]'
                    : 'bg-[#221938]/92 border-[#c084fc] text-[#faf4e1]'
            }`}
          >
            {breathOnCd && (
              <span
                className="absolute inset-x-0 bottom-0 bg-[#09080e]/75 pointer-events-none"
                style={{ height: `${breathCdPct}%` }}
              />
            )}
            {(breathCharging || breathFiring) && (
              <span
                className="absolute inset-x-0 bottom-0 pointer-events-none"
                style={{
                  height: `${breathFiring ? 100 : breathPct}%`,
                  backgroundColor:
                    breathFull || breathFiring
                      ? 'rgba(255, 217, 59, 0.35)'
                      : 'rgba(168, 85, 247, 0.38)',
                }}
              />
            )}
            <span className="relative z-10 flex items-center justify-center">
              {breathOnCd ? (
                <span className="font-pixel tabular-nums text-xs text-[#ffd93b]">
                  {hud.cooldowns.breath.toFixed(1)}
                </span>
              ) : (
                <BlackFlameIcon className="w-5 h-5" />
              )}
            </span>
            <span
              className="relative z-10 font-pixel text-[8px] leading-none mt-0.5"
              style={{ color: breathFull || breathFiring ? '#fff3b0' : '#ffd93b' }}
            >
              {breathFiring
                ? 'FIRE!'
                : breathFull
                  ? 'MAX!'
                  : breathCharging
                    ? `${breathPct}%`
                    : 'BITE/HOLD'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
