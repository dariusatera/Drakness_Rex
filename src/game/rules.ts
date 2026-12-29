import {
  BEAST_BITE_DURATION,
  BEAST_BITE_SNAP_TIME,
  BEAST_BREATH_CHARGE_TIME,
  BEAST_BREATH_MAX_DURATION,
  BEAST_BREATH_MIN_CHARGE,
  BEAST_BREATH_MIN_DURATION,
  BEAST_BREATH_QUICK_PUFF_DURATION,
  BEAST_DASH_DURATION,
  BEAST_DASH_SPEED,
  BEAST_LEAP_HEIGHT,
  BEAST_LEAP_RECOVER_DURATION,
  BEAST_LEAP_SLAM_DURATION,
  BEAST_LEAP_UP_DURATION,
  BEAST_RUN_SPEED,
  BEAST_SLASH_DURATION,
  BEAST_WALK_SPEED,
  BeastState,
  DestructionStats,
  InputState,
  SKILL_COOLDOWNS,
  StepEvents,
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
    slashDirX: Math.sin(Math.PI * 0.68),
    slashDirZ: Math.cos(Math.PI * 0.68),
    slashFired: false,
    leapPeakY: BEAST_LEAP_HEIGHT,
    leapStartX: -3.5,
    leapStartZ: 3.0,
    leapTargetX: -3.5,
    leapTargetZ: 3.0,
    slamImpacted: false,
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

export function createInitialDestructionStats(): DestructionStats {
  return {
    total: 0,
    poles: 0,
    fences: 0,
    crops: 0,
    trees: 0,
    props: 0,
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
    slashBuffered: 0,
    dashBuffered: 0,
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

export function stepBeastSimulation(
  state: BeastState,
  input: InputState,
  rawDt: number,
): StepEvents {
  const dt = Math.min(Math.max(rawDt, 0), 0.05);

  const events: StepEvents = {
    footstep: false,
    leapStarted: false,
    slamImpact: null,
    slashTriggered: null,
    dashStarted: null,
    dashTrenchPoint: null,
    biteStarted: false,
    biteSnap: null,
    breathChargeStarted: false,
    breathFired: null,
    breathEnded: false,
  };

  // Decay trauma & input buffers in real dt
  state.trauma = Math.max(0, state.trauma - dt * 1.9);
  input.slamBuffered = Math.max(0, input.slamBuffered - dt);
  input.slashBuffered = Math.max(0, input.slashBuffered - dt);
  input.dashBuffered = Math.max(0, input.dashBuffered - dt);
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

  const kbRight = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const kbUp = (input.up ? 1 : 0) - (input.down ? 1 : 0);
  const analogMag = Math.hypot(input.moveAxisX, input.moveAxisY);
  const useAnalog = analogMag > 0.01;
  const rightAxis = useAnalog ? input.moveAxisX : kbRight;
  const upAxis = useAnalog ? input.moveAxisY : kbUp;
  const moveVec = screenInputToIsoWorld(rightAxis, upAxis);
  const hasMove = moveVec.x !== 0 || moveVec.z !== 0;

  const canStartSkill =
    state.action === 'idle' ||
    state.action === 'walk' ||
    state.action === 'run' ||
    (state.action === 'leap_recover' && state.actionTimer >= state.actionDuration * 0.55);

  if (canStartSkill) {
    if (input.slamBuffered > 0 && state.cooldowns.slam <= 0) {
      input.slamBuffered = 0;
      state.biteActive = false;
      state.cooldowns.slam = SKILL_COOLDOWNS.slam;
      state.action = 'leap_up';
      state.actionTimer = 0;
      state.actionDuration = BEAST_LEAP_UP_DURATION;
      state.slamImpacted = false;
      state.leapStartX = state.x;
      state.leapStartZ = state.z;
      const dirX = hasMove ? moveVec.x : Math.sin(state.facing);
      const dirZ = hasMove ? moveVec.z : Math.cos(state.facing);
      const leapDist = hasMove ? 7.5 : 3.2;
      const clampedTarget = clampWorldPos(
        state.x + dirX * leapDist,
        state.z + dirZ * leapDist,
      );
      state.leapTargetX = clampedTarget.x;
      state.leapTargetZ = clampedTarget.z;
      state.facing = Math.atan2(dirX, dirZ);
      state.targetFacing = state.facing;
      state.leapPeakY = BEAST_LEAP_HEIGHT;
      events.leapStarted = true;
    } else if (input.dashBuffered > 0 && state.cooldowns.dash <= 0) {
      input.dashBuffered = 0;
      state.biteActive = false;
      state.cooldowns.dash = SKILL_COOLDOWNS.dash;
      state.action = 'dash';
      state.actionTimer = 0;
      state.actionDuration = BEAST_DASH_DURATION;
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
      state.trenchEmitTimer = 0;
      state.trauma = Math.min(1, state.trauma + 0.35);
      events.dashStarted = {
        x: state.x,
        z: state.z,
        dirX: state.dashDirX,
        dirZ: state.dashDirZ,
      };
    } else if (input.slashBuffered > 0 && state.cooldowns.slash <= 0) {
      input.slashBuffered = 0;
      state.biteActive = false;
      state.cooldowns.slash = SKILL_COOLDOWNS.slash;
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
    } else if ((input.breathHeld || input.breathReleased) && state.cooldowns.breath <= 0) {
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
    } else if (input.biteBuffered > 0 && state.cooldowns.bite <= 0 && !state.biteActive) {
      // Upper-body Ferocious Bite overlay (runs alongside idle / walk / run without breaking locomotion!)
      input.biteBuffered = 0;
      state.cooldowns.bite = SKILL_COOLDOWNS.bite;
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
  if (state.action === 'leap_up') {
    state.actionTimer += dt;
    const p = Math.min(1, state.actionTimer / state.actionDuration);
    // Ease-out upward launch into swirling ball
    const easeOut = 1 - Math.pow(1 - p, 2.3);
    state.y = easeOut * state.leapPeakY;
    state.x = state.leapStartX + (state.leapTargetX - state.leapStartX) * (p * 0.85);
    state.z = state.leapStartZ + (state.leapTargetZ - state.leapStartZ) * (p * 0.85);
    state.vx = 0;
    state.vz = 0;

    if (state.actionTimer >= state.actionDuration) {
      state.action = 'leap_slam';
      state.actionTimer = 0;
      state.actionDuration = BEAST_LEAP_SLAM_DURATION;
    }
  } else if (state.action === 'leap_slam') {
    state.actionTimer += dt;
    const p = Math.min(1, state.actionTimer / state.actionDuration);
    // Accelerating vertical meteor slam downward
    const easeIn = p * p * p;
    state.y = state.leapPeakY * (1 - easeIn);
    state.x = state.leapStartX + (state.leapTargetX - state.leapStartX) * (0.85 + p * 0.15);
    state.z = state.leapStartZ + (state.leapTargetZ - state.leapStartZ) * (0.85 + p * 0.15);

    if (state.actionTimer >= state.actionDuration) {
      state.y = 0;
      const clamped = clampWorldPos(state.x, state.z);
      state.x = clamped.x;
      state.z = clamped.z;
      state.action = 'leap_recover';
      state.actionTimer = 0;
      state.actionDuration = BEAST_LEAP_RECOVER_DURATION;
      state.slamImpacted = true;
      state.hitstop = 0.06;
      state.trauma = 0.95;
      events.slamImpact = { x: state.x, z: state.z };
    }
  } else if (state.action === 'leap_recover') {
    state.actionTimer += dt;
    state.y = 0;
    state.vx *= Math.exp(-12 * dt);
    state.vz *= Math.exp(-12 * dt);
    if (state.actionTimer >= state.actionDuration) {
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
    const speed = BEAST_DASH_SPEED * speedCurve;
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
  } else if (state.action === 'breath_charge') {
    state.actionTimer += dt;
    state.y = 0;
    state.breathCharge = Math.min(1, state.breathCharge + dt / BEAST_BREATH_CHARGE_TIME);

    // Braced heavy stance: ~30% walk speed while inhaling
    const analogFactor = useAnalog ? 0.45 + 0.55 * Math.min(1, analogMag) : 1.0;
    const targetSpeed = BEAST_WALK_SPEED * 0.3 * analogFactor;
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
      state.cooldowns.breath =
        state.breathPower < BEAST_BREATH_MIN_CHARGE
          ? 0.75
          : Math.min(SKILL_COOLDOWNS.breath, 1.2 + state.breathPower * 1.0);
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
    const targetSpeed = (isSprinting ? BEAST_RUN_SPEED : BEAST_WALK_SPEED) * analogFactor;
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
      const isRunning = isSprinting || speed > BEAST_WALK_SPEED + 1.4;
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

  if (state.action !== 'breath_charge') {
    input.breathReleased = false;
  }

  return events;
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
  category: 'poles' | 'fences' | 'crops' | 'trees' | 'props',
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
