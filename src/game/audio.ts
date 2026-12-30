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

const SOUNDBANK_URL = '/sfx/soundbank.sbank?v=9';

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
  | 'kaiju_reactor_hum'
  | 'kaiju_charge_start'
  | 'kaiju_plasma_surge'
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

  // Pure sample-based looping charge state for Black Flame Breath (Dark-Kaiju Reactor Charge)
  private chargeNodes: {
    reactorSrc: AudioBufferSourceNode | null;
    reactorFilter: BiquadFilterNode;
    reactorGain: GainNode;
    plasmaSrc: AudioBufferSourceNode | null;
    plasmaFilter: BiquadFilterNode;
    plasmaGain: GainNode;
    rumbleSrc: AudioBufferSourceNode | null;
    rumbleFilter: BiquadFilterNode;
    rumbleGain: GainNode;
    crackleSrc: AudioBufferSourceNode | null;
    crackleFilter: BiquadFilterNode;
    crackleGain: GainNode;
  } | null = null;
  private chargePulseVoices: ActiveVoice[] = [];
  private fireVoices: ActiveVoice[] = [];
  private chargePulseStage = 0;
  private fullChargeChimePlayed = false;

  // Pure sample-based looping charge state for Stage 2 Meteor Slam (Tectonic Vortex Coil)
  private slamChargeNodes: {
    rumbleSrc: AudioBufferSourceNode | null;
    rumbleFilter: BiquadFilterNode;
    rumbleGain: GainNode;
    reactorSrc: AudioBufferSourceNode | null;
    reactorFilter: BiquadFilterNode;
    reactorGain: GainNode;
    vortexSrc: AudioBufferSourceNode | null;
    vortexFilter: BiquadFilterNode;
    vortexGain: GainNode;
    crackleSrc: AudioBufferSourceNode | null;
    crackleFilter: BiquadFilterNode;
    crackleGain: GainNode;
  } | null = null;
  private slamChargePulseVoices: ActiveVoice[] = [];
  private wingJetVoices: ActiveVoice[] = [];
  private slamPulseStage = 0;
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
   * Stage 2 Meteor Slam Hold Charge — Tectonic Gravity Vortex & Molten Coil (`0.85s`):
   * Distinct from Black Flame's throat-beam charge: feels like the earth fracturing under
   * the crouching T-Rex as a molten vortex spirals inward around its claws:
   *   1. Instant heavy crouch-lock sub-thump + inward gravity suction whoosh
   *   2. Deep earthquake rumble (`charge_rumble`) + low volcanic core throb (`kaiju_reactor_hum`)
   *   3. Swirling molten fire vortex (`breath_flamethrower`) + rising ember sparks (`breath_crackle`)
   *   4. 3 escalating earth-cracking seismic coil pulses at 25%, 55%, 80% + massive 95% Cataclysm Lock!
   */
  public startSlamCharge(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    this.stopSlamCharge();

    const now = ctx.currentTime;
    this.slamFullChimePlayed = false;
    this.slamPulseStage = 0;
    this.duckAmbient(0.95, 0.28);

    // Instant ground-coil lock thump + inward gravity vortex suction
    const crouchThump = this.playSample('aaa_sub_boom', {
      gain: 0.52,
      playbackRate: jitter(0.8, 0.03),
      durationSec: 0.28,
      fadeOutSec: 0.12,
      lowpassHz: 750,
    });
    if (crouchThump) this.slamChargePulseVoices.push(crouchThump);

    const suction = this.playSample('dash_whoosh', {
      gain: 0.48,
      playbackRate: jitter(0.76, 0.04),
      durationSec: 0.58,
      fadeOutSec: 0.22,
      lowpassHz: 2400,
    });
    if (suction) this.slamChargePulseVoices.push(suction);

    const intake = this.playSample('kaiju_charge_start', {
      gain: 0.36,
      playbackRate: jitter(0.72, 0.03),
      durationSec: 0.72,
      fadeOutSec: 0.24,
      lowpassHz: 2200,
    });
    if (intake) this.slamChargePulseVoices.push(intake);

    const rumbleBuf = this.decodedBuffers.get('charge_rumble');
    const reactorBuf = this.decodedBuffers.get('kaiju_reactor_hum');
    const vortexBuf = this.decodedBuffers.get('breath_flamethrower');
    const crackleBuf = this.decodedBuffers.get('breath_crackle');

    // 1. Heavy seismic earthquake tremor rising in pressure
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.setValueAtTime(420, now);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.001, now);
    rumbleGain.gain.linearRampToValueAtTime(0.36, now + 0.06);
    let rumbleSrc: AudioBufferSourceNode | null = null;
    if (rumbleBuf) {
      rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = rumbleBuf;
      rumbleSrc.loop = true;
      rumbleSrc.playbackRate.setValueAtTime(0.78, now);
      rumbleSrc.connect(rumbleFilter).connect(rumbleGain).connect(this.sfxBus);
      rumbleSrc.start(now);
    }

    // 2. Deeper volcanic core throb (lower & heavier than Black Flame's beam charge)
    const reactorFilter = ctx.createBiquadFilter();
    reactorFilter.type = 'lowpass';
    reactorFilter.frequency.setValueAtTime(360, now);
    reactorFilter.Q.value = 1.4;
    const reactorGain = ctx.createGain();
    reactorGain.gain.setValueAtTime(0.001, now);
    reactorGain.gain.linearRampToValueAtTime(0.3, now + 0.07);
    let reactorSrc: AudioBufferSourceNode | null = null;
    if (reactorBuf) {
      reactorSrc = ctx.createBufferSource();
      reactorSrc.buffer = reactorBuf;
      reactorSrc.loop = true;
      reactorSrc.playbackRate.setValueAtTime(0.62, now);
      reactorSrc.connect(reactorFilter).connect(reactorGain).connect(this.sfxBus);
      reactorSrc.start(now);
    }

    // 3. Swirling molten fire-vortex rushing around the crouching T-Rex
    const vortexFilter = ctx.createBiquadFilter();
    vortexFilter.type = 'bandpass';
    vortexFilter.frequency.setValueAtTime(460, now);
    vortexFilter.Q.value = 0.9;
    const vortexGain = ctx.createGain();
    vortexGain.gain.setValueAtTime(0.001, now);
    vortexGain.gain.linearRampToValueAtTime(0.18, now + 0.07);
    let vortexSrc: AudioBufferSourceNode | null = null;
    if (vortexBuf) {
      vortexSrc = ctx.createBufferSource();
      vortexSrc.buffer = vortexBuf;
      vortexSrc.loop = true;
      vortexSrc.playbackRate.setValueAtTime(0.78, now);
      vortexSrc.connect(vortexFilter).connect(vortexGain).connect(this.sfxBus);
      vortexSrc.start(now);
    }

    // 4. Rising molten ground spark crackle
    const crackleFilter = ctx.createBiquadFilter();
    crackleFilter.type = 'lowpass';
    crackleFilter.frequency.setValueAtTime(950, now);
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

    this.slamChargeNodes = {
      rumbleSrc,
      rumbleFilter,
      rumbleGain,
      reactorSrc,
      reactorFilter,
      reactorGain,
      vortexSrc,
      vortexFilter,
      vortexGain,
      crackleSrc,
      crackleFilter,
      crackleGain,
    };
  }

  /**
   * Escalating tectonic ground-fracture & molten-coil beats while charging Stage 2 Meteor Slam.
   */
  private triggerSlamCoilPulse(step: 1 | 2 | 3): void {
    const rate = step === 1 ? 0.86 : step === 2 ? 1.04 : 1.22;

    // Ground stone cracking under T-Rex's tense claws
    const crack = this.playSample(step === 3 ? 'aaa_impact_snap' : 'building_collapse', {
      gain: 0.36 + step * 0.08,
      playbackRate: jitter(rate, 0.04),
      durationSec: 0.24,
      fadeOutSec: 0.1,
      lowpassHz: 1800 + step * 750,
    });
    if (crack) this.slamChargePulseVoices.push(crack);

    // Pressurized seismic chest thump
    const boom = this.playSample('aaa_sub_boom', {
      gain: 0.38 + step * 0.09,
      playbackRate: jitter(0.84 + step * 0.14, 0.03),
      durationSec: 0.24,
      fadeOutSec: 0.11,
      lowpassHz: 850 + step * 250,
    });
    if (boom) this.slamChargePulseVoices.push(boom);

    // Kinetic molten flare tightening inward
    const energy = this.playSample(step === 2 ? 'meteor_launch' : 'aaa_shockwave', {
      gain: 0.3 + step * 0.08,
      playbackRate: jitter(rate * 0.94, 0.04),
      durationSec: 0.25,
      fadeOutSec: 0.11,
      lowpassHz: 2200 + step * 800,
    });
    if (energy) this.slamChargePulseVoices.push(energy);
  }

  public updateSlamCharge(charge: number): void {
    const ctx = this.ready();
    if (!ctx || !this.slamChargeNodes) return;
    const c = Math.max(0, Math.min(1, charge));
    const now = ctx.currentTime;
    const n = this.slamChargeNodes;
    const curve = c * c * 0.55 + c * 0.45;

    if (n.rumbleSrc) {
      n.rumbleSrc.playbackRate.setTargetAtTime(0.78 + curve * 0.72, now, 0.035);
      n.rumbleFilter.frequency.setTargetAtTime(420 + curve * 1350, now, 0.035);
      n.rumbleGain.gain.setTargetAtTime(0.36 + c * 0.38, now, 0.035);
    }
    if (n.reactorSrc) {
      n.reactorSrc.playbackRate.setTargetAtTime(0.62 + curve * 0.78, now, 0.035);
      n.reactorFilter.frequency.setTargetAtTime(360 + curve * 1300, now, 0.035);
      n.reactorGain.gain.setTargetAtTime(0.3 + c * 0.34, now, 0.035);
    }
    if (n.vortexSrc) {
      n.vortexSrc.playbackRate.setTargetAtTime(0.78 + curve * 0.52, now, 0.035);
      n.vortexFilter.frequency.setTargetAtTime(460 + curve * 1650, now, 0.035);
      n.vortexGain.gain.setTargetAtTime(0.18 + c * 0.28, now, 0.035);
    }
    if (n.crackleSrc) {
      n.crackleFilter.frequency.setTargetAtTime(950 + c * 3100, now, 0.04);
      n.crackleGain.gain.setTargetAtTime(0.14 + c * 0.28, now, 0.04);
    }

    // 3 rapid escalating earth-crack & coil pulses across the 0.85s hold
    if (c >= 0.25 && this.slamPulseStage < 1) {
      this.slamPulseStage = 1;
      this.triggerSlamCoilPulse(1);
    } else if (c >= 0.55 && this.slamPulseStage < 2) {
      this.slamPulseStage = 2;
      this.triggerSlamCoilPulse(2);
    } else if (c >= 0.8 && this.slamPulseStage < 3) {
      this.slamPulseStage = 3;
      this.triggerSlamCoilPulse(3);
    }

    // 100% STAGE 2 BLAZING CATACLYSM PRIMED CLIMAX!
    if (c >= 0.95 && !this.slamFullChimePlayed) {
      this.slamFullChimePlayed = true;
      const lock = this.playSample('aaa_charge_confirm', {
        gain: 0.76,
        playbackRate: 1.06,
      });
      if (lock) this.slamChargePulseVoices.push(lock);

      const drop = this.playSample('aaa_death_boom', {
        gain: 0.68,
        playbackRate: 1.12,
        durationSec: 0.46,
        fadeOutSec: 0.2,
      });
      if (drop) this.slamChargePulseVoices.push(drop);

      const chime = this.playSample('charge_ready', {
        gain: 0.44,
        playbackRate: 1.08,
        durationSec: 0.42,
        fadeOutSec: 0.14,
      });
      if (chime) this.slamChargePulseVoices.push(chime);

      const flare = this.playSample('breath_ignite', {
        gain: 0.52,
        playbackRate: 1.28,
        durationSec: 0.32,
        fadeOutSec: 0.12,
        highpassHz: 340,
      });
      if (flare) this.slamChargePulseVoices.push(flare);

      const snarl = this.playSample('slam_roar', {
        gain: 0.38,
        playbackRate: 0.92,
        durationSec: 0.42,
        fadeOutSec: 0.16,
        lowpassHz: 2200,
      });
      if (snarl) this.slamChargePulseVoices.push(snarl);
    }
  }

  public stopSlamCharge(): void {
    const ctx = this.ctx;
    const now = ctx ? ctx.currentTime : 0;
    this.slamFullChimePlayed = false;
    this.slamPulseStage = 0;

    if (this.slamChargeNodes) {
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
      fadeStop(n.reactorSrc, n.reactorGain);
      fadeStop(n.vortexSrc, n.vortexGain);
      fadeStop(n.crackleSrc, n.crackleGain);
    }

    if (this.slamChargePulseVoices.length > 0) {
      const pulses = this.slamChargePulseVoices;
      this.slamChargePulseVoices = [];
      for (const v of pulses) {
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

  /**
   * Comet Dash Stage 2 ("Blazing Shadow-Wing Skim") — Phase 1 Wing Unfurl Ignition:
   * Sharp fiery SNAP-WHOOSH + high-energy winged predator shriek-rush + sweeping low-pass jet!
   */
  public playWingUnfurlLaunch(): void {
    const ctx = this.ready();
    if (!ctx) return;
    this.stopWingSkimJet();
    this.duckAmbient(0.75, 0.25);

    // t=0.000s: Blazing fiery wing-snap ignition + sleek anime combo branch burst
    this.playSample('kagutsuchi_fire_cut', {
      gain: 0.72,
      playbackRate: jitter(1.16, 0.04),
      durationSec: 0.45,
      fadeOutSec: 0.16,
    });
    this.playSample('aaa_dash_blink', {
      gain: 0.78,
      playbackRate: jitter(1.18, 0.04),
    });
    this.playSample('aaa_apex_flare', {
      gain: 0.56,
      playbackRate: jitter(1.12, 0.04),
      durationSec: 0.42,
      fadeOutSec: 0.16,
    });

    // t=0.018s: Guttural winged predator shriek-rush + punchy sub ignition kick
    this.playSample('dash_roar', {
      gain: 0.76,
      playbackRate: jitter(1.16, 0.04),
      delaySec: 0.018,
      lowpassHz: 3400,
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.66,
      playbackRate: jitter(1.15, 0.04),
      delaySec: 0.016,
      durationSec: 0.36,
      fadeOutSec: 0.16,
    });
    this.playSample('kagutsuchi_blaze', {
      gain: 0.58,
      playbackRate: jitter(1.06, 0.04),
      delaySec: 0.025,
      durationSec: 0.55,
      fadeOutSec: 0.2,
    });

    // Phase 2 Sweeping Low-Altitude Skim Jet with Doppler-style pitch glide (0.08s -> 0.62s)
    const now = ctx.currentTime;
    const jetWhoosh = this.playSample('dash_whoosh', {
      gain: 0.84,
      playbackRate: 1.24,
      delaySec: 0.06,
      durationSec: 0.64,
      fadeOutSec: 0.22,
    });
    if (jetWhoosh) {
      jetWhoosh.src.playbackRate.linearRampToValueAtTime(0.84, now + 0.66);
      this.wingJetVoices.push(jetWhoosh);
    }

    const jetFlame = this.playSample('breath_flamethrower', {
      gain: 0.54,
      playbackRate: 1.18,
      delaySec: 0.08,
      durationSec: 0.58,
      fadeOutSec: 0.22,
      lowpassHz: 3200,
    });
    if (jetFlame) {
      jetFlame.src.playbackRate.linearRampToValueAtTime(0.82, now + 0.64);
      this.wingJetVoices.push(jetFlame);
    }

    const jetAura = this.playSample('kagutsuchi_dark_aura', {
      gain: 0.44,
      playbackRate: 1.12,
      delaySec: 0.07,
      durationSec: 0.56,
      fadeOutSec: 0.2,
      lowpassHz: 2600,
    });
    if (jetAura) {
      jetAura.src.playbackRate.linearRampToValueAtTime(0.76, now + 0.62);
      this.wingJetVoices.push(jetAura);
    }
  }

  public stopWingSkimJet(): void {
    const ctx = this.ctx;
    const now = ctx ? ctx.currentTime : 0;
    if (this.wingJetVoices.length > 0) {
      const voices = this.wingJetVoices;
      this.wingJetVoices = [];
      for (const v of voices) {
        try {
          v.gain.gain.cancelScheduledValues(now);
          v.gain.gain.setValueAtTime(Math.max(0.001, v.gain.gain.value), now);
          v.gain.gain.linearRampToValueAtTime(0.001, now + 0.05);
          v.src.stop(now + 0.06);
        } catch {
          // Already stopped
        }
      }
    }
  }

  /**
   * Phase 3 Blazing Braking Skid:
   * Gritty gravel/earth sliding scrape + planted claw thud + sizzling fire-burst puff
   * (+ heavy slamming scrape crunch if interrupted by a Tier 3 building!).
   */
  public playWingBrakingSkid(blocked = false): void {
    if (!this.ready()) return;
    this.stopWingSkimJet();
    this.duckAmbient(0.45, 0.35);

    this.playSample('stomp_run_1', {
      gain: blocked ? 0.82 : 0.68,
      playbackRate: jitter(0.86, 0.04),
    });
    this.playSample('building_collapse', {
      gain: blocked ? 0.74 : 0.48,
      playbackRate: jitter(1.26, 0.05),
      durationSec: 0.36,
      fadeOutSec: 0.16,
      highpassHz: 320,
      lowpassHz: 3400,
    });
    this.playSample('crop_rustle', {
      gain: 0.52,
      playbackRate: jitter(0.62, 0.05),
      delaySec: 0.015,
      durationSec: 0.34,
      fadeOutSec: 0.15,
      lowpassHz: 2400,
    });
    this.playSample('smoke_bomb', {
      gain: 0.48,
      playbackRate: jitter(1.08, 0.05),
      delaySec: 0.02,
      durationSec: 0.42,
      fadeOutSec: 0.18,
      lowpassHz: 2800,
    });
    this.playSample('breath_crackle', {
      gain: 0.52,
      playbackRate: jitter(1.14, 0.06),
      delaySec: 0.03,
      durationSec: 0.52,
      fadeOutSec: 0.24,
      highpassHz: 950,
    });
    if (blocked) {
      this.playSample('aaa_impact_snap', {
        gain: 0.68,
        playbackRate: jitter(0.92, 0.04),
      });
      this.playSample('aaa_sub_boom', {
        gain: 0.7,
        playbackRate: jitter(0.94, 0.04),
        delaySec: 0.016,
        durationSec: 0.42,
        fadeOutSec: 0.18,
      });
    }
  }

  /**
   * Rate-limited smoky impact detonation boom when Shadow-Wing Skim smashes through props (Tier 1)
   * or plows straight through buildings/structures (Tier 2 / Tier 3).
   */
  public playWingSmashBlast(tier: 1 | 2 | 3): void {
    const cdMs = tier === 1 ? 85 : 110;
    if (!this.ready() || !this.passCooldown(`wing_blast_${tier === 1 ? 't1' : 't23'}`, cdMs)) return;

    if (tier === 1) {
      this.playSample('smoke_poof', {
        gain: 0.46,
        playbackRate: jitter(0.84, 0.06),
        lowpassHz: 2400,
      });
      this.playSample('aaa_impact_snap', {
        gain: 0.36,
        playbackRate: jitter(1.06, 0.05),
      });
      return;
    }

    const scale = tier === 3 ? 1.0 : 0.86;
    this.duckAmbient(0.55, 0.28);

    this.playSample('aaa_impact_snap', {
      gain: 0.68 * scale,
      playbackRate: jitter(0.9, 0.04),
    });
    this.playSample('aaa_sub_boom', {
      gain: 0.82 * scale,
      playbackRate: jitter(tier === 3 ? 0.86 : 0.96, 0.04),
      delaySec: 0.016,
      durationSec: 0.56,
      fadeOutSec: 0.22,
    });
    this.playSample('smoke_bomb', {
      gain: 0.68 * scale,
      playbackRate: jitter(0.88, 0.05),
      delaySec: 0.022,
      durationSec: 0.82,
      fadeOutSec: 0.28,
      lowpassHz: 2600,
    });
    this.playSample('kagutsuchi_blaze', {
      gain: 0.54 * scale,
      playbackRate: jitter(1.02, 0.05),
      delaySec: 0.03,
      durationSec: 0.52,
      fadeOutSec: 0.2,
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
   * Black Flame Breath Hold Charge — Original "Abyssal Kaiju Spine-Ignition" Charge-Up:
   * Inspired by kaiju atomic-breath buildup, tailored to a cursed Dark-Smoke Fire T-Rex:
   *   1. Instant dark-energy intake flare (`kaiju_charge_start`)
   *   2. Deep rising Kaiju Core Reactor Hum (`kaiju_reactor_hum` sweeping 0.76x -> 1.78x)
   *   3. Pressurized volcanic black-plasma surge (`kaiju_plasma_surge` sweeping 0.84x -> 1.56x)
   *   4. Seismic throat rumble (`charge_rumble`) + rising 32kHz ember crackle (`breath_crackle`)
   *   5. 3 escalating dorsal spine-ignition flame pulses at 22%, 46%, 70% + epic 95% lock-on!
   */
  public startBreathCharge(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    this.stopBreathAudio();
    this.fullChargeChimePlayed = false;
    this.chargePulseStage = 0;
    this.duckAmbient(1.15, 0.28);

    const now = ctx.currentTime;

    // Immediate eerie inhalation surge when player begins holding LMB
    const startVoice = this.playSample('kaiju_charge_start', {
      gain: 0.46,
      playbackRate: jitter(0.84, 0.03),
      durationSec: 0.95,
      fadeOutSec: 0.3,
      lowpassHz: 3200,
    });
    if (startVoice) this.chargePulseVoices.push(startVoice);

    const reactorBuf = this.decodedBuffers.get('kaiju_reactor_hum');
    const plasmaBuf = this.decodedBuffers.get('kaiju_plasma_surge');
    const rumbleBuf = this.decodedBuffers.get('charge_rumble');
    const crackleBuf = this.decodedBuffers.get('breath_crackle');

    // 1. Deep rising Kaiju Core Reactor Hum (dark spine-tingling build)
    const reactorFilter = ctx.createBiquadFilter();
    reactorFilter.type = 'lowpass';
    reactorFilter.frequency.setValueAtTime(480, now);
    reactorFilter.Q.value = 1.6;
    const reactorGain = ctx.createGain();
    reactorGain.gain.setValueAtTime(0.001, now);
    reactorGain.gain.linearRampToValueAtTime(0.32, now + 0.07);
    let reactorSrc: AudioBufferSourceNode | null = null;
    if (reactorBuf) {
      reactorSrc = ctx.createBufferSource();
      reactorSrc.buffer = reactorBuf;
      reactorSrc.loop = true;
      reactorSrc.playbackRate.setValueAtTime(0.76, now);
      reactorSrc.connect(reactorFilter).connect(reactorGain).connect(this.sfxBus);
      reactorSrc.start(now);
    }

    // 2. Volcanic Dark-Plasma Pressurization Surge (audible crisp presence on Android + PC)
    const plasmaFilter = ctx.createBiquadFilter();
    plasmaFilter.type = 'bandpass';
    plasmaFilter.frequency.setValueAtTime(620, now);
    plasmaFilter.Q.value = 0.85;
    const plasmaGain = ctx.createGain();
    plasmaGain.gain.setValueAtTime(0.001, now);
    plasmaGain.gain.linearRampToValueAtTime(0.18, now + 0.08);
    let plasmaSrc: AudioBufferSourceNode | null = null;
    if (plasmaBuf) {
      plasmaSrc = ctx.createBufferSource();
      plasmaSrc.buffer = plasmaBuf;
      plasmaSrc.loop = true;
      plasmaSrc.playbackRate.setValueAtTime(0.84, now);
      plasmaSrc.connect(plasmaFilter).connect(plasmaGain).connect(this.sfxBus);
      plasmaSrc.start(now);
    }

    // 3. Seismic throat furnace rumble
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.setValueAtTime(360, now);
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.001, now);
    rumbleGain.gain.linearRampToValueAtTime(0.24, now + 0.06);
    let rumbleSrc: AudioBufferSourceNode | null = null;
    if (rumbleBuf) {
      rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = rumbleBuf;
      rumbleSrc.loop = true;
      rumbleSrc.playbackRate.setValueAtTime(0.84, now);
      rumbleSrc.connect(rumbleFilter).connect(rumbleGain).connect(this.sfxBus);
      rumbleSrc.start(now);
    }

    // 4. Rising 32kHz fiery black-ember crackle
    const crackleFilter = ctx.createBiquadFilter();
    crackleFilter.type = 'lowpass';
    crackleFilter.frequency.setValueAtTime(780, now);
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

    this.chargeNodes = {
      reactorSrc,
      reactorFilter,
      reactorGain,
      plasmaSrc,
      plasmaFilter,
      plasmaGain,
      rumbleSrc,
      rumbleFilter,
      rumbleGain,
      crackleSrc,
      crackleFilter,
      crackleGain,
    };
  }

  /**
   * Escalating dorsal spine-ignition flame thump (unique Dark-Smoke Kaiju twist:
   * fiery dark-resonance pulse climbing up the spine rather than a nuclear laser beep).
   */
  private triggerBreathSpinePulse(step: 1 | 2 | 3): void {
    const pitchScale = step === 1 ? 0.78 : step === 2 ? 0.96 : 1.16;
    const energyGain = step === 1 ? 0.36 : step === 2 ? 0.48 : 0.62;

    const thump = this.playSample('aaa_sub_boom', {
      gain: 0.34 + step * 0.08,
      playbackRate: jitter(0.82 + step * 0.14, 0.03),
      durationSec: 0.26,
      fadeOutSec: 0.12,
      lowpassHz: 750 + step * 250,
    });
    if (thump) this.chargePulseVoices.push(thump);

    const aura = this.playSample('kagutsuchi_dark_aura', {
      gain: energyGain * 0.68,
      playbackRate: jitter(pitchScale * 0.85, 0.03),
      durationSec: 0.32,
      fadeOutSec: 0.14,
      lowpassHz: 1800 + step * 700,
    });
    if (aura) this.chargePulseVoices.push(aura);

    const flare = this.playSample(step === 3 ? 'kagutsuchi_fire_cut' : 'aaa_apex_flare', {
      gain: energyGain * 0.64,
      playbackRate: jitter(pitchScale, 0.03),
      durationSec: 0.28,
      fadeOutSec: 0.12,
      lowpassHz: 2400 + step * 800,
    });
    if (flare) this.chargePulseVoices.push(flare);
  }

  public updateBreathCharge(charge: number): void {
    const ctx = this.ready();
    if (!ctx || !this.chargeNodes) return;
    const c = Math.max(0, Math.min(1, charge));
    const now = ctx.currentTime;
    const n = this.chargeNodes;

    // Smooth rising kaiju reactor turbine curve (accelerates dramatically near peak!)
    const curve = c * c * 0.55 + c * 0.45;

    if (n.reactorSrc) {
      n.reactorSrc.playbackRate.setTargetAtTime(0.76 + curve * 1.04, now, 0.035);
      n.reactorFilter.frequency.setTargetAtTime(480 + curve * 2200, now, 0.035);
      n.reactorGain.gain.setTargetAtTime(0.32 + c * 0.38, now, 0.035);
    }
    if (n.plasmaSrc) {
      n.plasmaSrc.playbackRate.setTargetAtTime(0.84 + curve * 0.74, now, 0.04);
      n.plasmaFilter.frequency.setTargetAtTime(620 + curve * 2600, now, 0.04);
      n.plasmaGain.gain.setTargetAtTime(0.18 + c * 0.34, now, 0.04);
    }
    if (n.rumbleSrc) {
      n.rumbleSrc.playbackRate.setTargetAtTime(0.84 + c * 0.52, now, 0.04);
      n.rumbleFilter.frequency.setTargetAtTime(360 + c * 1250, now, 0.04);
      n.rumbleGain.gain.setTargetAtTime(0.24 + c * 0.3, now, 0.04);
    }
    if (n.crackleSrc) {
      n.crackleFilter.frequency.setTargetAtTime(780 + c * 3200, now, 0.04);
      n.crackleGain.gain.setTargetAtTime(0.14 + c * 0.32, now, 0.04);
    }

    // 3 escalating dorsal spine-ignition flame beats (tail -> back -> neck!)
    if (c >= 0.22 && this.chargePulseStage < 1) {
      this.chargePulseStage = 1;
      this.triggerBreathSpinePulse(1);
    } else if (c >= 0.46 && this.chargePulseStage < 2) {
      this.chargePulseStage = 2;
      this.triggerBreathSpinePulse(2);
    } else if (c >= 0.7 && this.chargePulseStage < 3) {
      this.chargePulseStage = 3;
      this.triggerBreathSpinePulse(3);
    }

    // 100% OVERCHARGED ABYSSAL KAIJU LOCK-ON CLIMAX!
    if (c >= 0.95 && !this.fullChargeChimePlayed) {
      this.fullChargeChimePlayed = true;
      const lock = this.playSample('aaa_charge_confirm', {
        gain: 0.68,
        playbackRate: 0.94,
      });
      if (lock) this.chargePulseVoices.push(lock);

      const drop = this.playSample('aaa_sub_boom', {
        gain: 0.62,
        playbackRate: 1.06,
        durationSec: 0.4,
        fadeOutSec: 0.18,
      });
      if (drop) this.chargePulseVoices.push(drop);

      const ring = this.playSample('kagutsuchi_blade', {
        gain: 0.42,
        playbackRate: 0.82,
        lowpassHz: 3200,
      });
      if (ring) this.chargePulseVoices.push(ring);

      const ignite = this.playSample('breath_ignite', {
        gain: 0.48,
        playbackRate: 1.24,
        durationSec: 0.3,
        fadeOutSec: 0.12,
        highpassHz: 340,
      });
      if (ignite) this.chargePulseVoices.push(ignite);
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
    this.chargePulseStage = 0;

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
      fadeStop(n.reactorSrc, n.reactorGain);
      fadeStop(n.plasmaSrc, n.plasmaGain);
      fadeStop(n.rumbleSrc, n.rumbleGain);
      fadeStop(n.crackleSrc, n.crackleGain);
    }

    if (this.chargePulseVoices.length > 0) {
      const pulses = this.chargePulseVoices;
      this.chargePulseVoices = [];
      for (const v of pulses) {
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
    this.stopWingSkimJet();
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
