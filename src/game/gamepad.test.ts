import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRadialDeadzone,
  detectPressedXboxButton,
  GamepadButtonLike,
  GamepadLike,
  pickActiveGamepad,
  pollConfiguredSlots,
  XboxGamepadController,
} from './gamepad';
import {
  getDefaultInputConfig,
  loadInputConfig,
  rebindPcSlot,
  rebindXboxSlot,
  saveInputConfig,
} from './inputConfig';
import { createEmptyInput, createInitialBeastState, stepBeastSimulation } from './rules';
import { assignSkillToSlot, createInitialLoadout } from './skillRegistry';
import { computeBeastModifiers, createInitialAllocatedNodes } from './skillTree';
import { SlotInputRouter } from './slotInputRouter';

function makeButtons(overrides: Record<number, Partial<GamepadButtonLike>> = {}): GamepadButtonLike[] {
  const arr: GamepadButtonLike[] = Array.from({ length: 16 }, () => ({
    pressed: false,
    value: 0,
  }));
  for (const [k, v] of Object.entries(overrides)) {
    const idx = Number(k);
    arr[idx] = {
      pressed: v.pressed ?? (v.value !== undefined ? v.value > 0.5 : false),
      value: v.value ?? (v.pressed ? 1 : 0),
    };
  }
  return arr;
}

function makePad(opts: {
  id?: string;
  mapping?: string;
  connected?: boolean;
  axes?: number[];
  buttons?: Record<number, Partial<GamepadButtonLike>>;
  onRumble?: (params: unknown) => void;
} = {}): GamepadLike {
  return {
    id: opts.id ?? 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    index: 0,
    connected: opts.connected ?? true,
    mapping: opts.mapping ?? 'standard',
    axes: opts.axes ?? [0, 0, 0, 0],
    buttons: makeButtons(opts.buttons),
    vibrationActuator: opts.onRumble
      ? {
          playEffect: (_type, params) => {
            opts.onRumble?.(params);
            return Promise.resolve('complete');
          },
        }
      : null,
  };
}

test('applyRadialDeadzone ignores drift and inverts Y axis to screen-up', () => {
  const drift = applyRadialDeadzone(0.08, 0.1, 0.18);
  assert.equal(drift.mag, 0);
  assert.equal(drift.x, 0);
  assert.equal(drift.y, 0);

  const up = applyRadialDeadzone(0, -1, 0.18);
  assert.ok(Math.abs(up.mag - 1) < 1e-6);
  assert.ok(Math.abs(up.x) < 1e-6);
  assert.ok(Math.abs(up.y - 1) < 1e-6);

  const mid = applyRadialDeadzone(0.59, 0, 0.18);
  assert.ok(Math.abs(mid.mag - 0.5) < 1e-2);
});

test('pickActiveGamepad prefers standard Xbox/XInput controller', () => {
  const generic = makePad({ id: 'Generic USB Pad', mapping: '', connected: true });
  const xbox = makePad({ id: 'Xbox Wireless Controller (Vendor: 045e)', mapping: 'standard', connected: true });
  assert.equal(pickActiveGamepad([generic, xbox]), xbox);
  assert.equal(pickActiveGamepad([null, generic]), generic);
  assert.equal(pickActiveGamepad([null]), null);
});

test('XboxGamepadController maps edge-triggered buttons, D-Pad fallback, and Right Stick aim', () => {
  const ctrl = new XboxGamepadController();

  // Frame 1: A, X, B, Start, Back, Y pressed + D-Pad right + Right Stick aim up-left
  const f1 = ctrl.poll([
    makePad({
      axes: [0, 0, -0.8, -0.6],
      buttons: {
        0: { pressed: true }, // A -> slam / confirm
        1: { pressed: true }, // B -> dash / cancel
        2: { pressed: true }, // X -> slash
        3: { pressed: true }, // Y -> mute / title
        8: { pressed: true }, // View -> reset
        9: { pressed: true }, // Menu -> pause
        15: { pressed: true }, // D-Pad right
      },
    }),
  ]);
  assert.equal(f1.connected, true);
  assert.equal(f1.anyActivity, true);
  assert.equal(f1.slam, true);
  assert.equal(f1.dash, true);
  assert.equal(f1.slash, true);
  assert.equal(f1.yButton, true);
  assert.equal(f1.reset, true);
  assert.equal(f1.pause, true);
  assert.ok(f1.moveAxisX > 0.99 && Math.abs(f1.moveAxisY) < 1e-6);
  assert.equal(f1.hasAim, true);
  assert.ok(f1.aimAxisX < 0 && f1.aimAxisY > 0);

  // Frame 2: same buttons still held -> edge-triggered actions must be false
  const f2 = ctrl.poll([
    makePad({
      buttons: {
        0: { pressed: true },
        1: { pressed: true },
        2: { pressed: true },
        3: { pressed: true },
        8: { pressed: true },
        9: { pressed: true },
      },
    }),
  ]);
  assert.equal(f2.slam, false);
  assert.equal(f2.dash, false);
  assert.equal(f2.slash, false);
  assert.equal(f2.yButton, false);
  assert.equal(f2.reset, false);
  assert.equal(f2.pause, false);

  // RT / RB triggers should also fire slash / dash on edge
  const f3 = ctrl.poll([
    makePad({
      buttons: {
        5: { pressed: true }, // RB
        7: { pressed: false, value: 0.7 }, // RT analog pull
      },
    }),
  ]);
  assert.equal(f3.dash, true);
  assert.equal(f3.slash, true);
});

test('XboxGamepadController handles manual Run via LT / LB hold and L3 toggle auto-clear', () => {
  const ctrl = new XboxGamepadController();

  // LT held -> sprint true
  const ltFrame = ctrl.poll([makePad({ axes: [0.8, 0, 0, 0], buttons: { 6: { value: 0.8, pressed: false } } })]);
  assert.equal(ltFrame.sprint, true);

  // LB held -> sprint true
  const lbFrame = ctrl.poll([makePad({ axes: [0.8, 0, 0, 0], buttons: { 4: { pressed: true } } })]);
  assert.equal(lbFrame.sprint, true);

  // Click L3 while moving -> toggles sprint ON
  const l3On = ctrl.poll([makePad({ axes: [0.8, 0, 0, 0], buttons: { 10: { pressed: true } } })]);
  assert.equal(l3On.sprint, true);

  // Release L3 while still moving -> toggle stays ON
  const keepSprint = ctrl.poll([makePad({ axes: [0.8, 0, 0, 0] })]);
  assert.equal(keepSprint.sprint, true);

  // Release stick back to neutral -> auto-clears toggle so beast doesn't stay stuck sprinting
  const stopMove = ctrl.poll([makePad({ axes: [0, 0, 0, 0] })]);
  assert.equal(stopMove.sprint, false);

  // Move again without pressing LT/LB/L3 -> back to Walk
  const walkAgain = ctrl.poll([makePad({ axes: [0.8, 0, 0, 0] })]);
  assert.equal(walkAgain.sprint, false);
});

test('XboxGamepadController guards active high-priority rumble against weaker footsteps', () => {
  const ctrl = new XboxGamepadController();
  const calls: number[] = [];
  const pad = makePad({
    onRumble: (p) => {
      calls.push((p as { duration: number }).duration);
    },
  });

  // Heavy slam rumble (360ms, priority 5)
  assert.equal(ctrl.triggerRumble('slam', 1000, pad), true);
  // Weak footstep during slam window should be blocked
  assert.equal(ctrl.triggerRumble('step_run', 1100, pad), false);
  // Another equal/higher priority rumble or after expiry should play
  assert.equal(ctrl.triggerRumble('step_walk', 1400, pad), true);
  assert.deepEqual(calls, [360, 55]);
});

test('inputConfig supports conflict-swap rebinding, persistence, and reset defaults', () => {
  const def = getDefaultInputConfig();
  assert.equal(def.pc.slots[0].primary, 'MouseLeft');
  assert.equal(def.pc.slots[1].primary, 'KeyE');

  // Rebinding Slot 1 primary to MouseLeft must cleanly swap MouseLeft <-> KeyE
  const swappedPc = rebindPcSlot(def, 1, 'primary', 'MouseLeft');
  assert.equal(swappedPc.pc.slots[1].primary, 'MouseLeft');
  assert.equal(swappedPc.pc.slots[0].primary, 'KeyE');

  // Xbox conflict-swap: bind Slot 1 primary to LT (taken by Slot 4 primary)
  const swappedXbox = rebindXboxSlot(swappedPc, 1, 'primary', 'LT');
  assert.equal(swappedXbox.xbox.slots[1].primary, 'LT');
  assert.equal(swappedXbox.xbox.slots[4].primary, 'Y');

  // Persistence round-trip using an in-memory Storage mock
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };
  saveInputConfig(swappedXbox, mockStorage);
  const loaded = loadInputConfig(mockStorage);
  assert.equal(loaded.pc.slots[1].primary, 'MouseLeft');
  assert.equal(loaded.xbox.slots[1].primary, 'LT');
  assert.equal(loaded.xbox.slots[4].primary, 'Y');
});

test('custom Xbox button remapping drives SlotInputRouter Stage 2 Hold and Wing Skim combo', () => {
  const ctrl = new XboxGamepadController();
  const cfg = getDefaultInputConfig();

  // Map Meteor Slam to Slot 1 (Y) and Comet Dash to Slot 4 (LT)
  let loadout = createInitialLoadout();
  loadout = assignSkillToSlot(loadout, 'meteor_slam', 1);
  loadout = assignSkillToSlot(loadout, 'comet_dash', 4);

  const alloc = createInitialAllocatedNodes();
  alloc.add('unlock_slam');
  alloc.add('unlock_slam_stage2');
  alloc.add('unlock_dash');
  alloc.add('unlock_wing_combo');
  const mods = computeBeastModifiers(alloc);

  const router = new SlotInputRouter();
  const state = createInitialBeastState();
  const input = createEmptyInput();

  // Verify live button detection picks analog trigger LT (> 0.5)
  const detected = detectPressedXboxButton([makePad({ buttons: { 6: { value: 0.85, pressed: false } } })]);
  assert.equal(detected, 'LT');

  // Press Y (Slot 1 -> Meteor Slam) and hold past 0.25s
  const f1 = ctrl.poll([makePad({ buttons: { 3: { pressed: true } } })]);
  const s1 = pollConfiguredSlots(f1, cfg.xbox);
  assert.equal(s1.slots[1].justPressed, true);
  router.onSlotDown(1, state, input, mods, loadout);

  for (let i = 0; i < 16; i++) {
    const fh = ctrl.poll([makePad({ buttons: { 3: { pressed: true } } })]);
    assert.equal(pollConfiguredSlots(fh, cfg.xbox).slots[1].pressed, true);
    router.step(0.02, input, mods, loadout);
    stepBeastSimulation(state, input, 0.02, undefined, mods);
  }
  assert.equal(state.action, 'leap_charge');

  // Pull LT (Slot 4 -> Comet Dash) while holding Y -> triggers Blazing Shadow-Wing Skim!
  const fCombo = ctrl.poll([
    makePad({ buttons: { 3: { pressed: true }, 6: { value: 0.9, pressed: false } } }),
  ]);
  const sCombo = pollConfiguredSlots(fCombo, cfg.xbox);
  assert.equal(sCombo.slots[4].justPressed, true);
  const res = router.onSlotDown(4, state, input, mods, loadout);
  assert.equal(res.triggeredCombo, true);
  stepBeastSimulation(state, input, 0.02, undefined, mods);
  assert.equal(state.action, 'wing_dash');
  assert.equal(state.cooldowns.slam, 0);

  // Release Y -> must NOT fire accidental Meteor Slam!
  const fRel = ctrl.poll([makePad({ buttons: { 6: { value: 0.9, pressed: false } } })]);
  assert.equal(pollConfiguredSlots(fRel, cfg.xbox).slots[1].justReleased, true);
  router.onSlotUp(1, input, loadout);
  stepBeastSimulation(state, input, 0.02, undefined, mods);
  assert.equal(state.action, 'wing_dash');
});
