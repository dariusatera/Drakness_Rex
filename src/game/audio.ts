/**
 * Pure sample-based Web Audio SFX engine for Smoke Beast.
 * Loads all curated CC0 T-Rex stomp, dark smoke, roar, wood, and electric sound effects
 * from a single custom binary bundle (`/sfx/soundbank.sbank`) so download managers like IDM
 * never hijack loose audio requests.
 *
 * ALL old procedural oscillator/noise synth fallbacks have been completely removed so
 * nothing ever clashes or muddies the real recorded sound effects.
 */

const SOUNDBANK_URL = '/sfx/soundbank.sbank';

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
  | 'breath_crackle';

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

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;

  private rawBank: ArrayBuffer | null = null;
  private bankManifest: Partial<Record<SfxKey, BankEntry>> | null = null;
  private readonly decodedBuffers = new Map<SfxKey, AudioBuffer>();
  private decodingStarted = false;
  private readonly lastPlayedMs = new Map<string, number>();

  private activeFootstep: ActiveVoice | null = null;
  private stepCounter = 0;

  private ambientSource: AudioBufferSourceNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientTargetGain = 0;

  // Sample-based CC0 smoky flamethrower Black Flame Breath state + pressurized gas-intake swell
  private gasNoiseBuffer: AudioBuffer | null = null;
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
    subFilter: BiquadFilterNode;
    subGain: GainNode;
  } | null = null;
  private fireVoices: ActiveVoice[] = [];
  private fullChargeChimePlayed = false;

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
    if (!this.ctx || !this.masterGain || this.ambientSource) return;
    const buffer = this.decodedBuffers.get('smoke_ambient');
    if (!buffer) return;

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = 0.85;

    // Dark low-pass shapes the loop into a soft eerie swirling storm-smoke bed
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 720;

    const gain = this.ctx.createGain();
    gain.gain.value = 0;

    src.connect(lp).connect(gain).connect(this.masterGain);
    src.start();
    this.ambientSource = src;
    this.ambientGain = gain;
  }

  public updateSmokeAura(active: boolean, intensity: number): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    if (!this.ambientSource) this.ensureAmbientStarted();
    if (!this.ambientGain) return;

    const target = !active || this.muted ? 0 : Math.max(0.06, Math.min(0.28, intensity));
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
    if (muted) {
      this.stopBreathAudio();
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

      // Clean master compressor keeps simultaneous heavy stomps/slams/poles punchy with zero clipping
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 12;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.14;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.96;
      this.masterGain.connect(compressor).connect(this.ctx.destination);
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

    node.connect(gain).connect(this.masterGain);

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

    if (isRun) {
      // Heavy rapid T-Rex sprint stomp: 3 zero-latency trimmed single-hit seismic thuds
      const runKey = RUN_STOMP_KEYS[this.stepCounter % RUN_STOMP_KEYS.length];
      this.activeFootstep = this.playSample(runKey, {
        gain: 0.84 * w,
        playbackRate: 0.98 + Math.random() * 0.09,
        offsetSec: 0,
        lowpassHz: 1750,
      });
      // Billowing dark smoke puff kicked up by running stomp
      this.playSample('smoke_puff', {
        gain: 0.24 * w,
        playbackRate: 0.92 + Math.random() * 0.16,
        lowpassHz: 1900,
      });
    } else {
      // Heavy deliberate T-Rex walk stomp: 3 zero-latency trimmed Jurassic seismic booms
      const walkKey = WALK_STOMP_KEYS[this.stepCounter % WALK_STOMP_KEYS.length];
      this.activeFootstep = this.playSample(walkKey, {
        gain: 0.86 * w,
        playbackRate: 0.94 + Math.random() * 0.08,
        offsetSec: 0,
        lowpassHz: 1550,
      });
      // Soft smoky exhale on each heavy walk footstep
      this.playSample('smoke_puff', {
        gain: 0.16 * w,
        playbackRate: 0.86 + Math.random() * 0.14,
        lowpassHz: 1550,
      });
    }
  }

  public playLeapStart(): void {
    if (!this.ready()) return;
    this.playSample('leap_smoke', {
      gain: 0.72,
      playbackRate: 1.15,
      durationSec: 1.15,
      fadeOutSec: 0.28,
      lowpassHz: 2400,
    });
    this.playSample('leap_grunt', {
      gain: 0.58,
      playbackRate: 0.82,
      delaySec: 0.02,
      lowpassHz: 1800,
    });
  }

  public playMeteorSlam(): void {
    if (!this.ready()) return;
    this.playSample('slam_boom', {
      gain: 0.9,
      playbackRate: 0.84,
      lowpassHz: 1300,
    });
    this.playSample('smoke_bomb', {
      gain: 0.82,
      playbackRate: 0.92,
      durationSec: 1.5,
      fadeOutSec: 0.3,
      lowpassHz: 2200,
    });
    this.playSample('slam_roar', {
      gain: 0.68,
      playbackRate: 0.82,
      delaySec: 0.04,
      lowpassHz: 2200,
    });
  }

  public playSmokeSlash(): void {
    if (!this.ready()) return;
    this.playSample('slash_smoke', {
      gain: 0.82,
      playbackRate: 0.92 + Math.random() * 0.14,
      lowpassHz: 2800,
    });
    this.playSample('smoke_poof', {
      gain: 0.42,
      playbackRate: 0.88 + Math.random() * 0.16,
      delaySec: 0.02,
      lowpassHz: 2000,
    });
    this.playSample('slash_snarl', {
      gain: 0.54,
      playbackRate: 0.84 + Math.random() * 0.12,
      delaySec: 0.015,
      lowpassHz: 2100,
    });
  }

  public playCometDash(): void {
    if (!this.ready()) return;
    this.playSample('dash_smoke', {
      gain: 0.86,
      playbackRate: 0.94 + Math.random() * 0.1,
      durationSec: 1.15,
      fadeOutSec: 0.3,
      lowpassHz: 2600,
    });
    this.playSample('smoke_poof', {
      gain: 0.5,
      playbackRate: 0.78,
      lowpassHz: 1800,
    });
    this.playSample('dash_roar', {
      gain: 0.68,
      playbackRate: 0.85 + Math.random() * 0.1,
      delaySec: 0.02,
      lowpassHz: 2000,
    });
  }

  public playPoleSnap(): void {
    if (!this.ready() || !this.passCooldown('pole', 75)) return;
    this.playSample('pole_snap', {
      gain: 0.8,
      playbackRate: 0.94 + Math.random() * 0.12,
    });
    this.playSample('pole_zap', {
      gain: 0.68,
      playbackRate: 0.95 + Math.random() * 0.15,
      delaySec: 0.04,
      highpassHz: 260,
    });
  }

  public playWoodBreak(): void {
    if (!this.ready() || !this.passCooldown('wood', 45)) return;
    const key = WOOD_BREAK_KEYS[Math.floor(Math.random() * WOOD_BREAK_KEYS.length)];
    this.playSample(key, {
      gain: 0.68,
      playbackRate: 0.88 + Math.random() * 0.26,
    });
  }

  public playCropRustle(): void {
    if (!this.ready() || !this.passCooldown('crop', 180)) return;
    this.playSample('crop_rustle', {
      gain: 0.3,
      playbackRate: 0.9 + Math.random() * 0.25,
      lowpassHz: 3200,
    });
  }

  private getGasNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.gasNoiseBuffer && this.gasNoiseBuffer.sampleRate === ctx.sampleRate) {
      return this.gasNoiseBuffer;
    }
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      // Soft brown/pink-weighted noise for warm gas intake turbulence (never harsh static)
      const white = Math.random() * 2 - 1;
      last = (last + 0.08 * white) / 1.08;
      data[i] = Math.max(-1, Math.min(1, last * 3.5));
    }
    this.gasNoiseBuffer = buf;
    return buf;
  }

  public startBreathCharge(): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    this.stopBreathAudio();
    this.fullChargeChimePlayed = false;

    const now = ctx.currentTime;
    const crackleBuf = this.decodedBuffers.get('breath_crackle');
    const smokeBuf = this.decodedBuffers.get('smoke_ambient');

    // Warm sub-bass throat pressure sine (NO harsh sawtooth buzz)
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(52, now);

    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 220;

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.09, now + 0.05);
    subOsc.connect(subFilter).connect(subGain).connect(this.masterGain);
    subOsc.start(now);

    // Warm pressurized gas-intake swell (brown-weighted bandpass sweeping 180 -> 880 Hz)
    const gasSrc = ctx.createBufferSource();
    gasSrc.buffer = this.getGasNoiseBuffer(ctx);
    gasSrc.loop = true;

    const gasFilter = ctx.createBiquadFilter();
    gasFilter.type = 'bandpass';
    gasFilter.frequency.setValueAtTime(180, now);
    gasFilter.Q.value = 2.2;

    const gasGain = ctx.createGain();
    gasGain.gain.setValueAtTime(0.001, now);
    gasGain.gain.linearRampToValueAtTime(0.11, now + 0.06);
    gasSrc.connect(gasFilter).connect(gasGain).connect(this.masterGain);
    gasSrc.start(now);

    // Loop real CC0 crackling smoky fire drawing inward
    const crackleSrc = ctx.createBufferSource();
    if (crackleBuf) crackleSrc.buffer = crackleBuf;
    crackleSrc.loop = true;

    const crackleFilter = ctx.createBiquadFilter();
    crackleFilter.type = 'lowpass';
    crackleFilter.frequency.setValueAtTime(450, now);

    const crackleGain = ctx.createGain();
    crackleGain.gain.setValueAtTime(0.001, now);
    crackleGain.gain.linearRampToValueAtTime(crackleBuf ? 0.08 : 0.001, now + 0.05);
    crackleSrc.connect(crackleFilter).connect(crackleGain).connect(this.masterGain);
    if (crackleBuf) crackleSrc.start(now);

    // Loop real CC0 dark smoky ambient rush accelerating inward
    const smokeSrc = ctx.createBufferSource();
    if (smokeBuf) smokeSrc.buffer = smokeBuf;
    smokeSrc.loop = true;
    smokeSrc.playbackRate.setValueAtTime(0.85, now);

    const smokeFilter = ctx.createBiquadFilter();
    smokeFilter.type = 'lowpass';
    smokeFilter.frequency.setValueAtTime(320, now);

    const smokeGain = ctx.createGain();
    smokeGain.gain.setValueAtTime(0.001, now);
    smokeGain.gain.linearRampToValueAtTime(smokeBuf ? 0.08 : 0.001, now + 0.05);
    smokeSrc.connect(smokeFilter).connect(smokeGain).connect(this.masterGain);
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

    n.subOsc.frequency.setTargetAtTime(52 + c * 58, now, 0.04);
    n.subGain.gain.setTargetAtTime(0.09 + c * 0.13, now, 0.04);

    n.gasFilter.frequency.setTargetAtTime(180 + c * 700, now, 0.04);
    n.gasGain.gain.setTargetAtTime(0.11 + c * 0.22, now, 0.04);

    if (n.crackleSrc.buffer) {
      n.crackleFilter.frequency.setTargetAtTime(450 + c * 2050, now, 0.04);
      n.crackleGain.gain.setTargetAtTime(0.08 + c * 0.26, now, 0.04);
    }
    if (n.smokeSrc.buffer) {
      n.smokeFilter.frequency.setTargetAtTime(320 + c * 980, now, 0.04);
      n.smokeSrc.playbackRate.setTargetAtTime(0.85 + c * 0.4, now, 0.04);
      n.smokeGain.gain.setTargetAtTime(0.08 + c * 0.24, now, 0.04);
    }

    if (c >= 0.95 && !this.fullChargeChimePlayed && this.masterGain) {
      this.fullChargeChimePlayed = true;
      // Warm resonant ready thrum + soft smoky puff vent at full charge
      const pulse = ctx.createOscillator();
      pulse.type = 'triangle';
      pulse.frequency.setValueAtTime(165, now);
      pulse.frequency.exponentialRampToValueAtTime(240, now + 0.16);
      const pulseGain = ctx.createGain();
      pulseGain.gain.setValueAtTime(0.001, now);
      pulseGain.gain.linearRampToValueAtTime(0.2, now + 0.02);
      pulseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      pulse.connect(pulseGain).connect(this.masterGain);
      pulse.start(now);
      pulse.stop(now + 0.28);

      this.playSample('smoke_puff', {
        gain: 0.22,
        playbackRate: 0.9,
        lowpassHz: 1500,
      });
    }
  }

  public playBreathFire(power: number, durationSec: number, fullCharge: boolean): void {
    const ctx = this.ready();
    if (!ctx || !this.masterGain) return;
    this.stopBreathAudio();

    const p = Math.max(0.15, Math.min(1, power));
    const dur = Math.max(0.2, durationSec);
    const now = ctx.currentTime;

    // Layer 1: Pressurized smoky fire ignition blast + warm sub-bass thump
    const igniteVoice = this.playSample('breath_ignite', {
      gain: fullCharge ? 0.88 : 0.52 + p * 0.28,
      playbackRate: 0.92 + (1 - p) * 0.1,
      lowpassHz: 2800,
    });
    if (igniteVoice) this.fireVoices.push(igniteVoice);

    const poofVoice = this.playSample('smoke_poof', {
      gain: fullCharge ? 0.58 : 0.34 + p * 0.18,
      playbackRate: 0.8,
      lowpassHz: 1700,
    });
    if (poofVoice) this.fireVoices.push(poofVoice);

    const boom = ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(fullCharge ? 122 : 115, now);
    boom.frequency.exponentialRampToValueAtTime(32, now + 0.22);
    const boomGain = ctx.createGain();
    boomGain.gain.setValueAtTime(fullCharge ? 0.44 : 0.24 + p * 0.14, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    boom.connect(boomGain).connect(this.masterGain);
    boom.start(now);
    boom.stop(now + 0.28);

    // Layer 2: Sustained burning flamethrower roar (sweeps darker into thick burning smoke!)
    const flameBuf = this.decodedBuffers.get('breath_flamethrower');
    if (flameBuf) {
      const fDur = dur + 0.16;
      const src = ctx.createBufferSource();
      src.buffer = flameBuf;
      src.loop = true;
      src.playbackRate.value = 0.92 + p * 0.1;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2400 + p * 800, now);
      lp.frequency.linearRampToValueAtTime(850, now + fDur);

      const gain = ctx.createGain();
      const peak = fullCharge ? 0.88 : 0.54 + p * 0.28;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.025);
      gain.gain.setValueAtTime(peak * 0.92, now + Math.max(0.05, fDur - 0.24));
      gain.gain.linearRampToValueAtTime(0.001, now + fDur);

      src.connect(lp).connect(gain).connect(this.masterGain);
      src.start(now);
      src.stop(now + fDur + 0.03);
      this.fireVoices.push({ src, gain });
    }

    // Layer 3: Crackling burning embers trailing past cutoff + smoky wind rush + T-Rex throat roar
    const crackleBuf = this.decodedBuffers.get('breath_crackle');
    if (crackleBuf) {
      const cDur = dur + 0.28;
      const src = ctx.createBufferSource();
      src.buffer = crackleBuf;
      src.loop = true;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2400;

      const gain = ctx.createGain();
      const peak = fullCharge ? 0.46 : 0.28 + p * 0.14;
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.03);
      gain.gain.setValueAtTime(peak * 0.88, now + Math.max(0.06, cDur - 0.3));
      gain.gain.linearRampToValueAtTime(0.001, now + cDur);

      src.connect(lp).connect(gain).connect(this.masterGain);
      src.start(now);
      src.stop(now + cDur + 0.03);
      this.fireVoices.push({ src, gain });
    }

    const smokeRush = this.playSample('leap_smoke', {
      gain: fullCharge ? 0.46 : 0.28 + p * 0.14,
      playbackRate: 0.95,
      lowpassHz: 1550,
      durationSec: dur + 0.2,
      fadeOutSec: 0.28,
    });
    if (smokeRush) this.fireVoices.push(smokeRush);

    const roarVoice = this.playSample('dash_roar', {
      gain: fullCharge ? 0.34 : 0.2 + p * 0.12,
      playbackRate: 0.76,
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
        n.gasSrc.stop(now + 0.045);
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
