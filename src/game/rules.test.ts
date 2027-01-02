import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldBurnMask, BURN_MASK_SIZE, BURN_TEXELS_PER_CHUNK } from './burnMask';
import {
  generateChunkBlueprint,
  getChunkSockets,
  instantiateTemplateAtChunk,
  validateChunkBlueprint,
  worldToChunk,
} from './chunkGenerator';
import {
  ChunkStreamController,
  computeChunkLodBand,
  computeGrassLodFactor,
  computeTppFogBounds,
  getCircularChunkCoords,
  ISO_STREAM_RADIUS_CHUNKS,
  STREAM_HYSTERESIS_MARGIN,
} from './chunkManager';
import { CHUNK_TEMPLATES } from './chunkTemplates';
import { computeBloomMipSizes } from './fastBloom';
import {
  applyPresetToSettings,
  getDefaultGraphicsSettings,
  getTppDrawRadiusChunks,
  GRASS_DENSITY_FACTORS,
  MAX_GRASS_TUFTS_PER_CHUNK,
  patchGraphicsSettings,
  SHADOW_MAP_SIZES,
} from './graphicsSettings';
import {
  applyWingStructureHitPunch,
  circleIntersectsCollider,
  circleOverlap,
  clampWorldPos,
  computeTppPitchAimDistance,
  createEmptyInput,
  createInitialBeastState,
  createInitialDestructionStats,
  findSpansToSnap,
  pointInBreathCone,
  pointInWingSwath,
  registerDestruction,
  resolveBeastBuildingCollisions,
  screenInputToCameraWorld,
  screenInputToIsoWorld,
  stepBeastSimulation,
  triggerWingSkidStop,
} from './rules';
import {
  assignSkillToSlot,
  autoEquipSkill,
  clearLoadoutSlot,
  createInitialLoadout,
  isComboAvailable,
  SHADOW_WING_COMBO,
} from './skillRegistry';
import { computeBeastModifiers, createInitialAllocatedNodes } from './skillTree';
import { SlotInputRouter } from './slotInputRouter';
import {
  BEAST_BITE_DURATION,
  BEAST_BITE_SNAP_TIME,
  BEAST_BREATH_CHARGE_TIME,
  BEAST_BREATH_MAX_DURATION,
  BEAST_BREATH_MAX_LENGTH,
  BEAST_BREATH_MIN_DURATION,
  BEAST_BREATH_MIN_LENGTH,
  BEAST_BREATH_QUICK_PUFF_DURATION,
  BEAST_COLLISION_RADIUS,
  BEAST_DASH_DURATION,
  BEAST_LEAP_SLAM_DURATION,
  BEAST_LEAP_STAGE2_HEIGHT,
  BEAST_LEAP_STAGE2_UP_DURATION,
  BEAST_LEAP_UP_DURATION,
  BEAST_SLAM_AFTERSHOCK_DELAY,
  BEAST_SLAM_CHARGE_TIME,
  BEAST_SLAM_STAGE2_CANCEL_TIME,
  BEAST_SLAM_STAGE2_COOLDOWN,
  BEAST_SLASH_DURATION,
  BEAST_WALK_SPEED,
  BEAST_WING_DASH_COOLDOWN,
  BEAST_WING_DASH_DURATION,
  BEAST_WING_HALF_WIDTH,
  BEAST_WING_SKID_CANCEL_TIME,
  BEAST_WING_SKID_DURATION,
  CHUNK_SIZE,
  INPUT_BUFFER_WINDOW,
  SKILL_COOLDOWNS,
  StructureCollider,
  WORLD_HALF_EXTENT,
} from './types';

test('isometric input projection maps screen right and screen up orthogonally', () => {
  const right = screenInputToIsoWorld(1, 0);
  const up = screenInputToIsoWorld(0, 1);
  // Dot product must be 0 and both must be unit length
  assert.ok(Math.abs(Math.hypot(right.x, right.z) - 1) < 1e-6);
  assert.ok(Math.abs(Math.hypot(up.x, up.z) - 1) < 1e-6);
  assert.ok(Math.abs(right.x * up.x + right.z * up.z) < 1e-6);
  assert.ok(right.x > 0 && right.z < 0);
  assert.ok(up.x < 0 && up.z < 0);
});

test('beast walks smoothly and emits footsteps proportional to distance traveled', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.right = true;

  let steps = 0;
  const startX = state.x;
  for (let i = 0; i < 40; i++) {
    const ev = stepBeastSimulation(state, input, 0.025);
    if (ev.footstep) steps++;
  }

  assert.equal(state.action, 'walk');
  assert.ok(state.x > startX + 3, 'beast should move along +X when pressing right');
  assert.ok(steps >= 3, 'beast should emit footsteps during stride');
});

test('Meteor Leap & Ground Slam transitions through leap_up -> leap_slam -> impact -> recover', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.slamBuffered = INPUT_BUFFER_WINDOW;

  const startEv = stepBeastSimulation(state, input, 0.016);
  assert.equal(startEv.leapStarted, true);
  assert.equal(state.action, 'leap_up');
  assert.ok(state.cooldowns.slam > SKILL_COOLDOWNS.slam - 0.1);

  let maxY = 0;
  let impactEvent = null;
  const totalTime = BEAST_LEAP_UP_DURATION + BEAST_LEAP_SLAM_DURATION + 0.15;
  for (let t = 0; t < totalTime; t += 0.02) {
    const ev = stepBeastSimulation(state, input, 0.02);
    maxY = Math.max(maxY, state.y);
    if (ev.slamImpact) impactEvent = ev.slamImpact;
  }

  assert.ok(maxY > 9.0, 'beast should leap high into the air');
  assert.ok(impactEvent !== null, 'slam impact event should trigger on landing');
  assert.equal(state.y, 0);
  assert.ok(state.trauma > 0.5, 'slam should apply heavy camera shake trauma');
});

test('Shadow Smoke Slash fires claw wave and respects cooldown', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.slashBuffered = INPUT_BUFFER_WINDOW;

  let slashCount = 0;
  for (let t = 0; t < BEAST_SLASH_DURATION + 0.05; t += 0.02) {
    const ev = stepBeastSimulation(state, input, 0.02);
    if (ev.slashTriggered) slashCount++;
  }

  assert.equal(slashCount, 1);
  assert.ok(state.cooldowns.slash > 0);
});

test('Shadow Comet Dash rockets forward and emits ground trench points', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.right = true;
  input.dashBuffered = INPUT_BUFFER_WINDOW;

  const startX = state.x;
  let dashStarted = false;
  let trenchPoints = 0;

  for (let t = 0; t < BEAST_DASH_DURATION + 0.05; t += 0.02) {
    const ev = stepBeastSimulation(state, input, 0.02);
    if (ev.dashStarted) dashStarted = true;
    if (ev.dashTrenchPoint) trenchPoints++;
  }

  assert.equal(dashStarted, true);
  assert.ok(trenchPoints >= 6, 'dash should carve multiple ground trench points');
  assert.ok(Math.hypot(state.x - startX, state.z) > 10, 'dash should travel rapidly');
});

test('destruction stats and power-line snapping resolve correctly', () => {
  const stats = createInitialDestructionStats();
  registerDestruction(stats, 'poles', 5);
  registerDestruction(stats, 'fences', 2);
  assert.equal(stats.poles, 1);
  assert.equal(stats.fences, 1);
  assert.equal(stats.total, 7);

  assert.equal(circleOverlap(0, 0, 2, 3, 0, 1.5), true);
  assert.equal(circleOverlap(0, 0, 1, 5, 0, 1), false);

  const spans = [
    { id: 's1', poleA: 'p1', poleB: 'p2', snapped: false },
    { id: 's2', poleA: 'p2', poleB: 'p3', snapped: false },
    { id: 's3', poleA: 'p3', poleB: 'p4', snapped: true },
  ];
  const snapped = findSpansToSnap(spans, 'p2');
  assert.equal(snapped.length, 2);
  assert.equal(snapped[0].danglingFromPoleId, 'p1');
  assert.equal(snapped[1].danglingFromPoleId, 'p3');
});

test('beast sprints in run action when holding Shift (sprint) and travels faster than walk', () => {
  const walkState = createInitialBeastState();
  const walkInput = createEmptyInput();
  walkInput.right = true;
  const startX = walkState.x;
  for (let i = 0; i < 40; i++) {
    stepBeastSimulation(walkState, walkInput, 0.025);
  }
  const walkDist = walkState.x - startX;

  const runState = createInitialBeastState();
  const runInput = createEmptyInput();
  runInput.right = true;
  runInput.sprint = true;
  for (let i = 0; i < 40; i++) {
    stepBeastSimulation(runState, runInput, 0.025);
  }
  const runDist = runState.x - startX;

  assert.equal(walkState.action, 'walk');
  assert.equal(runState.action, 'run');
  assert.ok(runDist > walkDist * 1.7, `expected runDist (${runDist}) > walkDist*1.7 (${walkDist * 1.7})`);

  // Right-click / aimed dash should dash toward aimDirX/Z
  const dashState = createInitialBeastState();
  const dashInput = createEmptyInput();
  dashInput.aimDirX = 0;
  dashInput.aimDirZ = -1;
  dashInput.dashBuffered = INPUT_BUFFER_WINDOW;
  const dashEv = stepBeastSimulation(dashState, dashInput, 0.016);
  assert.ok(dashEv.dashStarted !== null);
  assert.ok(dashState.dashDirZ < -0.95);
  assert.equal(dashInput.aimDirX, null);
  assert.equal(dashInput.aimDirZ, null);
});

test('beast turns with weighted angular rate instead of snapping instantaneously on reversal', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.right = true;
  input.sprint = true;

  // Build up running speed facing screen-right (+X, -Z)
  for (let i = 0; i < 30; i++) {
    stepBeastSimulation(state, input, 0.02);
  }
  const facingBefore = state.facing;

  // Reverse immediately to screen-left (-X, +Z)
  input.right = false;
  input.left = true;
  const dt = 0.02;
  stepBeastSimulation(state, input, dt);

  const rawDelta = Math.abs(Math.atan2(Math.sin(state.facing - facingBefore), Math.cos(state.facing - facingBefore)));
  const angVel = rawDelta / dt;
  const remaining = Math.abs(Math.atan2(Math.sin(state.targetFacing - state.facing), Math.cos(state.targetFacing - state.facing)));

  assert.ok(angVel <= 6.5, `expected weighted turn rate <= 6.5 rad/s, got ${angVel.toFixed(2)}`);
  assert.ok(remaining > 1.0, `expected beast still turning toward targetFacing, remaining=${remaining.toFixed(2)}`);

  // Should converge cleanly over ~0.8s
  for (let i = 0; i < 40; i++) {
    stepBeastSimulation(state, input, 0.02);
  }
  const finalRemaining = Math.abs(Math.atan2(Math.sin(state.targetFacing - state.facing), Math.cos(state.targetFacing - state.facing)));
  assert.ok(finalRemaining < 0.25, `expected turn to converge, remaining=${finalRemaining.toFixed(2)}`);
});

test('analog stick input supports 360-degree steering and proportional walk speed', () => {
  const slowState = createInitialBeastState();
  const slowInput = createEmptyInput();
  slowInput.moveAxisX = 0.35;
  slowInput.moveAxisY = 0;

  const fullState = createInitialBeastState();
  const fullInput = createEmptyInput();
  fullInput.moveAxisX = 0.92;
  fullInput.moveAxisY = 0.39; // non-45 degree angle

  for (let i = 0; i < 40; i++) {
    stepBeastSimulation(slowState, slowInput, 0.025);
    stepBeastSimulation(fullState, fullInput, 0.025);
  }

  const slowSpeed = Math.hypot(slowState.vx, slowState.vz);
  const fullSpeed = Math.hypot(fullState.vx, fullState.vz);
  assert.equal(slowState.action, 'walk');
  assert.equal(fullState.action, 'walk');
  assert.ok(fullSpeed > slowSpeed * 1.25, `expected full analog (${fullSpeed.toFixed(2)}) > slow*1.25 (${(slowSpeed * 1.25).toFixed(2)})`);

  // Verify holding sprint with analog stick reaches run action
  const sprintState = createInitialBeastState();
  const sprintInput = createEmptyInput();
  sprintInput.moveAxisX = 0.8;
  sprintInput.moveAxisY = -0.2;
  sprintInput.sprint = true;
  for (let i = 0; i < 40; i++) {
    stepBeastSimulation(sprintState, sprintInput, 0.025);
  }
  assert.equal(sprintState.action, 'run');
  assert.ok(Math.hypot(sprintState.vx, sprintState.vz) > 10.5);
});

test('Black Flame Breath charges over 1.1s at ~30% speed, fires on release, scales duration & cooldown', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.breathHeld = true;
  input.right = true;

  // Start charging
  const startEv = stepBeastSimulation(state, input, 0.02);
  assert.equal(startEv.breathChargeStarted, true);
  assert.equal(state.action, 'breath_charge');

  // Hold past full charge time (1.1s)
  for (let i = 0; i < 60; i++) {
    stepBeastSimulation(state, input, 0.02);
  }
  assert.equal(state.breathCharge, 1);
  const chargeSpeed = Math.hypot(state.vx, state.vz);
  assert.ok(
    chargeSpeed <= BEAST_WALK_SPEED * 0.35,
    `expected braced charge speed <= 35% walk, got ${chargeSpeed.toFixed(2)}`,
  );

  // Release LMB -> fires full-charge breath with hitstop & max duration
  input.breathHeld = false;
  input.breathReleased = true;
  input.cursorAimX = 1;
  input.cursorAimZ = 0;
  const fireEv = stepBeastSimulation(state, input, 0.02);
  assert.ok(fireEv.breathFired !== null);
  assert.equal(fireEv.breathFired?.fullCharge, true);
  assert.equal(state.action, 'breath_fire');
  assert.ok(state.hitstop > 0, 'full charge should trigger brief impact hitstop');
  assert.ok(Math.abs(state.actionDuration - BEAST_BREATH_MAX_DURATION) < 1e-6);

  // Advance past hitstop & verify slow aiming sweep while firing
  const facingBefore = state.facing;
  for (let i = 0; i < 10; i++) {
    stepBeastSimulation(state, input, 0.02);
  }
  const facingAfter = state.facing;
  assert.notEqual(facingAfter, facingBefore, 'should slowly sweep aim toward cursor while firing');

  // Advance until breath ends -> cooldown applied
  for (let i = 0; i < 60; i++) {
    stepBeastSimulation(state, input, 0.02);
  }
  assert.notEqual(state.action, 'breath_fire');
  assert.ok(state.cooldowns.breath > 1.5 && state.cooldowns.breath <= SKILL_COOLDOWNS.breath);

  // Quick-puff (< 0.12 charge)
  const puffState = createInitialBeastState();
  const puffInput = createEmptyInput();
  puffInput.breathHeld = true;
  stepBeastSimulation(puffState, puffInput, 0.02);
  puffInput.breathHeld = false;
  puffInput.breathReleased = true;
  const puffEv = stepBeastSimulation(puffState, puffInput, 0.02);
  assert.ok(puffEv.breathFired !== null);
  assert.equal(puffEv.breathFired?.fullCharge, false);
  assert.equal(puffState.actionDuration, BEAST_BREATH_QUICK_PUFF_DURATION);
  assert.equal(BEAST_BREATH_CHARGE_TIME, 1.1);
  assert.equal(BEAST_BREATH_MIN_DURATION, 0.5);
  assert.equal(BEAST_BREATH_MAX_DURATION, 1.15);
  assert.equal(BEAST_BREATH_MIN_LENGTH, 5.5);
  assert.equal(BEAST_BREATH_MAX_LENGTH, 13.0);
});

test('pointInBreathCone accurately classifies targets in front cone vs behind/side/far', () => {
  const cos22 = Math.cos((22 * Math.PI) / 180);
  // Straight ahead inside cone
  assert.equal(pointInBreathCone(0, 0, 1, 0, 6, 0, 0.5, 10, cos22), true);
  // Near throat slightly off-axis
  assert.equal(pointInBreathCone(0, 0, 1, 0, 0.5, 0.8, 0.3, 10, cos22), true);
  // Behind mouth
  assert.equal(pointInBreathCone(0, 0, 1, 0, -3, 0, 0.5, 10, cos22), false);
  // Far outside side angle
  assert.equal(pointInBreathCone(0, 0, 1, 0, 5, 7, 0.5, 10, cos22), false);
  // Past max range
  assert.equal(pointInBreathCone(0, 0, 1, 0, 13, 0, 0.5, 10, cos22), false);
});

test('Ferocious Bite layers cleanly over walking, triggers jaw snap at 0.14s, and applies 0.48s cooldown', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.right = true;
  input.biteBuffered = INPUT_BUFFER_WINDOW;

  const startEv = stepBeastSimulation(state, input, 0.02);
  assert.equal(startEv.biteStarted, true);
  assert.equal(state.biteActive, true);
  assert.equal(state.action, 'walk', 'bite must not interrupt walk locomotion');
  assert.ok(state.cooldowns.bite >= SKILL_COOLDOWNS.bite - 0.03);

  let snapCount = 0;
  let snapTime = -1;
  for (let i = 1; i <= 25; i++) {
    const ev = stepBeastSimulation(state, input, 0.02);
    if (ev.biteSnap) {
      snapCount++;
      snapTime = state.biteTimer;
    }
  }

  assert.equal(snapCount, 1, 'bite should emit exactly one jaw-snap event');
  assert.ok(
    snapTime >= BEAST_BITE_SNAP_TIME && snapTime <= BEAST_BITE_SNAP_TIME + 0.03,
    `expected jaw snap near ${BEAST_BITE_SNAP_TIME}s, got ${snapTime}`,
  );
  assert.equal(state.biteActive, false, `bite overlay should finish after ${BEAST_BITE_DURATION}s`);
  assert.equal(state.action, 'walk');
});

test('Meteor Slam Stage 2 charges over 0.85s at ~20% walk speed, fires apex flare, 50ms hitstop, wave 2 aftershock at 0.14s, roar finisher, and cancels early after 0.25s', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.slamHeld = true;
  input.right = true;
  input.slamTargetX = 6.5;
  input.slamTargetZ = -3.0;

  const startEv = stepBeastSimulation(state, input, 0.02);
  assert.equal(startEv.slamChargeStarted, true);
  assert.equal(state.action, 'leap_charge');

  // Hold past 0.85s full charge
  for (let i = 0; i < 45; i++) {
    stepBeastSimulation(state, input, 0.02);
  }
  assert.equal(state.slamCharge, 1);
  const chargeSpeed = Math.hypot(state.vx, state.vz);
  assert.ok(
    chargeSpeed <= BEAST_WALK_SPEED * 0.25,
    `expected meteor charge movement <= 25% walk speed, got ${chargeSpeed.toFixed(2)}`,
  );

  // Release at full charge -> Stage 2 launch with 4.2s cooldown & higher peak
  input.slamHeld = false;
  input.slamReleased = true;
  input.right = false;
  const launchEv = stepBeastSimulation(state, input, 0.02);
  assert.equal(launchEv.leapStarted, true);
  assert.equal(state.action, 'leap_up');
  assert.equal(state.slamStage, 2);
  assert.ok(state.cooldowns.slam >= BEAST_SLAM_STAGE2_COOLDOWN - 0.05);
  assert.equal(state.leapPeakY, BEAST_LEAP_STAGE2_HEIGHT);

  let maxY = 0;
  let apexFlared = false;
  let impactStage = 0;
  let hitstopAtImpact = 0;
  let aftershockFired = false;
  let aftershockDelay = -1;
  let roarFired = false;
  let timeSinceImpact = -1;

  const totalSim = BEAST_LEAP_STAGE2_UP_DURATION + BEAST_LEAP_SLAM_DURATION + 0.5;
  for (let t = 0; t < totalSim; t += 0.01) {
    const ev = stepBeastSimulation(state, input, 0.01);
    maxY = Math.max(maxY, state.y);
    if (ev.slamApexFlare) apexFlared = true;
    if (ev.slamImpact) {
      impactStage = ev.slamImpact.stage;
      hitstopAtImpact = state.hitstop;
      timeSinceImpact = 0;
    } else if (timeSinceImpact >= 0 && state.hitstop === 0) {
      timeSinceImpact += 0.01;
    }
    if (ev.slamAftershock) {
      aftershockFired = true;
      aftershockDelay = timeSinceImpact;
    }
    if (ev.slamRoarFinisher) {
      roarFired = true;
    }
    // Verify smooth early movement cancel after 0.25s of Stage 2 Roar Finisher
    if (state.action === 'leap_recover' && state.actionTimer >= BEAST_SLAM_STAGE2_CANCEL_TIME) {
      input.right = true;
      stepBeastSimulation(state, input, 0.01);
      assert.equal(state.action, 'walk', 'should allow early movement cancel after 0.25s on Stage 2 roar');
      break;
    }
  }

  assert.ok(maxY > 14.5, `Stage 2 should rocket higher than Stage 1, got maxY=${maxY.toFixed(2)}`);
  assert.equal(apexFlared, true, 'Stage 2 should emit apex molten flare event');
  assert.equal(impactStage, 2, 'Stage 2 impact should report stage === 2');
  assert.ok(Math.abs(hitstopAtImpact - 0.05) < 1e-6, 'Stage 2 impact should apply 50ms hitstop');
  assert.equal(aftershockFired, true, 'Stage 2 should fire Wave 2 rolling aftershock');
  assert.ok(
    aftershockDelay >= BEAST_SLAM_AFTERSHOCK_DELAY - 0.02 &&
      aftershockDelay <= BEAST_SLAM_AFTERSHOCK_DELAY + 0.03,
    `expected Wave 2 aftershock near ${BEAST_SLAM_AFTERSHOCK_DELAY}s, got ${aftershockDelay.toFixed(3)}s`,
  );
  assert.equal(roarFired, true, 'Stage 2 Phase 6 should trigger Predator Roar Finisher');

  // Partial charge release (< 0.95) must fire Stage 1 with standard cooldown
  const partialState = createInitialBeastState();
  const partialInput = createEmptyInput();
  partialInput.slamHeld = true;
  stepBeastSimulation(partialState, partialInput, 0.02);
  for (let i = 0; i < 15; i++) {
    stepBeastSimulation(partialState, partialInput, 0.02);
  }
  assert.ok(partialState.slamCharge < 0.95 && partialState.slamCharge > 0.2);
  partialInput.slamHeld = false;
  partialInput.slamReleased = true;
  const partialEv = stepBeastSimulation(partialState, partialInput, 0.02);
  assert.equal(partialEv.leapStarted, true);
  assert.equal(partialState.slamStage, 1);
  assert.ok(partialState.cooldowns.slam <= SKILL_COOLDOWNS.slam + 0.01);
  assert.equal(BEAST_SLAM_CHARGE_TIME, 0.85);
});

test('infinite world removes arena wall clamp, solid building collision, airborne pass-over, and walkable destroyed rubble work cleanly', () => {
  // Coordinates far beyond the legacy WORLD_HALF_EXTENT (54) are never clamped back
  const far = clampWorldPos(400, -320);
  assert.equal(far.x, 400);
  assert.equal(far.z, -320);

  // T-Rex walks, dashes, and aims Meteor Slam cleanly at far arbitrary world coordinates
  const farState = createInitialBeastState();
  farState.x = 400;
  farState.z = -320;
  const farInput = createEmptyInput();
  farInput.right = true;
  farInput.sprint = true;
  for (let i = 0; i < 25; i++) {
    stepBeastSimulation(farState, farInput, 0.02);
  }
  assert.ok(farState.x > 402, `expected free movement past 400, got ${farState.x}`);
  assert.ok(farState.z < -321, `expected free movement past -320, got ${farState.z}`);

  // Meteor Slam aim distance stays clamped to BEAST_SLAM_MAX_AIM_RANGE around the beast at (400, -320)
  farInput.right = false;
  farInput.slamHeld = true;
  farInput.slamTargetX = 480;
  farInput.slamTargetZ = -320;
  stepBeastSimulation(farState, farInput, 0.02);
  assert.ok(farState.leapTargetX > 405 && farState.leapTargetX < 425, `expected slam target near beast, got ${farState.leapTargetX}`);

  const barn: StructureCollider = {
    id: 'barn_main',
    x: 4,
    z: 0,
    halfW: 3,
    halfD: 3,
    radius: Math.hypot(3, 3),
    solid: true,
  };

  // Grounded walking into intact barn is pushed outside AABB by BEAST_COLLISION_RADIUS
  const push = resolveBeastBuildingCollisions(1.2, 0, BEAST_COLLISION_RADIUS, [barn]);
  assert.equal(push.hitId, 'barn_main');
  assert.ok(push.x <= barn.x - barn.halfW - BEAST_COLLISION_RADIUS + 1e-4);

  // Circle-vs-AABB destruction overlap accurately detects near edge
  assert.equal(circleIntersectsCollider(-0.5, 0, 2.0, barn), true);
  assert.equal(circleIntersectsCollider(-4.0, 0, 2.0, barn), false);

  // Airborne Meteor Slam passes freely over intact roofs without being pushed out
  const airState = createInitialBeastState();
  airState.x = 4;
  airState.z = 0;
  airState.y = 8.0;
  airState.action = 'leap_up';
  airState.actionTimer = 0.28;
  airState.actionDuration = BEAST_LEAP_UP_DURATION;
  airState.leapStartX = 0;
  airState.leapStartZ = 0;
  airState.leapTargetX = 8;
  airState.leapTargetZ = 0;
  const airInput = createEmptyInput();
  stepBeastSimulation(airState, airInput, 0.02, [barn]);
  assert.ok(airState.y > 4.0, 'airborne meteor must stay high over roof');
  assert.ok(airState.x > 1.5 && airState.x < 6.5, 'airborne meteor must not be pushed away from roof');

  // Once destroyed (`solid = false`), T-Rex stomps freely through the charred rubble footprint
  barn.solid = false;
  const walkThrough = resolveBeastBuildingCollisions(4, 0, BEAST_COLLISION_RADIUS, [barn]);
  assert.equal(walkThrough.hitId, null);
  assert.equal(walkThrough.x, 4);
  assert.equal(walkThrough.z, 0);

  // Building destruction stats track both smashed count and total points cleanly
  const stats = createInitialDestructionStats(16);
  assert.equal(stats.totalBuildings, 16);
  registerDestruction(stats, 'buildings', 60);
  registerDestruction(stats, 'buildings', 25);
  assert.equal(stats.buildings, 2);
  assert.equal(stats.total, 85);
});

test('WorldBurnMask stamps radial/cone burns, spreads strictly bounded embers, stops at roads/water, and resets cleanly', () => {
  const mask = new WorldBurnMask(WORLD_HALF_EXTENT);
  // Bake a thick grassy meadow everywhere except a dirt road at x in [4..8] and pond water at x < -10
  mask.bakeFuel((wx) => {
    if (wx < -10) return { fuel: 0, isWater: true };
    if (wx >= 4 && wx <= 8) return { fuel: 0, isWater: false };
    return { fuel: 0.96, isWater: false };
  });

  // Water cannot be burned
  mask.stampBurn(-14, 0, 3.0, 1.0, 1.0);
  assert.equal(mask.sampleAt(-14, 0).char, 0);
  assert.equal(mask.sampleAt(-14, 0).heat, 0);

  // Radial burn at (0, 0) ignites & creeps organically into adjacent tall grass, stopping at road & self-extinguishing
  mask.stampBurn(0, 0, 2.2, 1.0, 0.95);
  assert.ok(mask.sampleAt(0, 0).char > 0.9);
  assert.ok(mask.sampleAt(0, 0).heat > 0.9);
  assert.ok(mask.getActiveHeatCount() > 0);

  let ignitedCount = 0;
  for (let t = 0; t < 5.0; t += 1 / 30) {
    mask.update(1 / 30, () => {
      ignitedCount++;
    });
  }

  // Heat must fully cool down within 5s while char persists
  assert.equal(mask.getActiveHeatCount(), 0, 'all active grass heat should extinguish cleanly');
  assert.ok(mask.sampleAt(0, 0).char > 0.9, 'persistent char must remain after cooling');
  assert.ok(ignitedCount > 0, 'fire edge should gently ignite adjacent dense grass cells');
  // Fire must NEVER cross the zero-fuel dirt road or run away across the map
  assert.equal(mask.sampleAt(10, 0).char, 0, 'wildfire creep must stop cleanly at zero-fuel roads');
  assert.equal(mask.sampleAt(-7, 0).char, 0, 'wildfire creep must self-extinguish within ~2.2u and never burn whole map');

  // Incremental rolling brush builds up heat & char smoothly instead of snapping to 1.0 on frame 1
  mask.addBurnBrush(-5, 16, 1.5, 0.14, 0.10);
  const step1 = mask.sampleAt(-5, 16);
  assert.ok(step1.heat > 0.05 && step1.heat < 0.35, `expected gradual heat buildup on step 1, got ${step1.heat}`);
  assert.ok(step1.char > 0.03 && step1.char < 0.28, `expected gradual char buildup on step 1, got ${step1.char}`);
  for (let i = 0; i < 10; i++) {
    mask.addBurnBrush(-5, 16, 1.5, 0.14, 0.10);
  }
  assert.ok(mask.sampleAt(-5, 16).heat > 0.9, 'continuous rolling brush should build up to full heat');
  assert.ok(mask.sampleAt(-5, 16).char > 0.85, 'continuous rolling brush should build up to deep char');

  // Paved asphalt roads always carry zero fuel, mark isPaved=true, and still accept subtle soot
  const asphaltMask = new WorldBurnMask(WORLD_HALF_EXTENT);
  asphaltMask.bakeFuel((wx) =>
    wx >= -4 && wx <= 4
      ? { fuel: 0.9, isWater: false, isPaved: true }
      : { fuel: 0.9, isWater: false, isPaved: false },
  );
  assert.equal(asphaltMask.sampleAt(0, 0).fuel, 0, 'paved asphalt must enforce fuel = 0');
  assert.equal(asphaltMask.sampleAt(0, 0).isPaved, true, 'paved asphalt must report isPaved = true');
  assert.equal(asphaltMask.sampleAt(10, 0).isPaved, false);
  asphaltMask.addBurnBrush(0, 0, 1.8, 0.4, 0.4);
  assert.ok(asphaltMask.sampleAt(0, 0).char > 0.2, 'paved asphalt may keep subtle dark soot');
  asphaltMask.dispose();

  // Expanding shockwave ring scorches progressively from crater core outward without overshooting
  mask.stampBurnRing(20, 20, 0, 2.0, 8.0, 0.9, 0.9);
  assert.ok(mask.sampleAt(20, 20).char > 0.5, 'ring start should char impact core immediately');
  assert.equal(mask.sampleAt(25, 20).char, 0, 'outer radius must remain untouched before wave arrives');
  mask.stampBurnRing(20, 20, 1.5, 8.0, 8.0, 0.9, 0.9);
  assert.ok(mask.sampleAt(25, 20).char > 0.5, 'advancing ring should char outer perimeter as it passes');
  assert.equal(mask.sampleAt(31, 20).char, 0, 'area outside finalRadius must stay untouched');

  // Reset clears R & G cleanly while keeping baked Channel B fuel intact
  mask.reset();
  assert.equal(mask.getActiveHeatCount(), 0);
  assert.equal(mask.sampleAt(0, 0).char, 0);
  assert.equal(mask.sampleAt(0, 0).heat, 0);
  assert.ok(mask.sampleAt(0, 0).fuel > 0.9, 'reset must preserve baked grass fuel channel');
  assert.equal(mask.sampleAt(6, 0).fuel, 0, 'reset must preserve zero-fuel road mask');
  mask.dispose();
});

test('GraphicsSettings presets, custom overrides, shadow sizes, and grass density factors stay consistent', () => {
  const def = getDefaultGraphicsSettings();
  assert.equal(def.preset, 'high', 'desktop/non-DOM default should resolve to high preset');
  assert.equal(SHADOW_MAP_SIZES[def.shadowQuality], 2048);

  // Verify 4-tier chunky voxel grass budgets across 9 active (3x3) chunks
  const perChunk = MAX_GRASS_TUFTS_PER_CHUNK;
  const total3x3 = (factor: number) => Math.round(perChunk * factor) * 9;
  const lowTotal = total3x3(GRASS_DENSITY_FACTORS.low);
  const medTotal = total3x3(GRASS_DENSITY_FACTORS.medium);
  const highTotal = total3x3(GRASS_DENSITY_FACTORS.high);
  const ultraTotal = total3x3(GRASS_DENSITY_FACTORS.ultra);
  assert.ok(lowTotal >= 600 && lowTotal <= 800, `Low grass total expected 600-800, got ${lowTotal}`);
  assert.ok(medTotal >= 1500 && medTotal <= 1800, `Med grass total expected 1500-1800, got ${medTotal}`);
  assert.ok(highTotal >= 2400 && highTotal <= 3000, `High grass total expected 2400-3000, got ${highTotal}`);
  assert.ok(ultraTotal >= 3500 && ultraTotal <= 4500, `Ultra grass total expected 3500-4500, got ${ultraTotal}`);

  const low = applyPresetToSettings({ ...def, showFps: true }, 'low');
  assert.equal(low.preset, 'low');
  assert.equal(low.bloom, 'off');
  assert.equal(low.dynamicLights, false);
  assert.equal(low.renderScale, 50);
  assert.equal(low.showFps, true, 'applying a preset must preserve showFps preference');

  const custom = patchGraphicsSettings(low, { bloom: 'high' });
  assert.equal(custom.preset, 'custom', 'modifying an individual option should mark preset as custom');
  assert.equal(custom.bloom, 'high');

  const backToUltra = applyPresetToSettings(custom, 'ultra');
  assert.equal(backToUltra.preset, 'ultra');
  assert.equal(backToUltra.grassDensity, 'ultra');
  assert.equal(SHADOW_MAP_SIZES[backToUltra.shadowQuality], 2048, 'Ultra shadow map must be capped at 2048 for 60 FPS');
  assert.equal(backToUltra.renderScale, 100);
});

test('Comet Dash Stage 2 (Wing Skim) cancels leap_charge without Meteor cooldown, ignores later SPACE release, covers ~22-26u, and early-cancels skid after 0.20s', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();

  // 1. Start charging Meteor Slam (Hold SPACE)
  input.slamHeld = true;
  const chargeEv = stepBeastSimulation(state, input, 0.02);
  assert.equal(chargeEv.slamChargeStarted, true);
  assert.equal(state.action, 'leap_charge');
  for (let i = 0; i < 12; i++) {
    stepBeastSimulation(state, input, 0.02);
  }
  assert.ok(state.slamCharge > 0.2);

  // 2. Press RMB / K while holding SPACE -> Meteor Charge Cancel Combo into Wing Skim!
  input.aimDirX = 1;
  input.aimDirZ = 0;
  input.wingDashBuffered = INPUT_BUFFER_WINDOW;
  const startX = state.x;
  const startZ = state.z;
  const comboEv = stepBeastSimulation(state, input, 0.02);
  assert.ok(comboEv.wingDashStarted, 'should emit wingDashStarted event');
  assert.equal(comboEv.leapStarted, false, 'must NOT trigger Meteor Slam launch');
  assert.equal(state.action, 'wing_dash');
  assert.equal(state.dashStage, 2);
  assert.equal(state.slamCharge, 0, 'Meteor charge must reset cleanly');
  assert.equal(state.cooldowns.slam, 0, 'must NOT consume Meteor Slam cooldown');
  assert.ok(
    Math.abs(state.cooldowns.dash - BEAST_WING_DASH_COOLDOWN) < 0.03,
    `expected Stage 2 dash cooldown ~${BEAST_WING_DASH_COOLDOWN}s, got ${state.cooldowns.dash}`,
  );

  // 3. Releasing SPACE mid-flight must NOT accidentally trigger Meteor Slam
  input.slamHeld = false;
  input.slamReleased = true;
  let skimPulses = 0;
  let skidStarted = false;
  let maxHoverY = 0;
  for (let t = 0; t < BEAST_WING_DASH_DURATION + 0.08; t += 0.02) {
    const ev = stepBeastSimulation(state, input, 0.02);
    assert.equal(ev.leapStarted, false, 'releasing SPACE during wing_dash must never fire Meteor Slam');
    if (ev.wingSkimPulse) skimPulses++;
    if (state.action === 'wing_dash') maxHoverY = Math.max(maxHoverY, state.y);
    if (ev.wingSkidStarted) {
      skidStarted = true;
      break;
    }
  }

  const distTraveled = Math.hypot(state.x - startX, state.z - startZ);
  assert.equal(skidStarted, true, 'wing_dash must transition cleanly into Phase 3 wing_skid');
  assert.equal(state.action, 'wing_skid');
  assert.ok(skimPulses >= 8, `expected continuous wingSkimPulse ticks, got ${skimPulses}`);
  assert.ok(maxHoverY >= 1.0 && maxHoverY <= 1.4, `expected low-altitude skim height ~1.05-1.35, got ${maxHoverY.toFixed(2)}`);
  assert.ok(
    distTraveled >= 20 && distTraveled <= 27,
    `expected ~22-26u horizontal skim distance, got ${distTraveled.toFixed(2)}`,
  );

  // 4. Phase 3 Braking Skid early-cancels smoothly into movement after 0.20s
  assert.equal(BEAST_WING_SKID_CANCEL_TIME, 0.2);
  assert.equal(BEAST_WING_SKID_DURATION, 0.34);
  input.right = true;
  for (let t = 0; t < 0.16; t += 0.02) {
    stepBeastSimulation(state, input, 0.02);
  }
  assert.equal(state.action, 'wing_skid', 'must stay in braking skid before 0.20s cancel window');
  for (let t = 0; t < 0.08; t += 0.02) {
    stepBeastSimulation(state, input, 0.02);
  }
  assert.equal(state.action, 'walk', 'should early-cancel cleanly into walk once >= 0.20s');
});

test('Wide wingspan swath hitbox covers ~7.0u width with left/right fling sides and Tier 3 skid stop works', () => {
  // Flight heading along +X (dirX=1, dirZ=0), perpendicular axis is (0, +1)
  const centerHit = pointInWingSwath(0, 0, 1, 0, 1.5, 0, 0.5, BEAST_WING_HALF_WIDTH);
  assert.equal(centerHit.hit, true);

  const leftWingHit = pointInWingSwath(0, 0, 1, 0, 1.0, 3.2, 0.4, BEAST_WING_HALF_WIDTH);
  assert.equal(leftWingHit.hit, true);
  assert.equal(leftWingHit.perpSide, 1);

  const rightWingHit = pointInWingSwath(0, 0, 1, 0, 1.0, -3.2, 0.4, BEAST_WING_HALF_WIDTH);
  assert.equal(rightWingHit.hit, true);
  assert.equal(rightWingHit.perpSide, -1);

  const outsideWing = pointInWingSwath(0, 0, 1, 0, 1.0, 5.2, 0.4, BEAST_WING_HALF_WIDTH);
  assert.equal(outsideWing.hit, false);

  const behindTail = pointInWingSwath(0, 0, 1, 0, -4.0, 0, 0.4, BEAST_WING_HALF_WIDTH);
  assert.equal(behindTail.hit, false);

  // Tier 3 wing-scrape skid stop helper transitions cleanly with recoil
  const blockedState = createInitialBeastState();
  blockedState.action = 'wing_dash';
  blockedState.y = 1.2;
  assert.equal(applyWingStructureHitPunch(blockedState, 2), true);
  assert.ok(blockedState.hitstop >= 0.025 && blockedState.hitstop <= 0.035);
  assert.equal(applyWingStructureHitPunch(blockedState, 3), false, 'rapid second building smash must rate-limit hitstop');
  triggerWingSkidStop(blockedState);
  assert.equal(blockedState.action, 'wing_skid');
  assert.equal(blockedState.y, 0);
  assert.equal(blockedState.wingSkidBlocked, true);
  assert.ok(blockedState.wingSkidSpeed < 0);
});

test('5-slot loadout starts with Bite only, auto-equips unlocked skills, and gates Wing Combo on BOTH equipped', () => {
  const lv1Alloc = createInitialAllocatedNodes();
  const lv1Mods = computeBeastModifiers(lv1Alloc);
  let loadout = createInitialLoadout();
  assert.deepEqual(loadout, ['bite', null, null, null, null]);

  // Locked skills in non-equipped/empty slots cannot trigger
  const router = new SlotInputRouter();
  const state = createInitialBeastState();
  const input = createEmptyInput();
  router.onSlotDown(1, state, input, lv1Mods, loadout);
  stepBeastSimulation(state, input, 0.02, undefined, lv1Mods);
  assert.equal(state.action, 'idle');

  // Auto-equip Slam -> Slot 2, Dash -> Slot 3
  loadout = autoEquipSkill(loadout, 'meteor_slam');
  loadout = autoEquipSkill(loadout, 'comet_dash');
  assert.deepEqual(loadout, ['bite', 'meteor_slam', 'comet_dash', null, null]);

  // Even with unlock_wing_combo allocated, combo requires BOTH meteor_slam AND comet_dash equipped
  const fullAlloc = createInitialAllocatedNodes();
  fullAlloc.add('unlock_slam');
  fullAlloc.add('unlock_dash');
  fullAlloc.add('unlock_wing_combo');
  const comboMods = computeBeastModifiers(fullAlloc);
  assert.equal(isComboAvailable(SHADOW_WING_COMBO, comboMods, loadout), true);

  const withoutDash = clearLoadoutSlot(loadout, 2);
  assert.equal(isComboAvailable(SHADOW_WING_COMBO, comboMods, withoutDash), false);
});

test('SlotInputRouter supports rebound Slam (Slot 1) + Dash (Slot 4) for Stage 2 Hold & Wing Skim without accidental slam', () => {
  const alloc = createInitialAllocatedNodes();
  alloc.add('unlock_slam');
  alloc.add('unlock_slam_stage2');
  alloc.add('unlock_dash');
  alloc.add('unlock_wing_combo');
  const mods = computeBeastModifiers(alloc);

  // Rebind Meteor Slam to Slot 1 (index 1) and Comet Dash to Slot 4 (index 4)
  let loadout = createInitialLoadout();
  loadout = assignSkillToSlot(loadout, 'meteor_slam', 1);
  loadout = assignSkillToSlot(loadout, 'comet_dash', 4);
  assert.equal(loadout[1], 'meteor_slam');
  assert.equal(loadout[4], 'comet_dash');

  const router = new SlotInputRouter();
  const state = createInitialBeastState();
  const input = createEmptyInput();

  // Hold Slot 1 (Meteor Slam) past Stage 2 hold threshold (0.25s) -> enters leap_charge
  router.onSlotDown(1, state, input, mods, loadout);
  for (let i = 0; i < 16; i++) {
    router.step(0.02, input, mods, loadout);
    stepBeastSimulation(state, input, 0.02, undefined, mods);
  }
  assert.equal(state.action, 'leap_charge');
  assert.equal(router.isWingComboWindowActive(state, mods, loadout), true);

  // Press Slot 4 (Comet Dash) while holding Slot 1 -> cancels into Blazing Shadow-Wing Skim!
  const res = router.onSlotDown(4, state, input, mods, loadout, { x: 1, z: 0 });
  assert.equal(res.triggeredCombo, true);
  stepBeastSimulation(state, input, 0.02, undefined, mods);
  assert.equal(state.action, 'wing_dash');
  assert.equal(state.cooldowns.slam, 0, 'slam cooldown must NOT be consumed on Wing Skim cancel');

  // Releasing Slot 1 (Meteor Slam) after combo cancel must NOT fire accidental Meteor Slam!
  router.onSlotUp(1, input, loadout);
  assert.equal(input.slamBuffered, 0);
  assert.equal(input.slamReleased, false);
  stepBeastSimulation(state, input, 0.02, undefined, mods);
  assert.equal(state.action, 'wing_dash');
});

test('screenInputToCameraWorld matches ISO at 45° and aligns movement across 0°, 90°, 180°, 270°', () => {
  const isoR = screenInputToIsoWorld(1, 0);
  const camR = screenInputToCameraWorld(1, 0, Math.PI / 4);
  const isoU = screenInputToIsoWorld(0, 1);
  const camU = screenInputToCameraWorld(0, 1, Math.PI / 4);
  assert.ok(Math.hypot(isoR.x - camR.x, isoR.z - camR.z) < 1e-6);
  assert.ok(Math.hypot(isoU.x - camU.x, isoU.z - camU.z) < 1e-6);

  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const fwd = screenInputToCameraWorld(0, 1, yaw);
    const right = screenInputToCameraWorld(1, 0, yaw);
    assert.ok(Math.abs(Math.hypot(fwd.x, fwd.z) - 1) < 1e-6);
    assert.ok(Math.abs(Math.hypot(right.x, right.z) - 1) < 1e-6);
    assert.ok(Math.abs(fwd.x * right.x + fwd.z * right.z) < 1e-6);
    // Camera sits at (+sin(yaw), +cos(yaw)), so W (forward) points toward (-sin(yaw), -cos(yaw))
    assert.ok(Math.abs(fwd.x - -Math.sin(yaw)) < 1e-6);
    assert.ok(Math.abs(fwd.z - -Math.cos(yaw)) < 1e-6);
  }

  // Simulation honors custom cameraYaw: at yaw = PI, camera is at -Z looking toward +Z, so W walks +Z
  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.up = true;
  const startZ = state.z;
  for (let i = 0; i < 20; i++) {
    stepBeastSimulation(state, input, 0.025, undefined, undefined, Math.PI);
  }
  assert.ok(state.z > startZ + 1.5, `Expected W at yaw=PI to move +Z, got delta=${state.z - startZ}`);
});

test('computeTppPitchAimDistance maps pitch monotonically without horizon snap-back', () => {
  const maxRange = 37.6;
  const minRange = 3.8;

  const atHorizon = computeTppPitchAimDistance(0.14, maxRange, minRange);
  assert.equal(atHorizon, maxRange, 'Looking toward horizon must reach full maxRange');

  const atSteep = computeTppPitchAimDistance(1.12, maxRange, minRange);
  assert.equal(atSteep, minRange, 'Looking steeply down must clamp to minRange');

  let prev = Infinity;
  for (const pitch of [0.16, 0.3, 0.45, 0.6, 0.78, 0.92, 1.05]) {
    const d = computeTppPitchAimDistance(pitch, maxRange, minRange);
    assert.ok(d <= prev + 1e-6, `Expected distance to decrease monotonically at pitch=${pitch}`);
    prev = d;
  }
});

test('Meteor Slam lands on exact previewed target even if touch target clears on release', () => {
  const state = createInitialBeastState();
  const input = createEmptyInput();
  const aimX = state.x + 12.0;
  const aimZ = state.z + 5.0;
  input.slamHeld = true;
  input.slamTargetX = aimX;
  input.slamTargetZ = aimZ;

  // Charge to full Stage 2 while aiming at (aimX, aimZ)
  for (let i = 0; i < 95; i++) {
    stepBeastSimulation(state, input, 0.01);
  }
  assert.equal(state.action, 'leap_charge');
  const previewX = state.leapTargetX;
  const previewZ = state.leapTargetZ;
  assert.ok(Math.hypot(previewX - aimX, previewZ - aimZ) < 0.05);

  // Simulate touch finger lift clearing slamTargetX/Z on the release frame
  input.slamHeld = false;
  input.slamReleased = true;
  input.slamTargetX = null;
  input.slamTargetZ = null;

  let impact: { x: number; z: number } | null = null;
  for (let i = 0; i < 160; i++) {
    const ev = stepBeastSimulation(state, input, 0.01);
    if (ev.slamImpact) {
      impact = { x: ev.slamImpact.x, z: ev.slamImpact.z };
      break;
    }
  }
  assert.ok(impact !== null, 'Expected Meteor Slam to impact');
  assert.ok(Math.abs(impact.x - previewX) < 1e-3, `Expected impact.x=${previewX}, got ${impact.x}`);
  assert.ok(Math.abs(impact.z - previewZ) < 1e-3, `Expected impact.z=${previewZ}, got ${impact.z}`);
});

test('deterministic shared-edge socket hashing matches all neighboring chunks and pins starter_homestead at (0, 0)', () => {
  for (const seed of [1337, 4242, 99991]) {
    const originBp = generateChunkBlueprint(seed, 0, 0);
    assert.equal(originBp.templateId, 'starter_homestead');
    assert.deepEqual(originBp.sockets, { N: 'road', E: 'road', S: 'road', W: 'road' });

    for (let cx = -6; cx <= 6; cx++) {
      for (let cz = -6; cz <= 6; cz++) {
        const s = getChunkSockets(seed, cx, cz);
        const east = getChunkSockets(seed, cx + 1, cz);
        const south = getChunkSockets(seed, cx, cz + 1);
        assert.equal(
          s.E,
          east.W,
          `seed=${seed} (${cx},${cz}).E=${s.E} must equal (${cx + 1},${cz}).W=${east.W}`,
        );
        assert.equal(
          s.S,
          south.N,
          `seed=${seed} (${cx},${cz}).S=${s.S} must equal (${cx},${cz + 1}).N=${south.N}`,
        );
      }
    }
  }
});

test('all chunk templates in all 4 rotations and generated chunks have zero overlaps and clean road clearances', () => {
  const issues: string[] = [];
  for (const template of CHUNK_TEMPLATES) {
    for (const rot of [0, 1, 2, 3] as const) {
      const bp = instantiateTemplateAtChunk(template, rot, 1337, 0, 0, false);
      issues.push(...validateChunkBlueprint(bp));
    }
  }

  for (let cx = -4; cx <= 4; cx++) {
    for (let cz = -4; cz <= 4; cz++) {
      const bp = generateChunkBlueprint(1337, cx, cz);
      issues.push(...validateChunkBlueprint(bp));
    }
  }

  assert.equal(issues.length, 0, `Expected 0 layout issues, found:\n${issues.slice(0, 15).join('\n')}`);
});

test('3x3 ChunkStreamController handles hysteresis, max-1-chunk/frame streaming, destruction persistence, and reset', () => {
  const ctrl = new ChunkStreamController(1337);
  const init = ctrl.initImmediate(0, 0);
  assert.equal(init.length, 9);
  assert.equal(init[0].key, '0,0', 'starter chunk (0,0) must load first');
  assert.equal(ctrl.getLoadedKeys().size, 9);

  // Within hysteresis buffer (18.0 -> 19.5 < 18 + 2.5): ZERO unloads or reloads!
  const insideHysteresis = ctrl.updateFocus(CHUNK_SIZE / 2 + STREAM_HYSTERESIS_MARGIN - 1.0, 0, 1, 0);
  assert.equal(insideHysteresis.centerChanged, false);
  assert.equal(insideHysteresis.toUnload.length, 0);
  assert.equal(insideHysteresis.toLoadOne, null);

  // Record destruction in (0, 0) before leaving
  ctrl.recordBuildingHp('0,0', 'b_0', 0);
  ctrl.recordBuildingHp('0,0', 'b_1', 2);
  ctrl.recordDestroyedFence('0,0', 'f_3');
  ctrl.recordTrampledCrop('0,0', 12);
  ctrl.recordDestroyedTree('0,0', 't_0');

  // Cross hysteresis east into chunk (1, 0): unloads 3 trailing chunks, loads at most 1 frontier chunk per frame
  const step1 = ctrl.updateFocus(CHUNK_SIZE / 2 + STREAM_HYSTERESIS_MARGIN + 0.5, 0, 1, 0);
  assert.equal(step1.centerChanged, true);
  assert.equal(step1.centerCx, 1);
  assert.equal(step1.toUnload.length, 3);
  assert.ok(step1.toLoadOne !== null);
  assert.equal(step1.toLoadOne!.cx, 2, 'frontier chunk ahead of movement direction should load first');
  assert.equal(ctrl.getPendingCount(), 2);

  const step2 = ctrl.updateFocus(CHUNK_SIZE, 0, 1, 0);
  assert.equal(step2.centerChanged, false);
  assert.ok(step2.toLoadOne !== null);
  assert.equal(ctrl.getPendingCount(), 1);

  const step3 = ctrl.updateFocus(CHUNK_SIZE, 0, 1, 0);
  assert.ok(step3.toLoadOne !== null);
  assert.equal(ctrl.getPendingCount(), 0);
  assert.equal(ctrl.getLoadedKeys().size, 9);

  // Travel far away so (0, 0) unloads completely, then return and verify destruction persists
  ctrl.updateFocus(CHUNK_SIZE * 4, 0, 1, 0);
  assert.equal(ctrl.getLoadedKeys().has('0,0'), false);

  const saved = ctrl.getDestructionState('0,0');
  assert.ok(saved !== undefined);
  assert.equal(saved!.buildingHp.get('b_0'), 0);
  assert.equal(saved!.buildingHp.get('b_1'), 2);
  assert.equal(saved!.destroyedFences.has('f_3'), true);
  assert.equal(saved!.trampledCrops.has(12), true);
  assert.equal(saved!.destroyedTrees.has('t_0'), true);

  // worldToChunk aligns with CHUNK_SIZE = 36
  assert.deepEqual(worldToChunk(0, 0), { cx: 0, cz: 0 });
  assert.deepEqual(worldToChunk(400, -320), { cx: 11, cz: -9 });

  // Reset clears persistence and rolls a fresh seed cleanly
  const prevSeed = ctrl.worldSeed;
  ctrl.reset();
  assert.notEqual(ctrl.worldSeed, prevSeed);
  assert.equal(ctrl.getDestructionState('0,0'), undefined);
  assert.equal(ctrl.centerCx, 0);
  assert.equal(ctrl.centerCz, 0);
});

test('sliding-window WorldBurnMask preserves world-space char/heat across chunk shifts and works at far coordinates', () => {
  assert.equal(BURN_MASK_SIZE, 192);
  assert.equal(BURN_TEXELS_PER_CHUNK, 64);

  const mask = new WorldBurnMask((CHUNK_SIZE * 3) / 2);
  mask.stampBurn(10, 4, 2.5, 0.95, 0.92);
  const before = mask.sampleAt(10, 4);
  assert.ok(before.char > 0.85);
  assert.ok(before.heat > 0.85);

  // Shift window east by 1 chunk (centerCx: 0 -> 1, originX: 0 -> 36)
  const shifted = mask.shiftWindow(1, 0);
  assert.equal(shifted, true);
  assert.equal(mask.originX, CHUNK_SIZE);
  assert.equal(mask.originZ, 0);

  // World position (10, 4) stays inside overlapping chunks and preserves bit-exact char & heat!
  const after = mask.sampleAt(10, 4);
  assert.equal(after.char, before.char);
  assert.equal(after.heat, before.heat);

  // Newly entered strip in chunk (2, 0) starts completely unburned
  const fresh = mask.sampleAt(72, 0);
  assert.equal(fresh.char, 0);
  assert.equal(fresh.heat, 0);

  // Baking chunk (2, 0) sets fuel there without erasing scorched char at (10, 4)
  mask.bakeChunkRegion(2, 0, () => ({ fuel: 0.88, isWater: false }));
  assert.ok(mask.sampleAt(72, 0).fuel > 0.85);
  assert.equal(mask.sampleAt(10, 4).char, before.char);

  // Far world coordinates (x = 400, z = -320) recenter, stamp, and sample cleanly
  mask.recenter(11, -9);
  mask.stampBurn(400, -320, 2.5, 0.9, 0.9);
  assert.ok(mask.sampleAt(400, -320).char > 0.8);
  assert.ok(mask.sampleAt(400, -320).heat > 0.8);
  assert.equal(mask.sampleAt(10, 4).char, 0);

  mask.dispose();
});

test('circular chunk selection trims square corners and switches cleanly between ISO and TPP preset radii', () => {
  const isoCoords = getCircularChunkCoords(0, 0, ISO_STREAM_RADIUS_CHUNKS);
  assert.equal(isoCoords.length, 9, 'ISO radius 1.45 must select exact 3x3 (9 chunks)');

  const lowCoords = getCircularChunkCoords(0, 0, 2.1);
  assert.equal(lowCoords.length, 13, 'TPP Low radius 2.1 must select 13 circular chunks');

  const medCoords = getCircularChunkCoords(0, 0, 2.5);
  assert.equal(medCoords.length, 21, 'TPP Medium radius 2.5 must select 21 circular chunks');
  assert.equal(
    medCoords.some((c) => c.cx === 2 && c.cz === 2),
    false,
    'circular Medium radius must trim sharp (±2, ±2) square corners',
  );

  const highCoords = getCircularChunkCoords(0, 0, 3.0);
  assert.equal(highCoords.length, 29, 'TPP High/Ultra radius 3.0 must select 29 circular chunks');
  assert.equal(
    highCoords.some((c) => c.cx === 3 && c.cz === 1),
    false,
    'circular High radius must trim protruding (±3, ±1) corners',
  );

  // Dynamic radius switching from TPP High (3.0) back to ISO (1.45) unloads all 20 outer chunks cleanly
  const ctrl = new ChunkStreamController(1337);
  ctrl.setStreamingRadius(3.0);
  ctrl.initImmediate(0, 0);
  assert.equal(ctrl.getLoadedKeys().size, 29);

  ctrl.setStreamingRadius(ISO_STREAM_RADIUS_CHUNKS);
  const res = ctrl.updateFocus(0, 0, 0, 0, 1);
  assert.equal(res.toUnload.length, 20);
  assert.equal(ctrl.getLoadedKeys().size, 9);
  assert.equal(ctrl.getLoadedKeys().has('0,0'), true);
});

test('TPP circular streaming prioritizes frontier chunks directly ahead of camera look direction', () => {
  // Expanding from ISO 3x3 to TPP High (3.0) while looking North (0, -1)
  const ctrl = new ChunkStreamController(1337);
  ctrl.initImmediate(0, 0);
  ctrl.setStreamingRadius(3.0);

  const northFirst = ctrl.updateFocus(0, 0, 0, -1, 2);
  assert.equal(northFirst.toLoadBatch.length, 2);
  assert.ok(
    northFirst.toLoadBatch.every((c) => c.cz < 0),
    `expected North chunks (cz < 0) first, got ${northFirst.toLoadBatch.map((c) => c.key).join(', ')}`,
  );

  // Re-orient camera look direction East (1, 0): next queued batch must immediately favor East (cx > 0)
  const eastNext = ctrl.updateFocus(0, 0, 1, 0, 2);
  assert.equal(eastNext.toLoadBatch.length, 2);
  assert.ok(
    eastNext.toLoadBatch.some((c) => c.cx > 0),
    `expected East chunks (cx > 0) prioritized after turning East, got ${eastNext.toLoadBatch.map((c) => c.key).join(', ')}`,
  );
  assert.ok(eastNext.toLoadOne !== null);
  assert.equal(eastNext.toLoadOne!.key, eastNext.toLoadBatch[0].key);
});

test('3-ring distance LOD bands and TPP sky-matched fog bounds scale cleanly per graphics preset', () => {
  // Isometric 2.5D always stays full detail (LOD 0)
  assert.equal(computeChunkLodBand(10, 'iso'), 0);
  assert.equal(computeChunkLodBand(120, 'iso'), 0);

  // TPP 360° 3-ring bands: Near <= 1.25*36 (45), Mid <= 2.1*36 (75.6), Far > 75.6
  assert.equal(computeChunkLodBand(36, 'tpp'), 0);
  assert.equal(computeChunkLodBand(45, 'tpp'), 0);
  assert.equal(computeChunkLodBand(60, 'tpp'), 1);
  assert.equal(computeChunkLodBand(75.6, 'tpp'), 1);
  assert.equal(computeChunkLodBand(90, 'tpp'), 2);

  // Aggressive 3-ring grass LOD: Near < 1.0 chunk (36), Mid 1.0-1.8 (36-64.8) = 40% (-60%), Far > 64.8 = 0
  assert.equal(computeGrassLodFactor(10), 1.0);
  assert.equal(computeGrassLodFactor(35.9), 1.0);
  assert.equal(computeGrassLodFactor(36.0), 0.4);
  assert.equal(computeGrassLodFactor(64.8), 0.4);
  assert.equal(computeGrassLodFactor(65.0), 0.0);

  const def = getDefaultGraphicsSettings();
  const cases: Array<{ preset: 'low' | 'medium' | 'high' | 'ultra'; expectedRadius: number }> = [
    { preset: 'low', expectedRadius: 2.1 },
    { preset: 'medium', expectedRadius: 2.5 },
    { preset: 'high', expectedRadius: 3.0 },
    { preset: 'ultra', expectedRadius: 3.0 },
  ];
  for (const tc of cases) {
    const s = applyPresetToSettings(def, tc.preset);
    const r = getTppDrawRadiusChunks(s);
    assert.equal(r, tc.expectedRadius, `preset ${tc.preset} radius mismatch`);
    const fog = computeTppFogBounds(r);
    assert.ok(Math.abs(fog.near - fog.activeWorldRadius * 0.52) < 1e-6);
    assert.ok(Math.abs(fog.far - fog.activeWorldRadius * 0.9) < 1e-6);
    assert.ok(fog.far < fog.activeWorldRadius, 'fog must reach 100% blend strictly before unloaded outer edge');
    assert.ok(Math.abs(fog.cameraFar - (fog.far + 18)) < 1e-6);
  }
});

test('Dual-Kawase computeBloomMipSizes halves cleanly for desktop/mobile and Ultra preset stays un-nerfed', () => {
  const desk = computeBloomMipSizes(360, 200, 4);
  assert.deepEqual(desk, [
    { w: 180, h: 100 },
    { w: 90, h: 50 },
    { w: 45, h: 25 },
    { w: 23, h: 13 },
  ]);

  const mob = computeBloomMipSizes(288, 160, 4);
  assert.deepEqual(mob, [
    { w: 144, h: 80 },
    { w: 72, h: 40 },
    { w: 36, h: 20 },
    { w: 18, h: 10 },
  ]);

  const tiny = computeBloomMipSizes(8, 8, 4);
  for (const lvl of tiny) {
    assert.ok(lvl.w >= 4 && lvl.h >= 4, 'mip sizes must clamp cleanly to >= 4px');
  }

  const ultra = applyPresetToSettings(getDefaultGraphicsSettings(), 'ultra');
  assert.equal(ultra.renderScale, 100);
  assert.equal(ultra.shadowQuality, 'ultra');
  assert.equal(SHADOW_MAP_SIZES.ultra, 2048);
  assert.equal(ultra.softShadows, true);
  assert.equal(ultra.bloom, 'high');
  assert.equal(ultra.dynamicLights, true);
  assert.equal(ultra.grassDensity, 'ultra');
  assert.equal(ultra.vfxParticles, 'full');
});
