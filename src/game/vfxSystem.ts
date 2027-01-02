import * as THREE from 'three';
import {
  ApplyForce,
  BatchedRenderer,
  Bezier,
  CircleEmitter,
  ColorOverLife,
  ConeEmitter,
  ConstantColor,
  ConstantValue,
  EmitterMode,
  FrameOverLife,
  Gradient,
  IntervalValue,
  LimitSpeedOverLife,
  Noise,
  ParticleSystem,
  PiecewiseBezier,
  PointEmitter,
  RenderMode,
  RotationOverLife,
  SizeOverLife,
  SphereEmitter,
  TurbulenceField,
  Vector3 as QVec3,
  Vector4 as QVec4,
} from 'three.quarks';
import {
  BlackFlameBeamUniforms,
  BlackFlameOrbUniforms,
  createBlackFlameBeamMaterial,
  createBlackFlameOrbMaterial,
  createCelErodingSmokeMaterial,
  createGroundFlameTongueMaterial,
  createPixelBlackFlameSheetTexture,
  createPixelBurstTexture,
  createPixelEmberDotTexture,
  createPixelFootprintTexture,
  createPixelMistTexture,
  createPixelScorchTexture,
  createPixelSmokeSheetTexture,
  createSmolderingCraterMaterial,
  GroundFlameUniforms,
  SmokeShaderUniforms,
  SmolderingCraterUniforms,
} from './shaders';
import type { MeteorFlightTelemetry } from './smokeMeteorForm';
import type { WingFlightTelemetry } from './smokeWingForm';
import {
  BEAST_BREATH_MAX_LENGTH,
  BEAST_BREATH_MIN_CHARGE,
  BEAST_BREATH_MIN_LENGTH,
  BEAST_WING_MELT_END,
  BeastState,
  METEOR_MELT_END,
  StructureMaterial,
} from './types';

export interface BeastAuraAnchors {
  neck: THREE.Vector3;
  chest: THREE.Vector3;
  spineMid: THREE.Vector3;
  spineBack: THREE.Vector3;
  tailBase: THREE.Vector3;
  tailMid: THREE.Vector3;
  tailTip: THREE.Vector3;
  belly: THREE.Vector3;
}

export interface AuraAnchorProvider {
  getAuraAnchorPositions(out: BeastAuraAnchors): boolean;
}

interface DebrisParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  vRot: number;
  scale: number;
  age: number;
  maxAge: number;
  gravity: number;
  color: THREE.Color;
  smokeTrail: boolean;
  trailTimer: number;
}

interface SmolderingPatch {
  group: THREE.Group;
  scorchMat: THREE.MeshBasicMaterial;
  baseOpacity: number;
  tongues: THREE.Group[];
  tongueBaseScales: number[];
  x: number;
  z: number;
  age: number;
  maxAge: number;
  smokeTimer: number;
}

interface BiteSnapFx {
  group: THREE.Group;
  upperJaw: THREE.Mesh;
  lowerJaw: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

interface SlashWave {
  group: THREE.Group;
  plumeSystem: ParticleSystem;
  erodeUniforms: SmokeShaderUniforms;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  age: number;
  maxAge: number;
  speed: number;
  burnTimer: number;
  burnRadiusMult: number;
}

interface GroundScar {
  group: THREE.Group;
  age: number;
  maxAge: number;
  materials?: THREE.MeshBasicMaterial[];
  baseOpacity?: number;
}

interface SmolderingCrater {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  uniforms: SmolderingCraterUniforms;
  x: number;
  z: number;
  age: number;
  maxAge: number;
  wispTimer: number;
  isStage2: boolean;
}

const MAX_DEBRIS_PARTICLES = 180;
const MAX_BUILDING_DEBRIS = 120;
const MAX_SCARS = 36;
const MAX_CHARGE_WISPS = 28;
const MAX_SLAM_VORTEX_PARTICLES = 32;
const MAX_FIRE_PATCHES = 30;
const MAX_METEOR_CRATERS = 3;

interface BuildingDebrisChunk {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  vRotX: number;
  vRotY: number;
  vRotZ: number;
  sx: number;
  sy: number;
  sz: number;
  age: number;
  maxAge: number;
  gravity: number;
  color: THREE.Color;
  smokeTrail: boolean;
  trailTimer: number;
}

interface SlamVortexParticle {
  active: boolean;
  angle: number;
  radius: number;
  height: number;
  age: number;
  maxAge: number;
  scale: number;
  spinSpeed: number;
}

interface ChargeWisp {
  active: boolean;
  startX: number;
  startY: number;
  startZ: number;
  age: number;
  maxAge: number;
  scale: number;
}

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();

const _anchors: BeastAuraAnchors = {
  neck: new THREE.Vector3(),
  chest: new THREE.Vector3(),
  spineMid: new THREE.Vector3(),
  spineBack: new THREE.Vector3(),
  tailBase: new THREE.Vector3(),
  tailMid: new THREE.Vector3(),
  tailTip: new THREE.Vector3(),
  belly: new THREE.Vector3(),
};

function makeLinearCurve(from: number, to: number): PiecewiseBezier {
  return new PiecewiseBezier([
    [new Bezier(from, from + (to - from) * 0.33, from + (to - from) * 0.66, to), 0],
  ]);
}

function makeSmokeSizeCurve(): PiecewiseBezier {
  // Swell fast into chunky cel-shaded puff, stay full while eroding into ink wisps
  return new PiecewiseBezier([
    [new Bezier(0.45, 1.05, 1.25, 1.15), 0],
    [new Bezier(1.15, 1.05, 0.88, 0.55), 0.55],
  ]);
}

/**
 * Stylized pixel-art cel-shaded VFX system powered by `three.quarks` (`BatchedRenderer`
 * + 4 dedicated `ParticleSystem` presets) and `three-custom-shader-material/vanilla`
 * eroding 3-tone charcoal-violet smoke shaders (`stegu/webgl-noise` 3D Simplex/FBM).
 *
 * Zero rigid spheres or vertical cone rows — all smoke billows, curls, and erodes into
 * ragged pixel-art ink wisps.
 */
export class VfxSystem {
  public readonly root = new THREE.Group();

  private readonly batchRenderer = new BatchedRenderer();
  private readonly smokeSheetTex: THREE.CanvasTexture;
  private readonly mistTex: THREE.CanvasTexture;
  private readonly burstTex: THREE.CanvasTexture;
  private readonly scorchTex: THREE.CanvasTexture;
  private readonly footprintTex: THREE.CanvasTexture;
  private readonly smokeSpriteMat: THREE.MeshBasicMaterial;
  private readonly mistSpriteMat: THREE.MeshBasicMaterial;
  private readonly flashSpriteMat: THREE.MeshBasicMaterial;
  private readonly dustSpriteMat: THREE.MeshBasicMaterial;

  // Persistent preset #1: Beast Aura & Wake emitters attached to live T-Rex bones
  private readonly auraSystems: Array<{
    key: keyof BeastAuraAnchors;
    system: ParticleSystem;
    backForce: ApplyForce;
    baseRate: number;
    dashRate: number;
    meteorRate: number;
    walkRate: number;
  }> = [];

  // Persistent preset #1b: Floating dark ink-smoke wisps trailing around the body & tail
  private readonly fleckSystem: ParticleSystem;
  private readonly fleckBackForce: ApplyForce;

  // Persistent preset #1c: Low-hanging translucent smoky ground mist pooling around legs/belly
  private readonly groundMistSystem: ParticleSystem;
  private readonly groundMistBackForce: ApplyForce;

  // Persistent preset #3: Comet Dash turbulent wake emitter
  private readonly cometWakeSystem: ParticleSystem;
  private readonly cometCoreSystem: ParticleSystem;

  // Persistent pooled Meteor Slam airborne smoky-fiery emitters & charge vortex (rate 0 when idle)
  private readonly meteorTrailSmokeSystem: ParticleSystem;
  private readonly meteorTrailEmberSystem: ParticleSystem;
  private readonly meteorTrailFlameSystem: ParticleSystem;
  private readonly wingtipSparkL: ParticleSystem;
  private readonly wingtipSparkR: ParticleSystem;
  private readonly wingWakeSmokeL: ParticleSystem;
  private readonly wingWakeSmokeR: ParticleSystem;
  private readonly wingWakeSmokeCenter: ParticleSystem;
  private readonly slamChargeSmokeSystem: ParticleSystem;
  private readonly slamVortexInstanced: THREE.InstancedMesh;
  private readonly slamVortexPool: SlamVortexParticle[] = [];
  private slamVortexCursor = 0;
  private slamVortexEmitTimer = 0;
  private readonly meteorCraters: SmolderingCrater[] = [];
  private readonly craterPlaneGeo: THREE.PlaneGeometry;
  private columnShredTimer = 0;

  // Black Flame Breath VFX resources
  private readonly blackFlameSheetTex: THREE.CanvasTexture;
  private readonly blackFlameSpriteMat: THREE.MeshBasicMaterial;
  private readonly breathEmberDotTex: THREE.CanvasTexture;
  private readonly breathEmberMat: THREE.MeshBasicMaterial;
  private readonly sparkSpriteMat: THREE.MeshBasicMaterial;
  private readonly breathChargeOrb: THREE.Mesh;
  private readonly breathOrbUniforms: BlackFlameOrbUniforms;
  private readonly chargeWispInstanced: THREE.InstancedMesh;
  private readonly chargeWisps: ChargeWisp[] = [];
  private chargeWispCursor = 0;
  private chargeWispEmitTimer = 0;
  private readonly breathBeamGroup = new THREE.Group();
  private readonly breathOuterUniforms: BlackFlameBeamUniforms;
  private readonly breathInnerUniforms: BlackFlameBeamUniforms;
  private readonly breathOuterMat: THREE.ShaderMaterial;
  private readonly breathInnerMat: THREE.ShaderMaterial;
  private readonly breathStreamSystem: ParticleSystem;
  private readonly breathSparkSystem: ParticleSystem;
  private readonly breathAshSystem: ParticleSystem;
  private readonly breathSmokeSystem: ParticleSystem;
  private readonly breathMistSystem: ParticleSystem;
  private readonly breathChargeSmokeSystem: ParticleSystem;
  private readonly breathStreamLimit: LimitSpeedOverLife;
  private readonly breathSparkLimit: LimitSpeedOverLife;
  private readonly breathAshLimit: LimitSpeedOverLife;
  private readonly breathSmokeLimit: LimitSpeedOverLife;
  private readonly breathMistLimit: LimitSpeedOverLife;
  private readonly breathStreamUpForce: ApplyForce;
  private readonly breathSmokeUpForce: ApplyForce;
  private lastBreathLimitScale = 1.0;
  private readonly groundFlameMat: THREE.ShaderMaterial;
  private readonly groundFlameUniforms: GroundFlameUniforms;
  private readonly groundFlameGeo: THREE.PlaneGeometry;
  private readonly scorchPatchGeo: THREE.PlaneGeometry;
  private readonly footprintGeo: THREE.PlaneGeometry;
  private readonly firePatches: SmolderingPatch[] = [];
  private readonly delayedFirePatches: Array<{
    x: number;
    z: number;
    power: number;
    burnRadiusMult: number;
    delay: number;
  }> = [];
  private readonly biteJawArcGeo: THREE.ShapeGeometry;
  private readonly biteSnapFxs: BiteSnapFx[] = [];
  private breathScorchEmitTimer = 0;
  private breathBurnSampleOffset = 0;
  private breathCropCharCooldown = 0;
  private grassIgniteWispCooldown = 0;
  private wingTier1BlastCooldown = 0;
  private onGroundBurnStamp:
    | ((x: number, z: number, radius: number, heat: number, char: number, incremental?: boolean) => void)
    | null = null;
  private isNonBurnableSurface: ((x: number, z: number) => boolean) | null = null;

  // Active one-shot systems tracked so reset() cleans them cleanly
  private readonly transientSystems = new Set<ParticleSystem>();

  // Pooled debris / wood / grass / electric spark cubes
  private readonly debrisPool: DebrisParticle[] = [];
  private readonly debrisInstanced: THREE.InstancedMesh;
  private debrisCursor = 0;

  // Strictly pooled tumbling building demolition chunks (planks, roof panels, glass shards, metal sheets — max 120)
  private readonly buildingDebrisPool: BuildingDebrisChunk[] = [];
  private readonly buildingDebrisInstanced: THREE.InstancedMesh;
  private buildingDebrisCursor = 0;

  // Active Smoke Slash waves & ground crack decals
  private readonly slashWaves: SlashWave[] = [];
  private readonly scars: GroundScar[] = [];
  private readonly crackMat: THREE.MeshBasicMaterial;
  private readonly clawGeo: THREE.BufferGeometry;
  private readonly slashErodeMatPool: Array<{
    material: THREE.Material;
    uniforms: SmokeShaderUniforms;
  }> = [];

  private elapsed = 0;
  private treeBurstCooldown = 0;
  private particleScale = 1.0;

  public setParticleQuality(mode: 'reduced' | 'full'): void {
    this.particleScale = mode === 'reduced' ? 0.5 : 1.0;
  }

  constructor() {
    this.root.add(this.batchRenderer);

    // Procedural crisp NearestFilter pixel-art 4x4 eroding cel-shaded smoke sprite sheet
    this.smokeSheetTex = createPixelSmokeSheetTexture();
    this.mistTex = createPixelMistTexture();
    this.burstTex = createPixelBurstTexture();
    this.scorchTex = createPixelScorchTexture();
    this.footprintTex = createPixelFootprintTexture();

    // Shared crisp cutout & translucent mist materials read by three.quarks SpriteBatch
    this.smokeSpriteMat = new THREE.MeshBasicMaterial({
      map: this.smokeSheetTex,
      alphaTest: 0.42,
      transparent: false,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    this.mistSpriteMat = new THREE.MeshBasicMaterial({
      map: this.mistTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.flashSpriteMat = new THREE.MeshBasicMaterial({
      map: this.burstTex,
      color: new THREE.Color().setRGB(1.9, 1.85, 1.25),
      alphaTest: 0.35,
      transparent: false,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.dustSpriteMat = new THREE.MeshBasicMaterial({
      map: this.burstTex,
      alphaTest: 0.35,
      transparent: false,
      depthWrite: true,
      side: THREE.DoubleSide,
    });

    this.crackMat = new THREE.MeshBasicMaterial({
      color: 0x130e1c,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    // Serrated swept smoke blade geometry for Smoke Slash cores (cel-shaded eroding CSM)
    const clawShape = new THREE.Shape();
    clawShape.moveTo(0, 0);
    clawShape.lineTo(0.28, 0.9);
    clawShape.lineTo(-0.08, 1.35);
    clawShape.lineTo(0.36, 1.95);
    clawShape.lineTo(0.15, 2.75);
    clawShape.lineTo(-0.34, 2.05);
    clawShape.lineTo(-0.14, 1.35);
    clawShape.lineTo(-0.38, 0.55);
    clawShape.closePath();
    this.clawGeo = new THREE.ExtrudeGeometry(clawShape, {
      depth: 0.34,
      bevelEnabled: false,
    });
    this.clawGeo.center();
    this.clawGeo.rotateX(Math.PI * 0.42);

    // Prebuild 4 CSM eroding materials for Smoke Slash wave cores (storm-black charcoal-violet)
    for (let i = 0; i < 4; i++) {
      this.slashErodeMatPool.push(
        createCelErodingSmokeMaterial({
          displacement: 0.14,
          speed: 2.8,
          erosion: 0.08,
          coreHex: '#110d1b',
          midHex: '#251e38',
          rimHex: '#42355c',
        }),
      );
    }

    // =========================================================================
    // PRESET 1: BEAST AURA & WAKE (lush billowing storm smoke hugging neck/back/tail)
    // =========================================================================
    const auraSpecs: Array<{
      key: keyof BeastAuraAnchors;
      size: [number, number];
      life: [number, number];
      radius: number;
      baseRate: number;
      walkRate: number;
      meteorRate: number;
      dashRate: number;
    }> = [
      { key: 'neck', size: [1.1, 1.75], life: [0.58, 0.95], radius: 0.32, baseRate: 14, walkRate: 28, meteorRate: 36, dashRate: 34 },
      { key: 'chest', size: [1.35, 2.15], life: [0.65, 1.08], radius: 0.42, baseRate: 16, walkRate: 32, meteorRate: 40, dashRate: 38 },
      { key: 'spineMid', size: [1.45, 2.25], life: [0.68, 1.12], radius: 0.45, baseRate: 17, walkRate: 34, meteorRate: 42, dashRate: 40 },
      { key: 'spineBack', size: [1.3, 2.05], life: [0.65, 1.08], radius: 0.38, baseRate: 15, walkRate: 30, meteorRate: 38, dashRate: 36 },
      { key: 'tailBase', size: [1.1, 1.75], life: [0.62, 1.02], radius: 0.3, baseRate: 13, walkRate: 26, meteorRate: 34, dashRate: 32 },
      { key: 'tailMid', size: [0.95, 1.55], life: [0.65, 1.08], radius: 0.24, baseRate: 13, walkRate: 26, meteorRate: 32, dashRate: 32 },
      { key: 'tailTip', size: [0.75, 1.3], life: [0.75, 1.28], radius: 0.18, baseRate: 15, walkRate: 32, meteorRate: 34, dashRate: 38 },
    ];

    for (const spec of auraSpecs) {
      const backForce = new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.2));
      const sys = new ParticleSystem({
        duration: 5,
        looping: true,
        worldSpace: true,
        emissionOverTime: new ConstantValue(spec.baseRate),
        shape: new SphereEmitter({ radius: spec.radius, thickness: 0.6 }),
        startLife: new IntervalValue(spec.life[0], spec.life[1]),
        startSpeed: new IntervalValue(0.28, 1.05),
        startSize: new IntervalValue(spec.size[0], spec.size[1]),
        startRotation: new IntervalValue(0, Math.PI * 2),
        // Neutral multiplier preserves deep soot-black charcoal-violet tones without violet brightening
        startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
        uTileCount: 4,
        vTileCount: 4,
        renderMode: RenderMode.BillBoard,
        material: this.smokeSpriteMat,
        behaviors: [
          new SizeOverLife(makeSmokeSizeCurve()),
          new FrameOverLife(makeLinearCurve(0, 15.9)),
          new ColorOverLife(
            new Gradient(
              [
                [new QVec3(1.02, 1.0, 1.05), 0],
                [new QVec3(0.9, 0.88, 0.94), 0.52],
                [new QVec3(0.7, 0.66, 0.76), 1],
              ],
              [
                [1, 0],
                [1, 1],
              ],
            ),
          ),
          new RotationOverLife(new IntervalValue(-1.6, 1.6)),
          new Noise(
            new ConstantValue(0.62),
            new ConstantValue(1.05),
            new ConstantValue(0.72),
          ),
          backForce,
        ],
      });
      this.root.add(sys.emitter);
      this.batchRenderer.addSystem(sys);
      this.auraSystems.push({
        key: spec.key,
        system: sys,
        backForce,
        baseRate: spec.baseRate,
        walkRate: spec.walkRate,
        meteorRate: spec.meteorRate,
        dashRate: spec.dashRate,
      });
    }

    // Trailing swirling dark ink-smoke wisps shedding around body & behind the tail
    this.fleckBackForce = new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.0));
    this.fleckSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(18),
      shape: new SphereEmitter({ radius: 1.35, thickness: 0.9 }),
      startLife: new IntervalValue(0.75, 1.38),
      startSpeed: new IntervalValue(0.45, 1.85),
      startSize: new IntervalValue(0.48, 0.96),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(0.96, 0.94, 0.98, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.0, 0.35)),
        new FrameOverLife(makeLinearCurve(9, 15.9)),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.98, 1.02), 0],
              [new QVec3(0.75, 0.72, 0.8), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new RotationOverLife(new IntervalValue(-3.2, 3.2)),
        new Noise(
          new ConstantValue(0.55),
          new ConstantValue(1.1),
          new ConstantValue(0.8),
        ),
        this.fleckBackForce,
      ],
    });
    this.root.add(this.fleckSystem.emitter);
    this.batchRenderer.addSystem(this.fleckSystem);

    // Low-hanging translucent smoky ground mist pooling under the belly, legs, and wake
    this.groundMistBackForce = new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(1.3));
    this.groundMistSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(12),
      shape: new SphereEmitter({ radius: 1.45, thickness: 0.85 }),
      startLife: new IntervalValue(0.85, 1.45),
      startSpeed: new IntervalValue(0.4, 1.4),
      startSize: new IntervalValue(2.2, 3.6),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.mistSpriteMat,
      behaviors: [
        new SizeOverLife(
          new PiecewiseBezier([
            [new Bezier(0.65, 1.05, 1.22, 1.25), 0],
            [new Bezier(1.25, 1.32, 1.4, 1.45), 0.5],
          ]),
        ),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.98, 1.04), 0],
              [new QVec3(0.85, 0.82, 0.9), 1],
            ],
            [
              [0, 0],
              [0.85, 0.18],
              [0.55, 0.65],
              [0, 1],
            ],
          ),
        ),
        new RotationOverLife(new IntervalValue(-0.9, 0.9)),
        new Noise(
          new ConstantValue(0.35),
          new ConstantValue(0.65),
          new ConstantValue(0.5),
        ),
        this.groundMistBackForce,
      ],
    });
    this.root.add(this.groundMistSystem.emitter);
    this.batchRenderer.addSystem(this.groundMistSystem);

    // =========================================================================
    // PRESET 3: COMET DASH TRAIL (dense roaring storm-smoke wake, NO cones!)
    // =========================================================================
    this.cometWakeSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new SphereEmitter({ radius: 0.95, thickness: 0.78 }),
      startLife: new IntervalValue(0.62, 1.22),
      startSpeed: new IntervalValue(1.4, 4.2),
      startSize: new IntervalValue(1.75, 2.95),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(0, 15.9)),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.02, 1.0, 1.05), 0],
              [new QVec3(0.9, 0.88, 0.94), 0.55],
              [new QVec3(0.7, 0.66, 0.76), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new RotationOverLife(new IntervalValue(-3.0, 3.0)),
        new Noise(
          new ConstantValue(0.6),
          new ConstantValue(2.2),
          new ConstantValue(1.0),
        ),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.8)),
      ],
    });
    this.root.add(this.cometWakeSystem.emitter);
    this.batchRenderer.addSystem(this.cometWakeSystem);

    // Dense roaring shroud wrapping shoulders & neck during Comet Dash (eyes stay clear at snout)
    this.cometCoreSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new SphereEmitter({ radius: 0.72, thickness: 0.8 }),
      startLife: new IntervalValue(0.28, 0.52),
      startSpeed: new IntervalValue(1.8, 4.4),
      startSize: new IntervalValue(1.5, 2.4),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(1, 15.9)),
        new RotationOverLife(new IntervalValue(-4.0, 4.0)),
        new Noise(
          new ConstantValue(0.75),
          new ConstantValue(2.0),
          new ConstantValue(0.85),
        ),
      ],
    });
    this.root.add(this.cometCoreSystem.emitter);
    this.batchRenderer.addSystem(this.cometCoreSystem);

    // =========================================================================
    // BLACK FLAME BREATH VFX (mouth orb, inward wisps, tapered beam, short stream)
    // =========================================================================
    this.blackFlameSheetTex = createPixelBlackFlameSheetTexture();
    this.blackFlameSpriteMat = new THREE.MeshBasicMaterial({
      map: this.blackFlameSheetTex,
      alphaTest: 0.42,
      transparent: false,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    this.breathEmberDotTex = createPixelEmberDotTexture();
    this.breathEmberMat = new THREE.MeshBasicMaterial({
      map: this.breathEmberDotTex,
      color: new THREE.Color().setRGB(1.85, 1.62, 1.25),
      alphaTest: 0.4,
      transparent: false,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.sparkSpriteMat = new THREE.MeshBasicMaterial({
      map: this.burstTex,
      color: new THREE.Color().setRGB(1.9, 1.68, 1.22),
      alphaTest: 0.35,
      transparent: false,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });

    // Charge orb inside open jaws
    const orbBundle = createBlackFlameOrbMaterial();
    this.breathOrbUniforms = orbBundle.uniforms;
    this.breathChargeOrb = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.55, 2),
      orbBundle.material,
    );
    this.breathChargeOrb.frustumCulled = false;
    this.breathChargeOrb.visible = false;
    this.root.add(this.breathChargeOrb);

    // Strictly bounded pool of 28 inward-sucking charge wisps/embers
    const wispGeo = new THREE.OctahedronGeometry(0.18, 0);
    const wispMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.chargeWispInstanced = new THREE.InstancedMesh(wispGeo, wispMat, MAX_CHARGE_WISPS);
    this.chargeWispInstanced.frustumCulled = false;
    this.chargeWispInstanced.visible = false;
    this.root.add(this.chargeWispInstanced);
    const wispColors = [
      new THREE.Color('#0a0710'),
      new THREE.Color('#584a70'),
      new THREE.Color().setRGB(1.85, 1.5, 0.32),
    ];
    for (let i = 0; i < MAX_CHARGE_WISPS; i++) {
      this.chargeWisps.push({
        active: false,
        startX: 0,
        startY: 0,
        startZ: 0,
        age: 0,
        maxAge: 0.25,
        scale: 1,
      });
      _mat4.makeScale(0, 0, 0);
      this.chargeWispInstanced.setMatrixAt(i, _mat4);
      this.chargeWispInstanced.setColorAt(i, wispColors[i % wispColors.length]);
    }
    if (this.chargeWispInstanced.instanceColor) {
      this.chargeWispInstanced.instanceColor.needsUpdate = true;
    }

    // Layer 1 — Short high-pressure ignition nozzle jet (first 30-35% of range only)
    const outerGeo = new THREE.CylinderGeometry(1.15, 0.24, 1.0, 16, 18, true);
    outerGeo.translate(0, 0.5, 0);
    outerGeo.rotateX(Math.PI / 2);
    const outerBundle = createBlackFlameBeamMaterial(false);
    this.breathOuterMat = outerBundle.material;
    this.breathOuterUniforms = outerBundle.uniforms;
    const outerBeam = new THREE.Mesh(outerGeo, this.breathOuterMat);
    outerBeam.frustumCulled = false;
    this.breathBeamGroup.add(outerBeam);

    const innerGeo = new THREE.CylinderGeometry(0.62, 0.14, 0.72, 12, 12, true);
    innerGeo.translate(0, 0.36, 0);
    innerGeo.rotateX(Math.PI / 2);
    const innerBundle = createBlackFlameBeamMaterial(true);
    this.breathInnerMat = innerBundle.material;
    this.breathInnerUniforms = innerBundle.uniforms;
    const innerBeam = new THREE.Mesh(innerGeo, this.breathInnerMat);
    innerBeam.frustumCulled = false;
    this.breathBeamGroup.add(innerBeam);

    this.breathBeamGroup.visible = false;
    this.root.add(this.breathBeamGroup);

    // Layer 3 shared ground flame tongue material & plane geometries (pooled across all skills)
    const gfBundle = createGroundFlameTongueMaterial();
    this.groundFlameMat = gfBundle.material;
    this.groundFlameUniforms = gfBundle.uniforms;
    this.groundFlameGeo = new THREE.PlaneGeometry(0.68, 1.05);
    this.groundFlameGeo.translate(0, 0.525, 0);
    this.scorchPatchGeo = new THREE.PlaneGeometry(1, 1);
    this.scorchPatchGeo.rotateX(-Math.PI / 2);
    this.footprintGeo = new THREE.PlaneGeometry(1, 1);

    // Crisp pixel-art curved fang-arc geometry for Ferocious Bite jaw-snap glint
    const jawShape = new THREE.Shape();
    jawShape.moveTo(-1.15, 0.0);
    jawShape.lineTo(-0.78, 0.34);
    jawShape.lineTo(-0.55, 0.08);
    jawShape.lineTo(-0.24, 0.42);
    jawShape.lineTo(0.0, 0.12);
    jawShape.lineTo(0.24, 0.42);
    jawShape.lineTo(0.55, 0.08);
    jawShape.lineTo(0.78, 0.34);
    jawShape.lineTo(1.15, 0.0);
    jawShape.lineTo(0.86, 0.52);
    jawShape.lineTo(0.32, 0.72);
    jawShape.lineTo(-0.32, 0.72);
    jawShape.lineTo(-0.86, 0.52);
    jawShape.closePath();
    this.biteJawArcGeo = new THREE.ShapeGeometry(jawShape);

    // Layer 2 — Main Rolling Billowing 3-Tone Dark Smoke Plumes (6x6 = 36-frame FBM boil, tight mouth fire -> towering dark smoke -> ink shreds)
    this.breathStreamLimit = new LimitSpeedOverLife(makeLinearCurve(4.4, 1.0), 0.14);
    this.breathStreamUpForce = new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(7.2));
    this.breathStreamSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new ConeEmitter({ radius: 0.24, angle: 0.26, thickness: 0.85 }),
      startLife: new IntervalValue(0.62, 0.90),
      startSpeed: new IntervalValue(18, 26),
      startSize: new IntervalValue(1.60, 2.75),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1, 1, 1, 1)),
      uTileCount: 6,
      vTileCount: 6,
      renderMode: RenderMode.BillBoard,
      material: this.blackFlameSpriteMat,
      behaviors: [
        new SizeOverLife(
          new PiecewiseBezier([
            [new Bezier(0.38, 1.02, 1.56, 1.82), 0],
            [new Bezier(1.82, 1.88, 1.72, 1.32), 0.55],
          ]),
        ),
        new FrameOverLife(makeLinearCurve(0, 35.9)),
        new RotationOverLife(new IntervalValue(-2.6, 2.6)),
        this.breathStreamLimit,
        new Noise(new ConstantValue(0.55), new ConstantValue(1.9), new ConstantValue(0.9)),
        new TurbulenceField(
          new QVec3(1.35, 1.35, 1.35),
          2,
          new QVec3(0.9, 1.15, 0.9),
          new QVec3(0.45, 0.6, 0.45),
        ),
        this.breathStreamUpForce,
      ],
    });
    this.root.add(this.breathStreamSystem.emitter);
    this.batchRenderer.addSystem(this.breathStreamSystem);

    // Layer 4a — Subtle understated fiery ember specks (1-3px, #ffb82e -> #ff6a00) drifting inside lower/inner smoke crevices
    this.breathSparkLimit = new LimitSpeedOverLife(makeLinearCurve(3.2, 1.0), 0.14);
    this.breathSparkSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new ConeEmitter({ radius: 0.22, angle: 0.24, thickness: 0.85 }),
      startLife: new IntervalValue(0.38, 0.72),
      startSpeed: new IntervalValue(14, 24),
      startSize: new IntervalValue(0.11, 0.22),
      startColor: new ConstantColor(new QVec4(1.0, 0.76, 0.22, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.breathEmberMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.0, 0.22)),
        this.breathSparkLimit,
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.722, 0.180), 0],     // #ffb82e warm amber ember
              [new QVec3(1.0, 0.416, 0.0), 0.45],    // #ff6a00 glowing orange ember
              [new QVec3(0.72, 0.20, 0.04), 0.80],   // cooling red-amber coal
              [new QVec3(0.16, 0.12, 0.24), 1],      // #28203d dark ash
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new Noise(new ConstantValue(0.38), new ConstantValue(1.4), new ConstantValue(0.7)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.2)),
      ],
    });
    this.root.add(this.breathSparkSystem.emitter);
    this.batchRenderer.addSystem(this.breathSparkSystem);

    // Layer 4b — Tiny dark charcoal ink flecks (#140f1d / #28203d) drifting upward around outer plumes
    this.breathAshLimit = new LimitSpeedOverLife(makeLinearCurve(2.4, 0.7), 0.15);
    this.breathAshSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new ConeEmitter({ radius: 0.34, angle: 0.34, thickness: 0.9 }),
      startLife: new IntervalValue(0.55, 0.95),
      startSpeed: new IntervalValue(11, 21),
      startSize: new IntervalValue(0.11, 0.24),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(0.11, 0.09, 0.17, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.breathEmberMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.0, 0.25)),
        this.breathAshLimit,
        new RotationOverLife(new IntervalValue(-4.5, 4.5)),
        new Noise(new ConstantValue(0.45), new ConstantValue(1.5), new ConstantValue(0.8)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(4.2)),
      ],
    });
    this.root.add(this.breathAshSystem.emitter);
    this.batchRenderer.addSystem(this.breathAshSystem);

    // Secondary outer billowing 3-tone dark smoke clouds (starts at frame 8 -> 100% pure lush cel-shaded dark smoke!)
    this.breathSmokeLimit = new LimitSpeedOverLife(makeLinearCurve(3.6, 0.9), 0.16);
    this.breathSmokeUpForce = new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(7.6));
    this.breathSmokeSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new ConeEmitter({ radius: 0.42, angle: 0.34, thickness: 0.88 }),
      startLife: new IntervalValue(0.58, 0.95),
      startSpeed: new IntervalValue(11, 21),
      startSize: new IntervalValue(2.0, 3.45),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 1.0, 1.0, 1)),
      uTileCount: 6,
      vTileCount: 6,
      renderMode: RenderMode.BillBoard,
      material: this.blackFlameSpriteMat,
      behaviors: [
        new SizeOverLife(
          new PiecewiseBezier([
            [new Bezier(0.48, 1.12, 1.54, 1.72), 0],
            [new Bezier(1.72, 1.78, 1.58, 1.12), 0.55],
          ]),
        ),
        new FrameOverLife(makeLinearCurve(8, 35.9)),
        new RotationOverLife(new IntervalValue(-2.4, 2.4)),
        this.breathSmokeLimit,
        new Noise(new ConstantValue(0.6), new ConstantValue(2.0), new ConstantValue(0.95)),
        new TurbulenceField(
          new QVec3(1.45, 1.45, 1.45),
          2,
          new QVec3(0.95, 1.2, 0.95),
          new QVec3(0.5, 0.65, 0.5),
        ),
        this.breathSmokeUpForce,
      ],
    });
    this.root.add(this.breathSmokeSystem.emitter);
    this.batchRenderer.addSystem(this.breathSmokeSystem);

    // Subtle translucent smoky haze depth around the jet (kept restrained so it never clouds the screen)
    this.breathMistLimit = new LimitSpeedOverLife(makeLinearCurve(2.2, 1.0), 0.14);
    this.breathMistSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new ConeEmitter({ radius: 0.44, angle: 0.4, thickness: 0.88 }),
      startLife: new IntervalValue(0.48, 0.78),
      startSpeed: new IntervalValue(10, 18),
      startSize: new IntervalValue(2.4, 3.9),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.mistSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(0.65, 1.4)),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.98, 1.04), 0],
              [new QVec3(0.82, 0.78, 0.88), 1],
            ],
            [
              [0, 0],
              [0.68, 0.18],
              [0.35, 0.65],
              [0, 1],
            ],
          ),
        ),
        this.breathMistLimit,
        new Noise(new ConstantValue(0.45), new ConstantValue(1.2), new ConstantValue(0.7)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.8)),
      ],
    });
    this.root.add(this.breathMistSystem.emitter);
    this.batchRenderer.addSystem(this.breathMistSystem);

    // Steaming dark smoke boiling off the jaws while charging Black Flame
    this.breathChargeSmokeSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new SphereEmitter({ radius: 0.36, thickness: 0.85 }),
      startLife: new IntervalValue(0.4, 0.68),
      startSpeed: new IntervalValue(0.7, 2.1),
      startSize: new IntervalValue(1.15, 1.95),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(0, 15.9)),
        new RotationOverLife(new IntervalValue(-2.2, 2.2)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.8)),
      ],
    });
    this.root.add(this.breathChargeSmokeSystem.emitter);
    this.batchRenderer.addSystem(this.breathChargeSmokeSystem);

    // =========================================================================
    // POOLED METEOR SLAM FLIGHT TRAIL EMITTERS (dense billowing smoke + blazing embers/flames)
    // =========================================================================
    this.meteorTrailSmokeSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new SphereEmitter({ radius: 0.95, thickness: 0.85 }),
      startLife: new IntervalValue(0.38, 0.65),
      startSpeed: new IntervalValue(1.2, 3.8),
      startSize: new IntervalValue(0.82, 1.52),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.05, 0.25)),
        new FrameOverLife(makeLinearCurve(6, 15.9)),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.04, 0.98, 1.04), 0],
              [new QVec3(0.92, 0.88, 0.95), 0.48],
              [new QVec3(0.72, 0.68, 0.78), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new RotationOverLife(new IntervalValue(-3.0, 3.0)),
        new LimitSpeedOverLife(makeLinearCurve(1.4, 0.8), 0.16),
        new Noise(new ConstantValue(0.65), new ConstantValue(2.1), new ConstantValue(0.95)),
        new TurbulenceField(
          new QVec3(1.35, 1.35, 1.35),
          2,
          new QVec3(0.8, 1.0, 0.8),
          new QVec3(0.45, 0.55, 0.45),
        ),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(4.4)),
      ],
    });
    this.root.add(this.meteorTrailSmokeSystem.emitter);
    this.batchRenderer.addSystem(this.meteorTrailSmokeSystem);

    this.meteorTrailEmberSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new SphereEmitter({ radius: 0.85, thickness: 0.9 }),
      startLife: new IntervalValue(0.32, 0.65),
      startSpeed: new IntervalValue(2.8, 8.2),
      startSize: new IntervalValue(0.28, 0.62),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.92, 0.65, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.sparkSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.0, 0.14)),
        new LimitSpeedOverLife(makeLinearCurve(2.2, 0.9), 0.16),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.95, 0.69), 0],
              [new QVec3(1.0, 0.72, 0.18), 0.4],
              [new QVec3(1.0, 0.35, 0.0), 0.82],
              [new QVec3(0.42, 0.16, 0.06), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new Noise(new ConstantValue(0.55), new ConstantValue(1.9), new ConstantValue(0.85)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(5.2)),
      ],
    });
    this.root.add(this.meteorTrailEmberSystem.emitter);
    this.batchRenderer.addSystem(this.meteorTrailEmberSystem);

    this.meteorTrailFlameSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new SphereEmitter({ radius: 0.68, thickness: 0.82 }),
      startLife: new IntervalValue(0.24, 0.44),
      startSpeed: new IntervalValue(1.8, 5.4),
      startSize: new IntervalValue(1.35, 2.35),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.82, 0.46, 1)),
      uTileCount: 6,
      vTileCount: 6,
      renderMode: RenderMode.BillBoard,
      material: this.blackFlameSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(0.85, 1.35)),
        new FrameOverLife(makeLinearCurve(0, 25.5)),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.88, 0.48), 0],
              [new QVec3(1.0, 0.52, 0.16), 0.5],
              [new QVec3(0.65, 0.48, 0.56), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new RotationOverLife(new IntervalValue(-3.6, 3.6)),
        new LimitSpeedOverLife(makeLinearCurve(1.8, 0.8), 0.18),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(4.6)),
      ],
    });
    this.root.add(this.meteorTrailFlameSystem.emitter);
    this.batchRenderer.addSystem(this.meteorTrailFlameSystem);

    // Pooled Shadow-Wing Skim wingtip blazing ember streams (understated crisp sparks — rate 0 when idle!)
    const makeWingtipSparkSystem = () => {
      const sys = new ParticleSystem({
        duration: 5,
        looping: true,
        worldSpace: true,
        emissionOverTime: new ConstantValue(0),
        shape: new SphereEmitter({ radius: 0.28, thickness: 0.85 }),
        startLife: new IntervalValue(0.22, 0.44),
        startSpeed: new IntervalValue(2.2, 5.8),
        startSize: new IntervalValue(0.16, 0.34),
        startRotation: new IntervalValue(0, Math.PI * 2),
        startColor: new ConstantColor(new QVec4(1.0, 0.84, 0.36, 1)),
        renderMode: RenderMode.BillBoard,
        material: this.breathEmberMat,
        behaviors: [
          new SizeOverLife(makeLinearCurve(1.0, 0.14)),
          new LimitSpeedOverLife(makeLinearCurve(2.2, 0.9), 0.18),
          new ColorOverLife(
            new Gradient(
              [
                [new QVec3(1.0, 0.88, 0.38), 0],
                [new QVec3(1.0, 0.56, 0.12), 0.45],
                [new QVec3(0.85, 0.26, 0.04), 0.82],
                [new QVec3(0.16, 0.12, 0.24), 1],
              ],
              [
                [1, 0],
                [1, 1],
              ],
            ),
          ),
          new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.4)),
        ],
      });
      this.root.add(sys.emitter);
      this.batchRenderer.addSystem(sys);
      return sys;
    };
    this.wingtipSparkL = makeWingtipSparkSystem();
    this.wingtipSparkR = makeWingtipSparkSystem();

    // 3 Pooled Shadow-Wing Skim Billowing Dark Smoke Wake Emitters (Left Wingtip, Right Wingtip, Central Wake)
    // Leaves a dramatic lingering wall of rolling 3-tone black-violet smoke eroding into pixel ink flecks!
    const makeWingWakeSmokeSystem = (isCenter: boolean) => {
      const sys = new ParticleSystem({
        duration: 5,
        looping: true,
        worldSpace: true,
        emissionOverTime: new ConstantValue(0),
        shape: new SphereEmitter({ radius: isCenter ? 0.95 : 0.58, thickness: 0.85 }),
        startLife: new IntervalValue(isCenter ? 0.62 : 0.52, isCenter ? 1.02 : 0.88),
        startSpeed: new IntervalValue(1.4, isCenter ? 4.4 : 3.6),
        startSize: new IntervalValue(isCenter ? 2.15 : 1.55, isCenter ? 3.55 : 2.65),
        startRotation: new IntervalValue(0, Math.PI * 2),
        startColor: new ConstantColor(new QVec4(1.0, 1.0, 1.0, 1)),
        uTileCount: 6,
        vTileCount: 6,
        renderMode: RenderMode.BillBoard,
        material: this.blackFlameSpriteMat,
        behaviors: [
          new SizeOverLife(
            new PiecewiseBezier([
              [new Bezier(0.46, 1.12, 1.58, 1.76), 0],
              [new Bezier(1.76, 1.82, 1.62, 1.14), 0.55],
            ]),
          ),
          // Start at frame 8 -> 100% pure lush 3-tone dark cel-shaded smoke eroding cleanly into ink shreds!
          new FrameOverLife(makeLinearCurve(8, 35.9)),
          new RotationOverLife(new IntervalValue(-2.8, 2.8)),
          new LimitSpeedOverLife(makeLinearCurve(2.2, 0.8), 0.16),
          new Noise(new ConstantValue(0.65), new ConstantValue(2.1), new ConstantValue(0.95)),
          new TurbulenceField(
            new QVec3(1.4, 1.4, 1.4),
            2,
            new QVec3(0.9, 1.15, 0.9),
            new QVec3(0.45, 0.6, 0.45),
          ),
          new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(isCenter ? 5.6 : 4.8)),
        ],
      });
      this.root.add(sys.emitter);
      this.batchRenderer.addSystem(sys);
      return sys;
    };
    this.wingWakeSmokeL = makeWingWakeSmokeSystem(false);
    this.wingWakeSmokeR = makeWingWakeSmokeSystem(false);
    this.wingWakeSmokeCenter = makeWingWakeSmokeSystem(true);

    // Shared plane geometry for pooled smoldering molten craters (max 3 active)
    this.craterPlaneGeo = new THREE.PlaneGeometry(10.0, 10.0);
    this.craterPlaneGeo.rotateX(-Math.PI / 2);

    // Pooled Meteor Charge ground vortex: dark smoke wisps circling feet + inward-sucking orange-gold sparks
    this.slamChargeSmokeSystem = new ParticleSystem({
      duration: 5,
      looping: true,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      shape: new CircleEmitter({ radius: 3.1, thickness: 0.45, mode: EmitterMode.Random }),
      startLife: new IntervalValue(0.38, 0.64),
      startSpeed: new IntervalValue(-5.5, -2.5),
      startSize: new IntervalValue(1.15, 1.95),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(2, 15.9)),
        new RotationOverLife(new IntervalValue(-3.4, 3.4)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.4)),
      ],
    });
    this.slamChargeSmokeSystem.emitter.rotation.x = -Math.PI / 2;
    this.root.add(this.slamChargeSmokeSystem.emitter);
    this.batchRenderer.addSystem(this.slamChargeSmokeSystem);

    // Pause dormant zero-rate emitters immediately so three.quarks skips empty simulation loops
    this.cometWakeSystem.pause();
    this.cometCoreSystem.pause();
    this.breathStreamSystem.pause();
    this.breathSparkSystem.pause();
    this.breathAshSystem.pause();
    this.breathSmokeSystem.pause();
    this.breathMistSystem.pause();
    this.breathChargeSmokeSystem.pause();
    this.meteorTrailSmokeSystem.pause();
    this.meteorTrailEmberSystem.pause();
    this.meteorTrailFlameSystem.pause();
    this.wingtipSparkL.pause();
    this.wingtipSparkR.pause();
    this.wingWakeSmokeL.pause();
    this.wingWakeSmokeR.pause();
    this.wingWakeSmokeCenter.pause();
    this.slamChargeSmokeSystem.pause();

    const slamVortexGeo = new THREE.OctahedronGeometry(0.22, 0);
    const slamVortexMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.slamVortexInstanced = new THREE.InstancedMesh(
      slamVortexGeo,
      slamVortexMat,
      MAX_SLAM_VORTEX_PARTICLES,
    );
    this.slamVortexInstanced.frustumCulled = false;
    this.slamVortexInstanced.visible = false;
    this.root.add(this.slamVortexInstanced);
    const vortexColors = [
      new THREE.Color('#140f1d'),
      new THREE.Color().setRGB(1.85, 0.72, 0.05),
      new THREE.Color().setRGB(1.95, 1.58, 0.35),
      new THREE.Color().setRGB(2.15, 1.98, 1.18),
    ];
    for (let i = 0; i < MAX_SLAM_VORTEX_PARTICLES; i++) {
      this.slamVortexPool.push({
        active: false,
        angle: 0,
        radius: 3.0,
        height: 0.2,
        age: 0,
        maxAge: 0.35,
        scale: 1,
        spinSpeed: 5,
      });
      _mat4.makeScale(0, 0, 0);
      this.slamVortexInstanced.setMatrixAt(i, _mat4);
      this.slamVortexInstanced.setColorAt(i, vortexColors[i % vortexColors.length]);
    }
    if (this.slamVortexInstanced.instanceColor) {
      this.slamVortexInstanced.instanceColor.needsUpdate = true;
    }

    // Pooled wood / dirt / grass / electric spark cubes (InstancedMesh)
    const debrisGeo = new THREE.BoxGeometry(0.26, 0.22, 0.42);
    const debrisMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.debrisInstanced = new THREE.InstancedMesh(
      debrisGeo,
      debrisMat,
      MAX_DEBRIS_PARTICLES,
    );
    this.debrisInstanced.frustumCulled = false;
    this.debrisInstanced.visible = false;
    this.root.add(this.debrisInstanced);

    for (let i = 0; i < MAX_DEBRIS_PARTICLES; i++) {
      this.debrisPool.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rotX: 0,
        rotY: 0,
        vRot: 0,
        scale: 0,
        age: 0,
        maxAge: 1,
        gravity: 18,
        color: new THREE.Color('#c89c68'),
        smokeTrail: false,
        trailTimer: 0,
      });
      _mat4.makeScale(0, 0, 0);
      this.debrisInstanced.setMatrixAt(i, _mat4);
      this.debrisInstanced.setColorAt(i, this.debrisPool[i].color);
    }

    // Strictly pooled structural demolition debris chunks (max 120, ring-recycled oldest!)
    const bDebrisGeo = new THREE.BoxGeometry(1, 1, 1);
    const bDebrisMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.buildingDebrisInstanced = new THREE.InstancedMesh(
      bDebrisGeo,
      bDebrisMat,
      MAX_BUILDING_DEBRIS,
    );
    this.buildingDebrisInstanced.castShadow = true;
    this.buildingDebrisInstanced.frustumCulled = false;
    this.buildingDebrisInstanced.visible = false;
    this.root.add(this.buildingDebrisInstanced);

    for (let i = 0; i < MAX_BUILDING_DEBRIS; i++) {
      this.buildingDebrisPool.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        vRotX: 0,
        vRotY: 0,
        vRotZ: 0,
        sx: 0,
        sy: 0,
        sz: 0,
        age: 0,
        maxAge: 1,
        gravity: 24,
        color: new THREE.Color('#a87c4b'),
        smokeTrail: false,
        trailTimer: 0,
      });
      _mat4.makeScale(0, 0, 0);
      this.buildingDebrisInstanced.setMatrixAt(i, _mat4);
      this.buildingDebrisInstanced.setColorAt(i, this.buildingDebrisPool[i].color);
    }
  }

  private setEmitterRate(sys: ParticleSystem, rate: number): void {
    (sys.emissionOverTime as ConstantValue).value = rate;
    if (rate > 0) {
      if (sys.paused) sys.play();
    } else if (sys.particleNum === 0 && !sys.paused) {
      sys.pause();
    }
  }

  private registerTransient(sys: ParticleSystem): void {
    this.root.add(sys.emitter);
    this.batchRenderer.addSystem(sys);
    this.transientSystems.add(sys);
    sys.addEventListener('destroy', () => {
      this.transientSystems.delete(sys);
    });
  }

  /**
   * Moves & tunes the persistent Preset #1 (Beast Aura & Wake) and Preset #3 (Comet Dash Trail)
   * emitters to hug the live animated T-Rex skeleton every frame.
   */
  public syncBeastAura(
    state: BeastState,
    provider: AuraAnchorProvider,
    dt: number,
    meteorCorePos?: THREE.Vector3 | null,
    dashRadiusMult = 1.0,
  ): void {
    if (this.treeBurstCooldown > 0) {
      this.treeBurstCooldown = Math.max(0, this.treeBurstCooldown - dt);
    }

    const ok = provider.getAuraAnchorPositions(_anchors);
    const backX = -Math.sin(state.facing);
    const backZ = -Math.cos(state.facing);
    const isDash = state.action === 'dash';
    const isMeteorMelt = state.action === 'leap_up' && state.actionTimer < METEOR_MELT_END;
    const isMeteorAirborne =
      (state.action === 'leap_up' && state.actionTimer >= METEOR_MELT_END) ||
      state.action === 'leap_slam';
    const isWingMelt = state.action === 'wing_dash' && state.actionTimer < BEAST_WING_MELT_END;
    const isWingAirborne = state.action === 'wing_dash' && state.actionTimer >= BEAST_WING_MELT_END;
    const isImpactFreeze = state.action === 'leap_recover' && state.hitstop > 0;
    const isRun = state.action === 'run';
    const isWalk = state.action === 'walk';
    const backPull = isDash ? 7.5 : isRun ? 5.8 : isWalk ? 3.2 : 1.5;
    const upPull = isDash ? 1.2 : isRun ? 1.45 : isWalk ? 1.85 : 2.1;
    const forceMag = Math.hypot(backX * backPull, upPull, backZ * backPull);

    const qScale = this.particleScale;
    for (const item of this.auraSystems) {
      const rate =
        isMeteorAirborne || isWingAirborne || isImpactFreeze
          ? 0
          : isMeteorMelt || isWingMelt
            ? Math.round(item.baseRate * 0.45 * qScale)
            : isDash
              ? Math.round(item.dashRate * qScale)
              : isRun
                ? Math.round(item.walkRate * qScale)
                : isWalk
                  ? Math.round((item.baseRate + (item.walkRate - item.baseRate) * 0.65) * qScale)
                  : Math.round(item.baseRate * qScale);
      (item.system.emissionOverTime as ConstantValue).value = rate;
      item.backForce.direction.set(backX * backPull, upPull, backZ * backPull).normalize();
      item.backForce.magnitudeValue = forceMag;

      if (ok) {
        item.system.emitter.position.copy(_anchors[item.key]);
      } else {
        item.system.emitter.position.set(
          state.x + backX * 1.2,
          state.y + 2.4,
          state.z + backZ * 1.2,
        );
      }
    }

    // Stream drifting dark ink-smoke wisps around spineBack/tailMid, or shedding off the airborne Smoke Meteor / Shadow-Wing!
    (this.fleckSystem.emissionOverTime as ConstantValue).value = Math.round(
      (isMeteorAirborne || isWingAirborne
        ? 64
        : isMeteorMelt || isWingMelt
          ? 42
          : isDash
            ? 54
            : isRun
              ? 44
              : isWalk
                ? 30
                : 18) * qScale,
    );
    if ((isMeteorAirborne || isWingAirborne) && meteorCorePos) {
      this.fleckBackForce.direction.set(backX * 2.8, state.action === 'leap_slam' ? 4.5 : isWingAirborne ? 1.6 : -2.2, backZ * 2.8).normalize();
      this.fleckBackForce.magnitudeValue = 4.2;
      this.fleckSystem.emitter.position.copy(meteorCorePos);
    } else {
      this.fleckBackForce.direction.set(backX * backPull, upPull, backZ * backPull).normalize();
      this.fleckBackForce.magnitudeValue = forceMag * 0.92;
      if (ok) {
        this.fleckSystem.emitter.position.set(
          (_anchors.spineBack.x + _anchors.tailMid.x) * 0.5,
          (_anchors.spineBack.y + _anchors.tailMid.y) * 0.5 + 0.22,
          (_anchors.spineBack.z + _anchors.tailMid.z) * 0.5,
        );
      } else {
        this.fleckSystem.emitter.position.set(
          state.x + backX * 1.4,
          state.y + 2.1,
          state.z + backZ * 1.4,
        );
      }
    }

    // Low-hanging translucent smoky ground mist pooling under the belly, legs, and melting puddle
    (this.groundMistSystem.emissionOverTime as ConstantValue).value = Math.round(
      (isMeteorAirborne || isWingAirborne || isImpactFreeze
        ? 0
        : isMeteorMelt || isWingMelt
          ? 46
          : isDash
            ? 44
            : isRun
              ? 32
              : isWalk
                ? 22
                : 12) * qScale,
    );
    this.groundMistBackForce.direction
      .set(backX * (backPull * 0.65), 0.75, backZ * (backPull * 0.65))
      .normalize();
    this.groundMistBackForce.magnitudeValue = Math.max(1.0, forceMag * 0.5);
    if (ok) {
      this.groundMistSystem.emitter.position.copy(_anchors.belly);
    } else {
      this.groundMistSystem.emitter.position.set(
        state.x + backX * 0.6,
        state.y + 0.85,
        state.z + backZ * 0.6,
      );
    }

    // Toggle Preset #3: Comet Dash turbulent wake & roaring shoulder shroud (eyes stay unobstructed)
    const dMul = Math.max(0.75, dashRadiusMult);
    const dRateMul = Math.min(2.2, Math.pow(dMul, 1.05)) * qScale;
    this.setEmitterRate(this.cometWakeSystem, isDash ? Math.round(125 * dRateMul) : 0);
    this.setEmitterRate(this.cometCoreSystem, isDash ? Math.round(72 * dRateMul) : 0);
    if (isDash) {
      (this.cometWakeSystem.emitterShape as SphereEmitter).radius = 0.95 * Math.min(2.0, dMul);
      (this.cometCoreSystem.emitterShape as SphereEmitter).radius =
        0.72 * Math.min(1.8, Math.sqrt(dMul));
      this.cometWakeSystem.emitter.position.set(
        state.x + backX * 1.35,
        state.y + 1.65,
        state.z + backZ * 1.35,
      );
      this.cometCoreSystem.emitter.position.set(
        state.x + backX * 0.35,
        state.y + 1.9,
        state.z + backZ * 0.35,
      );
    }
  }

  /**
   * Swirls a tight ground vortex of dark smoke wisps + rising orange-gold sparks sucking
   * inward around the beast's feet while charging Meteor Slam (`Hold SPACE`).
   */
  public syncMeteorChargeVfx(state: BeastState, dt: number, slamRadiusMult = 1.0): void {
    const isCharging = state.action === 'leap_charge';
    if (isCharging) {
      const rMul = Math.max(0.75, slamRadiusMult);
      const c = state.slamCharge;
      const ready = c >= 0.95;
      const rateScale = Math.min(2.0, 0.6 + 0.4 * rMul) * this.particleScale;
      (this.slamChargeSmokeSystem.emitterShape as CircleEmitter).radius =
        3.1 * Math.min(2.0, Math.pow(rMul, 0.7));
      this.setEmitterRate(
        this.slamChargeSmokeSystem,
        Math.round((ready ? 58 : 22 + c * 32) * rateScale),
      );
      this.slamChargeSmokeSystem.emitter.position.set(state.x, 0.24, state.z);

      this.slamVortexEmitTimer -= dt;
      if (this.slamVortexEmitTimer <= 0) {
        this.slamVortexEmitTimer =
          (ready ? 0.014 : 0.028 - c * 0.012) / Math.min(1.6, Math.sqrt(rMul));
        const idx = this.slamVortexCursor;
        this.slamVortexCursor = (this.slamVortexCursor + 1) % MAX_SLAM_VORTEX_PARTICLES;
        const p = this.slamVortexPool[idx];
        p.active = true;
        p.angle = Math.random() * Math.PI * 2;
        p.radius = (2.6 + Math.random() * 1.9) * Math.min(1.8, Math.pow(rMul, 0.65));
        p.height = 0.12 + Math.random() * 0.45;
        p.age = 0;
        p.maxAge = 0.28 + Math.random() * 0.14;
        p.scale = (0.7 + c * 0.75) * (ready ? 1.2 : 1.0);
        p.spinSpeed = 5.5 + c * 5.0;
      }
    } else {
      this.setEmitterRate(this.slamChargeSmokeSystem, 0);
    }

    let vortexDirty = false;
    let activeVortex = 0;
    for (let i = 0; i < MAX_SLAM_VORTEX_PARTICLES; i++) {
      const p = this.slamVortexPool[i];
      if (!p.active) continue;
      vortexDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        _mat4.makeScale(0, 0, 0);
        this.slamVortexInstanced.setMatrixAt(i, _mat4);
        continue;
      }
      activeVortex++;
      const t = p.age / p.maxAge;
      const pull = 1 - t * t;
      const curR = p.radius * pull + 0.35;
      const curAng = p.angle + p.spinSpeed * p.age;
      const curY = p.height + t * 2.2;
      _pos.set(state.x + Math.cos(curAng) * curR, curY, state.z + Math.sin(curAng) * curR);
      _euler.set(this.elapsed * 14 + i, curAng, 0);
      _quat.setFromEuler(_euler);
      const sc = p.scale * (1 - t * 0.45);
      _scale.set(sc, sc * 1.35, sc);
      _mat4.compose(_pos, _quat, _scale);
      this.slamVortexInstanced.setMatrixAt(i, _mat4);
    }
    this.slamVortexInstanced.visible = activeVortex > 0;
    if (vortexDirty) {
      this.slamVortexInstanced.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Drives Meteor Slam flight VFX:
   * - Stage 1 (`stage2 === false`): Crisp light dark ink-smoke shreds only (preserves clean silhouette).
   * - Stage 2 (`stage2 === true`): Thick eroding dark smoke clouds + dozens of bright fiery embers
   *   and molten flame flares streaming along ascent, apex flare, and steep dive!
   */
  public syncMeteorFlightVfx(
    telemetry: MeteorFlightTelemetry,
    corePos: THREE.Vector3,
    velDir: THREE.Vector3,
    colBottom: THREE.Vector3 | null,
    colTop: THREE.Vector3 | null,
    dt: number,
  ): void {
    const s2 = telemetry.stage2;
    if (telemetry.airborne) {
      const trailOffset = s2 ? 1.05 : 2.1;
      const trailX = corePos.x - velDir.x * trailOffset;
      const trailY = Math.max(0.4, corePos.y - velDir.y * trailOffset);
      const trailZ = corePos.z - velDir.z * trailOffset;

      if (s2) {
        this.setEmitterRate(
          this.meteorTrailSmokeSystem,
          telemetry.diving ? 128 : telemetry.apex ? 86 : 108,
        );
        this.setEmitterRate(
          this.meteorTrailEmberSystem,
          telemetry.diving ? 140 : telemetry.apex ? 145 : 95,
        );
        this.setEmitterRate(
          this.meteorTrailFlameSystem,
          telemetry.diving ? 64 : telemetry.apex ? 74 : 38,
        );
        this.meteorTrailSmokeSystem.emitter.position.set(trailX, trailY, trailZ);
        this.meteorTrailEmberSystem.emitter.position.copy(corePos);
        this.meteorTrailFlameSystem.emitter.position.set(
          corePos.x - velDir.x * 0.55,
          Math.max(0.4, corePos.y - velDir.y * 0.55),
          corePos.z - velDir.z * 0.55,
        );
      } else {
        this.setEmitterRate(
          this.meteorTrailSmokeSystem,
          telemetry.diving ? 28 : telemetry.apex ? 14 : 24,
        );
        this.setEmitterRate(this.meteorTrailEmberSystem, 0);
        this.setEmitterRate(this.meteorTrailFlameSystem, 0);
        this.meteorTrailSmokeSystem.emitter.position.set(trailX, trailY, trailZ);
      }
    } else if (telemetry.melt) {
      this.setEmitterRate(this.meteorTrailSmokeSystem, s2 ? 56 : 26);
      this.setEmitterRate(this.meteorTrailEmberSystem, s2 ? 48 : 0);
      this.setEmitterRate(this.meteorTrailFlameSystem, 0);
      this.meteorTrailSmokeSystem.emitter.position.set(corePos.x, 0.42, corePos.z);
      this.meteorTrailEmberSystem.emitter.position.set(corePos.x, 0.55, corePos.z);
    } else {
      this.setEmitterRate(this.meteorTrailSmokeSystem, 0);
      this.setEmitterRate(this.meteorTrailEmberSystem, 0);
      this.setEmitterRate(this.meteorTrailFlameSystem, 0);
    }

    // Layer D: Shed floating ragged dark ink shreds along the eroding top-to-bottom dive stream
    if (telemetry.columnDissolving && colBottom && colTop) {
      this.columnShredTimer -= dt;
      if (this.columnShredTimer <= 0) {
        this.columnShredTimer = 0.032;
        const frontV = THREE.MathUtils.clamp(1 - telemetry.columnErodeProgress, 0.05, 0.95);
        for (let i = 0; i < 2; i++) {
          const sampleV = THREE.MathUtils.clamp(frontV + (Math.random() - 0.5) * 0.28, 0.04, 0.98);
          const sx = THREE.MathUtils.lerp(colBottom.x, colTop.x, sampleV) + (Math.random() - 0.5) * 1.4;
          const sy = THREE.MathUtils.lerp(colBottom.y, colTop.y, sampleV) + (Math.random() - 0.5) * 0.7;
          const sz = THREE.MathUtils.lerp(colBottom.z, colTop.z, sampleV) + (Math.random() - 0.5) * 1.4;
          this.emitSmokeDroplet(
            sx,
            Math.max(0.4, sy),
            sz,
            (Math.random() - 0.5) * 2.2,
            1.6 + Math.random() * 1.6,
            (Math.random() - 0.5) * 2.2,
            0.78 + Math.random() * 0.35,
            0.52,
          );
        }
      }
    }
  }

  /**
   * Drives the Black Flame Breath charge orb, inward-sucking wisps, tapered eroding
   * flame torrent mesh, short-lived stream/spark particles, and scorching ground wake.
   */
  public syncBlackFlame(
    state: BeastState,
    mouthPos: THREE.Vector3,
    dt: number,
    breathBurnFront?: number,
    lengthMult = 1.0,
    angleMult = 1.0,
    burnRadiusMult = 1.0,
  ): void {
    const isCharging = state.action === 'breath_charge';
    const isFiring = state.action === 'breath_fire';
    const lenScale = Math.max(0.75, lengthMult);
    const angScale = Math.max(0.75, angleMult);
    const burnScale = Math.max(0.75, burnRadiusMult);

    // 1. Charge Orb & inward-sucking wisps anchored directly to the mouth
    if (isCharging) {
      const c = state.breathCharge;
      const pulse = 1 + Math.sin(this.elapsed * (c >= 0.95 ? 36 : 16)) * (0.06 + c * 0.08);
      const s = (0.28 + c * 1.12) * pulse * (1 + (Math.max(1, lenScale) - 1) * 0.18);
      this.breathChargeOrb.visible = true;
      this.breathChargeOrb.position.copy(mouthPos);
      this.breathChargeOrb.scale.setScalar(s);
      this.breathOrbUniforms.uTime.value = this.elapsed;
      this.breathOrbUniforms.uCharge.value = c;

      // Boil steaming dark smoke off the open jaws while inhaling
      const chargeRateScale = Math.min(2.2, Math.pow(lenScale * angScale, 0.55)) * this.particleScale;
      this.setEmitterRate(this.breathChargeSmokeSystem, (16 + c * 28) * chargeRateScale);
      this.breathChargeSmokeSystem.emitter.position.copy(mouthPos);

      this.chargeWispEmitTimer -= dt;
      if (this.chargeWispEmitTimer <= 0) {
        this.chargeWispEmitTimer = 0.018 + (1 - c) * 0.016;
        const idx = this.chargeWispCursor;
        this.chargeWispCursor = (this.chargeWispCursor + 1) % MAX_CHARGE_WISPS;
        const w = this.chargeWisps[idx];
        const theta = Math.random() * Math.PI * 2;
        const phi = (Math.random() - 0.5) * Math.PI * 0.75;
        const rad = (1.3 + Math.random() * 1.2) * Math.min(1.6, Math.sqrt(lenScale));
        w.active = true;
        w.startX = mouthPos.x + Math.cos(theta) * Math.cos(phi) * rad;
        w.startY = mouthPos.y + Math.sin(phi) * rad;
        w.startZ = mouthPos.z + Math.sin(theta) * Math.cos(phi) * rad;
        w.age = 0;
        w.maxAge = 0.22 + Math.random() * 0.06;
        w.scale = 0.75 + c * 0.85;
      }
    } else {
      this.breathChargeOrb.visible = false;
      this.setEmitterRate(this.breathChargeSmokeSystem, 0);
    }

    // Update active inward charge wisps (bounded pool of 28)
    let wispDirty = false;
    let activeWisps = 0;
    for (let i = 0; i < MAX_CHARGE_WISPS; i++) {
      const w = this.chargeWisps[i];
      if (!w.active) continue;
      wispDirty = true;
      w.age += dt;
      if (w.age >= w.maxAge) {
        w.active = false;
        _mat4.makeScale(0, 0, 0);
        this.chargeWispInstanced.setMatrixAt(i, _mat4);
        continue;
      }
      activeWisps++;
      const t = w.age / w.maxAge;
      const pull = t * t;
      _pos.set(
        THREE.MathUtils.lerp(w.startX, mouthPos.x, pull),
        THREE.MathUtils.lerp(w.startY, mouthPos.y, pull),
        THREE.MathUtils.lerp(w.startZ, mouthPos.z, pull),
      );
      _euler.set(this.elapsed * 12 + i, this.elapsed * 9, 0);
      _quat.setFromEuler(_euler);
      const sc = w.scale * (1 - t * 0.55);
      _scale.set(sc, sc, sc);
      _mat4.compose(_pos, _quat, _scale);
      this.chargeWispInstanced.setMatrixAt(i, _mat4);
    }
    this.chargeWispInstanced.visible = activeWisps > 0;
    if (wispDirty) {
      this.chargeWispInstanced.instanceMatrix.needsUpdate = true;
    }

    // 2. Firing: Layer 1 Ignition Jet + Layer 2 Rolling Billows + Layer 3 Fire Patches + Layer 4 Sparks/Ash
    // All emitters & velocities dynamically match Skill Tree Range / Cone Width / Burn upgrades!
    if (isFiring) {
      const p = Math.min(1, state.actionTimer / Math.max(0.01, state.actionDuration));
      const power = state.breathPower;
      const isQuick = power < BEAST_BREATH_MIN_CHARGE;
      const targetLen =
        (isQuick
          ? 4.6
          : BEAST_BREATH_MIN_LENGTH + power * (BEAST_BREATH_MAX_LENGTH - BEAST_BREATH_MIN_LENGTH)) *
        lenScale;
      const growT = Math.min(1, state.actionTimer / 0.065);
      const beamLen = Math.max(0.8, targetLen * growT);
      const halfAngleRad = THREE.MathUtils.degToRad((20 + power * 8) * angScale);

      // Layer 1 fiery ignition nozzle scales cleanly with both upgraded cone width & length
      const nozzleLen = Math.max(0.68, beamLen * (0.19 + power * 0.05));
      const widthScale = isQuick ? 0.5 : 0.62 + power * 0.44;
      const fade = p > 0.72 ? Math.max(0, 1 - (p - 0.72) / 0.28) : 1.0;

      this.breathBeamGroup.visible = true;
      this.breathBeamGroup.position.copy(mouthPos);
      this.breathBeamGroup.lookAt(
        mouthPos.x + state.breathDirX * 10,
        mouthPos.y - 1.35 / Math.pow(lenScale, 0.45),
        mouthPos.z + state.breathDirZ * 10,
      );
      this.breathBeamGroup.scale.set(
        widthScale * Math.pow(angScale, 0.85),
        widthScale * (0.85 + 0.15 * angScale),
        nozzleLen,
      );

      this.breathOuterUniforms.uTime.value = this.elapsed;
      this.breathOuterUniforms.uPower.value = power;
      this.breathOuterUniforms.uFade.value = fade;
      this.breathInnerUniforms.uTime.value = this.elapsed;
      this.breathInnerUniforms.uPower.value = power;
      this.breathInnerUniforms.uFade.value = fade;

      // Dynamically mutate all 5 pooled ConeEmitter shapes, speed limits, lifetimes & densities (0 per-frame alloc!)
      const speedMul = Math.pow(lenScale, 0.95);
      const lifeMul = Math.pow(lenScale, 0.35);
      const sizeMul = Math.min(1.18, 1 + (Math.max(lenScale, angScale) - 1) * 0.12);
      const densityMul = Math.min(3.6, 1 + (lenScale * angScale - 1) * 0.85) * this.particleScale;
      const radMul = Math.min(1.65, Math.sqrt(angScale));

      if (Math.abs(lenScale - this.lastBreathLimitScale) > 0.015) {
        const limitMul = Math.pow(lenScale, 1.15);
        const dampDiv = Math.pow(lenScale, 0.42);
        this.breathStreamLimit.speed = makeLinearCurve(4.4 * limitMul, 1.0 * limitMul);
        this.breathStreamLimit.dampen = 0.14 / dampDiv;
        this.breathSparkLimit.speed = makeLinearCurve(3.2 * limitMul, 1.0 * limitMul);
        this.breathSparkLimit.dampen = 0.14 / dampDiv;
        this.breathAshLimit.speed = makeLinearCurve(2.4 * limitMul, 0.7 * limitMul);
        this.breathAshLimit.dampen = 0.15 / dampDiv;
        this.breathSmokeLimit.speed = makeLinearCurve(3.6 * limitMul, 0.9 * limitMul);
        this.breathSmokeLimit.dampen = 0.16 / dampDiv;
        this.breathMistLimit.speed = makeLinearCurve(2.2 * limitMul, 1.0 * limitMul);
        this.breathMistLimit.dampen = 0.14 / dampDiv;
        (this.breathStreamUpForce.magnitude as ConstantValue).value =
          7.2 / Math.pow(lenScale, 0.35);
        (this.breathSmokeUpForce.magnitude as ConstantValue).value =
          7.6 / Math.pow(lenScale, 0.35);
        this.lastBreathLimitScale = lenScale;
      }

      const streamCone = this.breathStreamSystem.emitterShape as ConeEmitter;
      streamCone.angle = Math.min(1.18, Math.max(0.26, halfAngleRad * 0.94));
      streamCone.radius = 0.24 * radMul;
      const sparkCone = this.breathSparkSystem.emitterShape as ConeEmitter;
      sparkCone.angle = Math.min(1.15, Math.max(0.24, halfAngleRad * 0.92));
      const ashCone = this.breathAshSystem.emitterShape as ConeEmitter;
      ashCone.angle = Math.min(1.22, Math.max(0.34, halfAngleRad * 1.02));
      const smokeCone = this.breathSmokeSystem.emitterShape as ConeEmitter;
      smokeCone.angle = Math.min(1.22, Math.max(0.34, halfAngleRad * 1.02));
      smokeCone.radius = 0.42 * radMul;
      const mistCone = this.breathMistSystem.emitterShape as ConeEmitter;
      mistCone.angle = Math.min(1.24, Math.max(0.4, halfAngleRad * 1.05));

      const streamSpeed = this.breathStreamSystem.startSpeed as IntervalValue;
      streamSpeed.a = (isQuick ? 13 : 14 + power * 10) * speedMul;
      streamSpeed.b = (isQuick ? 19 : 21 + power * 12) * speedMul;
      const streamLife = this.breathStreamSystem.startLife as IntervalValue;
      streamLife.a = (isQuick ? 0.48 : 0.55 + power * 0.2) * lifeMul;
      streamLife.b = (isQuick ? 0.64 : 0.72 + power * 0.23) * lifeMul;
      const streamSize = this.breathStreamSystem.startSize as IntervalValue;
      streamSize.a = 1.6 * sizeMul;
      streamSize.b = 2.75 * sizeMul;

      const sparkSpeed = this.breathSparkSystem.startSpeed as IntervalValue;
      sparkSpeed.a = 14 * speedMul;
      sparkSpeed.b = 24 * speedMul;
      const sparkLife = this.breathSparkSystem.startLife as IntervalValue;
      sparkLife.a = 0.38 * lifeMul;
      sparkLife.b = 0.72 * lifeMul;
      const sparkSize = this.breathSparkSystem.startSize as IntervalValue;
      sparkSize.a = 0.11 * sizeMul;
      sparkSize.b = 0.22 * sizeMul;

      const ashSpeed = this.breathAshSystem.startSpeed as IntervalValue;
      ashSpeed.a = 11 * speedMul;
      ashSpeed.b = 21 * speedMul;
      const ashLife = this.breathAshSystem.startLife as IntervalValue;
      ashLife.a = 0.55 * lifeMul;
      ashLife.b = 0.95 * lifeMul;
      const ashSize = this.breathAshSystem.startSize as IntervalValue;
      ashSize.a = 0.11 * sizeMul;
      ashSize.b = 0.24 * sizeMul;

      const smokeSpeed = this.breathSmokeSystem.startSpeed as IntervalValue;
      smokeSpeed.a = 11 * speedMul;
      smokeSpeed.b = 21 * speedMul;
      const smokeLife = this.breathSmokeSystem.startLife as IntervalValue;
      smokeLife.a = 0.58 * lifeMul;
      smokeLife.b = 0.95 * lifeMul;
      const smokeSize = this.breathSmokeSystem.startSize as IntervalValue;
      smokeSize.a = 2.0 * sizeMul;
      smokeSize.b = 3.45 * sizeMul;

      const mistSpeed = this.breathMistSystem.startSpeed as IntervalValue;
      mistSpeed.a = 10 * speedMul;
      mistSpeed.b = 18 * speedMul;
      const mistLife = this.breathMistSystem.startLife as IntervalValue;
      mistLife.a = 0.48 * lifeMul;
      mistLife.b = 0.78 * lifeMul;
      const mistSize = this.breathMistSystem.startSize as IntervalValue;
      mistSize.a = 2.4 * sizeMul;
      mistSize.b = 3.9 * sizeMul;

      const streamRate = fade > 0.14 ? (74 + power * 52) * densityMul : 0;
      const sparkRate = fade > 0.16 ? (18 + power * 18) * densityMul : 0;
      const ashRate = fade > 0.15 ? (24 + power * 22) * densityMul : 0;
      const smokeRate = fade > 0.12 ? (38 + power * 30) * densityMul : 0;
      const mistRate = fade > 0.12 ? (14 + power * 12) * densityMul : 0;
      this.setEmitterRate(this.breathStreamSystem, streamRate);
      this.setEmitterRate(this.breathSparkSystem, sparkRate);
      this.setEmitterRate(this.breathAshSystem, ashRate);
      this.setEmitterRate(this.breathSmokeSystem, smokeRate);
      this.setEmitterRate(this.breathMistSystem, mistRate);

      const aimX = mouthPos.x + state.breathDirX * 10;
      const aimY = mouthPos.y - 1.05 / Math.pow(lenScale, 0.45);
      const sparkAimY = mouthPos.y - 1.55 / Math.pow(lenScale, 0.45);
      const aimZ = mouthPos.z + state.breathDirZ * 10;
      this.breathStreamSystem.emitter.position.copy(mouthPos);
      this.breathStreamSystem.emitter.lookAt(aimX, aimY, aimZ);
      this.breathSparkSystem.emitter.position.set(mouthPos.x, mouthPos.y - 0.18, mouthPos.z);
      this.breathSparkSystem.emitter.lookAt(aimX, sparkAimY, aimZ);
      this.breathAshSystem.emitter.position.copy(mouthPos);
      this.breathAshSystem.emitter.lookAt(aimX, aimY, aimZ);
      this.breathSmokeSystem.emitter.position.copy(mouthPos);
      this.breathSmokeSystem.emitter.lookAt(aimX, aimY, aimZ);
      this.breathMistSystem.emitter.position.copy(mouthPos);
      this.breathMistSystem.emitter.lookAt(aimX, aimY, aimZ);

      // Layer 3 — Active smoldering ground fire patches spread across the FULL widened fan,
      // clamped safely behind the live particle front so ground flames never spawn ahead of the stream!
      const maxPatchDist =
        breathBurnFront !== undefined
          ? Math.max(0, Math.min(beamLen, breathBurnFront - 0.55))
          : beamLen;
      this.breathScorchEmitTimer -= dt;
      if (this.breathScorchEmitTimer <= 0 && fade > 0.25 && maxPatchDist >= 1.5) {
        this.breathScorchEmitTimer = 0.075;
        const patchCount = Math.min(3, Math.max(1, Math.round(lenScale * angScale * 0.85)));
        const tanHalf = Math.tan(halfAngleRad);
        for (let k = 0; k < patchCount; k++) {
          const minDist = Math.min(1.2, maxPatchDist * 0.4);
          const rollBias = 0.25 + 0.75 * Math.sqrt(Math.random());
          const dist = minDist + (maxPatchDist - minDist) * rollBias;
          const fanHalfW = 0.65 + dist * tanHalf * 0.78;
          const spread = (Math.random() - 0.5) * 2 * fanHalfW;
          const sx = mouthPos.x + state.breathDirX * dist - state.breathDirZ * spread;
          const sz = mouthPos.z + state.breathDirZ * dist + state.breathDirX * spread;
          if (!this.isNonBurnableSurface?.(sx, sz)) {
            this.spawnSmolderingPatch(sx, sz, power, true, burnScale);
          }
        }
      }
    } else {
      this.breathBeamGroup.visible = false;
      this.setEmitterRate(this.breathStreamSystem, 0);
      this.setEmitterRate(this.breathSparkSystem, 0);
      this.setEmitterRate(this.breathAshSystem, 0);
      this.setEmitterRate(this.breathSmokeSystem, 0);
      this.setEmitterRate(this.breathMistSystem, 0);
    }
  }

  public hasActiveBlackFlameParticles(): boolean {
    return this.breathStreamSystem.particleNum > 0 || this.breathSmokeSystem.particleNum > 0;
  }

  /**
   * Drives `WorldBurnMask` scorching directly from the live world-space `three.quarks`
   * Black Flame particles (zero per-frame allocations, strided cap <= 32 brushes/frame)
   * and returns the exact leading forward reach of the current cast's flame stream.
   */
  public stampBlackFlameFromParticles(
    originX: number,
    originZ: number,
    dirX: number,
    dirZ: number,
    dt: number,
    maxCastAge: number,
    maxLen: number,
    lengthMult: number,
    burnRadiusMult: number,
    onBrush: (
      x: number,
      z: number,
      radius: number,
      heatDelta: number,
      charDelta: number,
      maxHeat: number,
      maxChar: number,
    ) => void,
  ): number {
    const lenScale = Math.max(0.75, lengthMult);
    const burnScale = Math.min(1.45, Math.sqrt(Math.max(0.6, burnRadiusMult)));
    const maxY = 5.6 * Math.pow(Math.max(1, lenScale), 0.25);
    this.breathBurnSampleOffset = (this.breathBurnSampleOffset + 1) & 0x3fff;

    let maxProj = 0;

    // 1. Track live leading edge from breathStreamSystem particles belonging to the current cast
    const streamCount = this.breathStreamSystem.particleNum;
    const streamParticles = this.breathStreamSystem.particles;
    for (let i = 0; i < streamCount; i++) {
      const p = streamParticles[i];
      if (p.died || p.life <= 0.01 || p.age < 0.025 || p.age > maxCastAge) continue;
      const proj = (p.position.x - originX) * dirX + (p.position.z - originZ) * dirZ;
      if (proj > maxProj) {
        maxProj = proj;
      }
    }

    // 2. Stamp ground scorching directly beneath live breathStreamSystem puffs (<= 24 samples/frame)
    if (streamCount > 0) {
      const stride = Math.max(1, Math.ceil(streamCount / 24));
      const startIdx = this.breathBurnSampleOffset % stride;
      for (let i = startIdx; i < streamCount; i += stride) {
        const p = streamParticles[i];
        if (p.died || p.life <= 0.01 || p.age < 0.035 || p.position.y > maxY) continue;
        const ageRatio = p.age / p.life;
        if (ageRatio > 0.72) continue;
        const ageRamp = Math.min(1, (p.age - 0.035) / 0.12);
        const brushR =
          Math.max(0.55, Math.min(1.45, p.size.x * 0.34)) * burnScale * (0.55 + 0.45 * ageRamp);
        const vx = p.velocity.x;
        const vz = p.velocity.z;
        const speedHoriz = Math.hypot(vx, vz);
        let bx = p.position.x;
        let bz = p.position.z;
        if (speedHoriz > 1.2) {
          const trailBack = Math.min(0.65, brushR * 0.42);
          bx -= (vx / speedHoriz) * trailBack;
          bz -= (vz / speedHoriz) * trailBack;
        }
        const coolFactor = ageRatio < 0.45 ? 1.0 : Math.max(0, 1 - (ageRatio - 0.45) / 0.27);
        onBrush(bx, bz, brushR, 2.8 * dt * coolFactor, 2.3 * dt * coolFactor, 1.0, 0.96);
      }
    }

    // 3. Secondary softer scorch beneath rolling outer breathSmokeSystem puffs (<= 8 samples/frame)
    const smokeCount = this.breathSmokeSystem.particleNum;
    const smokeParticles = this.breathSmokeSystem.particles;
    if (smokeCount > 0) {
      const stride = Math.max(1, Math.ceil(smokeCount / 8));
      const startIdx = this.breathBurnSampleOffset % stride;
      for (let i = startIdx; i < smokeCount; i += stride) {
        const p = smokeParticles[i];
        if (p.died || p.life <= 0.01 || p.age < 0.035 || p.position.y > maxY) continue;
        const ageRatio = p.age / p.life;
        if (ageRatio > 0.72) continue;
        const ageRamp = Math.min(1, (p.age - 0.035) / 0.12);
        const brushR =
          Math.max(0.55, Math.min(1.45, p.size.x * 0.34)) * burnScale * (0.55 + 0.45 * ageRamp);
        const vx = p.velocity.x;
        const vz = p.velocity.z;
        const speedHoriz = Math.hypot(vx, vz);
        let bx = p.position.x;
        let bz = p.position.z;
        if (speedHoriz > 1.2) {
          const trailBack = Math.min(0.65, brushR * 0.42);
          bx -= (vx / speedHoriz) * trailBack;
          bz -= (vz / speedHoriz) * trailBack;
        }
        const coolFactor = ageRatio < 0.45 ? 1.0 : Math.max(0, 1 - (ageRatio - 0.45) / 0.27);
        onBrush(
          bx,
          bz,
          brushR,
          2.8 * dt * coolFactor * 0.65,
          2.3 * dt * coolFactor * 0.65,
          1.0,
          0.96,
        );
      }
    }

    return Math.max(0, Math.min(maxLen, maxProj));
  }

  public setGroundBurnCallback(
    cb: (x: number, z: number, radius: number, heat: number, char: number, incremental?: boolean) => void,
    isNonBurnableSurface?: (x: number, z: number) => boolean,
  ): void {
    this.onGroundBurnStamp = cb;
    this.isNonBurnableSurface = isNonBurnableSurface ?? null;
  }

  /**
   * Emits a subtle rate-limited rising smoke wisp + tiny ember spark when grassy edges freshly ignite,
   * strictly reusing existing pooled emitters without touching MAX_FIRE_PATCHES.
   */
  public emitGrassIgniteWisp(x: number, z: number): void {
    if (this.grassIgniteWispCooldown > 0) return;
    this.grassIgniteWispCooldown = 0.085;
    this.emitSmokeDroplet(
      x + (Math.random() - 0.5) * 0.45,
      0.32,
      z + (Math.random() - 0.5) * 0.45,
      (Math.random() - 0.5) * 0.65,
      2.1 + Math.random() * 1.1,
      (Math.random() - 0.5) * 0.65,
      0.52 + Math.random() * 0.25,
      0.58,
    );
    if (Math.random() < 0.62) {
      this.emitDebris(
        x + (Math.random() - 0.5) * 0.4,
        0.25,
        z + (Math.random() - 0.5) * 0.4,
        (Math.random() - 0.5) * 1.1,
        2.0 + Math.random() * 1.7,
        (Math.random() - 0.5) * 1.1,
        Math.random() < 0.55 ? 0xff6a00 : 0xffb82e,
        0.24,
        0.38,
        3.2,
        false,
      );
    }
  }

  private spawnSmolderingPatch(
    x: number,
    z: number,
    power: number,
    progressive = false,
    burnRadiusMult = 1.0,
  ): void {
    const rScale = Math.min(1.65, Math.sqrt(Math.max(0.6, burnRadiusMult)));
    // Synchronize local grass & terrain scorching directly with every smoldering ground patch
    if (progressive) {
      // Gentle incremental boost under rolling Black Flame tongues (zero sudden 1.0 pop!)
      this.onGroundBurnStamp?.(
        x,
        z,
        (1.35 + Math.min(1, power) * 0.55) * rScale,
        0.28 + Math.min(1, power) * 0.14,
        0.22 + Math.min(1, power) * 0.12,
        true,
      );
    } else {
      this.onGroundBurnStamp?.(
        x,
        z,
        (1.6 + Math.min(1, power) * 0.8) * rScale,
        Math.min(1, 0.72 + power * 0.28),
        Math.min(1, 0.68 + power * 0.27),
        false,
      );
    }

    // Organic spacing so patches distribute cleanly along the swept ground arc
    for (const existing of this.firePatches) {
      if (Math.hypot(existing.x - x, existing.z - z) < 1.35) {
        return;
      }
    }

    if (this.firePatches.length >= MAX_FIRE_PATCHES) {
      const oldest = this.firePatches.shift()!;
      this.disposeSmolderingPatch(oldest);
      this.root.remove(oldest.group);
    }

    const group = new THREE.Group();
    group.position.set(x, 0.044, z);

    const baseOpacity = 0.72;
    const scorchMat = new THREE.MeshBasicMaterial({
      map: this.scorchTex,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const patchSz = (1.4 + power * 0.85 + Math.random() * 0.5) * Math.min(1.45, 0.8 + 0.2 * rScale);
    const decal = new THREE.Mesh(this.scorchPatchGeo, scorchMat);
    decal.scale.set(patchSz, 1, patchSz);
    decal.rotation.y = Math.random() * Math.PI * 2;
    group.add(decal);

    // 2-3 small flickering jagged black-and-amber flame tongues licking upward
    const tongueCount = Math.random() < 0.55 ? 3 : 2;
    const tongues: THREE.Group[] = [];
    const tongueBaseScales: number[] = [];
    for (let i = 0; i < tongueCount; i++) {
      const tGroup = new THREE.Group();
      const ang = (i / tongueCount) * Math.PI * 2 + Math.random() * 0.9;
      const rad = i === 0 ? 0.12 : 0.24 + Math.random() * 0.34;
      tGroup.position.set(Math.cos(ang) * rad, 0.02, Math.sin(ang) * rad);
      tGroup.rotation.y = Math.random() * Math.PI;

      const planeA = new THREE.Mesh(this.groundFlameGeo, this.groundFlameMat);
      planeA.frustumCulled = false;
      const planeB = new THREE.Mesh(this.groundFlameGeo, this.groundFlameMat);
      planeB.rotation.y = Math.PI / 2;
      planeB.frustumCulled = false;
      tGroup.add(planeA, planeB);

      const baseScale = (0.55 + Math.random() * 0.42) * (0.85 + power * 0.35);
      tGroup.scale.setScalar(baseScale);
      group.add(tGroup);
      tongues.push(tGroup);
      tongueBaseScales.push(baseScale);
    }

    this.root.add(group);
    this.firePatches.push({
      group,
      scorchMat,
      baseOpacity,
      tongues,
      tongueBaseScales,
      x,
      z,
      age: 0,
      maxAge: 2.5 + Math.random() * 1.0,
      smokeTimer: 0.08 + Math.random() * 0.12,
    });
  }

  private disposeSmolderingPatch(patch: SmolderingPatch): void {
    patch.scorchMat.dispose();
    patch.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (
        mesh.isMesh &&
        mesh.geometry &&
        mesh.geometry !== this.groundFlameGeo &&
        mesh.geometry !== this.scorchPatchGeo
      ) {
        mesh.geometry.dispose();
      }
    });
  }

  public spawnBlackFlameMuzzleBlast(
    mouthPos: THREE.Vector3,
    dirX: number,
    dirZ: number,
    fullCharge: boolean,
    lengthMult = 1.0,
    angleMult = 1.0,
  ): void {
    const lenScale = Math.max(0.75, lengthMult);
    const angScale = Math.max(0.75, angleMult);
    const areaMul = Math.min(2.6, Math.pow(lenScale * angScale, 0.85)) * this.particleScale;
    const szMul = Math.min(1.18, 1 + (Math.max(lenScale, angScale) - 1) * 0.12);
    const spdMul = Math.pow(lenScale, 0.9);
    const lifeMul = Math.pow(lenScale, 0.3);
    const limMul = Math.pow(lenScale, 1.1);
    const dampDiv = Math.pow(lenScale, 0.4);
    const count = Math.max(6, Math.round((fullCharge ? 18 : 9) * areaMul));
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 1.25 * Math.min(1.65, angScale);
      const spd = ((fullCharge ? 12 : 8) + Math.random() * 10) * spdMul;
      const vx = (dirX - dirZ * spread) * spd;
      const vz = (dirZ + dirX * spread) * spd;
      this.emitDebris(
        mouthPos.x,
        mouthPos.y,
        mouthPos.z,
        vx,
        (Math.random() - 0.3) * 4.2,
        vz,
        i % 3 === 0 ? 0xffb82e : i % 3 === 1 ? 0xff6a00 : 0x140f1d,
        fullCharge ? 0.42 : 0.32,
        0.34,
        9.0,
      );
    }

    // Compact molten orange-gold muzzle ignition flash strictly at the jaws (zero washed-out white puff!)
    const flash = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.14,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(fullCharge ? 4 : 2),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 0.25 * Math.min(1.5, Math.sqrt(angScale)), thickness: 0.5 }),
      startLife: new IntervalValue(0.09, 0.15),
      startSpeed: new IntervalValue(1.2, 3.2),
      startSize: new IntervalValue((fullCharge ? 1.5 : 1.0) * szMul, (fullCharge ? 2.3 : 1.6) * szMul),
      startColor: new ConstantColor(new QVec4(1.0, 0.56, 0.12, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.breathEmberMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.0, 0.15)),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.85, 0.23), 0],
              [new QVec3(1.0, 0.45, 0.06), 0.55],
              [new QVec3(0.42, 0.16, 0.58), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
      ],
    });
    flash.emitter.position.copy(mouthPos);
    this.registerTransient(flash);

    // Billowing smoky ignition burst shooting forward from the muzzle using lush 36-frame dark smoke sheet
    const smokeBlast = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.16,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(8, Math.round((fullCharge ? 18 : 11) * areaMul))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new ConeEmitter({
        radius: 0.4 * Math.min(1.6, Math.sqrt(angScale)),
        angle: Math.min(1.15, 0.46 * angScale),
        thickness: 0.85,
      }),
      startLife: new IntervalValue(0.48 * lifeMul, 0.85 * lifeMul),
      startSpeed: new IntervalValue((fullCharge ? 9 : 6) * spdMul, (fullCharge ? 18 : 13) * spdMul),
      startSize: new IntervalValue((fullCharge ? 2.2 : 1.7) * szMul, (fullCharge ? 3.5 : 2.6) * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 1.0, 1.0, 1)),
      uTileCount: 6,
      vTileCount: 6,
      renderMode: RenderMode.BillBoard,
      material: this.blackFlameSpriteMat,
      behaviors: [
        new SizeOverLife(
          new PiecewiseBezier([
            [new Bezier(0.45, 1.15, 1.55, 1.7), 0],
            [new Bezier(1.7, 1.65, 1.45, 1.05), 0.55],
          ]),
        ),
        new FrameOverLife(makeLinearCurve(4, 35.9)),
        new RotationOverLife(new IntervalValue(-2.4, 2.4)),
        new LimitSpeedOverLife(makeLinearCurve(2.2 * limMul, 1.1 * limMul), 0.14 / dampDiv),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(5.2 / Math.pow(lenScale, 0.3))),
      ],
    });
    smokeBlast.emitter.position.copy(mouthPos);
    smokeBlast.emitter.lookAt(
      mouthPos.x + dirX * 10,
      mouthPos.y - 0.8,
      mouthPos.z + dirZ * 10,
    );
    this.registerTransient(smokeBlast);
  }

  public spawnBlackFlameBurnBurst(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
  ): void {
    // 4 charred flying debris chunks trailing dark smoke wisps + 4 subtle warm fiery ember specks
    const charredColors = [0x140f1d, 0x28203d, 0x140f1d, 0x28203d];
    const emberColors = [0xffb82e, 0xff6a00, 0xd9480f, 0x4c1d95];
    for (let i = 0; i < 4; i++) {
      const spread = (Math.random() - 0.5) * 1.1;
      const spd = 4.8 + Math.random() * 6.5;
      this.emitDebris(
        x + (Math.random() - 0.5) * 0.5,
        0.5 + Math.random() * 0.5,
        z + (Math.random() - 0.5) * 0.5,
        (dirX - dirZ * spread) * spd,
        4.6 + Math.random() * 4.5,
        (dirZ + dirX * spread) * spd,
        charredColors[i],
        0.85 + Math.random() * 0.42,
        0.72,
        16,
        true,
      );
    }
    for (let i = 0; i < 4; i++) {
      const spread = (Math.random() - 0.5) * 1.25;
      const spd = 5.2 + Math.random() * 7.2;
      this.emitDebris(
        x + (Math.random() - 0.5) * 0.45,
        0.45 + Math.random() * 0.5,
        z + (Math.random() - 0.5) * 0.45,
        (dirX - dirZ * spread) * spd,
        4.2 + Math.random() * 4.8,
        (dirZ + dirX * spread) * spd,
        emberColors[i],
        0.34 + Math.random() * 0.16,
        0.48,
        11,
        false,
      );
    }
    for (let i = 0; i < 2; i++) {
      this.emitSmokeDroplet(
        x + (Math.random() - 0.5) * 0.5,
        0.55 + Math.random() * 0.45,
        z + (Math.random() - 0.5) * 0.5,
        dirX * 1.8 + (Math.random() - 0.5) * 1.2,
        2.8 + Math.random() * 1.4,
        dirZ * 1.8 + (Math.random() - 0.5) * 1.2,
        1.05,
        0.75,
      );
    }
  }

  public spawnBlackFlameCropChar(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
  ): void {
    if (this.breathCropCharCooldown > 0) return;
    this.breathCropCharCooldown = 0.16;
    for (let i = 0; i < 2; i++) {
      const spread = (Math.random() - 0.5) * 1.1;
      const spd = 3.2 + Math.random() * 3.8;
      this.emitDebris(
        x,
        0.35,
        z,
        (dirX - dirZ * spread) * spd,
        3.2 + Math.random() * 2.5,
        (dirZ + dirX * spread) * spd,
        i === 0 ? 0x140f1d : 0xff6a00,
        i === 0 ? 0.54 : 0.30,
        0.48,
        12,
        i === 0,
      );
    }
    this.emitSmokeDroplet(x, 0.42, z, dirX * 1.2, 2.5, dirZ * 1.2, 0.72, 0.58);
  }

  /**
   * Ferocious Bite exact jaw-snap VFX at the snout tip:
   * - Two opposing curved golden-white fang/jaw glint arcs (#fff3b0 / #ffd93b) snapping shut
   * - Compact burst of 6 fast-eroding charcoal-violet smoke puffs & sparks shooting out both sides
   */
  public spawnBiteSnapVfx(
    mouthPos: THREE.Vector3,
    dirX: number,
    dirZ: number,
    radiusMult = 1.0,
    burnRadiusMult = 1.0,
  ): void {
    const rMul = Math.max(0.75, radiusMult);
    const jawScale = 0.85 * Math.min(1.75, Math.pow(rMul, 0.78));
    const szMul = Math.min(1.22, 1 + (rMul - 1) * 0.14);
    const countMul = Math.min(2.6, Math.pow(rMul, 1.15)) * this.particleScale;
    const spdMul = Math.pow(rMul, 0.85);
    const dampDiv = Math.pow(rMul, 0.35);
    const grp = new THREE.Group();
    grp.position.copy(mouthPos);
    grp.rotation.y = Math.atan2(dirX, dirZ);
    grp.scale.setScalar(jawScale);

    const mat = new THREE.MeshBasicMaterial({
      color: 0xfff3b0,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });

    const upperJaw = new THREE.Mesh(this.biteJawArcGeo, mat);
    upperJaw.position.set(0, 0.55, 0.25);
    upperJaw.rotation.z = Math.PI; // teeth point downward
    upperJaw.frustumCulled = false;

    const lowerJaw = new THREE.Mesh(this.biteJawArcGeo, mat);
    lowerJaw.position.set(0, -0.55, 0.25); // teeth point upward
    lowerJaw.frustumCulled = false;

    grp.add(upperJaw, lowerJaw);
    this.root.add(grp);
    this.biteSnapFxs.push({
      group: grp,
      upperJaw,
      lowerJaw,
      mat,
      age: 0,
      maxAge: 0.2,
    });

    // Burst of fast-eroding cel-shaded smoke puffs shooting out both sides of the jaws (scales count & reach!)
    const perpX = -dirZ;
    const perpZ = dirX;
    const puffCount = Math.max(2, Math.round(3 * countMul));
    const sparkCount = Math.max(4, Math.round(6 * countMul));
    for (const side of [-1, 1]) {
      const puff = new ParticleSystem({
        autoDestroy: true,
        looping: false,
        duration: 0.12,
        worldSpace: true,
        emissionOverTime: new ConstantValue(0),
        emissionBursts: [
          { time: 0, count: new ConstantValue(puffCount), cycle: 1, interval: 0.1, probability: 1 },
        ],
        shape: new ConeEmitter({
          radius: 0.18 * rMul,
          angle: Math.min(0.85, 0.45 * Math.pow(rMul, 0.35)),
          thickness: 0.85,
        }),
        startLife: new IntervalValue(0.25, 0.4),
        startSpeed: new IntervalValue(4.5 * spdMul, 8.5 * spdMul),
        startSize: new IntervalValue(0.95 * szMul, 1.55 * szMul),
        startRotation: new IntervalValue(0, Math.PI * 2),
        startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
        uTileCount: 4,
        vTileCount: 4,
        renderMode: RenderMode.BillBoard,
        material: this.smokeSpriteMat,
        behaviors: [
          new SizeOverLife(makeSmokeSizeCurve()),
          new FrameOverLife(makeLinearCurve(1, 15.9)),
          new RotationOverLife(new IntervalValue(-3.0, 3.0)),
          new LimitSpeedOverLife(makeLinearCurve(1.4 * rMul, 0.6 * rMul), 0.18 / dampDiv),
          new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.6)),
        ],
      });
      puff.emitter.position.set(
        mouthPos.x + perpX * side * 0.35 * rMul,
        mouthPos.y,
        mouthPos.z + perpZ * side * 0.35 * rMul,
      );
      puff.emitter.lookAt(
        mouthPos.x + (perpX * side * 1.4 + dirX * 0.5) * 4,
        mouthPos.y + 0.4,
        mouthPos.z + (perpZ * side * 1.4 + dirZ * 0.5) * 4,
      );
      this.registerTransient(puff);

      // Fiery golden-white & purple sparks snapping sideways from jaws
      for (let i = 0; i < sparkCount; i++) {
        const spd = (5.5 + Math.random() * 6.5) * spdMul;
        const spreadFwd = 0.25 + Math.random() * 0.65;
        this.emitDebris(
          mouthPos.x + perpX * side * 0.25 * rMul,
          mouthPos.y + (Math.random() - 0.5) * 0.35,
          mouthPos.z + perpZ * side * 0.25 * rMul,
          (perpX * side + dirX * spreadFwd) * spd,
          1.4 + Math.random() * 3.4,
          (perpZ * side + dirZ * spreadFwd) * spd,
          i % 3 === 0 ? 0xfff3b0 : i % 3 === 1 ? 0xffd93b : 0xa855f7,
          0.52,
          0.3,
          11,
          false,
        );
      }
    }

    // Consistent black-flame ground burn right underneath the Ferocious Bite impact zone
    this.spawnSmolderingPatch(
      mouthPos.x + dirX * 1.05 * Math.min(1.5, rMul),
      mouthPos.z + dirZ * 1.05 * Math.min(1.5, rMul),
      0.48,
      false,
      burnRadiusMult,
    );
  }

  /**
   * Emits a cel-shaded pixel smoke puff at any world position (used by farm chimney,
   * tree hits, and footstep accents). Zero marble spheres!
   */
  public emitSmokeDroplet(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale = 0.9,
    maxAge = 0.85,
  ): void {
    const sys = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.12,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(1),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new PointEmitter(),
      startLife: new ConstantValue(maxAge),
      startSpeed: new ConstantValue(Math.max(0.25, Math.hypot(vx, vy, vz))),
      startSize: new ConstantValue(Math.max(0.8, scale * 1.85)),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(0, 15.9)),
        new RotationOverLife(new IntervalValue(-2.0, 2.0)),
        new Noise(new ConstantValue(0.5), new ConstantValue(1.5), new ConstantValue(0.8)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.2)),
      ],
    });
    sys.emitter.position.set(x, y, z);
    const dirLen = Math.hypot(vx, vy, vz);
    if (dirLen > 0.05) {
      sys.emitter.lookAt(x + vx, y + vy, z + vz);
    }
    this.registerTransient(sys);
  }

  public emitDebris(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    scale = 0.9,
    maxAge = 0.75,
    gravity = 19,
    smokeTrail = false,
  ): void {
    const idx = this.debrisCursor;
    const p = this.debrisPool[idx];
    this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS_PARTICLES;

    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.rotX = Math.random() * Math.PI;
    p.rotY = Math.random() * Math.PI;
    p.vRot = (Math.random() - 0.5) * 14;
    p.scale = scale;
    p.age = 0;
    p.maxAge = maxAge;
    p.gravity = gravity;
    p.smokeTrail = smokeTrail;
    p.trailTimer = 0.04;
    p.color.setHex(colorHex);

    this.debrisInstanced.visible = true;
    this.debrisInstanced.setColorAt(idx, p.color);
    if (this.debrisInstanced.instanceColor) {
      this.debrisInstanced.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Spawns a heavy tan dust shock-ring, chunkier dirt clods, eroding dark cel-shaded smoke wisps,
   * and a bold fading 3-toed T-Rex footprint decal at the exact world-space coordinate of a planted foot.
   */
  public spawnFootPlantVfx(
    x: number,
    z: number,
    facing = 0,
    strength = 1,
    isRun = false,
  ): void {
    const s = THREE.MathUtils.clamp(strength, 0.5, 1.45);

    // Bold fading 3-toed T-Rex footprint decal stamped onto the dirt
    const printGroup = new THREE.Group();
    printGroup.position.set(x, 0.038, z);
    // Canvas toes point toward -Z after rotation.x = -PI/2; +PI aligns them with +facing travel dir
    printGroup.rotation.y = facing + Math.PI;
    const baseOpacity = 0.55;
    const printMat = new THREE.MeshBasicMaterial({
      map: this.footprintTex,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const printW = isRun ? 1.65 : 1.52;
    const printL = isRun ? 1.88 : 1.72;
    const printMesh = new THREE.Mesh(this.footprintGeo, printMat);
    printMesh.scale.set(printW, printL, 1);
    printMesh.rotation.x = -Math.PI / 2;
    printGroup.add(printMesh);
    this.pushScar({
      group: printGroup,
      age: 0,
      maxAge: 5.0,
      materials: [printMat],
      baseOpacity,
    });

    // Chunkier soil & tan dirt clods kicked outward and up from the stomp
    const clodCount = Math.max(2, Math.round((isRun ? 9 : 6) * this.particleScale));
    const clodColors = [0x6b4b2d, 0xcba16e, 0x9c7648];
    for (let i = 0; i < clodCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (1.6 + Math.random() * (isRun ? 3.2 : 2.3)) * s;
      this.emitDebris(
        x + Math.cos(a) * 0.45,
        0.14,
        z + Math.sin(a) * 0.45,
        Math.cos(a) * spd,
        (1.8 + Math.random() * (isRun ? 2.1 : 1.5)) * s,
        Math.sin(a) * spd,
        clodColors[i % clodColors.length],
        (isRun ? 0.78 : 0.68) * s,
        0.46,
        11.0,
      );
    }

    // Crisp low radial tan dust shock-ring hugging the ground at the exact planted foot
    const dustCount = Math.max(3, Math.round((isRun ? 11 : 7) * this.particleScale));
    const dustPuff = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.14,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(dustCount), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new CircleEmitter({ radius: 0.65, thickness: 0.35, mode: EmitterMode.Random }),
      startLife: new IntervalValue(0.32, 0.54),
      startSpeed: new IntervalValue(1.8 * s, 4.2 * s),
      startSize: new IntervalValue(0.9 * s, 1.5 * s),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(0.86, 0.7, 0.48, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.dustSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(0.82, 0.08)),
        new LimitSpeedOverLife(makeLinearCurve(1.0, 1.0), 0.16),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(0.94, 0.8, 0.58), 0],
              [new QVec3(0.72, 0.56, 0.36), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(1.6)),
      ],
    });
    dustPuff.emitter.position.set(x, 0.22, z);
    dustPuff.emitter.rotation.x = -Math.PI / 2;
    this.registerTransient(dustPuff);

    // Dark eroding storm-smoke wisps curling out heavily from the stomped ankle
    const wispCount = Math.max(3, Math.round((isRun ? 9 : 6) * this.particleScale));
    const smokeWisp = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.14,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(wispCount), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new CircleEmitter({ radius: 0.6, thickness: 0.4, mode: EmitterMode.Random }),
      startLife: new IntervalValue(0.55, 0.95),
      startSpeed: new IntervalValue(1.0, 2.5),
      startSize: new IntervalValue(1.35 * s, 2.25 * s),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(1, 15.9)),
        new RotationOverLife(new IntervalValue(-2.2, 2.2)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.4)),
      ],
    });
    smokeWisp.emitter.position.set(x, 0.34, z);
    smokeWisp.emitter.rotation.x = -Math.PI / 2;
    this.registerTransient(smokeWisp);

    // Translucent smoky ground mist pooling outward from each heavy stomp
    const mistCount = Math.max(2, Math.round((isRun ? 5 : 3) * this.particleScale));
    const footMist = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.14,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(mistCount), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new CircleEmitter({ radius: 0.72, thickness: 0.4, mode: EmitterMode.Random }),
      startLife: new IntervalValue(0.55, 0.95),
      startSpeed: new IntervalValue(1.2, 2.8),
      startSize: new IntervalValue(1.7 * s, 2.7 * s),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.mistSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(0.7, 1.35)),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.98, 1.04), 0],
              [new QVec3(0.82, 0.78, 0.88), 1],
            ],
            [
              [0, 0],
              [0.82, 0.2],
              [0.45, 0.65],
              [0, 1],
            ],
          ),
        ),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(1.1)),
      ],
    });
    footMist.emitter.position.set(x, 0.28, z);
    footMist.emitter.rotation.x = -Math.PI / 2;
    this.registerTransient(footMist);
  }

  public spawnFootstepDust(x: number, z: number): void {
    this.spawnFootPlantVfx(x, z, 0, 0.85);
  }

  private emitBuildingChunk(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    sx: number,
    sy: number,
    sz: number,
    colorHex: number,
    maxAge: number,
    gravity = 24,
    smokeTrail = false,
  ): void {
    const idx = this.buildingDebrisCursor;
    this.buildingDebrisCursor = (this.buildingDebrisCursor + 1) % MAX_BUILDING_DEBRIS;
    const p = this.buildingDebrisPool[idx];
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.rotX = Math.random() * Math.PI * 2;
    p.rotY = Math.random() * Math.PI * 2;
    p.rotZ = Math.random() * Math.PI * 2;
    p.vRotX = (Math.random() - 0.5) * 14;
    p.vRotY = (Math.random() - 0.5) * 14;
    p.vRotZ = (Math.random() - 0.5) * 12;
    p.sx = sx;
    p.sy = sy;
    p.sz = sz;
    p.age = 0;
    p.maxAge = maxAge;
    p.gravity = gravity;
    p.smokeTrail = smokeTrail;
    p.trailTimer = 0.04 + Math.random() * 0.06;
    p.color.setHex(colorHex);
    this.buildingDebrisInstanced.visible = true;
    this.buildingDebrisInstanced.setColorAt(idx, p.color);
    if (this.buildingDebrisInstanced.instanceColor) {
      this.buildingDebrisInstanced.instanceColor.needsUpdate = true;
    }
  }

  private pickChunkDims(material: StructureMaterial, idx: number): [number, number, number] {
    if (material === 'glass') {
      // Shimmering flat glass shards + occasional slender teal greenhouse frame bars
      return idx % 4 === 0
        ? [1.15 + Math.random() * 0.45, 0.14, 0.14]
        : [0.42 + Math.random() * 0.48, 0.07, 0.34 + Math.random() * 0.36];
    }
    if (material === 'metal') {
      // Bent corrugated roof/silo panels & steel trim bars
      return idx % 3 === 0
        ? [1.05 + Math.random() * 0.55, 0.1, 0.72 + Math.random() * 0.38]
        : [0.85 + Math.random() * 0.45, 0.16, 0.28 + Math.random() * 0.2];
    }
    // Wood / stone structures: long wooden planks, flat roof shingles, and chunky masonry blocks
    if (idx % 3 === 0) return [1.25 + Math.random() * 0.65, 0.18, 0.32 + Math.random() * 0.16];
    if (idx % 3 === 1) return [0.9 + Math.random() * 0.45, 0.12, 0.65 + Math.random() * 0.35];
    return [0.45 + Math.random() * 0.32, 0.34 + Math.random() * 0.24, 0.42 + Math.random() * 0.28];
  }

  /**
   * Non-lethal structural hit feedback: material-matched splinters/glass/metal sparks,
   * dark smoke, dust, and 1-2 consistent black-flame ground burn patches around the base.
   */
  public spawnBuildingDamageVfx(
    x: number,
    z: number,
    halfW: number,
    halfD: number,
    height: number,
    material: StructureMaterial,
    debrisColors: readonly number[],
    dirX: number,
    dirZ: number,
  ): void {
    const chunkCount = material === 'glass' ? 12 : 9;
    const spreadR = Math.max(halfW, halfD) * 0.75;
    for (let i = 0; i < chunkCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 4.0 + Math.random() * 7.5;
      const [sx, sy, sz] = this.pickChunkDims(material, i);
      const col = debrisColors[i % debrisColors.length] ?? 0x9b744b;
      this.emitBuildingChunk(
        x + (Math.random() - 0.5) * halfW * 1.1,
        0.9 + Math.random() * Math.min(height * 0.65, 4.2),
        z + (Math.random() - 0.5) * halfD * 1.1,
        Math.cos(a) * spd + dirX * 2.5,
        5.5 + Math.random() * 6.0,
        Math.sin(a) * spd + dirZ * 2.5,
        sx * 0.78,
        sy * 0.78,
        sz * 0.78,
        col,
        0.72 + Math.random() * 0.42,
        24,
        i % 3 === 0,
      );
    }

    // Crisp material spark accent for glass & metal
    if (material === 'glass' || material === 'metal') {
      const sparkHex = material === 'glass' ? 0xe6fbff : 0xffd93b;
      for (let i = 0; i < 8; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 4.5 + Math.random() * 7.5;
        this.emitDebris(
          x + (Math.random() - 0.5) * spreadR,
          1.2 + Math.random() * 2.2,
          z + (Math.random() - 0.5) * spreadR,
          Math.cos(a) * spd,
          4.2 + Math.random() * 5.2,
          Math.sin(a) * spd,
          i % 2 === 0 ? sparkHex : 0xff8c24,
          0.45,
          0.48,
          18,
        );
      }
    }

    for (let i = 0; i < 5; i++) {
      this.emitSmokeDroplet(
        x + (Math.random() - 0.5) * halfW * 1.2,
        1.1 + Math.random() * 2.2,
        z + (Math.random() - 0.5) * halfD * 1.2,
        (Math.random() - 0.5) * 2.4,
        2.0 + Math.random() * 1.8,
        (Math.random() - 0.5) * 2.4,
        1.1 + Math.random() * 0.55,
        0.82,
      );
    }
    this.spawnHitDustPuff(x, 0.85, z, 6, 1.35);

    // 1-2 consistent black-flame smoldering ground patches around the damaged base
    const basePatches = 2;
    for (let i = 0; i < basePatches; i++) {
      const ang = Math.random() * Math.PI * 2;
      const px = x + Math.cos(ang) * (halfW * 0.65 + 0.5);
      const pz = z + Math.sin(ang) * (halfD * 0.65 + 0.5);
      this.spawnSmolderingPatch(px, pz, 0.72);
    }
  }

  /**
   * Catastrophic building demolition VFX: pooled material-matched structural chunks,
   * heavy rolling dust & dark cel-shaded smoke, and 2-4 consistent black-flame burn patches.
   */
  public spawnBuildingCollapseVfx(
    x: number,
    z: number,
    halfW: number,
    halfD: number,
    height: number,
    tier: 2 | 3,
    material: StructureMaterial,
    debrisColors: readonly number[],
    dirX: number,
    dirZ: number,
  ): void {
    const chunkCount = tier === 3 ? 34 : 24;
    for (let i = 0; i < chunkCount; i++) {
      const a = (i / chunkCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const spd = (tier === 3 ? 6.5 : 5.2) + Math.random() * 9.5;
      const [sx, sy, sz] = this.pickChunkDims(material, i);
      const col = debrisColors[i % debrisColors.length] ?? 0x8f663e;
      this.emitBuildingChunk(
        x + (Math.random() - 0.5) * halfW * 1.4,
        0.8 + Math.random() * Math.min(height * 0.75, 5.5),
        z + (Math.random() - 0.5) * halfD * 1.4,
        Math.cos(a) * spd + dirX * 3.2,
        6.5 + Math.random() * 8.5,
        Math.sin(a) * spd + dirZ * 3.2,
        sx,
        sy,
        sz,
        col,
        0.95 + Math.random() * 0.65,
        24,
        i % 3 === 0,
      );
    }

    // Extra shimmering glass sparkles or fiery metal sparks
    const sparkCount = material === 'glass' ? 18 : material === 'metal' ? 16 : 10;
    for (let i = 0; i < sparkCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 5.0 + Math.random() * 10.5;
      const col =
        material === 'glass'
          ? i % 2 === 0
            ? 0xe8fdff
            : 0x9ce3ec
          : i % 2 === 0
            ? 0xffd93b
            : 0xff6a00;
      this.emitDebris(
        x + (Math.random() - 0.5) * halfW * 1.1,
        1.0 + Math.random() * 2.8,
        z + (Math.random() - 0.5) * halfD * 1.1,
        Math.cos(a) * spd,
        5.0 + Math.random() * 6.5,
        Math.sin(a) * spd,
        col,
        0.52,
        0.65,
        18,
      );
    }

    // Heavy rolling dark cel-shaded smoke + dusty demolition billow
    const smokeCount = tier === 3 ? 16 : 11;
    for (let i = 0; i < smokeCount; i++) {
      const a = (i / smokeCount) * Math.PI * 2 + Math.random() * 0.3;
      const spd = 2.6 + Math.random() * 4.5;
      this.emitSmokeDroplet(
        x + Math.cos(a) * halfW * 0.6,
        0.8 + Math.random() * 2.4,
        z + Math.sin(a) * halfD * 0.6,
        Math.cos(a) * spd,
        2.4 + Math.random() * 2.4,
        Math.sin(a) * spd,
        1.45 + Math.random() * 0.75,
        1.05 + Math.random() * 0.35,
      );
    }
    this.spawnHitDustPuff(x, 1.0, z, tier === 3 ? 14 : 10, tier === 3 ? 2.2 : 1.75);

    // 2-4 consistent black-flame smoldering ground patches across the charred rubble footprint
    const burnCount = tier === 3 ? 4 : 3;
    for (let i = 0; i < burnCount; i++) {
      const ang = (i / burnCount) * Math.PI * 2 + Math.random() * 0.5;
      const radX = halfW * (0.35 + Math.random() * 0.55);
      const radZ = halfD * (0.35 + Math.random() * 0.55);
      this.spawnSmolderingPatch(x + Math.cos(ang) * radX, z + Math.sin(ang) * radZ, 0.9);
    }
  }

  /**
   * Secondary crash burst when a toppling tall structure (Silo, Windmill, Water Tower) slams into the dirt.
   */
  public spawnBuildingToppleSlamVfx(
    x: number,
    z: number,
    material: StructureMaterial,
    debrisColors: readonly number[],
  ): void {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 4.5 + Math.random() * 8.0;
      const [sx, sy, sz] = this.pickChunkDims(material, i);
      this.emitBuildingChunk(
        x + (Math.random() - 0.5) * 2.2,
        0.5 + Math.random() * 1.1,
        z + (Math.random() - 0.5) * 2.2,
        Math.cos(a) * spd,
        4.8 + Math.random() * 6.5,
        Math.sin(a) * spd,
        sx * 0.92,
        sy * 0.92,
        sz * 0.92,
        debrisColors[i % debrisColors.length] ?? 0x8f9da6,
        0.85 + Math.random() * 0.45,
        24,
        i % 4 === 0,
      );
    }
    this.spawnHitDustPuff(x, 0.8, z, 10, 1.85);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.emitSmokeDroplet(
        x + Math.cos(a) * 1.2,
        0.7,
        z + Math.sin(a) * 1.2,
        Math.cos(a) * 3.4,
        2.2 + Math.random() * 1.8,
        Math.sin(a) * 3.4,
        1.35,
        0.95,
      );
    }
    this.spawnSmolderingPatch(x, z, 0.85);
  }

  public spawnWoodBurst(x: number, z: number, colorHex: number): void {
    const count = Math.max(5, Math.round(12 * this.particleScale));
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 3.5 + Math.random() * 6.5;
      this.emitDebris(
        x + (Math.random() - 0.5) * 0.6,
        0.55 + Math.random() * 0.6,
        z + (Math.random() - 0.5) * 0.6,
        Math.cos(a) * spd,
        5.5 + Math.random() * 5.0,
        Math.sin(a) * spd,
        colorHex,
        0.95 + Math.random() * 0.65,
        0.75 + Math.random() * 0.35,
        22,
      );
    }
    this.spawnHitDustPuff(x, 0.7, z, 5, 0.95);
  }

  public spawnTreeSnapVfx(
    x: number,
    canopyY: number,
    z: number,
    dirX: number,
    dirZ: number,
    scale = 1,
  ): void {
    const palette = [0x3d2817, 0x1c1522, 0x2f5a20, 0xff6a00, 0xffb82e];
    const count = Math.max(5, Math.round(10 * this.particleScale));
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 1.6;
      const spd = (3.8 + Math.random() * 5.8) * Math.min(1.4, Math.sqrt(scale));
      this.emitDebris(
        x + (Math.random() - 0.5) * 1.1 * scale,
        (0.9 + Math.random() * 1.6) * scale,
        z + (Math.random() - 0.5) * 1.1 * scale,
        (dirX - dirZ * spread) * spd,
        4.2 + Math.random() * 4.5,
        (dirZ + dirX * spread) * spd,
        palette[i % palette.length],
        (0.75 + Math.random() * 0.45) * Math.min(1.25, scale),
        0.72 + Math.random() * 0.35,
        18,
        i % 3 === 0,
      );
    }
    for (let i = 0; i < 6; i++) {
      this.emitSmokeDroplet(
        x + (Math.random() - 0.5) * 2.2 * scale,
        canopyY * (0.6 + Math.random() * 0.45),
        z + (Math.random() - 0.5) * 2.2 * scale,
        dirX * 1.4 + (Math.random() - 0.5) * 1.4,
        1.6 + Math.random() * 1.5,
        dirZ * 1.4 + (Math.random() - 0.5) * 1.4,
        1.15 * Math.min(1.3, scale),
        1.05,
      );
    }
  }

  public spawnTreeFallSlamVfx(x: number, z: number, scale = 1): void {
    const palette = [0x3d2817, 0x1c1522, 0x2f5a20, 0xff6a00, 0xffb82e];
    const count = Math.max(6, Math.round(12 * this.particleScale));
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const spd = 3.2 + Math.random() * 5.8;
      this.emitDebris(
        x + Math.cos(a) * 0.6,
        0.45 + Math.random() * 0.4,
        z + Math.sin(a) * 0.6,
        Math.cos(a) * spd,
        4.0 + Math.random() * 4.2,
        Math.sin(a) * spd,
        palette[i % palette.length],
        (0.7 + Math.random() * 0.45) * Math.min(1.25, scale),
        0.65 + Math.random() * 0.35,
        19,
        i % 3 === 0,
      );
    }
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2;
      this.emitSmokeDroplet(
        x + Math.cos(a) * 0.9 * scale,
        0.55 + Math.random() * 0.4,
        z + Math.sin(a) * 0.9 * scale,
        Math.cos(a) * 1.5,
        1.8 + Math.random() * 1.3,
        Math.sin(a) * 1.5,
        1.25 * Math.min(1.3, scale),
        1.0,
      );
    }
    this.spawnSmolderingPatch(x, z, 0.72, false, 1.0);
  }

  public spawnElectricSparks(x: number, y: number, z: number): void {
    const sparkCount = Math.max(7, Math.round(16 * this.particleScale));
    for (let i = 0; i < sparkCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 4.0 + Math.random() * 8.0;
      this.emitDebris(
        x,
        y,
        z,
        Math.cos(a) * spd,
        2.5 + Math.random() * 6.0,
        Math.sin(a) * spd,
        i % 2 === 0 ? 0xffe45e : 0xfffce0,
        0.65,
        0.42,
        16,
      );
    }
    // Brief HDR golden-white electric spark flash + crisp ember burst on utility pole snap
    const flash = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.16,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(4), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new SphereEmitter({ radius: 0.45, thickness: 0.5 }),
      startLife: new IntervalValue(0.14, 0.24),
      startSpeed: new IntervalValue(0.8, 2.8),
      startSize: new IntervalValue(1.45, 2.25),
      startColor: new ConstantColor(new QVec4(1.0, 0.94, 0.52, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.flashSpriteMat,
      behaviors: [new SizeOverLife(makeLinearCurve(1.0, 0.08))],
    });
    flash.emitter.position.set(x, y, z);
    this.registerTransient(flash);

    const hdrSparks = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.18,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(Math.max(6, Math.round(14 * this.particleScale))), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new SphereEmitter({ radius: 0.35, thickness: 0.6 }),
      startLife: new IntervalValue(0.24, 0.48),
      startSpeed: new IntervalValue(5.0, 11.5),
      startSize: new IntervalValue(0.22, 0.42),
      startColor: new ConstantColor(new QVec4(1.0, 0.96, 0.72, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.sparkSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.0, 0.1)),
        new ApplyForce(new QVec3(0, -1, 0), new ConstantValue(14.0)),
      ],
    });
    hdrSparks.emitter.position.set(x, y, z);
    this.registerTransient(hdrSparks);
  }

  public spawnCropLeaves(x: number, z: number): void {
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      this.emitDebris(
        x,
        0.3,
        z,
        Math.cos(a) * 2.8,
        3.2 + Math.random() * 2.5,
        Math.sin(a) * 2.8,
        i % 2 === 0 ? 0x6ba63e : 0x8cc24f,
        0.62,
        0.55,
        16,
      );
    }
  }

  private spawnHitDustPuff(x: number, y: number, z: number, count: number, size: number): void {
    if (this.treeBurstCooldown > 0 && count <= 5) return;
    const puff = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.15,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(count), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new SphereEmitter({ radius: 0.55, thickness: 0.6 }),
      startLife: new IntervalValue(0.35, 0.65),
      startSpeed: new IntervalValue(2.5, 5.5),
      startSize: new IntervalValue(size * 0.9, size * 1.55),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(0.84, 0.68, 0.45, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.dustSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(0.8, 0.05)),
        new LimitSpeedOverLife(makeLinearCurve(1.1, 1.1), 0.15),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.2)),
      ],
    });
    puff.emitter.position.set(x, y, z);
    this.registerTransient(puff);
  }

  /**
   * PRESET 2: METEOR SLAM IMPACT (Stage 1 Dark Smoke vs. Stage 2 Blazing Cataclysm Wave 1)
   * - Spawns a pooled jagged charred crater capped strictly at max 3 active:
   *   Stage 1: dark charcoal scorch fading cleanly over 3.8s-4.9s.
   *   Stage 2: 1.38x larger jagged crater with glowing molten orange-amber fissures cooling
   *            smoothly over 4.6s-5.9s while streaming thin dark smoke wisps & tiny sparks.
   */
  public spawnMeteorCrater(
    x: number,
    z: number,
    stage: 1 | 2 = 1,
    radiusMult = 1.0,
    burnRadiusMult = 1.0,
  ): void {
    const isStage2 = stage === 2;
    const rMul = Math.max(0.75, radiusMult);
    const bMul = Math.max(0.75, burnRadiusMult);
    // Cap strictly to max 3 active smoldering craters so the map always stays clean
    if (this.meteorCraters.length >= MAX_METEOR_CRATERS) {
      const oldest = this.meteorCraters.shift()!;
      oldest.material.dispose();
      this.root.remove(oldest.mesh);
    }

    const craterBundle = createSmolderingCraterMaterial(Math.random() * 50.0, isStage2);
    const craterMesh = new THREE.Mesh(this.craterPlaneGeo, craterBundle.material);
    craterMesh.position.set(x, 0.036, z);
    craterMesh.rotation.y = Math.random() * Math.PI * 2;
    craterMesh.scale.setScalar((isStage2 ? 1.38 : 1.0) * rMul);
    craterMesh.frustumCulled = false;
    this.root.add(craterMesh);

    this.meteorCraters.push({
      mesh: craterMesh,
      material: craterBundle.material,
      uniforms: craterBundle.uniforms,
      x,
      z,
      age: 0,
      maxAge: isStage2 ? 4.6 + Math.random() * 1.3 : 3.8 + Math.random() * 1.1,
      wispTimer: 0.16,
      isStage2,
    });

    // Consistent black-flame smoldering ground patches burning around the Meteor Slam crater rim!
    const szMul = Math.min(1.22, 1 + (rMul - 1) * 0.14);
    const spdMul = Math.pow(rMul, 0.92);
    const lifeMul = Math.pow(rMul, 0.24);
    const limitMul = Math.pow(rMul, 1.05);
    const dampDiv = Math.pow(rMul, 0.35);
    const countMul = Math.min(2.6, Math.pow(rMul, 1.15)) * this.particleScale;
    const rimFireCount = Math.min(12, Math.round((isStage2 ? 7 : 5) * Math.min(2.0, rMul)));
    const waveStartR = (isStage2 ? 1.7 : 1.4) * rMul;
    const waveEndR = (isStage2 ? 6.8 : 5.4) * rMul;
    const waveExp = 1 - Math.exp(-3.8 * 0.34);
    const patchBurnMul = Math.min(1.3, 1 + (bMul - 1) * 0.16);
    for (let i = 0; i < rimFireCount; i++) {
      const ang = (i / rimFireCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const rad = ((isStage2 ? 2.1 : 1.7) + Math.random() * (isStage2 ? 2.4 : 1.8)) * rMul;
      const normR = Math.max(0, Math.min(0.95, (rad - waveStartR) / Math.max(0.5, waveEndR - waveStartR)));
      const delay = normR <= 0.02 ? 0 : Math.min(0.32, -Math.log(Math.max(0.05, 1 - normR * waveExp)) / 3.8);
      const px = x + Math.cos(ang) * rad;
      const pz = z + Math.sin(ang) * rad;
      if (delay <= 0.01) {
        this.spawnSmolderingPatch(px, pz, isStage2 ? 1.0 : 0.72, false, patchBurnMul);
      } else if (this.delayedFirePatches.length < 32) {
        this.delayedFirePatches.push({ x: px, z: pz, power: isStage2 ? 1.0 : 0.72, burnRadiusMult: patchBurnMul, delay });
      }
    }

    // Stage 2 Wave 1 — Blazing Ember Fountain + Charred Tumbling Debris (scales count & travel radius!)
    if (isStage2) {
      const emberFountain = new ParticleSystem({
        autoDestroy: true,
        looping: false,
        duration: 0.22,
        worldSpace: true,
        emissionOverTime: new ConstantValue(0),
        emissionBursts: [
          {
            time: 0,
            count: new ConstantValue(Math.max(18, Math.round(42 * countMul))),
            cycle: 1,
            interval: 0.1,
            probability: 1,
          },
        ],
        shape: new ConeEmitter({ radius: 1.85 * rMul, angle: 0.78, thickness: 0.85 }),
        startLife: new IntervalValue(0.68 * lifeMul, 1.18 * lifeMul),
        startSpeed: new IntervalValue(10.5 * spdMul, 22.0 * spdMul),
        startSize: new IntervalValue(0.34 * szMul, 0.72 * szMul),
        startRotation: new IntervalValue(0, Math.PI * 2),
        startColor: new ConstantColor(new QVec4(1.0, 0.94, 0.68, 1)),
        renderMode: RenderMode.BillBoard,
        material: this.sparkSpriteMat,
        behaviors: [
          new SizeOverLife(makeLinearCurve(1.08, 0.12)),
          new LimitSpeedOverLife(makeLinearCurve(2.4 * limitMul, 0.85 * limitMul), 0.15 / dampDiv),
          new ColorOverLife(
            new Gradient(
              [
                [new QVec3(1.0, 0.953, 0.69), 0],
                [new QVec3(1.0, 0.851, 0.231), 0.34],
                [new QVec3(1.0, 0.416, 0.0), 0.72],
                [new QVec3(0.42, 0.14, 0.05), 1],
              ],
              [
                [1, 0],
                [1, 1],
              ],
            ),
          ),
          new Noise(new ConstantValue(0.75), new ConstantValue(2.6), new ConstantValue(1.0)),
          new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(4.5)),
        ],
      });
      emberFountain.emitter.position.set(x, 0.65, z);
      emberFountain.emitter.rotation.x = -Math.PI / 2;
      this.registerTransient(emberFountain);

      // Tumbling charred burning debris chunks launched high out of the Wave 1 crater
      const charredCount = Math.min(44, Math.max(10, Math.round(18 * countMul)));
      for (let i = 0; i < charredCount; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = (6.5 + Math.random() * 10.5) * spdMul;
        this.emitDebris(
          x + Math.cos(a) * 1.4 * rMul,
          0.45,
          z + Math.sin(a) * 1.4 * rMul,
          Math.cos(a) * spd,
          7.5 + Math.random() * 6.5,
          Math.sin(a) * spd,
          i % 3 === 0 ? 0xff6a00 : i % 3 === 1 ? 0x251e38 : 0x140f1d,
          1.05 + Math.random() * 0.65,
          0.95,
          18,
          i % 2 === 0,
        );
      }
    }

    // Flying ragged dark ink shreds scattering fast past the 360° dark smoke wave surge (Ref Image 7!)
    const inkShreds = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.22,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(16, Math.round(38 * countMul))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 1.5 * rMul, thickness: 0.85 }),
      startLife: new IntervalValue(0.48 * lifeMul, 0.95 * lifeMul),
      startSpeed: new IntervalValue(9.5 * spdMul, 21.0 * spdMul),
      startSize: new IntervalValue(0.7 * szMul, 1.5 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.05, 0.2)),
        new FrameOverLife(makeLinearCurve(10, 15.9)),
        new RotationOverLife(new IntervalValue(-4.0, 4.0)),
        new LimitSpeedOverLife(makeLinearCurve(2.2 * limitMul, 1.0 * limitMul), 0.14 / dampDiv),
        new Noise(new ConstantValue(0.68), new ConstantValue(2.2), new ConstantValue(0.95)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.6)),
      ],
    });
    inkShreds.emitter.position.set(x, 0.8, z);
    this.registerTransient(inkShreds);

    // Compact inner settling dark smoke veil bridging cleanly into Phase 6 T-Rex crouch reform
    const smokeBurst = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.25,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0.05,
          count: new ConstantValue(Math.max(10, Math.round(18 * countMul))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 1.2 * rMul, thickness: 0.85 }),
      startLife: new IntervalValue(0.65 * lifeMul, 1.15 * lifeMul),
      startSpeed: new IntervalValue(2.5 * spdMul, 6.2 * spdMul),
      startSize: new IntervalValue(1.85 * szMul, 3.0 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(0, 15.9)),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.02, 1.0, 1.05), 0],
              [new QVec3(0.9, 0.88, 0.94), 0.45],
              [new QVec3(0.7, 0.66, 0.76), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new RotationOverLife(new IntervalValue(-2.8, 2.8)),
        new LimitSpeedOverLife(makeLinearCurve(1.4 * limitMul, 1.4 * limitMul), 0.14 / dampDiv),
        new Noise(new ConstantValue(0.55), new ConstantValue(2.0), new ConstantValue(0.9)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(4.2)),
      ],
    });
    smokeBurst.emitter.position.set(x, 0.75, z);
    this.registerTransient(smokeBurst);

    // Brief pale-yellow/white crater core flash (NO giant orange fireball!)
    const coreFlash = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.14,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.min(8, Math.max(3, Math.round(4 * Math.min(2.0, rMul))))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 0.45 * Math.min(1.8, rMul), thickness: 0.4 }),
      startLife: new IntervalValue(0.1, 0.16),
      startSpeed: new IntervalValue(1.0, 3.0),
      startSize: new IntervalValue(2.4 * szMul, 3.6 * szMul),
      startColor: new ConstantColor(new QVec4(1.0, 0.96, 0.72, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.flashSpriteMat,
      behaviors: [
        new SizeOverLife(
          new PiecewiseBezier([
            [new Bezier(0.65, 1.25, 1.0, 0.06), 0],
          ]),
        ),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.96, 0.76), 0],
              [new QVec3(1.0, 0.85, 0.25), 0.6],
              [new QVec3(0.45, 0.38, 0.56), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
      ],
    });
    coreFlash.emitter.position.set(x, 0.95, z);
    this.registerTransient(coreFlash);

    // 3. Outward-rolling tan dust ring
    const dustRing = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.22,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(14, Math.round(26 * countMul))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new CircleEmitter({
        radius: 2.1 * rMul,
        thickness: 0.25,
        mode: EmitterMode.Random,
      }),
      startLife: new IntervalValue(0.42 * lifeMul, 0.78 * lifeMul),
      startSpeed: new IntervalValue(6.5 * spdMul, 12.5 * spdMul),
      startSize: new IntervalValue(1.35 * szMul, 2.35 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(0.84, 0.67, 0.45, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.dustSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(0.85, 0.06)),
        new LimitSpeedOverLife(makeLinearCurve(1.5 * limitMul, 1.5 * limitMul), 0.14 / dampDiv),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(0.92, 0.78, 0.55), 0],
              [new QVec3(0.7, 0.54, 0.34), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.6)),
      ],
    });
    dustRing.emitter.position.set(x, 0.35, z);
    dustRing.emitter.rotation.x = -Math.PI / 2;
    this.registerTransient(dustRing);

    // 4. Expanding translucent storm-smoke shock-fog ring
    const mistRing = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.22,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(12, Math.round(22 * countMul))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new CircleEmitter({
        radius: 1.9 * rMul,
        thickness: 0.35,
        mode: EmitterMode.Random,
      }),
      startLife: new IntervalValue(0.9 * lifeMul, 1.5 * lifeMul),
      startSpeed: new IntervalValue(5.0 * spdMul, 10.5 * spdMul),
      startSize: new IntervalValue(2.8 * szMul, 4.8 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.mistSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(0.75, 1.45)),
        new LimitSpeedOverLife(makeLinearCurve(1.4 * limitMul, 1.4 * limitMul), 0.14 / dampDiv),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.98, 1.04), 0],
              [new QVec3(0.82, 0.78, 0.88), 1],
            ],
            [
              [0, 0],
              [0.85, 0.16],
              [0.52, 0.62],
              [0, 1],
            ],
          ),
        ),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.0)),
      ],
    });
    mistRing.emitter.position.set(x, 0.55, z);
    mistRing.emitter.rotation.x = -Math.PI / 2;
    this.registerTransient(mistRing);

    // Physical dirt & rock chunks kicked outward
    const rockCount = Math.min(54, Math.max(12, Math.round(24 * countMul)));
    for (let i = 0; i < rockCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (4.5 + Math.random() * 6.5) * spdMul;
      this.emitDebris(
        x + Math.cos(a) * 1.1 * rMul,
        0.3,
        z + Math.sin(a) * 1.1 * rMul,
        Math.cos(a) * spd,
        3.2 + Math.random() * 4.0,
        Math.sin(a) * spd,
        i % 3 === 0 ? 0x6f5135 : 0xcfa36f,
        0.95 + Math.random() * 0.6,
        0.65,
        14,
      );
    }
  }

  /**
   * Stage 2 Wave 2 — Rolling Aftershock Ring (t = 0.14s, expanding out to ~1.7x Stage 1 radius):
   * Ground-hugging surging dark-violet smoke plumes, flickering orange ground sparks, and tan dust waves!
   */
  public spawnMeteorAftershock(
    x: number,
    z: number,
    radiusMult = 1.0,
    burnRadiusMult = 1.0,
  ): void {
    const rMul = Math.max(0.75, radiusMult);
    const bMul = Math.max(0.75, burnRadiusMult);
    const szMul = Math.min(1.22, 1 + (rMul - 1) * 0.12);
    const spdMul = Math.pow(rMul, 0.96);
    const lifeMul = Math.pow(rMul, 0.24);
    const limitMul = Math.pow(rMul, 1.1);
    const dampDiv = Math.pow(rMul, 0.36);
    const countMul = Math.min(2.8, Math.pow(rMul, 1.2)) * this.particleScale;
    // 1. Surging dark-violet smoke ring sweeping outward along the ground
    const smokeWave = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.2,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(Math.max(14, Math.round(28 * countMul))), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new CircleEmitter({ radius: 3.2 * rMul, thickness: 0.35, mode: EmitterMode.Random }),
      startLife: new IntervalValue(0.62 * lifeMul, 1.15 * lifeMul),
      startSpeed: new IntervalValue(14.0 * spdMul, 23.0 * spdMul),
      startSize: new IntervalValue(2.1 * szMul, 3.6 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.96, 1.04, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(0, 15.9)),
        new RotationOverLife(new IntervalValue(-3.2, 3.2)),
        new LimitSpeedOverLife(makeLinearCurve(2.2 * limitMul, 1.4 * limitMul), 0.14 / dampDiv),
        new Noise(new ConstantValue(0.65), new ConstantValue(2.4), new ConstantValue(1.0)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.8)),
      ],
    });
    smokeWave.emitter.position.set(x, 0.52, z);
    smokeWave.emitter.rotation.x = -Math.PI / 2;
    this.registerTransient(smokeWave);

    // 2. Flickering orange-gold ground sparks shooting outward across the aftershock perimeter
    const sparkWave = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.18,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(Math.max(18, Math.round(36 * countMul))), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new CircleEmitter({ radius: 3.0 * rMul, thickness: 0.4, mode: EmitterMode.Random }),
      startLife: new IntervalValue(0.45 * lifeMul, 0.88 * lifeMul),
      startSpeed: new IntervalValue(15.0 * spdMul, 26.0 * spdMul),
      startSize: new IntervalValue(0.32 * szMul, 0.68 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.92, 0.62, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.sparkSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.05, 0.1)),
        new LimitSpeedOverLife(makeLinearCurve(2.4 * limitMul, 1.0 * limitMul), 0.15 / dampDiv),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.953, 0.69), 0],
              [new QVec3(1.0, 0.851, 0.231), 0.35],
              [new QVec3(1.0, 0.416, 0.0), 0.78],
              [new QVec3(0.45, 0.16, 0.06), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new Noise(new ConstantValue(0.6), new ConstantValue(2.0), new ConstantValue(0.9)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.4)),
      ],
    });
    sparkWave.emitter.position.set(x, 0.38, z);
    sparkWave.emitter.rotation.x = -Math.PI / 2;
    this.registerTransient(sparkWave);

    // 3. Fast wide outward-rolling tan dust shockwave
    const dustWave = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.2,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(Math.max(16, Math.round(32 * countMul))), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new CircleEmitter({ radius: 3.4 * rMul, thickness: 0.35, mode: EmitterMode.Random }),
      startLife: new IntervalValue(0.5 * lifeMul, 0.92 * lifeMul),
      startSpeed: new IntervalValue(13.0 * spdMul, 21.0 * spdMul),
      startSize: new IntervalValue(1.65 * szMul, 2.85 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(0.86, 0.69, 0.47, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.dustSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(0.9, 0.06)),
        new LimitSpeedOverLife(makeLinearCurve(1.8 * limitMul, 1.5 * limitMul), 0.14 / dampDiv),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.8)),
      ],
    });
    dustWave.emitter.position.set(x, 0.35, z);
    dustWave.emitter.rotation.x = -Math.PI / 2;
    this.registerTransient(dustWave);

    // Outward-spraying radial ember/dirt debris reinforcing the expanded aftershock perimeter
    const debrisCount = Math.min(32, Math.max(8, Math.round(12 * countMul)));
    for (let i = 0; i < debrisCount; i++) {
      const a = (i / debrisCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = (11 + Math.random() * 10) * spdMul;
      const startR = 3.2 * rMul;
      this.emitDebris(
        x + Math.cos(a) * startR,
        0.35,
        z + Math.sin(a) * startR,
        Math.cos(a) * spd,
        3.0 + Math.random() * 4.2,
        Math.sin(a) * spd,
        i % 3 === 0 ? 0xffb82e : i % 3 === 1 ? 0xff6a00 : 0x6f5135,
        0.65 + Math.random() * 0.45,
        0.68,
        16,
        i % 4 === 0,
      );
    }

    // Outer smoldering black-flame patches ignited as the Stage 2 Wave 2 Aftershock ring passes!
    const afterPatchCount = Math.min(12, Math.round(6 * Math.min(2.0, rMul)));
    const afterStartR = 2.8 * rMul;
    const afterEndR = 10.0 * rMul;
    const afterExp = 1 - Math.exp(-3.1 * 0.44);
    const afterPatchBurnMul = Math.min(1.3, 1 + (bMul - 1) * 0.16);
    for (let i = 0; i < afterPatchCount; i++) {
      const ang = (i / afterPatchCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.38;
      const rad = (5.4 + Math.random() * 3.2) * rMul;
      const normR = Math.max(0, Math.min(0.95, (rad - afterStartR) / Math.max(0.5, afterEndR - afterStartR)));
      const delay = Math.min(0.42, -Math.log(Math.max(0.05, 1 - normR * afterExp)) / 3.1);
      if (this.delayedFirePatches.length < 32) {
        this.delayedFirePatches.push({
          x: x + Math.cos(ang) * rad,
          z: z + Math.sin(ang) * rad,
          power: 0.88,
          burnRadiusMult: afterPatchBurnMul,
          delay,
        });
      }
    }
  }

  /**
   * Stage 2 Phase 6 Predator Roar Finisher exhale: compact dark smoke puff + golden sparks from open jaws.
   */
  public spawnRoarExhaleVfx(mouthPos: THREE.Vector3, dirX: number, dirZ: number): void {
    const smokeExhale = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.14,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(10), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new ConeEmitter({ radius: 0.28, angle: 0.42, thickness: 0.85 }),
      startLife: new IntervalValue(0.36, 0.62),
      startSpeed: new IntervalValue(6.5, 13.0),
      startSize: new IntervalValue(1.25, 2.1),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(1, 15.9)),
        new RotationOverLife(new IntervalValue(-2.8, 2.8)),
        new LimitSpeedOverLife(makeLinearCurve(1.8, 1.0), 0.16),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.4)),
      ],
    });
    smokeExhale.emitter.position.copy(mouthPos);
    smokeExhale.emitter.lookAt(
      mouthPos.x + dirX * 8,
      mouthPos.y + 1.2,
      mouthPos.z + dirZ * 8,
    );
    this.registerTransient(smokeExhale);

    for (let i = 0; i < 14; i++) {
      const spread = (Math.random() - 0.5) * 0.95;
      const spd = 7.0 + Math.random() * 9.0;
      this.emitDebris(
        mouthPos.x,
        mouthPos.y,
        mouthPos.z,
        (dirX - dirZ * spread) * spd,
        2.2 + Math.random() * 3.8,
        (dirZ + dirX * spread) * spd,
        i % 3 === 0 ? 0xfff3b0 : i % 3 === 1 ? 0xffd93b : 0xff6a00,
        0.48,
        0.42,
        8.5,
        false,
      );
    }
  }

  /**
   * PRESET 4: SMOKE SLASH PLUMES
   * 4 surging serrated waves of cel-shaded eroding dark smoke (CSM) paired with
   * `three.quarks` billowing smoke plume emitters following each wave path.
   */
  public spawnSmokeSlashWaves(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    radiusMult = 1.0,
    burnRadiusMult = 1.0,
  ): void {
    const rMul = Math.max(0.75, radiusMult);
    const bMul = Math.max(0.75, burnRadiusMult);
    const bladeSize = Math.min(1.22, 1 + (rMul - 1) * 0.14);
    const waveCount = Math.min(7, Math.max(4, Math.round(4 * Math.pow(rMul, 0.72))));
    const halfSpan = 2.25 * rMul;
    const waveSpeed = 28.0 * Math.pow(rMul, 0.45);
    const waveMaxAge = 0.46 * Math.pow(rMul, 0.27);
    const plumeRate = Math.max(
      36,
      Math.round(82 * Math.min(1.55, 0.75 + 0.25 * rMul) * this.particleScale),
    );
    const yaw = Math.atan2(dirX, dirZ);
    const perpX = -dirZ;
    const perpZ = dirX;

    for (let idx = 0; idx < waveCount; idx++) {
      const frac = waveCount === 1 ? 0 : -1 + (2 * idx) / (waveCount - 1);
      const lat = frac * halfSpan;
      const lead = 0.45 - 0.9 * frac * frac;
      const matBundle = this.slashErodeMatPool[idx % this.slashErodeMatPool.length];
      const grp = new THREE.Group();
      const startX = x + perpX * lat + dirX * lead;
      const startZ = z + perpZ * lat + dirZ * lead;
      grp.position.set(startX, 0.92, startZ);
      grp.rotation.y = yaw;

      // Primary serrated dark cel-shaded smoke scythe blade (CSM + FBM erosion)
      const mainClaw = new THREE.Mesh(this.clawGeo, matBundle.material);
      mainClaw.scale.set(1.25 * bladeSize, 1.32 * bladeSize, 1.55 * bladeSize);
      mainClaw.castShadow = true;
      grp.add(mainClaw);

      // Accompanying three.quarks billowing plume emitter trailing the slashing blade
      const plumeSystem = new ParticleSystem({
        duration: waveMaxAge,
        looping: false,
        autoDestroy: true,
        worldSpace: true,
        emissionOverTime: new ConstantValue(plumeRate),
        shape: new SphereEmitter({
          radius: 0.65 * Math.min(1.35, 1 + (rMul - 1) * 0.25),
          thickness: 0.75,
        }),
        startLife: new IntervalValue(0.45, 0.85),
        startSpeed: new IntervalValue(1.5 * bladeSize, 4.2 * bladeSize),
        startSize: new IntervalValue(1.65 * bladeSize, 2.85 * bladeSize),
        startRotation: new IntervalValue(0, Math.PI * 2),
        startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
        uTileCount: 4,
        vTileCount: 4,
        renderMode: RenderMode.BillBoard,
        material: this.smokeSpriteMat,
        behaviors: [
          new SizeOverLife(makeSmokeSizeCurve()),
          new FrameOverLife(makeLinearCurve(0, 15.9)),
          new RotationOverLife(new IntervalValue(-3.0, 3.0)),
          new Noise(new ConstantValue(0.7), new ConstantValue(2.5), new ConstantValue(1.0)),
          new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.4)),
        ],
      });
      plumeSystem.emitter.position.set(startX, 0.85, startZ);
      this.registerTransient(plumeSystem);

      this.root.add(grp);
      this.slashWaves.push({
        group: grp,
        plumeSystem,
        erodeUniforms: matBundle.uniforms,
        x: startX,
        z: startZ,
        dirX,
        dirZ,
        age: 0,
        maxAge: waveMaxAge,
        speed: waveSpeed,
        burnTimer: 0.03 + (idx % 2) * 0.05,
        burnRadiusMult: bMul,
      });
    }
  }

  /**
   * PRESET 3 (ground scorch): COMET DASH TRAIL
   * Irregular fading pixel-art scorch marks + billowing `three.quarks` cel-shaded smoke plumes.
   * Zero solid black railroad-track rectangles or vertical ticks!
   */
  public spawnDashTrenchSegment(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    radiusMult = 1.0,
    burnRadiusMult = 1.0,
  ): void {
    const dashMul = Math.max(0.75, radiusMult);
    const burnMul = Math.max(0.75, burnRadiusMult);
    const szMul = Math.min(1.2, 1 + (dashMul - 1) * 0.14);
    const countMul = Math.min(2.4, Math.pow(dashMul, 1.15)) * this.particleScale;
    const group = new THREE.Group();
    const perpX = -dirZ;
    const perpZ = dirX;
    const jitterLat = (Math.random() - 0.5) * 0.7 * dashMul;
    group.position.set(x + perpX * jitterLat, 0.045, z + perpZ * jitterLat);

    const scorchMats: THREE.MeshBasicMaterial[] = [];
    const baseOpacity = 0.56;
    const patchCount = Math.min(
      4,
      Math.max(1, Math.round((Math.random() < 0.45 ? 2 : 1) * Math.pow(dashMul, 0.75))),
    );
    for (let i = 0; i < patchCount; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.scorchTex,
        transparent: true,
        opacity: baseOpacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      scorchMats.push(mat);

      const decalScale = Math.min(1.35, 0.8 + 0.2 * dashMul) * Math.min(1.25, 0.85 + 0.15 * burnMul);
      const sx = (1.85 + Math.random() * 0.9) * decalScale;
      const sz = (1.95 + Math.random() * 0.95) * decalScale;
      const patch = new THREE.Mesh(new THREE.PlaneGeometry(sx, sz), mat);
      patch.rotation.x = -Math.PI / 2;
      patch.rotation.z = Math.random() * Math.PI * 2;
      patch.position.set(
        (Math.random() - 0.5) * 0.9 * dashMul,
        i * 0.004,
        (Math.random() - 0.5) * 0.9 * dashMul,
      );
      group.add(patch);
    }

    this.pushScar({
      group,
      age: 0,
      maxAge: 3.4,
      materials: scorchMats,
      baseOpacity,
    });

    // Consistent black-flame burning ground patches along the Comet Dash trench!
    if (dashMul >= 1.35) {
      for (const s of [-0.65, 0.65]) {
        this.spawnSmolderingPatch(
          x + perpX * s * dashMul,
          z + perpZ * s * dashMul,
          0.72,
          false,
          burnMul,
        );
      }
    } else {
      this.spawnSmolderingPatch(x + perpX * jitterLat, z + perpZ * jitterLat, 0.72, false, burnMul);
    }

    // Turbulent billowing smoke plume erupting along each scorch mark
    const trenchBurst = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.14,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(Math.max(6, Math.round(11 * countMul))), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new SphereEmitter({ radius: 0.85 * dashMul, thickness: 0.82 }),
      startLife: new IntervalValue(0.65, 1.35),
      startSpeed: new IntervalValue(1.8 * dashMul, 5.2 * dashMul),
      startSize: new IntervalValue(1.8 * szMul, 3.1 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(0, 15.9)),
        new RotationOverLife(new IntervalValue(-2.5, 2.5)),
        new Noise(new ConstantValue(0.65), new ConstantValue(2.4), new ConstantValue(1.0)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.2)),
      ],
    });
    trenchBurst.emitter.position.set(x, 0.55, z);
    this.registerTransient(trenchBurst);

    // Dirt & grass kicked sideways from the dash
    const pairs = Math.min(4, Math.max(1, Math.round(dashMul * 1.15)));
    const clodSpdMul = Math.pow(dashMul, 0.8);
    for (let k = 0; k < pairs; k++) {
      for (const side of [-1, 1]) {
        this.emitDebris(
          x + perpX * side * (0.55 + Math.random() * 0.35) * dashMul,
          0.35,
          z + perpZ * side * (0.55 + Math.random() * 0.35) * dashMul,
          perpX * side * (4.0 + Math.random() * 3.5) * clodSpdMul - dirX * 2.5,
          4.2 + Math.random() * 3.5,
          perpZ * side * (4.0 + Math.random() * 3.5) * clodSpdMul - dirZ * 2.5,
          Math.random() < 0.5 ? 0x6da83d : 0x9b7247,
          0.82,
          0.58,
          18,
        );
      }
    }
  }

  /**
   * Streams a dramatic lingering wall of rolling 3-tone dark smoke clouds from 3 pooled emitters
   * (left wingtip, right wingtip, central wake) + subtle crackling wingtip embers during Wing Skim.
   */
  public syncWingSkimVfx(
    telemetry: WingFlightTelemetry,
    corePos: THREE.Vector3,
    tipL: THREE.Vector3,
    tipR: THREE.Vector3,
    wingWidthMult = 1.0,
  ): void {
    const wMul = Math.max(0.75, wingWidthMult);
    const centerMul = Math.min(2.4, Math.pow(wMul, 1.15));
    const tipMul = Math.min(2.0, 0.55 + 0.45 * wMul);
    const sparkRate = telemetry.skimming
      ? Math.round(30 * tipMul * this.particleScale)
      : telemetry.melting
        ? Math.round(14 * tipMul * this.particleScale)
        : 0;
    const tipSmokeRate = telemetry.skimming
      ? Math.round(46 * tipMul * this.particleScale)
      : telemetry.melting
        ? Math.round(24 * tipMul * this.particleScale)
        : 0;
    const centerSmokeRate = telemetry.skimming
      ? Math.round(54 * centerMul * this.particleScale)
      : telemetry.melting
        ? Math.round(32 * centerMul * this.particleScale)
        : 0;

    this.setEmitterRate(this.wingtipSparkL, sparkRate);
    this.setEmitterRate(this.wingtipSparkR, sparkRate);
    this.setEmitterRate(this.wingWakeSmokeL, tipSmokeRate);
    this.setEmitterRate(this.wingWakeSmokeR, tipSmokeRate);
    this.setEmitterRate(this.wingWakeSmokeCenter, centerSmokeRate);

    if (tipSmokeRate > 0) {
      const tipRScale = 0.58 * Math.min(1.6, 0.7 + 0.3 * wMul);
      (this.wingWakeSmokeL.emitterShape as SphereEmitter).radius = tipRScale;
      (this.wingWakeSmokeR.emitterShape as SphereEmitter).radius = tipRScale;
      (this.wingWakeSmokeCenter.emitterShape as SphereEmitter).radius = 0.95 * wMul;
      this.wingtipSparkL.emitter.position.copy(tipL);
      this.wingtipSparkR.emitter.position.copy(tipR);
      this.wingWakeSmokeL.emitter.position.copy(tipL);
      this.wingWakeSmokeR.emitter.position.copy(tipR);
      this.wingWakeSmokeCenter.emitter.position.set(corePos.x, Math.max(0.55, corePos.y), corePos.z);
    }
  }

  /**
   * Heavy, billowing 3-tone dark-smoke impact detonation triggered when Shadow-Wing Skim
   * smashes through props/poles (Tier 1, throttled 0.07s) or buildings/structures (Tier 2 / Tier 3).
   */
  public spawnWingImpactExplosion(
    x: number,
    z: number,
    tier: 1 | 2 | 3,
    dirX = 0,
    dirZ = 0,
  ): void {
    if (tier === 1) {
      if (this.wingTier1BlastCooldown > 0) return;
      this.wingTier1BlastCooldown = 0.07;

      // Tier 1: 7 heavy billowing 3-tone dark smoke clouds + sharp molten orange flash + scattered sparks
      const smokeBurst = new ParticleSystem({
        autoDestroy: true,
        looping: false,
        duration: 0.16,
        worldSpace: true,
        emissionOverTime: new ConstantValue(0),
        emissionBursts: [
          {
            time: 0,
            count: new ConstantValue(Math.max(5, Math.round(7 * this.particleScale))),
            cycle: 1,
            interval: 0.1,
            probability: 1,
          },
        ],
        shape: new SphereEmitter({ radius: 0.75, thickness: 0.8 }),
        startLife: new IntervalValue(0.45, 0.78),
        startSpeed: new IntervalValue(4.2, 10.5),
        startSize: new IntervalValue(1.9, 3.1),
        startRotation: new IntervalValue(0, Math.PI * 2),
        startColor: new ConstantColor(new QVec4(1.0, 1.0, 1.0, 1)),
        uTileCount: 6,
        vTileCount: 6,
        renderMode: RenderMode.BillBoard,
        material: this.blackFlameSpriteMat,
        behaviors: [
          new SizeOverLife(
            new PiecewiseBezier([
              [new Bezier(0.5, 1.18, 1.62, 1.75), 0],
              [new Bezier(1.75, 1.72, 1.48, 1.02), 0.55],
            ]),
          ),
          new FrameOverLife(makeLinearCurve(6, 35.9)),
          new RotationOverLife(new IntervalValue(-3.2, 3.2)),
          new LimitSpeedOverLife(makeLinearCurve(2.0, 0.75), 0.15),
          new Noise(new ConstantValue(0.55), new ConstantValue(1.8), new ConstantValue(0.85)),
          new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(5.4)),
        ],
      });
      smokeBurst.emitter.position.set(x, 0.85, z);
      this.registerTransient(smokeBurst);

      // Sharp brief molten orange ignition glint
      const flash = new ParticleSystem({
        autoDestroy: true,
        looping: false,
        duration: 0.12,
        worldSpace: true,
        emissionOverTime: new ConstantValue(0),
        emissionBursts: [{ time: 0, count: new ConstantValue(2), cycle: 1, interval: 0.1, probability: 1 }],
        shape: new SphereEmitter({ radius: 0.35, thickness: 0.5 }),
        startLife: new IntervalValue(0.08, 0.14),
        startSpeed: new IntervalValue(1.0, 2.8),
        startSize: new IntervalValue(1.25, 1.95),
        startColor: new ConstantColor(new QVec4(1.0, 0.54, 0.12, 1)),
        renderMode: RenderMode.BillBoard,
        material: this.breathEmberMat,
        behaviors: [new SizeOverLife(makeLinearCurve(1.0, 0.12))],
      });
      flash.emitter.position.set(x, 0.85, z);
      this.registerTransient(flash);

      for (let i = 0; i < 6; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 6.0 + Math.random() * 7.5;
        this.emitDebris(
          x,
          0.65,
          z,
          Math.cos(a) * spd + dirX * 2.5,
          4.2 + Math.random() * 4.5,
          Math.sin(a) * spd + dirZ * 2.5,
          i % 2 === 0 ? 0xff7a18 : 0x251e38,
          0.46,
          0.44,
          16,
        );
      }
      return;
    }

    // Tier 2 / Tier 3 Building Smash: MASSIVE 18-22 billowing dark-violet smoke starburst + HDR core + ground fire!
    const isTier3 = tier === 3;
    const cloudCount = Math.max(12, Math.round((isTier3 ? 22 : 18) * this.particleScale));
    const scaleBoost = isTier3 ? 1.85 : 1.58;

    const massiveSmoke = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.24,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(cloudCount), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new SphereEmitter({ radius: isTier3 ? 1.8 : 1.4, thickness: 0.85 }),
      startLife: new IntervalValue(0.72, 1.28),
      startSpeed: new IntervalValue(isTier3 ? 7.5 : 6.0, isTier3 ? 17.5 : 14.5),
      startSize: new IntervalValue(2.3 * scaleBoost, 3.6 * scaleBoost),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 1.0, 1.0, 1)),
      uTileCount: 6,
      vTileCount: 6,
      renderMode: RenderMode.BillBoard,
      material: this.blackFlameSpriteMat,
      behaviors: [
        new SizeOverLife(
          new PiecewiseBezier([
            [new Bezier(0.45, 1.15, 1.66, 1.86), 0],
            [new Bezier(1.86, 1.9, 1.65, 1.08), 0.55],
          ]),
        ),
        new FrameOverLife(makeLinearCurve(7, 35.9)),
        new RotationOverLife(new IntervalValue(-3.0, 3.0)),
        new LimitSpeedOverLife(makeLinearCurve(2.4, 0.7), 0.15),
        new Noise(new ConstantValue(0.7), new ConstantValue(2.3), new ConstantValue(0.95)),
        new TurbulenceField(
          new QVec3(1.5, 1.5, 1.5),
          2,
          new QVec3(0.95, 1.25, 0.95),
          new QVec3(0.5, 0.65, 0.5),
        ),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(isTier3 ? 7.8 : 6.6)),
      ],
    });
    massiveSmoke.emitter.position.set(x, 1.2, z);
    this.registerTransient(massiveSmoke);

    // Towering inner smoke shreds whipping up above the collapsed structure
    const inkRing = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.2,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(10, Math.round((isTier3 ? 22 : 16) * this.particleScale))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new CircleEmitter({ radius: 1.6, thickness: 0.6, mode: EmitterMode.Random }),
      startLife: new IntervalValue(0.55, 0.98),
      startSpeed: new IntervalValue(9.5, 19.5),
      startSize: new IntervalValue(1.1, 2.2),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.12, 0.22)),
        new FrameOverLife(makeLinearCurve(8, 15.9)),
        new RotationOverLife(new IntervalValue(-4.2, 4.2)),
        new LimitSpeedOverLife(makeLinearCurve(2.2, 0.9), 0.15),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(4.4)),
      ],
    });
    inkRing.emitter.position.set(x, 0.95, z);
    inkRing.emitter.rotation.x = -Math.PI / 2;
    this.registerTransient(inkRing);

    // Brief HDR golden-orange ignition core flash inside the erupting dark smoke
    const coreFlash = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.15,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(isTier3 ? 4 : 3), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new SphereEmitter({ radius: 0.65, thickness: 0.5 }),
      startLife: new IntervalValue(0.1, 0.18),
      startSpeed: new IntervalValue(1.5, 4.2),
      startSize: new IntervalValue(isTier3 ? 2.6 : 2.1, isTier3 ? 3.8 : 3.0),
      startColor: new ConstantColor(new QVec4(1.0, 0.62, 0.16, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.breathEmberMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.0, 0.1)),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.92, 0.45), 0],
              [new QVec3(1.0, 0.46, 0.06), 0.55],
              [new QVec3(0.45, 0.14, 0.06), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
      ],
    });
    coreFlash.emitter.position.set(x, 1.3, z);
    this.registerTransient(coreFlash);

    // 18-24 crisp HDR ember flecks bursting high out of the demolition smoke!
    const emberBurst = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.2,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(12, Math.round((isTier3 ? 24 : 20) * this.particleScale))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new SphereEmitter({ radius: 1.2, thickness: 0.85 }),
      startLife: new IntervalValue(0.55, 1.05),
      startSpeed: new IntervalValue(8.5, 18.5),
      startSize: new IntervalValue(0.22, 0.48),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.92, 0.55, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.sparkSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.0, 0.14)),
        new LimitSpeedOverLife(makeLinearCurve(2.2, 0.8), 0.15),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.95, 0.68), 0],
              [new QVec3(1.0, 0.72, 0.18), 0.42],
              [new QVec3(1.0, 0.35, 0.0), 0.82],
              [new QVec3(0.32, 0.12, 0.06), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(4.2)),
      ],
    });
    emberBurst.emitter.position.set(x, 1.15, z);
    this.registerTransient(emberBurst);

    // Extra wide WorldBurnMask scorch stamp (radius 4.6-5.4) + 2-3 smoldering ground patches (MAX_FIRE_PATCHES = 30!)
    this.onGroundBurnStamp?.(x, z, isTier3 ? 5.4 : 4.6, 0.96, 0.95, false);
    const fireCount = isTier3 ? 3 : 2;
    for (let i = 0; i < fireCount; i++) {
      const ang = (i / fireCount) * Math.PI * 2 + Math.random() * 0.8;
      const r = 1.4 + Math.random() * 1.9;
      const px = x + Math.cos(ang) * r;
      const pz = z + Math.sin(ang) * r;
      if (!this.isNonBurnableSurface?.(px, pz)) {
        this.spawnSmolderingPatch(px, pz, 0.92, false);
      }
    }
  }

  /**
   * Phase 1 Wing Unfurl burst: explosive dark smoke + amber sparks + radial dust cloud concealing snap melt.
   */
  public spawnWingUnfurlBurst(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    wingWidthMult = 1.0,
  ): void {
    const wMul = Math.max(0.75, wingWidthMult);
    const szMul = Math.min(1.2, 1 + (wMul - 1) * 0.14);
    const countMul = Math.min(2.4, Math.pow(wMul, 1.1)) * this.particleScale;
    const spdMul = Math.pow(wMul, 0.9);
    const dampDiv = Math.pow(wMul, 0.35);
    const perpX = -dirZ;
    const perpZ = dirX;
    const burst = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.16,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        { time: 0, count: new ConstantValue(Math.max(10, Math.round(18 * countMul))), cycle: 1, interval: 0.1, probability: 1 },
      ],
      shape: new SphereEmitter({ radius: 0.9 * wMul, thickness: 0.8 }),
      startLife: new IntervalValue(0.38, 0.68),
      startSpeed: new IntervalValue(4.5 * spdMul, 11.5 * spdMul),
      startSize: new IntervalValue(1.5 * szMul, 2.7 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeSmokeSizeCurve()),
        new FrameOverLife(makeLinearCurve(1, 15.9)),
        new RotationOverLife(new IntervalValue(-3.4, 3.4)),
        new LimitSpeedOverLife(makeLinearCurve(1.8 * wMul, 0.8 * wMul), 0.16 / dampDiv),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.8)),
      ],
    });
    burst.emitter.position.set(x, 0.75, z);
    this.registerTransient(burst);

    // Sweeping wing-unfurl amber sparks shooting outward along the wingspan!
    const sparkCount = Math.max(8, Math.round(16 * countMul));
    for (let i = 0; i < sparkCount; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const spd = (6.5 + Math.random() * 9.0) * spdMul;
      this.emitDebris(
        x + perpX * side * 0.65 * wMul,
        0.75 + Math.random() * 0.6,
        z + perpZ * side * 0.65 * wMul,
        perpX * side * spd - dirX * (2.5 + Math.random() * 3.5),
        2.5 + Math.random() * 4.5,
        perpZ * side * spd - dirZ * (2.5 + Math.random() * 3.5),
        i % 3 === 0 ? 0xfff3b0 : i % 3 === 1 ? 0xffb82e : 0xff6a00,
        0.48,
        0.42,
        10.0,
      );
    }
    this.spawnHitDustPuff(x, 0.45, z, Math.max(6, Math.round(8 * Math.min(2.2, wMul))), 1.45);
    if (!this.isNonBurnableSurface?.(x, z)) {
      this.spawnSmolderingPatch(x, z, 0.85, true);
    }
  }

  /**
   * Phase 2 Wide-Wake Staggered Ground Fire & Sideways Grass/Dirt Kick across the full upgraded wingspan.
   */
  public spawnWingSkimWake(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    wingWidthMult = 1.0,
    burnRadiusMult = 1.0,
  ): void {
    const wMul = Math.max(0.75, wingWidthMult);
    const perpX = -dirZ;
    const perpZ = dirX;
    // Spread burning patches evenly across the full upgraded wingspan swath!
    const patchAttempts = Math.min(3, Math.max(1, Math.round(wMul * 1.1)));
    for (let i = 0; i < patchAttempts; i++) {
      const frac = patchAttempts === 1 ? 0 : -1 + (2 * i) / (patchAttempts - 1);
      const latOffset =
        patchAttempts === 1
          ? (Math.random() - 0.5) * 2 * (2.2 * wMul)
          : frac * (2.4 * wMul) + (Math.random() - 0.5) * 0.7;
      const px = x - dirX * 0.6 + perpX * latOffset;
      const pz = z - dirZ * 0.6 + perpZ * latOffset;
      if (!this.isNonBurnableSurface?.(px, pz)) {
        this.spawnSmolderingPatch(px, pz, 0.85, true, burnRadiusMult);
      }
    }

    // Fling mostly dark dirt/grass clods with sparse ember accents outward so rolling dark smoke dominates!
    const sideClodCount = Math.min(4, Math.max(1, Math.round(wMul * 1.25)));
    const clodSpdMul = Math.pow(wMul, 0.8);
    for (const side of [-1, 1]) {
      for (let k = 0; k < sideClodCount; k++) {
        const lat = (1.2 + Math.random() * 2.0) * wMul;
        this.emitDebris(
          x + perpX * side * lat,
          0.32,
          z + perpZ * side * lat,
          perpX * side * (6.2 + Math.random() * 4.5) * clodSpdMul - dirX * 2.0,
          3.8 + Math.random() * 3.4,
          perpZ * side * (6.2 + Math.random() * 4.5) * clodSpdMul - dirZ * 2.0,
          Math.random() < 0.16 ? 0xff7a18 : Math.random() < 0.5 ? 0x28203d : Math.random() < 0.5 ? 0x6da83d : 0x9b7247,
          0.62,
          0.46,
          16,
        );
      }
    }

    // Extra mid-wing dark smoke puffs filling the widened wingspan wake
    if (wMul > 1.25) {
      for (const side of [-1, 1]) {
        const midLat = side * (0.45 + Math.random() * 0.2) * 3.0 * wMul;
        this.emitSmokeDroplet(
          x - dirX * 0.5 + perpX * midLat,
          0.55,
          z - dirZ * 0.5 + perpZ * midLat,
          perpX * side * 1.4 - dirX * 1.6,
          2.6,
          perpZ * side * 1.4 - dirZ * 1.6,
          0.85,
          0.62,
        );
      }
    }
  }

  /**
   * Flings shredded fence/prop splinters forcefully outward perpendicular to the Shadow-Wing flight!
   */
  public spawnWingSideWoodBurst(
    x: number,
    z: number,
    colorHex: number,
    sideDirX: number,
    sideDirZ: number,
  ): void {
    const count = Math.max(5, Math.round(10 * this.particleScale));
    for (let i = 0; i < count; i++) {
      const spd = 6.5 + Math.random() * 8.5;
      const spread = (Math.random() - 0.5) * 0.7;
      this.emitDebris(
        x + (Math.random() - 0.5) * 0.5,
        0.55 + Math.random() * 0.6,
        z + (Math.random() - 0.5) * 0.5,
        (sideDirX - sideDirZ * spread) * spd,
        4.8 + Math.random() * 5.2,
        (sideDirZ + sideDirX * spread) * spd,
        i % 4 === 0 ? 0xff7a18 : colorHex,
        0.92 + Math.random() * 0.55,
        0.7 + Math.random() * 0.3,
        22,
        i % 3 === 0,
      );
    }
    this.spawnHitDustPuff(x, 0.6, z, 4, 0.95);
  }

  /**
   * Phase 3 Blazing Braking Skid Finale:
   * Shatters the wing form into a thick forward-rolling tidal wave of billowing 3-tone dark smoke plumes,
   * heavy tan dust clouds, and 26-34 crisp HDR pixel embers surging ahead of the sliding T-Rex!
   */
  public spawnWingBrakingSkidFan(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    blocked: boolean,
    wingWidthMult = 1.0,
    burnRadiusMult = 1.0,
  ): void {
    const wMul = Math.max(0.75, wingWidthMult);
    const bMul = Math.max(0.75, burnRadiusMult);
    const szMul = Math.min(1.18, 1 + (wMul - 1) * 0.12);
    const countMul = Math.min(2.2, Math.pow(wMul, 1.05)) * this.particleScale;
    const spdMul = Math.pow(wMul, 0.8);
    const limMul = Math.pow(wMul, 0.9);
    const dampDiv = Math.pow(wMul, 0.35);
    const angScale = Math.pow(wMul, 0.35);
    const perpX = -dirZ;
    const perpZ = dirX;

    // Thick forward-rolling tidal wave of towering 3-tone dark smoke plumes (blackFlameSpriteMat frame 7->35.9!)
    const tidalSmoke = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.24,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(16, Math.round((blocked ? 30 : 26) * countMul))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new ConeEmitter({
        radius: 1.75 * wMul,
        angle: Math.min(1.18, 0.78 * angScale),
        thickness: 0.88,
      }),
      startLife: new IntervalValue(0.62, 1.12),
      startSpeed: new IntervalValue((blocked ? 6.5 : 11.5) * spdMul, (blocked ? 16.0 : 22.0) * spdMul),
      startSize: new IntervalValue(2.35 * szMul, 4.1 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 1.0, 1.0, 1)),
      uTileCount: 6,
      vTileCount: 6,
      renderMode: RenderMode.BillBoard,
      material: this.blackFlameSpriteMat,
      behaviors: [
        new SizeOverLife(
          new PiecewiseBezier([
            [new Bezier(0.48, 1.16, 1.68, 1.88), 0],
            [new Bezier(1.88, 1.9, 1.62, 1.05), 0.55],
          ]),
        ),
        new FrameOverLife(makeLinearCurve(7, 35.9)),
        new RotationOverLife(new IntervalValue(-3.0, 3.0)),
        new LimitSpeedOverLife(makeLinearCurve(2.5 * limMul, 0.75 * limMul), 0.15 / dampDiv),
        new Noise(new ConstantValue(0.68), new ConstantValue(2.2), new ConstantValue(0.95)),
        new TurbulenceField(
          new QVec3(1.45, 1.45, 1.45),
          2,
          new QVec3(0.9, 1.2, 0.9),
          new QVec3(0.45, 0.6, 0.45),
        ),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(5.8)),
      ],
    });
    tidalSmoke.emitter.position.set(x, 0.85, z);
    tidalSmoke.emitter.lookAt(x + dirX * 10, 1.05, z + dirZ * 10);
    this.registerTransient(tidalSmoke);

    // Secondary fast-flying dark ink-shred wisps fanning across the ground ahead of the skid
    const smokeFan = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.2,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(10, Math.round(16 * countMul))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new ConeEmitter({
        radius: 1.45 * wMul,
        angle: Math.min(1.18, 0.74 * angScale),
        thickness: 0.85,
      }),
      startLife: new IntervalValue(0.48, 0.86),
      startSpeed: new IntervalValue((blocked ? 6.5 : 11.0) * spdMul, (blocked ? 15.0 : 21.0) * spdMul),
      startSize: new IntervalValue(1.4 * szMul, 2.5 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.98, 1.02, 1)),
      uTileCount: 4,
      vTileCount: 4,
      renderMode: RenderMode.BillBoard,
      material: this.smokeSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.1, 0.22)),
        new FrameOverLife(makeLinearCurve(8, 15.9)),
        new RotationOverLife(new IntervalValue(-3.6, 3.6)),
        new LimitSpeedOverLife(makeLinearCurve(2.2 * limMul, 0.75 * limMul), 0.16 / dampDiv),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.8)),
      ],
    });
    smokeFan.emitter.position.set(x, 0.72, z);
    smokeFan.emitter.lookAt(x + dirX * 10, 0.9, z + dirZ * 10);
    this.registerTransient(smokeFan);

    // Billowing tan dirt/dust plumes kicked up in front of the sliding claws
    const dustFan = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.2,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(10, Math.round(18 * countMul))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new ConeEmitter({
        radius: 1.15 * wMul,
        angle: Math.min(1.18, 0.72 * angScale),
        thickness: 0.85,
      }),
      startLife: new IntervalValue(0.42, 0.76),
      startSpeed: new IntervalValue(7.0 * spdMul, 15.0 * spdMul),
      startSize: new IntervalValue(1.35 * szMul, 2.4 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(0.86, 0.7, 0.48, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.dustSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(0.88, 0.1)),
        new LimitSpeedOverLife(makeLinearCurve(1.8 * limMul, 0.8 * limMul), 0.16 / dampDiv),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(2.4)),
      ],
    });
    dustFan.emitter.position.set(x, 0.32, z);
    dustFan.emitter.lookAt(x + dirX * 10, 0.65, z + dirZ * 10);
    this.registerTransient(dustFan);

    // Crisp HDR pixel embers (#fff3b0, #ffd93b, #ff6a00) spraying forward in a blazing fan!
    const emberFan = new ParticleSystem({
      autoDestroy: true,
      looping: false,
      duration: 0.2,
      worldSpace: true,
      emissionOverTime: new ConstantValue(0),
      emissionBursts: [
        {
          time: 0,
          count: new ConstantValue(Math.max(18, Math.round((blocked ? 36 : 30) * countMul))),
          cycle: 1,
          interval: 0.1,
          probability: 1,
        },
      ],
      shape: new ConeEmitter({
        radius: 0.9 * wMul,
        angle: Math.min(1.18, (blocked ? 1.05 : 0.74) * angScale),
        thickness: 0.9,
      }),
      startLife: new IntervalValue(0.48, 0.92),
      startSpeed: new IntervalValue(9.0 * spdMul, 20.5 * spdMul),
      startSize: new IntervalValue(0.24 * szMul, 0.56 * szMul),
      startRotation: new IntervalValue(0, Math.PI * 2),
      startColor: new ConstantColor(new QVec4(1.0, 0.94, 0.68, 1)),
      renderMode: RenderMode.BillBoard,
      material: this.sparkSpriteMat,
      behaviors: [
        new SizeOverLife(makeLinearCurve(1.0, 0.14)),
        new LimitSpeedOverLife(makeLinearCurve(2.2 * limMul, 0.8 * limMul), 0.15 / dampDiv),
        new ColorOverLife(
          new Gradient(
            [
              [new QVec3(1.0, 0.953, 0.69), 0],
              [new QVec3(1.0, 0.851, 0.231), 0.38],
              [new QVec3(1.0, 0.416, 0.0), 0.76],
              [new QVec3(0.36, 0.12, 0.06), 1],
            ],
            [
              [1, 0],
              [1, 1],
            ],
          ),
        ),
        new Noise(new ConstantValue(0.6), new ConstantValue(2.2), new ConstantValue(0.9)),
        new ApplyForce(new QVec3(0, 1, 0), new ConstantValue(3.8)),
      ],
    });
    emberFan.emitter.position.set(x, 0.65, z);
    emberFan.emitter.lookAt(x + dirX * 10, 1.35, z + dirZ * 10);
    this.registerTransient(emberFan);

    // Extra fiery gravel clods & blazing sparks sprayed outward on braking slide
    const clodCount = Math.min(24, Math.max(8, Math.round(10 * wMul)));
    for (let i = 0; i < clodCount; i++) {
      const side = (Math.random() - 0.5) * 1.4;
      const spd = (7.5 + Math.random() * 9.0) * spdMul;
      this.emitDebris(
        x + perpX * side * 0.8 * wMul,
        0.38,
        z + perpZ * side * 0.8 * wMul,
        (dirX + perpX * side * 0.6) * spd,
        3.5 + Math.random() * 4.5,
        (dirZ + perpZ * side * 0.6) * spd,
        i % 3 === 0 ? 0xff6a00 : i % 3 === 1 ? 0x251e38 : 0x9b7247,
        0.65,
        0.55,
        18,
      );
    }

    // Staggered burning ground patches spread across the braking skid trench
    const skidPatchCount = Math.min(4, Math.max(2, Math.round(2 * wMul)));
    for (let i = 0; i < skidPatchCount; i++) {
      const s = -1.2 * wMul + (2.4 * wMul * i) / Math.max(1, skidPatchCount - 1);
      const px = x + dirX * 1.1 + perpX * s;
      const pz = z + dirZ * 1.1 + perpZ * s;
      if (!this.isNonBurnableSurface?.(px, pz)) {
        this.spawnSmolderingPatch(px, pz, 0.85, false, bMul);
      }
    }
  }

  private pushScar(scar: GroundScar): void {
    this.root.add(scar.group);
    this.scars.push(scar);
    if (this.scars.length > MAX_SCARS) {
      const oldest = this.scars.shift()!;
      this.disposeScar(oldest);
      this.root.remove(oldest.group);
    }
  }

  private disposeScar(scar: GroundScar): void {
    if (scar.materials) {
      for (const m of scar.materials) m.dispose();
    }
    scar.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry && mesh.geometry !== this.footprintGeo) {
        mesh.geometry.dispose();
      }
    });
  }

  public update(
    dt: number,
    elapsed: number,
    onSlashSweep: (x: number, z: number, dirX: number, dirZ: number) => void,
  ): void {
    this.elapsed = elapsed;
    if (this.breathCropCharCooldown > 0) {
      this.breathCropCharCooldown = Math.max(0, this.breathCropCharCooldown - dt);
    }
    if (this.grassIgniteWispCooldown > 0) {
      this.grassIgniteWispCooldown = Math.max(0, this.grassIgniteWispCooldown - dt);
    }
    if (this.wingTier1BlastCooldown > 0) {
      this.wingTier1BlastCooldown = Math.max(0, this.wingTier1BlastCooldown - dt);
    }

    // 1. Update three.quarks BatchedRenderer simulation every frame
    this.batchRenderer.update(dt);

    // 2. Update pooled dirt/wood/grass/spark debris (+ smoking charred debris trails)
    let debrisDirty = false;
    let activeDebris = 0;
    for (let i = 0; i < MAX_DEBRIS_PARTICLES; i++) {
      const p = this.debrisPool[i];
      if (!p.active) continue;
      debrisDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.smokeTrail = false;
        _mat4.makeScale(0, 0, 0);
        this.debrisInstanced.setMatrixAt(i, _mat4);
        continue;
      }
      activeDebris++;
      const t = p.age / p.maxAge;
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.08) {
        p.y = 0.08;
        p.vy = Math.abs(p.vy) * 0.32;
        p.vx *= 0.6;
        p.vz *= 0.6;
      }
      p.rotX += p.vRot * dt;
      p.rotY += p.vRot * 0.7 * dt;

      // Flying charred debris chunks trail tiny dark smoke wisps & occasional golden embers
      if (p.smokeTrail && t < 0.85) {
        p.trailTimer -= dt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.095;
          this.emitSmokeDroplet(p.x, p.y, p.z, 0, 1.4, 0, 0.42, 0.36);
          if (Math.random() < 0.4) {
            this.emitDebris(
              p.x,
              p.y,
              p.z,
              (Math.random() - 0.5) * 1.4,
              1.6 + Math.random() * 1.4,
              (Math.random() - 0.5) * 1.4,
              0xffd93b,
              0.36,
              0.3,
              6.0,
              false,
            );
          }
        }
      }

      const s = p.scale * (1 - t * 0.65);
      _pos.set(p.x, p.y, p.z);
      _euler.set(p.rotX, p.rotY, 0);
      _quat.setFromEuler(_euler);
      _scale.set(s, s, s);
      _mat4.compose(_pos, _quat, _scale);
      this.debrisInstanced.setMatrixAt(i, _mat4);
    }
    this.debrisInstanced.visible = activeDebris > 0;
    if (debrisDirty) {
      this.debrisInstanced.instanceMatrix.needsUpdate = true;
    }

    // 2b. Update pooled structural demolition debris chunks (planks, panels, glass shards, metal sheets)
    let bDebrisDirty = false;
    let activeBDebris = 0;
    for (let i = 0; i < MAX_BUILDING_DEBRIS; i++) {
      const p = this.buildingDebrisPool[i];
      if (!p.active) continue;
      bDebrisDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.smokeTrail = false;
        _mat4.makeScale(0, 0, 0);
        this.buildingDebrisInstanced.setMatrixAt(i, _mat4);
        continue;
      }
      activeBDebris++;
      const t = p.age / p.maxAge;
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.12) {
        p.y = 0.12;
        p.vy = Math.abs(p.vy) * 0.28;
        p.vx *= 0.62;
        p.vz *= 0.62;
        p.vRotX *= 0.65;
        p.vRotY *= 0.65;
        p.vRotZ *= 0.65;
      }
      p.rotX += p.vRotX * dt;
      p.rotY += p.vRotY * dt;
      p.rotZ += p.vRotZ * dt;

      if (p.smokeTrail && t < 0.72) {
        p.trailTimer -= dt;
        if (p.trailTimer <= 0) {
          p.trailTimer = 0.11;
          this.emitSmokeDroplet(p.x, p.y, p.z, 0, 1.3, 0, 0.45, 0.38);
        }
      }

      const fadeScale = t > 0.65 ? Math.max(0.05, 1 - (t - 0.65) / 0.35) : 1.0;
      _pos.set(p.x, p.y, p.z);
      _euler.set(p.rotX, p.rotY, p.rotZ);
      _quat.setFromEuler(_euler);
      _scale.set(p.sx * fadeScale, p.sy * fadeScale, p.sz * fadeScale);
      _mat4.compose(_pos, _quat, _scale);
      this.buildingDebrisInstanced.setMatrixAt(i, _mat4);
    }
    this.buildingDebrisInstanced.visible = activeBDebris > 0;
    if (bDebrisDirty) {
      this.buildingDebrisInstanced.instanceMatrix.needsUpdate = true;
    }

    // 3. Update active Shadow Smoke Slash waves (CSM erosion + quarks plume tracking)
    for (const matBundle of this.slashErodeMatPool) {
      matBundle.uniforms.uTime.value = this.elapsed;
      matBundle.uniforms.uErosion.value = 0.08;
    }
    for (let i = this.slashWaves.length - 1; i >= 0; i--) {
      const w = this.slashWaves[i];
      w.age += dt;
      if (w.age >= w.maxAge) {
        this.root.remove(w.group);
        this.slashWaves.splice(i, 1);
        continue;
      }
      const p = w.age / w.maxAge;
      w.x += w.dirX * w.speed * dt;
      w.z += w.dirZ * w.speed * dt;
      w.group.position.set(w.x, 0.92 * (1 - p * 0.32), w.z);
      w.plumeSystem.emitter.position.set(w.x, 0.85, w.z);
      const shrink = 1 - p * 0.45;
      w.group.scale.set(1 + p * 0.35, shrink, 1 + p * 0.25);

      // Tear apart blade via hard-edged FBM noise erosion as it expires
      w.erodeUniforms.uErosion.value = 0.06 + Math.pow(p, 1.4) * 0.82;

      // Ignite consistent flickering black-flame ground patches along Smoke Slash paths
      w.burnTimer -= dt;
      if (w.burnTimer <= 0 && p < 0.82) {
        w.burnTimer = 0.11;
        this.spawnSmolderingPatch(w.x, w.z, 0.58, false, w.burnRadiusMult);
      }

      onSlashSweep(w.x, w.z, w.dirX, w.dirZ);
    }

    // 4. Update lingering ground crack scars & fading Comet Dash scorch decals
    for (let i = this.scars.length - 1; i >= 0; i--) {
      const scar = this.scars[i];
      scar.age += dt;
      if (scar.age >= scar.maxAge) {
        this.disposeScar(scar);
        this.root.remove(scar.group);
        this.scars.splice(i, 1);
        continue;
      }
      if (scar.materials && scar.baseOpacity !== undefined) {
        const lifeT = scar.age / scar.maxAge;
        const opacity = scar.baseOpacity * Math.pow(1 - lifeT, 1.35);
        for (const m of scar.materials) {
          m.opacity = opacity;
        }
      } else if (scar.age > scar.maxAge - 2.0) {
        const fade = Math.max(0.01, (scar.maxAge - scar.age) / 2.0);
        scar.group.scale.set(fade, 1, fade);
      }
    }

    // 5. Update Layer 3 active smoldering ground fire patches (flush wave-synced spawns first!)
    for (let i = this.delayedFirePatches.length - 1; i >= 0; i--) {
      const pending = this.delayedFirePatches[i];
      pending.delay -= dt;
      if (pending.delay <= 0) {
        this.spawnSmolderingPatch(pending.x, pending.z, pending.power, false, pending.burnRadiusMult);
        const last = this.delayedFirePatches.length - 1;
        if (i !== last) {
          this.delayedFirePatches[i] = this.delayedFirePatches[last];
        }
        this.delayedFirePatches.pop();
      }
    }
    this.groundFlameUniforms.uTime.value = this.elapsed;
    for (let i = this.firePatches.length - 1; i >= 0; i--) {
      const patch = this.firePatches[i];
      patch.age += dt;
      if (patch.age >= patch.maxAge) {
        this.disposeSmolderingPatch(patch);
        this.root.remove(patch.group);
        this.firePatches.splice(i, 1);
        continue;
      }
      const lifeT = patch.age / patch.maxAge;
      // Scorch decal stays dark while burning, then fades smoothly across the final 35%
      const scorchFade = lifeT > 0.65 ? Math.max(0, 1 - (lifeT - 0.65) / 0.35) : 1.0;
      patch.scorchMat.opacity = patch.baseOpacity * scorchFade;

      // Flickering black-and-amber flame tongues burn down and extinguish cleanly over 55-95% life
      const burnEnv = lifeT > 0.55 ? Math.max(0, 1 - (lifeT - 0.55) / 0.4) : 1.0;
      for (let t = 0; t < patch.tongues.length; t++) {
        const tg = patch.tongues[t];
        const base = patch.tongueBaseScales[t];
        const flick = 1 + Math.sin(this.elapsed * 22 + i * 2.1 + t * 1.7) * 0.18;
        const s = base * burnEnv;
        tg.visible = s > 0.03;
        if (tg.visible) {
          tg.scale.set(s, s * flick, s);
        }
      }

      // Continuous thin stream of dark cel-shaded smoke wisps curling up from the burning ground
      if (lifeT < 0.86) {
        patch.smokeTimer -= dt;
        if (patch.smokeTimer <= 0) {
          patch.smokeTimer = 0.28 + Math.random() * 0.16;
          this.emitSmokeDroplet(
            patch.x + (Math.random() - 0.5) * 0.65,
            0.34,
            patch.z + (Math.random() - 0.5) * 0.65,
            (Math.random() - 0.5) * 0.7,
            2.4 + Math.random() * 1.2,
            (Math.random() - 0.5) * 0.7,
            0.65 * (0.55 + 0.45 * burnEnv),
            0.62,
          );
          if (burnEnv > 0.35 && Math.random() < 0.45) {
            this.emitDebris(
              patch.x + (Math.random() - 0.5) * 0.55,
              0.24,
              patch.z + (Math.random() - 0.5) * 0.55,
              (Math.random() - 0.5) * 1.1,
              2.1 + Math.random() * 1.8,
              (Math.random() - 0.5) * 1.1,
              Math.random() < 0.55 ? 0xffb82e : 0xff6a00,
              0.24,
              0.42,
              2.5,
              false,
            );
          }
        }
      }
    }

    // 6. Update Ferocious Bite snapping fang glint arcs
    for (let i = this.biteSnapFxs.length - 1; i >= 0; i--) {
      const fx = this.biteSnapFxs[i];
      fx.age += dt;
      if (fx.age >= fx.maxAge) {
        fx.mat.dispose();
        this.root.remove(fx.group);
        this.biteSnapFxs.splice(i, 1);
        continue;
      }
      const p = fx.age / fx.maxAge;
      const closeT = Math.min(1, p / 0.32);
      const gap = THREE.MathUtils.lerp(0.68, 0.06, closeT * closeT);
      fx.upperJaw.position.y = gap;
      fx.lowerJaw.position.y = -gap;
      const sc = 0.85 + Math.sin(Math.min(1, p * 2.2) * Math.PI * 0.5) * 0.45;
      fx.group.scale.set(sc, sc, sc);
      if (p > 0.35) {
        fx.mat.color.setHex(0xffd93b);
        fx.mat.opacity = Math.max(0, 1 - (p - 0.35) / 0.65);
      }
    }

    // 7. Update smoldering molten meteor craters (cool down molten fissures, stream thin smoke wisps & embers, fade cleanly)
    for (let i = this.meteorCraters.length - 1; i >= 0; i--) {
      const crater = this.meteorCraters[i];
      crater.age += dt;
      if (crater.age >= crater.maxAge) {
        crater.material.dispose();
        this.root.remove(crater.mesh);
        this.meteorCraters.splice(i, 1);
        continue;
      }
      const lifeT = crater.age / crater.maxAge;
      // Molten orange-amber cracks glow fiercely on impact, then cool smoothly into dark ash across 0 -> 72% life
      const heat = Math.max(0, 1 - Math.pow(lifeT / 0.72, 1.25));
      // Entire charred scorch decal erodes & fades cleanly across final 32% of life
      const fade = lifeT > 0.68 ? Math.max(0, 1 - (lifeT - 0.68) / 0.32) : 1.0;

      crater.uniforms.uTime.value = this.elapsed;
      crater.uniforms.uHeat.value = heat;
      crater.uniforms.uFade.value = fade;

      // Gentle rising stream of thin dark smoke wisps & occasional tiny glowing embers while cooling
      if (lifeT < 0.82) {
        crater.wispTimer -= dt;
        if (crater.wispTimer <= 0) {
          crater.wispTimer = 0.22 + Math.random() * 0.16;
          const r = Math.random() * 2.4;
          const ang = Math.random() * Math.PI * 2;
          const wx = crater.x + Math.cos(ang) * r;
          const wz = crater.z + Math.sin(ang) * r;
          this.emitSmokeDroplet(
            wx,
            0.28,
            wz,
            (Math.random() - 0.5) * 0.55,
            2.2 + Math.random() * 1.2,
            (Math.random() - 0.5) * 0.55,
            0.55 + heat * 0.28,
            0.72,
          );
          if (crater.isStage2 && heat > 0.2 && Math.random() < 0.6) {
            this.emitDebris(
              wx,
              0.24,
              wz,
              (Math.random() - 0.5) * 1.3,
              2.6 + Math.random() * 2.2,
              (Math.random() - 0.5) * 1.3,
              Math.random() < 0.45 ? 0xffd93b : 0xff6a00,
              0.34,
              0.52,
              2.2,
              false,
            );
          }
        }
      }
    }
  }

  public reset(): void {
    for (let i = 0; i < MAX_DEBRIS_PARTICLES; i++) {
      this.debrisPool[i].active = false;
      _mat4.makeScale(0, 0, 0);
      this.debrisInstanced.setMatrixAt(i, _mat4);
    }
    this.debrisInstanced.visible = false;
    this.debrisInstanced.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < MAX_BUILDING_DEBRIS; i++) {
      this.buildingDebrisPool[i].active = false;
      _mat4.makeScale(0, 0, 0);
      this.buildingDebrisInstanced.setMatrixAt(i, _mat4);
    }
    this.buildingDebrisInstanced.visible = false;
    this.buildingDebrisInstanced.instanceMatrix.needsUpdate = true;
    this.buildingDebrisCursor = 0;

    for (const w of this.slashWaves) {
      this.root.remove(w.group);
    }
    this.slashWaves.length = 0;

    for (const sc of this.scars) {
      this.disposeScar(sc);
      this.root.remove(sc.group);
    }
    this.scars.length = 0;

    for (const sys of Array.from(this.transientSystems)) {
      this.batchRenderer.deleteSystem(sys);
      this.root.remove(sys.emitter);
      sys.dispose();
    }
    this.transientSystems.clear();

    for (const item of this.auraSystems) {
      item.system.restart();
    }
    this.fleckSystem.restart();
    this.groundMistSystem.restart();
    (this.cometWakeSystem.emissionOverTime as ConstantValue).value = 0;
    (this.cometCoreSystem.emissionOverTime as ConstantValue).value = 0;
    this.cometWakeSystem.restart();
    this.cometCoreSystem.restart();
    this.cometWakeSystem.pause();
    this.cometCoreSystem.pause();

    // Reset Meteor Slam smoky-fiery flight emitters & smoldering craters
    (this.meteorTrailSmokeSystem.emissionOverTime as ConstantValue).value = 0;
    (this.meteorTrailEmberSystem.emissionOverTime as ConstantValue).value = 0;
    (this.meteorTrailFlameSystem.emissionOverTime as ConstantValue).value = 0;
    (this.wingtipSparkL.emissionOverTime as ConstantValue).value = 0;
    (this.wingtipSparkR.emissionOverTime as ConstantValue).value = 0;
    (this.wingWakeSmokeL.emissionOverTime as ConstantValue).value = 0;
    (this.wingWakeSmokeR.emissionOverTime as ConstantValue).value = 0;
    (this.wingWakeSmokeCenter.emissionOverTime as ConstantValue).value = 0;
    (this.slamChargeSmokeSystem.emissionOverTime as ConstantValue).value = 0;
    this.meteorTrailSmokeSystem.restart();
    this.meteorTrailEmberSystem.restart();
    this.meteorTrailFlameSystem.restart();
    this.wingtipSparkL.restart();
    this.wingtipSparkR.restart();
    this.wingWakeSmokeL.restart();
    this.wingWakeSmokeR.restart();
    this.wingWakeSmokeCenter.restart();
    this.slamChargeSmokeSystem.restart();
    this.meteorTrailSmokeSystem.pause();
    this.meteorTrailEmberSystem.pause();
    this.meteorTrailFlameSystem.pause();
    this.wingtipSparkL.pause();
    this.wingtipSparkR.pause();
    this.wingWakeSmokeL.pause();
    this.wingWakeSmokeR.pause();
    this.wingWakeSmokeCenter.pause();
    this.slamChargeSmokeSystem.pause();
    this.wingTier1BlastCooldown = 0;
    this.slamVortexEmitTimer = 0;
    for (let i = 0; i < MAX_SLAM_VORTEX_PARTICLES; i++) {
      this.slamVortexPool[i].active = false;
      _mat4.makeScale(0, 0, 0);
      this.slamVortexInstanced.setMatrixAt(i, _mat4);
    }
    this.slamVortexInstanced.visible = false;
    this.slamVortexInstanced.instanceMatrix.needsUpdate = true;
    this.columnShredTimer = 0;
    for (const crater of this.meteorCraters) {
      crater.material.dispose();
      this.root.remove(crater.mesh);
    }
    this.meteorCraters.length = 0;

    // Reset Black Flame Breath VFX
    this.breathChargeOrb.visible = false;
    this.breathBeamGroup.visible = false;
    (this.breathStreamSystem.emissionOverTime as ConstantValue).value = 0;
    (this.breathSparkSystem.emissionOverTime as ConstantValue).value = 0;
    (this.breathAshSystem.emissionOverTime as ConstantValue).value = 0;
    (this.breathSmokeSystem.emissionOverTime as ConstantValue).value = 0;
    (this.breathMistSystem.emissionOverTime as ConstantValue).value = 0;
    (this.breathChargeSmokeSystem.emissionOverTime as ConstantValue).value = 0;
    this.breathStreamSystem.restart();
    this.breathSparkSystem.restart();
    this.breathAshSystem.restart();
    this.breathSmokeSystem.restart();
    this.breathMistSystem.restart();
    this.breathChargeSmokeSystem.restart();
    this.breathStreamSystem.pause();
    this.breathSparkSystem.pause();
    this.breathAshSystem.pause();
    this.breathSmokeSystem.pause();
    this.breathMistSystem.pause();
    this.breathChargeSmokeSystem.pause();
    this.breathScorchEmitTimer = 0;
    this.breathBurnSampleOffset = 0;
    this.breathCropCharCooldown = 0;
    this.delayedFirePatches.length = 0;
    this.grassIgniteWispCooldown = 0;
    this.chargeWispEmitTimer = 0;
    for (const patch of this.firePatches) {
      this.disposeSmolderingPatch(patch);
      this.root.remove(patch.group);
    }
    this.firePatches.length = 0;
    for (const fx of this.biteSnapFxs) {
      fx.mat.dispose();
      this.root.remove(fx.group);
    }
    this.biteSnapFxs.length = 0;
    for (let i = 0; i < MAX_CHARGE_WISPS; i++) {
      this.chargeWisps[i].active = false;
      _mat4.makeScale(0, 0, 0);
      this.chargeWispInstanced.setMatrixAt(i, _mat4);
    }
    this.chargeWispInstanced.visible = false;
    this.chargeWispInstanced.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    for (const patch of this.firePatches) {
      this.disposeSmolderingPatch(patch);
      this.root.remove(patch.group);
    }
    this.firePatches.length = 0;
    for (const fx of this.biteSnapFxs) {
      fx.mat.dispose();
      this.root.remove(fx.group);
    }
    this.biteSnapFxs.length = 0;
    this.biteJawArcGeo.dispose();
    this.groundFlameMat.dispose();
    this.groundFlameGeo.dispose();
    this.scorchPatchGeo.dispose();
    this.footprintGeo.dispose();
    this.batchRenderer.deleteSystem(this.breathStreamSystem);
    this.batchRenderer.deleteSystem(this.breathSparkSystem);
    this.batchRenderer.deleteSystem(this.breathAshSystem);
    this.batchRenderer.deleteSystem(this.breathSmokeSystem);
    this.batchRenderer.deleteSystem(this.breathMistSystem);
    this.batchRenderer.deleteSystem(this.breathChargeSmokeSystem);
    this.root.remove(this.breathStreamSystem.emitter);
    this.root.remove(this.breathSparkSystem.emitter);
    this.root.remove(this.breathAshSystem.emitter);
    this.root.remove(this.breathSmokeSystem.emitter);
    this.root.remove(this.breathMistSystem.emitter);
    this.root.remove(this.breathChargeSmokeSystem.emitter);
    this.breathStreamSystem.dispose();
    this.breathSparkSystem.dispose();
    this.breathAshSystem.dispose();
    this.breathSmokeSystem.dispose();
    this.breathMistSystem.dispose();
    this.breathChargeSmokeSystem.dispose();
    this.blackFlameSpriteMat.dispose();
    this.breathEmberMat.dispose();
    this.breathEmberDotTex.dispose();
    this.sparkSpriteMat.dispose();
    this.blackFlameSheetTex.dispose();
    this.breathChargeOrb.geometry.dispose();
    (this.breathChargeOrb.material as THREE.Material).dispose();
    this.chargeWispInstanced.geometry.dispose();
    (this.chargeWispInstanced.material as THREE.Material).dispose();
    this.breathOuterMat.dispose();
    this.breathInnerMat.dispose();
    this.breathBeamGroup.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry) mesh.geometry.dispose();
    });
    for (const item of this.auraSystems) {
      this.batchRenderer.deleteSystem(item.system);
      this.root.remove(item.system.emitter);
      item.system.dispose();
    }
    this.batchRenderer.deleteSystem(this.fleckSystem);
    this.root.remove(this.fleckSystem.emitter);
    this.fleckSystem.dispose();
    this.batchRenderer.deleteSystem(this.groundMistSystem);
    this.root.remove(this.groundMistSystem.emitter);
    this.groundMistSystem.dispose();
    this.batchRenderer.deleteSystem(this.cometWakeSystem);
    this.batchRenderer.deleteSystem(this.cometCoreSystem);
    this.cometWakeSystem.dispose();
    this.cometCoreSystem.dispose();
    this.batchRenderer.deleteSystem(this.meteorTrailSmokeSystem);
    this.batchRenderer.deleteSystem(this.meteorTrailEmberSystem);
    this.batchRenderer.deleteSystem(this.meteorTrailFlameSystem);
    this.batchRenderer.deleteSystem(this.wingtipSparkL);
    this.batchRenderer.deleteSystem(this.wingtipSparkR);
    this.batchRenderer.deleteSystem(this.wingWakeSmokeL);
    this.batchRenderer.deleteSystem(this.wingWakeSmokeR);
    this.batchRenderer.deleteSystem(this.wingWakeSmokeCenter);
    this.batchRenderer.deleteSystem(this.slamChargeSmokeSystem);
    this.root.remove(this.meteorTrailSmokeSystem.emitter);
    this.root.remove(this.meteorTrailEmberSystem.emitter);
    this.root.remove(this.meteorTrailFlameSystem.emitter);
    this.root.remove(this.wingtipSparkL.emitter);
    this.root.remove(this.wingtipSparkR.emitter);
    this.root.remove(this.wingWakeSmokeL.emitter);
    this.root.remove(this.wingWakeSmokeR.emitter);
    this.root.remove(this.wingWakeSmokeCenter.emitter);
    this.root.remove(this.slamChargeSmokeSystem.emitter);
    this.meteorTrailSmokeSystem.dispose();
    this.meteorTrailEmberSystem.dispose();
    this.meteorTrailFlameSystem.dispose();
    this.wingtipSparkL.dispose();
    this.wingtipSparkR.dispose();
    this.wingWakeSmokeL.dispose();
    this.wingWakeSmokeR.dispose();
    this.wingWakeSmokeCenter.dispose();
    this.slamChargeSmokeSystem.dispose();
    this.slamVortexInstanced.geometry.dispose();
    (this.slamVortexInstanced.material as THREE.Material).dispose();
    for (const crater of this.meteorCraters) {
      crater.material.dispose();
      this.root.remove(crater.mesh);
    }
    this.meteorCraters.length = 0;
    this.craterPlaneGeo.dispose();
    for (const sys of Array.from(this.transientSystems)) {
      this.batchRenderer.deleteSystem(sys);
      sys.dispose();
    }
    this.transientSystems.clear();
    for (const matBundle of this.slashErodeMatPool) {
      matBundle.material.dispose();
    }
    this.smokeSpriteMat.dispose();
    this.mistSpriteMat.dispose();
    this.flashSpriteMat.dispose();
    this.dustSpriteMat.dispose();
    this.smokeSheetTex.dispose();
    this.mistTex.dispose();
    this.burstTex.dispose();
    this.scorchTex.dispose();
    this.footprintTex.dispose();
    this.crackMat.dispose();
    this.clawGeo.dispose();
    this.debrisInstanced.geometry.dispose();
    (this.debrisInstanced.material as THREE.Material).dispose();
    this.buildingDebrisInstanced.geometry.dispose();
    (this.buildingDebrisInstanced.material as THREE.Material).dispose();
  }
}
