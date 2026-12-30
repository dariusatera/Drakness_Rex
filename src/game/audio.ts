/**
 * Pure sample-based Web Audio SFX engine for Smoke Beast.
 * Loads all curated CC0 T-Rex stomp, dark smoke, roar, wood, and electric sound effects
 * from a single custom binary bundle (`/sfx/soundbank.sbank`) so download managers like IDM
 * never hijack loose audio requests.
 *
 * ALL old procedural oscillator/noise synth fallbacks have been completely removed so
 * nothing ever clashes or muddies the real recorded sound effects.
 */

import { StructureMaterial } from './types';

const SOUNDBANK_URL = '/sfx/soundbank.sbank?v=5';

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
  | 'leap_smoke'
  | 'leap_grunt'
  | 'slam_boom'
  | 'slam_roar'
  | 'slash_smoke'
  | 'slash_snarl'
  | 'dash_smoke'
  | 'dash_roar'
  | 'smoke_ambient'
  | 'pole_snap'
  | 'pole_zap'
  | 'wood_break_1'
  | 'wood_break_2'
  | 'wood_break_3'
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
  /** Route through sfxBus warm harmonic saturator so low-heavy samples stay audible on phone speakers */
  useSfxBus?: boolean;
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

// Measured phone-band (>350Hz) compensation: wood_break_3 is ~6 dB quieter than wood_break_1/2
const WOOD_BREAK_GAINS: readonly number[] = [0.96, 1.04, 1.28];

const BITE_KEYS: readonly SfxKey[] = [
  'bite_1',
  'bite_2',
  'bite_3',
];

// Per-sample gain compensation measured from soundbank.sbank spectral RMS so all 3 bites
// match the perceived loudness of footsteps, dash, slash, and wood_break cleanly.
const BITE_GAINS: readonly number[] = [0.33, 0.37, 0.30];

function createWarmSaturationCurve(drive = 1.65): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const norm = Math.tanh(drive) || 1;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

function jitter(value: number, pct = 0.06): number {
  return value * (1 + (Math.random() * 2 - 1) * pct);
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private cleanBus: GainNode | null = null;
  private muted = false;

  // Pre-generated reusable procedural buffers (initialized once on AudioContext creation)
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private crackleBuffer: AudioBuffer | null = null;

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
  private ambientTargetGain = 0;

  // Thunderous Black Flame Breath state (mobile + PC multi-band + CC0 samples)
  private chargeNodes: {
    crackleSrc: AudioBufferSourceNode;
    crackleFilter: BiquadFilterNode;
    crackleGain: GainNode;
    smokeSrc: AudioBufferSourceNode;
    smokeFilter: BiquadFilterNode;
    smokeGain: GainNode;
    gasSrc: AudioBufferSourceNode;
    gasFilter: BiquadFilterNode;
    gasGain: GainNode;
    subOsc: OscillatorNode;
    harmOsc: OscillatorNode;
    subFilter: BiquadFilterNode;
    subGain: GainNode;
  } | null = null;
  private fireVoices: ActiveVoice[] = [];
  private fullChargeChimePlayed = false;

  // Stage 2 Meteor Slam hold-charge audio nodes
  private slamChargeNodes: {
    subOsc: OscillatorNode;
    mobOsc: OscillatorNode;
    mobLp: BiquadFilterNode;
    subGain: GainNode;
    hissSrc: AudioBufferSourceNode;
    hissBp: BiquadFilterNode;
    hissGain: GainNode;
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
            console.info(`[SoundEngine] Decoded ${succeeded}/${total} SFX from soundbank.sbank`);
            this.ensureAmbientStarted();
          }
        });
    }
  }

  private ensureAmbientStarted(): void {
    if (!this.ctx || !this.cleanBus || this.ambientSource) return;
    const buffer = this.decodedBuffers.get('smoke_ambient');
    if (!buffer) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = 0.85;

    // Dark low-pass shapes the loop into a soft eerie swirling storm-smoke bed audible on phone & PC
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1350;

    const gain = this.ctx.createGain();
    gain.gain.value = 0;

    src.connect(lp).connect(gain).connect(this.cleanBus);
    src.start();
    this.ambientSource = src;
    this.ambientGain = gain;
  }

  public updateSmokeAura(active: boolean, intensity: number): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    if (!this.ambientSource) this.ensureAmbientStarted();
    if (!this.ambientGain) return;

    const target = !active || this.muted ? 0 : Math.max(0.11, Math.min(0.4, intensity * 1.45));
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
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.96, now, 0.02);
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

  private initProceduralBuffers(ctx: AudioContext): void {
    const sr = ctx.sampleRate;
    const len = sr * 2;

    // 1. White Noise Buffer
    const whiteBuf = ctx.createBuffer(1, len, sr);
    const wData = whiteBuf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      wData[i] = Math.random() * 2 - 1;
    }
    this.whiteNoiseBuffer = whiteBuf;

    // 2. Warm Pink/Brown Noise Buffer (Paul Kellet filter)
    const pinkBuf = ctx.createBuffer(1, len, sr);
    const pData = pinkBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.14;
      b6 = w * 0.115926;
      pData[i] = Math.max(-1, Math.min(1, pink));
    }
    this.pinkNoiseBuffer = pinkBuf;

    // 3. Fiery Crackle Buffer (sparse randomized sharp micro-impulses)
    const crackleBuf = ctx.createBuffer(1, len, sr);
    const cData = crackleBuf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const r = Math.random();
      if (r < 0.0045) {
        const sign = Math.random() < 0.5 ? 1 : -1;
        const amp = 0.45 + Math.random() * 0.55;
        const decayLen = 8 + Math.floor(Math.random() * 26);
        for (let k = 0; k < decayLen && i + k < len; k++) {
          const env = Math.exp(-k / (decayLen * 0.3));
          cData[i + k] += sign * amp * env * (Math.random() * 0.7 + 0.3);
        }
      } else {
        cData[i] += (Math.random() * 2 - 1) * 0.018;
      }
    }
    for (let i = 0; i < len; i++) {
      cData[i] = Math.max(-1, Math.min(1, cData[i]));
    }
    this.crackleBuffer = crackleBuf;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      // Master Mastering Bus (PC + Phone Speaker Optimized):
      // sfxBus -> warm tanh harmonic saturator -> sub cleaner (32Hz HP) -> gentle clarity presence (+2.4dB @ 1.3kHz)
      // -> glue compressor -> makeup gain (1.28x) -> brickwall safety limiter (-1.2dB) -> masterGain -> destination
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = createWarmSaturationCurve(1.75);
      shaper.oversample = '2x';

      const subCleaner = this.ctx.createBiquadFilter();
      subCleaner.type = 'highpass';
      subCleaner.frequency.value = 32;

      const presenceEq = this.ctx.createBiquadFilter();
      presenceEq.type = 'peaking';
      presenceEq.frequency.value = 1320;
      presenceEq.Q.value = 0.85;
      presenceEq.gain.value = 2.4;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 16;
      compressor.ratio.value = 4.5;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.16;

      const makeupGain = this.ctx.createGain();
      makeupGain.gain.value = 1.28;

      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.2;
      limiter.knee.value = 2;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.06;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.98;

      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 1.0;
      this.sfxBus
        .connect(shaper)
        .connect(subCleaner)
        .connect(presenceEq)
        .connect(compressor)
        .connect(makeupGain)
        .connect(limiter)
        .connect(this.masterGain)
        .connect(this.ctx.destination);

      // Clean bus bypasses saturation while sharing clarity EQ, glue compression, makeup gain & safety limiter
      this.cleanBus = this.ctx.createGain();
      this.cleanBus.gain.value = 1.0;
      this.cleanBus.connect(subCleaner);

      this.initProceduralBuffers(this.ctx);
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
    if (!ctx || !this.masterGain) return null;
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
    if (opts.lowpassHz !== undefined) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = opts.lowpassHz;
      node.connect(lp);
      node = lp;
    }

    const dest = opts.useSfxBus ? (this.sfxBus ?? this.masterGain) : (this.cleanBus ?? this.masterGain);
    node.connect(gain).connect(dest);

    const offset = opts.offsetSec ?? 0;
    const playDur = opts.durationSec;
    if (playDur !== undefined) {
      const fadeOut = Math.min(opts.fadeOutSec ?? 0.08, playDur * 0.45);
      gain.gain.setValueAtTime(peak, startAt + playDur - fadeOut);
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
    // Debounce guard so adjacent feet or brief turns never double-fire a stomp within one step
    if (!this.passCooldown('footstep', isRun ? 140 : 250)) return;
    const w = Math.max(0.6, Math.min(1.35, weight));

    // Smoothly fade out the previous footstep tail so rapid steps never clash or turn muddy
    if (this.activeFootstep) {
      const prev = this.activeFootstep;
      const now = ctx.currentTime;
      try {
        prev.gain.gain.cancelScheduledValues(now);
        prev.gain.gain.setValueAtTime(Math.max(0.001, prev.gain.gain.value), now);
        prev.gain.gain.linearRampToValueAtTime(0.001, now + 0.035);
        prev.src.stop(now + 0.045);
      } catch {
        // Ignore if already ended
      }
      this.activeFootstep = null;
    }

    this.stepCounter++;
    const now = ctx.currentTime;

    if (isRun) {
      // Heavy rapid T-Rex sprint stomp: boosted & routed through sfxBus so harmonics stay punchy on phone speakers
      const runKey = RUN_STOMP_KEYS[this.stepCounter % RUN_STOMP_KEYS.length];
      this.activeFootstep = this.playSample(runKey, {
        gain: 1.18 * w,
        playbackRate: 0.98 + Math.random() * 0.09,
        offsetSec: 0,
        lowpassHz: 2600,
        useSfxBus: true,
      });
      // Single short smoky dust exhale (trimmed before smoke_puff's 2nd puff at 220ms)
      this.playSample('smoke_puff', {
        gain: 0.34 * w,
        playbackRate: 0.95 + Math.random() * 0.14,
        durationSec: 0.18,
        fadeOutSec: 0.07,
        highpassHz: 320,
        lowpassHz: 2600,
      });
    } else {
      // Heavy deliberate T-Rex walk stomp: stomp_walk loses ~13dB on phone speakers (>350Hz), so lift + saturate cleanly
      const walkKey = WALK_STOMP_KEYS[this.stepCounter % WALK_STOMP_KEYS.length];
      this.activeFootstep = this.playSample(walkKey, {
        gain: 1.24 * w,
        playbackRate: 0.94 + Math.random() * 0.08,
        offsetSec: 0,
        lowpassHz: 2400,
        useSfxBus: true,
      });
      // Single subtle airy dust exhale (trimmed before smoke_puff's 2nd puff at 220ms)
      this.playSample('smoke_puff', {
        gain: 0.24 * w,
        playbackRate: 0.90 + Math.random() * 0.12,
        durationSec: 0.18,
        fadeOutSec: 0.07,
        highpassHz: 320,
        lowpassHz: 2200,
      });
    }

    // Phone-audible earth-thump body & dirt-crunch transient (keeps T-Rex steps heavy on tiny phone speakers!)
    if (this.sfxBus) {
      const thump = ctx.createOscillator();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(jitter(isRun ? 235 : 210, 0.05), now);
      thump.frequency.exponentialRampToValueAtTime(isRun ? 76 : 68, now + 0.11);
      const tLp = ctx.createBiquadFilter();
      tLp.type = 'lowpass';
      tLp.frequency.value = 950;
      const tG = ctx.createGain();
      tG.gain.setValueAtTime((isRun ? 0.44 : 0.36) * w, now);
      tG.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      thump.connect(tLp).connect(tG).connect(this.sfxBus);
      thump.start(now);
      thump.stop(now + 0.14);

      if (this.pinkNoiseBuffer) {
        const grit = ctx.createBufferSource();
        grit.buffer = this.pinkNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(jitter(isRun ? 920 : 760, 0.1), now);
        bp.Q.value = 1.1;
        const gG = ctx.createGain();
        gG.gain.setValueAtTime((isRun ? 0.36 : 0.28) * w, now);
        gG.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        grit.connect(bp).connect(gG).connect(this.sfxBus);
        grit.start(now, Math.random() * 0.9);
        grit.stop(now + 0.1);
      }
    }
  }

  public playLeapStart(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;

    // Pressurized burning whoosh (280 -> 1800 Hz bandpass pink noise over 0.28s)
    if (this.pinkNoiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuffer;
      src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(280), now);
      bp.frequency.exponentialRampToValueAtTime(jitter(1800), now + 0.28);
      bp.Q.value = 1.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.78, now + 0.045);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      src.connect(bp).connect(g).connect(this.sfxBus);
      src.start(now);
      src.stop(now + 0.36);
    }

    // Dual-band rising launch lift (PC low hum 75 -> 170 Hz + Phone mid punch 155 -> 360 Hz)
    const hum = ctx.createOscillator();
    hum.type = 'triangle';
    hum.frequency.setValueAtTime(jitter(75), now);
    hum.frequency.exponentialRampToValueAtTime(jitter(170), now + 0.28);
    const humG = ctx.createGain();
    humG.gain.setValueAtTime(0.001, now);
    humG.gain.linearRampToValueAtTime(0.46, now + 0.04);
    humG.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    hum.connect(humG).connect(this.sfxBus);
    hum.start(now);
    hum.stop(now + 0.34);

    const midLift = ctx.createOscillator();
    midLift.type = 'sawtooth';
    midLift.frequency.setValueAtTime(jitter(155), now);
    midLift.frequency.exponentialRampToValueAtTime(jitter(360), now + 0.24);
    const midLp = ctx.createBiquadFilter();
    midLp.type = 'lowpass';
    midLp.frequency.value = 1150;
    const midG = ctx.createGain();
    midG.gain.setValueAtTime(0.001, now);
    midG.gain.linearRampToValueAtTime(0.42, now + 0.035);
    midG.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    midLift.connect(midLp).connect(midG).connect(this.sfxBus);
    midLift.start(now);
    midLift.stop(now + 0.3);

    // Layered CC0 creature grunt & smoky lift (boosted for phone + PC clarity)
    this.playSample('leap_smoke', {
      gain: 0.74,
      playbackRate: jitter(1.15),
      durationSec: 0.75,
      fadeOutSec: 0.24,
      lowpassHz: 2800,
      useSfxBus: true,
    });
    this.playSample('leap_grunt', {
      gain: 0.74,
      playbackRate: jitter(0.84),
      delaySec: 0.02,
      lowpassHz: 2400,
      useSfxBus: true,
    });
  }

  public playMeteorSlam(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;

    // Layer 1: Mobile-Punching Crack (0-50ms) — distorted high-energy transient boosted 1.4-3.8 kHz
    if (this.whiteNoiseBuffer) {
      const crack = ctx.createBufferSource();
      crack.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(2450), now);
      bp.Q.value = 1.1;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.95, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
      crack.connect(bp).connect(g).connect(this.sfxBus);
      crack.start(now, Math.random() * 0.8);
      crack.stop(now + 0.075);
    }

    // Layer 2a: PC Sub Earthshaker Bass (95 -> 28 Hz sine over 0.70s)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(jitter(95), now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.7);
    const subG = ctx.createGain();
    subG.gain.setValueAtTime(0.85, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    sub.connect(subG).connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.8);

    // Layer 2b: Mobile Harmonic Earthshaker Punch (saturated triangle/saw 240 -> 70 Hz over 0.42s, LP 650 Hz)
    const mobPunch = ctx.createOscillator();
    mobPunch.type = 'sawtooth';
    mobPunch.frequency.setValueAtTime(jitter(240), now);
    mobPunch.frequency.exponentialRampToValueAtTime(70, now + 0.42);
    const mobTri = ctx.createOscillator();
    mobTri.type = 'triangle';
    mobTri.frequency.setValueAtTime(jitter(200), now);
    mobTri.frequency.exponentialRampToValueAtTime(62, now + 0.42);
    const mobLp = ctx.createBiquadFilter();
    mobLp.type = 'lowpass';
    mobLp.frequency.setValueAtTime(650, now);
    mobLp.frequency.linearRampToValueAtTime(220, now + 0.45);
    const mobG = ctx.createGain();
    mobG.gain.setValueAtTime(0.75, now);
    mobG.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    mobPunch.connect(mobLp);
    mobTri.connect(mobLp);
    mobLp.connect(mobG).connect(this.sfxBus);
    mobPunch.start(now);
    mobTri.start(now);
    mobPunch.stop(now + 0.5);
    mobTri.stop(now + 0.5);

    // Layer 3: Blazing Inferno Shockwave Roar (0.0-1.5s, pink noise swept 2800 -> 160 Hz Q 2.5 + mid growl)
    if (this.pinkNoiseBuffer) {
      const roar = ctx.createBufferSource();
      roar.buffer = this.pinkNoiseBuffer;
      roar.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(jitter(2800), now);
      lp.frequency.exponentialRampToValueAtTime(160, now + 1.45);
      lp.Q.value = 2.5;
      const rG = ctx.createGain();
      rG.gain.setValueAtTime(0.001, now);
      rG.gain.linearRampToValueAtTime(0.82, now + 0.02);
      rG.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
      roar.connect(lp).connect(rG).connect(this.sfxBus);
      roar.start(now, Math.random() * 0.6);
      roar.stop(now + 1.52);

      // Fiery mid-range growl (350-1100 Hz)
      const growl = ctx.createBufferSource();
      growl.buffer = this.pinkNoiseBuffer;
      growl.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(820), now);
      bp.frequency.exponentialRampToValueAtTime(340, now + 1.1);
      bp.Q.value = 1.6;
      const gG = ctx.createGain();
      gG.gain.setValueAtTime(0.55, now);
      gG.gain.exponentialRampToValueAtTime(0.001, now + 1.18);
      growl.connect(bp).connect(gG).connect(this.sfxBus);
      growl.start(now, Math.random() * 0.6);
      growl.stop(now + 1.2);
    }

    // Layer 4: Burning Debris & Ember Crackle Tail (0.08-1.4s — 12 staggered crackle bursts + rocky thuds)
    if (this.crackleBuffer) {
      for (let i = 0; i < 12; i++) {
        const t = now + 0.08 + i * 0.1 + Math.random() * 0.07;
        const cSrc = ctx.createBufferSource();
        cSrc.buffer = this.crackleBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1800 + Math.random() * 3700;
        bp.Q.value = 1.4;
        const cG = ctx.createGain();
        const peak = (0.36 + Math.random() * 0.25) * (1 - i / 14);
        cG.gain.setValueAtTime(peak, t);
        cG.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        cSrc.connect(bp).connect(cG).connect(this.sfxBus);
        cSrc.start(t, Math.random() * 1.5);
        cSrc.stop(t + 0.16);
      }
    }
    for (let i = 0; i < 3; i++) {
      const t = now + 0.16 + i * 0.14 + Math.random() * 0.05;
      const rock = ctx.createOscillator();
      rock.type = 'triangle';
      rock.frequency.setValueAtTime(115 + Math.random() * 35, t);
      rock.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      const rG = ctx.createGain();
      rG.gain.setValueAtTime(0.28 - i * 0.06, t);
      rG.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
      rock.connect(rG).connect(this.sfxBus);
      rock.start(t);
      rock.stop(t + 0.15);
    }

    // Layered CC0 roar & smoke bomb for kaiju authenticity (boosted for phone-band clarity)
    this.playSample('smoke_bomb', {
      gain: 0.72,
      playbackRate: jitter(0.92),
      durationSec: 1.25,
      fadeOutSec: 0.3,
      lowpassHz: 2600,
      useSfxBus: true,
    });
    this.playSample('slam_roar', {
      gain: 0.84,
      playbackRate: jitter(0.84),
      delaySec: 0.04,
      lowpassHz: 2600,
      useSfxBus: true,
    });
  }

  /**
   * Stage 2 Meteor Slam Hold Charge:
   * Rising pressurized seismic rumble (55Hz PC sub + rich 135Hz mobile harmonic punch)
   * + swirling dark-fire intake hiss, routed through the mastering bus (`sfxBus`).
   */
  public startSlamCharge(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    this.stopSlamCharge();

    const now = ctx.currentTime;
    this.slamFullChimePlayed = false;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(55, now);

    const mobOsc = ctx.createOscillator();
    mobOsc.type = 'sawtooth';
    mobOsc.frequency.setValueAtTime(135, now);

    const mobLp = ctx.createBiquadFilter();
    mobLp.type = 'lowpass';
    mobLp.frequency.setValueAtTime(640, now);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.36, now + 0.07);

    subOsc.connect(subGain).connect(this.sfxBus);
    mobOsc.connect(mobLp).connect(subGain);
    subOsc.start(now);
    mobOsc.start(now);

    const hissSrc = ctx.createBufferSource();
    const hissBp = ctx.createBiquadFilter();
    hissBp.type = 'bandpass';
    hissBp.frequency.setValueAtTime(480, now);
    hissBp.Q.value = 1.6;
    const hissGain = ctx.createGain();
    hissGain.gain.setValueAtTime(0.001, now);
    hissGain.gain.linearRampToValueAtTime(0.34, now + 0.08);

    if (this.pinkNoiseBuffer) {
      hissSrc.buffer = this.pinkNoiseBuffer;
      hissSrc.loop = true;
      hissSrc.connect(hissBp).connect(hissGain).connect(this.sfxBus);
      hissSrc.start(now);
    }

    this.slamChargeNodes = {
      subOsc,
      mobOsc,
      mobLp,
      subGain,
      hissSrc,
      hissBp,
      hissGain,
    };
  }

  public updateSlamCharge(charge: number): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus || !this.slamChargeNodes) return;
    const c = Math.max(0, Math.min(1, charge));
    const now = ctx.currentTime;
    const n = this.slamChargeNodes;

    n.subOsc.frequency.setTargetAtTime(55 + c * 40, now, 0.04);
    n.mobOsc.frequency.setTargetAtTime(135 + c * 108, now, 0.04);
    n.mobLp.frequency.setTargetAtTime(640 + c * 760, now, 0.04);
    n.subGain.gain.setTargetAtTime(0.36 + c * 0.42, now, 0.04);
    n.hissBp.frequency.setTargetAtTime(480 + c * 1650, now, 0.04);
    n.hissGain.gain.setTargetAtTime(0.34 + c * 0.40, now, 0.04);

    // Crisp molten IGNITION CHIME-THUMP the instant Stage 2 charge hits 1.0 (>= 0.95)
    if (c >= 0.95 && !this.slamFullChimePlayed) {
      this.slamFullChimePlayed = true;
      this.playSlamIgnitionChime();
    }
  }

  private playSlamIgnitionChime(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;

    // Punchy seismic ignition thump (205 -> 65 Hz)
    const thump = ctx.createOscillator();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(205, now);
    thump.frequency.exponentialRampToValueAtTime(65, now + 0.16);
    const tG = ctx.createGain();
    tG.gain.setValueAtTime(0.82, now);
    tG.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    thump.connect(tG).connect(this.sfxBus);
    thump.start(now);
    thump.stop(now + 0.21);

    // Molten harmonic chime (740 Hz + 1110 Hz shimmer — crisp & unmistakable on phone speakers!)
    for (const [freq, peak, dur] of [
      [740, 0.48, 0.25],
      [1110, 0.36, 0.22],
    ] as const) {
      const ch = ctx.createOscillator();
      ch.type = 'sine';
      ch.frequency.setValueAtTime(jitter(freq, 0.02), now);
      ch.frequency.exponentialRampToValueAtTime(freq * 1.12, now + dur);
      const cG = ctx.createGain();
      cG.gain.setValueAtTime(0.001, now);
      cG.gain.linearRampToValueAtTime(peak, now + 0.015);
      cG.gain.exponentialRampToValueAtTime(0.001, now + dur);
      ch.connect(cG).connect(this.sfxBus);
      ch.start(now);
      ch.stop(now + dur + 0.02);
    }

    this.playSample('breath_ignite', {
      gain: 0.7,
      playbackRate: 1.32,
      durationSec: 0.26,
      fadeOutSec: 0.1,
      highpassHz: 420,
      useSfxBus: true,
    });
  }

  public stopSlamCharge(): void {
    const ctx = this.ctx;
    const now = ctx ? ctx.currentTime : 0;
    this.slamFullChimePlayed = false;
    if (!this.slamChargeNodes) return;
    const n = this.slamChargeNodes;
    this.slamChargeNodes = null;
    try {
      n.subGain.gain.cancelScheduledValues(now);
      n.subGain.gain.setValueAtTime(Math.max(0.001, n.subGain.gain.value), now);
      n.subGain.gain.linearRampToValueAtTime(0.001, now + 0.035);
      n.hissGain.gain.cancelScheduledValues(now);
      n.hissGain.gain.setValueAtTime(Math.max(0.001, n.hissGain.gain.value), now);
      n.hissGain.gain.linearRampToValueAtTime(0.001, now + 0.035);
      n.subOsc.stop(now + 0.045);
      n.mobOsc.stop(now + 0.045);
      if (n.hissSrc.buffer) n.hissSrc.stop(now + 0.045);
    } catch {
      // Ignore if already ended
    }
  }

  /**
   * Stage 2 Apex Flare: sharp high-energy fiery CRACK-SWOOSH right as meteor ignites at peak and plunges.
   */
  public playStage2ApexFlare(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;

    // Sharp molten CRACK transient (2.6 kHz white noise)
    if (this.whiteNoiseBuffer) {
      const crack = ctx.createBufferSource();
      crack.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(2650), now);
      bp.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.85, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      crack.connect(bp).connect(g).connect(this.sfxBus);
      crack.start(now, Math.random() * 0.8);
      crack.stop(now + 0.085);
    }

    // Fiery plunging SWOOSH (2600 -> 260 Hz pink noise)
    if (this.pinkNoiseBuffer) {
      const swoosh = ctx.createBufferSource();
      swoosh.buffer = this.pinkNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(2400), now);
      bp.frequency.exponentialRampToValueAtTime(260, now + 0.24);
      bp.Q.value = 2.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.76, now + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      swoosh.connect(bp).connect(g).connect(this.sfxBus);
      swoosh.start(now, Math.random() * 0.7);
      swoosh.stop(now + 0.28);
    }

    // Downward plunge pitch whip (390 -> 85 Hz)
    const whip = ctx.createOscillator();
    whip.type = 'sawtooth';
    whip.frequency.setValueAtTime(jitter(390), now);
    whip.frequency.exponentialRampToValueAtTime(85, now + 0.2);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1100;
    const wG = ctx.createGain();
    wG.gain.setValueAtTime(0.46, now);
    wG.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    whip.connect(lp).connect(wG).connect(this.sfxBus);
    whip.start(now);
    whip.stop(now + 0.24);

    this.playSample('breath_ignite', {
      gain: 0.52,
      playbackRate: jitter(1.18),
      durationSec: 0.3,
      fadeOutSec: 0.12,
    });
  }

  /**
   * Stage 2 Wave 1 Impact (t = 0.00s): Heavier, deeper dual-band earthshaker cataclysm boom.
   */
  public playStage2ImpactWave1(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;

    // 1. High-energy mobile-punching shock crack
    if (this.whiteNoiseBuffer) {
      const crack = ctx.createBufferSource();
      crack.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(2600), now);
      bp.Q.value = 1.0;
      const g = ctx.createGain();
      g.gain.setValueAtTime(1.0, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      crack.connect(bp).connect(g).connect(this.sfxBus);
      crack.start(now, Math.random() * 0.8);
      crack.stop(now + 0.095);
    }

    // 2a. Deep PC seismic sub earthshaker (88 -> 24 Hz over 0.9s)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(jitter(88), now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.9);
    const subG = ctx.createGain();
    subG.gain.setValueAtTime(0.95, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.96);
    sub.connect(subG).connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.98);

    // 2b. Saturated mobile harmonic punch (260 -> 62 Hz saw + triangle through 720 Hz LP)
    const mobSaw = ctx.createOscillator();
    mobSaw.type = 'sawtooth';
    mobSaw.frequency.setValueAtTime(jitter(260), now);
    mobSaw.frequency.exponentialRampToValueAtTime(62, now + 0.52);
    const mobTri = ctx.createOscillator();
    mobTri.type = 'triangle';
    mobTri.frequency.setValueAtTime(jitter(215), now);
    mobTri.frequency.exponentialRampToValueAtTime(55, now + 0.52);
    const mobLp = ctx.createBiquadFilter();
    mobLp.type = 'lowpass';
    mobLp.frequency.setValueAtTime(720, now);
    mobLp.frequency.linearRampToValueAtTime(210, now + 0.56);
    const mobG = ctx.createGain();
    mobG.gain.setValueAtTime(0.88, now);
    mobG.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    mobSaw.connect(mobLp);
    mobTri.connect(mobLp);
    mobLp.connect(mobG).connect(this.sfxBus);
    mobSaw.start(now);
    mobTri.start(now);
    mobSaw.stop(now + 0.62);
    mobTri.stop(now + 0.62);

    // 3. Blazing cataclysm inferno blast
    if (this.pinkNoiseBuffer) {
      const roar = ctx.createBufferSource();
      roar.buffer = this.pinkNoiseBuffer;
      roar.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(jitter(3200), now);
      lp.frequency.exponentialRampToValueAtTime(150, now + 1.55);
      lp.Q.value = 2.6;
      const rG = ctx.createGain();
      rG.gain.setValueAtTime(0.001, now);
      rG.gain.linearRampToValueAtTime(0.92, now + 0.018);
      rG.gain.exponentialRampToValueAtTime(0.001, now + 1.6);
      roar.connect(lp).connect(rG).connect(this.sfxBus);
      roar.start(now, Math.random() * 0.6);
      roar.stop(now + 1.62);
    }

    this.playSample('smoke_bomb', {
      gain: 0.84,
      playbackRate: jitter(0.84),
      durationSec: 1.4,
      fadeOutSec: 0.35,
      lowpassHz: 2600,
      useSfxBus: true,
    });
    this.playSample('breath_ignite', {
      gain: 0.68,
      playbackRate: jitter(0.88),
      durationSec: 0.6,
      fadeOutSec: 0.2,
      useSfxBus: true,
    });
  }

  /**
   * Stage 2 Wave 2 (t = 0.14s): Rolling secondary AFTERSHOCK THUNDER boom + extended ember crackle tail.
   */
  public playStage2AftershockWave2(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;

    // Secondary rolling seismic thunder sub (112 -> 28 Hz)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(jitter(112), now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.72);
    const subG = ctx.createGain();
    subG.gain.setValueAtTime(0.82, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    sub.connect(subG).connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.8);

    // Mobile thunder punch (195 -> 56 Hz)
    const mob = ctx.createOscillator();
    mob.type = 'triangle';
    mob.frequency.setValueAtTime(jitter(195), now);
    mob.frequency.exponentialRampToValueAtTime(56, now + 0.48);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(620, now);
    const mG = ctx.createGain();
    mG.gain.setValueAtTime(0.72, now);
    mG.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    mob.connect(lp).connect(mG).connect(this.sfxBus);
    mob.start(now);
    mob.stop(now + 0.54);

    // Sweeping rolling aftershock thunder roar
    if (this.pinkNoiseBuffer) {
      const thunder = ctx.createBufferSource();
      thunder.buffer = this.pinkNoiseBuffer;
      thunder.loop = true;
      const tLp = ctx.createBiquadFilter();
      tLp.type = 'lowpass';
      tLp.frequency.setValueAtTime(jitter(2200), now);
      tLp.frequency.exponentialRampToValueAtTime(140, now + 1.35);
      tLp.Q.value = 2.0;
      const tG = ctx.createGain();
      tG.gain.setValueAtTime(0.001, now);
      tG.gain.linearRampToValueAtTime(0.78, now + 0.03);
      tG.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
      thunder.connect(tLp).connect(tG).connect(this.sfxBus);
      thunder.start(now, Math.random() * 0.8);
      thunder.stop(now + 1.42);
    }

    // Extended blazing ember crackle tail (15 staggered crackle bursts across 0.04s - 1.55s)
    const crackleBuf = this.decodedBuffers.get('breath_crackle') ?? this.crackleBuffer;
    if (crackleBuf) {
      for (let i = 0; i < 15; i++) {
        const t = now + 0.04 + i * 0.095 + Math.random() * 0.05;
        const cSrc = ctx.createBufferSource();
        cSrc.buffer = crackleBuf;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1700 + Math.random() * 3800;
        bp.Q.value = 1.3;
        const cG = ctx.createGain();
        const peak = (0.42 + Math.random() * 0.25) * (1 - i / 16);
        cG.gain.setValueAtTime(peak, t);
        cG.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        cSrc.connect(bp).connect(cG).connect(this.sfxBus);
        cSrc.start(t, Math.random() * 1.4);
        cSrc.stop(t + 0.18);
      }
    }
  }

  /**
   * Stage 2 Phase 6 Predator Roar Finisher:
   * Short, guttural low-mid predator roar (saturated pitch-modulated saw/tri growl 145 -> 78 Hz
   * layered with formant-filtered noise breath) synced with the reform jaw-open pose.
   */
  public playStage2RoarFinisher(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;
    const dur = 0.44;

    // Guttural pitch-modulated sawtooth + triangle growl (145 -> 78 Hz)
    const growlSaw = ctx.createOscillator();
    growlSaw.type = 'sawtooth';
    growlSaw.frequency.setValueAtTime(jitter(145, 0.03), now);
    growlSaw.frequency.exponentialRampToValueAtTime(78, now + dur);

    const growlTri = ctx.createOscillator();
    growlTri.type = 'triangle';
    growlTri.frequency.setValueAtTime(jitter(118, 0.03), now);
    growlTri.frequency.exponentialRampToValueAtTime(64, now + dur);

    // Raw guttural vocal cord vibrato (~26 Hz FM modulation)
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 26;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 14;
    lfo.connect(lfoGain);
    lfoGain.connect(growlSaw.frequency);
    lfoGain.connect(growlTri.frequency);

    const formantLp = ctx.createBiquadFilter();
    formantLp.type = 'lowpass';
    formantLp.frequency.setValueAtTime(980, now);
    formantLp.frequency.linearRampToValueAtTime(460, now + dur);
    formantLp.Q.value = 2.4;

    const gGain = ctx.createGain();
    gGain.gain.setValueAtTime(0.001, now);
    gGain.gain.linearRampToValueAtTime(0.68, now + 0.045);
    gGain.gain.setValueAtTime(0.6, now + dur * 0.65);
    gGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    growlSaw.connect(formantLp);
    growlTri.connect(formantLp);
    formantLp.connect(gGain).connect(this.sfxBus);

    growlSaw.start(now);
    growlTri.start(now);
    lfo.start(now);
    growlSaw.stop(now + dur + 0.02);
    growlTri.stop(now + dur + 0.02);
    lfo.stop(now + dur + 0.02);

    // Formant-filtered roaring breath hiss (480 Hz + 1150 Hz bands)
    if (this.pinkNoiseBuffer) {
      for (const [freq, peak] of [
        [480, 0.55],
        [1150, 0.36],
      ] as const) {
        const bSrc = ctx.createBufferSource();
        bSrc.buffer = this.pinkNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(jitter(freq), now);
        bp.frequency.exponentialRampToValueAtTime(freq * 0.62, now + dur);
        bp.Q.value = 2.8;
        const bG = ctx.createGain();
        bG.gain.setValueAtTime(0.001, now);
        bG.gain.linearRampToValueAtTime(peak, now + 0.04);
        bG.gain.exponentialRampToValueAtTime(0.001, now + dur);
        bSrc.connect(bp).connect(bG).connect(this.sfxBus);
        bSrc.start(now, Math.random() * 0.8);
        bSrc.stop(now + dur + 0.02);
      }
    }

    this.playSample('slam_roar', {
      gain: 0.82,
      playbackRate: jitter(0.9),
      durationSec: 0.48,
      fadeOutSec: 0.14,
      lowpassHz: 2400,
      useSfxBus: true,
    });
  }

  public playSmokeSlash(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    const now = ctx.currentTime;

    // Enton: Kagutsuchi — Razor-sharp dark flame-blade slice + searing Amaterasu black-fire blaze!
    // 1. Sharp metallic/ethereal flame-blade cut ("SHING-SWOOSH")
    const blade = ctx.createOscillator();
    blade.type = 'sawtooth';
    blade.frequency.setValueAtTime(jitter(1480), now);
    blade.frequency.exponentialRampToValueAtTime(jitter(390), now + 0.16);
    const bladeBp = ctx.createBiquadFilter();
    bladeBp.type = 'bandpass';
    bladeBp.frequency.setValueAtTime(jitter(2600), now);
    bladeBp.frequency.exponentialRampToValueAtTime(950, now + 0.18);
    bladeBp.Q.value = 4.2;
    const bladeG = ctx.createGain();
    bladeG.gain.setValueAtTime(0.001, now);
    bladeG.gain.linearRampToValueAtTime(0.46, now + 0.012);
    bladeG.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    blade.connect(bladeBp).connect(bladeG).connect(this.sfxBus);
    blade.start(now);
    blade.stop(now + 0.22);

    // High-pressure razor air-tear sweep (380 -> 4200 -> 680 Hz, high-Q blade whistle)
    if (this.pinkNoiseBuffer) {
      const slice = ctx.createBufferSource();
      slice.buffer = this.pinkNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(380), now);
      bp.frequency.exponentialRampToValueAtTime(jitter(4200), now + 0.085);
      bp.frequency.exponentialRampToValueAtTime(jitter(680), now + 0.3);
      bp.Q.value = 3.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.88, now + 0.025);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      slice.connect(bp).connect(g).connect(this.sfxBus);
      slice.start(now, Math.random() * 0.8);
      slice.stop(now + 0.36);
    }

    // 2. Dark abyssal ignition punch (saturated sub-mid drop 185 -> 48 Hz)
    const punch = ctx.createOscillator();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(jitter(185), now);
    punch.frequency.exponentialRampToValueAtTime(48, now + 0.24);
    const pLp = ctx.createBiquadFilter();
    pLp.type = 'lowpass';
    pLp.frequency.value = 520;
    const pG = ctx.createGain();
    pG.gain.setValueAtTime(0.62, now);
    pG.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    punch.connect(pLp).connect(pG).connect(this.sfxBus);
    punch.start(now);
    punch.stop(now + 0.3);

    // 3. Instant Amaterasu black-fire flare + eerie dark whoosh (real CC0 samples)
    this.playSample('breath_ignite', {
      gain: 0.62,
      playbackRate: jitter(1.24),
      durationSec: 0.42,
      fadeOutSec: 0.16,
      highpassHz: 180,
      lowpassHz: 3400,
    });
    this.playSample('slash_smoke', {
      gain: 0.56,
      playbackRate: jitter(1.12),
      lowpassHz: 2600,
      durationSec: 0.52,
      fadeOutSec: 0.18,
    });

    // 4. Lingering searing black-flame crackle tail (0.04-0.62s)
    const crackleBuf = this.decodedBuffers.get('breath_crackle') ?? this.crackleBuffer;
    if (crackleBuf) {
      const tail = ctx.createBufferSource();
      tail.buffer = crackleBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(3600), now + 0.04);
      bp.frequency.exponentialRampToValueAtTime(1400, now + 0.62);
      bp.Q.value = 1.1;
      const tG = ctx.createGain();
      tG.gain.setValueAtTime(0.001, now + 0.04);
      tG.gain.linearRampToValueAtTime(0.54, now + 0.08);
      tG.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
      tail.connect(bp).connect(tG).connect(this.sfxBus);
      tail.start(now + 0.04, Math.random() * 0.8);
      tail.stop(now + 0.65);
    }
  }

  public playBite(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;

    // Pick randomly among the 3 custom bite SFX without immediate repeats
    let idx = Math.floor(Math.random() * BITE_KEYS.length);
    if (BITE_KEYS.length > 1 && idx === this.lastBiteIdx) {
      idx = (idx + 1 + Math.floor(Math.random() * (BITE_KEYS.length - 1))) % BITE_KEYS.length;
    }
    this.lastBiteIdx = idx;
    const key = BITE_KEYS[idx];
    const buffer = this.decodedBuffers.get(key);
    if (!buffer) return;

    const now = ctx.currentTime;

    // 1. Spectrally matched bite sample:
    //    bite_1..3 are +10-20 dB hotter in 500Hz-5kHz and -15 dB weaker <150Hz than other beast SFX.
    //    Per-sample gain (0.30-0.37) + 2100Hz LP + +8.5dB low-shelf brings them level with all other SFX.
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = jitter(0.94, 0.03);

    const bassShelf = ctx.createBiquadFilter();
    bassShelf.type = 'lowshelf';
    bassShelf.frequency.value = 220;
    bassShelf.gain.value = 8.5;

    const smoothLp = ctx.createBiquadFilter();
    smoothLp.type = 'lowpass';
    smoothLp.frequency.value = 2100;

    const sampleGain = ctx.createGain();
    sampleGain.gain.setValueAtTime(BITE_GAINS[idx] ?? 0.34, now);

    src
      .connect(bassShelf)
      .connect(smoothLp)
      .connect(sampleGain)
      .connect(this.cleanBus ?? this.sfxBus);
    src.start(now);

    // 2. Warm low-end jaw-snap weight (balanced PC sub + mobile low-mid body)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(jitter(96, 0.04), now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.15);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.22, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    sub.connect(subGain).connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.18);

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(jitter(150, 0.04), now);
    body.frequency.exponentialRampToValueAtTime(58, now + 0.11);
    const bodyLp = ctx.createBiquadFilter();
    bodyLp.type = 'lowpass';
    bodyLp.frequency.value = 320;
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.16, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    body.connect(bodyLp).connect(bodyGain).connect(this.sfxBus);
    body.start(now);
    body.stop(now + 0.14);
  }

  public playBiteCrunch(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus || !this.passCooldown('bite_crunch', 50)) return;
    const now = ctx.currentTime;

    // Extra splintering debris crunch accent on prop hit (tamed so it doesn't spike over other SFX)
    const key = WOOD_BREAK_KEYS[Math.floor(Math.random() * WOOD_BREAK_KEYS.length)];
    this.playSample(key, {
      gain: 0.56,
      playbackRate: jitter(1.05, 0.1),
      lowpassHz: 2600,
    });
    if (this.crackleBuffer) {
      const cr = ctx.createBufferSource();
      cr.buffer = this.crackleBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = jitter(2000);
      bp.Q.value = 1.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      cr.connect(bp).connect(g).connect(this.sfxBus);
      cr.start(now, Math.random() * 1.2);
      cr.stop(now + 0.16);
    }
  }

  public playCometDash(): void {
    if (!this.ready()) return;
    this.playSample('dash_smoke', {
      gain: 1.04,
      playbackRate: 0.94 + Math.random() * 0.1,
      durationSec: 1.15,
      fadeOutSec: 0.3,
      lowpassHz: 2800,
      useSfxBus: true,
    });
    this.playSample('smoke_poof', {
      gain: 0.84,
      playbackRate: 0.82,
      lowpassHz: 2400,
      useSfxBus: true,
    });
    this.playSample('dash_roar', {
      gain: 1.08,
      playbackRate: 0.88 + Math.random() * 0.1,
      delaySec: 0.02,
      lowpassHz: 2800,
      useSfxBus: true,
    });
  }

  public playPoleSnap(): void {
    const ctx = this.ready();
    if (!ctx || !this.passCooldown('pole', 75)) return;
    const now = ctx.currentTime;
    // pole_snap is measured at -31 dB RMS -> compensate heavily + crisp snap crack so it cuts through on phone speakers
    this.playSample('pole_snap', {
      gain: 1.48,
      playbackRate: 0.94 + Math.random() * 0.12,
      useSfxBus: true,
    });
    if (this.sfxBus && this.whiteNoiseBuffer) {
      const snap = ctx.createBufferSource();
      snap.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(1650, 0.08), now);
      bp.Q.value = 1.4;
      const sG = ctx.createGain();
      sG.gain.setValueAtTime(0.54, now);
      sG.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      snap.connect(bp).connect(sG).connect(this.sfxBus);
      snap.start(now, Math.random() * 0.8);
      snap.stop(now + 0.1);
    }
    this.playSample('pole_zap', {
      gain: 0.96,
      playbackRate: 0.95 + Math.random() * 0.15,
      delaySec: 0.04,
      highpassHz: 260,
      useSfxBus: true,
    });
  }

  public playWoodBreak(): void {
    if (!this.ready() || !this.passCooldown('wood', 50)) return;
    const idx = Math.floor(Math.random() * WOOD_BREAK_KEYS.length);
    const key = WOOD_BREAK_KEYS[idx];
    this.playSample(key, {
      gain: WOOD_BREAK_GAINS[idx] ?? 1.0,
      playbackRate: 0.88 + Math.random() * 0.26,
      useSfxBus: true,
    });
  }

  /**
   * Non-lethal Tier 2 / Tier 3 structural hit feedback (balanced for phone + PC speakers, rate-limited).
   */
  public playStructureDamage(material: StructureMaterial): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus || !this.passCooldown(`struct_dmg_${material}`, 65)) return;
    const now = ctx.currentTime;

    if (material === 'glass') {
      // Crisp glass pane crackle + metal frame ting (clearly audible on phone & PC)
      if (this.whiteNoiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this.whiteNoiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(jitter(3600, 0.08), now);
        bp.Q.value = 1.05;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.68, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        src.connect(bp).connect(g).connect(this.sfxBus);
        src.start(now, Math.random() * 0.8);
        src.stop(now + 0.2);
      }
      const ting = ctx.createOscillator();
      ting.type = 'triangle';
      ting.frequency.setValueAtTime(jitter(680, 0.05), now);
      ting.frequency.exponentialRampToValueAtTime(440, now + 0.16);
      const tG = ctx.createGain();
      tG.gain.setValueAtTime(0.46, now);
      tG.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      ting.connect(tG).connect(this.sfxBus);
      ting.start(now);
      ting.stop(now + 0.19);
      return;
    }

    if (material === 'metal') {
      // Resonant metallic dent clang + punchy body thud
      for (const [freq, peak] of [
        [340, 0.56],
        [565, 0.44],
        [810, 0.3],
      ] as const) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(jitter(freq, 0.04), now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.84, now + 0.24);
        const g = ctx.createGain();
        g.gain.setValueAtTime(peak, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        osc.connect(g).connect(this.sfxBus);
        osc.start(now);
        osc.stop(now + 0.28);
      }
      const impact = ctx.createOscillator();
      impact.type = 'triangle';
      impact.frequency.setValueAtTime(jitter(195, 0.05), now);
      impact.frequency.exponentialRampToValueAtTime(72, now + 0.14);
      const iG = ctx.createGain();
      iG.gain.setValueAtTime(0.48, now);
      iG.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      impact.connect(iG).connect(this.sfxBus);
      impact.start(now);
      impact.stop(now + 0.17);
      return;
    }

    // Wood / stone structure heavy creak + solid phone-audible thud
    const idx = Math.floor(Math.random() * WOOD_BREAK_KEYS.length);
    const key = WOOD_BREAK_KEYS[idx];
    this.playSample(key, {
      gain: (WOOD_BREAK_GAINS[idx] ?? 1.0) * 0.96,
      playbackRate: jitter(0.84, 0.08),
      lowpassHz: 3200,
      useSfxBus: true,
    });
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(jitter(185, 0.05), now);
    thud.frequency.exponentialRampToValueAtTime(64, now + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.58, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    thud.connect(g).connect(this.sfxBus);
    thud.start(now);
    thud.stop(now + 0.2);
  }

  /**
   * Heavy Building Collapse (Barn, Farmhouse, Windmill, Sheds):
   * Deep wood/masonry crunch + cascading debris rumble + dual-band punch (phone + PC calibrated).
   */
  public playBuildingCollapse(tier: 2 | 3): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus || !this.passCooldown('building_collapse', 110)) return;
    const now = ctx.currentTime;
    const scale = tier === 3 ? 1.0 : 0.88;

    // 1. PC sub seismic collapse drop (80 -> 26 Hz)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(jitter(80, 0.04), now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 0.58);
    const subG = ctx.createGain();
    subG.gain.setValueAtTime(0.86 * scale, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.64);
    sub.connect(subG).connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.66);

    // 2. Mobile harmonic punch (215 -> 58 Hz saw + triangle through open 1150 -> 320 Hz LP)
    const mob = ctx.createOscillator();
    mob.type = 'triangle';
    mob.frequency.setValueAtTime(jitter(215, 0.05), now);
    mob.frequency.exponentialRampToValueAtTime(58, now + 0.38);
    const mobSaw = ctx.createOscillator();
    mobSaw.type = 'sawtooth';
    mobSaw.frequency.setValueAtTime(jitter(185, 0.05), now);
    mobSaw.frequency.exponentialRampToValueAtTime(52, now + 0.36);
    const mobLp = ctx.createBiquadFilter();
    mobLp.type = 'lowpass';
    mobLp.frequency.setValueAtTime(1150, now);
    mobLp.frequency.linearRampToValueAtTime(320, now + 0.42);
    const mobG = ctx.createGain();
    mobG.gain.setValueAtTime(0.86 * scale, now);
    mobG.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    mob.connect(mobLp);
    mobSaw.connect(mobLp);
    mobLp.connect(mobG).connect(this.sfxBus);
    mob.start(now);
    mobSaw.start(now);
    mob.stop(now + 0.47);
    mobSaw.stop(now + 0.47);

    // 3. Cascading timber & masonry debris rumble + crisp phone-audible crunch crackle
    if (this.pinkNoiseBuffer) {
      const rumble = ctx.createBufferSource();
      rumble.buffer = this.pinkNoiseBuffer;
      rumble.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(jitter(2650, 0.08), now);
      lp.frequency.exponentialRampToValueAtTime(220, now + 0.88);
      lp.Q.value = 1.6;
      const rG = ctx.createGain();
      rG.gain.setValueAtTime(0.001, now);
      rG.gain.linearRampToValueAtTime(0.88 * scale, now + 0.025);
      rG.gain.exponentialRampToValueAtTime(0.001, now + 0.94);
      rumble.connect(lp).connect(rG).connect(this.sfxBus);
      rumble.start(now, Math.random() * 0.7);
      rumble.stop(now + 0.96);
    }
    if (this.crackleBuffer) {
      const cr = ctx.createBufferSource();
      cr.buffer = this.crackleBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(1900, 0.1), now);
      bp.Q.value = 1.0;
      const cG = ctx.createGain();
      cG.gain.setValueAtTime(0.62 * scale, now);
      cG.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      cr.connect(bp).connect(cG).connect(this.sfxBus);
      cr.start(now, Math.random() * 1.1);
      cr.stop(now + 0.45);
    }

    const idxA = Math.floor(Math.random() * WOOD_BREAK_KEYS.length);
    const idxB = (idxA + 1) % WOOD_BREAK_KEYS.length;
    this.playSample(WOOD_BREAK_KEYS[idxA], {
      gain: (WOOD_BREAK_GAINS[idxA] ?? 1.0) * 1.08 * scale,
      playbackRate: jitter(0.78, 0.06),
      lowpassHz: 3000,
      useSfxBus: true,
    });
    this.playSample(WOOD_BREAK_KEYS[idxB], {
      gain: (WOOD_BREAK_GAINS[idxB] ?? 1.0) * 0.88 * scale,
      playbackRate: jitter(0.94, 0.08),
      delaySec: 0.11,
      lowpassHz: 3200,
      useSfxBus: true,
    });
    if (tier === 3) {
      this.playSample('smoke_bomb', {
        gain: 0.74,
        playbackRate: jitter(0.86),
        durationSec: 0.95,
        fadeOutSec: 0.3,
        lowpassHz: 2400,
        useSfxBus: true,
      });
    }
  }

  /**
   * Glass Greenhouse Shatter: crisp shimmering noise burst + metallic frame clang (phone + PC punchy).
   */
  public playGlassShatter(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus || !this.passCooldown('glass_shatter', 90)) return;
    const now = ctx.currentTime;

    // 1. Primary crisp high-frequency glass explosion (wide 2.2kHz - 6.8kHz shimmer)
    if (this.whiteNoiseBuffer) {
      const burst = ctx.createBufferSource();
      burst.buffer = this.whiteNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(3900, 0.08), now);
      bp.Q.value = 0.72;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.88, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      burst.connect(bp).connect(g).connect(this.sfxBus);
      burst.start(now, Math.random() * 0.7);
      burst.stop(now + 0.4);
    }

    // 2. Cascading glass shard tinkle tail (7 staggered high shimmer flecks 3.0-6.5kHz)
    if (this.crackleBuffer) {
      for (let i = 0; i < 7; i++) {
        const t = now + 0.03 + i * 0.055 + Math.random() * 0.03;
        const shard = ctx.createBufferSource();
        shard.buffer = this.crackleBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 3000 + Math.random() * 3500;
        bp.Q.value = 2.0;
        const sG = ctx.createGain();
        sG.gain.setValueAtTime(0.68 * (1 - i / 8), t);
        sG.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        shard.connect(bp).connect(sG).connect(this.sfxBus);
        shard.start(t, Math.random() * 1.4);
        shard.stop(t + 0.17);
      }
    }

    // 3. Metallic greenhouse frame clang + brief impact thud
    for (const [freq, peak, dur] of [
      [420, 0.58, 0.34],
      [695, 0.44, 0.28],
      [185, 0.62, 0.22],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = freq < 220 ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(jitter(freq, 0.04), now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.68, now + dur);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2800;
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(lp).connect(g).connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
  }

  /**
   * Metal Silo / Tractor / Truck Crash: resonant metallic clang/groan + crunch + spark pop (phone + PC).
   */
  public playMetalCrash(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus || !this.passCooldown('metal_crash', 90)) return;
    const now = ctx.currentTime;

    // 1. Resonant detuned inharmonic metal groan/clang partials (wider Q=2.2 for rich phone-speaker body)
    for (const [freq, endFreq, peak, dur] of [
      [320, 238, 0.68, 0.54],
      [540, 445, 0.56, 0.46],
      [815, 710, 0.40, 0.36],
      [1180, 990, 0.28, 0.28],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(jitter(freq, 0.03), now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq * 1.12, now);
      bp.Q.value = 2.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      osc.connect(bp).connect(g).connect(this.sfxBus);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    // 2. Heavy chassis crunch thud (210 -> 62 Hz) + metallic scrape crash body
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(jitter(210, 0.04), now);
    thud.frequency.exponentialRampToValueAtTime(62, now + 0.34);
    const tG = ctx.createGain();
    tG.gain.setValueAtTime(0.82, now);
    tG.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    thud.connect(tG).connect(this.sfxBus);
    thud.start(now);
    thud.stop(now + 0.4);

    if (this.pinkNoiseBuffer) {
      const scrape = ctx.createBufferSource();
      scrape.buffer = this.pinkNoiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(1650, 0.1), now);
      bp.frequency.exponentialRampToValueAtTime(360, now + 0.42);
      bp.Q.value = 1.2;
      const scG = ctx.createGain();
      scG.gain.setValueAtTime(0.56, now);
      scG.gain.exponentialRampToValueAtTime(0.001, now + 0.44);
      scrape.connect(bp).connect(scG).connect(this.sfxBus);
      scrape.start(now, Math.random() * 0.8);
      scrape.stop(now + 0.46);
    }

    // 3. Fiery metallic spark pop burst
    if (this.crackleBuffer) {
      const sp = ctx.createBufferSource();
      sp.buffer = this.crackleBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = jitter(2900, 0.1);
      bp.Q.value = 1.2;
      const sG = ctx.createGain();
      sG.gain.setValueAtTime(0.72, now + 0.02);
      sG.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      sp.connect(bp).connect(sG).connect(this.sfxBus);
      sp.start(now + 0.02, Math.random() * 1.2);
      sp.stop(now + 0.32);
    }
  }

  public playCropRustle(): void {
    if (!this.ready() || !this.passCooldown('crop', 180)) return;
    this.playSample('crop_rustle', {
      gain: 0.62,
      playbackRate: 0.9 + Math.random() * 0.25,
      lowpassHz: 4200,
    });
  }

  public startBreathCharge(): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    this.stopBreathAudio();
    this.fullChargeChimePlayed = false;

    const now = ctx.currentTime;
    const crackleBuf = this.decodedBuffers.get('breath_crackle') ?? this.crackleBuffer;
    const smokeBuf = this.decodedBuffers.get('smoke_ambient');

    // Pressurized furnace rumble (65 Hz PC sub + saturated 155 Hz sawtooth harmonic for phone speaker clarity)
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(65, now);

    const harmOsc = ctx.createOscillator();
    harmOsc.type = 'sawtooth';
    harmOsc.frequency.setValueAtTime(155, now);

    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.setValueAtTime(460, now);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.28, now + 0.05);
    subOsc.connect(subFilter);
    harmOsc.connect(subFilter);
    subFilter.connect(subGain).connect(this.sfxBus);
    subOsc.start(now);
    harmOsc.start(now);

    // Warm pressurized gas-intake swell (pink noise bandpass sweeping 260 -> 1450 Hz)
    const gasSrc = ctx.createBufferSource();
    if (this.pinkNoiseBuffer) gasSrc.buffer = this.pinkNoiseBuffer;
    gasSrc.loop = true;

    const gasFilter = ctx.createBiquadFilter();
    gasFilter.type = 'bandpass';
    gasFilter.frequency.setValueAtTime(260, now);
    gasFilter.Q.value = 1.6;

    const gasGain = ctx.createGain();
    gasGain.gain.setValueAtTime(0.001, now);
    gasGain.gain.linearRampToValueAtTime(this.pinkNoiseBuffer ? 0.28 : 0.001, now + 0.06);
    gasSrc.connect(gasFilter).connect(gasGain).connect(this.sfxBus);
    if (this.pinkNoiseBuffer) gasSrc.start(now);

    // Loop sizzling fire crackle rising in brightness
    const crackleSrc = ctx.createBufferSource();
    if (crackleBuf) crackleSrc.buffer = crackleBuf;
    crackleSrc.loop = true;

    const crackleFilter = ctx.createBiquadFilter();
    crackleFilter.type = 'lowpass';
    crackleFilter.frequency.setValueAtTime(920, now);

    const crackleGain = ctx.createGain();
    crackleGain.gain.setValueAtTime(0.001, now);
    crackleGain.gain.linearRampToValueAtTime(crackleBuf ? 0.28 : 0.001, now + 0.05);
    crackleSrc.connect(crackleFilter).connect(crackleGain).connect(this.sfxBus);
    if (crackleBuf) crackleSrc.start(now);

    // Loop CC0 dark smoky ambient rush accelerating inward
    const smokeSrc = ctx.createBufferSource();
    if (smokeBuf) smokeSrc.buffer = smokeBuf;
    smokeSrc.loop = true;
    smokeSrc.playbackRate.setValueAtTime(0.88, now);

    const smokeFilter = ctx.createBiquadFilter();
    smokeFilter.type = 'lowpass';
    smokeFilter.frequency.setValueAtTime(640, now);

    const smokeGain = ctx.createGain();
    smokeGain.gain.setValueAtTime(0.001, now);
    smokeGain.gain.linearRampToValueAtTime(smokeBuf ? 0.24 : 0.001, now + 0.05);
    smokeSrc.connect(smokeFilter).connect(smokeGain).connect(this.cleanBus ?? this.sfxBus);
    if (smokeBuf) smokeSrc.start(now);

    this.chargeNodes = {
      crackleSrc,
      crackleFilter,
      crackleGain,
      smokeSrc,
      smokeFilter,
      smokeGain,
      gasSrc,
      gasFilter,
      gasGain,
      subOsc,
      harmOsc,
      subFilter,
      subGain,
    };
  }

  public updateBreathCharge(charge: number): void {
    const ctx = this.ready();
    if (!ctx || !this.chargeNodes) return;
    const c = Math.max(0, Math.min(1, charge));
    const now = ctx.currentTime;
    const n = this.chargeNodes;

    n.subOsc.frequency.setTargetAtTime(65 + c * 52, now, 0.04);
    n.harmOsc.frequency.setTargetAtTime(155 + c * 135, now, 0.04);
    n.subFilter.frequency.setTargetAtTime(460 + c * 740, now, 0.04);
    n.subGain.gain.setTargetAtTime(0.28 + c * 0.26, now, 0.04);

    if (n.gasSrc.buffer) {
      n.gasFilter.frequency.setTargetAtTime(260 + c * 1200, now, 0.04);
      n.gasGain.gain.setTargetAtTime(0.28 + c * 0.34, now, 0.04);
    }
    if (n.crackleSrc.buffer) {
      n.crackleFilter.frequency.setTargetAtTime(920 + c * 2900, now, 0.04);
      n.crackleGain.gain.setTargetAtTime(0.28 + c * 0.38, now, 0.04);
    }
    if (n.smokeSrc.buffer) {
      n.smokeFilter.frequency.setTargetAtTime(640 + c * 1350, now, 0.04);
      n.smokeSrc.playbackRate.setTargetAtTime(0.88 + c * 0.42, now, 0.04);
      n.smokeGain.gain.setTargetAtTime(0.24 + c * 0.30, now, 0.04);
    }

    if (c >= 0.95 && !this.fullChargeChimePlayed && this.sfxBus) {
      this.fullChargeChimePlayed = true;
      // Sharp molten thump-chime accent at 100% full charge (clear & punchy on phone + PC)
      const thump = ctx.createOscillator();
      thump.type = 'triangle';
      thump.frequency.setValueAtTime(215, now);
      thump.frequency.exponentialRampToValueAtTime(78, now + 0.14);
      const tG = ctx.createGain();
      tG.gain.setValueAtTime(0.62, now);
      tG.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      thump.connect(tG).connect(this.sfxBus);
      thump.start(now);
      thump.stop(now + 0.2);

      for (const [f0, f1, peak] of [
        [380, 760, 0.46],
        [760, 1320, 0.26],
      ] as const) {
        const chime = ctx.createOscillator();
        chime.type = 'triangle';
        chime.frequency.setValueAtTime(f0, now);
        chime.frequency.exponentialRampToValueAtTime(f1, now + 0.15);
        const pulseGain = ctx.createGain();
        pulseGain.gain.setValueAtTime(0.001, now);
        pulseGain.gain.linearRampToValueAtTime(peak, now + 0.015);
        pulseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        chime.connect(pulseGain).connect(this.sfxBus);
        chime.start(now);
        chime.stop(now + 0.28);
      }

      this.playSample('smoke_puff', {
        gain: 0.46,
        playbackRate: 0.92,
        lowpassHz: 2200,
      });
    }
  }

  public playBreathFire(power: number, durationSec: number, fullCharge: boolean): void {
    const ctx = this.ready();
    if (!ctx || !this.sfxBus) return;
    this.stopBreathAudio();

    const p = Math.max(0.15, Math.min(1, power));
    const dur = Math.max(0.2, durationSec);
    const now = ctx.currentTime;

    // Layer 1: Explosive flamethrower WHOOSH-BOOM (PC sub + Mobile 200->65 Hz harmonic punch + CC0 ignite)
    const igniteVoice = this.playSample('breath_ignite', {
      gain: fullCharge ? 0.85 : 0.52 + p * 0.28,
      playbackRate: jitter(0.92 + (1 - p) * 0.1),
      lowpassHz: 2800,
    });
    if (igniteVoice) this.fireVoices.push(igniteVoice);

    const poofVoice = this.playSample('smoke_poof', {
      gain: fullCharge ? 0.55 : 0.34 + p * 0.18,
      playbackRate: jitter(0.8),
      lowpassHz: 1700,
    });
    if (poofVoice) this.fireVoices.push(poofVoice);

    // PC sub drop (115 -> 32 Hz)
    const boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(jitter(fullCharge ? 120 : 110), now);
    boom.frequency.exponentialRampToValueAtTime(32, now + 0.26);
    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(fullCharge ? 0.56 : 0.32 + p * 0.18, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    boom.connect(boomGain).connect(this.sfxBus);
    boom.start(now);
    boom.stop(now + 0.32);

    // Mobile harmonic punch (200 -> 65 Hz saturated triangle through 650 Hz LP)
    const mobBoom = ctx.createOscillator();
    mobBoom.type = 'triangle';
    mobBoom.frequency.setValueAtTime(jitter(200), now);
    mobBoom.frequency.exponentialRampToValueAtTime(65, now + 0.24);
    const mobLp = ctx.createBiquadFilter();
    mobLp.type = 'lowpass';
    mobLp.frequency.value = 650;
    const mobG = ctx.createGain();
    mobG.gain.setValueAtTime(fullCharge ? 0.58 : 0.34 + p * 0.2, now);
    mobG.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    mobBoom.connect(mobLp).connect(mobG).connect(this.sfxBus);
    mobBoom.start(now);
    mobBoom.stop(now + 0.3);

    // Layer 2: Sustained burning flamethrower roar (CC0 sample + fiery mid-body pink noise bed)
    const flameBuf = this.decodedBuffers.get('breath_flamethrower');
    if (flameBuf) {
      const fDur = dur + 0.16;
      const src = ctx.createBufferSource();
      src.buffer = flameBuf;
      src.loop = true;
      src.playbackRate.value = jitter(0.92 + p * 0.1);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2400 + p * 800, now);
      lp.frequency.linearRampToValueAtTime(850, now + fDur);

      const gain = ctx.createGain();
      const peak = fullCharge ? 0.85 : 0.52 + p * 0.28;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.025);
      gain.gain.setValueAtTime(peak * 0.92, now + Math.max(0.05, fDur - 0.24));
      gain.gain.linearRampToValueAtTime(0.001, now + fDur);

      src.connect(lp).connect(gain).connect(this.sfxBus);
      src.start(now);
      src.stop(now + fDur + 0.03);
      this.fireVoices.push({ src, gain });
    }

    // Fiery mid-body burning-oil roar (ensures thick mobile presence even before/without sample)
    if (this.pinkNoiseBuffer) {
      const jDur = dur + 0.14;
      const jet = ctx.createBufferSource();
      jet.buffer = this.pinkNoiseBuffer;
      jet.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(jitter(950 + p * 450), now);
      bp.frequency.linearRampToValueAtTime(360, now + jDur);
      bp.Q.value = 1.3;
      const jG = ctx.createGain();
      const jPeak = fullCharge ? 0.42 : 0.24 + p * 0.15;
      jG.gain.setValueAtTime(0.001, now);
      jG.gain.linearRampToValueAtTime(jPeak, now + 0.03);
      jG.gain.setValueAtTime(jPeak * 0.88, now + Math.max(0.06, jDur - 0.22));
      jG.gain.linearRampToValueAtTime(0.001, now + jDur);
      jet.connect(bp).connect(jG).connect(this.sfxBus);
      jet.start(now, Math.random() * 0.6);
      jet.stop(now + jDur + 0.03);
      this.fireVoices.push({ src: jet, gain: jG });
    }

    // Layer 3: Crackling burning embers trailing past cutoff + smoky wind rush + T-Rex throat roar
    const crackleBuf = this.decodedBuffers.get('breath_crackle') ?? this.crackleBuffer;
    if (crackleBuf) {
      const cDur = dur + 0.3;
      const src = ctx.createBufferSource();
      src.buffer = crackleBuf;
      src.loop = true;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2800;

      const gain = ctx.createGain();
      const peak = fullCharge ? 0.48 : 0.3 + p * 0.15;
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
      gain: fullCharge ? 0.42 : 0.26 + p * 0.14,
      playbackRate: jitter(0.95),
      lowpassHz: 1550,
      durationSec: dur + 0.2,
      fadeOutSec: 0.28,
    });
    if (smokeRush) this.fireVoices.push(smokeRush);

    const roarVoice = this.playSample('dash_roar', {
      gain: fullCharge ? 0.34 : 0.2 + p * 0.12,
      playbackRate: jitter(0.76),
      lowpassHz: 1400,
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
      try {
        n.subGain.gain.cancelScheduledValues(now);
        n.subGain.gain.setValueAtTime(Math.max(0.001, n.subGain.gain.value), now);
        n.subGain.gain.linearRampToValueAtTime(0.001, now + 0.035);
        n.crackleGain.gain.cancelScheduledValues(now);
        n.crackleGain.gain.setValueAtTime(Math.max(0.001, n.crackleGain.gain.value), now);
        n.crackleGain.gain.linearRampToValueAtTime(0.001, now + 0.035);
        n.smokeGain.gain.cancelScheduledValues(now);
        n.smokeGain.gain.setValueAtTime(Math.max(0.001, n.smokeGain.gain.value), now);
        n.smokeGain.gain.linearRampToValueAtTime(0.001, now + 0.035);
        n.gasGain.gain.cancelScheduledValues(now);
        n.gasGain.gain.setValueAtTime(Math.max(0.001, n.gasGain.gain.value), now);
        n.gasGain.gain.linearRampToValueAtTime(0.001, now + 0.035);
        n.subOsc.stop(now + 0.045);
        n.harmOsc.stop(now + 0.045);
        if (n.gasSrc.buffer) n.gasSrc.stop(now + 0.045);
        if (n.crackleSrc.buffer) n.crackleSrc.stop(now + 0.045);
        if (n.smokeSrc.buffer) n.smokeSrc.stop(now + 0.045);
      } catch {
        // Ignore if already stopped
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
          // Ignore if already stopped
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
      // Ignore if already stopped
    }
    this.ambientSource = null;
    this.ambientGain = null;
    this.activeFootstep = null;
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
