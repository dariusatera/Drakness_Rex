import { PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';
import { InputConfig } from '../game/inputConfig';
import {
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
import { LockIcon, SkillGlyph } from './GameHud';

interface TouchControlsProps {
  hud: HudSnapshot;
  inputConfig: InputConfig;
  onMove: (axisX: number, axisY: number, sprint: boolean) => void;
  onSlotHold: (slotIndex: SlotIndex, held: boolean) => void;
  onSlotAim: (slotIndex: SlotIndex, axisX: number, axisY: number) => void;
  onTriggerAimedSlot: (slotIndex: SlotIndex, axisX: number, axisY: number) => void;
  onOpenSkillTree: () => void;
  onCameraOrbit?: (deltaYaw: number, deltaPitch: number) => void;
  onCameraZoom?: (scaleFactor: number) => void;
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

function safeSetPointerCapture(el: HTMLElement, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // Ignore browsers/emulators that reject pointer capture for synthetic pointers
  }
}

function computeDragAim(
  el: HTMLElement | null,
  clientX: number,
  clientY: number,
  maxRadius: number,
  scale = 1,
): AimDragState {
  if (!el) return { ...EMPTY_AIM, active: true };
  const safeScale = Math.max(0.5, scale);
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const dx = clientX - cx;
  const dy = clientY - cy;
  const dist = Math.hypot(dx, dy);
  const clamped = Math.min(dist, maxRadius);
  const angle = Math.atan2(dy, dx);
  const sx = dist > 0.5 ? Math.cos(angle) * clamped : 0;
  const sy = dist > 0.5 ? Math.sin(angle) * clamped : 0;
  // Convert screen-space px back to unscaled local px inside CSS scale(scale) container
  const x = sx / safeScale;
  const y = sy / safeScale;

  const normMag = clamped / maxRadius;
  if (normMag <= SKILL_AIM_DEADZONE || clamped < 0.5) {
    return { active: true, x, y, axisX: 0, axisY: 0 };
  }
  const scaled = (normMag - SKILL_AIM_DEADZONE) / (1 - SKILL_AIM_DEADZONE);
  return {
    active: true,
    x,
    y,
    axisX: (sx / clamped) * scaled,
    axisY: -(sy / clamped) * scaled,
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
  inputConfig,
  onMove,
  onSlotHold,
  onSlotAim,
  onTriggerAimedSlot,
  onOpenSkillTree,
  onCameraOrbit,
  onCameraZoom,
}: TouchControlsProps) {
  const padRef = useRef<HTMLDivElement | null>(null);
  const stickPointerId = useRef<number | null>(null);
  const camPointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const lastPinchDist = useRef<number | null>(null);

  const slotBtnRefs = useRef<Array<HTMLButtonElement | null>>([null, null, null, null, null]);
  const slotPointerIds = useRef<Array<number | null>>([null, null, null, null, null]);
  const slotAimRefs = useRef<Array<{ axisX: number; axisY: number }>>([
    { axisX: 0, axisY: 0 },
    { axisX: 0, axisY: 0 },
    { axisX: 0, axisY: 0 },
    { axisX: 0, axisY: 0 },
    { axisX: 0, axisY: 0 },
  ]);

  const [knob, setKnob] = useState({ x: 0, y: 0, running: false, active: false });
  const [slotDrags, setSlotDrags] = useState<AimDragState[]>([
    EMPTY_AIM,
    EMPTY_AIM,
    EMPTY_AIM,
    EMPTY_AIM,
    EMPTY_AIM,
  ]);

  const setSlotDrag = (slot: SlotIndex, state: AimDragState) => {
    setSlotDrags((prev) => {
      const next = [...prev];
      next[slot] = state;
      return next;
    });
  };

  // === LEFT ANALOG THUMBSTICK ===
  const updateStickFromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = padRef.current;
    if (!el) return;
    const safeScale = Math.max(0.5, inputConfig.touchLayout.scale);
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const maxStickR = JOYSTICK_MAX_RADIUS * safeScale;
    const clamped = Math.min(dist, maxStickR);
    const angle = Math.atan2(dy, dx);
    const sx = dist > 0.5 ? Math.cos(angle) * clamped : 0;
    const sy = dist > 0.5 ? Math.sin(angle) * clamped : 0;
    // Compensate CSS scale() so the knob matches the finger 1:1 instead of double-scaling
    const kx = sx / safeScale;
    const ky = sy / safeScale;

    const normMag = clamped / maxStickR;
    if (normMag <= JOYSTICK_DEADZONE) {
      setKnob({ x: kx, y: ky, running: false, active: true });
      onMove(0, 0, false);
      return;
    }

    const scaled = (normMag - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
    const axisX = (sx / clamped) * scaled;
    const axisY = -(sy / clamped) * scaled;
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
    safeSetPointerCapture(e.currentTarget, e.pointerId);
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

  const handleStickLostCapture = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPointerId.current) return;
    resetStick();
  };

  const handleCamDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (hud.cameraMode !== 'tpp') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    safeSetPointerCapture(e.currentTarget, e.pointerId);
    camPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (camPointers.current.size === 2) {
      const pts = Array.from(camPointers.current.values());
      lastPinchDist.current = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    }
  };

  const handleCamMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = camPointers.current.get(e.pointerId);
    if (!prev || hud.cameraMode !== 'tpp') return;
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      camPointers.current.delete(e.pointerId);
      if (camPointers.current.size < 2) lastPinchDist.current = null;
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    camPointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (camPointers.current.size === 1) {
      onCameraOrbit?.(dx * 0.0065, dy * 0.0045);
    } else if (camPointers.current.size >= 2) {
      const pts = Array.from(camPointers.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinchDist.current && lastPinchDist.current > 10 && dist > 10) {
        onCameraZoom?.(lastPinchDist.current / dist);
      }
      lastPinchDist.current = dist;
    }
  };

  const handleCamUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    camPointers.current.delete(e.pointerId);
    if (camPointers.current.size < 2) {
      lastPinchDist.current = null;
    }
  };

  // Clear stale camera orbit pointers when switching camera mode or leaving gameplay
  useEffect(() => {
    if (hud.cameraMode !== 'tpp' || hud.phase !== 'playing') {
      camPointers.current.clear();
      lastPinchDist.current = null;
    }
  }, [hud.cameraMode, hud.phase]);

  // Reset stick & held skill drag state if gameplay pauses or resets
  useEffect(() => {
    if (hud.phase !== 'playing') {
      stickPointerId.current = null;
      setKnob({ x: 0, y: 0, running: false, active: false });
      slotPointerIds.current = [null, null, null, null, null];
      slotAimRefs.current = [
        { axisX: 0, axisY: 0 },
        { axisX: 0, axisY: 0 },
        { axisX: 0, axisY: 0 },
        { axisX: 0, axisY: 0 },
        { axisX: 0, axisY: 0 },
      ];
      setSlotDrags([EMPTY_AIM, EMPTY_AIM, EMPTY_AIM, EMPTY_AIM, EMPTY_AIM]);
    }
  }, [hud.phase]);

  const layout = inputConfig.touchLayout;
  const unlocked = hud.unlockedSkills;

  return (
    <>
      {/* 1-Finger Orbit + 2-Finger Pinch Zoom Gesture Layer (BELOW TouchControls z-20 and GameHud z-25!) */}
      {hud.cameraMode === 'tpp' && (
        <div
          data-testid="tpp-touch-orbit-layer"
          aria-label="Camera Orbit and Zoom Gesture Area"
          onPointerDown={handleCamDown}
          onPointerMove={handleCamMove}
          onPointerUp={handleCamUp}
          onPointerCancel={handleCamUp}
          onLostPointerCapture={handleCamUp}
          className="fixed inset-0 z-[8] pointer-events-auto touch-none select-none"
        />
      )}

      <div
        data-testid="android-touch-controls"
        className="fixed inset-0 z-20 pointer-events-none overflow-hidden"
      >

      {/* Customizable Left Thumbstick */}
      <div
        style={{
          left: `${layout.joystick.xPct}%`,
          top: `${layout.joystick.yPct}%`,
          opacity: layout.opacity,
          transform: `translate(-50%, -50%) scale(${layout.scale})`,
        }}
        className="absolute pointer-events-auto touch-none flex flex-col items-center gap-1"
      >
        <div
          ref={padRef}
          onPointerDown={handleStickDown}
          onPointerMove={handleStickMove}
          onPointerUp={handleStickUp}
          onPointerCancel={handleStickUp}
          onLostPointerCapture={handleStickLostCapture}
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
          {knob.running ? 'RUN' : 'MOVE'}
        </span>
      </div>

      {/* Customizable 5 Dynamic Skill Buttons */}
      {SLOT_INDICES.map((slot) => {
        const pos = layout.slots[slot];
        const skillId = hud.equippedLoadout[slot];
        const def = skillId ? SKILL_REGISTRY_MAP.get(skillId) : undefined;
        const drag = slotDrags[slot];
        const btnSize = slot === 0 ? 70 : 54;

        if (!def) {
          return (
            <button
              key={slot}
              type="button"
              tabIndex={-1}
              data-testid={`touch-slot-${slot}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenSkillTree();
              }}
              style={{
                left: `${pos.xPct}%`,
                top: `${pos.yPct}%`,
                width: btnSize,
                height: btnSize,
                opacity: layout.opacity * 0.6,
                transform: `translate(-50%, -50%) scale(${layout.scale})`,
              }}
              aria-label={`Touch Slot ${slot + 1} Empty`}
              className="absolute pointer-events-auto rounded-full bg-[#120e1c]/75 border-2 border-[#2b2242] flex flex-col items-center justify-center text-[#6d628a] cursor-pointer"
            >
              <LockIcon className="w-4 h-4 text-[#6d628a]" />
              <span className="font-pixel text-[6px] mt-0.5">S{slot + 1}</span>
            </button>
          );
        }

        const isHoldSkill = def.id === 'bite' || def.id === 'meteor_slam';
        const isBite = def.id === 'bite';
        const isSlam = def.id === 'meteor_slam';
        const isDash = def.id === 'comet_dash';

        const breathCharging = isBite && unlocked.breath && hud.breathCharging;
        const breathFiring = isBite && unlocked.breath && hud.breathFiring;
        const breathFull = breathCharging && hud.breathCharge >= 0.95;
        const slamCharging = isSlam && hud.slamCharging;
        const slamStage2Ready = slamCharging && hud.slamCharge >= 0.95;
        const slamStage2Active =
          isSlam && hud.slamStage === 2 && (hud.action === 'leap_up' || hud.action === 'leap_slam');
        const wingComboPrompt = isDash && hud.wingComboReady;
        const wingDashActive = isDash && (hud.action === 'wing_dash' || hud.action === 'wing_skid');
        const charging = breathCharging || slamCharging;
        const firing = breathFiring || slamStage2Active || wingDashActive;
        const chargePct = isBite
          ? Math.round(Math.min(1, Math.max(0, hud.breathCharge)) * 100)
          : isSlam
            ? Math.round(Math.min(1, Math.max(0, hud.slamCharge)) * 100)
            : 0;

        const baseRemaining = hud.cooldowns[def.cooldownKey];
        const holdRemaining =
          isBite && unlocked.breath && def.holdCooldownKey ? hud.cooldowns[def.holdCooldownKey] : 0;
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
        const cdPct = onCd ? Math.min(100, (remaining / Math.max(0.1, maxCd)) * 100) : 0;

        const canShowAimRing =
          drag.active &&
          !onCd &&
          (isBite ? unlocked.breath : true);

        const onDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
          e.preventDefault();
          e.stopPropagation();
          if (slotPointerIds.current[slot] !== null) return;
          slotPointerIds.current[slot] = e.pointerId;
          safeSetPointerCapture(e.currentTarget, e.pointerId);
          slotAimRefs.current[slot] = { axisX: 0, axisY: 0 };
          setSlotDrag(slot, { ...EMPTY_AIM, active: true });
          if (isHoldSkill) {
            onSlotAim(slot, 0, 0);
            onSlotHold(slot, true);
          }
        };

        const onMoveBtn = (e: ReactPointerEvent<HTMLButtonElement>) => {
          if (e.pointerId !== slotPointerIds.current[slot]) return;
          e.preventDefault();
          e.stopPropagation();
          const next = computeDragAim(
            slotBtnRefs.current[slot],
            e.clientX,
            e.clientY,
            SKILL_AIM_MAX_RADIUS * layout.scale,
            layout.scale,
          );
          slotAimRefs.current[slot] = { axisX: next.axisX, axisY: next.axisY };
          setSlotDrag(slot, next);
          if (isHoldSkill && (!isBite || unlocked.breath)) {
            onSlotAim(slot, next.axisX, next.axisY);
          }
        };

        const finishBtn = (fire: boolean) => {
          if (slotPointerIds.current[slot] === null) return;
          slotPointerIds.current[slot] = null;
          const { axisX, axisY } = slotAimRefs.current[slot];
          slotAimRefs.current[slot] = { axisX: 0, axisY: 0 };
          setSlotDrag(slot, EMPTY_AIM);
          if (isHoldSkill) {
            onSlotHold(slot, false);
          } else if (fire) {
            onTriggerAimedSlot(slot, axisX, axisY);
          }
        };

        const onUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
          if (e.pointerId !== slotPointerIds.current[slot]) return;
          e.preventDefault();
          e.stopPropagation();
          finishBtn(true);
        };

        const onCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
          if (e.pointerId !== slotPointerIds.current[slot]) return;
          e.preventDefault();
          e.stopPropagation();
          finishBtn(false);
        };

        const iconKind: SkillIconKind =
          isBite && (breathCharging || breathFiring) ? 'flame' : def.icon;

        const label = isSlam
          ? slamStage2Ready || slamStage2Active
            ? 'STG 2'
            : slamCharging
              ? `${chargePct}%`
              : 'SLAM'
          : isDash
            ? wingComboPrompt
              ? 'WING!'
              : wingDashActive
                ? 'STG 2'
                : drag.active
                  ? 'AIM'
                  : 'DASH'
            : isBite
              ? breathFiring
                ? 'FIRE!'
                : breathFull
                  ? 'MAX!'
                  : breathCharging
                    ? `${chargePct}%`
                    : unlocked.breath
                      ? 'HOLD'
                      : 'BITE'
              : drag.active
                ? 'AIM'
                : def.shortLabel;

        return (
          <div
            key={slot}
            style={{
              left: `${pos.xPct}%`,
              top: `${pos.yPct}%`,
              width: btnSize,
              height: btnSize,
              opacity: layout.opacity,
              transform: `translate(-50%, -50%) scale(${layout.scale})`,
            }}
            className={`absolute pointer-events-auto flex items-center justify-center ${
              drag.active || charging ? 'z-30' : 'z-10'
            }`}
          >
            {canShowAimRing && (
              <AimRingOverlay
                drag={drag}
                sizePx={btnSize + 46}
                ringClass={
                  slamStage2Ready
                    ? 'bg-[#3c1b0c]/48 border-[#ff6a00]'
                    : breathFull
                      ? 'bg-[#2c1d4a]/52 border-[#ffd93b]'
                      : 'bg-[#1a1329]/48 border-[#c084fc]/85'
                }
                knobClass={
                  slamStage2Ready
                    ? 'bg-[#ff6a00] border-[#fff3b0]'
                    : 'bg-[#ffd93b] border-[#09080e]'
                }
              />
            )}

            <button
              ref={(el) => {
                slotBtnRefs.current[slot] = el;
              }}
              type="button"
              tabIndex={-1}
              data-testid={`touch-slot-${slot}`}
              onPointerDown={onDown}
              onPointerMove={onMoveBtn}
              onPointerUp={onUp}
              onPointerCancel={onCancel}
              onLostPointerCapture={onCancel}
              aria-label={`${def.name} (Touch Slot ${slot + 1})`}
              style={{ width: btnSize, height: btnSize }}
              className={`relative rounded-full overflow-hidden touch-none select-none flex flex-col items-center justify-center border-2 pixel-box cursor-pointer ${
                slamStage2Ready || slamStage2Active || wingComboPrompt || wingDashActive
                  ? 'bg-[#3c1d10] border-[#ff6a00] text-[#fff8d6] animate-pulse shadow-[0_0_14px_rgba(255,106,0,0.85)]'
                  : breathFull || breathFiring
                    ? 'bg-[#2e2048] border-[#ffd93b] text-[#fff8d6] animate-pulse shadow-[0_0_14px_rgba(255,217,59,0.8)]'
                    : charging
                      ? 'bg-[#261a40] border-[#a855f7] text-[#faf4e1]'
                      : onCd
                        ? 'bg-[#171224]/85 border-[#32274d] text-[#8d82a8]'
                        : 'bg-[#211a34]/92 border-[#ffd93b]/85 text-[#faf4e1]'
              }`}
            >
              {onCd && (
                <span
                  className="absolute inset-x-0 bottom-0 bg-[#09080e]/75 pointer-events-none"
                  style={{ height: `${cdPct}%` }}
                />
              )}
              {(charging || firing) && (
                <span
                  className="absolute inset-x-0 bottom-0 pointer-events-none"
                  style={{
                    height: `${firing ? 100 : chargePct}%`,
                    backgroundColor:
                      slamStage2Ready || slamStage2Active
                        ? 'rgba(255, 106, 0, 0.45)'
                        : 'rgba(168, 85, 247, 0.38)',
                  }}
                />
              )}
              <span className="relative z-10 flex items-center justify-center">
                {onCd ? (
                  <span className="font-pixel tabular-nums text-[10px] text-[#ffd93b]">
                    {remaining.toFixed(1)}
                  </span>
                ) : (
                  <SkillGlyph kind={iconKind} className={slot === 0 ? 'w-5 h-5' : 'w-4 h-4'} />
                )}
              </span>
              {!onCd && (
                <span
                  className="relative z-10 font-pixel text-[7px] leading-none mt-0.5"
                  style={{
                    color:
                      slamStage2Ready || slamStage2Active || wingComboPrompt || breathFull || breathFiring
                        ? '#fff3b0'
                        : '#ffd93b',
                  }}
                >
                  {label}
                </span>
              )}
            </button>
          </div>
        );
      })}
      </div>
    </>
  );
}
