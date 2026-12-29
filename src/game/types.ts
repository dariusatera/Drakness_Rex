export type GamePhase = 'title' | 'playing' | 'paused';

export type BeastAction =
  | 'idle'
  | 'walk'
  | 'run'
  | 'leap_charge'
  | 'leap_up'
  | 'leap_slam'
  | 'leap_recover'
  | 'slash'
  | 'dash'
  | 'breath_charge'
  | 'breath_fire';

export type SkillId = 'slam' | 'slash' | 'dash' | 'bite' | 'breath';

export type InputDevice = 'keyboard' | 'xbox' | 'touch';

export interface SkillCooldowns {
  slam: number;
  slash: number;
  dash: number;
  bite: number;
  breath: number;
}

export type StructureTier = 1 | 2 | 3;

export type StructureMaterial = 'wood' | 'glass' | 'metal' | 'stone';

export type StructureCollapseStyle = 'cave_in' | 'topple';

export interface StructureCollider {
  id: string;
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  radius: number;
  solid: boolean;
}

export interface DestructionStats {
  total: number;
  poles: number;
  fences: number;
  crops: number;
  trees: number;
  props: number;
  buildings: number;
  totalBuildings: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  action: BeastAction;
  cooldowns: SkillCooldowns;
  maxCooldowns: SkillCooldowns;
  destruction: DestructionStats;
  muted: boolean;
  combo: number;
  inputDevice: InputDevice;
  gamepadConnected: boolean;
  breathCharge: number;
  breathCharging: boolean;
  breathFiring: boolean;
  slamCharge: number;
  slamCharging: boolean;
  slamStage: 1 | 2;
}

export interface InputState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  moveAxisX: number;
  moveAxisY: number;
  sprint: boolean;
  slamBuffered: number;
  slamHeld: boolean;
  slamReleased: boolean;
  slamTargetX: number | null;
  slamTargetZ: number | null;
  slashBuffered: number;
  dashBuffered: number;
  biteBuffered: number;
  aimDirX: number | null;
  aimDirZ: number | null;
  breathHeld: boolean;
  breathReleased: boolean;
  cursorAimX: number | null;
  cursorAimZ: number | null;
}

export interface BeastState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  facing: number; // radians around Y axis, 0 = +Z, Math.PI/2 = +X
  targetFacing: number; // weighted heading target used for C-curve turn bending
  action: BeastAction;
  actionTimer: number;
  actionDuration: number;
  stridePhase: number;
  strideDistance: number;
  cooldowns: SkillCooldowns;
  hitstop: number;
  trauma: number;
  dashDirX: number;
  dashDirZ: number;
  slashDirX: number;
  slashDirZ: number;
  slashFired: boolean;
  leapPeakY: number;
  leapStartX: number;
  leapStartZ: number;
  leapTargetX: number;
  leapTargetZ: number;
  slamImpacted: boolean;
  slamCharge: number;
  slamStage: 1 | 2;
  slamApexFlared: boolean;
  slamAftershockPending: boolean;
  slamAftershockTimer: number;
  slamAftershockX: number;
  slamAftershockZ: number;
  slamRoarFired: boolean;
  trenchEmitTimer: number;
  breathCharge: number;
  breathPower: number;
  breathDirX: number;
  breathDirZ: number;
  breathScorchTimer: number;
  biteActive: boolean;
  biteTimer: number;
  biteSnapped: boolean;
  biteDirX: number;
  biteDirZ: number;
}

export interface StepEvents {
  footstep: boolean;
  slamChargeStarted: boolean;
  leapStarted: boolean;
  slamApexFlare: boolean;
  slamImpact: { x: number; z: number; stage: 1 | 2 } | null;
  slamAftershock: { x: number; z: number } | null;
  slamRoarFinisher: { x: number; z: number; dirX: number; dirZ: number } | null;
  slashTriggered: { x: number; z: number; dirX: number; dirZ: number } | null;
  dashStarted: { x: number; z: number; dirX: number; dirZ: number } | null;
  dashTrenchPoint: { x: number; z: number; dirX: number; dirZ: number } | null;
  biteStarted: boolean;
  biteSnap: { x: number; z: number; dirX: number; dirZ: number } | null;
  breathChargeStarted: boolean;
  breathFired: {
    x: number;
    z: number;
    dirX: number;
    dirZ: number;
    power: number;
    fullCharge: boolean;
  } | null;
  breathEnded: boolean;
}

export interface DestructibleRect {
  id: string;
  x: number;
  z: number;
  radius: number;
  destroyed: boolean;
}

export const WORLD_HALF_EXTENT = 54;
export const BEAST_COLLISION_RADIUS = 1.45;

export const SKILL_COOLDOWNS: SkillCooldowns = {
  slam: 2.6,
  slash: 0.75,
  dash: 2.2,
  bite: 0.48,
  breath: 2.2,
};

export const BEAST_WALK_SPEED = 6.5;
export const BEAST_RUN_SPEED = 12.6;
export const BEAST_DASH_SPEED = 36.0;
export const BEAST_LEAP_HEIGHT = 11.5;
export const BEAST_LEAP_STAGE2_HEIGHT = 15.2;
export const METEOR_MELT_END = 0.14;
export const METEOR_ASCENT_END = 0.42;
export const BEAST_LEAP_UP_DURATION = 0.56;
export const BEAST_LEAP_STAGE2_UP_DURATION = 0.71;
export const BEAST_LEAP_SLAM_DURATION = 0.16;
export const BEAST_LEAP_RECOVER_DURATION = 0.24;
export const BEAST_LEAP_STAGE2_RECOVER_DURATION = 0.42;
export const BEAST_SLAM_HOLD_THRESHOLD = 0.25;
export const BEAST_SLAM_CHARGE_TIME = 0.85;
export const BEAST_SLAM_STAGE2_COOLDOWN = 4.2;
export const BEAST_SLAM_STAGE2_CANCEL_TIME = 0.25;
export const BEAST_SLAM_AFTERSHOCK_DELAY = 0.14;
export const BEAST_SLAM_MAX_AIM_RANGE = 18.0;
export const BEAST_SLASH_DURATION = 0.38;
export const BEAST_DASH_DURATION = 0.52;
export const BEAST_BITE_DURATION = 0.36;
export const BEAST_BITE_SNAP_TIME = 0.14;
export const BEAST_LMB_HOLD_THRESHOLD = 0.2;
export const BEAST_BREATH_CHARGE_TIME = 1.1;
export const BEAST_BREATH_MIN_CHARGE = 0.12;
export const BEAST_BREATH_MIN_DURATION = 0.5;
export const BEAST_BREATH_MAX_DURATION = 1.15;
export const BEAST_BREATH_QUICK_PUFF_DURATION = 0.28;
export const BEAST_BREATH_MIN_LENGTH = 5.5;
export const BEAST_BREATH_MAX_LENGTH = 13.0;
export const INPUT_BUFFER_WINDOW = 0.14;
