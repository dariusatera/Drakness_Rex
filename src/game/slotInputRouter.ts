import {
  ACTIVE_SLOT_COUNT,
  ActiveSkillId,
  COMBO_REGISTRY,
  findSkillSlot,
  isActiveSkillUnlocked,
  isComboAvailable,
  SHADOW_WING_COMBO,
  SlotIndex,
} from './skillRegistry';
import { BeastModifiers } from './skillTree';
import {
  BEAST_LMB_HOLD_THRESHOLD,
  BEAST_SLAM_HOLD_THRESHOLD,
  BEAST_SLAM_STAGE2_CANCEL_TIME,
  BEAST_WING_COMBO_HOLD_MIN,
  BEAST_WING_SKID_CANCEL_TIME,
  BEAST_WING_SLAM_CANCEL_WINDOW,
  BeastState,
  INPUT_BUFFER_WINDOW,
  InputState,
} from './types';

interface SlotHoldTracker {
  pressing: boolean;
  holdTime: number;
  promotedToHold: boolean;
  consumedByCombo: boolean;
}

export interface SlotDownResult {
  triggeredCombo: boolean;
  startedHoldTrack: boolean;
  stoppedSlamCharge: boolean;
}

export interface SlotAimVector {
  x: number;
  z: number;
}

function emptyTracker(): SlotHoldTracker {
  return {
    pressing: false,
    holdTime: 0,
    promotedToHold: false,
    consumedByCombo: false,
  };
}

/**
 * Pure, decoupled slot-driven Tap / Hold / Cross-Skill Combo router.
 * Maps logical slot indices (0..4) -> equipped `ActiveSkillId` -> `InputState` buffers,
 * completely independent of physical keyboard keys, mouse buttons, Xbox buttons, or touch widgets.
 */
export class SlotInputRouter {
  private readonly trackers: [
    SlotHoldTracker,
    SlotHoldTracker,
    SlotHoldTracker,
    SlotHoldTracker,
    SlotHoldTracker,
  ] = [emptyTracker(), emptyTracker(), emptyTracker(), emptyTracker(), emptyTracker()];

  public reset(): void {
    for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
      const t = this.trackers[i];
      t.pressing = false;
      t.holdTime = 0;
      t.promotedToHold = false;
      t.consumedByCombo = false;
    }
  }

  public isSlotPressing(slotIndex: SlotIndex): boolean {
    return this.trackers[slotIndex].pressing;
  }

  public getHoldSkillSlotProgress(
    skillId: ActiveSkillId,
    loadout: ReadonlyArray<ActiveSkillId | null>,
  ): number {
    const idx = findSkillSlot(loadout, skillId);
    if (idx === -1) return 0;
    return this.trackers[idx].holdTime;
  }

  private canStartSlam(beastState: BeastState): boolean {
    if (beastState.cooldowns.slam > 0) return false;
    const recoverCancelReady =
      beastState.action === 'leap_recover' &&
      (beastState.slamStage === 2
        ? beastState.actionTimer >= BEAST_SLAM_STAGE2_CANCEL_TIME
        : beastState.actionTimer >= beastState.actionDuration * 0.55);
    const wingSkidCancelReady =
      beastState.action === 'wing_skid' && beastState.actionTimer >= BEAST_WING_SKID_CANCEL_TIME;
    return (
      beastState.action === 'idle' ||
      beastState.action === 'walk' ||
      beastState.action === 'run' ||
      recoverCancelReady ||
      wingSkidCancelReady
    );
  }

  /**
   * Returns true when `Blazing Shadow-Wing Skim` can currently be triggered by pressing
   * the slot holding `comet_dash` (requires node unlocked + BOTH Slam & Dash unlocked & equipped).
   */
  public isWingComboWindowActive(
    beastState: BeastState,
    mods: BeastModifiers,
    loadout: ReadonlyArray<ActiveSkillId | null>,
  ): boolean {
    if (!isComboAvailable(SHADOW_WING_COMBO, mods, loadout)) return false;
    if (beastState.cooldowns.dash > 0) return false;

    const slamSlot = findSkillSlot(loadout, SHADOW_WING_COMBO.holdSkillId);
    const holdingSlamSlot =
      slamSlot !== -1 &&
      this.trackers[slamSlot].pressing &&
      !this.trackers[slamSlot].consumedByCombo &&
      this.trackers[slamSlot].holdTime >= BEAST_WING_COMBO_HOLD_MIN;

    return (
      holdingSlamSlot ||
      beastState.action === 'leap_charge' ||
      (beastState.action === 'leap_up' && beastState.actionTimer < BEAST_WING_SLAM_CANCEL_WINDOW)
    );
  }

  public onSlotDown(
    slotIndex: SlotIndex,
    beastState: BeastState,
    input: InputState,
    mods: BeastModifiers,
    loadout: ReadonlyArray<ActiveSkillId | null>,
    aimDir?: SlotAimVector | null,
  ): SlotDownResult {
    const skillId = loadout[slotIndex];
    if (!skillId || !isActiveSkillUnlocked(skillId, mods)) {
      return { triggeredCombo: false, startedHoldTrack: false, stoppedSlamCharge: false };
    }

    // 1. Check cross-skill branch combos first (strictly by SkillId, never physical key!)
    for (const combo of COMBO_REGISTRY) {
      if (skillId === combo.pressSkillId && this.isWingComboWindowActive(beastState, mods, loadout)) {
        const holdSlot = findSkillSlot(loadout, combo.holdSkillId);
        if (holdSlot !== -1) {
          this.trackers[holdSlot].consumedByCombo = true;
          this.trackers[holdSlot].promotedToHold = false;
        }
        input.slamHeld = false;
        input.slamReleased = false;
        input.slamBuffered = 0;
        if (aimDir && Math.hypot(aimDir.x, aimDir.z) > 0.01) {
          input.aimDirX = aimDir.x;
          input.aimDirZ = aimDir.z;
        } else {
          input.aimDirX = null;
          input.aimDirZ = null;
        }
        input.wingDashBuffered = INPUT_BUFFER_WINDOW;
        return { triggeredCombo: true, startedHoldTrack: false, stoppedSlamCharge: true };
      }
    }

    // 2. Dispatch strictly by equipped SkillId
    if (skillId === 'bite') {
      if (!mods.unlockedBreath) {
        // Black Flame Breath still locked: fire Bite immediately with zero hold delay
        if (aimDir && Math.hypot(aimDir.x, aimDir.z) > 0.01) {
          input.aimDirX = aimDir.x;
          input.aimDirZ = aimDir.z;
        } else {
          input.aimDirX = null;
          input.aimDirZ = null;
        }
        input.biteBuffered = INPUT_BUFFER_WINDOW;
        return { triggeredCombo: false, startedHoldTrack: false, stoppedSlamCharge: false };
      }
      const tracker = this.trackers[slotIndex];
      tracker.pressing = true;
      tracker.holdTime = 0;
      tracker.promotedToHold = false;
      tracker.consumedByCombo = false;
      return { triggeredCombo: false, startedHoldTrack: true, stoppedSlamCharge: false };
    }

    if (skillId === 'meteor_slam') {
      if (!this.canStartSlam(beastState)) {
        return { triggeredCombo: false, startedHoldTrack: false, stoppedSlamCharge: false };
      }
      const canHoldSlam =
        mods.unlockedSlamStage2 || isComboAvailable(SHADOW_WING_COMBO, mods, loadout);
      if (!canHoldSlam) {
        // Neither Stage 2 Charge nor Wing Combo unlocked/equipped -> instant Stage 1 Slam!
        input.slamBuffered = INPUT_BUFFER_WINDOW;
        return { triggeredCombo: false, startedHoldTrack: false, stoppedSlamCharge: false };
      }
      const tracker = this.trackers[slotIndex];
      tracker.pressing = true;
      tracker.holdTime = 0;
      tracker.promotedToHold = false;
      tracker.consumedByCombo = false;
      return { triggeredCombo: false, startedHoldTrack: true, stoppedSlamCharge: false };
    }

    if (skillId === 'smoke_slash') {
      if (aimDir && Math.hypot(aimDir.x, aimDir.z) > 0.01) {
        input.aimDirX = aimDir.x;
        input.aimDirZ = aimDir.z;
      } else {
        input.aimDirX = null;
        input.aimDirZ = null;
      }
      input.slashBuffered = INPUT_BUFFER_WINDOW;
      return { triggeredCombo: false, startedHoldTrack: false, stoppedSlamCharge: false };
    }

    if (skillId === 'comet_dash') {
      if (aimDir && Math.hypot(aimDir.x, aimDir.z) > 0.01) {
        input.aimDirX = aimDir.x;
        input.aimDirZ = aimDir.z;
      } else {
        input.aimDirX = null;
        input.aimDirZ = null;
      }
      input.dashBuffered = INPUT_BUFFER_WINDOW;
      return { triggeredCombo: false, startedHoldTrack: false, stoppedSlamCharge: false };
    }

    return { triggeredCombo: false, startedHoldTrack: false, stoppedSlamCharge: false };
  }

  public step(
    dt: number,
    input: InputState,
    mods: BeastModifiers,
    loadout: ReadonlyArray<ActiveSkillId | null>,
  ): void {
    for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
      const tracker = this.trackers[i];
      if (!tracker.pressing || tracker.consumedByCombo) continue;
      const skillId = loadout[i];
      if (!skillId) {
        tracker.pressing = false;
        tracker.holdTime = 0;
        tracker.promotedToHold = false;
        continue;
      }

      tracker.holdTime += dt;

      if (
        skillId === 'bite' &&
        mods.unlockedBreath &&
        !tracker.promotedToHold &&
        tracker.holdTime >= BEAST_LMB_HOLD_THRESHOLD
      ) {
        tracker.promotedToHold = true;
        input.breathHeld = true;
        input.breathReleased = false;
      } else if (
        skillId === 'meteor_slam' &&
        mods.unlockedSlamStage2 &&
        !tracker.promotedToHold &&
        tracker.holdTime >= BEAST_SLAM_HOLD_THRESHOLD
      ) {
        tracker.promotedToHold = true;
        input.slamHeld = true;
        input.slamReleased = false;
      }
    }
  }

  public onSlotUp(
    slotIndex: SlotIndex,
    input: InputState,
    loadout: ReadonlyArray<ActiveSkillId | null>,
    aimDir?: SlotAimVector | null,
    cancelOnly = false,
  ): void {
    const tracker = this.trackers[slotIndex];
    if (!tracker.pressing) return;

    const wasPromoted = tracker.promotedToHold;
    const wasConsumed = tracker.consumedByCombo;
    tracker.pressing = false;
    tracker.holdTime = 0;
    tracker.promotedToHold = false;
    tracker.consumedByCombo = false;

    // Anti-accidental-release guard after combo cancel!
    if (wasConsumed) return;

    const skillId = loadout[slotIndex];
    if (skillId === 'bite') {
      if (!wasPromoted) {
        if (cancelOnly) return;
        if (aimDir && Math.hypot(aimDir.x, aimDir.z) > 0.01) {
          input.aimDirX = aimDir.x;
          input.aimDirZ = aimDir.z;
        } else {
          input.aimDirX = null;
          input.aimDirZ = null;
        }
        input.biteBuffered = INPUT_BUFFER_WINDOW;
      } else {
        input.breathHeld = false;
        input.breathReleased = true;
      }
    } else if (skillId === 'meteor_slam') {
      if (!wasPromoted) {
        if (cancelOnly) return;
        input.slamBuffered = INPUT_BUFFER_WINDOW;
      } else {
        input.slamHeld = false;
        input.slamReleased = true;
      }
    }
  }
}
