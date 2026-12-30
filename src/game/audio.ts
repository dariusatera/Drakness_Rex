/**
 * 100% Pure Sample-Based AAA / Zenless-Zone-Zero-Grade Web Audio SFX Engine.
 *
 * Loads 55 studio-mastered CC0 1.0 real recorded sound effects (32 kHz hero combat
 * sheen + 22 kHz cinematic sub-booms & seamless loops) from `/sfx/soundbank.sbank`.
 *
 * Uses AAA sound-design techniques with ZERO procedural synthesis and ZERO clipping:
 *   - Precision micro-timing ("flamming"): crisp snap at t=0ms -> sub-boom at t=16-22ms
 *     -> roaring shockwave/blaze -> sizzling tail so layers never mask each other.
 *   - Clean 2-shelf mastering contour + transparent DynamicsCompressor (-8 dB) so hits
 *     sound huge and thunderous on both PC speakers and Android phones without distortion.
 *   - Dynamic ambient sidechain ducking on major impacts/slashes so explosions punch out
 *     of clean headroom.
 */

import { StructureMaterial } from './types';

const SOUNDBANK_URL = '/sfx/soundbank.sbank?v=8';

type SfxKey =
  | 'stomp_walk_1'
  | 'stomp_walk_2'
  | 'stomp_walk_3'
  | 'stomp_run_1'
  | 'stomp_run_2'
  | 'stomp_run_3'
  | 'smoke_puff'
  | 'smoke_poof'
  | 'smoke_bomb'
  | 'smoke_ambient'
  | 'leap_smoke'
  | 'leap_grunt'
  | 'meteor_launch'
  | 'meteor_explosion'
  | 'meteor_aftershock'
  | 'slam_boom'
  | 'slam_roar'
  | 'roar_finisher'
  | 'charge_rumble'
  | 'charge_ready'
  | 'slash_blade'
  | 'slash_blade_hi'
  | 'slash_smoke'
  | 'slash_snarl'
  | 'kagutsuchi_blade'
  | 'kagutsuchi_fire_cut'
  | 'kagutsuchi_blaze'
  | 'kagutsuchi_dark_aura'
  | 'aaa_sub_boom'
  | 'aaa_death_boom'
  | 'aaa_shockwave'
  | 'aaa_impact_snap'
  | 'aaa_dash_blink'
  | 'aaa_charge_confirm'
  | 'aaa_apex_flare'
  | 'dash_whoosh'
  | 'dash_burst'
  | 'dash_roar'
  | 'pole_snap'
  | 'pole_zap'
  | 'wood_break_1'
  | 'wood_break_2'
  | 'wood_break_3'
  | 'wood_heavy'
  | 'building_collapse'
  | 'glass_shatter'
  | 'metal_crash'
  | 'metal_hit'
  | 'crop_rustle'
  | 'breath_flamethrower'
  | 'breath_ignite'
  | 'breath_crackle'
  | 'bite_1'
  | 'bite_2'
  | 'bite_3';

interface BankEntry {
  offset: number;
  length: number;
}

interface PlayOptions {
  gain?: number;
  playbackRate?: number;
  detuneCents?: number;
  delaySec?: number;
  offsetSec?: number;
  durationSec?: number;
  fadeOutSec?: number;
  lowpassHz?: number;
  highpassHz?: number;
  lowShelfHz?: number;
  lowShelfGainDb?: number;
}

interface ActiveVoice {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

const WALK_STOMP_KEYS: readonly SfxKey[] = [
  'stomp_walk_1',
  'stomp_walk_2',
  'stomp_walk_3',
];

const RUN_STOMP_KEYS: readonly SfxKey[] = [
  'stomp_run_1',
  'stomp_run_2',
  'stomp_run_3',
];

const WOOD_BREAK_KEYS: readonly SfxKey[] = [
  'wood_break_1',
  'wood_break_2',
  'wood_break_3',
];

const BITE_KEYS: readonly SfxKey[] = [
  'bite_1',
  'bite_2',
  'bite_3',
];

const MASTER_GAIN = 0.92;

function jitter(value: number, pct = 0.045): number {
  return value * (1 + (Math.random() * 2 - 1) * pct);
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private muted = false;

  private rawBank: ArrayBuffer | null = null;
  private bankManifest: Partial<Record<SfxKey, BankEntry>> | null = null;
  private readonly decodedBuffers = new Map<SfxKey, AudioBuffer>();
  private decodingStarted = false;
  private readonly lastPlayedMs = new Map<string, number>();

  private activeFootstep: ActiveVoice | null = null;
  private stepCounter = 0;
  private lastBiteIdx = -1;

  private ambientSource: AudioBufferSourceNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientDuckGain: GainNode | null = null;
  private ambientTargetGain = 0;

  // Pure sample-based looping charge state for Black Flame Breath
  private chargeNodes: {
    rumbleSrc: AudioBufferSourceNode | null;
    rumbleFilter: BiquadFilterNode;
    rumbleGain: GainNode;
    crackleSrc: AudioBufferSourceNode | null;
    crackleFilter: BiquadFilterNode;
    crackleGain: GainNode;
    smokeSrc: AudioBufferSourceNode | null;
    smokeFilter: BiquadFilterNode;
    smokeGain: GainNode;
  } | null = null;
  private fireVoices: ActiveVoice[] = [];
  private fullChargeChimePlayed = false;

  // Pure sample-based looping charge state for Stage 2 Meteor Slam
  private slamChargeNodes: {
    rumbleSrc: AudioBufferSourceNode | null;
    rumbleFilter: BiquadFilterNode;
    rumbleGain: GainNode;
    crackleSrc: AudioBufferSourceNode | null;
    crackleFilter: BiquadFilterNode;
    crackleGain: GainNode;
    smokeSrc: AudioBufferSourceNode | null;
    smokeFilter: BiquadFilterNode;
    smokeGain: GainNode;
  } | null = null;
  private slamFullChimePlayed = false;

  constructor() {
    this.prefetchSoundbank();
  }

  private prefetchSoundbank(): void {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    fetch(SOUNDBANK_URL)
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((buf) => {
        if (!buf || buf.byteLength < 8) return;
        const view = new DataView(buf);
        const magic =
          String.fromCharCode(view.getUint8(0)) +
          String.fromCharCode(view.getUint8(1)) +
          String.fromCharCode(view.getUint8(2)) +
          String.fromCharCode(view.getUint8(3));
        if (magic !== 'SBNK') {
          console.warn('[SoundEngine] Invalid soundbank header:', magic);
          return;
        }
        const manifestLen = view.getUint32(4, true);
        if (8 + manifestLen > buf.byteLength) return;
        const manifestBytes = new Uint8Array(buf, 8, manifestLen);
        const manifestJson = new TextDecoder().decode(manifestBytes);
        this.bankManifest = JSON.parse(manifestJson) as Partial<Record<SfxKey, BankEntry>>;
        this.rawBank = buf;
        this.decodeAllPending();
      })
      .catch(() => {
        console.warn('[SoundEngine] Failed to fetch soundbank.sbank');
      });
  }

  private decodeAllPending(): void {
    if (!this.ctx || !this.rawBank || !this.bankManifest || this.decodingStarted) return;
    this.decodingStarted = true;
    const bank = this.rawBank;
    const entries = Object.entries(this.bankManifest) as Array<[SfxKey, BankEntry]>;
    const total = entries.length;
    let settled = 0;
    let succeeded = 0;

    for (const [key, entry] of entries) {
      if (!entry || entry.offset + entry.length > bank.byteLength) {
        settled++;
        continue;
      }
      const slice = bank.slice(entry.offset, entry.offset + entry.length);
      this.ctx
        .decodeAudioData(slice)
        .then((decoded) => {
          this.decodedBuffers.set(key, decoded);
          succeeded++;
        })
        .catch(() => {
          console.warn(`[SoundEngine] Failed to decode entry: ${key}`);
        })
        .finally(() => {
          settled++;
          if (settled === total) {
            this.rawBank = null;
            console.info(`[SoundEngine] Decoded ${succeeded}/${total} AAA CC0 SFX from soundbank.sbank`);
            this.ensureAmbientStarted();
          }
        });
    }
  }

  private ensureAmbientStarted(): void {
    if (!this.ctx || !this.masterGain || this.ambientSource) return;
    const buffer = this.decodedBuffers.get('smoke_ambient');
    if (!buffer) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = 0.86;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 760;

    const gain = this.ctx.createGain();
    gain.gain.value = 0;

    const duck = this.ctx.createGain();
    duck.gain.value = 1.0;

    src.connect(lp).connect(gain).connect(duck).connect(this.masterGain);
    src.start();
    this.ambientSource = src;
    this.ambientGain = gain;
    this.ambientDuckGain = duck;
  }

  /**
   * AAA sidechain-style ambient dip: briefly ducks background wind/smoke bed on major
   * combat impacts so explosions & Kagutsuchi slashes punch out of clean headroom.
   */
  private duckAmbient(holdSec = 0.55, depth = 0.25): void {
    if (!this.ctx || !this.ambientDuckGain) return;
    const now = this.ctx.currentTime;
    const g = this.ambientDuckGain.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(depth, now, 0.015);
    g.setTargetAtTime(1.0, now + holdSec, 0.18);
  }

  public updateSmokeAura(active: boolean, intensity: number): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    if (!this.ambientSource) this.ensureAmbientStarted();
    if (!this.ambientGain) return;

    const target = !active || this.muted ? 0 : Math.max(0.05, Math.min(0.24, intensity));
    if (Math.abs(target - this.ambientTargetGain) < 0.005) return;
    this.ambientTargetGain = target;
    const now = this.ctx.currentTime;
    this.ambientGain.gain.cancelScheduledValues(now);
    this.ambientGain.gain.setTargetAtTime(target, now, 0.14);
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, now, 0.02);
    }
    if (muted) {
      this.stopBreathAudio();
      this.stopSlamCharge();
      if (this.ambientGain && this.ctx) {
        this.ambientTargetGain = 0;
        this.ambientGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
      }
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      // AAA Studio Master Chain (ZERO WaveShaper distortion -> thunderous & clean on Android + PC):
      // sfxBus -> warm weight low-shelf (115Hz +1.8dB) -> glossy air high-shelf (4.5kHz +1.6dB)
      //        -> transparent peak compressor (-8 dB) -> masterGain -> destination
      const warmLow = this.ctx.createBiquadFilter();
      warmLow.type = 'lowshelf';
      warmLow.frequency.value = 115;
      warmLow.gain.value = 1.8;

      const crispAir = this.ctx.createBiquadFilter();
      crispAir.type = 'highshelf';
      crispAir.frequency.value = 4500;
      crispAir.gain.value = 1.6;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -8;
      compressor.knee.value = 10;
      compressor.ratio.value = 4.5;
      compressor.attack.value = 0.002;
      compressor.release.value = 0.12;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : MASTER_GAIN;

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 1.0;
      this.sfxBus
        .connect(warmLow)
        .connect(crispAir)
        .connect(compressor)
        .connect(this.masterGain)
        .connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.decodeAllPending();
    this.ensureAmbientStarted();
  }

  private ready(): AudioContext | null {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  private passCooldown(tag: string, minMs: number): boolean {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = this.lastPlayedMs.get(tag) ?? -Infinity;
    if (now - prev < minMs) return false;
    this.lastPlayedMs.set(tag, now);
    return true;
  }

  private playSample(key: SfxKey, opts: PlayOptions = {}): ActiveVoice | null {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return null;
    const buffer = this.decodedBuffers.get(key);
    if (!buffer) return null;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    if (opts.playbackRate !== undefined) {
      src.playbackRate.value = opts.playbackRate;
    }
    if (opts.detuneCents !== undefined) {
      src.detune.value = opts.detuneCents;
    }

    const gain = ctx.createGain();
    const peak = opts.gain ?? 0.72;
    const startAt = ctx.currentTime + (opts.delaySec ?? 0);
    gain.gain.setValueAtTime(peak, startAt);

    let node: AudioNode = src;
    if (opts.highpassHz !== undefined) {
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = opts.highpassHz;
      node.connect(hp);
      node = hp;
    }
    if (opts.lowShelfHz !== undefined && opts.lowShelfGainDb !== undefined) {
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'lowshelf';
      shelf.frequency.value = opts.lowShelfHz;
      shelf.gain.value = opts.lowShelfGainDb;
      node.connect(shelf);
      node = shelf;
    }
    if (opts.lowpassHz !== undefined) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = opts.lowpassHz;
      node.connect(lp);
      node = lp;
    }

    node.connect(gain).connect(this.sfxBus);

    const offset = opts.offsetSec ?? 0;
    const playDur = opts.durationSec;
    if (playDur !== undefined) {
      const fadeOut = Math.min(opts.fadeOutSec ?? 0.08, playDur * 0.45);
      gain.gain.setValueAtTime(peak, startAt + Math.max(0.01, playDur - fadeOut));
      gain.gain.linearRampToValueAtTime(0.001, startAt + playDur);
      src.start(startAt, offset, playDur);
    } else {
      src.start(startAt, offset);
    }

    return { src, gain };
  }

  public playFootstep(weight = 1.0, isRun = false): void {
    const ctx = this.ready();
    if (!ctx) return;
    if (!this.passCooldown('footstep', isRun ? 140 : 250)) return;
    const w = Math.max(0.6, Math.min(1.3, weight));

    if (this.activeFootstep) {
      const prev = this.activeFootstep;
      const now = ctx.currentTime;
      try {
        prev.gain.gain.cancelScheduledValues(now);
        prev.gain.gain.setValueAtTime(Math.max(0.001, prev.gain.gain.value), now);
        prev.gain.gain.linearRampToValueAtTime(0.001, now + 0.035);
        prev.src.stop(now + 0.045);
      } catch {
        // Already ended
      }
      this.activeFootstep = null;
    }

    this.stepCounter++;

    if (isRun) {
      const runKey = RUN_STOMP_KEYS[this.stepCounter % RUN_STOMP_KEYS.length];
      this.activeFootstep = this.playSample(runKey, {
        gain: 0.82 * w,
        playbackRate: 0.98 + Math.random() * 0.08,
        lowpassHz: 1950,
      });
      this.playSample('smoke_puff', {
        gain: 0.16 * w,
        playbackRate: 0.95 + Math.random() * 0.14,
        durationSec: 0.18,
        fadeOutSec: 0.07,
        highpassHz: 320,
        lowpassHz: 2000,
      });
    } else {
      const walkKey = WALK_STOMP_KEYS[this.stepCounter % WALK_STOMP_KEYS.length];
      this.activeFootstep = this.playSample(walkKey, {
        gain: 0.84 * w,
        playbackRate: 0.94 + Math.random() * 0.08,
        lowpassHz: 1750,
      });
      this.playSample('smoke_puff', {
        gain: 0.1 * w,
        playbackRate: 0.9 + Math.random() * 0.12,
        durationSec: 0.18,
        fadeOutSec: 0.07,
        highpassHz: 340,
        lowpassHz: 1700,
      });
    }
  }

  /**
   * Meteor Slam Upward Launch (AAA Booster Takeoff):
   * t=0.000s: ZZZ flash-launch blink + 32kHz Fireball rocket surge + smoky whoosh
   * t=0.016s: Tight seismic liftoff boom + creature leap grunt
   */
  public playLeapStart(): void {
    if (!this.ready()) return;
    this.duckAmbient(0.48, 0.35);

    this.playSample('aaa_dash_blink', {
      gain: 0.56,
      playbackRate: jitter(1.16, 0.04),
      durationSec: 0.34,
      fadeOutSec: 0.12,
    });
    this.playSample('meteor_launch', {
      gain: 0.92,
      playbackRate: jitter(1.06, 0.04),
      durationSec: 0.82,
      fadeOutSec: 0.24,
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.54,
      playbackRate: jitter(1.18, 0.04),
      delaySec: 0.015,
      durationSec: 0.38,
      fadeOutSec: 0.16,
    });
    this.playSample('leap_smoke', {
      gain: 0.54,
      playbackRate: jitter(1.14, 0.05),
      durationSec: 0.68,
      fadeOutSec: 0.22,
      lowpassHz: 3600,
    });
    this.playSample('leap_grunt', {
      gain: 0.56,
      playbackRate: jitter(0.86, 0.04),
      delaySec: 0.022,
      lowpassHz: 2800,
    });
  }

  /**
   * Stage 1 Meteor Slam Impact (AAA Thunderous Earthshaker):
   * t=0.000s: Razor ZZZ impact crack (`aaa_impact_snap`) + 32kHz fiery explosion
   * t=0.018s: Theatrical sub-bass crater drop (`aaa_sub_boom` + `slam_boom`)
   * t=0.036s: Kinetic ZZZ shockwave ripple (`aaa_shockwave`) + dark smoke blast
   * t=0.060s: Predator roar + sizzling ember crackle tail
   */
  public playMeteorSlam(): void {
    if (!this.ready()) return;
    this.duckAmbient(0.75, 0.2);

    this.playSample('aaa_impact_snap', {
      gain: 0.84,
      playbackRate: jitter(0.96, 0.04),
    });
    this.playSample('meteor_explosion', {
      gain: 0.84,
      playbackRate: jitter(0.96, 0.04),
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.82,
      playbackRate: jitter(0.98, 0.04),
      delaySec: 0.018,
    });
    this.playSample('slam_boom', {
      gain: 0.58,
      playbackRate: jitter(0.94, 0.04),
      delaySec: 0.02,
      lowpassHz: 1500,
    });
    this.playSample('aaa_shockwave', {
      gain: 0.58,
      playbackRate: jitter(0.98, 0.04),
      delaySec: 0.035,
      durationSec: 0.92,
      fadeOutSec: 0.28,
    });
    this.playSample('smoke_bomb', {
      gain: 0.42,
      playbackRate: jitter(0.92, 0.04),
      delaySec: 0.03,
      durationSec: 1.05,
      fadeOutSec: 0.28,
      lowpassHz: 2800,
    });
    this.playSample('slam_roar', {
      gain: 0.46,
      playbackRate: jitter(0.84, 0.04),
      delaySec: 0.055,
      lowpassHz: 2600,
    });
    this.playSample('breath_crackle', {
      gain: 0.36,
      playbackRate: jitter(1.06, 0.06),
      delaySec: 0.1,
      durationSec: 0.78,
      fadeOutSec: 0.32,
      highpassHz: 850,
    });
  }

  /**
   * Stage 2 Meteor Slam Hold Charge:
   * Rising seismic rumble + blazing crackle + dark storm bed, crowned by glossy ZZZ
   * lock-on ignition chime (`aaa_charge_confirm` + `charge_ready` + `breath_ignite`).
   */
  public startSlamCharge(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    this.stopSlamCharge();

    const now = ctx.currentTime;
    this.slamFullChimePlayed = false;

    const rumbleBuf = this.decodedBuffers.get('charge_rumble');
    const crackleBuf = this.decodedBuffers.get('breath_crackle');
    const smokeBuf = this.decodedBuffers.get('smoke_ambient');

    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.setValueAtTime(400, now);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.001, now);
    rumbleGain.gain.linearRampToValueAtTime(0.28, now + 0.08);
    let rumbleSrc: AudioBufferSourceNode | null = null;
    if (rumbleBuf) {
      rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = rumbleBuf;
      rumbleSrc.loop = true;
      rumbleSrc.playbackRate.setValueAtTime(0.82, now);
      rumbleSrc.connect(rumbleFilter).connect(rumbleGain).connect(this.sfxBus);
      rumbleSrc.start(now);
    }

    const crackleFilter = ctx.createBiquadFilter();
    crackleFilter.type = 'lowpass';
    crackleFilter.frequency.setValueAtTime(950, now);
    const crackleGain = ctx.createGain();
    crackleGain.gain.setValueAtTime(0.001, now);
    crackleGain.gain.linearRampToValueAtTime(0.12, now + 0.08);
    let crackleSrc: AudioBufferSourceNode | null = null;
    if (crackleBuf) {
      crackleSrc = ctx.createBufferSource();
      crackleSrc.buffer = crackleBuf;
      crackleSrc.loop = true;
      crackleSrc.connect(crackleFilter).connect(crackleGain).connect(this.sfxBus);
      crackleSrc.start(now);
    }

    const smokeFilter = ctx.createBiquadFilter();
    smokeFilter.type = 'lowpass';
    smokeFilter.frequency.setValueAtTime(540, now);
    const smokeGain = ctx.createGain();
    smokeGain.gain.setValueAtTime(0.001, now);
    smokeGain.gain.linearRampToValueAtTime(0.14, now + 0.08);
    let smokeSrc: AudioBufferSourceNode | null = null;
    if (smokeBuf) {
      smokeSrc = ctx.createBufferSource();
      smokeSrc.buffer = smokeBuf;
      smokeSrc.loop = true;
      smokeSrc.playbackRate.setValueAtTime(0.95, now);
      smokeSrc.connect(smokeFilter).connect(smokeGain).connect(this.sfxBus);
      smokeSrc.start(now);
    }

    this.slamChargeNodes = {
      rumbleSrc,
      rumbleFilter,
      rumbleGain,
      crackleSrc,
      crackleFilter,
      crackleGain,
      smokeSrc,
      smokeFilter,
      smokeGain,
    };
  }

  public updateSlamCharge(charge: number): void {
    const ctx = this.ready();
    if (!ctx || !this.slamChargeNodes) return;
    const c = Math.max(0, Math.min(1, charge));
    const now = ctx.currentTime;
    const n = this.slamChargeNodes;

    if (n.rumbleSrc) {
      n.rumbleSrc.playbackRate.setTargetAtTime(0.82 + c * 0.46, now, 0.04);
      n.rumbleFilter.frequency.setTargetAtTime(400 + c * 1250, now, 0.04);
      n.rumbleGain.gain.setTargetAtTime(0.28 + c * 0.36, now, 0.04);
    }
    if (n.crackleSrc) {
      n.crackleFilter.frequency.setTargetAtTime(950 + c * 2800, now, 0.04);
      n.crackleGain.gain.setTargetAtTime(0.12 + c * 0.24, now, 0.04);
    }
    if (n.smokeSrc) {
      n.smokeSrc.playbackRate.setTargetAtTime(0.95 + c * 0.44, now, 0.04);
      n.smokeFilter.frequency.setTargetAtTime(540 + c * 1280, now, 0.04);
      n.smokeGain.gain.setTargetAtTime(0.14 + c * 0.18, now, 0.04);
    }

    if (c >= 0.95 && !this.slamFullChimePlayed) {
      this.slamFullChimePlayed = true;
      // ZZZ Ultimate-Ready Wipeout Lock-On Chime!
      this.playSample('aaa_charge_confirm', {
        gain: 0.72,
        playbackRate: 1.04,
      });
      this.playSample('charge_ready', {
        gain: 0.42,
        playbackRate: 1.08,
        durationSec: 0.42,
        fadeOutSec: 0.14,
      });
      this.playSample('breath_ignite', {
        gain: 0.46,
        playbackRate: 1.32,
        durationSec: 0.26,
        fadeOutSec: 0.1,
        highpassHz: 360,
      });
    }
  }

  public stopSlamCharge(): void {
    const ctx = this.ctx;
    const now = ctx ? ctx.currentTime : 0;
    this.slamFullChimePlayed = false;
    if (!this.slamChargeNodes) return;
    const n = this.slamChargeNodes;
    this.slamChargeNodes = null;
    const fadeStop = (src: AudioBufferSourceNode | null, gain: GainNode) => {
      if (!src) return;
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.001, gain.gain.value), now);
        gain.gain.linearRampToValueAtTime(0.001, now + 0.035);
        src.stop(now + 0.045);
      } catch {
        // Already stopped
      }
    };
    fadeStop(n.rumbleSrc, n.rumbleGain);
    fadeStop(n.crackleSrc, n.crackleGain);
    fadeStop(n.smokeSrc, n.smokeGain);
  }

  /**
   * Stage 2 Apex Flare (ZZZ Ultimate Lock-On & Plunge):
   * Dramatic high-energy power surge (`aaa_apex_flare`) + flaming dive swoosh + ignition burst.
   */
  public playStage2ApexFlare(): void {
    if (!this.ready()) return;
    this.duckAmbient(0.45, 0.25);

    this.playSample('aaa_apex_flare', {
      gain: 0.78,
      playbackRate: jitter(1.12, 0.04),
      durationSec: 0.52,
      fadeOutSec: 0.16,
    });
    this.playSample('dash_burst', {
      gain: 0.7,
      playbackRate: jitter(1.22, 0.04),
      delaySec: 0.015,
      durationSec: 0.44,
      fadeOutSec: 0.14,
    });
    this.playSample('breath_ignite', {
      gain: 0.62,
      playbackRate: jitter(1.2, 0.04),
      durationSec: 0.38,
      fadeOutSec: 0.14,
      highpassHz: 240,
    });
  }

  /**
   * Stage 2 Wave 1 Cataclysm Impact (t = 0.00s after 50ms hit-stop):
   * Full cinematic AAA detonation:
   *   t=0.000s: Razor ZZZ impact crack + full 32kHz fireball explosion
   *   t=0.016s: Cataclysmic sub-bass drop (`aaa_death_boom`) + kinetic shockwave (`aaa_shockwave`)
   *   t=0.032s: Seismic sub slam + blazing dark smoke burst
   */
  public playStage2ImpactWave1(): void {
    if (!this.ready()) return;
    this.duckAmbient(1.05, 0.15);

    this.playSample('aaa_impact_snap', {
      gain: 0.92,
      playbackRate: jitter(0.9, 0.03),
    });
    this.playSample('meteor_explosion', {
      gain: 0.9,
      playbackRate: jitter(0.88, 0.04),
    });
    this.playSample('aaa_death_boom', {
      gain: 0.92,
      playbackRate: jitter(0.96, 0.03),
      delaySec: 0.016,
    });
    this.playSample('aaa_shockwave', {
      gain: 0.78,
      playbackRate: jitter(0.92, 0.04),
      delaySec: 0.022,
    });
    this.playSample('slam_boom', {
      gain: 0.64,
      playbackRate: jitter(0.82, 0.04),
      delaySec: 0.03,
      lowpassHz: 1500,
    });
    this.playSample('smoke_bomb', {
      gain: 0.48,
      playbackRate: jitter(0.84, 0.04),
      delaySec: 0.04,
      durationSec: 1.25,
      fadeOutSec: 0.3,
      lowpassHz: 2600,
    });
    this.playSample('breath_ignite', {
      gain: 0.46,
      playbackRate: jitter(0.9, 0.04),
      delaySec: 0.035,
      durationSec: 0.56,
      fadeOutSec: 0.18,
    });
  }

  /**
   * Stage 2 Wave 2 Rolling Aftershock (t = 0.14s):
   * Heavy secondary rolling explosion + deeper theatrical sub-boom + extended fiery crackle.
   */
  public playStage2AftershockWave2(): void {
    if (!this.ready()) return;
    this.duckAmbient(0.9, 0.18);

    this.playSample('meteor_aftershock', {
      gain: 0.86,
      playbackRate: jitter(0.94, 0.04),
      lowpassHz: 3600,
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.86,
      playbackRate: jitter(0.84, 0.03),
      delaySec: 0.018,
    });
    this.playSample('breath_crackle', {
      gain: 0.5,
      playbackRate: jitter(0.96, 0.06),
      delaySec: 0.06,
      durationSec: 1.18,
      fadeOutSec: 0.44,
      highpassHz: 750,
    });
  }

  /**
   * Stage 2 Phase 6 Predator Roar Finisher:
   * Thunderous 32kHz monster roar backed by deep theatrical chest-boom resonance.
   */
  public playStage2RoarFinisher(): void {
    if (!this.ready()) return;
    this.duckAmbient(0.55, 0.3);

    this.playSample('roar_finisher', {
      gain: 0.82,
      playbackRate: jitter(1.04, 0.04),
      durationSec: 0.68,
      fadeOutSec: 0.18,
      lowpassHz: 3400,
    });
    this.playSample('slam_roar', {
      gain: 0.42,
      playbackRate: jitter(0.9, 0.04),
      durationSec: 0.52,
      fadeOutSec: 0.16,
      lowpassHz: 2200,
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.44,
      playbackRate: jitter(1.06, 0.04),
      durationSec: 0.42,
      fadeOutSec: 0.18,
      lowpassHz: 420,
    });
  }

  /**
   * Smoke Slash (`E`) — AAA Enton: Kagutsuchi Dark Flame-Blade Slash:
   * ZZZ-grade micro-timed layering (100% real CC0 32kHz samples):
   *   t=0.000s: Razor steel blade ring (`kagutsuchi_blade`, "SHIIING!") + 96kHz flaming whip cut + ZZZ snap
   *   t=0.018s: Heavy roaring dark-fire wave (`kagutsuchi_blaze`) + deep cursed aura + tight anime bass-drop
   *   t=0.055s: Searing Amaterasu black-flame crackle sizzle tail
   */
  public playSmokeSlash(): void {
    if (!this.ready()) return;
    this.duckAmbient(0.55, 0.3);

    // 1. Razor anime metallic blade ring ("SHIIING!") + high-speed flaming blade cut + ZZZ hit-snap
    this.playSample('kagutsuchi_blade', {
      gain: 0.78,
      playbackRate: jitter(1.16, 0.04),
      highpassHz: 400,
    });
    this.playSample('kagutsuchi_fire_cut', {
      gain: 0.92,
      playbackRate: jitter(1.06, 0.04),
    });
    this.playSample('aaa_impact_snap', {
      gain: 0.52,
      playbackRate: jitter(1.22, 0.04),
      highpassHz: 240,
    });

    // 2. Heavy blazing flame-wave + theatrical slash bass-drop + dark Amaterasu resonance
    this.playSample('kagutsuchi_blaze', {
      gain: 0.84,
      playbackRate: jitter(1.0, 0.04),
      delaySec: 0.018,
      durationSec: 0.84,
      fadeOutSec: 0.25,
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.62,
      playbackRate: jitter(1.14, 0.04),
      delaySec: 0.018,
      durationSec: 0.42,
      fadeOutSec: 0.18,
    });
    this.playSample('kagutsuchi_dark_aura', {
      gain: 0.46,
      playbackRate: jitter(0.74, 0.04),
      delaySec: 0.015,
      durationSec: 0.62,
      fadeOutSec: 0.2,
      lowpassHz: 3600,
    });

    // 3. Searing Amaterasu sizzle & crackle tail
    this.playSample('slash_blade_hi', {
      gain: 0.34,
      playbackRate: jitter(1.12, 0.05),
      highpassHz: 600,
    });
    this.playSample('breath_crackle', {
      gain: 0.48,
      playbackRate: jitter(1.12, 0.06),
      delaySec: 0.055,
      durationSec: 0.68,
      fadeOutSec: 0.3,
      highpassHz: 1100,
    });
  }

  /**
   * Ferocious Bite (`Tap LMB`):
   * Clean weighty 32kHz jaw snap (keeps balanced loudness) + subtle ZZZ crunch transient.
   */
  public playBite(): void {
    if (!this.ready()) return;
    let idx = Math.floor(Math.random() * BITE_KEYS.length);
    if (BITE_KEYS.length > 1 && idx === this.lastBiteIdx) {
      idx = (idx + 1 + Math.floor(Math.random() * (BITE_KEYS.length - 1))) % BITE_KEYS.length;
    }
    this.lastBiteIdx = idx;
    const key = BITE_KEYS[idx];

    this.playSample(key, {
      gain: 0.5,
      playbackRate: jitter(0.94, 0.03),
      lowShelfHz: 240,
      lowShelfGainDb: 7.5,
      lowpassHz: 2600,
    });
    this.playSample('aaa_impact_snap', {
      gain: 0.24,
      playbackRate: jitter(0.88, 0.05),
      lowpassHz: 1800,
    });
  }

  public playBiteCrunch(): void {
    if (!this.ready() || !this.passCooldown('bite_crunch', 50)) return;
    const key = WOOD_BREAK_KEYS[Math.floor(Math.random() * WOOD_BREAK_KEYS.length)];
    this.playSample(key, {
      gain: 0.6,
      playbackRate: jitter(1.04, 0.08),
      lowpassHz: 3200,
    });
  }

  /**
   * Comet Dash (`RMB / K`) — ZZZ High-Impact Shadow Blink Dash:
   * t=0.000s: Sleek anime phase-blink (`aaa_dash_blink`) + 32kHz rushing air whoosh (`dash_whoosh` + `dash_burst`)
   * t=0.016s: Tight booster bass-kick (`aaa_sub_boom`) + predator charge roar (`dash_roar`)
   */
  public playCometDash(): void {
    if (!this.ready()) return;
    this.duckAmbient(0.45, 0.35);

    this.playSample('aaa_dash_blink', {
      gain: 0.78,
      playbackRate: jitter(1.04, 0.04),
    });
    this.playSample('dash_whoosh', {
      gain: 0.9,
      playbackRate: jitter(1.02, 0.04),
      durationSec: 0.8,
      fadeOutSec: 0.22,
    });
    this.playSample('dash_burst', {
      gain: 0.48,
      playbackRate: jitter(1.16, 0.05),
      delaySec: 0.018,
      durationSec: 0.5,
      fadeOutSec: 0.18,
      highpassHz: 320,
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.56,
      playbackRate: jitter(1.22, 0.04),
      delaySec: 0.016,
      durationSec: 0.32,
      fadeOutSec: 0.14,
    });
    this.playSample('dash_roar', {
      gain: 0.62,
      playbackRate: jitter(0.9, 0.04),
      delaySec: 0.02,
      lowpassHz: 2600,
    });
    this.playSample('smoke_poof', {
      gain: 0.38,
      playbackRate: jitter(0.84, 0.05),
      lowpassHz: 2200,
    });
  }

  public playPoleSnap(): void {
    if (!this.ready() || !this.passCooldown('pole', 75)) return;
    this.playSample('pole_snap', {
      gain: 0.78,
      playbackRate: jitter(1.0, 0.06),
    });
    this.playSample('pole_zap', {
      gain: 0.6,
      playbackRate: jitter(1.02, 0.08),
      delaySec: 0.025,
      durationSec: 0.75,
      fadeOutSec: 0.22,
      highpassHz: 260,
    });
  }

  public playWoodBreak(): void {
    if (!this.ready() || !this.passCooldown('wood', 50)) return;
    const key = WOOD_BREAK_KEYS[Math.floor(Math.random() * WOOD_BREAK_KEYS.length)];
    this.playSample(key, {
      gain: 0.68,
      playbackRate: 0.88 + Math.random() * 0.24,
    });
  }

  /**
   * Non-lethal Tier 2 / Tier 3 structural hit feedback (sharp AAA impact + material resonance).
   */
  public playStructureDamage(material: StructureMaterial): void {
    if (!this.ready() || !this.passCooldown(`struct_dmg_${material}`, 65)) return;

    if (material === 'glass') {
      this.playSample('glass_shatter', {
        gain: 0.54,
        playbackRate: jitter(1.22, 0.06),
        durationSec: 0.26,
        fadeOutSec: 0.1,
        highpassHz: 800,
      });
      this.playSample('metal_hit', {
        gain: 0.3,
        playbackRate: jitter(1.15, 0.05),
        durationSec: 0.22,
        fadeOutSec: 0.08,
      });
      return;
    }

    if (material === 'metal') {
      this.playSample('metal_hit', {
        gain: 0.68,
        playbackRate: jitter(0.96, 0.06),
        durationSec: 0.36,
        fadeOutSec: 0.12,
      });
      this.playSample('aaa_impact_snap', {
        gain: 0.36,
        playbackRate: jitter(1.08, 0.05),
      });
      return;
    }

    this.playSample('wood_heavy', {
      gain: 0.68,
      playbackRate: jitter(0.86, 0.06),
      lowpassHz: 2800,
    });
    this.playSample('building_collapse', {
      gain: 0.38,
      playbackRate: jitter(1.12, 0.06),
      durationSec: 0.3,
      fadeOutSec: 0.12,
      lowpassHz: 2000,
    });
  }

  /**
   * Heavy Building Collapse (Barn, Farmhouse, Windmill, Sheds):
   * Monumental AAA demolition:
   *   t=0.000s: Sharp snap + 32kHz masonry crumble (`building_collapse`) + heavy timber smash
   *   t=0.020s: Deep structural cave-in boom (`aaa_sub_boom`)
   *   t=0.120s: Cascading wood rubble + (Tier 3) heavy smoke shockwave
   */
  public playBuildingCollapse(tier: 2 | 3): void {
    if (!this.ready() || !this.passCooldown('building_collapse', 110)) return;
    const scale = tier === 3 ? 1.0 : 0.84;
    this.duckAmbient(tier === 3 ? 0.7 : 0.5, 0.28);

    this.playSample('aaa_impact_snap', {
      gain: 0.68 * scale,
      playbackRate: jitter(0.86, 0.05),
    });
    this.playSample('building_collapse', {
      gain: 0.88 * scale,
      playbackRate: jitter(tier === 3 ? 0.88 : 1.0, 0.05),
    });
    this.playSample('wood_heavy', {
      gain: 0.64 * scale,
      playbackRate: jitter(0.82, 0.06),
      delaySec: 0.04,
      lowpassHz: 2800,
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.78 * scale,
      playbackRate: jitter(tier === 3 ? 0.86 : 0.96, 0.04),
      delaySec: 0.022,
    });
    const woodKey = WOOD_BREAK_KEYS[Math.floor(Math.random() * WOOD_BREAK_KEYS.length)];
    this.playSample(woodKey, {
      gain: 0.54 * scale,
      playbackRate: jitter(0.94, 0.08),
      delaySec: 0.13,
      lowpassHz: 2800,
    });
    if (tier === 3) {
      this.playSample('smoke_bomb', {
        gain: 0.48,
        playbackRate: jitter(0.86, 0.04),
        delaySec: 0.05,
        durationSec: 1.0,
        fadeOutSec: 0.3,
        lowpassHz: 2400,
      });
    }
  }

  /**
   * Glass Greenhouse Shatter: Glossy 32kHz crystal-sharp glass explosion + frame clang + impact pop.
   */
  public playGlassShatter(): void {
    if (!this.ready() || !this.passCooldown('glass_shatter', 90)) return;
    this.playSample('aaa_impact_snap', {
      gain: 0.5,
      playbackRate: jitter(1.24, 0.05),
      highpassHz: 400,
    });
    this.playSample('glass_shatter', {
      gain: 0.86,
      playbackRate: jitter(1.0, 0.06),
    });
    this.playSample('metal_hit', {
      gain: 0.44,
      playbackRate: jitter(0.92, 0.06),
      delaySec: 0.02,
      durationSec: 0.38,
      fadeOutSec: 0.12,
    });
  }

  /**
   * Metal Silo / Tractor / Truck Crash: Resonant 32kHz metallic clang + heavy chassis sub-boom + spark zap.
   */
  public playMetalCrash(): void {
    if (!this.ready() || !this.passCooldown('metal_crash', 90)) return;
    this.duckAmbient(0.5, 0.35);

    this.playSample('metal_crash', {
      gain: 0.84,
      playbackRate: jitter(0.96, 0.05),
    });
    this.playSample('metal_hit', {
      gain: 0.52,
      playbackRate: jitter(0.84, 0.06),
      delaySec: 0.03,
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.62,
      playbackRate: jitter(1.04, 0.04),
      delaySec: 0.018,
      durationSec: 0.48,
      fadeOutSec: 0.2,
    });
    this.playSample('pole_zap', {
      gain: 0.3,
      playbackRate: jitter(1.15, 0.08),
      delaySec: 0.045,
      durationSec: 0.34,
      fadeOutSec: 0.14,
      highpassHz: 900,
    });
  }

  public playCropRustle(): void {
    if (!this.ready() || !this.passCooldown('crop', 180)) return;
    this.playSample('crop_rustle', {
      gain: 0.34,
      playbackRate: 0.9 + Math.random() * 0.22,
      lowpassHz: 3400,
    });
  }

  /**
   * Black Flame Breath Hold Charge:
   * Pressurized seismic rumble + rising 32kHz fire crackle + swirling storm intake.
   */
  public startBreathCharge(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    this.stopBreathAudio();
    this.fullChargeChimePlayed = false;

    const now = ctx.currentTime;
    const rumbleBuf = this.decodedBuffers.get('charge_rumble');
    const crackleBuf = this.decodedBuffers.get('breath_crackle');
    const smokeBuf = this.decodedBuffers.get('smoke_ambient');

    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.setValueAtTime(380, now);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.001, now);
    rumbleGain.gain.linearRampToValueAtTime(0.22, now + 0.06);
    let rumbleSrc: AudioBufferSourceNode | null = null;
    if (rumbleBuf) {
      rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = rumbleBuf;
      rumbleSrc.loop = true;
      rumbleSrc.playbackRate.setValueAtTime(0.88, now);
      rumbleSrc.connect(rumbleFilter).connect(rumbleGain).connect(this.sfxBus);
      rumbleSrc.start(now);
    }

    const crackleFilter = ctx.createBiquadFilter();
    crackleFilter.type = 'lowpass';
    crackleFilter.frequency.setValueAtTime(700, now);
    const crackleGain = ctx.createGain();
    crackleGain.gain.setValueAtTime(0.001, now);
    crackleGain.gain.linearRampToValueAtTime(0.14, now + 0.06);
    let crackleSrc: AudioBufferSourceNode | null = null;
    if (crackleBuf) {
      crackleSrc = ctx.createBufferSource();
      crackleSrc.buffer = crackleBuf;
      crackleSrc.loop = true;
      crackleSrc.connect(crackleFilter).connect(crackleGain).connect(this.sfxBus);
      crackleSrc.start(now);
    }

    const smokeFilter = ctx.createBiquadFilter();
    smokeFilter.type = 'lowpass';
    smokeFilter.frequency.setValueAtTime(380, now);
    const smokeGain = ctx.createGain();
    smokeGain.gain.setValueAtTime(0.001, now);
    smokeGain.gain.linearRampToValueAtTime(0.14, now + 0.06);
    let smokeSrc: AudioBufferSourceNode | null = null;
    if (smokeBuf) {
      smokeSrc = ctx.createBufferSource();
      smokeSrc.buffer = smokeBuf;
      smokeSrc.loop = true;
      smokeSrc.playbackRate.setValueAtTime(0.85, now);
      smokeSrc.connect(smokeFilter).connect(smokeGain).connect(this.sfxBus);
      smokeSrc.start(now);
    }

    this.chargeNodes = {
      rumbleSrc,
      rumbleFilter,
      rumbleGain,
      crackleSrc,
      crackleFilter,
      crackleGain,
      smokeSrc,
      smokeFilter,
      smokeGain,
    };
  }

  public updateBreathCharge(charge: number): void {
    const ctx = this.ready();
    if (!ctx || !this.chargeNodes) return;
    const c = Math.max(0, Math.min(1, charge));
    const now = ctx.currentTime;
    const n = this.chargeNodes;

    if (n.rumbleSrc) {
      n.rumbleSrc.playbackRate.setTargetAtTime(0.88 + c * 0.46, now, 0.04);
      n.rumbleFilter.frequency.setTargetAtTime(380 + c * 1150, now, 0.04);
      n.rumbleGain.gain.setTargetAtTime(0.22 + c * 0.28, now, 0.04);
    }
    if (n.crackleSrc) {
      n.crackleFilter.frequency.setTargetAtTime(700 + c * 2800, now, 0.04);
      n.crackleGain.gain.setTargetAtTime(0.14 + c * 0.26, now, 0.04);
    }
    if (n.smokeSrc) {
      n.smokeFilter.frequency.setTargetAtTime(380 + c * 1050, now, 0.04);
      n.smokeSrc.playbackRate.setTargetAtTime(0.85 + c * 0.42, now, 0.04);
      n.smokeGain.gain.setTargetAtTime(0.14 + c * 0.2, now, 0.04);
    }

    if (c >= 0.95 && !this.fullChargeChimePlayed) {
      this.fullChargeChimePlayed = true;
      this.playSample('aaa_charge_confirm', {
        gain: 0.62,
        playbackRate: 1.12,
      });
      this.playSample('charge_ready', {
        gain: 0.36,
        playbackRate: 1.14,
        durationSec: 0.38,
        fadeOutSec: 0.12,
      });
      this.playSample('smoke_puff', {
        gain: 0.24,
        playbackRate: 0.92,
        lowpassHz: 1800,
      });
    }
  }

  /**
   * Black Flame Breath Release (AAA Furnace Ignition + Roaring Flamethrower):
   * Punchy ignition shockwave + sub-kick + sustained blazing dark fire + 32kHz sizzling embers.
   */
  public playBreathFire(power: number, durationSec: number, fullCharge: boolean): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    this.stopBreathAudio();

    const p = Math.max(0.15, Math.min(1, power));
    const dur = Math.max(0.2, durationSec);
    const now = ctx.currentTime;
    this.duckAmbient(dur + 0.25, 0.25);

    const igniteVoice = this.playSample('breath_ignite', {
      gain: fullCharge ? 0.84 : 0.52 + p * 0.28,
      playbackRate: jitter(0.92 + (1 - p) * 0.1, 0.04),
      lowpassHz: 3400,
    });
    if (igniteVoice) this.fireVoices.push(igniteVoice);

    // Explosive AAA furnace punch right on breath release
    const kickVoice = this.playSample('aaa_sub_boom', {
      gain: fullCharge ? 0.64 : 0.34 + p * 0.22,
      playbackRate: jitter(1.12, 0.04),
      durationSec: 0.38,
      fadeOutSec: 0.16,
    });
    if (kickVoice) this.fireVoices.push(kickVoice);

    if (fullCharge || p >= 0.65) {
      const shockVoice = this.playSample('aaa_shockwave', {
        gain: fullCharge ? 0.48 : 0.3,
        playbackRate: jitter(1.08, 0.04),
        durationSec: 0.46,
        fadeOutSec: 0.18,
      });
      if (shockVoice) this.fireVoices.push(shockVoice);
    }

    const poofVoice = this.playSample('smoke_poof', {
      gain: fullCharge ? 0.46 : 0.28 + p * 0.16,
      playbackRate: jitter(0.82, 0.04),
      lowpassHz: 2000,
    });
    if (poofVoice) this.fireVoices.push(poofVoice);

    const flameBuf = this.decodedBuffers.get('breath_flamethrower');
    if (flameBuf) {
      const fDur = dur + 0.16;
      const src = ctx.createBufferSource();
      src.buffer = flameBuf;
      src.loop = true;
      src.playbackRate.value = jitter(0.92 + p * 0.1, 0.04);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2800 + p * 900, now);
      lp.frequency.linearRampToValueAtTime(1000, now + fDur);

      const gain = ctx.createGain();
      const peak = fullCharge ? 0.78 : 0.48 + p * 0.26;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.025);
      gain.gain.setValueAtTime(peak * 0.92, now + Math.max(0.05, fDur - 0.24));
      gain.gain.linearRampToValueAtTime(0.001, now + fDur);

      src.connect(lp).connect(gain).connect(this.sfxBus);
      src.start(now);
      src.stop(now + fDur + 0.03);
      this.fireVoices.push({ src, gain });
    }

    const crackleBuf = this.decodedBuffers.get('breath_crackle');
    if (crackleBuf) {
      const cDur = dur + 0.32;
      const src = ctx.createBufferSource();
      src.buffer = crackleBuf;
      src.loop = true;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3800;

      const gain = ctx.createGain();
      const peak = fullCharge ? 0.46 : 0.28 + p * 0.15;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.03);
      gain.gain.setValueAtTime(peak * 0.88, now + Math.max(0.06, cDur - 0.3));
      gain.gain.linearRampToValueAtTime(0.001, now + cDur);

      src.connect(lp).connect(gain).connect(this.sfxBus);
      src.start(now);
      src.stop(now + cDur + 0.03);
      this.fireVoices.push({ src, gain });
    }

    const smokeRush = this.playSample('leap_smoke', {
      gain: fullCharge ? 0.4 : 0.24 + p * 0.13,
      playbackRate: jitter(0.96, 0.04),
      lowpassHz: 2100,
      durationSec: dur + 0.2,
      fadeOutSec: 0.28,
    });
    if (smokeRush) this.fireVoices.push(smokeRush);

    const roarVoice = this.playSample('dash_roar', {
      gain: fullCharge ? 0.36 : 0.2 + p * 0.12,
      playbackRate: jitter(0.78, 0.04),
      lowpassHz: 1850,
      durationSec: Math.min(0.95, dur + 0.12),
      fadeOutSec: 0.24,
    });
    if (roarVoice) this.fireVoices.push(roarVoice);
  }

  public stopBreathAudio(): void {
    const ctx = this.ctx;
    const now = ctx ? ctx.currentTime : 0;
    this.fullChargeChimePlayed = false;

    if (this.chargeNodes) {
      const n = this.chargeNodes;
      this.chargeNodes = null;
      const fadeStop = (src: AudioBufferSourceNode | null, gain: GainNode) => {
        if (!src) return;
        try {
          gain.gain.cancelScheduledValues(now);
          gain.gain.setValueAtTime(Math.max(0.001, gain.gain.value), now);
          gain.gain.linearRampToValueAtTime(0.001, now + 0.035);
          src.stop(now + 0.045);
        } catch {
          // Already stopped
        }
      };
      fadeStop(n.rumbleSrc, n.rumbleGain);
      fadeStop(n.crackleSrc, n.crackleGain);
      fadeStop(n.smokeSrc, n.smokeGain);
    }

    if (this.fireVoices.length > 0) {
      const voices = this.fireVoices;
      this.fireVoices = [];
      for (const v of voices) {
        try {
          v.gain.gain.cancelScheduledValues(now);
          v.gain.gain.setValueAtTime(Math.max(0.001, v.gain.gain.value), now);
          v.gain.gain.linearRampToValueAtTime(0.001, now + 0.035);
          v.src.stop(now + 0.045);
        } catch {
          // Already stopped
        }
      }
    }
  }

  public dispose(): void {
    this.stopBreathAudio();
    this.stopSlamCharge();
    try {
      this.ambientSource?.stop();
    } catch {
      // Already stopped
    }
    this.ambientSource = null;
    this.ambientGain = null;
    this.ambientDuckGain = null;
    this.activeFootstep = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
