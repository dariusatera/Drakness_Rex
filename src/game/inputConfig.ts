import { ACTIVE_SLOT_COUNT, SlotIndex } from './skillRegistry';

export interface SlotBind<T> {
  primary: T;
  secondary: T | null;
}

export type XboxButtonId =
  | 'A'
  | 'B'
  | 'X'
  | 'Y'
  | 'LB'
  | 'RB'
  | 'LT'
  | 'RT'
  | 'VIEW'
  | 'MENU'
  | 'L3'
  | 'R3'
  | 'DPAD_UP'
  | 'DPAD_DOWN'
  | 'DPAD_LEFT'
  | 'DPAD_RIGHT';

export type TouchVisibilityMode = 'auto' | 'on' | 'off';

export interface TouchElementPos {
  xPct: number;
  yPct: number;
}

export interface TouchLayoutConfig {
  scale: number; // 0.75 .. 1.35
  opacity: number; // 0.40 .. 1.00
  joystick: TouchElementPos;
  slots: [
    TouchElementPos,
    TouchElementPos,
    TouchElementPos,
    TouchElementPos,
    TouchElementPos,
  ];
}

export interface PcBindings {
  moveUp: string;
  moveDown: string;
  moveLeft: string;
  moveRight: string;
  sprint: string;
  slots: [
    SlotBind<string>,
    SlotBind<string>,
    SlotBind<string>,
    SlotBind<string>,
    SlotBind<string>,
  ];
  skillTree: SlotBind<string>;
  pause: SlotBind<string>;
  resetFarm: string;
  mute: string;
  fullscreen: string;
  cameraToggle: string;
}

export interface XboxBindings {
  slots: [
    SlotBind<XboxButtonId>,
    SlotBind<XboxButtonId>,
    SlotBind<XboxButtonId>,
    SlotBind<XboxButtonId>,
    SlotBind<XboxButtonId>,
  ];
  skillTree: SlotBind<XboxButtonId>;
  pause: SlotBind<XboxButtonId>;
  sprint: XboxButtonId;
}

export interface InputConfig {
  pc: PcBindings;
  xbox: XboxBindings;
  touchMode: TouchVisibilityMode;
  touchLayout: TouchLayoutConfig;
}

export type PcUtilityOrMoveTarget =
  | 'moveUp'
  | 'moveDown'
  | 'moveLeft'
  | 'moveRight'
  | 'sprint'
  | 'resetFarm'
  | 'mute'
  | 'fullscreen'
  | 'cameraToggle'
  | 'skillTreePrimary'
  | 'skillTreeSecondary'
  | 'pausePrimary'
  | 'pauseSecondary';

export type XboxUtilityTarget =
  | 'skillTreePrimary'
  | 'skillTreeSecondary'
  | 'pausePrimary'
  | 'sprint';

export const INPUT_CONFIG_STORAGE_KEY = 'dark_smoke_beast_input_config_v1';

export const XBOX_BUTTON_TO_INDEX: Record<XboxButtonId, number> = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  VIEW: 8,
  MENU: 9,
  L3: 10,
  R3: 11,
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
  DPAD_RIGHT: 15,
};

export const INDEX_TO_XBOX_BUTTON: ReadonlyArray<XboxButtonId> = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'VIEW',
  'MENU',
  'L3',
  'R3',
  'DPAD_UP',
  'DPAD_DOWN',
  'DPAD_LEFT',
  'DPAD_RIGHT',
];

export const XBOX_BUTTON_COLORS: Record<XboxButtonId, string> = {
  A: '#52d96c',
  B: '#ff6b6b',
  X: '#4db8ff',
  Y: '#ffd93b',
  LB: '#d9cef5',
  RB: '#d9cef5',
  LT: '#c5badf',
  RT: '#c5badf',
  VIEW: '#b9add4',
  MENU: '#b9add4',
  L3: '#d9cef5',
  R3: '#d9cef5',
  DPAD_UP: '#d9cef5',
  DPAD_DOWN: '#d9cef5',
  DPAD_LEFT: '#d9cef5',
  DPAD_RIGHT: '#d9cef5',
};

export function formatXboxButton(btn: XboxButtonId | null): string {
  if (!btn) return '—';
  switch (btn) {
    case 'DPAD_UP':
      return 'D-UP';
    case 'DPAD_DOWN':
      return 'D-DN';
    case 'DPAD_LEFT':
      return 'D-LT';
    case 'DPAD_RIGHT':
      return 'D-RT';
    default:
      return btn;
  }
}

export function mouseButtonToCode(button: number): string | null {
  switch (button) {
    case 0:
      return 'MouseLeft';
    case 1:
      return 'MouseMiddle';
    case 2:
      return 'MouseRight';
    case 3:
      return 'Mouse4';
    case 4:
      return 'Mouse5';
    default:
      return null;
  }
}

export function formatPcCode(code: string | null): string {
  if (!code) return '—';
  switch (code) {
    case 'MouseLeft':
      return 'LMB';
    case 'MouseRight':
      return 'RMB';
    case 'MouseMiddle':
      return 'MMB';
    case 'Mouse4':
      return 'M4';
    case 'Mouse5':
      return 'M5';
    case 'Space':
      return 'SPACE';
    case 'ShiftLeft':
    case 'ShiftRight':
      return 'SHIFT';
    case 'ControlLeft':
    case 'ControlRight':
      return 'CTRL';
    case 'AltLeft':
    case 'AltRight':
      return 'ALT';
    case 'Tab':
      return 'TAB';
    case 'Escape':
      return 'ESC';
    case 'Enter':
      return 'ENTER';
    case 'Backspace':
      return 'BKSP';
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    default:
      if (code.startsWith('Key') && code.length === 4) return code.slice(3);
      if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
      return code.toUpperCase();
  }
}

export function clampTouchPct(v: number): number {
  if (!Number.isFinite(v)) return 50;
  return Math.max(7, Math.min(93, Math.round(v * 10) / 10));
}

export function clampTouchScale(v: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.max(0.75, Math.min(1.35, Math.round(v * 100) / 100));
}

export function clampTouchOpacity(v: number): number {
  if (!Number.isFinite(v)) return 0.9;
  return Math.max(0.4, Math.min(1.0, Math.round(v * 100) / 100));
}

export function getDefaultTouchLayout(): TouchLayoutConfig {
  return {
    scale: 1,
    opacity: 0.9,
    joystick: { xPct: 13, yPct: 79 },
    slots: [
      { xPct: 88, yPct: 82 },
      { xPct: 76, yPct: 68 },
      { xPct: 73, yPct: 84 },
      { xPct: 89, yPct: 62 },
      { xPct: 82, yPct: 50 },
    ],
  };
}

export function getDefaultInputConfig(): InputConfig {
  return {
    pc: {
      moveUp: 'KeyW',
      moveDown: 'KeyS',
      moveLeft: 'KeyA',
      moveRight: 'KeyD',
      sprint: 'ShiftLeft',
      slots: [
        { primary: 'MouseLeft', secondary: null },
        { primary: 'KeyE', secondary: null },
        { primary: 'MouseRight', secondary: 'KeyK' },
        { primary: 'Space', secondary: null },
        { primary: 'KeyQ', secondary: null },
      ],
      skillTree: { primary: 'Tab', secondary: 'KeyT' },
      pause: { primary: 'Escape', secondary: 'KeyP' },
      resetFarm: 'KeyR',
      mute: 'KeyM',
      fullscreen: 'KeyF',
      cameraToggle: 'KeyC',
    },
    xbox: {
      slots: [
        { primary: 'X', secondary: 'RT' },
        { primary: 'Y', secondary: null },
        { primary: 'B', secondary: 'LB' },
        { primary: 'A', secondary: 'RB' },
        { primary: 'LT', secondary: null },
      ],
      skillTree: { primary: 'VIEW', secondary: 'DPAD_UP' },
      pause: { primary: 'MENU', secondary: null },
      sprint: 'L3',
    },
    touchMode: 'auto',
    touchLayout: getDefaultTouchLayout(),
  };
}

function cloneInputConfig(config: InputConfig): InputConfig {
  return {
    pc: {
      ...config.pc,
      slots: config.pc.slots.map((s) => ({ ...s })) as PcBindings['slots'],
      skillTree: { ...config.pc.skillTree },
      pause: { ...config.pc.pause },
    },
    xbox: {
      ...config.xbox,
      slots: config.xbox.slots.map((s) => ({ ...s })) as XboxBindings['slots'],
      skillTree: { ...config.xbox.skillTree },
      pause: { ...config.xbox.pause },
    },
    touchMode: config.touchMode,
    touchLayout: {
      scale: config.touchLayout.scale,
      opacity: config.touchLayout.opacity,
      joystick: { ...config.touchLayout.joystick },
      slots: config.touchLayout.slots.map((p) => ({ ...p })) as TouchLayoutConfig['slots'],
    },
  };
}

function getPcFieldValue(pc: PcBindings, target: PcUtilityOrMoveTarget): string | null {
  switch (target) {
    case 'moveUp':
      return pc.moveUp;
    case 'moveDown':
      return pc.moveDown;
    case 'moveLeft':
      return pc.moveLeft;
    case 'moveRight':
      return pc.moveRight;
    case 'sprint':
      return pc.sprint;
    case 'resetFarm':
      return pc.resetFarm;
    case 'mute':
      return pc.mute;
    case 'fullscreen':
      return pc.fullscreen;
    case 'cameraToggle':
      return pc.cameraToggle;
    case 'skillTreePrimary':
      return pc.skillTree.primary;
    case 'skillTreeSecondary':
      return pc.skillTree.secondary;
    case 'pausePrimary':
      return pc.pause.primary;
    case 'pauseSecondary':
      return pc.pause.secondary;
  }
}

function setPcFieldValue(pc: PcBindings, target: PcUtilityOrMoveTarget, val: string): void {
  switch (target) {
    case 'moveUp':
      pc.moveUp = val;
      break;
    case 'moveDown':
      pc.moveDown = val;
      break;
    case 'moveLeft':
      pc.moveLeft = val;
      break;
    case 'moveRight':
      pc.moveRight = val;
      break;
    case 'sprint':
      pc.sprint = val;
      break;
    case 'resetFarm':
      pc.resetFarm = val;
      break;
    case 'mute':
      pc.mute = val;
      break;
    case 'fullscreen':
      pc.fullscreen = val;
      break;
    case 'cameraToggle':
      pc.cameraToggle = val;
      break;
    case 'skillTreePrimary':
      pc.skillTree.primary = val;
      break;
    case 'skillTreeSecondary':
      pc.skillTree.secondary = val;
      break;
    case 'pausePrimary':
      pc.pause.primary = val;
      break;
    case 'pauseSecondary':
      pc.pause.secondary = val;
      break;
  }
}

const ALL_PC_UTILITY_TARGETS: ReadonlyArray<PcUtilityOrMoveTarget> = [
  'moveUp',
  'moveDown',
  'moveLeft',
  'moveRight',
  'sprint',
  'resetFarm',
  'mute',
  'fullscreen',
  'cameraToggle',
  'skillTreePrimary',
  'skillTreeSecondary',
  'pausePrimary',
  'pauseSecondary',
];

function swapPcCodeInAllOthers(
  pc: PcBindings,
  newCode: string,
  oldCode: string | null,
  excludeKey: string,
): void {
  for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
    const pKey = `slot:${i}:primary`;
    const sKey = `slot:${i}:secondary`;
    if (pKey !== excludeKey && pc.slots[i].primary === newCode) {
      if (oldCode) {
        pc.slots[i].primary = oldCode;
      }
      return;
    }
    if (sKey !== excludeKey && pc.slots[i].secondary === newCode) {
      pc.slots[i].secondary = oldCode;
      return;
    }
  }
  for (const field of ALL_PC_UTILITY_TARGETS) {
    if (field === excludeKey) continue;
    if (getPcFieldValue(pc, field) === newCode) {
      if (field === 'skillTreeSecondary' || field === 'pauseSecondary') {
        if (field === 'skillTreeSecondary') pc.skillTree.secondary = oldCode;
        else pc.pause.secondary = oldCode;
      } else if (oldCode) {
        setPcFieldValue(pc, field, oldCode);
      }
      return;
    }
  }
}

/**
 * Rebinds a PC skill slot binding (`primary` or `secondary`) with clean conflict-swapping.
 */
export function rebindPcSlot(
  config: InputConfig,
  slotIndex: SlotIndex,
  which: 'primary' | 'secondary',
  newCode: string | null,
): InputConfig {
  const next = cloneInputConfig(config);
  const oldCode = next.pc.slots[slotIndex][which];

  if (newCode === null) {
    if (which === 'secondary') {
      next.pc.slots[slotIndex].secondary = null;
    }
    return next;
  }

  if (oldCode === newCode) return next;

  const excludeKey = `slot:${slotIndex}:${which}`;
  swapPcCodeInAllOthers(next.pc, newCode, oldCode, excludeKey);
  next.pc.slots[slotIndex][which] = newCode;
  return next;
}

/**
 * Rebinds a PC movement or utility key with clean conflict-swapping.
 */
export function rebindPcUtilityOrMove(
  config: InputConfig,
  target: PcUtilityOrMoveTarget,
  newCode: string,
): InputConfig {
  const next = cloneInputConfig(config);
  const oldCode = getPcFieldValue(next.pc, target);
  if (oldCode === newCode) return next;
  swapPcCodeInAllOthers(next.pc, newCode, oldCode, target);
  setPcFieldValue(next.pc, target, newCode);
  return next;
}

function getXboxFieldValue(xbox: XboxBindings, target: XboxUtilityTarget): XboxButtonId | null {
  switch (target) {
    case 'skillTreePrimary':
      return xbox.skillTree.primary;
    case 'skillTreeSecondary':
      return xbox.skillTree.secondary;
    case 'pausePrimary':
      return xbox.pause.primary;
    case 'sprint':
      return xbox.sprint;
  }
}

function setXboxFieldValue(
  xbox: XboxBindings,
  target: XboxUtilityTarget,
  val: XboxButtonId,
): void {
  switch (target) {
    case 'skillTreePrimary':
      xbox.skillTree.primary = val;
      break;
    case 'skillTreeSecondary':
      xbox.skillTree.secondary = val;
      break;
    case 'pausePrimary':
      xbox.pause.primary = val;
      break;
    case 'sprint':
      xbox.sprint = val;
      break;
  }
}

const ALL_XBOX_UTILITY_TARGETS: ReadonlyArray<XboxUtilityTarget> = [
  'skillTreePrimary',
  'skillTreeSecondary',
  'pausePrimary',
  'sprint',
];

function swapXboxButtonInAllOthers(
  xbox: XboxBindings,
  newBtn: XboxButtonId,
  oldBtn: XboxButtonId | null,
  excludeKey: string,
): void {
  for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
    const pKey = `slot:${i}:primary`;
    const sKey = `slot:${i}:secondary`;
    if (pKey !== excludeKey && xbox.slots[i].primary === newBtn) {
      if (oldBtn) xbox.slots[i].primary = oldBtn;
      return;
    }
    if (sKey !== excludeKey && xbox.slots[i].secondary === newBtn) {
      xbox.slots[i].secondary = oldBtn;
      return;
    }
  }
  for (const field of ALL_XBOX_UTILITY_TARGETS) {
    if (field === excludeKey) continue;
    if (getXboxFieldValue(xbox, field) === newBtn) {
      if (field === 'skillTreeSecondary') {
        xbox.skillTree.secondary = oldBtn;
      } else if (oldBtn) {
        setXboxFieldValue(xbox, field, oldBtn);
      }
      return;
    }
  }
}

/**
 * Rebinds an Xbox skill slot binding (`primary` or `secondary`) with clean conflict-swapping.
 */
export function rebindXboxSlot(
  config: InputConfig,
  slotIndex: SlotIndex,
  which: 'primary' | 'secondary',
  newBtn: XboxButtonId | null,
): InputConfig {
  const next = cloneInputConfig(config);
  const oldBtn = next.xbox.slots[slotIndex][which];

  if (newBtn === null) {
    if (which === 'secondary') {
      next.xbox.slots[slotIndex].secondary = null;
    }
    return next;
  }

  if (oldBtn === newBtn) return next;

  const excludeKey = `slot:${slotIndex}:${which}`;
  swapXboxButtonInAllOthers(next.xbox, newBtn, oldBtn, excludeKey);
  next.xbox.slots[slotIndex][which] = newBtn;
  return next;
}

/**
 * Rebinds an Xbox utility binding with clean conflict-swapping.
 */
export function rebindXboxUtility(
  config: InputConfig,
  target: XboxUtilityTarget,
  newBtn: XboxButtonId,
): InputConfig {
  const next = cloneInputConfig(config);
  const oldBtn = getXboxFieldValue(next.xbox, target);
  if (oldBtn === newBtn) return next;
  swapXboxButtonInAllOthers(next.xbox, newBtn, oldBtn, target);
  setXboxFieldValue(next.xbox, target, newBtn);
  return next;
}

export function matchPcSlot(pc: PcBindings, code: string): SlotIndex | -1 {
  for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
    const s = pc.slots[i];
    if (s.primary === code || s.secondary === code) {
      return i as SlotIndex;
    }
  }
  return -1;
}

export function matchesPcBind(bind: SlotBind<string>, code: string): boolean {
  return bind.primary === code || bind.secondary === code;
}

function sanitizeString(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim().length > 0 ? v : fallback;
}

function sanitizeXboxBtn(v: unknown, fallback: XboxButtonId): XboxButtonId {
  return typeof v === 'string' && v in XBOX_BUTTON_TO_INDEX ? (v as XboxButtonId) : fallback;
}

function sanitizeTouchPos(v: unknown, fallback: TouchElementPos): TouchElementPos {
  if (!v || typeof v !== 'object') return { ...fallback };
  const obj = v as Partial<TouchElementPos>;
  return {
    xPct: clampTouchPct(typeof obj.xPct === 'number' ? obj.xPct : fallback.xPct),
    yPct: clampTouchPct(typeof obj.yPct === 'number' ? obj.yPct : fallback.yPct),
  };
}

export function sanitizeInputConfig(raw: unknown): InputConfig {
  const def = getDefaultInputConfig();
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Partial<InputConfig>;

  const rawPc = obj.pc && typeof obj.pc === 'object' ? (obj.pc as Partial<PcBindings>) : {};
  const pcSlots = def.pc.slots.map((slotDef, i) => {
    const rawSlot = Array.isArray(rawPc.slots) ? rawPc.slots[i] : undefined;
    if (!rawSlot || typeof rawSlot !== 'object') return { ...slotDef };
    const s = rawSlot as Partial<SlotBind<string>>;
    return {
      primary: sanitizeString(s.primary, slotDef.primary),
      secondary:
        s.secondary === null
          ? null
          : typeof s.secondary === 'string' && s.secondary.length > 0
            ? s.secondary
            : slotDef.secondary,
    };
  }) as PcBindings['slots'];

  const rawXbox =
    obj.xbox && typeof obj.xbox === 'object' ? (obj.xbox as Partial<XboxBindings>) : {};
  const xboxSlots = def.xbox.slots.map((slotDef, i) => {
    const rawSlot = Array.isArray(rawXbox.slots) ? rawXbox.slots[i] : undefined;
    if (!rawSlot || typeof rawSlot !== 'object') return { ...slotDef };
    const s = rawSlot as Partial<SlotBind<XboxButtonId>>;
    return {
      primary: sanitizeXboxBtn(s.primary, slotDef.primary),
      secondary:
        s.secondary === null
          ? null
          : typeof s.secondary === 'string' && s.secondary in XBOX_BUTTON_TO_INDEX
            ? (s.secondary as XboxButtonId)
            : slotDef.secondary,
    };
  }) as XboxBindings['slots'];

  const rawTouch =
    obj.touchLayout && typeof obj.touchLayout === 'object'
      ? (obj.touchLayout as Partial<TouchLayoutConfig>)
      : {};
  const touchSlots = def.touchLayout.slots.map((posDef, i) =>
    sanitizeTouchPos(Array.isArray(rawTouch.slots) ? rawTouch.slots[i] : undefined, posDef),
  ) as TouchLayoutConfig['slots'];

  const touchMode: TouchVisibilityMode =
    obj.touchMode === 'auto' || obj.touchMode === 'on' || obj.touchMode === 'off'
      ? obj.touchMode
      : def.touchMode;

  return {
    pc: {
      moveUp: sanitizeString(rawPc.moveUp, def.pc.moveUp),
      moveDown: sanitizeString(rawPc.moveDown, def.pc.moveDown),
      moveLeft: sanitizeString(rawPc.moveLeft, def.pc.moveLeft),
      moveRight: sanitizeString(rawPc.moveRight, def.pc.moveRight),
      sprint: sanitizeString(rawPc.sprint, def.pc.sprint),
      slots: pcSlots,
      skillTree: {
        primary: sanitizeString(rawPc.skillTree?.primary, def.pc.skillTree.primary),
        secondary:
          rawPc.skillTree?.secondary === null
            ? null
            : typeof rawPc.skillTree?.secondary === 'string' &&
                rawPc.skillTree.secondary.length > 0
              ? rawPc.skillTree.secondary
              : def.pc.skillTree.secondary,
      },
      pause: {
        primary: sanitizeString(rawPc.pause?.primary, def.pc.pause.primary),
        secondary:
          rawPc.pause?.secondary === null
            ? null
            : typeof rawPc.pause?.secondary === 'string' && rawPc.pause.secondary.length > 0
              ? rawPc.pause.secondary
              : def.pc.pause.secondary,
      },
      resetFarm: sanitizeString(rawPc.resetFarm, def.pc.resetFarm),
      mute: sanitizeString(rawPc.mute, def.pc.mute),
      fullscreen: sanitizeString(rawPc.fullscreen, def.pc.fullscreen),
      cameraToggle: sanitizeString(rawPc.cameraToggle, def.pc.cameraToggle),
    },
    xbox: {
      slots: xboxSlots,
      skillTree: {
        primary: sanitizeXboxBtn(rawXbox.skillTree?.primary, def.xbox.skillTree.primary),
        secondary:
          rawXbox.skillTree?.secondary === null
            ? null
            : typeof rawXbox.skillTree?.secondary === 'string' &&
                rawXbox.skillTree.secondary in XBOX_BUTTON_TO_INDEX
              ? (rawXbox.skillTree.secondary as XboxButtonId)
              : def.xbox.skillTree.secondary,
      },
      pause: {
        primary: sanitizeXboxBtn(rawXbox.pause?.primary, def.xbox.pause.primary),
        secondary: null,
      },
      sprint: sanitizeXboxBtn(rawXbox.sprint, def.xbox.sprint),
    },
    touchMode,
    touchLayout: {
      scale: clampTouchScale(typeof rawTouch.scale === 'number' ? rawTouch.scale : def.touchLayout.scale),
      opacity: clampTouchOpacity(
        typeof rawTouch.opacity === 'number' ? rawTouch.opacity : def.touchLayout.opacity,
      ),
      joystick: sanitizeTouchPos(rawTouch.joystick, def.touchLayout.joystick),
      slots: touchSlots,
    },
  };
}

export function loadInputConfig(storage?: Pick<Storage, 'getItem'>): InputConfig {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return getDefaultInputConfig();
    const raw = store.getItem(INPUT_CONFIG_STORAGE_KEY);
    if (!raw) return getDefaultInputConfig();
    return sanitizeInputConfig(JSON.parse(raw));
  } catch {
    return getDefaultInputConfig();
  }
}

export function saveInputConfig(
  config: InputConfig,
  storage?: Pick<Storage, 'setItem'>,
): void {
  try {
    const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!store) return;
    store.setItem(INPUT_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
