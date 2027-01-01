import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyInput, createInitialBeastState, stepBeastSimulation } from './rules';
import {
  canAllocateNode,
  canRefundNode,
  computeBeastModifiers,
  computeProgressionFromDestruction,
  createInitialAllocatedNodes,
  getAdjacentNodeIds,
  getEffectiveSlamAftershockMult,
  getEffectiveSlamHeightMult,
  getEffectiveSlamRadiusMult,
  getEffectiveSlamRangeMult,
  getMissingPrerequisites,
  ORIGIN_NODE_ID,
  SKILL_NODE_MAP,
  SKILL_TREE_EDGES,
  SKILL_TREE_NODES,
  STARTING_SKILL_POINTS,
} from './skillTree';
import { INPUT_BUFFER_WINDOW } from './types';

test('skill tree graph has 65-80 nodes, valid edges, and full connectivity from origin', () => {
  assert.ok(
    SKILL_TREE_NODES.length >= 65 && SKILL_TREE_NODES.length <= 80,
    `Expected 65-80 nodes, got ${SKILL_TREE_NODES.length}`,
  );
  assert.equal(SKILL_NODE_MAP.size, SKILL_TREE_NODES.length, 'Node IDs must be unique');

  for (const [a, b] of SKILL_TREE_EDGES) {
    assert.ok(SKILL_NODE_MAP.has(a), `Missing node in edge: ${a}`);
    assert.ok(SKILL_NODE_MAP.has(b), `Missing node in edge: ${b}`);
  }

  // Verify requiredNodes reference real nodes
  for (const node of SKILL_TREE_NODES) {
    for (const req of node.requiredNodes ?? []) {
      assert.ok(SKILL_NODE_MAP.has(req), `Missing prerequisite node ${req} on ${node.id}`);
    }
  }

  // BFS from ORIGIN_NODE_ID must reach every single node
  const visited = new Set<string>([ORIGIN_NODE_ID]);
  const queue = [ORIGIN_NODE_ID];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nb of getAdjacentNodeIds(cur)) {
      if (!visited.has(nb)) {
        visited.add(nb);
        queue.push(nb);
      }
    }
  }
  assert.equal(
    visited.size,
    SKILL_TREE_NODES.length,
    'All skill tree nodes must be reachable from origin',
  );
});

test('Level 1 starts with 0 Skill Points and ONLY Ferocious Bite unlocked', () => {
  assert.equal(STARTING_SKILL_POINTS, 0);
  const startProg = computeProgressionFromDestruction(0);
  assert.equal(startProg.level, 1);
  assert.equal(startProg.totalPointsEarned, 0);

  const lv2 = computeProgressionFromDestruction(8);
  assert.equal(lv2.level, 2);
  assert.equal(lv2.totalPointsEarned, 1);

  const alloc = createInitialAllocatedNodes();
  const mods = computeBeastModifiers(alloc);
  assert.equal(mods.unlockedBite, true);
  assert.equal(mods.unlockedSlash, false);
  assert.equal(mods.unlockedDash, false);
  assert.equal(mods.unlockedSlam, false);
  assert.equal(mods.unlockedSlamStage2, false);
  assert.equal(mods.unlockedWingCombo, false);
  assert.equal(mods.unlockedBreath, false);
});

test('skill unlocks progress along Slam -> Slam Stage 2 and Bite -> Black Flame Breath branches', () => {
  const alloc = createInitialAllocatedNodes();
  // Unlock Meteor Slam Stage 1 first (Stage 2 stays locked)
  assert.equal(canAllocateNode('unlock_slam', alloc, 1), true);
  alloc.add('unlock_slam');
  let mods = computeBeastModifiers(alloc);
  assert.equal(mods.unlockedSlam, true);
  assert.equal(mods.unlockedSlamStage2, false);

  // Reach Meteor Charge (Stage 2)
  alloc.add('slam_m1');
  assert.equal(canAllocateNode('unlock_slam_stage2', alloc, 1), true);
  alloc.add('unlock_slam_stage2');
  mods = computeBeastModifiers(alloc);
  assert.equal(mods.unlockedSlamStage2, true);

  // Bite branch leads directly to Black Flame Breath
  alloc.add('core_bite_gate');
  alloc.add('bite_m1');
  assert.equal(canAllocateNode('unlock_breath', alloc, 1), true);
  alloc.add('unlock_breath');
  mods = computeBeastModifiers(alloc);
  assert.equal(mods.unlockedBreath, true);
});

test('Wing Combo hybrid node enforces Meteor Slam + Comet Dash prerequisites for allocate and refund', () => {
  const alloc = createInitialAllocatedNodes();
  alloc.add('unlock_slam');
  alloc.add('ring_ne');
  alloc.add('combo_m1');

  // Adjacent to combo_m1, but missing unlock_dash!
  const missing = getMissingPrerequisites('unlock_wing_combo', alloc);
  assert.deepEqual(
    missing.map((n) => n.id),
    ['unlock_dash'],
  );
  assert.equal(canAllocateNode('unlock_wing_combo', alloc, 5), false);

  // Now unlock Comet Dash -> both prerequisites satisfied!
  alloc.add('unlock_dash');
  assert.equal(canAllocateNode('unlock_wing_combo', alloc, 1), true);
  alloc.add('unlock_wing_combo');

  const mods = computeBeastModifiers(alloc);
  assert.equal(mods.unlockedWingCombo, true);

  // Cannot refund unlock_slam or unlock_dash while unlock_wing_combo is allocated
  assert.equal(canRefundNode('unlock_slam', alloc), false);
  assert.equal(canRefundNode('unlock_dash', alloc), false);

  // Can refund unlock_slam_stage2 guard check
  alloc.add('slam_m1');
  alloc.add('unlock_slam_stage2');
  assert.equal(canRefundNode('unlock_slam', alloc), false);
  assert.equal(canRefundNode('unlock_slam_stage2', alloc), true);
  alloc.delete('unlock_slam_stage2');

  // After removing wing combo & slam_m1, unlock_dash (leaf off origin/ring_ne) becomes refundable
  alloc.delete('unlock_wing_combo');
  alloc.delete('slam_m1');
  assert.equal(canRefundNode('unlock_dash', alloc), true);
});

test('simulation blocks locked skills at Level 1 while allowing Ferocious Bite', () => {
  const lv1Mods = computeBeastModifiers(createInitialAllocatedNodes());

  const state = createInitialBeastState();
  const input = createEmptyInput();
  input.slamBuffered = INPUT_BUFFER_WINDOW;
  input.slamHeld = true;
  input.slashBuffered = INPUT_BUFFER_WINDOW;
  input.dashBuffered = INPUT_BUFFER_WINDOW;
  input.wingDashBuffered = INPUT_BUFFER_WINDOW;
  input.breathHeld = true;

  stepBeastSimulation(state, input, 0.02, undefined, lv1Mods);
  assert.equal(state.action, 'idle', 'locked skills must not change idle action');
  assert.equal(input.slamBuffered, 0);
  assert.equal(input.slashBuffered, 0);
  assert.equal(input.dashBuffered, 0);
  assert.equal(input.wingDashBuffered, 0);
  assert.equal(input.slamHeld, false);
  assert.equal(input.breathHeld, false);

  // Bite MUST work at Level 1
  input.biteBuffered = INPUT_BUFFER_WINDOW;
  const ev = stepBeastSimulation(state, input, 0.02, undefined, lv1Mods);
  assert.equal(ev.biteStarted, true);
  assert.equal(state.biteActive, true);
});

test('modifiers aggregate stats and keystones accurately', () => {
  const alloc = createInitialAllocatedNodes();
  alloc.add('unlock_slam');
  alloc.add('unlock_slam_stage2');
  alloc.add('ks_slam_aftershock');
  alloc.add('ks_rampage');

  const mods = computeBeastModifiers(alloc);
  assert.equal(mods.ksStage2Cataclysm, true);
  assert.equal(mods.ksRampage, true);
  assert.equal(mods.globalDamageBonus, 1);
  assert.ok(mods.slamRadiusMult >= 1.45);
  assert.ok(mods.scoreMult >= 1.5);
  assert.ok(
    getEffectiveSlamRadiusMult(mods, 1) < getEffectiveSlamRadiusMult(mods, 2),
    'Tap (Stage 1) AoE multiplier must stay smaller than Hold (Stage 2)',
  );
  assert.ok(
    getEffectiveSlamAftershockMult(mods) > getEffectiveSlamRadiusMult(mods, 2),
    'Cataclysmic Aftershock must empower Stage 2 aftershock radius above base Stage 2 impact',
  );
});

test('Cataclysmic Aftershock never fires on Tap (Stage 1) and fires on Hold (Stage 2)', () => {
  const alloc = createInitialAllocatedNodes();
  alloc.add('unlock_slam');
  alloc.add('unlock_slam_stage2');
  alloc.add('ks_slam_aftershock');
  const mods = computeBeastModifiers(alloc);

  // Tap (Stage 1)
  const tapState = createInitialBeastState();
  const tapInput = createEmptyInput();
  tapInput.slamBuffered = INPUT_BUFFER_WINDOW;
  let tapAftershock = false;
  let tapImpacted = false;
  for (let i = 0; i < 140; i++) {
    const ev = stepBeastSimulation(tapState, tapInput, 0.01, undefined, mods);
    if (ev.slamImpact) {
      assert.equal(ev.slamImpact.stage, 1);
      tapImpacted = true;
    }
    if (ev.slamAftershock) tapAftershock = true;
  }
  assert.equal(tapImpacted, true, 'Tap slam should impact as Stage 1');
  assert.equal(tapAftershock, false, 'Tap slam must NOT trigger rolling aftershock even with keystone');

  // Hold (Stage 2)
  const holdState = createInitialBeastState();
  const holdInput = createEmptyInput();
  holdInput.slamHeld = true;
  let holdImpacted = false;
  let holdAftershock = false;
  for (let i = 0; i < 240; i++) {
    if (holdState.action === 'leap_charge' && holdState.slamCharge >= 0.99) {
      holdInput.slamHeld = false;
      holdInput.slamReleased = true;
    }
    const ev = stepBeastSimulation(holdState, holdInput, 0.01, undefined, mods);
    if (ev.slamImpact) {
      assert.equal(ev.slamImpact.stage, 2);
      holdImpacted = true;
    }
    if (ev.slamAftershock) holdAftershock = true;
  }
  assert.equal(holdImpacted, true, 'Hold slam should impact as Stage 2');
  assert.equal(holdAftershock, true, 'Hold Stage 2 slam MUST trigger rolling aftershock');
});

test('Earthshaker and Cataclysmic Aftershock scale leap range and height progressively', () => {
  const baseAlloc = createInitialAllocatedNodes();
  baseAlloc.add('unlock_slam');
  baseAlloc.add('unlock_slam_stage2');
  const baseMods = computeBeastModifiers(baseAlloc);

  const earthAlloc = new Set(baseAlloc);
  earthAlloc.add('slam_not3'); // Earthshaker
  const earthMods = computeBeastModifiers(earthAlloc);

  const catAlloc = new Set(earthAlloc);
  catAlloc.add('ks_slam_aftershock'); // Cataclysmic Aftershock
  const catMods = computeBeastModifiers(catAlloc);

  assert.ok(earthMods.slamRangeMult > baseMods.slamRangeMult);
  assert.ok(earthMods.slamHeightMult > baseMods.slamHeightMult);
  assert.ok(catMods.slamRangeMult > earthMods.slamRangeMult);
  assert.ok(catMods.slamHeightMult > earthMods.slamHeightMult);

  assert.ok(getEffectiveSlamRangeMult(catMods, 1) < getEffectiveSlamRangeMult(catMods, 2));
  assert.ok(getEffectiveSlamHeightMult(catMods, 1) < getEffectiveSlamHeightMult(catMods, 2));

  // Verify simulated Stage 2 jump peak & horizontal distance grow substantially with Cataclysmic build
  const runStage2Leap = (mods: typeof baseMods) => {
    const s = createInitialBeastState();
    const inp = createEmptyInput();
    inp.slamHeld = true;
    inp.slamTargetX = s.x + 60;
    inp.slamTargetZ = s.z;
    for (let i = 0; i < 160; i++) {
      if (s.action === 'leap_charge' && s.slamCharge >= 0.99) {
        inp.slamHeld = false;
        inp.slamReleased = true;
        stepBeastSimulation(s, inp, 0.01, undefined, mods);
        break;
      }
      stepBeastSimulation(s, inp, 0.01, undefined, mods);
    }
    return {
      peakY: s.leapPeakY,
      dist: Math.hypot(s.leapTargetX - s.leapStartX, s.leapTargetZ - s.leapStartZ),
    };
  };

  const baseLeap = runStage2Leap(baseMods);
  const earthLeap = runStage2Leap(earthMods);
  const catLeap = runStage2Leap(catMods);

  assert.ok(earthLeap.peakY > baseLeap.peakY, 'Earthshaker must leap higher than base Stage 2');
  assert.ok(earthLeap.dist > baseLeap.dist, 'Earthshaker must leap farther than base Stage 2');
  assert.ok(catLeap.peakY > earthLeap.peakY, 'Cataclysmic Aftershock must leap higher than Earthshaker');
  assert.ok(catLeap.dist > earthLeap.dist, 'Cataclysmic Aftershock must leap farther than Earthshaker');
});
