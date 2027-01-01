import { BeastModifiers, SkillBranch } from './skillTree';
import { SkillCooldowns } from './types';

export type KnownActiveSkillId = 'bite' | 'smoke_slash' | 'comet_dash' | 'meteor_slam';
export type ActiveSkillId = KnownActiveSkillId | (string & {});
export type SlotIndex = 0 | 1 | 2 | 3 | 4;

export const ACTIVE_SLOT_COUNT = 5;
export const SLOT_INDICES: ReadonlyArray<SlotIndex> = [0, 1, 2, 3, 4];

export type EquippedLoadout = [
  ActiveSkillId | null,
  ActiveSkillId | null,
  ActiveSkillId | null,
  ActiveSkillId | null,
  ActiveSkillId | null,
];

export type SkillIconKind = 'bite' | 'slash' | 'dash' | 'slam' | 'flame';

export interface SkillDefinition {
  id: ActiveSkillId;
  name: string;
  shortLabel: string;
  description: string;
  icon: SkillIconKind;
  branch: SkillBranch;
  isStarter: boolean;
  unlockNodeId?: string;
  supportsHoldEvolution?: boolean;
  evolutionName?: string;
  evolutionNodeId?: string;
  cooldownKey: keyof SkillCooldowns;
  holdCooldownKey?: keyof SkillCooldowns;
}

export interface ComboDefinition {
  id: string;
  name: string;
  shortLabel: string;
  requiredUnlockNode: string;
  holdSkillId: ActiveSkillId;
  pressSkillId: ActiveSkillId;
  description: string;
}

export const SHADOW_WING_COMBO: ComboDefinition = {
  id: 'shadow_wing_skim',
  name: 'Blazing Shadow-Wing Skim',
  shortLabel: 'WING SKIM!',
  requiredUnlockNode: 'unlock_wing_combo',
  holdSkillId: 'meteor_slam',
  pressSkillId: 'comet_dash',
  description:
    'Hold Meteor Slam slot then press Comet Dash slot to cancel Slam into a 7u-wide blazing shadow-wing flight.',
};

export const SKILL_REGISTRY: ReadonlyArray<SkillDefinition> = [
  {
    id: 'bite',
    name: 'Ferocious Bite',
    shortLabel: 'BITE',
    description: 'Scrappy upper-body snap bite usable while moving. Evolves with Hold into Black Flame Breath.',
    icon: 'bite',
    branch: 'bite',
    isStarter: true,
    supportsHoldEvolution: true,
    evolutionName: 'Black Flame Breath',
    evolutionNodeId: 'unlock_breath',
    cooldownKey: 'bite',
    holdCooldownKey: 'breath',
  },
  {
    id: 'smoke_slash',
    name: 'Smoke Slash',
    shortLabel: 'SLASH',
    description: 'Fast serrated dark-smoke claw wave sweeping ahead of the beast.',
    icon: 'slash',
    branch: 'slash',
    isStarter: false,
    unlockNodeId: 'unlock_slash',
    cooldownKey: 'slash',
  },
  {
    id: 'comet_dash',
    name: 'Comet Dash',
    shortLabel: 'DASH',
    description: 'High-speed comet burst leaving a fading scorch trench. Combos with Meteor Slam.',
    icon: 'dash',
    branch: 'dash',
    isStarter: false,
    unlockNodeId: 'unlock_dash',
    cooldownKey: 'dash',
  },
  {
    id: 'meteor_slam',
    name: 'Meteor Slam',
    shortLabel: 'SLAM',
    description: 'Shapeshift into a dark meteor and crash down. Evolves with Hold into Stage 2 Blazing Cataclysm.',
    icon: 'slam',
    branch: 'slam',
    isStarter: false,
    unlockNodeId: 'unlock_slam',
    supportsHoldEvolution: true,
    evolutionName: 'Blazing Cataclysm (Stage 2)',
    evolutionNodeId: 'unlock_slam_stage2',
    cooldownKey: 'slam',
  },
];

export const SKILL_REGISTRY_MAP: ReadonlyMap<string, SkillDefinition> = new Map(
  SKILL_REGISTRY.map((def) => [def.id, def]),
);

export const COMBO_REGISTRY: ReadonlyArray<ComboDefinition> = [SHADOW_WING_COMBO];

/** Level-1 humble starter loadout: ONLY Ferocious Bite equipped in Slot 1. */
export function createInitialLoadout(): EquippedLoadout {
  return ['bite', null, null, null, null];
}

export function cloneLoadout(loadout: ReadonlyArray<ActiveSkillId | null>): EquippedLoadout {
  return [
    loadout[0] ?? null,
    loadout[1] ?? null,
    loadout[2] ?? null,
    loadout[3] ?? null,
    loadout[4] ?? null,
  ];
}

export function findSkillSlot(
  loadout: ReadonlyArray<ActiveSkillId | null>,
  skillId: ActiveSkillId,
): SlotIndex | -1 {
  for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
    if (loadout[i] === skillId) return i as SlotIndex;
  }
  return -1;
}

export function isSkillEquipped(
  loadout: ReadonlyArray<ActiveSkillId | null>,
  skillId: ActiveSkillId,
): boolean {
  return findSkillSlot(loadout, skillId) !== -1;
}

export function isActiveSkillUnlocked(skillId: ActiveSkillId, mods: BeastModifiers): boolean {
  switch (skillId) {
    case 'bite':
      return mods.unlockedBite;
    case 'smoke_slash':
      return mods.unlockedSlash;
    case 'comet_dash':
      return mods.unlockedDash;
    case 'meteor_slam':
      return mods.unlockedSlam;
    default:
      return false;
  }
}

export function isHoldEvolutionUnlocked(skillId: ActiveSkillId, mods: BeastModifiers): boolean {
  switch (skillId) {
    case 'bite':
      return mods.unlockedBreath;
    case 'meteor_slam':
      return mods.unlockedSlamStage2;
    default:
      return false;
  }
}

/**
 * Checks whether a cross-skill branch combo is currently usable:
 * - Its Skill Tree node must be unlocked
 * - BOTH required active skills must be unlocked
 * - BOTH required active skills must be equipped in the active 5-slot loadout
 */
export function isComboAvailable(
  combo: ComboDefinition,
  mods: BeastModifiers,
  loadout: ReadonlyArray<ActiveSkillId | null>,
): boolean {
  if (combo.id === 'shadow_wing_skim' && !mods.unlockedWingCombo) {
    return false;
  }
  if (!isActiveSkillUnlocked(combo.holdSkillId, mods)) return false;
  if (!isActiveSkillUnlocked(combo.pressSkillId, mods)) return false;
  return isSkillEquipped(loadout, combo.holdSkillId) && isSkillEquipped(loadout, combo.pressSkillId);
}

/** Returns a list of all active skills unlocked under the current modifiers. */
export function getUnlockedActiveSkills(mods: BeastModifiers): SkillDefinition[] {
  return SKILL_REGISTRY.filter((def) => isActiveSkillUnlocked(def.id, mods));
}

/**
 * Auto-equips a newly unlocked active skill into the first free slot (`null`).
 * No-op if the skill is already equipped or all 5 slots are full.
 */
export function autoEquipSkill(
  loadout: ReadonlyArray<ActiveSkillId | null>,
  skillId: ActiveSkillId,
): EquippedLoadout {
  const next = cloneLoadout(loadout);
  if (findSkillSlot(next, skillId) !== -1) return next;
  for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
    if (next[i] === null) {
      next[i] = skillId;
      return next;
    }
  }
  return next;
}

/**
 * Assigns `skillId` to `targetSlot`. If `skillId` is already equipped in another slot,
 * cleanly swaps the two slots so duplicates never occur.
 */
export function assignSkillToSlot(
  loadout: ReadonlyArray<ActiveSkillId | null>,
  skillId: ActiveSkillId,
  targetSlot: SlotIndex,
): EquippedLoadout {
  const next = cloneLoadout(loadout);
  const prevIdx = findSkillSlot(next, skillId);
  if (prevIdx === targetSlot) return next;
  if (prevIdx !== -1) {
    const displaced = next[targetSlot];
    next[targetSlot] = skillId;
    next[prevIdx] = displaced;
  } else {
    next[targetSlot] = skillId;
  }
  return next;
}

/**
 * Clears `slotIndex` to `null` ONLY if at least one other slot remains equipped,
 * guaranteeing the player is never left with zero active abilities.
 */
export function clearLoadoutSlot(
  loadout: ReadonlyArray<ActiveSkillId | null>,
  slotIndex: SlotIndex,
): EquippedLoadout {
  const next = cloneLoadout(loadout);
  if (next[slotIndex] === null) return next;
  let equippedCount = 0;
  for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
    if (next[i] !== null) equippedCount++;
  }
  if (equippedCount <= 1) return next;
  next[slotIndex] = null;
  return next;
}

/**
 * Removes any locked skill from the loadout after refund/respec.
 * Ensures `'bite'` remains equipped in Slot 0 if every slot would otherwise become empty.
 */
export function pruneLockedSkillsFromLoadout(
  loadout: ReadonlyArray<ActiveSkillId | null>,
  mods: BeastModifiers,
): EquippedLoadout {
  const next = cloneLoadout(loadout);
  let equippedCount = 0;
  for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
    const id = next[i];
    if (id && !isActiveSkillUnlocked(id, mods)) {
      next[i] = null;
    } else if (id !== null) {
      equippedCount++;
    }
  }
  if (equippedCount === 0 && mods.unlockedBite) {
    next[0] = 'bite';
  }
  return next;
}
