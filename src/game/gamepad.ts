import {
  INDEX_TO_XBOX_BUTTON,
  XBOX_BUTTON_TO_INDEX,
  XboxBindings,
  XboxButtonId,
} from './inputConfig';
import { ACTIVE_SLOT_COUNT } from './skillRegistry';

export type RumblePreset =
  | 'step_walk'
  | 'step_run'
  | 'wood'
  | 'bite'
  | 'slash'
  | 'pole'
  | 'dash'
  | 'slam'
  | 'breath_charge'
  | 'breath_fire';

export interface RumbleSpec {
  duration: number;
  strong: number;
  weak: number;
  priority: number;
}

export const RUMBLE_PRESETS: Record<RumblePreset, RumbleSpec> = {
  step_walk: { duration: 55, strong: 0.16, weak: 0.04, priority: 1 },
  step_run: { duration: 75, strong: 0.28, weak: 0.1, priority: 1 },
  wood: { duration: 65, strong: 0.22, weak: 0.3, priority: 2 },
  breath_charge: { duration: 90, strong: 0.22, weak: 0.32, priority: 2 },
  bite: { duration: 95, strong: 0.45, weak: 0.55, priority: 3 },
  slash: { duration: 110, strong: 0.35, weak: 0.45, priority: 3 },
  pole: { duration: 180, strong: 0.55, weak: 0.72, priority: 4 },
  dash: { duration: 240, strong: 0.62, weak: 0.42, priority: 4 },
  breath_fire: { duration: 300, strong: 0.78, weak: 0.65, priority: 5 },
  slam: { duration: 360, strong: 0.95, weak: 0.65, priority: 5 },
};

export interface GamepadButtonLike {
  pressed: boolean;
  value: number;
}

export interface GamepadHapticActuatorLike {
  playEffect?: (
    type: 'dual-rumble',
    params: {
      startDelay: number;
      duration: number;
      weakMagnitude: number;
      strongMagnitude: number;
    },
  ) => Promise<unknown>;
}

export interface GamepadLike {
  id: string;
  index: number;
  connected: boolean;
  mapping: string;
  axes: ReadonlyArray<number>;
  buttons: ReadonlyArray<GamepadButtonLike>;
  vibrationActuator?: GamepadHapticActuatorLike | null;
}

export interface GamepadFrameState {
  connected: boolean;
  anyActivity: boolean;
  moveAxisX: number;
  moveAxisY: number;
  aimAxisX: number;
  aimAxisY: number;
  hasAim: boolean;
  sprint: boolean;
  slam: boolean;
  slash: boolean;
  dash: boolean;
  breathHold: boolean;
  confirm: boolean;
  cancel: boolean;
  pause: boolean;
  reset: boolean;
  xButton: boolean;
  yButton: boolean;
  buttonsPressed: Record<XboxButtonId, boolean>;
  buttonsJustPressed: Record<XboxButtonId, boolean>;
  buttonsJustReleased: Record<XboxButtonId, boolean>;
  firstJustPressed: XboxButtonId | null;
}

const LEFT_STICK_DEADZONE = 0.18;
const RIGHT_STICK_DEADZONE = 0.35;
const LT_THRESHOLD = 0.25;
const RT_THRESHOLD = 0.35;
const RAW_TRIGGER_THRESHOLD = 0.5;

function createEmptyButtonMap(): Record<XboxButtonId, boolean> {
  return {
    A: false,
    B: false,
    X: false,
    Y: false,
    LB: false,
    RB: false,
    LT: false,
    RT: false,
    VIEW: false,
    MENU: false,
    L3: false,
    R3: false,
    DPAD_UP: false,
    DPAD_DOWN: false,
    DPAD_LEFT: false,
    DPAD_RIGHT: false,
  };
}

/**
 * Applies a radial deadzone and rescales magnitude smoothly into [0, 1]
 * while inverting browser Y-down into screen-up (+Y).
 */
export function applyRadialDeadzone(
  rawX: number,
  rawYDown: number,
  deadzone: number,
): { x: number; y: number; mag: number } {
  const x = Number.isFinite(rawX) ? rawX : 0;
  const y = Number.isFinite(rawYDown) ? -rawYDown : 0;
  const rawMag = Math.hypot(x, y);
  if (rawMag <= deadzone || deadzone >= 0.99) {
    return { x: 0, y: 0, mag: 0 };
  }
  const scaledMag = Math.min(1, (rawMag - deadzone) / (1 - deadzone));
  const inv = scaledMag / rawMag;
  return {
    x: x * inv,
    y: y * inv,
    mag: scaledMag,
  };
}

/**
 * Selects the best connected gamepad, preferring standard-mapped Xbox/XInput controllers.
 */
export function pickActiveGamepad(
  gamepads: ReadonlyArray<GamepadLike | null | undefined> | null | undefined,
): GamepadLike | null {
  if (!gamepads) return null;
  let fallback: GamepadLike | null = null;
  for (const gp of gamepads) {
    if (!gp || !gp.connected) continue;
    if (gp.mapping === 'standard' || /xbox|xinput|045e/i.test(gp.id)) {
      return gp;
    }
    if (!fallback) fallback = gp;
  }
  return fallback;
}

function emptyGamepadFrame(connected = false): GamepadFrameState {
  return {
    connected,
    anyActivity: false,
    moveAxisX: 0,
    moveAxisY: 0,
    aimAxisX: 0,
    aimAxisY: 0,
    hasAim: false,
    sprint: false,
    slam: false,
    slash: false,
    dash: false,
    breathHold: false,
    confirm: false,
    cancel: false,
    pause: false,
    reset: false,
    xButton: false,
    yButton: false,
    buttonsPressed: createEmptyButtonMap(),
    buttonsJustPressed: createEmptyButtonMap(),
    buttonsJustReleased: createEmptyButtonMap(),
    firstJustPressed: null,
  };
}

/**
 * Stateful Xbox Controller (Standard Gamepad API) reader with radial deadzones,
 * manual Run (hold LT / LB or toggle L3), edge-triggered skill/menu buttons,
 * optional Right Stick twin-stick aiming, and priority-guarded dual-rumble haptics.
 */
export class XboxGamepadController {
  private prev = {
    a: false,
    b: false,
    x: false,
    y: false,
    rb: false,
    rt: false,
    back: false,
    start: false,
    l3: false,
  };

  private l3SprintToggle = false;
  private prevRawButtons: Record<XboxButtonId, boolean> = createEmptyButtonMap();
  private activeRumblePriority = 0;
  private activeRumbleUntil = 0;
  private lastGamepad: GamepadLike | null = null;

  public clearSprintToggle(): void {
    this.l3SprintToggle = false;
  }

  public resetEdgeState(): void {
    this.prev.a = false;
    this.prev.b = false;
    this.prev.x = false;
    this.prev.y = false;
    this.prev.rb = false;
    this.prev.rt = false;
    this.prev.back = false;
    this.prev.start = false;
    this.prev.l3 = false;
    this.prevRawButtons = createEmptyButtonMap();
  }

  public poll(
    gamepadsOverride?: ReadonlyArray<GamepadLike | null | undefined>,
  ): GamepadFrameState {
    const rawList =
      gamepadsOverride !== undefined
        ? gamepadsOverride
        : typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
          ? navigator.getGamepads()
          : null;

    const gp = pickActiveGamepad(rawList);
    this.lastGamepad = gp;
    if (!gp) {
      this.resetEdgeState();
      this.l3SprintToggle = false;
      return emptyGamepadFrame(false);
    }

    const btn = (idx: number): GamepadButtonLike =>
      gp.buttons[idx] ?? { pressed: false, value: 0 };

    const a = btn(0).pressed;
    const b = btn(1).pressed;
    const x = btn(2).pressed;
    const y = btn(3).pressed;
    const lb = btn(4).pressed;
    const rb = btn(5).pressed;
    const lt = btn(6).value > LT_THRESHOLD || btn(6).pressed;
    const rt = btn(7).value > RT_THRESHOLD || btn(7).pressed;
    const back = btn(8).pressed;
    const start = btn(9).pressed;
    const l3 = btn(10).pressed;
    const r3 = btn(11).pressed;
    const dUp = btn(12).pressed;
    const dDown = btn(13).pressed;
    const dLeft = btn(14).pressed;
    const dRight = btn(15).pressed;

    // Normalized per-button state map for fully remappable slot-driven Xbox controls
    const buttonsPressed = createEmptyButtonMap();
    const buttonsJustPressed = createEmptyButtonMap();
    const buttonsJustReleased = createEmptyButtonMap();
    let firstJustPressed: XboxButtonId | null = null;

    for (const id of INDEX_TO_XBOX_BUTTON) {
      const bObj = btn(XBOX_BUTTON_TO_INDEX[id]);
      const isTrigger = id === 'LT' || id === 'RT';
      const nowPressed = isTrigger ? bObj.value > RAW_TRIGGER_THRESHOLD || bObj.pressed : bObj.pressed;
      const wasPressed = this.prevRawButtons[id];
      buttonsPressed[id] = nowPressed;
      const justPressed = nowPressed && !wasPressed;
      const justReleased = !nowPressed && wasPressed;
      buttonsJustPressed[id] = justPressed;
      buttonsJustReleased[id] = justReleased;
      if (justPressed && firstJustPressed === null) {
        firstJustPressed = id;
      }
      this.prevRawButtons[id] = nowPressed;
    }

    // Edge-triggered transitions (fire once per press)
    const aJust = a && !this.prev.a;
    const bJust = b && !this.prev.b;
    const xJust = x && !this.prev.x;
    const yJust = y && !this.prev.y;
    const rbJust = rb && !this.prev.rb;
    const rtJust = rt && !this.prev.rt;
    const backJust = back && !this.prev.back;
    const startJust = start && !this.prev.start;
    const l3Just = l3 && !this.prev.l3;

    this.prev.a = a;
    this.prev.b = b;
    this.prev.x = x;
    this.prev.y = y;
    this.prev.rb = rb;
    this.prev.rt = rt;
    this.prev.back = back;
    this.prev.start = start;
    this.prev.l3 = l3;

    // Left Stick 360 analog with D-Pad digital fallback
    const ls = applyRadialDeadzone(gp.axes[0] ?? 0, gp.axes[1] ?? 0, LEFT_STICK_DEADZONE);
    let moveAxisX = ls.x;
    let moveAxisY = ls.y;
    if (ls.mag === 0) {
      const dx = (dRight ? 1 : 0) - (dLeft ? 1 : 0);
      const dy = (dUp ? 1 : 0) - (dDown ? 1 : 0);
      if (dx !== 0 || dy !== 0) {
        const len = Math.hypot(dx, dy);
        moveAxisX = dx / len;
        moveAxisY = dy / len;
      }
    }
    const hasMove = Math.hypot(moveAxisX, moveAxisY) > 0.01;

    // Optional Right Stick twin-stick aiming for Slash & Dash
    const rs = applyRadialDeadzone(gp.axes[2] ?? 0, gp.axes[3] ?? 0, RIGHT_STICK_DEADZONE);
    const hasAim = rs.mag > 0;
    const aimAxisX = hasAim ? rs.x / rs.mag : 0;
    const aimAxisY = hasAim ? rs.y / rs.mag : 0;

    // Manual Run: hold LT / LB, hold L3, or toggle L3 (auto-clears when movement stops)
    if (l3Just) {
      this.l3SprintToggle = !this.l3SprintToggle;
    }
    if (!hasMove && !l3) {
      this.l3SprintToggle = false;
    }
    const sprint = lt || lb || l3 || (this.l3SprintToggle && hasMove);

    const anyButton =
      a || b || x || y || lb || rb || lt || rt || back || start || l3 || r3 || dUp || dDown || dLeft || dRight;
    const anyActivity = anyButton || ls.mag > 0 || rs.mag > 0;

    return {
      connected: true,
      anyActivity,
      moveAxisX,
      moveAxisY,
      aimAxisX,
      aimAxisY,
      hasAim,
      sprint,
      slam: aJust,
      slash: xJust || rtJust,
      dash: bJust || rbJust,
      breathHold: r3,
      confirm: aJust,
      cancel: bJust,
      pause: startJust,
      reset: backJust,
      xButton: xJust,
      yButton: yJust,
      buttonsPressed,
      buttonsJustPressed,
      buttonsJustReleased,
      firstJustPressed,
    };
  }

  public triggerRumble(
    preset: RumblePreset,
    nowMs: number,
    gamepadOverride?: GamepadLike | null,
  ): boolean {
    const gp = gamepadOverride !== undefined ? gamepadOverride : this.lastGamepad;
    const actuator = gp?.vibrationActuator;
    if (!gp || !gp.connected || !actuator?.playEffect) return false;

    const spec = RUMBLE_PRESETS[preset];
    if (nowMs < this.activeRumbleUntil && spec.priority < this.activeRumblePriority) {
      return false;
    }

    this.activeRumblePriority = spec.priority;
    this.activeRumbleUntil = nowMs + spec.duration;

    try {
      const res = actuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: spec.duration,
        weakMagnitude: spec.weak,
        strongMagnitude: spec.strong,
      });
      if (res && typeof (res as Promise<unknown>).catch === 'function') {
        (res as Promise<unknown>).catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }
}

export interface ConfiguredGamepadSlotsState {
  slots: [
    { pressed: boolean; justPressed: boolean; justReleased: boolean },
    { pressed: boolean; justPressed: boolean; justReleased: boolean },
    { pressed: boolean; justPressed: boolean; justReleased: boolean },
    { pressed: boolean; justPressed: boolean; justReleased: boolean },
    { pressed: boolean; justPressed: boolean; justReleased: boolean },
  ];
  skillTree: boolean;
  pause: boolean;
  sprint: boolean;
}

/**
 * Evaluates remappable Xbox bindings against the latest `GamepadFrameState`.
 * Returns unified pressed / justPressed / justReleased signals for all 5 logical skill slots.
 */
export function pollConfiguredSlots(
  frame: GamepadFrameState,
  xbox: XboxBindings,
): ConfiguredGamepadSlotsState {
  const slots = Array.from({ length: ACTIVE_SLOT_COUNT }, (_, i) => {
    const bind = xbox.slots[i];
    const pPressed = frame.buttonsPressed[bind.primary];
    const sPressed = bind.secondary ? frame.buttonsPressed[bind.secondary] : false;
    const pJust = frame.buttonsJustPressed[bind.primary];
    const sJust = bind.secondary ? frame.buttonsJustPressed[bind.secondary] : false;
    const pRel = frame.buttonsJustReleased[bind.primary];
    const sRel = bind.secondary ? frame.buttonsJustReleased[bind.secondary] : false;
    return {
      pressed: pPressed || sPressed,
      justPressed: pJust || sJust,
      justReleased: (pRel || sRel) && !(pPressed || sPressed),
    };
  }) as ConfiguredGamepadSlotsState['slots'];

  const skillTree =
    frame.buttonsJustPressed[xbox.skillTree.primary] ||
    (xbox.skillTree.secondary ? frame.buttonsJustPressed[xbox.skillTree.secondary] : false);
  const pause =
    frame.buttonsJustPressed[xbox.pause.primary] ||
    (xbox.pause.secondary ? frame.buttonsJustPressed[xbox.pause.secondary] : false);
  const sprint = frame.buttonsPressed[xbox.sprint] || frame.sprint;

  return { slots, skillTree, pause, sprint };
}

/**
 * Scans connected gamepads for the first currently pressed standard Xbox button
 * (triggers use analog threshold > 0.5). Used during live button remapping in Settings.
 */
export function detectPressedXboxButton(
  gamepadsOverride?: ReadonlyArray<GamepadLike | null | undefined>,
): XboxButtonId | null {
  const rawList =
    gamepadsOverride !== undefined
      ? gamepadsOverride
      : typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
        ? navigator.getGamepads()
        : null;
  const gp = pickActiveGamepad(rawList);
  if (!gp) return null;
  for (const id of INDEX_TO_XBOX_BUTTON) {
    const idx = XBOX_BUTTON_TO_INDEX[id];
    const b = gp.buttons[idx];
    if (!b) continue;
    const isTrigger = id === 'LT' || id === 'RT';
    if (isTrigger ? b.value > RAW_TRIGGER_THRESHOLD || b.pressed : b.pressed) {
      return id;
    }
  }
  return null;
}
