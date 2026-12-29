import { PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import { HudSnapshot, SkillId } from '../game/types';
import { BlackFlameIcon, CometIcon, MeteorIcon, SlashIcon } from './GameHud';

interface TouchControlsProps {
  hud: HudSnapshot;
  onMove: (axisX: number, axisY: number, sprint: boolean) => void;
  onTriggerSkill: (skill: SkillId) => void;
  onBreathHold: (held: boolean) => void;
}

const JOYSTICK_MAX_RADIUS = 36;
const JOYSTICK_DEADZONE = 0.14;
const JOYSTICK_RUN_THRESHOLD = 0.84;

export function TouchControls({
  hud,
  onMove,
  onTriggerSkill,
  onBreathHold,
}: TouchControlsProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const stickPointerId = useRef<number | null>(null);
  const breathPointerId = useRef<number | null>(null);

  const [knob, setKnob] = useState({ x: 0, y: 0, running: false, active: false });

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
    // Invert Y so dragging thumb up maps to +1 screen-up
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

  const handleBreathDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (breathPointerId.current !== null) return;
    breathPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    onBreathHold(true);
  };

  const handleBreathUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== breathPointerId.current) return;
    e.preventDefault();
    e.stopPropagation();
    breathPointerId.current = null;
    onBreathHold(false);
  };

  const fireTapSkill = (skill: SkillId) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    onTriggerSkill(skill);
  };

  const breathCharging = hud.breathCharging;
  const breathFiring = hud.breathFiring;
  const breathFull = breathCharging && hud.breathCharge >= 0.95;
  const breathPct = Math.round(Math.min(1, Math.max(0, hud.breathCharge)) * 100);
  const breathOnCd = !breathCharging && !breathFiring && hud.cooldowns.breath > 0.04;
  const breathCdPct = breathOnCd
    ? Math.min(100, (hud.cooldowns.breath / hud.maxCooldowns.breath) * 100)
    : 0;

  const renderSmallBtn = (
    skill: Exclude<SkillId, 'breath'>,
    label: string,
    remaining: number,
    max: number,
    icon: React.ReactNode,
    posClass: string,
  ) => {
    const onCd = remaining > 0.04;
    const pct = onCd ? Math.min(100, (remaining / max) * 100) : 0;
    return (
      <button
        type="button"
        tabIndex={-1}
        onPointerDown={fireTapSkill(skill)}
        aria-label={label}
        className={`absolute ${posClass} w-12 h-12 rounded-full overflow-hidden touch-none select-none flex flex-col items-center justify-center border-2 pixel-box cursor-pointer active:scale-95 transition-transform ${
          onCd
            ? 'bg-[#171224]/85 border-[#32274d] text-[#8d82a8]'
            : 'bg-[#1e1730]/90 border-[#ffd93b]/80 text-[#faf4e1]'
        }`}
      >
        {onCd && (
          <span
            className="absolute inset-x-0 bottom-0 bg-[#09080e]/75 pointer-events-none"
            style={{ height: `${pct}%` }}
          />
        )}
        <span className="relative z-10 flex items-center justify-center">
          {onCd ? (
            <span className="font-pixel tabular-nums text-[10px] text-[#ffd93b]">
              {remaining.toFixed(1)}
            </span>
          ) : (
            icon
          )}
        </span>
        {!onCd && (
          <span className="relative z-10 font-pixel text-[7px] leading-none mt-0.5 text-[#ffd93b]">
            {label}
          </span>
        )}
      </button>
    );
  };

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
          {/* Inner walk ring guide */}
          <span className="w-12 h-12 rounded-full border border-[#584a70]/45 pointer-events-none" />
          {/* Movable thumbstick knob */}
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

      {/* Right Thumb: Ergonomic Arc of 4 Action Buttons (Main Hold-to-Charge FLAME + 3 Tap Skills) */}
      <div className="pointer-events-auto touch-none relative w-[148px] h-[138px]">
        {/* Top-Right: Meteor Slam */}
        {renderSmallBtn(
          'slam',
          'SLAM',
          hud.cooldowns.slam,
          hud.maxCooldowns.slam,
          <MeteorIcon className="w-4 h-4" />,
          'top-0 right-1',
        )}
        {/* Upper-Left: Smoke Slash */}
        {renderSmallBtn(
          'slash',
          'SLASH',
          hud.cooldowns.slash,
          hud.maxCooldowns.slash,
          <SlashIcon className="w-4 h-4" />,
          'top-7 left-5',
        )}
        {/* Bottom-Left: Comet Dash */}
        {renderSmallBtn(
          'dash',
          'DASH',
          hud.cooldowns.dash,
          hud.maxCooldowns.dash,
          <CometIcon className="w-4 h-4" />,
          'bottom-1 left-0',
        )}

        {/* Primary Bottom-Right Hold-to-Charge Button: Black Flame Breath */}
        <button
          type="button"
          tabIndex={-1}
          onPointerDown={handleBreathDown}
          onPointerUp={handleBreathUp}
          onPointerCancel={handleBreathUp}
          onLostPointerCapture={handleBreathUp}
          aria-label="Hold Black Flame Breath"
          className={`absolute bottom-0 right-0 w-[72px] h-[72px] rounded-full overflow-hidden touch-none select-none flex flex-col items-center justify-center border-2 pixel-box cursor-pointer ${
            breathFull || breathFiring
              ? 'bg-[#2e2048] border-[#ffd93b] text-[#fff8d6] animate-pulse shadow-[0_0_14px_rgba(255,217,59,0.8)]'
              : breathCharging
                ? 'bg-[#261a40] border-[#a855f7] text-[#faf4e1]'
                : breathOnCd
                  ? 'bg-[#171224]/85 border-[#32274d] text-[#8d82a8]'
                  : 'bg-[#221938]/92 border-[#c084fc] text-[#faf4e1]'
          }`}
        >
          {/* Cooldown sweep */}
          {breathOnCd && (
            <span
              className="absolute inset-x-0 bottom-0 bg-[#09080e]/75 pointer-events-none"
              style={{ height: `${breathCdPct}%` }}
            />
          )}

          {/* Live vertical charge fill */}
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
  );
}
