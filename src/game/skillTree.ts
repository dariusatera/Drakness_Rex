export type SkillNodeTier = 'origin' | 'unlock' | 'minor' | 'notable' | 'keystone';

export type SkillBranch =
  | 'core'
  | 'slam'
  | 'slash'
  | 'dash'
  | 'bite'
  | 'breath'
  | 'hybrid';

export interface SkillNodeEffects {
  // Skill & evolution unlocks
  unlockSlash?: boolean;
  unlockDash?: boolean;
  unlockSlam?: boolean;
  unlockSlamStage2?: boolean;
  unlockWingCombo?: boolean;
  unlockBreath?: boolean;

  moveSpeedPct?: number;
  cooldownPct?: number; // negative = faster cooldown, positive = slower cooldown
  globalDamageBonus?: number;
  burnRadiusPct?: number;
  scorePct?: number;
  comboDurationBonus?: number;
  trampleRadiusPct?: number;

  slamCooldownPct?: number;
  slamChargeSpeedPct?: number;
  slamRadiusPct?: number;
  slamDamageBonus?: number;
  slamRangePct?: number;
  slamHeightPct?: number;

  slashCooldownPct?: number;
  slashRadiusPct?: number;
  slashDamageBonus?: number;

  dashCooldownPct?: number;
  dashSpeedPct?: number;
  dashRadiusPct?: number;
  dashDamageBonus?: number;
  wingWidthPct?: number;

  biteCooldownPct?: number;
  biteRadiusPct?: number;
  biteDamageBonus?: number;

  breathCooldownPct?: number;
  breathChargeSpeedPct?: number;
  breathLengthPct?: number;
  breathAnglePct?: number;
  breathDamageBonus?: number;

  // Mechanic-altering PoE-style Keystones
  ksStage2Cataclysm?: boolean;
  ksTripleSlash?: boolean;
  ksAlwaysWingDash?: boolean;
  ksBiteCdr?: boolean;
  ksSupernovaMaw?: boolean;
  ksRampage?: boolean;
}

export interface SkillTreeNode {
  id: string;
  name: string;
  tier: SkillNodeTier;
  branch: SkillBranch;
  x: number;
  y: number;
  description: string[];
  drawback?: string;
  requiredNodes?: string[];
  effects: SkillNodeEffects;
}

export interface BeastModifiers {
  unlockedBite: boolean;
  unlockedSlash: boolean;
  unlockedDash: boolean;
  unlockedSlam: boolean;
  unlockedSlamStage2: boolean;
  unlockedWingCombo: boolean;
  unlockedBreath: boolean;

  moveSpeedMult: number;
  cooldownMult: number;
  globalDamageBonus: number;
  burnRadiusMult: number;
  scoreMult: number;
  comboDurationBonus: number;
  trampleRadiusMult: number;

  slamCooldownMult: number;
  slamChargeSpeedMult: number;
  slamRadiusMult: number;
  slamDamageBonus: number;
  slamRangeMult: number;
  slamHeightMult: number;

  slashCooldownMult: number;
  slashRadiusMult: number;
  slashDamageBonus: number;

  dashCooldownMult: number;
  dashSpeedMult: number;
  dashRadiusMult: number;
  dashDamageBonus: number;
  wingWidthMult: number;

  biteCooldownMult: number;
  biteRadiusMult: number;
  biteDamageBonus: number;

  breathCooldownMult: number;
  breathChargeSpeedMult: number;
  breathLengthMult: number;
  breathAngleMult: number;
  breathDamageBonus: number;

  ksStage2Cataclysm: boolean;
  ksTripleSlash: boolean;
  ksAlwaysWingDash: boolean;
  ksBiteCdr: boolean;
  ksSupernovaMaw: boolean;
  ksRampage: boolean;
}

export const ORIGIN_NODE_ID = 'core_origin';
export const STARTING_SKILL_POINTS = 0;

/**
 * Default full-kit modifiers used when `stepBeastSimulation` is invoked without explicit
 * skill tree state (keeps legacy simulation tests in `rules.test.ts` fully compatible).
 * The live game engine always initializes `skillModifiers` via `computeBeastModifiers(...)`.
 */
export const DEFAULT_BEAST_MODIFIERS: BeastModifiers = {
  unlockedBite: true,
  unlockedSlash: true,
  unlockedDash: true,
  unlockedSlam: true,
  unlockedSlamStage2: true,
  unlockedWingCombo: true,
  unlockedBreath: true,

  moveSpeedMult: 1,
  cooldownMult: 1,
  globalDamageBonus: 0,
  burnRadiusMult: 1,
  scoreMult: 1,
  comboDurationBonus: 0,
  trampleRadiusMult: 1,

  slamCooldownMult: 1,
  slamChargeSpeedMult: 1,
  slamRadiusMult: 1,
  slamDamageBonus: 0,
  slamRangeMult: 1,
  slamHeightMult: 1,

  slashCooldownMult: 1,
  slashRadiusMult: 1,
  slashDamageBonus: 0,

  dashCooldownMult: 1,
  dashSpeedMult: 1,
  dashRadiusMult: 1,
  dashDamageBonus: 0,
  wingWidthMult: 1,

  biteCooldownMult: 1,
  biteRadiusMult: 1,
  biteDamageBonus: 0,

  breathCooldownMult: 1,
  breathChargeSpeedMult: 1,
  breathLengthMult: 1,
  breathAngleMult: 1,
  breathDamageBonus: 0,

  ksStage2Cataclysm: false,
  ksTripleSlash: false,
  ksAlwaysWingDash: false,
  ksBiteCdr: false,
  ksSupernovaMaw: false,
  ksRampage: false,
};

/** Helper to place nodes in polar coordinates (angleDeg: 0 = top/North, clockwise) */
function polar(radius: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: Math.round(Math.cos(rad) * radius),
    y: Math.round(Math.sin(rad) * radius),
  };
}

/**
 * 75-node Path of Exile-style Passive Constellation Web:
 * - Starts at Darkness Core (0, 0) with ONLY Ferocious Bite unlocked and 0 Skill Points.
 * - 4 Cardinal Branches:
 *   - North (0°):   Meteor Slam -> Meteor Charge (Stage 2) -> Cataclysmic Aftershock
 *   - East (90°):   Comet Dash -> Mach Comet -> Meteor Jet
 *   - South (180°): Smoke Slash -> Razor Gale -> Twin Crescent Tempest
 *   - West (270°):  Ferocious Bite -> (Sub-branch) Black Flame Breath -> Supernova Maw
 * - NE Fusion Branch (45°): Meteor Slam + Comet Dash -> Blazing Shadow-Wing Skim -> Eternal Shadow-Wing
 * - SE / SW / NW Cross-Bridges linking adjacent wings + Glass Cannon Rampage keystone
 */
export const SKILL_TREE_NODES: ReadonlyArray<SkillTreeNode> = [
  // === ORIGIN (1) ===
  {
    id: ORIGIN_NODE_ID,
    name: 'Darkness Core',
    tier: 'origin',
    branch: 'core',
    x: 0,
    y: 0,
    description: [
      'Starter ability: Ferocious Bite (Tap LMB).',
      'Earn Destruction score to gain Skill Points and unlock abilities.',
    ],
    effects: {},
  },

  // === INNER GATEWAYS & RING (8) ===
  {
    id: 'unlock_slam',
    name: 'Meteor Slam',
    tier: 'unlock',
    branch: 'slam',
    ...polar(125, 0),
    description: [
      'UNLOCKS SKILL: Meteor Slam Stage 1 (Tap Space / A).',
      'Leap and smash the ground for 3 damage (radius 6.2).',
    ],
    effects: { unlockSlam: true },
  },
  {
    id: 'unlock_dash',
    name: 'Comet Dash',
    tier: 'unlock',
    branch: 'dash',
    ...polar(125, 90),
    description: [
      'UNLOCKS SKILL: Comet Dash (Right Click / K / B).',
      'Rocket forward leaving a scorching 2-damage trench.',
    ],
    effects: { unlockDash: true },
  },
  {
    id: 'unlock_slash',
    name: 'Smoke Slash',
    tier: 'unlock',
    branch: 'slash',
    ...polar(125, 180),
    description: [
      'UNLOCKS SKILL: Smoke Slash (E / X / RT).',
      'Fire a fast serrated dark-smoke claw wave ahead.',
    ],
    effects: { unlockSlash: true },
  },
  {
    id: 'core_bite_gate',
    name: 'Predator Fangs',
    tier: 'minor',
    branch: 'bite',
    ...polar(125, 270),
    description: ['+15% Ferocious Bite Reach'],
    effects: { biteRadiusPct: 15 },
  },
  {
    id: 'ring_ne',
    name: 'Aerial Impulse',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(165, 45),
    description: ['+8% Movement Speed', '-5% All Skill Cooldowns'],
    effects: { moveSpeedPct: 8, cooldownPct: -5 },
  },
  {
    id: 'ring_se',
    name: 'Windrunner',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(165, 135),
    description: ['+8% Movement Speed', '+0.4s Combo Timer'],
    effects: { moveSpeedPct: 8, comboDurationBonus: 0.4 },
  },
  {
    id: 'ring_sw',
    name: 'Feral Momentum',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(165, 225),
    description: ['+12% Destruction Score & XP'],
    effects: { scorePct: 12 },
  },
  {
    id: 'ring_nw',
    name: 'Molten Core',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(165, 315),
    description: [
      '+12% Charge Speed (Slam & Flame)',
      '+10% Ground Scorch Radius',
    ],
    effects: { slamChargeSpeedPct: 12, breathChargeSpeedPct: 12, burnRadiusPct: 10 },
  },

  // =========================================================================
  // BRANCH 1: METEOR SLAM (North, 0°) — 11 nodes
  // =========================================================================
  {
    id: 'slam_m1',
    name: 'Crater Pulse',
    tier: 'minor',
    branch: 'slam',
    ...polar(225, -13),
    description: ['+12% Meteor Slam AoE', '+6% Meteor Leap Height'],
    effects: { slamRadiusPct: 12, slamHeightPct: 6 },
  },
  {
    id: 'slam_m2',
    name: 'Heavy Descent',
    tier: 'minor',
    branch: 'slam',
    ...polar(225, 13),
    description: ['-10% Meteor Slam Cooldown'],
    effects: { slamCooldownPct: -10 },
  },
  {
    id: 'unlock_slam_stage2',
    name: 'Meteor Charge (Stage 2)',
    tier: 'unlock',
    branch: 'slam',
    ...polar(315, 0),
    requiredNodes: ['unlock_slam'],
    description: [
      'UNLOCKS EVOLUTION: Hold Space to charge & aim Meteor Slam.',
      'Full charge unleashes Stage 2 Blazing Cataclysm double-shockwave (5+5 dmg).',
      '+10% Meteor Slam AoE.',
      '+10% Meteor Leap Range & Height.',
    ],
    effects: { unlockSlamStage2: true, slamRadiusPct: 10, slamRangePct: 10, slamHeightPct: 10 },
  },
  {
    id: 'slam_m3',
    name: 'Quick Coil',
    tier: 'minor',
    branch: 'slam',
    ...polar(405, -14),
    description: ['+20% Meteor Charge Speed'],
    effects: { slamChargeSpeedPct: 20 },
  },
  {
    id: 'slam_m4',
    name: 'Skybound Leap',
    tier: 'minor',
    branch: 'slam',
    ...polar(405, 14),
    description: ['+18% Meteor Leap Range', '+16% Meteor Leap Height'],
    effects: { slamRangePct: 18, slamHeightPct: 16 },
  },
  {
    id: 'slam_not1',
    name: 'Seismic Heart',
    tier: 'notable',
    branch: 'slam',
    ...polar(485, -18),
    description: [
      '+20% Meteor Slam AoE',
      '+1 Meteor Slam Damage',
      '+15% Ground Scorch Radius',
      '+14% Meteor Leap Range & Height',
    ],
    effects: {
      slamRadiusPct: 20,
      slamDamageBonus: 1,
      burnRadiusPct: 15,
      slamRangePct: 14,
      slamHeightPct: 14,
    },
  },
  {
    id: 'slam_not3',
    name: 'Earthshaker',
    tier: 'notable',
    branch: 'slam',
    ...polar(485, 0),
    description: [
      '+22% Meteor Slam AoE',
      '+25% Trample Radius',
      '+12% Destruction Score & XP',
      '+22% Meteor Leap Range & +24% Leap Height',
    ],
    effects: {
      slamRadiusPct: 22,
      trampleRadiusPct: 25,
      scorePct: 12,
      slamRangePct: 22,
      slamHeightPct: 24,
    },
  },
  {
    id: 'slam_not2',
    name: 'Meteorite Tempo',
    tier: 'notable',
    branch: 'slam',
    ...polar(485, 18),
    description: ['-16% Meteor Slam Cooldown', '+25% Meteor Charge Speed'],
    effects: { slamCooldownPct: -16, slamChargeSpeedPct: 25 },
  },
  {
    id: 'slam_m5',
    name: 'Tectonic Echo',
    tier: 'minor',
    branch: 'slam',
    ...polar(570, -8),
    description: [
      '+12% Meteor Slam AoE',
      '+12% Ground Scorch Radius',
      '+10% Leap Range & +12% Leap Height',
    ],
    effects: { slamRadiusPct: 12, burnRadiusPct: 12, slamRangePct: 10, slamHeightPct: 12 },
  },
  {
    id: 'slam_m6',
    name: 'Impact Rupture',
    tier: 'minor',
    branch: 'slam',
    ...polar(570, 8),
    description: ['+1 Meteor Slam Damage'],
    effects: { slamDamageBonus: 1 },
  },
  {
    id: 'ks_slam_aftershock',
    name: 'Cataclysmic Aftershock',
    tier: 'keystone',
    branch: 'slam',
    ...polar(660, 0),
    requiredNodes: ['unlock_slam', 'unlock_slam_stage2'],
    description: [
      'Stage 2 (Hold) Cataclysm: Aftershock Wave gains +25% extra radius and +3 bonus damage.',
      '+35% Meteor Slam AoE (full effect on Hold Stage 2, 35% effect on Tap Stage 1).',
      '+35% Leap Range, +40% Leap Height & Cinematic Cataclysm Camera on Stage 2!',
    ],
    drawback: '+30% Meteor Slam Cooldown.',
    effects: {
      ksStage2Cataclysm: true,
      slamRadiusPct: 35,
      slamRangePct: 35,
      slamHeightPct: 40,
      slamCooldownPct: 30,
    },
  },

  // =========================================================================
  // HYBRID FUSION BRANCH: METEOR SLAM + COMET DASH (NE, 45°) — 9 nodes
  // =========================================================================
  {
    id: 'combo_m1',
    name: 'Thermal Lift',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(265, 36),
    description: ['+10% Meteor Slam AoE', '+10% Comet Dash Speed'],
    effects: { slamRadiusPct: 10, dashSpeedPct: 10 },
  },
  {
    id: 'combo_m2',
    name: 'Jetstream Coil',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(265, 54),
    description: ['-8% Meteor Slam Cooldown', '-8% Comet Dash Cooldown'],
    effects: { slamCooldownPct: -8, dashCooldownPct: -8 },
  },
  {
    id: 'unlock_wing_combo',
    name: 'Blazing Shadow-Wing Skim',
    tier: 'unlock',
    branch: 'hybrid',
    ...polar(365, 45),
    requiredNodes: ['unlock_slam', 'unlock_dash'],
    description: [
      'UNLOCKS COMBO: Hold Space + Dash (or Dash right after Slam).',
      'Cancels Meteor Slam (0 slam CD) into a 7u-wide blazing shadow-wing flight (4 dmg).',
      'Hybrid Fusion Branch: requires Meteor Slam + Comet Dash.',
    ],
    effects: { unlockWingCombo: true },
  },
  {
    id: 'wing_m1',
    name: 'Wide Wingspan',
    tier: 'minor',
    branch: 'dash',
    ...polar(460, 35),
    description: ['+18% Wing Skim Swath Width'],
    effects: { wingWidthPct: 18 },
  },
  {
    id: 'wing_m2',
    name: 'Scorching Wake',
    tier: 'minor',
    branch: 'dash',
    ...polar(460, 55),
    description: ['+20% Ground Scorch Radius', '+12% Comet Dash Speed'],
    effects: { burnRadiusPct: 20, dashSpeedPct: 12 },
  },
  {
    id: 'wing_not1',
    name: 'Skyrend Wings',
    tier: 'notable',
    branch: 'hybrid',
    ...polar(545, 36),
    description: [
      '+22% Wing Skim Swath Width',
      '+15% Meteor Slam AoE',
      '-10% All Skill Cooldowns',
    ],
    effects: { wingWidthPct: 22, slamRadiusPct: 15, cooldownPct: -10 },
  },
  {
    id: 'wing_not2',
    name: 'Obsidian Wings',
    tier: 'notable',
    branch: 'dash',
    ...polar(545, 54),
    description: ['+1 Comet Dash & Wing Skim Damage', '+18% Comet Dash Speed'],
    effects: { dashDamageBonus: 1, dashSpeedPct: 18 },
  },
  {
    id: 'wing_m3',
    name: 'Sonic Plume',
    tier: 'minor',
    branch: 'dash',
    ...polar(575, 45),
    description: ['-12% Comet Dash Cooldown', '+12% Wing Skim Swath Width'],
    effects: { dashCooldownPct: -12, wingWidthPct: 12 },
  },
  {
    id: 'ks_always_wing',
    name: 'Eternal Shadow-Wing',
    tier: 'keystone',
    branch: 'dash',
    ...polar(670, 45),
    requiredNodes: ['unlock_wing_combo'],
    description: [
      'Normal Comet Dash automatically transforms into Blazing Shadow-Wing Skim.',
      '+20% Wing Speed & +20% Wing Swath Width.',
    ],
    drawback: '+35% Dash Cooldown.',
    effects: {
      ksAlwaysWingDash: true,
      dashSpeedPct: 20,
      wingWidthPct: 20,
      dashCooldownPct: 35,
    },
  },

  // =========================================================================
  // BRANCH 2: COMET DASH (East, 90°) — 9 nodes
  // =========================================================================
  {
    id: 'dash_m1',
    name: 'Slipstream',
    tier: 'minor',
    branch: 'dash',
    ...polar(225, 78),
    description: ['+12% Comet Dash & Wing Speed'],
    effects: { dashSpeedPct: 12 },
  },
  {
    id: 'dash_m2',
    name: 'Afterburner',
    tier: 'minor',
    branch: 'dash',
    ...polar(225, 102),
    description: ['-10% Comet Dash Cooldown'],
    effects: { dashCooldownPct: -10 },
  },
  {
    id: 'dash_not1',
    name: 'Mach Comet',
    tier: 'notable',
    branch: 'dash',
    ...polar(320, 90),
    description: [
      '+18% Comet Dash & Wing Speed',
      '+12% Movement Speed',
      '+15% Dash Trench AoE',
    ],
    effects: { dashSpeedPct: 18, moveSpeedPct: 12, dashRadiusPct: 15 },
  },
  {
    id: 'dash_m3',
    name: 'Blazing Trench',
    tier: 'minor',
    branch: 'dash',
    ...polar(415, 78),
    description: ['+16% Dash Trench AoE', '+15% Ground Scorch Radius'],
    effects: { dashRadiusPct: 16, burnRadiusPct: 15 },
  },
  {
    id: 'dash_m4',
    name: 'Comet Recharge',
    tier: 'minor',
    branch: 'dash',
    ...polar(415, 102),
    description: ['-12% Comet Dash Cooldown'],
    effects: { dashCooldownPct: -12 },
  },
  {
    id: 'dash_not2',
    name: 'Meteor Jet',
    tier: 'notable',
    branch: 'dash',
    ...polar(510, 76),
    description: [
      '+1 Comet Dash & Wing Skim Damage',
      '-14% Comet Dash Cooldown',
      '+15% Wing Skim Swath Width',
    ],
    effects: { dashDamageBonus: 1, dashCooldownPct: -14, wingWidthPct: 15 },
  },
  {
    id: 'dash_not3',
    name: 'Raptor Stride',
    tier: 'notable',
    branch: 'dash',
    ...polar(510, 104),
    description: [
      '+18% Movement Speed',
      '+25% Trample Radius',
      '+0.6s Combo Timer',
    ],
    effects: { moveSpeedPct: 18, trampleRadiusPct: 25, comboDurationBonus: 0.6 },
  },
  {
    id: 'dash_m5',
    name: 'Hyper Surge',
    tier: 'minor',
    branch: 'dash',
    ...polar(600, 84),
    description: ['+15% Comet Dash & Wing Speed', '+10% Movement Speed'],
    effects: { dashSpeedPct: 15, moveSpeedPct: 10 },
  },
  {
    id: 'dash_m6',
    name: 'Pyro Wake',
    tier: 'minor',
    branch: 'dash',
    ...polar(600, 96),
    description: ['+18% Ground Scorch Radius', '+12% Destruction Score & XP'],
    effects: { burnRadiusPct: 18, scorePct: 12 },
  },

  // =========================================================================
  // BRIDGE SE: DASH <-> SLASH (135°) — 4 nodes
  // =========================================================================
  {
    id: 'se_m1',
    name: 'Gale Velocity',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(290, 135),
    description: ['+10% Movement Speed', '-8% Dash & Slash Cooldown'],
    effects: { moveSpeedPct: 10, dashCooldownPct: -8, slashCooldownPct: -8 },
  },
  {
    id: 'se_m2',
    name: 'Whirlwind Stride',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(390, 128),
    description: ['+12% Comet Dash Speed', '+12% Smoke Slash AoE'],
    effects: { dashSpeedPct: 12, slashRadiusPct: 12 },
  },
  {
    id: 'se_m3',
    name: 'Storm Rhythm',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(390, 142),
    description: ['-8% All Skill Cooldowns', '+0.5s Combo Timer'],
    effects: { cooldownPct: -8, comboDurationBonus: 0.5 },
  },
  {
    id: 'se_not1',
    name: 'Tempest Blitz',
    tier: 'notable',
    branch: 'hybrid',
    ...polar(490, 135),
    description: [
      '+15% Comet Dash Speed',
      '+18% Smoke Slash AoE',
      '+15% Destruction Score & XP',
    ],
    effects: { dashSpeedPct: 15, slashRadiusPct: 18, scorePct: 15 },
  },

  // =========================================================================
  // BRANCH 3: SMOKE SLASH (South, 180°) — 10 nodes
  // =========================================================================
  {
    id: 'slash_m1',
    name: 'Gale Edge',
    tier: 'minor',
    branch: 'slash',
    ...polar(225, 168),
    description: ['+14% Smoke Slash AoE'],
    effects: { slashRadiusPct: 14 },
  },
  {
    id: 'slash_m2',
    name: 'Whip Claw',
    tier: 'minor',
    branch: 'slash',
    ...polar(225, 192),
    description: ['-10% Smoke Slash Cooldown'],
    effects: { slashCooldownPct: -10 },
  },
  {
    id: 'slash_not1',
    name: 'Razor Gale',
    tier: 'notable',
    branch: 'slash',
    ...polar(320, 180),
    description: [
      '+1 Smoke Slash Damage',
      '+20% Smoke Slash AoE',
      '-10% Smoke Slash Cooldown',
    ],
    effects: { slashDamageBonus: 1, slashRadiusPct: 20, slashCooldownPct: -10 },
  },
  {
    id: 'slash_m3',
    name: 'Rending Arc',
    tier: 'minor',
    branch: 'slash',
    ...polar(410, 166),
    description: ['+15% Smoke Slash AoE'],
    effects: { slashRadiusPct: 15 },
  },
  {
    id: 'slash_m4',
    name: 'Relentless Swipe',
    tier: 'minor',
    branch: 'slash',
    ...polar(410, 194),
    description: ['-12% Smoke Slash Cooldown'],
    effects: { slashCooldownPct: -12 },
  },
  {
    id: 'slash_not2',
    name: 'Tempest Claws',
    tier: 'notable',
    branch: 'slash',
    ...polar(500, 162),
    description: [
      '+25% Smoke Slash AoE',
      '+15% Ground Scorch Radius',
      '+0.6s Combo Timer',
    ],
    effects: { slashRadiusPct: 25, burnRadiusPct: 15, comboDurationBonus: 0.6 },
  },
  {
    id: 'slash_not3',
    name: 'Cyclone Cadence',
    tier: 'notable',
    branch: 'slash',
    ...polar(500, 198),
    description: ['-18% Smoke Slash Cooldown', '-8% All Skill Cooldowns'],
    effects: { slashCooldownPct: -18, cooldownPct: -8 },
  },
  {
    id: 'slash_m5',
    name: 'Phantom Talons',
    tier: 'minor',
    branch: 'slash',
    ...polar(575, 173),
    description: ['+12% Destruction Score & XP', '+12% Smoke Slash AoE'],
    effects: { scorePct: 12, slashRadiusPct: 12 },
  },
  {
    id: 'slash_m6',
    name: 'Severing Gust',
    tier: 'minor',
    branch: 'slash',
    ...polar(575, 187),
    description: ['+1 Smoke Slash Damage'],
    effects: { slashDamageBonus: 1 },
  },
  {
    id: 'ks_triple_slash',
    name: 'Twin Crescent Tempest',
    tier: 'keystone',
    branch: 'slash',
    ...polar(665, 180),
    requiredNodes: ['unlock_slash'],
    description: [
      'Smoke Slash fires a 3-wave fan barrage (-22°, 0°, +22°).',
      '+15% Smoke Slash AoE.',
    ],
    drawback: '+45% Smoke Slash Cooldown.',
    effects: {
      ksTripleSlash: true,
      slashRadiusPct: 15,
      slashCooldownPct: 45,
    },
  },

  // =========================================================================
  // BRIDGE SW: SLASH <-> BITE (225°) — 5 nodes
  // =========================================================================
  {
    id: 'sw_m1',
    name: 'Hunting Pack',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(290, 225),
    description: ['+10% Movement Speed', '+18% Trample Radius'],
    effects: { moveSpeedPct: 10, trampleRadiusPct: 18 },
  },
  {
    id: 'sw_m2',
    name: 'Bloodlust Rhythm',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(390, 217),
    description: ['+0.5s Combo Timer', '+12% Destruction Score & XP'],
    effects: { comboDurationBonus: 0.5, scorePct: 12 },
  },
  {
    id: 'sw_m3',
    name: 'Jagged Teeth',
    tier: 'minor',
    branch: 'bite',
    ...polar(390, 233),
    description: ['+18% Ferocious Bite Reach', '-10% Ferocious Bite Cooldown'],
    effects: { biteRadiusPct: 18, biteCooldownPct: -10 },
  },
  {
    id: 'sw_not1',
    name: 'Combo Frenzy',
    tier: 'notable',
    branch: 'hybrid',
    ...polar(490, 225),
    description: [
      '+24% Destruction Score & XP',
      '+1.0s Combo Timer',
      '-8% All Skill Cooldowns',
    ],
    effects: { scorePct: 24, comboDurationBonus: 1.0, cooldownPct: -8 },
  },
  {
    id: 'ks_rampage',
    name: 'Glass Cannon Rampage',
    tier: 'keystone',
    branch: 'hybrid',
    ...polar(615, 225),
    description: [
      '+1 Flat Damage to ALL skills.',
      '+50% Destruction Score & XP Gain, +1.5s Combo Timer.',
    ],
    drawback: '+15% Cooldown to ALL skills.',
    effects: {
      ksRampage: true,
      globalDamageBonus: 1,
      scorePct: 50,
      comboDurationBonus: 1.5,
      cooldownPct: 15,
    },
  },

  // =========================================================================
  // BRANCH 4: FEROCIOUS BITE -> BLACK FLAME BREATH (West, 270°) — 14 nodes
  // =========================================================================
  {
    id: 'bite_m1',
    name: 'Snap Reflex',
    tier: 'minor',
    branch: 'bite',
    ...polar(210, 256),
    description: ['-14% Ferocious Bite Cooldown'],
    effects: { biteCooldownPct: -14 },
  },
  {
    id: 'bite_m2',
    name: 'Ashen Maw',
    tier: 'minor',
    branch: 'bite',
    ...polar(210, 284),
    description: ['+16% Ferocious Bite Reach', '+12% Ground Scorch Radius'],
    effects: { biteRadiusPct: 16, burnRadiusPct: 12 },
  },
  // Bite Mastery Sub-branch
  {
    id: 'bite_not1',
    name: 'Apex Jaws',
    tier: 'notable',
    branch: 'bite',
    ...polar(325, 252),
    description: [
      '+1 Ferocious Bite Damage',
      '+22% Ferocious Bite Reach',
      '+10% Movement Speed',
    ],
    effects: { biteDamageBonus: 1, biteRadiusPct: 22, moveSpeedPct: 10 },
  },
  {
    id: 'bite_m3',
    name: 'Lunge Stride',
    tier: 'minor',
    branch: 'bite',
    ...polar(435, 248),
    description: ['+12% Movement Speed', '+15% Ferocious Bite Reach'],
    effects: { moveSpeedPct: 12, biteRadiusPct: 15 },
  },
  {
    id: 'bite_not2',
    name: 'Tyrant Crunch',
    tier: 'notable',
    branch: 'bite',
    ...polar(530, 248),
    description: ['+1 Ferocious Bite Damage', '-18% Ferocious Bite Cooldown'],
    effects: { biteDamageBonus: 1, biteCooldownPct: -18 },
  },
  {
    id: 'ks_bite_cdr',
    name: 'Devouring Momentum',
    tier: 'keystone',
    branch: 'bite',
    ...polar(645, 248),
    description: [
      'Every Ferocious Bite hit reduces all other skill cooldowns by 0.50s.',
      '+1 Ferocious Bite Damage.',
    ],
    drawback: '+35% Ferocious Bite Cooldown.',
    effects: {
      ksBiteCdr: true,
      biteDamageBonus: 1,
      biteCooldownPct: 35,
    },
  },
  // Black Flame Evolution Sub-branch (evolves directly from Bite!)
  {
    id: 'unlock_breath',
    name: 'Black Flame Breath',
    tier: 'unlock',
    branch: 'breath',
    ...polar(315, 278),
    description: [
      'UNLOCKS EVOLUTION: Hold Left Click / R3 to charge & unleash Black Flame Breath.',
      'Sweeping black-purple flame cone that scorches the ground and melts structures.',
    ],
    effects: { unlockBreath: true },
  },
  {
    id: 'breath_m1',
    name: 'Deep Inhale',
    tier: 'minor',
    branch: 'breath',
    ...polar(410, 268),
    description: ['+18% Black Flame Charge Speed'],
    effects: { breathChargeSpeedPct: 18 },
  },
  {
    id: 'breath_m2',
    name: 'Long Torrent',
    tier: 'minor',
    branch: 'breath',
    ...polar(410, 290),
    description: ['+18% Black Flame Range'],
    effects: { breathLengthPct: 18 },
  },
  {
    id: 'breath_not1',
    name: 'Abyssal Furnace',
    tier: 'notable',
    branch: 'breath',
    ...polar(495, 278),
    description: [
      '+22% Black Flame Range',
      '+20% Black Flame Cone Width',
      '+20% Ground Scorch Radius',
    ],
    effects: { breathLengthPct: 22, breathAnglePct: 20, burnRadiusPct: 20 },
  },
  {
    id: 'breath_m3',
    name: 'Smoldering Throat',
    tier: 'minor',
    branch: 'breath',
    ...polar(570, 266),
    description: ['-15% Black Flame Cooldown'],
    effects: { breathCooldownPct: -15 },
  },
  {
    id: 'breath_not2',
    name: 'Wildfire Sovereign',
    tier: 'notable',
    branch: 'breath',
    ...polar(570, 292),
    description: ['+35% Ground Scorch Radius', '+1 Black Flame Damage per Tick'],
    effects: { burnRadiusPct: 35, breathDamageBonus: 1 },
  },
  {
    id: 'breath_m4',
    name: 'Violet Embers',
    tier: 'minor',
    branch: 'breath',
    ...polar(615, 278),
    description: ['+20% Black Flame Charge Speed', '+12% Destruction Score & XP'],
    effects: { breathChargeSpeedPct: 20, scorePct: 12 },
  },
  {
    id: 'ks_supernova_maw',
    name: 'Supernova Maw',
    tier: 'keystone',
    branch: 'breath',
    ...polar(695, 278),
    requiredNodes: ['unlock_breath'],
    description: [
      '+55% Black Flame Charge Speed & +40% Black Flame Range.',
      '+45% Ground Scorch Radius.',
    ],
    drawback: 'Rooted in place while charging Black Flame Breath.',
    effects: {
      ksSupernovaMaw: true,
      breathChargeSpeedPct: 55,
      breathLengthPct: 40,
      burnRadiusPct: 45,
    },
  },

  // =========================================================================
  // BRIDGE NW: BLACK FLAME <-> METEOR SLAM (315°) — 4 nodes
  // =========================================================================
  {
    id: 'nw_m1',
    name: 'Volcanic Surge',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(290, 315),
    description: ['+14% Charge Speed (Slam & Flame)'],
    effects: { slamChargeSpeedPct: 14, breathChargeSpeedPct: 14 },
  },
  {
    id: 'nw_m2',
    name: 'Cinder Reach',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(390, 308),
    description: ['+14% Black Flame Range', '+15% Ground Scorch Radius'],
    effects: { breathLengthPct: 14, burnRadiusPct: 15 },
  },
  {
    id: 'nw_m3',
    name: 'Crater Flame',
    tier: 'minor',
    branch: 'hybrid',
    ...polar(390, 322),
    description: ['+12% Meteor Slam AoE', '+15% Ground Scorch Radius'],
    effects: { slamRadiusPct: 12, burnRadiusPct: 15 },
  },
  {
    id: 'nw_not1',
    name: 'Magma Cataclysm',
    tier: 'notable',
    branch: 'hybrid',
    ...polar(490, 315),
    description: [
      '+22% Charge Speed (Slam & Flame)',
      '+28% Ground Scorch Radius',
      '+15% Destruction Score & XP',
    ],
    effects: {
      slamChargeSpeedPct: 22,
      breathChargeSpeedPct: 22,
      burnRadiusPct: 28,
      scorePct: 15,
    },
  },
];

/** Undirected graph edges connecting the 75-node constellation */
export const SKILL_TREE_EDGES: ReadonlyArray<readonly [string, string]> = [
  // Origin -> 4 Cardinal Gateways
  [ORIGIN_NODE_ID, 'unlock_slam'],
  [ORIGIN_NODE_ID, 'unlock_dash'],
  [ORIGIN_NODE_ID, 'unlock_slash'],
  [ORIGIN_NODE_ID, 'core_bite_gate'],

  // Inner Ring
  ['unlock_slam', 'ring_ne'],
  ['ring_ne', 'unlock_dash'],
  ['unlock_dash', 'ring_se'],
  ['ring_se', 'unlock_slash'],
  ['unlock_slash', 'ring_sw'],
  ['ring_sw', 'core_bite_gate'],
  ['core_bite_gate', 'ring_nw'],
  ['ring_nw', 'unlock_slam'],

  // Branch 1: Meteor Slam (North)
  ['unlock_slam', 'slam_m1'],
  ['unlock_slam', 'slam_m2'],
  ['slam_m1', 'unlock_slam_stage2'],
  ['slam_m2', 'unlock_slam_stage2'],
  ['unlock_slam_stage2', 'slam_m3'],
  ['unlock_slam_stage2', 'slam_m4'],
  ['slam_m3', 'slam_not1'],
  ['slam_m3', 'slam_not3'],
  ['slam_m4', 'slam_not2'],
  ['slam_m4', 'slam_not3'],
  ['slam_not1', 'slam_m5'],
  ['slam_not3', 'slam_m5'],
  ['slam_not3', 'slam_m6'],
  ['slam_not2', 'slam_m6'],
  ['slam_m5', 'slam_m6'],
  ['slam_m5', 'ks_slam_aftershock'],
  ['slam_m6', 'ks_slam_aftershock'],

  // Hybrid Fusion Branch: Meteor Slam + Comet Dash -> Shadow-Wing Combo (NE)
  ['ring_ne', 'combo_m1'],
  ['ring_ne', 'combo_m2'],
  ['slam_m2', 'combo_m1'],
  ['dash_m1', 'combo_m2'],
  ['combo_m1', 'unlock_wing_combo'],
  ['combo_m2', 'unlock_wing_combo'],
  ['unlock_wing_combo', 'wing_m1'],
  ['unlock_wing_combo', 'wing_m2'],
  ['wing_m1', 'wing_not1'],
  ['wing_not1', 'slam_not2'],
  ['wing_m2', 'wing_not2'],
  ['wing_not2', 'dash_not2'],
  ['wing_not1', 'wing_m3'],
  ['wing_not2', 'wing_m3'],
  ['wing_m3', 'ks_always_wing'],
  ['wing_not1', 'ks_always_wing'],
  ['wing_not2', 'ks_always_wing'],

  // Branch 2: Comet Dash (East)
  ['unlock_dash', 'dash_m1'],
  ['unlock_dash', 'dash_m2'],
  ['dash_m1', 'dash_not1'],
  ['dash_m2', 'dash_not1'],
  ['dash_not1', 'dash_m3'],
  ['dash_not1', 'dash_m4'],
  ['dash_m3', 'dash_not2'],
  ['dash_not2', 'dash_m5'],
  ['dash_m4', 'dash_not3'],
  ['dash_not3', 'dash_m6'],
  ['dash_m5', 'dash_m6'],

  // Bridge SE: Dash <-> Slash
  ['ring_se', 'se_m1'],
  ['dash_m2', 'se_m1'],
  ['slash_m1', 'se_m1'],
  ['se_m1', 'se_m2'],
  ['se_m1', 'se_m3'],
  ['se_m2', 'se_not1'],
  ['se_m3', 'se_not1'],
  ['dash_not3', 'se_not1'],
  ['slash_not2', 'se_not1'],

  // Branch 3: Smoke Slash (South)
  ['unlock_slash', 'slash_m1'],
  ['unlock_slash', 'slash_m2'],
  ['slash_m1', 'slash_not1'],
  ['slash_m2', 'slash_not1'],
  ['slash_not1', 'slash_m3'],
  ['slash_not1', 'slash_m4'],
  ['slash_m3', 'slash_not2'],
  ['slash_not2', 'slash_m5'],
  ['slash_m4', 'slash_not3'],
  ['slash_not3', 'slash_m6'],
  ['slash_m5', 'slash_m6'],
  ['slash_m5', 'ks_triple_slash'],
  ['slash_m6', 'ks_triple_slash'],

  // Bridge SW: Slash <-> Bite
  ['ring_sw', 'sw_m1'],
  ['slash_m2', 'sw_m1'],
  ['bite_m1', 'sw_m1'],
  ['sw_m1', 'sw_m2'],
  ['sw_m1', 'sw_m3'],
  ['sw_m2', 'sw_not1'],
  ['sw_m3', 'sw_not1'],
  ['sw_not1', 'ks_rampage'],
  ['slash_not3', 'sw_not1'],
  ['bite_not1', 'sw_m3'],
  ['bite_not2', 'sw_not1'],

  // Branch 4: Ferocious Bite -> Black Flame Breath (West)
  ['core_bite_gate', 'bite_m1'],
  ['core_bite_gate', 'bite_m2'],
  ['bite_m1', 'bite_not1'],
  ['bite_not1', 'bite_m3'],
  ['bite_m3', 'bite_not2'],
  ['bite_not2', 'ks_bite_cdr'],
  ['bite_m1', 'unlock_breath'],
  ['bite_m2', 'unlock_breath'],
  ['unlock_breath', 'breath_m1'],
  ['unlock_breath', 'breath_m2'],
  ['breath_m1', 'breath_not1'],
  ['breath_m2', 'breath_not1'],
  ['breath_not1', 'breath_m3'],
  ['breath_not1', 'breath_not2'],
  ['breath_m3', 'breath_m4'],
  ['breath_not2', 'breath_m4'],
  ['breath_m4', 'ks_supernova_maw'],
  ['breath_m3', 'ks_supernova_maw'],
  ['breath_not2', 'ks_supernova_maw'],

  // Bridge NW: Black Flame <-> Meteor Slam
  ['ring_nw', 'nw_m1'],
  ['bite_m2', 'nw_m1'],
  ['slam_m1', 'nw_m1'],
  ['nw_m1', 'nw_m2'],
  ['nw_m1', 'nw_m3'],
  ['nw_m2', 'nw_not1'],
  ['nw_m3', 'nw_not1'],
  ['breath_m2', 'nw_m2'],
  ['breath_not2', 'nw_not1'],
  ['slam_not1', 'nw_not1'],
];

export const SKILL_NODE_MAP: ReadonlyMap<string, SkillTreeNode> = new Map(
  SKILL_TREE_NODES.map((n) => [n.id, n]),
);

const ADJACENCY: Map<string, string[]> = new Map();
for (const node of SKILL_TREE_NODES) {
  ADJACENCY.set(node.id, []);
}
for (const [a, b] of SKILL_TREE_EDGES) {
  ADJACENCY.get(a)?.push(b);
  ADJACENCY.get(b)?.push(a);
}

export function getAdjacentNodeIds(nodeId: string): ReadonlyArray<string> {
  return ADJACENCY.get(nodeId) ?? [];
}

export function createInitialAllocatedNodes(): Set<string> {
  return new Set([ORIGIN_NODE_ID]);
}

export function isAdjacentToAllocated(
  nodeId: string,
  allocated: ReadonlySet<string>,
): boolean {
  if (allocated.has(nodeId)) return false;
  const neighbors = getAdjacentNodeIds(nodeId);
  for (const nb of neighbors) {
    if (allocated.has(nb)) return true;
  }
  return false;
}

export function getMissingPrerequisites(
  nodeId: string,
  allocated: ReadonlySet<string>,
): SkillTreeNode[] {
  const node = SKILL_NODE_MAP.get(nodeId);
  if (!node?.requiredNodes || node.requiredNodes.length === 0) return [];
  const missing: SkillTreeNode[] = [];
  for (const reqId of node.requiredNodes) {
    if (!allocated.has(reqId)) {
      const reqNode = SKILL_NODE_MAP.get(reqId);
      if (reqNode) missing.push(reqNode);
    }
  }
  return missing;
}

/**
 * Checks whether `nodeId` can be allocated right now:
 * - Must have available Skill Points > 0
 * - Must be unallocated and adjacent to at least 1 allocated node
 * - Must satisfy all explicit `requiredNodes` prerequisites (e.g. Wing Combo requires Slam + Dash)
 */
export function canAllocateNode(
  nodeId: string,
  allocated: ReadonlySet<string>,
  availablePoints: number,
): boolean {
  if (availablePoints <= 0) return false;
  if (!SKILL_NODE_MAP.has(nodeId)) return false;
  if (allocated.has(nodeId)) return false;
  if (!isAdjacentToAllocated(nodeId, allocated)) return false;
  if (getMissingPrerequisites(nodeId, allocated).length > 0) return false;
  return true;
}

/**
 * PoE-style refund check: a non-origin allocated node can be refunded ONLY if:
 * 1. No other allocated node lists `nodeId` in its `requiredNodes` prerequisites, AND
 * 2. Removing it leaves every other allocated node still connected to `ORIGIN_NODE_ID`.
 */
export function canRefundNode(nodeId: string, allocated: ReadonlySet<string>): boolean {
  if (nodeId === ORIGIN_NODE_ID) return false;
  if (!allocated.has(nodeId)) return false;

  for (const otherId of allocated) {
    if (otherId === nodeId) continue;
    const other = SKILL_NODE_MAP.get(otherId);
    if (other?.requiredNodes?.includes(nodeId)) {
      return false;
    }
  }

  const targetCount = allocated.size - 1;
  if (targetCount <= 1) return true;

  const visited = new Set<string>([ORIGIN_NODE_ID]);
  const queue: string[] = [ORIGIN_NODE_ID];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nb of getAdjacentNodeIds(cur)) {
      if (nb === nodeId || visited.has(nb) || !allocated.has(nb)) continue;
      visited.add(nb);
      queue.push(nb);
    }
  }
  return visited.size === targetCount;
}

/**
 * Cumulative Destruction score required to reach `level` (level 1 = 0).
 * Snappy roguelike curve: Lv2 at 8 Destruction (a few Bite hits), so unlocking skills feels brisk!
 */
export function destructionForLevel(level: number): number {
  if (level <= 1) return 0;
  let total = 0;
  for (let lv = 1; lv < level; lv++) {
    total += Math.round(8 + (lv - 1) * 4.5 + (lv - 1) * (lv - 1) * 0.45);
  }
  return total;
}

export interface ProgressionInfo {
  level: number;
  totalPointsEarned: number;
  currentLevelFloor: number;
  nextLevelThreshold: number;
  xpProgress: number; // 0..1
}

export function computeProgressionFromDestruction(destructionTotal: number): ProgressionInfo {
  const score = Math.max(0, Math.floor(destructionTotal));
  let level = 1;
  while (level < 60 && score >= destructionForLevel(level + 1)) {
    level++;
  }
  const currentLevelFloor = destructionForLevel(level);
  const nextLevelThreshold = destructionForLevel(level + 1);
  const span = Math.max(1, nextLevelThreshold - currentLevelFloor);
  const xpProgress = Math.max(0, Math.min(1, (score - currentLevelFloor) / span));
  return {
    level,
    totalPointsEarned: STARTING_SKILL_POINTS + (level - 1),
    currentLevelFloor,
    nextLevelThreshold,
    xpProgress,
  };
}

function clampMult(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Computes the complete runtime BeastModifiers from the current set of allocated skill nodes.
 * Level 1 (`{ core_origin }`) starts with ONLY `unlockedBite: true`.
 */
export function computeBeastModifiers(allocated: ReadonlySet<string>): BeastModifiers {
  let unlockedSlash = false;
  let unlockedDash = false;
  let unlockedSlam = false;
  let unlockedSlamStage2 = false;
  let unlockedWingCombo = false;
  let unlockedBreath = false;

  let moveSpeedPct = 0;
  let cooldownPct = 0;
  let globalDamageBonus = 0;
  let burnRadiusPct = 0;
  let scorePct = 0;
  let comboDurationBonus = 0;
  let trampleRadiusPct = 0;

  let slamCooldownPct = 0;
  let slamChargeSpeedPct = 0;
  let slamRadiusPct = 0;
  let slamDamageBonus = 0;
  let slamRangePct = 0;
  let slamHeightPct = 0;

  let slashCooldownPct = 0;
  let slashRadiusPct = 0;
  let slashDamageBonus = 0;

  let dashCooldownPct = 0;
  let dashSpeedPct = 0;
  let dashRadiusPct = 0;
  let dashDamageBonus = 0;
  let wingWidthPct = 0;

  let biteCooldownPct = 0;
  let biteRadiusPct = 0;
  let biteDamageBonus = 0;

  let breathCooldownPct = 0;
  let breathChargeSpeedPct = 0;
  let breathLengthPct = 0;
  let breathAnglePct = 0;
  let breathDamageBonus = 0;

  let ksStage2Cataclysm = false;
  let ksTripleSlash = false;
  let ksAlwaysWingDash = false;
  let ksBiteCdr = false;
  let ksSupernovaMaw = false;
  let ksRampage = false;

  for (const id of allocated) {
    const node = SKILL_NODE_MAP.get(id);
    if (!node) continue;
    const e = node.effects;
    if (e.unlockSlash) unlockedSlash = true;
    if (e.unlockDash) unlockedDash = true;
    if (e.unlockSlam) unlockedSlam = true;
    if (e.unlockSlamStage2) unlockedSlamStage2 = true;
    if (e.unlockWingCombo) unlockedWingCombo = true;
    if (e.unlockBreath) unlockedBreath = true;

    if (e.moveSpeedPct) moveSpeedPct += e.moveSpeedPct;
    if (e.cooldownPct) cooldownPct += e.cooldownPct;
    if (e.globalDamageBonus) globalDamageBonus += e.globalDamageBonus;
    if (e.burnRadiusPct) burnRadiusPct += e.burnRadiusPct;
    if (e.scorePct) scorePct += e.scorePct;
    if (e.comboDurationBonus) comboDurationBonus += e.comboDurationBonus;
    if (e.trampleRadiusPct) trampleRadiusPct += e.trampleRadiusPct;

    if (e.slamCooldownPct) slamCooldownPct += e.slamCooldownPct;
    if (e.slamChargeSpeedPct) slamChargeSpeedPct += e.slamChargeSpeedPct;
    if (e.slamRadiusPct) slamRadiusPct += e.slamRadiusPct;
    if (e.slamDamageBonus) slamDamageBonus += e.slamDamageBonus;
    if (e.slamRangePct) slamRangePct += e.slamRangePct;
    if (e.slamHeightPct) slamHeightPct += e.slamHeightPct;

    if (e.slashCooldownPct) slashCooldownPct += e.slashCooldownPct;
    if (e.slashRadiusPct) slashRadiusPct += e.slashRadiusPct;
    if (e.slashDamageBonus) slashDamageBonus += e.slashDamageBonus;

    if (e.dashCooldownPct) dashCooldownPct += e.dashCooldownPct;
    if (e.dashSpeedPct) dashSpeedPct += e.dashSpeedPct;
    if (e.dashRadiusPct) dashRadiusPct += e.dashRadiusPct;
    if (e.dashDamageBonus) dashDamageBonus += e.dashDamageBonus;
    if (e.wingWidthPct) wingWidthPct += e.wingWidthPct;

    if (e.biteCooldownPct) biteCooldownPct += e.biteCooldownPct;
    if (e.biteRadiusPct) biteRadiusPct += e.biteRadiusPct;
    if (e.biteDamageBonus) biteDamageBonus += e.biteDamageBonus;

    if (e.breathCooldownPct) breathCooldownPct += e.breathCooldownPct;
    if (e.breathChargeSpeedPct) breathChargeSpeedPct += e.breathChargeSpeedPct;
    if (e.breathLengthPct) breathLengthPct += e.breathLengthPct;
    if (e.breathAnglePct) breathAnglePct += e.breathAnglePct;
    if (e.breathDamageBonus) breathDamageBonus += e.breathDamageBonus;

    if (e.ksStage2Cataclysm) ksStage2Cataclysm = true;
    if (e.ksTripleSlash) ksTripleSlash = true;
    if (e.ksAlwaysWingDash) ksAlwaysWingDash = true;
    if (e.ksBiteCdr) ksBiteCdr = true;
    if (e.ksSupernovaMaw) ksSupernovaMaw = true;
    if (e.ksRampage) ksRampage = true;
  }

  return {
    unlockedBite: true,
    unlockedSlash,
    unlockedDash,
    unlockedSlam,
    unlockedSlamStage2,
    unlockedWingCombo,
    unlockedBreath,

    moveSpeedMult: clampMult(1 + moveSpeedPct / 100, 0.5, 2.5),
    cooldownMult: clampMult(1 + cooldownPct / 100, 0.35, 2.0),
    globalDamageBonus,
    burnRadiusMult: clampMult(1 + burnRadiusPct / 100, 0.6, 3.0),
    scoreMult: clampMult(1 + scorePct / 100, 0.5, 4.0),
    comboDurationBonus,
    trampleRadiusMult: clampMult(1 + trampleRadiusPct / 100, 0.8, 2.5),

    slamCooldownMult: clampMult(1 + slamCooldownPct / 100, 0.35, 2.2),
    slamChargeSpeedMult: clampMult(1 + slamChargeSpeedPct / 100, 0.5, 3.0),
    slamRadiusMult: clampMult(1 + slamRadiusPct / 100, 0.6, 2.8),
    slamDamageBonus,
    slamRangeMult: clampMult(1 + slamRangePct / 100, 0.7, 2.8),
    slamHeightMult: clampMult(1 + slamHeightPct / 100, 0.8, 2.6),

    slashCooldownMult: clampMult(1 + slashCooldownPct / 100, 0.35, 2.2),
    slashRadiusMult: clampMult(1 + slashRadiusPct / 100, 0.6, 2.6),
    slashDamageBonus,

    dashCooldownMult: clampMult(1 + dashCooldownPct / 100, 0.35, 2.2),
    dashSpeedMult: clampMult(1 + dashSpeedPct / 100, 0.6, 2.2),
    dashRadiusMult: clampMult(1 + dashRadiusPct / 100, 0.6, 2.4),
    dashDamageBonus,
    wingWidthMult: clampMult(1 + wingWidthPct / 100, 0.7, 2.4),

    biteCooldownMult: clampMult(1 + biteCooldownPct / 100, 0.35, 2.2),
    biteRadiusMult: clampMult(1 + biteRadiusPct / 100, 0.6, 2.5),
    biteDamageBonus,

    breathCooldownMult: clampMult(1 + breathCooldownPct / 100, 0.35, 2.2),
    breathChargeSpeedMult: clampMult(1 + breathChargeSpeedPct / 100, 0.5, 3.0),
    breathLengthMult: clampMult(1 + breathLengthPct / 100, 0.6, 2.4),
    breathAngleMult: clampMult(1 + breathAnglePct / 100, 0.7, 2.0),
    breathDamageBonus,

    ksStage2Cataclysm,
    ksTripleSlash,
    ksAlwaysWingDash,
    ksBiteCdr,
    ksSupernovaMaw,
    ksRampage,
  };
}

/**
 * Returns the effective Meteor Slam impact radius multiplier for the given stage.
 * - Stage 1 (Tap): stays compact/nimble — receives 35% of bonus AoE nodes (capped at 1.45x).
 * - Stage 2 (Hold): receives 100% of all Meteor Slam AoE nodes.
 */
export function getEffectiveSlamRadiusMult(mods: BeastModifiers, stage: 1 | 2): number {
  if (stage === 1) {
    const bonus = mods.slamRadiusMult - 1;
    return Math.min(1.45, Math.max(0.75, 1 + bonus * 0.35));
  }
  return mods.slamRadiusMult;
}

/**
 * Returns the effective Stage 2 (Hold) Wave 2 Rolling Aftershock radius multiplier.
 * Empowered by the `Cataclysmic Aftershock` keystone (+25% extra radius).
 */
export function getEffectiveSlamAftershockMult(mods: BeastModifiers): number {
  return Math.min(3.0, mods.slamRadiusMult * (mods.ksStage2Cataclysm ? 1.25 : 1.0));
}

/**
 * Returns the effective Meteor Slam horizontal leap range multiplier for the given stage.
 * - Stage 1 (Tap): scales gently (45% of bonus, capped at 1.55x) so Tap stays snappy.
 * - Stage 2 (Hold): receives 100% of all Meteor Leap Range nodes.
 */
export function getEffectiveSlamRangeMult(mods: BeastModifiers, stage: 1 | 2): number {
  if (stage === 1) {
    const bonus = mods.slamRangeMult - 1;
    return Math.min(1.55, Math.max(0.75, 1 + bonus * 0.45));
  }
  return mods.slamRangeMult;
}

/**
 * Returns the effective Meteor Slam launch peak height multiplier for the given stage.
 * - Stage 1 (Tap): scales gently (40% of bonus, capped at 1.48x).
 * - Stage 2 (Hold): receives 100% of all Meteor Leap Height nodes.
 */
export function getEffectiveSlamHeightMult(mods: BeastModifiers, stage: 1 | 2): number {
  if (stage === 1) {
    const bonus = mods.slamHeightMult - 1;
    return Math.min(1.48, Math.max(0.8, 1 + bonus * 0.4));
  }
  return mods.slamHeightMult;
}
