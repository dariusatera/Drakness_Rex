import {
  BeastModifiers,
  DEFAULT_BEAST_MODIFIERS,
  getEffectiveSlamHeightMult,
  getEffectiveSlamRangeMult,
} from './skillTree';
import {
  BEAST_BITE_DURATION,
  BEAST_BITE_SNAP_TIME,
  BEAST_BREATH_CHARGE_TIME,
  BEAST_BREATH_MAX_DURATION,
  BEAST_BREATH_MIN_CHARGE,
  BEAST_BREATH_MIN_DURATION,
  BEAST_BREATH_QUICK_PUFF_DURATION,
  BEAST_COLLISION_RADIUS,
  BEAST_DASH_DURATION,
  BEAST_DASH_SPEED,
  BEAST_LEAP_HEIGHT,
  BEAST_LEAP_RECOVER_DURATION,
  BEAST_LEAP_SLAM_DURATION,
  BEAST_LEAP_STAGE2_HEIGHT,
  BEAST_LEAP_STAGE2_RECOVER_DURATION,
  BEAST_LEAP_STAGE2_UP_DURATION,
  BEAST_LEAP_UP_DURATION,
 BEAST_WING_SLAM_CANCEL_WINDOW,
  BEAST_RUN_SPEED,
  BEAST_SLAM_AFTERSHOCK_DELAY,
  BEAST_SLAM_CHARGE_TIME,
  BEAST_SLAM_MAX_AIM_RANGE,
  BEAST_SLAM_STAGE2_CANCEL_TIME,
  BEAST_SLAM_STAGE2_COOLDOWN,
  BEAST_SLASH_DURATION,
  BEAST_WALK_SPEED,
  BEAST_WING_DASH_COOLDOWN,
  BEAST_WING_DASH_DURATION,
  BEAST_WING_DASH_SPEED,
  BEAST_WING_HITSTOP_COOLDOWN,
  BEAST_WING_MELT_END,
  BEAST_WING_SKID_CANCEL_TIME,
  BEAST_WING_SKID_DURATION,
  BeastState,
  DestructionStats,
  InputState,
  METEOR_ASCENT_END,
  METEOR_MELT_END,
  SKILL_COOLDOWNS,
  StepEvents,
  StructureCollider,
  WORLD_HALF_EXTENT,
} from './types';

const INV_SQRT2 = Math.SQRT1_2;

export function createInitialBeastState(): BeastState {
  // Spawn clearly on the open sunlit dirt crossroads facing toward the farm & utility poles
  return {
    x: -3.5,
    y: 0,
    z: 3.0,
    vx: 0,
    vy: 0,
    vz: 0,
    facing: Math.PI * 0.68, // dramatic 3/4 side T-Rex profile facing right across crossroads
    targetFacing: Math.PI * 0.68,
    action: 'idle',
    actionTimer: 0,
    actionDuration: 0,
    stridePhase: 0,
    strideDistance: 0,
    cooldowns: { slam: 0, slash: 0, dash: 0, bite: 0, breath: 0 },
    hitstop: 0,
    trauma: 0,
    dashDirX: Math.sin(Math.PI * 0.68),
    dashDirZ: Math.cos(Math.PI * 0.68),
    dashStage: 1,
    wingSkimEmitTimer: 0,
    wingSkidSpeed: 0,
    wingSkidBlocked: false,
    wingHitstopCooldown: 0,
    slashDirX: Math.sin(Math.PI * 0.68),
    slashDirZ: Math.cos(Math.PI * 0.68),
    slashFired: false,
    leapPeakY: BEAST_LEAP_HEIGHT,
    leapStartX: -3.5,
    leapStartZ: 3.0,
    leapTargetX: -3.5,
    leapTargetZ: 3.0,
    slamImpacted: false,
    slamCharge: 0,
    slamStage: 1,
    slamApexFlared: false,
    slamAftershockPending: false,
    slamAftershockTimer: 0,
    slamAftershockX: -3.5,
    slamAftershockZ: 3.0,
    slamRoarFired: false,
    trenchEmitTimer: 0,
    breathCharge: 0,
    breathPower: 0,
    breathDirX: Math.sin(Math.PI * 0.68),
    breathDirZ: Math.cos(Math.PI * 0.68),
    breathScorchTimer: 0,
    biteActive: false,
    biteTimer: 0,
    biteSnapped: false,
    biteDirX: Math.sin(Math.PI * 0.68),
    biteDirZ: Math.cos(Math.PI * 0.68),
  };
}

export function createInitialDestructionStats(totalBuildings = 0): DestructionStats {
  return {
    total: 0,
    poles: 0,
    fences: 0,
    crops: 0,
    trees: 0,
    props: 0,
    buildings: 0,
    totalBuildings,
  };
}

export function createEmptyInput(): InputState {
  return {
    up: false,
    down: false,
    left: false,
    right: false,
    moveAxisX: 0,
    moveAxisY: 0,
    sprint: false,
    slamBuffered: 0,
    slamHeld: false,
    slamReleased: false,
    slamTargetX: null,
    slamTargetZ: null,
    slashBuffered: 0,
    dashBuffered: 0,
    wingDashBuffered: 0,
    biteBuffered: 0,
    aimDirX: null,
    aimDirZ: null,
    breathHeld: false,
    breathReleased: false,
    cursorAimX: null,
    cursorAimZ: null,
  };
}

/**
 * Converts WASD / Arrow screen-space directions into normalized world XZ movement
 * aligned with a classic 45-degree yaw isometric camera at (+D, +D, +D) looking at origin.
 */
export function screenInputToIsoWorld(
  rightAxis: number,
  upAxis: number,
): { x: number; z: number } {
  if (rightAxis === 0 && upAxis === 0) {
    return { x: 0, z: 0 };
  }
  // Screen right = (+1, -1) / sqrt(2); Screen up = (-1, -1) / sqrt(2)
  const wx = (rightAxis - upAxis) * INV_SQRT2;
  const wz = (-rightAxis - upAxis) * INV_SQRT2;
  const len = Math.hypot(wx, wz);
  if (len < 1e-6) return { x: 0, z: 0 };
  return { x: wx / len, z: wz / len };
}

export function shortestAngleDelta(from: number, to: number): number {
  let diff = (to - from + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

export function dampAngle(
  current: number,
  target: number,
  lambda: number,
  dt: number,
): number {
  const delta = shortestAngleDelta(current, target);
  const t = 1 - Math.exp(-lambda * dt);
  return current + delta * t;
}

export function turnAngleWeighted(
  current: number,
  target: number,
  maxRadPerSec: number,
  lambda: number,
  dt: number,
): number {
  const delta = shortestAngleDelta(current, target);
  const dampedStep = delta * (1 - Math.exp(-lambda * dt));
  const maxStep = maxRadPerSec * dt;
  return current + Math.max(-maxStep, Math.min(maxStep, dampedStep));
}

export function clampWorldPos(x: number, z: number): { x: number; z: number } {
  const limit = WORLD_HALF_EXTENT;
  return {
    x: Math.max(-limit, Math.min(limit, x)),
    z: Math.max(-limit, Math.min(limit, z)),
  };
}

/**
 * Resolves solid circle-vs-AABB collisions for intact Tier 2 & Tier 3 buildings.
 * Destroyed structures (`solid === false`) are skipped so the T-Rex walks freely across charred rubble.
 */
export function resolveBeastBuildingCollisions(
  x: number,
  z: number,
  beastRadius: number,
  colliders: ReadonlyArray<StructureCollider>,
): { x: number; z: number; hitId: string | null } {
  let rx = x;
  let rz = z;
  let hitId: string | null = null;

  // Two passes stabilize corner contacts between adjacent buildings (e.g., barn + silos)
  for (let pass = 0; pass < 2; pass++) {
    for (const col of colliders) {
      if (!col.solid) continue;
      const minX = col.x - col.halfW;
      const maxX = col.x + col.halfW;
      const minZ = col.z - col.halfD;
      const maxZ = col.z + col.halfD;

      const closestX = Math.max(minX, Math.min(rx, maxX));
      const closestZ = Math.max(minZ, Math.min(rz, maxZ));
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < beastRadius * beastRadius) {
        hitId = col.id;
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = beastRadius - dist;
          rx += (dx / dist) * push;
          rz += (dz / dist) * push;
        } else {
          // Beast center is inside AABB (e.g. reformed on non-lethal landing): eject via shortest axis
          const penLeft = Math.abs(rx - minX);
          const penRight = Math.abs(maxX - rx);
          const penTop = Math.abs(rz - minZ);
          const penBottom = Math.abs(maxZ - rz);
          const minPen = Math.min(penLeft, penRight, penTop, penBottom);
          if (minPen === penLeft) rx = minX - beastRadius;
          else if (minPen === penRight) rx = maxX + beastRadius;
          else if (minPen === penTop) rz = minZ - beastRadius;
          else rz = maxZ + beastRadius;
        }
      }
    }
  }

  return { x: rx, z: rz, hitId };
}

export function circleIntersectsCollider(
  cx: number,
  cz: number,
  radius: number,
  col: Pick<StructureCollider, 'x' | 'z' | 'halfW' | 'halfD'>,
): boolean {
  const closestX = Math.max(col.x - col.halfW, Math.min(cx, col.x + col.halfW));
  const closestZ = Math.max(col.z - col.halfD, Math.min(cz, col.z + col.halfD));
  const dx = cx - closestX;
  const dz = cz - closestZ;
  return dx * dx + dz * dz <= radius * radius;
}

/**
 * Converts screen-space directional input into normalized world XZ movement aligned
 * with an orbit camera positioned around the target at horizontal angle `cameraYaw`
 * (camera sits at (+sin(yaw), +cos(yaw)) looking toward origin).
 * At `cameraYaw = Math.PI / 4`, this matches `screenInputToIsoWorld` identically.
 */
export function screenInputToCameraWorld(
  rightAxis: number,
  upAxis: number,
  cameraYaw: number,
): { x: number; z: number } {
  if (rightAxis === 0 && upAxis === 0) {
    return { x: 0, z: 0 };
  }
  const sinY = Math.sin(cameraYaw);
  const cosY = Math.cos(cameraYaw);
  // Camera right = (cosY, -sinY); Camera forward = (-sinY, -cosY)
  const wx = rightAxis * cosY - upAxis * sinY;
  const wz = -rightAxis * sinY - upAxis * cosY;
  const len = Math.hypot(wx, wz);
  if (len < 1e-6) return { x: 0, z: 0 };
  return { x: wx / len, z: wz / len };
}

/**
 * Maps TPP 360° camera pitch (`tppPitch`, radians) monotonically onto Meteor Slam aim distance.
 * - Looking up toward horizon (`~0.16`) reaches full `maxRange` smoothly (zero snap-back).
 * - Looking steeply downward (`>= 1.05`) pulls landing point smoothly close (`minRange`).
 */
export function computeTppPitchAimDistance(
  tppPitch: number,
  maxRange: number,
  minRange = 3.8,
): number {
  const safeMax = Math.max(minRange, maxRange);
  const pitchNorm = Math.max(0, Math.min(1, (1.05 - tppPitch) / (1.05 - 0.16)));
  const eased = Math.pow(pitchNorm, 1.12);
  return minRange + (safeMax - minRange) * eased;
}

export function stepBeastSimulation(
  state: BeastState,
  input: InputState,
  rawDt: number,
  colliders?: ReadonlyArray<StructureCollider>,
  mods: BeastModifiers = DEFAULT_BEAST_MODIFIERS,
  cameraYaw = Math.PI / 4,
): StepEvents {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);

  const events: StepEvents = {
    footstep: false,
    slamChargeStarted: false,
    leapStarted: false,
    slamApexFlare: false,
    slamImpact: null,
    slamAftershock: null,
    slamRoarFinisher: null,
    slashTriggered: null,
    dashStarted: null,
    dashTrenchPoint: null,
    wingDashStarted: null,
    wingSkimPulse: null,
    wingSkidStarted: null,
    biteStarted: false,
    biteSnap: null,
    breathChargeStarted: false,
    breathFired: null,
    breathEnded: false,
  };

  // Decay trauma & input buffers in real dt
  state.trauma = Math.max(0, state.trauma - dt * 1.9);
  state.wingHitstopCooldown = Math.max(0, state.wingHitstopCooldown - dt);
  input.slamBuffered = Math.max(0, input.slamBuffered - dt);
  input.slashBuffered = Math.max(0, input.slashBuffered - dt);
  input.dashBuffered = Math.max(0, input.dashBuffered - dt);
  input.wingDashBuffered = Math.max(0, input.wingDashBuffered - dt);
  input.biteBuffered = Math.max(0, input.biteBuffered - dt);

  // Cooldowns tick in real time
  state.cooldowns.slam = Math.max(0, state.cooldowns.slam - dt);
  state.cooldowns.slash = Math.max(0, state.cooldowns.slash - dt);
  state.cooldowns.dash = Math.max(0, state.cooldowns.dash - dt);
  state.cooldowns.bite = Math.max(0, state.cooldowns.bite - dt);
  state.cooldowns.breath = Math.max(0, state.cooldowns.breath - dt);

  // Hitstop freezes simulation motion briefly on heavy impacts
  if (state.hitstop > 0) {
    state.hitstop = Math.max(0, state.hitstop - dt);
    return events;
  }

  // Stage 2 Wave 2 Rolling Aftershock timer (fires cleanly at t = 0.14s after impact even if recovery is cancelled)
  if (state.slamAftershockPending) {
    state.slamAftershockTimer -= dt;
    if (state.slamAftershockTimer <= 0) {
      state.slamAftershockPending = false;
      state.slamAftershockTimer = 0;
      state.trauma = 1.0;
      events.slamAftershock = { x: state.slamAftershockX, z: state.slamAftershockZ };
    }
  }

  const kbRight = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const kbUp = (input.up ? 1 : 0) - (input.down ? 1 : 0);
  const analogMag = Math.hypot(input.moveAxisX, input.moveAxisY);
  const useAnalog = analogMag > 0.01;
  const rightAxis = useAnalog ? input.moveAxisX : kbRight;
  const upAxis = useAnalog ? input.moveAxisY : kbUp;
  const moveVec = screenInputToCameraWorld(rightAxis, upAxis, cameraYaw);
  const hasMove = moveVec.x !== 0 || moveVec.z !== 0;

  const recoverCancelReady =
    state.action === 'leap_recover' &&
    (state.slamStage === 2
      ? state.actionTimer >= BEAST_SLAM_STAGE2_CANCEL_TIME
      : state.actionTimer >= state.actionDuration * 0.55);

  const wingSkidCancelReady =
    state.action === 'wing_skid' && state.actionTimer >= BEAST_WING_SKID_CANCEL_TIME;

  const canStartSkill =
    state.action === 'idle' ||
    state.action === 'walk' ||
    state.action === 'run' ||
    recoverCancelReady ||
    wingSkidCancelReady;

  // Clear any skill buffers whose skill is currently locked so inputs never leak after unlocking later
  if (!mods.unlockedSlam) {
    input.slamBuffered = 0;
  }
  if (!mods.unlockedSlam || !mods.unlockedSlamStage2) {
    input.slamHeld = false;
    input.slamReleased = false;
  }
  if (!mods.unlockedSlash) {
    input.slashBuffered = 0;
  }
  if (!mods.unlockedDash) {
    input.dashBuffered = 0;
  }
  if (!mods.unlockedWingCombo || !mods.unlockedDash) {
    input.wingDashBuffered = 0;
  }
  if (!mods.unlockedBite) {
    input.biteBuffered = 0;
  }
  if (!mods.unlockedBreath) {
    input.breathHeld = false;
    input.breathReleased = false;
  }

  // Overcharge Branch Combo: Hold SPACE (Meteor Charge) + Press RMB / K -> Cancel into Comet Dash Stage 2 (Wing Skim)!
  // Does NOT trigger Meteor Slam or consume cooldowns.slam!
  if (
    input.wingDashBuffered > 0 &&
    mods.unlockedWingCombo &&
    mods.unlockedDash &&
    state.cooldowns.dash <= 0 &&
    (canStartSkill ||
      state.action === 'leap_charge' ||
      (state.action === 'leap_up' && state.actionTimer < BEAST_WING_SLAM_CANCEL_WINDOW))
  ) {
    if (state.action === 'leap_up') {
      // Batalkan slam yang baru meluncur: balik ke titik awal & kembalikan cooldown slam
      state.x = state.leapStartX;
      state.z = state.leapStartZ;
      state.y = 0;
      state.cooldowns.slam = 0;
      state.slamStage = 1;
    }
    input.wingDashBuffered = 0;
    input.dashBuffered = 0;
    input.slamBuffered = 0;
    input.slamHeld = false;
    input.slamReleased = false;
    state.biteActive = false;
    state.slamCharge = 0;
    state.cooldowns.dash = BEAST_WING_DASH_COOLDOWN * mods.cooldownMult * mods.dashCooldownMult;
    state.dashStage = 2;
    state.action = 'wing_dash';
    state.actionTimer = 0;
    state.actionDuration = BEAST_WING_DASH_DURATION;
    state.wingSkimEmitTimer = 0;
    state.wingSkidSpeed = 0;
    state.wingSkidBlocked = false;

    let dirX = Math.sin(state.facing);
    let dirZ = Math.cos(state.facing);
    if (input.aimDirX !== null && input.aimDirZ !== null) {
      const aimLen = Math.hypot(input.aimDirX, input.aimDirZ);
      if (aimLen > 0.01) {
        dirX = input.aimDirX / aimLen;
        dirZ = input.aimDirZ / aimLen;
      }
      input.aimDirX = null;
      input.aimDirZ = null;
    } else if (input.cursorAimX !== null && input.cursorAimZ !== null) {
      const aimLen = Math.hypot(input.cursorAimX, input.cursorAimZ);
      if (aimLen > 0.01) {
        dirX = input.cursorAimX / aimLen;
        dirZ = input.cursorAimZ / aimLen;
      }
    } else if (hasMove) {
      dirX = moveVec.x;
      dirZ = moveVec.z;
    }
    const len = Math.hypot(dirX, dirZ) || 1;
    state.dashDirX = dirX / len;
    state.dashDirZ = dirZ / len;
    state.facing = Math.atan2(state.dashDirX, state.dashDirZ);
    state.targetFacing = state.facing;
    state.trauma = Math.min(1, state.trauma + 0.52);
    events.wingDashStarted = {
      x: state.x,
      z: state.z,
      dirX: state.dashDirX,
      dirZ: state.dashDirZ,
    };
  } else if (canStartSkill) {
    if (input.slamBuffered > 0 && mods.unlockedSlam && state.cooldowns.slam <= 0) {
      // Quick Tap (< 0.25s): Stage 1 Dark Smoke Slam immediately!
      input.slamBuffered = 0;
      state.biteActive = false;
      state.slamCharge = 0;
      state.slamStage = 1;
      state.slamApexFlared = false;
      state.slamRoarFired = false;
      state.cooldowns.slam = SKILL_COOLDOWNS.slam * mods.cooldownMult * mods.slamCooldownMult;
      const tapRangeMul = getEffectiveSlamRangeMult(mods, 1);
      const tapHeightMul = getEffectiveSlamHeightMult(mods, 1);
      state.action = 'leap_up';
      state.actionTimer = 0;
      state.actionDuration =
        BEAST_LEAP_UP_DURATION * Math.min(1.16, 1 + Math.max(0, tapHeightMul - 1) * 0.18);
      state.slamImpacted = false;
      state.leapStartX = state.x;
      state.leapStartZ = state.z;
      const dirX = hasMove ? moveVec.x : Math.sin(state.facing);
      const dirZ = hasMove ? moveVec.z : Math.cos(state.facing);
      const leapDist = (hasMove ? 8.5 : 4.5) * tapRangeMul;
      const clampedTarget = clampWorldPos(
        state.x + dirX * leapDist,
        state.z + dirZ * leapDist,
      );
      state.leapTargetX = clampedTarget.x;
      state.leapTargetZ = clampedTarget.z;
      state.facing = Math.atan2(dirX, dirZ);
      state.targetFacing = state.facing;
      state.leapPeakY = BEAST_LEAP_HEIGHT * tapHeightMul;
      events.leapStarted = true;
    } else if (
      (input.slamHeld || input.slamReleased) &&
      mods.unlockedSlam &&
      mods.unlockedSlamStage2 &&
      state.cooldowns.slam <= 0
    ) {
      // Hold (>= 0.25s): Enter Meteor Charge state for Stage 2 aiming & charge!
      state.biteActive = false;
      state.action = 'leap_charge';
      state.actionTimer = 0;
      state.slamCharge = 0;
      state.slamStage = 1;
      state.slamApexFlared = false;
      state.slamRoarFired = false;
      const initTarget = computeClampedSlamTarget(state, input, 0, mods.slamRangeMult);
      state.leapTargetX = initTarget.x;
      state.leapTargetZ = initTarget.z;
      events.slamChargeStarted = true;
    } else if (input.dashBuffered > 0 && mods.unlockedDash && state.cooldowns.dash <= 0) {
      input.dashBuffered = 0;
      state.biteActive = false;
      let dirX = Math.sin(state.facing);
      let dirZ = Math.cos(state.facing);
      if (input.aimDirX !== null && input.aimDirZ !== null) {
        const aimLen = Math.hypot(input.aimDirX, input.aimDirZ);
        if (aimLen > 0.01) {
          dirX = input.aimDirX / aimLen;
          dirZ = input.aimDirZ / aimLen;
        }
        input.aimDirX = null;
        input.aimDirZ = null;
      } else if (hasMove) {
        dirX = moveVec.x;
        dirZ = moveVec.z;
      }
      const len = Math.hypot(dirX, dirZ) || 1;
      state.dashDirX = dirX / len;
      state.dashDirZ = dirZ / len;
      state.facing = Math.atan2(state.dashDirX, state.dashDirZ);
      state.targetFacing = state.facing;

      if (mods.ksAlwaysWingDash && mods.unlockedWingCombo) {
        state.cooldowns.dash = BEAST_WING_DASH_COOLDOWN * mods.cooldownMult * mods.dashCooldownMult;
        state.dashStage = 2;
        state.action = 'wing_dash';
        state.actionTimer = 0;
        state.actionDuration = BEAST_WING_DASH_DURATION;
        state.wingSkimEmitTimer = 0;
        state.wingSkidSpeed = 0;
        state.wingSkidBlocked = false;
        state.trauma = Math.min(1, state.trauma + 0.52);
        events.wingDashStarted = {
          x: state.x,
          z: state.z,
          dirX: state.dashDirX,
          dirZ: state.dashDirZ,
        };
      } else {
        state.cooldowns.dash = SKILL_COOLDOWNS.dash * mods.cooldownMult * mods.dashCooldownMult;
        state.dashStage = 1;
        state.action = 'dash';
        state.actionTimer = 0;
        state.actionDuration = BEAST_DASH_DURATION;
        state.trenchEmitTimer = 0;
        state.trauma = Math.min(1, state.trauma + 0.35);
        events.dashStarted = {
          x: state.x,
          z: state.z,
          dirX: state.dashDirX,
          dirZ: state.dashDirZ,
        };
      }
    } else if (input.slashBuffered > 0 && mods.unlockedSlash && state.cooldowns.slash <= 0) {
      input.slashBuffered = 0;
      state.biteActive = false;
      state.cooldowns.slash = SKILL_COOLDOWNS.slash * mods.cooldownMult * mods.slashCooldownMult;
      state.action = 'slash';
      state.actionTimer = 0;
      state.actionDuration = BEAST_SLASH_DURATION;
      state.slashFired = false;

      let dirX = Math.sin(state.facing);
      let dirZ = Math.cos(state.facing);
      if (input.aimDirX !== null && input.aimDirZ !== null) {
        const len = Math.hypot(input.aimDirX, input.aimDirZ);
        if (len > 0.01) {
          dirX = input.aimDirX / len;
          dirZ = input.aimDirZ / len;
        }
        input.aimDirX = null;
        input.aimDirZ = null;
      } else if (hasMove) {
        dirX = moveVec.x;
        dirZ = moveVec.z;
      }
      state.slashDirX = dirX;
      state.slashDirZ = dirZ;
      state.facing = Math.atan2(dirX, dirZ);
      state.targetFacing = state.facing;
    } else if (
      (input.breathHeld || input.breathReleased) &&
      mods.unlockedBreath &&
      state.cooldowns.breath <= 0
    ) {
      state.biteActive = false;
      state.action = 'breath_charge';
      state.actionTimer = 0;
      state.breathCharge = 0;
      state.breathPower = 0;
      if (input.cursorAimX !== null && input.cursorAimZ !== null) {
        const len = Math.hypot(input.cursorAimX, input.cursorAimZ);
        if (len > 0.01) {
          state.targetFacing = Math.atan2(input.cursorAimX, input.cursorAimZ);
        }
      }
      state.breathDirX = Math.sin(state.facing);
      state.breathDirZ = Math.cos(state.facing);
      events.breathChargeStarted = true;
    } else if (
      input.biteBuffered > 0 &&
      mods.unlockedBite &&
      state.cooldowns.bite <= 0 &&
      !state.biteActive
    ) {
      // Upper-body Ferocious Bite overlay (runs alongside idle / walk / run without breaking locomotion!)
      input.biteBuffered = 0;
      state.cooldowns.bite = SKILL_COOLDOWNS.bite * mods.cooldownMult * mods.biteCooldownMult;
      state.biteActive = true;
      state.biteTimer = 0;
      state.biteSnapped = false;

      let dirX = Math.sin(state.facing);
      let dirZ = Math.cos(state.facing);
      if (input.aimDirX !== null && input.aimDirZ !== null) {
        const len = Math.hypot(input.aimDirX, input.aimDirZ);
        if (len > 0.01) {
          dirX = input.aimDirX / len;
          dirZ = input.aimDirZ / len;
        }
        input.aimDirX = null;
        input.aimDirZ = null;
      } else if (input.cursorAimX !== null && input.cursorAimZ !== null) {
        const len = Math.hypot(input.cursorAimX, input.cursorAimZ);
        if (len > 0.01) {
          dirX = input.cursorAimX / len;
          dirZ = input.cursorAimZ / len;
        }
      } else if (hasMove) {
        dirX = moveVec.x;
        dirZ = moveVec.z;
      }
      state.biteDirX = dirX;
      state.biteDirZ = dirZ;
      state.targetFacing = Math.atan2(dirX, dirZ);
      state.facing = turnAngleWeighted(state.facing, state.targetFacing, 16.0, 22.0, 0.045);
      events.biteStarted = true;
    }
  }

  // Advance active state
  if (state.action === 'leap_charge') {
    state.actionTimer += dt;
    state.y = 0;
    state.slamCharge = Math.min(
      1,
      state.slamCharge + (dt * mods.slamChargeSpeedMult) / BEAST_SLAM_CHARGE_TIME,
    );

    // Slow movement to ~20% walk speed while crouching and charging Meteor Slam
    const analogFactor = useAnalog ? 0.45 + 0.55 * Math.min(1, analogMag) : 1.0;
    const targetSpeed = BEAST_WALK_SPEED * mods.moveSpeedMult * 0.2 * analogFactor;
    const targetVx = hasMove ? moveVec.x * targetSpeed : 0;
    const targetVz = hasMove ? moveVec.z * targetSpeed : 0;
    const blend = 1 - Math.exp(-(hasMove ? 10 : 12) * dt);
    state.vx += (targetVx - state.vx) * blend;
    state.vz += (targetVz - state.vz) * blend;

    const speed = Math.hypot(state.vx, state.vz);
    if (speed > 0.05) {
      const next = clampWorldPos(state.x + state.vx * dt, state.z + state.vz * dt);
      state.x = next.x;
      state.z = next.z;
    }

    // Keep already-previewed landing target locked on release frame even if touch target clears
    const stillAiming = input.slamHeld && !input.slamReleased;
    if (stillAiming || (input.slamTargetX !== null && input.slamTargetZ !== null)) {
      const aimed = computeClampedSlamTarget(state, input, state.slamCharge, mods.slamRangeMult);
      state.leapTargetX = aimed.x;
      state.leapTargetZ = aimed.z;
    }

    const aimDx = state.leapTargetX - state.x;
    const aimDz = state.leapTargetZ - state.z;
    if (Math.hypot(aimDx, aimDz) > 0.25) {
      state.targetFacing = Math.atan2(aimDx, aimDz);
      state.facing = turnAngleWeighted(state.facing, state.targetFacing, 6.5, 11.0, dt);
    }

    // Intense seismic tremor once Stage 2 Ready (>= 95%)
    if (state.slamCharge >= 0.95) {
      state.trauma = Math.max(state.trauma, 0.16);
    }

    // On Space keyup: release Stage 2 if >= 0.95 charge, else Stage 1!
    if (!input.slamHeld || input.slamReleased) {
      input.slamReleased = false;
      const isStage2 = state.slamCharge >= 0.95;
      state.slamStage = isStage2 ? 2 : 1;
      state.slamCharge = 0;
      state.slamImpacted = false;
      state.slamApexFlared = false;
      state.slamRoarFired = false;
      state.cooldowns.slam =
        (isStage2 ? BEAST_SLAM_STAGE2_COOLDOWN : SKILL_COOLDOWNS.slam) *
        mods.cooldownMult *
        mods.slamCooldownMult;
      const stageForMul: 1 | 2 = isStage2 ? 2 : 1;
      const heightMul = getEffectiveSlamHeightMult(mods, stageForMul);
      const basePeak = isStage2 ? BEAST_LEAP_STAGE2_HEIGHT : BEAST_LEAP_HEIGHT;
      const upDurScale = isStage2
        ? Math.min(1.38, 1 + Math.max(0, heightMul - 1) * 0.28)
        : Math.min(1.16, 1 + Math.max(0, heightMul - 1) * 0.18);
      state.action = 'leap_up';
      state.actionTimer = 0;
      state.actionDuration =
        (isStage2 ? BEAST_LEAP_STAGE2_UP_DURATION : BEAST_LEAP_UP_DURATION) * upDurScale;
      state.leapPeakY = basePeak * heightMul;
      state.leapStartX = state.x;
      state.leapStartZ = state.z;
      const finalTarget = clampWorldPos(state.leapTargetX, state.leapTargetZ);
      state.leapTargetX = finalTarget.x;
      state.leapTargetZ = finalTarget.z;
      const fdx = state.leapTargetX - state.leapStartX;
      const fdz = state.leapTargetZ - state.leapStartZ;
      if (Math.hypot(fdx, fdz) > 0.15) {
        state.facing = Math.atan2(fdx, fdz);
        state.targetFacing = state.facing;
      }
      state.vx = 0;
      state.vz = 0;
      events.leapStarted = true;
    }
  } else if (state.action === 'leap_up') {
    state.actionTimer += dt;
    const t = Math.min(state.actionDuration, state.actionTimer);
    const dx = state.leapTargetX - state.leapStartX;
    const dz = state.leapTargetZ - state.leapStartZ;

    if (t < METEOR_MELT_END) {
      // Phase 1 (0.00s - 0.14s): Melt / Squash into Smoke Puddle at launch spot
      state.y = 0;
      state.x = state.leapStartX;
      state.z = state.leapStartZ;
    } else if (t < METEOR_ASCENT_END) {
      // Phase 2 (0.14s - 0.42s): Steep explosive rocket ascent along parabolic arc
      const u = (t - METEOR_MELT_END) / (METEOR_ASCENT_END - METEOR_MELT_END);
      const riseEase = 1 - Math.pow(1 - u, 2.35);
      const horizEase = 0.52 * (1 - Math.pow(1 - u, 1.55));
      state.y = riseEase * state.leapPeakY;
      state.x = state.leapStartX + dx * horizEase;
      state.z = state.leapStartZ + dz * horizEase;
    } else {
      // Phase 3: Apex hang-time coil & mid-air turnaround (Stage 2 gets +0.15s extra hang-time!)
      const apexDur = Math.max(0.01, state.actionDuration - METEOR_ASCENT_END);
      const u = Math.min(1, (t - METEOR_ASCENT_END) / apexDur);
      const hoverCrest = Math.sin(u * Math.PI) * (state.slamStage === 2 ? 0.72 : 0.48) - u * u * 0.25;
      const horizProgress = 0.52 + u * 0.06;
      state.y = state.leapPeakY + hoverCrest;
      state.x = state.leapStartX + dx * horizProgress;
      state.z = state.leapStartZ + dz * horizProgress;

      // Stage 2 Apex Molten Ignition Flare cue right before locking into plunge!
      if (state.slamStage === 2 && !state.slamApexFlared && u >= 0.72) {
        state.slamApexFlared = true;
        events.slamApexFlare = true;
      }
    }
    state.vx = 0;
    state.vz = 0;

    if (state.actionTimer >= state.actionDuration) {
      const basePeakRef = state.slamStage === 2 ? BEAST_LEAP_STAGE2_HEIGHT : BEAST_LEAP_HEIGHT;
      const extraH = Math.max(0, state.leapPeakY / basePeakRef - 1);
      state.action = 'leap_slam';
      state.actionTimer = 0;
      state.actionDuration = BEAST_LEAP_SLAM_DURATION * Math.min(1.42, 1 + extraH * 0.3);
    }
  } else if (state.action === 'leap_slam') {
    state.actionTimer += dt;
    const p = Math.min(1, state.actionTimer / state.actionDuration);
    // Phase 4: Violently accelerating straight steep diagonal plunge
    const accel = 0.14 * p + 0.86 * p * p * p;
    const startY = state.leapPeakY - 0.25;
    state.y = startY * (1 - accel);
    const horizProgress = 0.58 + 0.42 * accel;
    state.x = state.leapStartX + (state.leapTargetX - state.leapStartX) * horizProgress;
    state.z = state.leapStartZ + (state.leapTargetZ - state.leapStartZ) * horizProgress;

    if (state.actionTimer >= state.actionDuration) {
      state.y = 0;
      const clamped = clampWorldPos(state.x, state.z);
      state.x = clamped.x;
      state.z = clamped.z;
      const isStage2 = state.slamStage === 2;
      state.action = 'leap_recover';
      state.actionTimer = 0;
      state.actionDuration = isStage2
        ? BEAST_LEAP_STAGE2_RECOVER_DURATION
        : BEAST_LEAP_RECOVER_DURATION;
      state.slamImpacted = true;
      state.slamRoarFired = false;
      state.hitstop = isStage2 ? 0.05 : 0.06;
      state.trauma = isStage2 ? 1.0 : 0.95;
      if (isStage2) {
        state.slamAftershockPending = true;
        state.slamAftershockTimer = BEAST_SLAM_AFTERSHOCK_DELAY;
        state.slamAftershockX = state.x;
        state.slamAftershockZ = state.z;
      }
      events.slamImpact = { x: state.x, z: state.z, stage: state.slamStage };
    }
  } else if (state.action === 'leap_recover') {
    state.actionTimer += dt;
    state.y = 0;
    state.vx *= Math.exp(-12 * dt);
    state.vz *= Math.exp(-12 * dt);

    // Stage 2 Phase 6: Predator Roar Finisher cue right as T-Rex snaps jaws open
    if (state.slamStage === 2 && !state.slamRoarFired && state.actionTimer >= 0.07) {
      state.slamRoarFired = true;
      events.slamRoarFinisher = {
        x: state.x,
        z: state.z,
        dirX: Math.sin(state.facing),
        dirZ: Math.cos(state.facing),
      };
    }

    // Smooth early movement cancel after 0.25s on Stage 2 Roar Finisher
    if (state.slamStage === 2 && hasMove && state.actionTimer >= BEAST_SLAM_STAGE2_CANCEL_TIME) {
      state.action = input.sprint ? 'run' : 'walk';
      state.actionTimer = 0;
    } else if (state.actionTimer >= state.actionDuration) {
      state.action = hasMove ? (input.sprint ? 'run' : 'walk') : 'idle';
      state.actionTimer = 0;
    }
  } else if (state.action === 'slash') {
    state.actionTimer += dt;
    state.y = 0;
    const p = Math.min(1, state.actionTimer / state.actionDuration);
    // Lunge forward rapidly during first half of slash
    const lungeSpeed = p < 0.45 ? 16.0 * (1 - p / 0.45) : 0;
    state.vx = state.slashDirX * lungeSpeed;
    state.vz = state.slashDirZ * lungeSpeed;
    const next = clampWorldPos(state.x + state.vx * dt, state.z + state.vz * dt);
    state.x = next.x;
    state.z = next.z;

    if (!state.slashFired && p >= 0.18) {
      state.slashFired = true;
      state.trauma = Math.min(1, state.trauma + 0.32);
      events.slashTriggered = {
        x: state.x + state.slashDirX * 1.4,
        z: state.z + state.slashDirZ * 1.4,
        dirX: state.slashDirX,
        dirZ: state.slashDirZ,
      };
    }

    if (state.actionTimer >= state.actionDuration) {
      state.action = hasMove ? (input.sprint ? 'run' : 'walk') : 'idle';
      state.actionTimer = 0;
    }
  } else if (state.action === 'dash') {
    state.actionTimer += dt;
    state.y = 0;
    const p = Math.min(1, state.actionTimer / state.actionDuration);
    // Burst out fast then decelerate slightly at the tail end
    const speedCurve = p < 0.78 ? 1.0 : Math.max(0.25, 1 - (p - 0.78) / 0.22);
    const speed = BEAST_DASH_SPEED * mods.dashSpeedMult * speedCurve;
    state.vx = state.dashDirX * speed;
    state.vz = state.dashDirZ * speed;

    const next = clampWorldPos(state.x + state.vx * dt, state.z + state.vz * dt);
    state.x = next.x;
    state.z = next.z;

    state.trenchEmitTimer -= dt;
    if (state.trenchEmitTimer <= 0 && p < 0.92) {
      state.trenchEmitTimer = 0.042;
      events.dashTrenchPoint = {
        x: state.x - state.dashDirX * 0.8,
        z: state.z - state.dashDirZ * 0.8,
        dirX: state.dashDirX,
        dirZ: state.dashDirZ,
      };
    }

    if (state.actionTimer >= state.actionDuration) {
      state.action = hasMove ? (input.sprint ? 'run' : 'walk') : 'idle';
      state.actionTimer = 0;
    }
  } else if (state.action === 'wing_dash') {
    state.actionTimer += dt;
    const t = Math.min(state.actionDuration, state.actionTimer);

    if (t < BEAST_WING_MELT_END) {
      // Phase 1 (0.00s - 0.10s): Snap Melt & Explosive Wing Unfurl lifting into low hover
      const u = t / BEAST_WING_MELT_END;
      const surgeSpeed = 14.0 * u * u;
      state.vx = state.dashDirX * surgeSpeed;
      state.vz = state.dashDirZ * surgeSpeed;
      state.y = 1.15 * (1 - Math.pow(1 - u, 2.2));
      const next = clampWorldPos(state.x + state.vx * dt, state.z + state.vz * dt);
      state.x = next.x;
      state.z = next.z;
    } else {
      // Phase 2 (0.10s - 0.60s): Blazing low-altitude Shadow-Wing skim (~46 u/s -> ~23u horizontal swath)
      const skimDur = Math.max(0.01, state.actionDuration - BEAST_WING_MELT_END);
      const u = Math.min(1, (t - BEAST_WING_MELT_END) / skimDur);
      const speedCurve = u < 0.88 ? 1.0 : Math.max(0.62, 1 - ((u - 0.88) / 0.12) * 0.38);
      const speed = BEAST_WING_DASH_SPEED * mods.dashSpeedMult * speedCurve;
      state.vx = state.dashDirX * speed;
      state.vz = state.dashDirZ * speed;
      state.y = 1.18 + Math.sin(u * Math.PI * 3.5) * 0.13;

      const next = clampWorldPos(state.x + state.vx * dt, state.z + state.vz * dt);
      state.x = next.x;
      state.z = next.z;

      state.wingSkimEmitTimer -= dt;
      if (state.wingSkimEmitTimer <= 0) {
        state.wingSkimEmitTimer = 0.036;
        events.wingSkimPulse = {
          x: state.x,
          z: state.z,
          dirX: state.dashDirX,
          dirZ: state.dashDirZ,
        };
      }
    }

    if (state.actionTimer >= state.actionDuration) {
      state.action = 'wing_skid';
      state.actionTimer = 0;
      state.actionDuration = BEAST_WING_SKID_DURATION;
      state.y = 0;
      state.wingSkidSpeed = 24.5;
      state.wingSkidBlocked = false;
      state.trauma = Math.min(1, state.trauma + 0.42);
      events.wingSkidStarted = {
        x: state.x,
        z: state.z,
        dirX: state.dashDirX,
        dirZ: state.dashDirZ,
        blocked: false,
      };
    }
  } else if (state.action === 'wing_skid') {
    state.actionTimer += dt;
    state.y = 0;
    const p = Math.min(1, state.actionTimer / Math.max(0.01, state.actionDuration));
    // Decelerating forward braking slide
    const slideSpeed = state.wingSkidSpeed * Math.pow(1 - p, 1.85);
    state.vx = state.dashDirX * slideSpeed;
    state.vz = state.dashDirZ * slideSpeed;
    const next = clampWorldPos(state.x + state.vx * dt, state.z + state.vz * dt);
    state.x = next.x;
    state.z = next.z;

    // Snappy early movement cancel after 0.20s so combat stays responsive
    if (hasMove && state.actionTimer >= BEAST_WING_SKID_CANCEL_TIME) {
      state.action = input.sprint ? 'run' : 'walk';
      state.actionTimer = 0;
    } else if (state.actionTimer >= state.actionDuration) {
      state.action = hasMove ? (input.sprint ? 'run' : 'walk') : 'idle';
      state.actionTimer = 0;
    }
  } else if (state.action === 'breath_charge') {
    state.actionTimer += dt;
    state.y = 0;
    state.breathCharge = Math.min(
      1,
      state.breathCharge + (dt * mods.breathChargeSpeedMult) / BEAST_BREATH_CHARGE_TIME,
    );

    // Braced heavy stance: ~30% walk speed while inhaling (0 if Supernova Maw keystone is active)
    const analogFactor = useAnalog ? 0.45 + 0.55 * Math.min(1, analogMag) : 1.0;
    const targetSpeed = mods.ksSupernovaMaw
      ? 0
      : BEAST_WALK_SPEED * mods.moveSpeedMult * 0.3 * analogFactor;
    const targetVx = hasMove ? moveVec.x * targetSpeed : 0;
    const targetVz = hasMove ? moveVec.z * targetSpeed : 0;
    const accel = hasMove ? 10 : 12;
    const blend = 1 - Math.exp(-accel * dt);
    state.vx += (targetVx - state.vx) * blend;
    state.vz += (targetVz - state.vz) * blend;

    const speed = Math.hypot(state.vx, state.vz);
    if (speed > 0.05) {
      const next = clampWorldPos(state.x + state.vx * dt, state.z + state.vz * dt);
      state.x = next.x;
      state.z = next.z;
    }
    if (speed > 0.25) {
      const strideStepDist = 1.65;
      const prevSteps = Math.floor(state.strideDistance / strideStepDist);
      state.strideDistance += speed * dt;
      state.stridePhase = (state.strideDistance / strideStepDist) * Math.PI;
      if (Math.floor(state.strideDistance / strideStepDist) > prevSteps) {
        events.footstep = true;
      }
    }

    // Smoothly aim body & head toward cursor during charge
    if (input.cursorAimX !== null && input.cursorAimZ !== null) {
      const len = Math.hypot(input.cursorAimX, input.cursorAimZ);
      if (len > 0.01) {
        state.targetFacing = Math.atan2(input.cursorAimX, input.cursorAimZ);
        state.facing = turnAngleWeighted(state.facing, state.targetFacing, 5.2, 10.0, dt);
      }
    }
    state.breathDirX = Math.sin(state.facing);
    state.breathDirZ = Math.cos(state.facing);

    // Subtle full-charge rumble
    if (state.breathCharge >= 0.95) {
      state.trauma = Math.max(state.trauma, 0.14);
    }

    // Release LMB -> unleash Black Flame torrent
    if (!input.breathHeld || input.breathReleased) {
      input.breathReleased = false;
      const power = state.breathCharge;
      const isFull = power >= 0.95;
      const isQuickPuff = power < BEAST_BREATH_MIN_CHARGE;
      state.action = 'breath_fire';
      state.actionTimer = 0;
      state.breathPower = power;
      state.breathScorchTimer = 0;
      state.actionDuration = isQuickPuff
        ? BEAST_BREATH_QUICK_PUFF_DURATION
        : BEAST_BREATH_MIN_DURATION +
          ((power - BEAST_BREATH_MIN_CHARGE) / (1 - BEAST_BREATH_MIN_CHARGE)) *
            (BEAST_BREATH_MAX_DURATION - BEAST_BREATH_MIN_DURATION);
      if (isFull) {
        state.hitstop = 0.045;
      }
      state.trauma = Math.max(state.trauma, isFull ? 0.82 : 0.26 + power * 0.42);
      events.breathFired = {
        x: state.x,
        z: state.z,
        dirX: state.breathDirX,
        dirZ: state.breathDirZ,
        power,
        fullCharge: isFull,
      };
    }
  } else if (state.action === 'breath_fire') {
    state.actionTimer += dt;
    state.y = 0;
    // Planted stance braced against recoil
    state.vx *= Math.exp(-14 * dt);
    state.vz *= Math.exp(-14 * dt);

    // Slow aiming sweep (~2.2 rad/s) toward cursor to torch an arc across the farm
    if (input.cursorAimX !== null && input.cursorAimZ !== null) {
      const len = Math.hypot(input.cursorAimX, input.cursorAimZ);
      if (len > 0.01) {
        state.targetFacing = Math.atan2(input.cursorAimX, input.cursorAimZ);
        state.facing = turnAngleWeighted(state.facing, state.targetFacing, 2.2, 6.0, dt);
      }
    }
    state.breathDirX = Math.sin(state.facing);
    state.breathDirZ = Math.cos(state.facing);

    const p = Math.min(1, state.actionTimer / Math.max(0.01, state.actionDuration));
    state.trauma = Math.max(state.trauma, (0.18 + state.breathPower * 0.34) * (1 - p * 0.45));

    if (state.actionTimer >= state.actionDuration) {
      const baseBreathCd =
        state.breathPower < BEAST_BREATH_MIN_CHARGE
          ? 0.75
          : Math.min(SKILL_COOLDOWNS.breath, 1.2 + state.breathPower * 1.0);
      state.cooldowns.breath = baseBreathCd * mods.cooldownMult * mods.breathCooldownMult;
      state.breathCharge = 0;
      state.breathPower = 0;
      state.action = hasMove ? (input.sprint ? 'run' : 'walk') : 'idle';
      state.actionTimer = 0;
      events.breathEnded = true;
    }
  } else {
    // Idle, Walk, or Run
    state.y = 0;
    const isSprinting = hasMove && input.sprint;
    const analogFactor = useAnalog && !isSprinting ? 0.45 + 0.55 * Math.min(1, analogMag) : 1.0;
    const walkSpd = BEAST_WALK_SPEED * mods.moveSpeedMult;
    const runSpd = BEAST_RUN_SPEED * mods.moveSpeedMult;
    const targetSpeed = (isSprinting ? runSpd : walkSpd) * analogFactor;
    const targetVx = hasMove ? moveVec.x * targetSpeed : 0;
    const targetVz = hasMove ? moveVec.z * targetSpeed : 0;
    const accel = hasMove ? (isSprinting ? 13 : 11) : 10;
    const blend = 1 - Math.exp(-accel * dt);
    state.vx += (targetVx - state.vx) * blend;
    state.vz += (targetVz - state.vz) * blend;

    const speed = Math.hypot(state.vx, state.vz);
    if (hasMove) {
      state.targetFacing = Math.atan2(moveVec.x, moveVec.z);
      const turnSpeedRatio = Math.min(1, speed / BEAST_RUN_SPEED);
      const maxTurnRate = 3.4 + turnSpeedRatio * 2.1;
      const turnLambda = 5.6 + turnSpeedRatio * 1.9;
      state.facing = turnAngleWeighted(
        state.facing,
        state.targetFacing,
        maxTurnRate,
        turnLambda,
        dt,
      );
    } else {
      state.targetFacing = state.facing;
    }

    if (speed > 0.35) {
      const isRunning = isSprinting || speed > walkSpd + 1.4;
      state.action = isRunning ? 'run' : 'walk';
      const next = clampWorldPos(state.x + state.vx * dt, state.z + state.vz * dt);
      state.x = next.x;
      state.z = next.z;

      // Distance-synced stomp cycle so feet never skate
      const strideStepDist = isRunning ? 2.35 : 1.65;
      const prevSteps = Math.floor(state.strideDistance / strideStepDist);
      state.strideDistance += speed * dt;
      state.stridePhase = (state.strideDistance / strideStepDist) * Math.PI;
      const nextSteps = Math.floor(state.strideDistance / strideStepDist);
      if (nextSteps > prevSteps) {
        events.footstep = true;
      }
    } else {
      state.action = 'idle';
      state.vx = 0;
      state.vz = 0;
    }
  }

  // Advance layered upper-body Ferocious Bite overlay (works seamlessly while walking/running!)
  if (state.biteActive) {
    state.biteTimer += dt;
    // Brief lunge step impulse (~1.0 world unit across 0.09s-0.17s) + bias facing toward bite aim
    if (state.biteTimer >= 0.09 && state.biteTimer < 0.17) {
      const next = clampWorldPos(
        state.x + state.biteDirX * 12.5 * dt,
        state.z + state.biteDirZ * 12.5 * dt,
      );
      state.x = next.x;
      state.z = next.z;
    }
    if (state.biteTimer < 0.18) {
      const aimAngle = Math.atan2(state.biteDirX, state.biteDirZ);
      state.facing = turnAngleWeighted(state.facing, aimAngle, 8.5, 12.0, dt);
    }
    if (!state.biteSnapped && state.biteTimer >= BEAST_BITE_SNAP_TIME) {
      state.biteSnapped = true;
      events.biteSnap = {
        x: state.x,
        z: state.z,
        dirX: state.biteDirX,
        dirZ: state.biteDirZ,
      };
    }
    if (state.biteTimer >= BEAST_BITE_DURATION) {
      state.biteActive = false;
      state.biteTimer = 0;
    }
  }

  // Enforce solid building collision ONLY when grounded (airborne Meteor Slam sails cleanly over roofs,
  // low-altitude Shadow-Wing Skim resolves Tier 2 demolition / Tier 3 wing-scrape directly in farmWorld,
  // and on the exact slamImpact frame we let destruction resolve first so demolished buildings open immediately!)
  if (
    colliders &&
    colliders.length > 0 &&
    !events.slamImpact &&
    state.y < 1.2 &&
    state.action !== 'leap_up' &&
    state.action !== 'leap_slam' &&
    state.action !== 'wing_dash'
  ) {
    const resolved = resolveBeastBuildingCollisions(
      state.x,
      state.z,
      BEAST_COLLISION_RADIUS,
      colliders,
    );
    if (resolved.hitId !== null) {
      const clamped = clampWorldPos(resolved.x, resolved.z);
      state.x = clamped.x;
      state.z = clamped.z;
    }
  }

  if (state.action !== 'breath_charge') {
    input.breathReleased = false;
  }
  if (state.action !== 'leap_charge') {
    input.slamReleased = false;
  }

  return events;
}

function computeClampedSlamTarget(
  state: BeastState,
  input: InputState,
  charge: number,
  rangeMult = 1.0,
): { x: number; z: number } {
  if (input.slamTargetX !== null && input.slamTargetZ !== null) {
    const dx = input.slamTargetX - state.x;
    const dz = input.slamTargetZ - state.z;
    const dist = Math.hypot(dx, dz);
    const maxRange = (6.5 + charge * (BEAST_SLAM_MAX_AIM_RANGE - 6.5)) * rangeMult;
    if (dist > maxRange && dist > 1e-4) {
      const s = maxRange / dist;
      return clampWorldPos(state.x + dx * s, state.z + dz * s);
    }
    return clampWorldPos(input.slamTargetX, input.slamTargetZ);
  }
  const dist = (5.5 + charge * 6.5) * rangeMult;
  return clampWorldPos(
    state.x + Math.sin(state.facing) * dist,
    state.z + Math.cos(state.facing) * dist,
  );
}

/**
 * Immediately interrupts `wing_dash` into a dramatic wing-scrape braking skid when slamming
 * into a still-standing Tier 3 landmark (Barn, Farmhouse, Windmill).
 */
export function triggerWingSkidStop(state: BeastState): void {
  state.action = 'wing_skid';
  state.actionTimer = 0;
  state.actionDuration = BEAST_WING_SKID_DURATION;
  state.y = 0;
  state.wingSkidSpeed = -5.5; // slight rebound recoil off the massive Tier 3 wall!
  state.wingSkidBlocked = true;
  state.trauma = Math.min(1, state.trauma + 0.65);
}

/**
 * Applies a snappy rate-limited 28-35ms micro hit-stop & strong directional camera shake punch
 * when plowing through a Tier 2 or Tier 3 building during Blazing Shadow-Wing Skim.
 */
export function applyWingStructureHitPunch(state: BeastState, tier: 2 | 3): boolean {
  state.trauma = Math.min(1, state.trauma + (tier === 3 ? 0.58 : 0.42));
  if (state.wingHitstopCooldown > 0) {
    return false;
  }
  state.hitstop = Math.max(state.hitstop, tier === 3 ? 0.035 : 0.028);
  state.wingHitstopCooldown = BEAST_WING_HITSTOP_COOLDOWN;
  return true;
}

/**
 * Oriented rectangular swath check used by Blazing Shadow-Wing Skim (`width ~7.0u`).
 * Returns `{ hit, perpSide }` where `perpSide` (-1 or +1) lets debris fling outward to left/right!
 */
export function pointInWingSwath(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  targetX: number,
  targetZ: number,
  targetRadius: number,
  halfWidth: number,
  forwardReach = 2.6,
  backReach = 1.6,
): { hit: boolean; perpSide: number } {
  const dx = targetX - originX;
  const dz = targetZ - originZ;
  const along = dx * dirX + dz * dirZ;
  if (along < -(backReach + targetRadius) || along > forwardReach + targetRadius) {
    return { hit: false, perpSide: 1 };
  }
  // Perpendicular signed offset along (-dirZ, dirX)
  const perp = dx * -dirZ + dz * dirX;
  if (Math.abs(perp) > halfWidth + targetRadius) {
    return { hit: false, perpSide: 1 };
  }
  return { hit: true, perpSide: perp >= 0 ? 1 : -1 };
}

export function pointInBreathCone(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  targetX: number,
  targetZ: number,
  targetRadius: number,
  coneLength: number,
  cosHalfAngle: number,
): boolean {
  const dx = targetX - originX;
  const dz = targetZ - originZ;
  const along = dx * dirX + dz * dirZ;
  if (along < -targetRadius * 0.5 || along > coneLength + targetRadius) {
    return false;
  }
  const perp = Math.abs(dx * -dirZ + dz * dirX);
  const tanHalf =
    Math.sqrt(Math.max(0, 1 - cosHalfAngle * cosHalfAngle)) / Math.max(0.01, cosHalfAngle);
  const baseHalfWidth = 0.65 + Math.max(0, along) * tanHalf;
  return perp <= baseHalfWidth + targetRadius;
}

export function circleOverlap(
  ax: number,
  az: number,
  ar: number,
  bx: number,
  bz: number,
  br: number,
): boolean {
  const dx = ax - bx;
  const dz = az - bz;
  const r = ar + br;
  return dx * dx + dz * dz <= r * r;
}

export function registerDestruction(
  stats: DestructionStats,
  category: 'poles' | 'fences' | 'crops' | 'trees' | 'props' | 'buildings',
  points = 1,
): void {
  stats[category] += 1;
  stats.total += points;
}

/**
 * Given a list of power-line spans connecting pole pairs (a, b),
 * returns which spans must snap when poleId is destroyed.
 */
export function findSpansToSnap(
  spans: ReadonlyArray<{ id: string; poleA: string; poleB: string; snapped: boolean }>,
  destroyedPoleId: string,
): Array<{ id: string; danglingFromPoleId: string }> {
  const results: Array<{ id: string; danglingFromPoleId: string }> = [];
  for (const span of spans) {
    if (span.snapped) continue;
    if (span.poleA === destroyedPoleId) {
      results.push({ id: span.id, danglingFromPoleId: span.poleB });
    } else if (span.poleB === destroyedPoleId) {
      results.push({ id: span.id, danglingFromPoleId: span.poleA });
    }
  }
  return results;
}
