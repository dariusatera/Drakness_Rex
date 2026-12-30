import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SoundEngine } from './audio';
import { BuildingDamageEvent, FarmWorld } from './farmWorld';
import {
  pickActiveGamepad,
  RumblePreset,
  XboxGamepadController,
} from './gamepad';
import {
  BLOOM_RADII,
  BLOOM_STRENGTHS,
  GRASS_DENSITY_FACTORS,
  GraphicsSettings,
  loadGraphicsSettings,
  saveGraphicsSettings,
  SHADOW_MAP_SIZES,
} from './graphicsSettings';
import {
  applyWingStructureHitPunch,
  clampWorldPos,
  createEmptyInput,
  createInitialBeastState,
  createInitialDestructionStats,
  resolveBeastBuildingCollisions,
  screenInputToIsoWorld,
  stepBeastSimulation,
  triggerWingSkidStop,
} from './rules';
import { SmokeBeastRig } from './smokeBeast';
import { SmokeMeteorForm } from './smokeMeteorForm';
import { SmokeWingForm } from './smokeWingForm';
import {
  BEAST_BREATH_MAX_LENGTH,
  BEAST_BREATH_MIN_CHARGE,
  BEAST_BREATH_MIN_LENGTH,
  BEAST_COLLISION_RADIUS,
  BEAST_LMB_HOLD_THRESHOLD,
  BEAST_SLAM_HOLD_THRESHOLD,
  BEAST_SLAM_MAX_AIM_RANGE,
  BEAST_SLAM_STAGE2_CANCEL_TIME,
  BEAST_WING_COMBO_HOLD_MIN,
  BEAST_WING_HALF_WIDTH,
  BEAST_WING_SKID_CANCEL_TIME,
  BeastState,
  DestructionStats,
  GamePhase,
  HudSnapshot,
  INPUT_BUFFER_WINDOW,
  InputDevice,
  InputState,
  SKILL_COOLDOWNS,
  SkillId,
} from './types';
import { VfxSystem } from './vfxSystem';

const ISO_FRUSTUM_HEIGHT = 24.5; // Shows crossroads, beast, barn/tractor, utility poles, and crops cleanly
const ISO_CAMERA_DIST = 42; // (+D, +D, +D) gives exact 35.264 deg pitch, 45 deg yaw
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const SUN_OFFSET = new THREE.Vector3(28, 42, 19); // Golden-afternoon diagonal isometric sun angle
const SUN_DIR = SUN_OFFSET.clone().normalize();
const SUN_RIGHT = new THREE.Vector3().crossVectors(WORLD_UP, SUN_DIR).normalize();
const SUN_UP = new THREE.Vector3().crossVectors(SUN_DIR, SUN_RIGHT).normalize();
const BASE_SHADOW_HALF_EXTENT = 24;
const SELECTIVE_BLOOM_THRESHOLD = 1.05; // Strictly above 1.0 HDR so sunlit pastel surfaces NEVER bloom!

const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPoint = new THREE.Vector3();
const _mouthPos = new THREE.Vector3();
const _meteorCorePos = new THREE.Vector3();
const _meteorVelDir = new THREE.Vector3();
const _meteorColBottom = new THREE.Vector3();
const _meteorColTop = new THREE.Vector3();
const _wingCorePos = new THREE.Vector3();
const _wingTipL = new THREE.Vector3();
const _wingTipR = new THREE.Vector3();
const _shadowCenter = new THREE.Vector3();
const _shadowSnapped = new THREE.Vector3();

function detectGpuInfo(): { isSoftwareGl: boolean; gpuLabel: string } {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return { isSoftwareGl: true, gpuLabel: 'WebGL Unavailable' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const raw = String(gl.getParameter(param) || '').trim();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(raw);
    // Clean up verbose Chrome ANGLE strings like "ANGLE (Intel, Intel(R) UHD Graphics (0x...), Direct3D11...)"
    let gpuLabel = raw;
    const angleMatch = raw.match(/ANGLE\s*\([^,]+,\s*([^,(]+)/i);
    if (angleMatch && angleMatch[1]) {
      gpuLabel = angleMatch[1].trim();
    } else if (gpuLabel.length > 42) {
      gpuLabel = `${gpuLabel.slice(0, 39)}...`;
    }
    return { isSoftwareGl, gpuLabel: gpuLabel || 'WebGL GPU' };
  } catch {
    return { isSoftwareGl: false, gpuLabel: 'WebGL GPU' };
  }
}

/** Lama (detik) charge Meteor Slam hape ditahan setelah dilepas, buat gantian tekan Comet Dash. */
const TOUCH_SLAM_COMBO_GRACE = 0.6;

export class SmokeBeastEngine {
  private readonly container: HTMLElement;
  private readonly onHudUpdate: (snapshot: HudSnapshot) => void;
  private readonly isSoftwareGl: boolean;
  private readonly gpuLabel: string;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly fireLightA: THREE.PointLight;
  private readonly fireLightB: THREE.PointLight;

  // Selective HDR Bloom post-processing pipeline (HalfFloatType + NearestFilter pixel-art safe)
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;
  private graphicsSettings: GraphicsSettings;
  private lastShadowHalfSize = BASE_SHADOW_HALF_EXTENT;

  // Pooled dynamic combat fire light animation state
  private craterLightX = 0;
  private craterLightZ = 0;
  private craterLightPower = 0;
  private craterLightAge = 0;
  private craterLightDuration = 3.6;

  // Smoothed live FPS tracker
  private fpsFrames = 0;
  private fpsAccum = 0;
  private currentFps = 60;

  private readonly farm: FarmWorld;
  private readonly beastRig: SmokeBeastRig;
  private readonly meteorForm: SmokeMeteorForm;
  private readonly wingForm: SmokeWingForm;
  private readonly vfx: VfxSystem;
  private readonly sound: SoundEngine;
  private readonly gamepad = new XboxGamepadController();
  private readonly hitCallbacks: ReturnType<SmokeBeastEngine['makeHitCallbacks']>;
  private readonly breathHitCallbacks: ReturnType<SmokeBeastEngine['makeHitCallbacks']>;
  private readonly wingHitCallbacks: ReturnType<SmokeBeastEngine['makeHitCallbacks']> & {
    onWingSideBurst: (x: number, z: number, color: number, sideDirX: number, sideDirZ: number) => void;
  };

  private beastState: BeastState;
  private input: InputState;
  private destruction: DestructionStats;
  private phase: GamePhase = 'title';
  private inputDevice: InputDevice = 'keyboard';
  private gamepadConnected = false;
  private kbSprint = false;
  private lmbPressing = false;
  private lmbHoldTime = 0;
  private lmbHeld = false;
  private spacePressing = false;
  private spaceHoldTime = 0;
  private spaceHeld = false;
  private spaceConsumedByCombo = false;
  private gpBreathHeld = false;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSprint = false;
  private touchPressing = false;
  private touchHoldTime = 0;
  private touchBreathHeld = false;
  private touchBreathAimX = 0;
  private touchBreathAimY = 0;
  private touchSlamPressing = false;
  private touchSlamHoldTime = 0;
  private touchSlamHeld = false;
  private touchSlamConsumedByCombo = false;
  /** Sisa waktu (detik) charge ditahan setelah jari dilepas di hape, supaya Dash bisa ditekan gantian. */
  private touchSlamGrace = 0;
  private touchSlamAimX = 0;
  private touchSlamAimY = 0;
  private prevWingComboReady = false;
  private hasCursorWorld = false;
  private cursorWorldX = 0;
  private cursorWorldZ = 0;
  private combo = 0;
  private comboTimer = 0;

  private camTargetX = -2.0;
  private camTargetZ = 1.5;
  private camZoomFactor = 1.0;
  private stompCamDip = 0;
  private stompCamVel = 0;
  private elapsed = 0;
  private lastTime = 0;
  private hudThrottle = 0;
  private breathBurnFront = 1.2;
  private frameId = 0;
  private disposed = false;

  private readonly resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    onHudUpdate: (snapshot: HudSnapshot) => void,
    initialPhase: GamePhase = 'title',
    initialSettings?: GraphicsSettings,
  ) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.phase = initialPhase;
    const gpuInfo = detectGpuInfo();
    this.isSoftwareGl = gpuInfo.isSoftwareGl;
    this.gpuLabel = gpuInfo.gpuLabel;
    this.graphicsSettings = initialSettings ? { ...initialSettings } : loadGraphicsSettings();

    // 1. Pixel-crisp WebGLRenderer with ACESFilmic Tone Mapping & SRGB Color Space
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.setPixelRatio(1);
    const initialShadowSize = SHADOW_MAP_SIZES[this.graphicsSettings.shadowQuality];
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && initialShadowSize > 0;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const canvas = this.renderer.domElement;
    canvas.className = 'pixel-canvas block w-full h-full';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.userSelect = 'none';
    canvas.draggable = false;
    canvas.dataset.testid = 'smoke-beast-canvas';
    this.container.appendChild(canvas);

    // 2. Golden-Afternoon Pastel Countryside Scene & Restrained Environment Map
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#7aa647');
    this.scene.fog = new THREE.Fog('#b4cd92', 92, 165);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.24; // Keeps matte .glb buildings pastel & strictly < 1.05 bloom threshold
    pmrem.dispose();

    // 3-Layer Golden-Afternoon vs. Cool Pastel-Shadow Lighting Rig:
    // Layer 2: Cool sky-blue-lavender top light + warm grassy meadow bounce
    this.hemiLight = new THREE.HemisphereLight(0xb8d8ff, 0x889e5a, 0.98);
    this.hemiLight.position.set(0, 42, 0);
    this.scene.add(this.hemiLight);

    // Layer 1: Primary warm golden-afternoon sunlight with tight camera-following texel-snapped shadows
    this.dirLight = new THREE.DirectionalLight(0xfff0d4, 2.18);
    this.dirLight.position.copy(SUN_OFFSET);
    this.dirLight.castShadow = !this.isSoftwareGl && initialShadowSize > 0;
    const initMapDim = Math.max(512, initialShadowSize || 1024);
    this.dirLight.shadow.mapSize.set(initMapDim, initMapDim);
    this.dirLight.shadow.camera.near = 6;
    this.dirLight.shadow.camera.far = 132;
    const sd = BASE_SHADOW_HALF_EXTENT;
    this.dirLight.shadow.camera.left = -sd;
    this.dirLight.shadow.camera.right = sd;
    this.dirLight.shadow.camera.top = sd;
    this.dirLight.shadow.camera.bottom = -sd;
    this.dirLight.shadow.bias = -0.0004;
    this.dirLight.shadow.normalBias = 0.04;
    this.dirLight.shadow.radius = this.graphicsSettings.softShadows
      ? initMapDim >= 2048
        ? 3.2
        : 2.5
      : 1.0;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    // Layer 3: Subtle cool-violet back-rim fill separating dark T-Rex & tree canopies from scorched ground
    this.rimLight = new THREE.DirectionalLight(
      0xc4b5fd,
      this.graphicsSettings.dynamicLights ? 0.38 : 0,
    );
    this.rimLight.position.set(-24, 18, -26);
    this.rimLight.castShadow = false;
    this.scene.add(this.rimLight);

    // Pooled Dynamic Combat Fire PointLights (zero shadows, disabled cleanly when dynamicLights = false)
    this.fireLightA = new THREE.PointLight(0xff731a, 0, 17, 1.55);
    this.fireLightA.castShadow = false;
    this.scene.add(this.fireLightA);

    this.fireLightB = new THREE.PointLight(0xff6a00, 0, 19, 1.45);
    this.fireLightB.castShadow = false;
    this.scene.add(this.fireLightB);

    // 3. Classic 2.5D Isometric Orthographic Camera (~35.264 deg pitch, 45 deg yaw)
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;
    this.camera = new THREE.OrthographicCamera(
      (-ISO_FRUSTUM_HEIGHT * aspect) / 2,
      (ISO_FRUSTUM_HEIGHT * aspect) / 2,
      ISO_FRUSTUM_HEIGHT / 2,
      -ISO_FRUSTUM_HEIGHT / 2,
      1,
      200,
    );

    // 4. Selective HDR Bloom Post-Processing Pipeline (HalfFloatType + NearestFilter pixel-art safe)
    const { renderW, renderH } = this.computeRenderDimensions(width, height);
    const supportsHalfFloat =
      !this.isSoftwareGl &&
      (this.renderer.capabilities.isWebGL2 ||
        this.renderer.extensions.has('EXT_color_buffer_half_float'));
    const composerTarget = new THREE.WebGLRenderTarget(renderW, renderH, {
      type: supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      generateMipmaps: false,
      depthBuffer: true,
    });
    this.renderer.setSize(renderW, renderH, false);

    this.composer = new EffectComposer(this.renderer, composerTarget);
    this.composer.setPixelRatio(1);
    this.composer.setSize(renderW, renderH);

    this.renderPass = new RenderPass(this.scene, this.camera);
    const { bloomW, bloomH } = this.computeBloomDimensions(renderW, renderH);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(bloomW, bloomH),
      BLOOM_STRENGTHS[this.graphicsSettings.bloom],
      BLOOM_RADII[this.graphicsSettings.bloom],
      SELECTIVE_BLOOM_THRESHOLD,
    );
    this.bloomPass.enabled = !this.isSoftwareGl && this.graphicsSettings.bloom !== 'off';
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
    // Keep bloom blur pyramid at its capped performance resolution after composer.setSize()
    this.bloomPass.setSize(bloomW, bloomH);

    // 5. Build world, Smoke Beast, VFX, and Sound
    this.farm = new FarmWorld();
    this.farm.setGrassDensity(GRASS_DENSITY_FACTORS[this.graphicsSettings.grassDensity]);
    this.farm.setRealShadowsEnabled(this.renderer.shadowMap.enabled);
    this.scene.add(this.farm.root);

    this.beastRig = new SmokeBeastRig();
    this.beastRig.setRealShadowsEnabled(this.renderer.shadowMap.enabled);
    this.scene.add(this.beastRig.root);

    this.meteorForm = new SmokeMeteorForm();
    this.scene.add(this.meteorForm.smokeMeteorGroup);

    this.wingForm = new SmokeWingForm();
    this.scene.add(this.wingForm.smokeWingGroup);

    this.vfx = new VfxSystem();
    this.vfx.setParticleQuality(this.graphicsSettings.vfxParticles);
    this.vfx.setGroundBurnCallback(
      (x, z, r, heat, charAmt, incremental) => {
        if (incremental) {
          this.farm.burnMask.addBurnBrush(x, z, r, heat, charAmt);
        } else {
          this.farm.burnMask.stampBurn(x, z, r, heat, charAmt);
        }
      },
      (x, z) => this.farm.burnMask.isWater(x, z) || (this.farm.burnMask.isPavedOrWater(x, z) && Math.random() < 0.72),
    );
    this.scene.add(this.vfx.root);

    this.sound = new SoundEngine();
    this.hitCallbacks = this.makeHitCallbacks();
    this.breathHitCallbacks = {
      ...this.hitCallbacks,
      onPoleSnap: (px: number, py: number, pz: number) => {
        this.hitCallbacks.onPoleSnap(px, py, pz);
        this.vfx.spawnBlackFlameBurnBurst(px, pz, this.beastState.breathDirX, this.beastState.breathDirZ);
      },
      onWoodBreak: (wx: number, wz: number, color: number) => {
        this.hitCallbacks.onWoodBreak(wx, wz, color);
        this.vfx.spawnBlackFlameBurnBurst(wx, wz, this.beastState.breathDirX, this.beastState.breathDirZ);
      },
      onCropFlatten: (cx: number, cz: number) => {
        this.hitCallbacks.onCropFlatten(cx, cz);
        this.vfx.spawnBlackFlameCropChar(cx, cz, this.beastState.breathDirX, this.beastState.breathDirZ);
      },
    };
    this.wingHitCallbacks = {
      ...this.hitCallbacks,
      onWingSideBurst: (wx: number, wz: number, color: number, sideDirX: number, sideDirZ: number) => {
        this.sound.playWoodBreak();
        this.rumble('wood');
        this.vfx.spawnWingSideWoodBurst(wx, wz, color, sideDirX, sideDirZ);
        this.bumpCombo(1);
      },
    };

    this.beastState = createInitialBeastState();
    this.input = createEmptyInput();
    this.destruction = createInitialDestructionStats(this.farm.getTotalBuildingCount());

    this.camTargetX = this.beastState.x - 1.5;
    this.camTargetZ = this.beastState.z - 2.5;
    this.applyCameraTransform(0, 0);

    // Pre-warm shaders on GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind input & resize observers
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    this.emitHud();
    this.lastTime = performance.now();
    this.tick();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('pointerdown', this.handlePointerUnlock, { passive: true });
    window.addEventListener('touchstart', this.handlePointerUnlock, { passive: true });
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleVisibility);
    document.addEventListener('fullscreenchange', this.handleViewportChange);
    document.addEventListener('webkitfullscreenchange', this.handleViewportChange);
    window.addEventListener('orientationchange', this.handleViewportChange);
    window.addEventListener('gamepadconnected', this.handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('dragstart', this.handleDragStart);
    this.renderer.domElement.addEventListener('contextmenu', this.handleContextMenu);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
  }

  private handleDragStart = (e: Event): void => {
    e.preventDefault();
  };

  private handlePointerUnlock = (): void => {
    this.sound.unlock();
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private handleViewportChange = (): void => {
    this.handleResize();
    window.setTimeout(() => this.handleResize(), 120);
  };

  private computeRenderDimensions(clientWidth: number, clientHeight: number): {
    renderW: number;
    renderH: number;
  } {
    const aspect = Math.max(0.25, clientWidth / Math.max(1, clientHeight));
    let renderH: number;
    if (this.graphicsSettings.renderScale === 50) {
      renderH = 300; // Retro chunky pixel art
    } else if (this.graphicsSettings.renderScale === 75) {
      renderH = 420; // Crisp indie 2.5D pixel art
    } else {
      // Crisp HD pixel art capped at 680p (avoids accidental Windows 125-150% DPI supersampling to 900p!)
      renderH = Math.max(540, Math.min(680, Math.round(clientHeight)));
    }
    const renderW = Math.max(160, Math.round(renderH * aspect));
    return { renderW, renderH };
  }

  private computeBloomDimensions(renderW: number, renderH: number): {
    bloomW: number;
    bloomH: number;
  } {
    // Cap UnrealBloomPass internal Gaussian pyramid to <= 480px wide (~4-8x faster fill-rate on High/Ultra with identical soft glow!)
    const maxW = 480;
    if (renderW <= maxW) {
      return { bloomW: renderW, bloomH: renderH };
    }
    const scale = maxW / renderW;
    return {
      bloomW: maxW,
      bloomH: Math.max(90, Math.round(renderH * scale)),
    };
  }

  private handleResize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;

    this.camera.left = (-ISO_FRUSTUM_HEIGHT * aspect) / 2;
    this.camera.right = (ISO_FRUSTUM_HEIGHT * aspect) / 2;
    this.camera.top = ISO_FRUSTUM_HEIGHT / 2;
    this.camera.bottom = -ISO_FRUSTUM_HEIGHT / 2;
    this.camera.updateProjectionMatrix();

    const { renderW, renderH } = this.computeRenderDimensions(width, height);
    this.renderer.setSize(renderW, renderH, false);
    this.composer.setSize(renderW, renderH);
    const { bloomW, bloomH } = this.computeBloomDimensions(renderW, renderH);
    this.bloomPass.setSize(bloomW, bloomH);
  }

  public getGraphicsSettings(): GraphicsSettings {
    return { ...this.graphicsSettings };
  }

  public getGpuRendererName(): string {
    return this.gpuLabel;
  }

  /**
   * Live-applies all Graphics Settings without restarting the match and cleanly disposes
   * replaced GPU shadow maps so toggling presets repeatedly leaks zero WebGL memory.
   */
  public applyGraphicsSettings(next: GraphicsSettings): void {
    if (this.disposed) return;
    const prev = this.graphicsSettings;
    this.graphicsSettings = { ...next };
    saveGraphicsSettings(this.graphicsSettings);

    // 1. Render Scale (preserves orthographic framing & y=0 mouse raycasting accuracy)
    if (prev.renderScale !== next.renderScale) {
      this.handleResize();
    }

    // 2. Shadow Quality & Softness (disposes old shadow map before recreating!)
    const prevShadowSize = SHADOW_MAP_SIZES[prev.shadowQuality];
    const nextShadowSize = SHADOW_MAP_SIZES[next.shadowQuality];
    const prevShadowEnabled = this.renderer.shadowMap.enabled;
    const nextShadowEnabled = !this.isSoftwareGl && nextShadowSize > 0;

    this.renderer.shadowMap.enabled = nextShadowEnabled;
    this.dirLight.castShadow = nextShadowEnabled;
    this.farm.setRealShadowsEnabled(nextShadowEnabled);
    this.beastRig.setRealShadowsEnabled(nextShadowEnabled);

    if (nextShadowEnabled && (prevShadowSize !== nextShadowSize || !this.dirLight.shadow.map)) {
      this.dirLight.shadow.mapSize.set(nextShadowSize, nextShadowSize);
      this.dirLight.shadow.map?.dispose();
      this.dirLight.shadow.map = null;
      this.dirLight.shadow.mapPass?.dispose();
      this.dirLight.shadow.mapPass = null;
      this.dirLight.shadow.needsUpdate = true;
    } else if (!nextShadowEnabled && this.dirLight.shadow.map) {
      this.dirLight.shadow.map.dispose();
      this.dirLight.shadow.map = null;
      this.dirLight.shadow.mapPass?.dispose();
      this.dirLight.shadow.mapPass = null;
    }

    this.dirLight.shadow.radius = next.softShadows
      ? nextShadowSize >= 2048
        ? 3.2
        : 2.5
      : 1.0;

    // Recompile shadow-receiving materials ONLY when shadowMap.enabled toggles Off <-> On
    if (prevShadowEnabled !== nextShadowEnabled) {
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.material) return;
        if (Array.isArray(mesh.material)) {
          for (const m of mesh.material) m.needsUpdate = true;
        } else {
          mesh.material.needsUpdate = true;
        }
      });
    }

    // 3. Selective HDR Bloom (completely bypassed when Off for max mobile FPS)
    this.bloomPass.strength = BLOOM_STRENGTHS[next.bloom];
    this.bloomPass.radius = BLOOM_RADII[next.bloom];
    this.bloomPass.threshold = SELECTIVE_BLOOM_THRESHOLD;
    this.bloomPass.enabled = !this.isSoftwareGl && next.bloom !== 'off';

    // 4. Dynamic Combat Fire PointLights + Cool Back-Rim Fill
    this.rimLight.intensity = next.dynamicLights ? 0.38 : 0;
    if (!next.dynamicLights) {
      this.fireLightA.intensity = 0;
      this.fireLightB.intensity = 0;
    }

    // 5. Grass & Wildflower Density (O(1) InstancedMesh.count update, ZERO reallocation!)
    this.farm.setGrassDensity(GRASS_DENSITY_FACTORS[next.grassDensity]);

    // 6. VFX Particle Quality
    this.vfx.setParticleQuality(next.vfxParticles);

    // Ensure at least 1 shadow update runs immediately while paused so live preview reflects new settings
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private handleBlur = (): void => {
    this.clearHeldInputs();
  };

  private handleVisibility = (): void => {
    if (document.hidden) {
      this.clearHeldInputs();
    }
  };

  private handleGamepadConnected = (): void => {
    this.gamepadConnected = true;
    this.setInputDevice('xbox');
    this.emitHud();
  };

  private handleGamepadDisconnected = (): void => {
    const remaining =
      typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function'
        ? pickActiveGamepad(navigator.getGamepads())
        : null;
    if (!remaining) {
      this.gamepadConnected = false;
      this.inputDevice = 'keyboard';
      this.input.moveAxisX = 0;
      this.input.moveAxisY = 0;
      this.gamepad.clearSprintToggle();
      this.gamepad.resetEdgeState();
      this.input.sprint = this.kbSprint;
      this.emitHud();
    }
  };

  private setInputDevice(next: InputDevice): void {
    if (this.inputDevice === next) return;
    this.inputDevice = next;
    this.emitHud();
  }

  private rumble(preset: RumblePreset): void {
    if (this.inputDevice !== 'xbox') return;
    this.gamepad.triggerRumble(preset, performance.now());
  }

  public clearHeldInputs(): void {
    this.input.up = false;
    this.input.down = false;
    this.input.left = false;
    this.input.right = false;
    this.kbSprint = false;
    this.input.sprint = false;
    this.input.moveAxisX = 0;
    this.input.moveAxisY = 0;
    this.lmbPressing = false;
    this.lmbHoldTime = 0;
    this.lmbHeld = false;
    this.spacePressing = false;
    this.spaceHoldTime = 0;
    this.spaceHeld = false;
    this.spaceConsumedByCombo = false;
    this.gpBreathHeld = false;
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchSprint = false;
    this.touchPressing = false;
    this.touchHoldTime = 0;
    this.touchBreathHeld = false;
    this.touchBreathAimX = 0;
    this.touchBreathAimY = 0;
    this.touchSlamPressing = false;
    this.touchSlamHoldTime = 0;
    this.touchSlamHeld = false;
    this.touchSlamConsumedByCombo = false;
    this.touchSlamGrace = 0;
    this.touchSlamAimX = 0;
    this.touchSlamAimY = 0;
    this.prevWingComboReady = false;
    this.input.breathHeld = false;
    this.input.breathReleased = false;
    this.input.slamHeld = false;
    this.input.slamReleased = false;
    this.input.wingDashBuffered = 0;
    this.sound.stopBreathAudio();
    this.sound.stopSlamCharge();
    this.sound.stopWingSkimJet();
    this.gamepad.clearSprintToggle();
  }

  /**
   * Returns true while holding SPACE / Touch SLAM long enough to branch into Wing Skim Stage 2.
   */
  private isWingComboWindowActive(): boolean {
    if (this.beastState.cooldowns.dash > 0) return false;
    return (
      this.beastState.action === 'leap_charge' ||
      (this.spacePressing &&
        !this.spaceConsumedByCombo &&
        this.spaceHoldTime >= BEAST_WING_COMBO_HOLD_MIN) ||
      (this.touchSlamPressing &&
        !this.touchSlamConsumedByCombo &&
        this.touchSlamHoldTime >= BEAST_WING_COMBO_HOLD_MIN)
    );
  }

  /**
   * Meteor Charge Cancel Combo: cancels Meteor Charge cleanly without consuming `cooldowns.slam`
   * and arms `spaceConsumedByCombo` so later releasing SPACE never fires an accidental Meteor Slam!
   */
  private tryTriggerWingSkimCombo(aimDirX: number | null, aimDirZ: number | null): boolean {
    if (!this.isWingComboWindowActive()) return false;

    if (this.touchSlamGrace > 0) {
      // Jari sudah dilepas dari SLAM (hape) -> batalkan pelepasan slam yang tertunda, jangan meluncur!
      this.touchSlamGrace = 0;
    }
    if (this.spacePressing) {
      this.spaceConsumedByCombo = true;
      this.spaceHeld = false;
    }
    if (this.touchSlamPressing) {
      this.touchSlamConsumedByCombo = true;
      this.touchSlamHeld = false;
    }
    this.input.slamHeld = false;
    this.input.slamReleased = false;
    this.input.slamBuffered = 0;
    this.sound.stopSlamCharge();

    this.input.aimDirX = aimDirX;
    this.input.aimDirZ = aimDirZ;
    this.input.wingDashBuffered = INPUT_BUFFER_WINDOW;
    return true;
  }

  /**
   * Drives 360-degree analog movement + sprint from the Android virtual thumbstick.
   */
  public setTouchMove(axisX: number, axisY: number, sprint: boolean): void {
    this.sound.unlock();
    this.setInputDevice('touch');
    this.touchMoveX = axisX;
    this.touchMoveY = axisY;
    this.touchSprint = sprint;
    if (this.phase !== 'playing') return;

    this.input.moveAxisX = axisX;
    this.input.moveAxisY = axisY;
    this.input.sprint = this.kbSprint || sprint;

    if (
      Math.hypot(axisX, axisY) > 0.08 &&
      Math.hypot(this.touchBreathAimX, this.touchBreathAimY) <= 0.08
    ) {
      const aimWorld = screenInputToIsoWorld(axisX, axisY);
      if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
        this.input.cursorAimX = aimWorld.x;
        this.input.cursorAimZ = aimWorld.z;
      }
    }
  }

  /**
   * Tap (< 0.20s) -> Ferocious Bite (supports flick-aim);
   * Hold (>= 0.20s) + Drag -> charge & steer Black Flame Breath 360°, release to fire!
   */
  public setTouchBreathHold(held: boolean): void {
    this.sound.unlock();
    this.setInputDevice('touch');
    if (this.phase !== 'playing') {
      this.touchPressing = false;
      this.touchHoldTime = 0;
      this.touchBreathHeld = false;
      this.touchBreathAimX = 0;
      this.touchBreathAimY = 0;
      this.input.breathHeld = false;
      this.input.breathReleased = false;
      return;
    }

    if (held) {
      this.touchPressing = true;
      this.touchHoldTime = 0;
      this.touchBreathHeld = false;
      this.touchBreathAimX = 0;
      this.touchBreathAimY = 0;
      if (Math.hypot(this.touchMoveX, this.touchMoveY) > 0.08) {
        const aimWorld = screenInputToIsoWorld(this.touchMoveX, this.touchMoveY);
        if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
          this.input.cursorAimX = aimWorld.x;
          this.input.cursorAimZ = aimWorld.z;
        }
      }
    } else if (this.touchPressing) {
      const wasPromoted = this.touchBreathHeld;
      const aimX = this.touchBreathAimX;
      const aimY = this.touchBreathAimY;
      this.touchPressing = false;
      this.touchHoldTime = 0;
      this.touchBreathHeld = false;
      this.touchBreathAimX = 0;
      this.touchBreathAimY = 0;
      if (!wasPromoted) {
        // Quick tap on mobile -> Ferocious Bite (aimed toward drag direction if flicked!)
        if (Math.hypot(aimX, aimY) > 0.08) {
          const aimWorld = screenInputToIsoWorld(aimX, aimY);
          if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
            this.input.aimDirX = aimWorld.x;
            this.input.aimDirZ = aimWorld.z;
          }
        }
        this.input.biteBuffered = INPUT_BUFFER_WINDOW;
      } else {
        this.input.breathHeld = this.lmbHeld || this.gpBreathHeld;
        if (!this.input.breathHeld) {
          this.input.breathReleased = true;
        }
      }
    }
  }

  /**
   * Steers Black Flame Breath charge & Ferocious Bite aim 360° while dragging the right thumb.
   */
  public setTouchBreathAim(axisX: number, axisY: number): void {
    this.touchBreathAimX = axisX;
    this.touchBreathAimY = axisY;
    if (this.phase !== 'playing') return;
    if (Math.hypot(axisX, axisY) > 0.08) {
      const aimWorld = screenInputToIsoWorld(axisX, axisY);
      if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
        this.input.cursorAimX = aimWorld.x;
        this.input.cursorAimZ = aimWorld.z;
      }
    }
  }

  /**
   * Releases a drag-aimed Android Smoke Slash or Comet Dash in the exact dragged 360° direction
   * (or falls back to left-stick / facing direction on a quick tap).
   */
  public triggerTouchAimedSkill(skill: 'slash' | 'dash', axisX: number, axisY: number): void {
    this.sound.unlock();
    this.setInputDevice('touch');
    if (this.phase !== 'playing') return;

    if (Math.hypot(axisX, axisY) > 0.08) {
      const aimWorld = screenInputToIsoWorld(axisX, axisY);
      if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
        this.input.aimDirX = aimWorld.x;
        this.input.aimDirZ = aimWorld.z;
      }
    } else if (Math.hypot(this.touchMoveX, this.touchMoveY) > 0.08) {
      const aimWorld = screenInputToIsoWorld(this.touchMoveX, this.touchMoveY);
      if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
        this.input.aimDirX = aimWorld.x;
        this.input.aimDirZ = aimWorld.z;
      }
    } else {
      this.input.aimDirX = null;
      this.input.aimDirZ = null;
    }

    if (skill === 'slash') {
      this.input.slashBuffered = INPUT_BUFFER_WINDOW;
    } else if (!this.tryTriggerWingSkimCombo(this.input.aimDirX, this.input.aimDirZ)) {
      this.input.dashBuffered = INPUT_BUFFER_WINDOW;
    }
  }

  /**
   * Android Meteor Slam:
   * - Quick Tap (< 0.25s) -> Stage 1 Dark Smoke Slam immediately.
   * - Hold (>= 0.25s) -> Meteor Charge Stage 2; drag thumb on button to aim landing reticle, release to unleash!
   */
  public setTouchSlamHold(held: boolean): void {
    this.sound.unlock();
    this.setInputDevice('touch');
    if (this.phase !== 'playing') {
      this.touchSlamPressing = false;
      this.touchSlamHoldTime = 0;
      this.touchSlamHeld = false;
      this.touchSlamAimX = 0;
      this.touchSlamAimY = 0;
      this.input.slamHeld = this.spaceHeld;
      this.input.slamReleased = false;
      return;
    }

    if (held) {
      if (this.touchSlamGrace > 0) return; // masih nunggu Dash gantian, abaikan tekan ulang
      const recoverCancelReady =
        this.beastState.action === 'leap_recover' &&
        (this.beastState.slamStage === 2
          ? this.beastState.actionTimer >= BEAST_SLAM_STAGE2_CANCEL_TIME
          : this.beastState.actionTimer >= this.beastState.actionDuration * 0.55);
      const wingSkidCancelReady =
        this.beastState.action === 'wing_skid' &&
        this.beastState.actionTimer >= BEAST_WING_SKID_CANCEL_TIME;
      const canStartSlam =
        this.beastState.cooldowns.slam <= 0 &&
        (this.beastState.action === 'idle' ||
          this.beastState.action === 'walk' ||
          this.beastState.action === 'run' ||
          recoverCancelReady ||
          wingSkidCancelReady);
      if (canStartSlam) {
        this.touchSlamPressing = true;
        this.touchSlamHoldTime = 0;
        this.touchSlamHeld = false;
        this.touchSlamConsumedByCombo = false;
        this.touchSlamAimX = 0;
        this.touchSlamAimY = 0;
      }
    } else if (this.touchSlamPressing) {
      const wasConsumed = this.touchSlamConsumedByCombo;
      const wasCharging = this.touchSlamHeld;
      this.touchSlamPressing = false;
      this.touchSlamHoldTime = 0;
      this.touchSlamHeld = false;
      this.touchSlamConsumedByCombo = false;
      if (wasConsumed) {
        // Ignore release after Wing Skim combo cancel (never fire accidental Meteor Slam!)
        return;
      }
      if (!wasCharging) {
        // Quick tap (< 0.25s) -> Stage 1 Dark Smoke Slam immediately!
        this.input.slamBuffered = INPUT_BUFFER_WINDOW;
      } else if (
        this.beastState.action === 'leap_charge' &&
        this.beastState.cooldowns.dash <= 0 &&
        !this.spaceHeld
      ) {
        // Hape: tahan charge sebentar setelah jari dilepas -> bisa tekan Comet Dash gantian (Wing Skim)!
        // Kalau gak ada yang ditekan sampai waktunya habis, slam dilepas seperti biasa.
        this.touchSlamGrace = TOUCH_SLAM_COMBO_GRACE;
      } else {
        this.input.slamHeld = this.spaceHeld;
        if (!this.input.slamHeld) {
          this.input.slamReleased = true;
        }
      }
    }
  }

  /**
   * Steers the 3D ground landing reticle while holding & dragging the Android SLAM button.
   * axisX / axisY are screen-space normalized [-1..1] (right = +X, up = +Y).
   */
  public setTouchSlamAim(axisX: number, axisY: number): void {
    if (this.touchSlamGrace > 0) return; // kunci arah bidik selama masa tunggu
    this.touchSlamAimX = axisX;
    this.touchSlamAimY = axisY;
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;

    // Prevent page scroll on arrows / space
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    this.sound.unlock();
    this.setInputDevice('keyboard');

    // Title screen start handshake on Enter / Space
    if (this.phase === 'title') {
      if (code === 'Enter' || code === 'Space') {
        this.startGame();
      }
      return;
    }

    // Pause toggle on Escape or P
    if ((code === 'Escape' || code === 'KeyP') && !e.repeat) {
      this.setPhase(this.phase === 'playing' ? 'paused' : 'playing');
      return;
    }

    // Mute toggle on M
    if (code === 'KeyM' && !e.repeat) {
      this.toggleMute();
      return;
    }

    // Reset farm on R
    if (code === 'KeyR' && !e.repeat && this.phase === 'playing') {
      this.resetFarm();
      return;
    }

    if (this.phase !== 'playing') return;

    if (code === 'KeyW' || code === 'ArrowUp') this.input.up = true;
    if (code === 'KeyS' || code === 'ArrowDown') this.input.down = true;
    if (code === 'KeyA' || code === 'ArrowLeft') this.input.left = true;
    if (code === 'KeyD' || code === 'ArrowRight') this.input.right = true;
    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      this.kbSprint = true;
      this.input.sprint = true;
    }

    if (!e.repeat) {
      if (code === 'Space') {
        const recoverCancelReady =
          this.beastState.action === 'leap_recover' &&
          (this.beastState.slamStage === 2
            ? this.beastState.actionTimer >= BEAST_SLAM_STAGE2_CANCEL_TIME
            : this.beastState.actionTimer >= this.beastState.actionDuration * 0.55);
        const wingSkidCancelReady =
          this.beastState.action === 'wing_skid' &&
          this.beastState.actionTimer >= BEAST_WING_SKID_CANCEL_TIME;
        const canStartSlam =
          this.beastState.cooldowns.slam <= 0 &&
          (this.beastState.action === 'idle' ||
            this.beastState.action === 'walk' ||
            this.beastState.action === 'run' ||
            recoverCancelReady ||
            wingSkidCancelReady);
        if (canStartSlam) {
          this.spacePressing = true;
          this.spaceHoldTime = 0;
          this.spaceHeld = false;
          this.spaceConsumedByCombo = false;
        }
      } else if (code === 'KeyE') {
        this.input.aimDirX = null;
        this.input.aimDirZ = null;
        this.input.slashBuffered = INPUT_BUFFER_WINDOW;
      } else if (code === 'KeyK') {
        let aimX: number | null = null;
        let aimZ: number | null = null;
        if (this.hasCursorWorld) {
          const dx = this.cursorWorldX - this.beastState.x;
          const dz = this.cursorWorldZ - this.beastState.z;
          if (Math.hypot(dx, dz) > 0.3) {
            aimX = dx;
            aimZ = dz;
          }
        }
        if (!this.tryTriggerWingSkimCombo(aimX, aimZ)) {
          this.input.aimDirX = null;
          this.input.aimDirZ = null;
          this.input.dashBuffered = INPUT_BUFFER_WINDOW;
        }
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    const code = e.code;
    if (code === 'KeyW' || code === 'ArrowUp') this.input.up = false;
    if (code === 'KeyS' || code === 'ArrowDown') this.input.down = false;
    if (code === 'KeyA' || code === 'ArrowLeft') this.input.left = false;
    if (code === 'KeyD' || code === 'ArrowRight') this.input.right = false;
    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      this.kbSprint = false;
      this.input.sprint = false;
    }
    if (code === 'Space' && this.spacePressing) {
      const wasConsumed = this.spaceConsumedByCombo;
      const wasCharging = this.spaceHeld;
      this.spacePressing = false;
      this.spaceHoldTime = 0;
      this.spaceHeld = false;
      this.spaceConsumedByCombo = false;
      if (wasConsumed) {
        // CRITICAL Anti-Accidental Slam guard: ignore SPACE release after triggering Wing Skim combo!
        return;
      }
      if (!wasCharging) {
        // Quick Tap (< 0.25s) -> Stage 1 Dark Smoke Slam immediately!
        this.input.slamBuffered = INPUT_BUFFER_WINDOW;
      } else {
        // Release from Meteor Charge -> Stage 2 if >= 0.95 charge, else Stage 1!
        this.input.slamHeld = false;
        this.input.slamReleased = true;
      }
    }
  };

  private updateCursorWorld(clientX: number, clientY: number): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_ndc, this.camera);
    if (_raycaster.ray.intersectPlane(_groundPlane, _hitPoint)) {
      this.cursorWorldX = _hitPoint.x;
      this.cursorWorldZ = _hitPoint.z;
      this.hasCursorWorld = true;
      return true;
    }
    return false;
  }

  private handlePointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' || this.phase !== 'playing') return;
    this.updateCursorWorld(e.clientX, e.clientY);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    this.sound.unlock();
    this.setInputDevice('keyboard');
    if (this.phase !== 'playing') return;

    const hit = this.updateCursorWorld(e.clientX, e.clientY);
    if (e.button === 0) {
      // LMB Tap (< 0.20s) -> Ferocious Bite; Hold (>= 0.20s) -> Black Flame Breath Charge
      this.lmbPressing = true;
      this.lmbHoldTime = 0;
      this.lmbHeld = false;
    } else {
      // Right Click aims & triggers Wing Skim Stage 2 (if holding SPACE) or normal Comet Dash Stage 1!
      let aimX: number | null = null;
      let aimZ: number | null = null;
      if (hit) {
        const dx = this.cursorWorldX - this.beastState.x;
        const dz = this.cursorWorldZ - this.beastState.z;
        if (Math.hypot(dx, dz) > 0.3) {
          aimX = dx;
          aimZ = dz;
        }
      }
      if (!this.tryTriggerWingSkimCombo(aimX, aimZ)) {
        this.input.aimDirX = aimX;
        this.input.aimDirZ = aimZ;
        this.input.dashBuffered = INPUT_BUFFER_WINDOW;
      }
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.button !== 0 || !this.lmbPressing) return;
    const wasBreath = this.lmbHeld;
    this.lmbPressing = false;
    this.lmbHoldTime = 0;
    this.lmbHeld = false;

    if (!wasBreath) {
      // Released before 0.20s threshold -> Ferocious Bite immediately!
      if (this.hasCursorWorld) {
        const dx = this.cursorWorldX - this.beastState.x;
        const dz = this.cursorWorldZ - this.beastState.z;
        if (Math.hypot(dx, dz) > 0.3) {
          this.input.aimDirX = dx;
          this.input.aimDirZ = dz;
        }
      }
      this.input.biteBuffered = INPUT_BUFFER_WINDOW;
    } else {
      this.input.breathHeld = this.gpBreathHeld || this.touchBreathHeld;
      if (!this.input.breathHeld) {
        this.input.breathReleased = true;
      }
    }
  };

  private handlePointerCancel = (): void => {
    if (!this.lmbPressing) return;
    const wasBreath = this.lmbHeld;
    this.lmbPressing = false;
    this.lmbHoldTime = 0;
    this.lmbHeld = false;
    if (wasBreath) {
      this.input.breathHeld = this.gpBreathHeld || this.touchBreathHeld;
      if (!this.input.breathHeld) {
        this.input.breathReleased = true;
      }
    }
  };

  public startGame(): void {
    this.sound.unlock();
    this.clearHeldInputs();
    this.phase = 'playing';
    this.renderer.shadowMap.autoUpdate = true;
    this.renderer.shadowMap.needsUpdate = true;
    this.emitHud();
  }

  public setPhase(next: GamePhase): void {
    this.phase = next;
    // Freeze shadow-map re-renders while paused to eliminate unnecessary 2K/4K depth passes behind modals
    this.renderer.shadowMap.autoUpdate = next !== 'paused';
    if (next !== 'paused' && this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.clearHeldInputs();
    this.emitHud();
  }

  public triggerSkill(skill: SkillId): void {
    this.sound.unlock();
    if (this.phase !== 'playing') return;
    if (skill === 'slam') {
      this.input.slamBuffered = INPUT_BUFFER_WINDOW;
    } else if (skill === 'slash') {
      this.input.aimDirX = null;
      this.input.aimDirZ = null;
      this.input.slashBuffered = INPUT_BUFFER_WINDOW;
    } else if (skill === 'dash') {
      if (!this.tryTriggerWingSkimCombo(null, null)) {
        this.input.dashBuffered = INPUT_BUFFER_WINDOW;
      }
    } else if (skill === 'bite') {
      this.input.biteBuffered = INPUT_BUFFER_WINDOW;
    } else if (skill === 'breath') {
      this.input.breathReleased = true;
    }
  }

  public toggleMute(): void {
    this.sound.toggleMute();
    this.emitHud();
  }

  public resetFarm(): void {
    this.farm.reset();
    this.vfx.reset();
    this.meteorForm.reset();
    this.wingForm.reset();
    this.farm.setGrassPartingRadius(2.45);
    this.beastState = createInitialBeastState();
    this.beastRig.resetGait(this.beastState);
    this.destruction = createInitialDestructionStats(this.farm.getTotalBuildingCount());
    this.combo = 0;
    this.comboTimer = 0;
    this.clearHeldInputs();
    this.stompCamDip = 0;
    this.stompCamVel = 0;
    this.breathBurnFront = 1.2;
    this.craterLightPower = 0;
    this.craterLightAge = 0;
    this.fireLightA.intensity = 0;
    this.fireLightB.intensity = 0;
    this.camZoomFactor = 1.0;
    this.camera.zoom = 1.0;
    this.camera.updateProjectionMatrix();
    this.camTargetX = this.beastState.x;
    this.camTargetZ = this.beastState.z;
    this.emitHud();
  }

  private bumpCombo(amount = 1): void {
    this.combo += amount;
    this.comboTimer = 2.6;
  }

  private makeHitCallbacks() {
    return {
      onPoleSnap: (x: number, y: number, z: number) => {
        this.sound.playPoleSnap();
        this.rumble('pole');
        this.vfx.spawnElectricSparks(x, y, z);
        this.vfx.spawnWoodBurst(x, z, 0x7c6853);
        this.beastState.trauma = Math.min(1, this.beastState.trauma + 0.35);
        this.bumpCombo(3);
      },
      onWoodBreak: (x: number, z: number, color: number) => {
        this.sound.playWoodBreak();
        this.rumble('wood');
        this.vfx.spawnWoodBurst(x, z, color);
        this.bumpCombo(1);
      },
      onCropFlatten: (x: number, z: number) => {
        this.sound.playCropRustle();
        this.vfx.spawnCropLeaves(x, z);
      },
      onTreeHit: (x: number, canopyY: number, z: number) => {
        this.sound.playWoodBreak();
        for (let i = 0; i < 6; i++) {
          this.vfx.emitSmokeDroplet(
            x + (Math.random() - 0.5) * 2.5,
            canopyY + (Math.random() - 0.3) * 1.6,
            z + (Math.random() - 0.5) * 2.5,
            (Math.random() - 0.5) * 1.5,
            1.4 + Math.random() * 1.2,
            (Math.random() - 0.5) * 1.5,
            0.9,
            1.2,
          );
        }
        this.bumpCombo(1);
      },
      onBuildingDamage: (ev: BuildingDamageEvent) => {
        this.sound.playStructureDamage(ev.material);
        this.rumble('wood');
        this.vfx.spawnBuildingDamageVfx(
          ev.x,
          ev.z,
          ev.halfW,
          ev.halfD,
          ev.height,
          ev.material,
          ev.debrisColors,
          ev.dirX,
          ev.dirZ,
        );
        this.beastState.trauma = Math.min(1, this.beastState.trauma + 0.24);
        this.bumpCombo(2);
      },
      onBuildingCollapse: (ev: BuildingDamageEvent) => {
        if (ev.material === 'glass') {
          this.sound.playGlassShatter();
        } else if (ev.material === 'metal') {
          this.sound.playMetalCrash();
        } else {
          this.sound.playBuildingCollapse(ev.tier);
        }
        this.rumble('slam');
        this.vfx.spawnBuildingCollapseVfx(
          ev.x,
          ev.z,
          ev.halfW,
          ev.halfD,
          ev.height,
          ev.tier,
          ev.material,
          ev.debrisColors,
          ev.dirX,
          ev.dirZ,
        );
        this.farm.burnMask.stampBurn(
          ev.x,
          ev.z,
          Math.max(ev.halfW, ev.halfD) + 2.2,
          0.95,
          0.95,
        );
        this.triggerCraterFireLight(ev.x, ev.z, ev.tier === 3 ? 6.8 : 4.6, 2.8);
        this.beastState.trauma = Math.min(1, this.beastState.trauma + (ev.tier === 3 ? 0.82 : 0.55));
        this.bumpCombo(ev.tier === 3 ? 8 : 4);
      },
    };
  }

  private triggerCraterFireLight(x: number, z: number, power: number, duration: number): void {
    this.craterLightX = x;
    this.craterLightZ = z;
    this.craterLightPower = Math.max(this.craterLightPower * 0.5, power);
    this.craterLightAge = 0;
    this.craterLightDuration = duration;
  }

  private updateDynamicFireLights(dt: number, meteorTel: ReturnType<SmokeMeteorForm['getFlightTelemetry']>): void {
    if (!this.graphicsSettings.dynamicLights) {
      this.fireLightA.intensity = 0;
      this.fireLightB.intensity = 0;
      return;
    }

    const flickerA = 0.88 + 0.12 * Math.sin(this.elapsed * 34.0) * Math.cos(this.elapsed * 19.3);
    const flickerB = 0.9 + 0.1 * Math.sin(this.elapsed * 14.5 + 1.3);

    // Pooled Light A: Black Flame Breath mouth glow OR Meteor Slam Stage 2 airborne/apex blaze
    let targetA = 0;
    if (this.beastState.action === 'breath_fire') {
      const p = Math.min(
        1,
        this.beastState.actionTimer / Math.max(0.01, this.beastState.actionDuration),
      );
      const env = p > 0.78 ? Math.max(0, 1 - (p - 0.78) / 0.22) : 1;
      const reach = Math.min(3.5, this.breathBurnFront * 0.35);
      this.fireLightA.position.set(
        _mouthPos.x + this.beastState.breathDirX * reach,
        Math.max(1.5, _mouthPos.y - 0.4),
        _mouthPos.z + this.beastState.breathDirZ * reach,
      );
      targetA = (4.8 + this.beastState.breathPower * 3.4) * env * flickerA;
    } else if (this.beastState.action === 'breath_charge') {
      this.fireLightA.position.set(_mouthPos.x, _mouthPos.y + 0.2, _mouthPos.z);
      targetA = (0.6 + this.beastState.breathCharge * 2.4) * flickerA;
    } else if (meteorTel.active && meteorTel.stage2) {
      this.fireLightA.position.set(_meteorCorePos.x, Math.max(1.6, _meteorCorePos.y), _meteorCorePos.z);
      targetA = (meteorTel.apex ? 8.6 : meteorTel.diving ? 7.4 : meteorTel.melt ? 3.8 : 4.6) * flickerA;
    } else if (this.beastState.action === 'wing_dash') {
      this.fireLightA.position.set(this.beastState.x, Math.max(1.6, this.beastState.y + 0.6), this.beastState.z);
      targetA = 7.4 * flickerA;
    } else if (this.beastState.action === 'wing_skid') {
      this.fireLightA.position.set(this.beastState.x, 1.5, this.beastState.z);
      targetA = 4.2 * flickerA;
    } else if (this.beastState.action === 'leap_charge') {
      this.fireLightA.position.set(this.beastState.x, 1.4, this.beastState.z);
      targetA = (0.8 + this.beastState.slamCharge * 3.0) * flickerA;
    }
    this.fireLightA.intensity += (targetA - this.fireLightA.intensity) * (1 - Math.exp(-18 * dt));

    // Pooled Light B: Impact flash & cooling molten crater pulse
    if (this.craterLightPower > 0.02) {
      this.craterLightAge += dt;
      const lifeT = this.craterLightAge / Math.max(0.1, this.craterLightDuration);
      if (lifeT >= 1) {
        this.craterLightPower = 0;
        this.fireLightB.intensity = 0;
      } else {
        const decay = Math.pow(1 - lifeT, 1.65);
        this.fireLightB.position.set(this.craterLightX, 1.85, this.craterLightZ);
        this.fireLightB.intensity = this.craterLightPower * decay * flickerB;
      }
    } else {
      this.fireLightB.intensity = 0;
    }
  }

  private applyCameraTransform(shakeX: number, shakeY: number): void {
    this.camera.position.set(
      this.camTargetX + ISO_CAMERA_DIST + shakeX,
      ISO_CAMERA_DIST + shakeY,
      this.camTargetZ + ISO_CAMERA_DIST - shakeX * 0.5,
    );
    this.camera.lookAt(this.camTargetX + shakeX * 0.35, 0, this.camTargetZ - shakeX * 0.25);

    // Tight camera-following directional shadow frustum with exact light-space texel snapping
    // (eliminates swimming / shimmering / crawling shadow edges when moving the camera!)
    const shadowHalf = BASE_SHADOW_HALF_EXTENT * Math.max(1.0, this.camZoomFactor * 0.96);
    if (Math.abs(shadowHalf - this.lastShadowHalfSize) > 0.15) {
      this.lastShadowHalfSize = shadowHalf;
      this.dirLight.shadow.camera.left = -shadowHalf;
      this.dirLight.shadow.camera.right = shadowHalf;
      this.dirLight.shadow.camera.top = shadowHalf;
      this.dirLight.shadow.camera.bottom = -shadowHalf;
      this.dirLight.shadow.camera.updateProjectionMatrix();
    }

    const mapSize = Math.max(256, this.dirLight.shadow.mapSize.width || 1024);
    const texelSize = (this.lastShadowHalfSize * 2) / mapSize;
    _shadowCenter.set(this.camTargetX, 0, this.camTargetZ);
    const u = Math.round(_shadowCenter.dot(SUN_RIGHT) / texelSize) * texelSize;
    const v = Math.round(_shadowCenter.dot(SUN_UP) / texelSize) * texelSize;
    const w = _shadowCenter.dot(SUN_DIR);

    _shadowSnapped
      .copy(SUN_RIGHT)
      .multiplyScalar(u)
      .addScaledVector(SUN_UP, v)
      .addScaledVector(SUN_DIR, w);

    this.dirLight.target.position.copy(_shadowSnapped);
    this.dirLight.position.copy(_shadowSnapped).add(SUN_OFFSET);
    this.dirLight.target.updateMatrixWorld();
  }

  private pollGamepad(): void {
    const gp = this.gamepad.poll();
    if (gp.connected !== this.gamepadConnected) {
      this.gamepadConnected = gp.connected;
      if (!gp.connected) {
        this.inputDevice = 'keyboard';
        this.input.moveAxisX = 0;
        this.input.moveAxisY = 0;
        this.input.sprint = this.kbSprint;
      }
      this.emitHud();
    }

    if (!gp.connected) return;

    if (gp.anyActivity) {
      this.sound.unlock();
      this.setInputDevice('xbox');
    }

    if (this.phase === 'title') {
      if (gp.confirm || gp.pause) {
        this.startGame();
      }
      return;
    }

    if (this.phase === 'paused') {
      if (gp.pause || gp.confirm || gp.cancel) {
        this.setPhase('playing');
      } else if (gp.xButton) {
        this.resetFarm();
        this.setPhase('playing');
      } else if (gp.yButton) {
        this.resetFarm();
        this.setPhase('title');
      }
      return;
    }

    // Playing phase
    if (gp.pause) {
      this.setPhase('paused');
      return;
    }
    if (gp.reset) {
      this.resetFarm();
      return;
    }
    if (gp.yButton) {
      this.toggleMute();
    }

    this.input.moveAxisX = Math.hypot(this.touchMoveX, this.touchMoveY) > 0.01 ? this.touchMoveX : gp.moveAxisX;
    this.input.moveAxisY = Math.hypot(this.touchMoveX, this.touchMoveY) > 0.01 ? this.touchMoveY : gp.moveAxisY;
    this.input.sprint = this.kbSprint || this.touchSprint || gp.sprint;

    const applyAim = () => {
      if (gp.hasAim) {
        const aimWorld = screenInputToIsoWorld(gp.aimAxisX, gp.aimAxisY);
        if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
          this.input.aimDirX = aimWorld.x;
          this.input.aimDirZ = aimWorld.z;
          return;
        }
      }
      this.input.aimDirX = null;
      this.input.aimDirZ = null;
    };

    if (gp.slam) {
      this.input.slamBuffered = INPUT_BUFFER_WINDOW;
    }
    if (gp.slash) {
      applyAim();
      this.input.slashBuffered = INPUT_BUFFER_WINDOW;
    }
    if (gp.dash) {
      applyAim();
      if (!this.tryTriggerWingSkimCombo(this.input.aimDirX, this.input.aimDirZ)) {
        this.input.dashBuffered = INPUT_BUFFER_WINDOW;
      }
    }

    // Xbox R3 hold charges Black Flame Breath; release fires
    if (gp.breathHold) {
      this.gpBreathHeld = true;
      this.input.breathHeld = true;
      if (gp.hasAim) {
        const aimWorld = screenInputToIsoWorld(gp.aimAxisX, gp.aimAxisY);
        if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
          this.input.cursorAimX = aimWorld.x;
          this.input.cursorAimZ = aimWorld.z;
        }
      }
    } else if (this.gpBreathHeld) {
      this.gpBreathHeld = false;
      this.input.breathHeld = this.lmbHeld || this.touchBreathHeld;
      if (!this.input.breathHeld) {
        this.input.breathReleased = true;
      }
    }
  }

  private stepFrame(rawDt: number): void {
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsed += dt;

    // Poll Xbox controller in all phases (title / playing / paused)
    this.pollGamepad();

    if (this.phase === 'paused') {
      this.sound.updateSmokeAura(false, 0);
      return;
    }

    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer === 0) this.combo = 0;
    }

    const hitCallbacks = this.hitCallbacks;

    if (this.phase === 'playing') {
      // Promote LMB hold >= 0.20s into Black Flame Breath Charge seamlessly
      if (this.lmbPressing && !this.lmbHeld) {
        this.lmbHoldTime += dt;
        if (this.lmbHoldTime >= BEAST_LMB_HOLD_THRESHOLD) {
          this.lmbHeld = true;
          this.input.breathHeld = true;
          this.input.breathReleased = false;
        }
      }
      if (this.touchPressing && !this.touchBreathHeld) {
        this.touchHoldTime += dt;
        if (this.touchHoldTime >= BEAST_LMB_HOLD_THRESHOLD) {
          this.touchBreathHeld = true;
          this.input.breathHeld = true;
          this.input.breathReleased = false;
        }
      }

      // Promote Space / Touch SLAM hold >= 0.25s into Meteor Charge State seamlessly
      if (this.spacePressing && !this.spaceHeld && !this.spaceConsumedByCombo) {
        this.spaceHoldTime += dt;
        if (this.spaceHoldTime >= BEAST_SLAM_HOLD_THRESHOLD) {
          this.spaceHeld = true;
          this.input.slamHeld = true;
          this.input.slamReleased = false;
        }
      }
      if (this.touchSlamPressing && !this.touchSlamHeld && !this.touchSlamConsumedByCombo) {
        this.touchSlamHoldTime += dt;
        if (this.touchSlamHoldTime >= BEAST_SLAM_HOLD_THRESHOLD) {
          this.touchSlamHeld = true;
          this.input.slamHeld = true;
          this.input.slamReleased = false;
        }
      }

      // Masa tunggu hape: kalau habis tanpa Dash, lepaskan Meteor Slam seperti biasa
      if (this.touchSlamGrace > 0) {
        if (this.beastState.action !== 'leap_charge') {
          this.touchSlamGrace = 0;
        } else {
          this.touchSlamGrace -= dt;
          if (this.touchSlamGrace <= 0) {
            this.touchSlamGrace = 0;
            this.input.slamHeld = this.spaceHeld;
            if (!this.input.slamHeld) this.input.slamReleased = true;
          }
        }
      }

      // Immediately cue HUD when Wing Skim combo window opens (>= 0.12s hold!) or closes
      const curWingCombo = this.isWingComboWindowActive();
      if (curWingCombo !== this.prevWingComboReady) {
        this.prevWingComboReady = curWingCombo;
        this.emitHud();
      }

      // Keep cursor / Android drag-pad aiming synced for Bite, Black Flame sweep, & Meteor Charge ground reticle
      if (this.inputDevice === 'keyboard' && this.hasCursorWorld) {
        this.input.cursorAimX = this.cursorWorldX - this.beastState.x;
        this.input.cursorAimZ = this.cursorWorldZ - this.beastState.z;
        this.input.slamTargetX = this.cursorWorldX;
        this.input.slamTargetZ = this.cursorWorldZ;
      } else if (this.inputDevice === 'touch') {
        const dragMag = Math.min(1, Math.hypot(this.touchSlamAimX, this.touchSlamAimY));
        if (dragMag > 0.08) {
          const isoAim = screenInputToIsoWorld(this.touchSlamAimX, this.touchSlamAimY);
          const aimDist = 4.0 + dragMag * (BEAST_SLAM_MAX_AIM_RANGE - 4.0);
          this.input.slamTargetX = this.beastState.x + isoAim.x * aimDist;
          this.input.slamTargetZ = this.beastState.z + isoAim.z * aimDist;
        } else if (Math.hypot(this.touchMoveX, this.touchMoveY) > 0.12) {
          // If player holds SLAM without dragging right thumb, gently aim along left stick direction
          const stickMag = Math.min(1, Math.hypot(this.touchMoveX, this.touchMoveY));
          const isoMove = screenInputToIsoWorld(this.touchMoveX, this.touchMoveY);
          const aimDist = 6.5 + stickMag * 7.5;
          this.input.slamTargetX = this.beastState.x + isoMove.x * aimDist;
          this.input.slamTargetZ = this.beastState.z + isoMove.z * aimDist;
        } else {
          this.input.slamTargetX = null;
          this.input.slamTargetZ = null;
        }
      } else {
        this.input.slamTargetX = null;
        this.input.slamTargetZ = null;
      }

      const events = stepBeastSimulation(this.beastState, this.input, dt, this.farm.buildings);

      if (events.biteSnap) {
        const { dirX, dirZ } = events.biteSnap;
        this.sound.playBite();
        if (!this.beastRig.getMouthWorldPosition(_mouthPos)) {
          _mouthPos.set(
            this.beastState.x + dirX * 2.4,
            this.beastState.y + 2.8,
            this.beastState.z + dirZ * 2.4,
          );
        }
        this.vfx.spawnBiteSnapVfx(_mouthPos, dirX, dirZ);

        // Tight forward melee hitbox (~3.2u ahead of snout/beast, radius 2.2)
        const biteHitX = _mouthPos.x + dirX * 1.4;
        const biteHitZ = _mouthPos.z + dirZ * 1.4;
        this.farm.burnMask.stampBurn(biteHitX, biteHitZ, 1.4, 0.6, 0.55);
        const biteHitCallbacks = {
          ...hitCallbacks,
          onPoleSnap: (px: number, py: number, pz: number) => {
            hitCallbacks.onPoleSnap(px, py, pz);
            this.vfx.spawnBlackFlameBurnBurst(px, pz, dirX, dirZ);
          },
          onWoodBreak: (wx: number, wz: number, color: number) => {
            hitCallbacks.onWoodBreak(wx, wz, color);
            this.vfx.spawnBlackFlameBurnBurst(wx, wz, dirX, dirZ);
          },
        };
        const hits = this.farm.applyDestructionArea(
          biteHitX,
          biteHitZ,
          2.2,
          dirX,
          dirZ,
          this.destruction,
          biteHitCallbacks,
          1,
          0.12,
        );
        if (hits > 0) {
          this.sound.playBiteCrunch();
          this.rumble('bite');
          this.beastState.trauma = Math.min(1, this.beastState.trauma + 0.28);
          this.beastState.hitstop = Math.max(this.beastState.hitstop, 0.03);
        }
        this.emitHud();
      }

      if (events.breathChargeStarted) {
        this.sound.startBreathCharge();
        this.emitHud();
      }

      if (events.breathFired) {
        const { dirX, dirZ, power, fullCharge } = events.breathFired;
        this.breathBurnFront = 1.2;
        this.sound.playBreathFire(power, this.beastState.actionDuration, fullCharge);
        this.rumble('breath_fire');
        if (!this.beastRig.getMouthWorldPosition(_mouthPos)) {
          _mouthPos.set(
            this.beastState.x + Math.sin(this.beastState.facing) * 2.2,
            this.beastState.y + 3.0,
            this.beastState.z + Math.cos(this.beastState.facing) * 2.2,
          );
        }
        this.vfx.spawnBlackFlameMuzzleBlast(_mouthPos, dirX, dirZ, fullCharge);
        this.emitHud();
      }

      if (events.breathEnded) {
        this.emitHud();
      }

      if (this.beastState.action === 'breath_charge') {
        this.sound.updateBreathCharge(this.beastState.breathCharge);
        if (this.beastState.breathCharge >= 0.95) {
          this.rumble('breath_charge');
        }
      }

      // Fallback footstep SFX/dust only before rigged GLB finishes loading
      if (events.footstep && !this.beastRig.isLoaded()) {
        const isRun = this.beastState.action === 'run';
        const fallbackStrength = isRun ? 1.15 : 0.88;
        this.sound.playFootstep(fallbackStrength, isRun);
        this.vfx.spawnFootPlantVfx(this.beastState.x, this.beastState.z, this.beastState.facing, fallbackStrength, isRun);
      }

      if (events.slamChargeStarted) {
        this.sound.startSlamCharge();
        this.emitHud();
      }

      if (this.beastState.action === 'leap_charge') {
        this.sound.updateSlamCharge(this.beastState.slamCharge);
        if (this.beastState.slamCharge >= 0.95) {
          this.rumble('breath_charge');
        }
      }

      if (events.leapStarted) {
        this.sound.stopSlamCharge();
        this.sound.playLeapStart();
        this.meteorForm.onLeapStart(this.beastState);
        this.emitHud();
      }

      if (events.slamApexFlare) {
        this.sound.playStage2ApexFlare();
      }

      if (events.slamImpact) {
        const { x, z, stage } = events.slamImpact;
        this.rumble('slam');
        this.meteorForm.onSlamImpact(x, z, this.beastState);
        if (stage === 2) {
          // Stage 2 Wave 1 — Blazing Core Starburst (radius 1.15x Stage 1, 5+ dmg instant demolition!)
          this.sound.playStage2ImpactWave1();
          this.vfx.spawnMeteorCrater(x, z, 2);
          this.triggerCraterFireLight(x, z, 11.2, 4.8);
          this.farm.burnMask.stampBurn(x, z, 7.2, 1.0, 1.0);
          this.farm.applyDestructionArea(x, z, 6.2 * 1.15, 0, 0, this.destruction, hitCallbacks, 5, 0);
        } else {
          // Stage 1 — Crisp Dark Smoke Slam (radius 6.2, 3 dmg = instant Tier 2 demolition!)
          this.sound.playMeteorSlam();
          this.vfx.spawnMeteorCrater(x, z, 1);
          this.triggerCraterFireLight(x, z, 5.4, 2.2);
          this.farm.burnMask.stampBurn(x, z, 5.5, 0.65, 0.9);
          this.farm.applyDestructionArea(x, z, 6.2, 0, 0, this.destruction, hitCallbacks, 3, 0);
        }
        // If T-Rex landed on a Tier 3 landmark that survived Stage 1, slide cleanly outside its intact footprint
        const postImpactCol = resolveBeastBuildingCollisions(
          this.beastState.x,
          this.beastState.z,
          BEAST_COLLISION_RADIUS,
          this.farm.buildings,
        );
        if (postImpactCol.hitId !== null) {
          const clamped = clampWorldPos(postImpactCol.x, postImpactCol.z);
          this.beastState.x = clamped.x;
          this.beastState.z = clamped.z;
        }
        this.emitHud();
      }

      if (events.slamAftershock) {
        // Stage 2 Wave 2 (t = 0.14s) — Rolling Aftershock Ring (~1.7x Stage 1 radius, 5+ dmg catastrophic demolition!)
        const { x, z } = events.slamAftershock;
        this.sound.playStage2AftershockWave2();
        this.rumble('slam');
        this.meteorForm.onSlamAftershock(x, z);
        this.vfx.spawnMeteorAftershock(x, z);
        this.triggerCraterFireLight(x, z, 11.8, 5.0);
        this.farm.burnMask.stampBurn(x, z, 10.6, 0.85, 0.85);
        this.farm.applyDestructionArea(x, z, 6.2 * 1.7, 0, 0, this.destruction, hitCallbacks, 5, 0);
      }

      if (events.slamRoarFinisher) {
        // Stage 2 Phase 6 — Predator Roar Finisher SFX + dark smoke & golden spark exhale
        const { dirX, dirZ } = events.slamRoarFinisher;
        this.sound.playStage2RoarFinisher();
        if (!this.beastRig.getMouthWorldPosition(_mouthPos)) {
          _mouthPos.set(
            this.beastState.x + dirX * 2.2,
            this.beastState.y + 3.4,
            this.beastState.z + dirZ * 2.2,
          );
        }
        this.vfx.spawnRoarExhaleVfx(_mouthPos, dirX, dirZ);
      }

      if (events.slashTriggered) {
        const { x, z, dirX, dirZ } = events.slashTriggered;
        this.sound.playSmokeSlash();
        this.rumble('slash');
        this.vfx.spawnSmokeSlashWaves(x, z, dirX, dirZ);
        this.farm.burnMask.stampBurn(x + dirX * 1.6, z + dirZ * 1.6, 1.8, 0.85, 0.75);
        this.farm.applyDestructionArea(
          x + dirX * 2.2,
          z + dirZ * 2.2,
          3.4,
          dirX,
          dirZ,
          this.destruction,
          hitCallbacks,
          1,
          0.2,
        );
      }

      if (events.dashStarted) {
        this.sound.playCometDash();
        this.rumble('dash');
      }

      if (events.wingDashStarted) {
        const { x, z, dirX, dirZ } = events.wingDashStarted;
        this.sound.stopSlamCharge();
        this.sound.playWingUnfurlLaunch();
        this.rumble('dash');
        this.wingForm.onWingDashStart(this.beastState);
        this.vfx.spawnWingUnfurlBurst(x, z, dirX, dirZ);
        this.farm.burnMask.stampBurn(x, z, 2.8, 0.9, 0.85);
        this.emitHud();
      }

      if (events.wingSkimPulse) {
        const { x, z, dirX, dirZ } = events.wingSkimPulse;
        const perpX = -dirZ;
        const perpZ = dirX;
        // Wide blazing grass scorch swath across the sweeping 7.0u wingspan (progressive along flight!)
        this.farm.burnMask.addBurnBrush(x, z, 3.4, 0.95, 0.9, 1.0, 0.96);
        this.farm.burnMask.addBurnBrush(x + perpX * 1.9, z + perpZ * 1.9, 2.0, 0.78, 0.74, 1.0, 0.94);
        this.farm.burnMask.addBurnBrush(x - perpX * 1.9, z - perpZ * 1.9, 2.0, 0.78, 0.74, 1.0, 0.94);

        this.vfx.spawnWingSkimWake(x, z, dirX, dirZ);

        const swath = this.farm.applyWingSkimSwath(
          x,
          z,
          dirX,
          dirZ,
          BEAST_WING_HALF_WIDTH,
          this.destruction,
          this.wingHitCallbacks,
        );

        // Tier 1 prop/pole/fence smoky blast pulse (throttled cleanly in VFX + Audio!)
        if (swath.tier1BlastPoints.length > 0 && swath.structureBlastPoints.length === 0) {
          const pt = swath.tier1BlastPoints[0];
          this.vfx.spawnWingImpactExplosion(pt.x, pt.z, 1, dirX, dirZ);
          this.sound.playWingSmashBlast(1);
        }

        // Tier 2 / Tier 3 building smash: massive billowing dark-smoke detonation + micro hit-stop + boom!
        for (const sHit of swath.structureBlastPoints) {
          this.vfx.spawnWingImpactExplosion(sHit.x, sHit.z, sHit.tier, dirX, dirZ);
          this.sound.playWingSmashBlast(sHit.tier);
          applyWingStructureHitPunch(this.beastState, sHit.tier);
          this.rumble('slam');
          this.triggerCraterFireLight(sHit.x, sHit.z, sHit.tier === 3 ? 9.5 : 7.8, 2.8);
        }

        if (swath.blockedByTier3) {
          // Massive Tier 3 landmark survived the wing slam -> dramatic wing-scrape braking stop!
          triggerWingSkidStop(this.beastState);
          const resolved = resolveBeastBuildingCollisions(
            this.beastState.x,
            this.beastState.z,
            BEAST_COLLISION_RADIUS + 0.3,
            this.farm.buildings,
          );
          if (resolved.hitId !== null) {
            const clamped = clampWorldPos(resolved.x, resolved.z);
            this.beastState.x = clamped.x;
            this.beastState.z = clamped.z;
          }
          this.wingForm.onWingSkidStart();
          this.sound.playWingBrakingSkid(true);
          this.rumble('slam');
          this.vfx.spawnWingBrakingSkidFan(this.beastState.x, this.beastState.z, dirX, dirZ, true);
          this.triggerCraterFireLight(this.beastState.x, this.beastState.z, 8.5, 2.4);
          this.emitHud();
        }
      }

      if (events.wingSkidStarted) {
        const { x, z, dirX, dirZ, blocked } = events.wingSkidStarted;
        this.wingForm.onWingSkidStart();
        this.sound.playWingBrakingSkid(blocked);
        this.rumble('step_run');
        this.vfx.spawnWingBrakingSkidFan(x, z, dirX, dirZ, blocked);
        this.farm.burnMask.stampBurn(x + dirX * 1.4, z + dirZ * 1.4, 3.6, 0.9, 0.85);
        this.triggerCraterFireLight(x + dirX * 1.2, z + dirZ * 1.2, 6.5, 2.0);
        this.emitHud();
      }

      if (events.dashTrenchPoint) {
        const { x, z, dirX, dirZ } = events.dashTrenchPoint;
        this.vfx.spawnDashTrenchSegment(x, z, dirX, dirZ);
        this.farm.burnMask.stampBurn(x, z, 2.2, 0.9, 0.85);
        this.farm.applyDestructionArea(
          this.beastState.x + dirX * 1.6,
          this.beastState.z + dirZ * 1.6,
          3.2,
          dirX,
          dirZ,
          this.destruction,
          hitCallbacks,
          2,
          0.36,
        );
      }

      // Heavy walking/running tramples crops underfoot
      if (this.beastState.action === 'walk' || this.beastState.action === 'run') {
        this.farm.trampleCropsAt(
          this.beastState.x,
          this.beastState.z,
          1.75,
          this.destruction,
          hitCallbacks.onCropFlatten,
        );
      }
    }

    // Update Smoke Beast rig (foot-planting IK + spring-bone tail) and sync quarks aura
    this.beastRig.update(this.beastState, this.elapsed, dt, (footX, footZ, facing, strength, isRun) => {
      if (this.phase !== 'playing') return;
      this.sound.playFootstep(strength, isRun);
      this.rumble(isRun ? 'step_run' : 'step_walk');
      this.vfx.spawnFootPlantVfx(footX, footZ, facing, strength, isRun);
      this.stompCamVel += (isRun ? 3.1 : 1.95) * strength;
      this.beastState.trauma = Math.max(this.beastState.trauma, (isRun ? 0.34 : 0.23) * strength);
      this.farm.trampleCropsAt(
        footX,
        footZ,
        1.9,
        this.destruction,
        hitCallbacks.onCropFlatten,
      );
    });
    this.beastRig.root.updateMatrixWorld(true);
    this.meteorForm.update(this.beastState, this.elapsed, dt);
    this.wingForm.update(this.beastState, this.elapsed, dt);
    const meteorTel = this.meteorForm.getFlightTelemetry(_meteorCorePos, _meteorVelDir);
    const wingTel = this.wingForm.getTelemetry(this.beastState, _wingCorePos, _wingTipL, _wingTipR);
    const hasCol = this.meteorForm.getDissolvingColumnSegment(_meteorColBottom, _meteorColTop);
    const activeFlightCore = meteorTel.active
      ? _meteorCorePos
      : wingTel.active
        ? _wingCorePos
        : null;
    this.vfx.syncBeastAura(this.beastState, this.beastRig, dt, activeFlightCore);
    this.vfx.syncMeteorChargeVfx(this.beastState, dt);
    this.vfx.syncMeteorFlightVfx(
      meteorTel,
      _meteorCorePos,
      _meteorVelDir,
      hasCol ? _meteorColBottom : null,
      hasCol ? _meteorColTop : null,
      dt,
    );
    this.vfx.syncWingSkimVfx(wingTel, _wingCorePos, _wingTipL, _wingTipR);

    // Sync Black Flame Breath VFX (mouth orb, torrent mesh, stream/sparks, sequential rolling scorching wake)
    if (!this.beastRig.getMouthWorldPosition(_mouthPos)) {
      _mouthPos.set(
        this.beastState.x + Math.sin(this.beastState.facing) * 2.2,
        this.beastState.y + 3.0,
        this.beastState.z + Math.cos(this.beastState.facing) * 2.2,
      );
    }

    // Advance live traveling burn wavefront strictly synced to moving Black Flame billows (1.2u -> maxRange over ~0.36-0.44s)
    const isFiringBreath = this.phase === 'playing' && this.beastState.action === 'breath_fire';
    let breathBeamLen = 4.6;
    if (isFiringBreath) {
      const power = this.beastState.breathPower;
      const isQuick = power < BEAST_BREATH_MIN_CHARGE;
      breathBeamLen = isQuick
        ? 4.6
        : BEAST_BREATH_MIN_LENGTH + power * (BEAST_BREATH_MAX_LENGTH - BEAST_BREATH_MIN_LENGTH);
      const travelDur = isQuick ? 0.24 : 0.36 + power * 0.08;
      const reachT = Math.min(1, this.beastState.actionTimer / travelDur);
      const easedReach = 1 - Math.pow(1 - reachT, 1.65);
      this.breathBurnFront = 1.2 + (breathBeamLen - 1.2) * easedReach;
    } else {
      this.breathBurnFront = 1.2;
    }

    this.vfx.syncBlackFlame(this.beastState, _mouthPos, dt, this.breathBurnFront);
    this.updateDynamicFireLights(dt, meteorTel);

    // Sweeping Black Flame cone destruction hitbox & sequential rolling brush burn while firing
    if (isFiringBreath) {
      const power = this.beastState.breathPower;
      const beamLen = breathBeamLen;
      const halfAngle = THREE.MathUtils.degToRad(20 + power * 8);
      const dirX = this.beastState.breathDirX;
      const dirZ = this.beastState.breathDirZ;
      const perpX = -dirZ;
      const perpZ = dirX;
      this.farm.applyDestructionCone(
        _mouthPos.x,
        _mouthPos.z,
        dirX,
        dirZ,
        beamLen,
        halfAngle,
        this.destruction,
        this.breathHitCallbacks,
        1,
        power >= 0.85 ? 0.24 : 0.32,
      );

      // Incremental rolling circular brush strokes between 1.2u and breathBurnFront (ZERO instant full-cone pop!)
      const lifeP = Math.min(
        1,
        this.beastState.actionTimer / Math.max(0.01, this.beastState.actionDuration),
      );
      const tailFade = lifeP > 0.72 ? Math.max(0, 1 - (lifeP - 0.72) / 0.28) : 1.0;
      if (tailFade > 0.12) {
        const front = this.breathBurnFront;
        const span = Math.max(0, front - 1.2);
        const steps = span < 0.35 ? 0 : Math.ceil(span / 1.35);
        const maxDistSpan = Math.max(1.0, beamLen - 1.2);
        const tanHalf = Math.tan(halfAngle);
        const baseHeatAdd = 5.4 * dt * tailFade;
        const baseCharAdd = 4.6 * dt * tailFade;

        for (let i = 0; i <= steps; i++) {
          const sampleD = steps === 0 ? 1.2 : 1.2 + span * (i / steps);
          const distFrac = Math.max(0, Math.min(1, (sampleD - 1.2) / maxDistSpan));
          // Match the full visual width of the rolling Black Flame billows across distance
          const coneHalfW = 0.65 + sampleD * tanHalf * 0.72;
          const brushR = 1.35 + distFrac * 0.95; // widens smoothly 1.35 -> 2.30
          const leadSoft = sampleD > front - 1.6 ? 0.72 : 1.0;

          // Fan 1 center stroke near jaws, expanding to 3 overlapping strokes across the wider far cone
          const lateralFracs = sampleD < 3.2 ? [0] : [-0.62, 0, 0.62];
          for (const lf of lateralFracs) {
            const lateralPos = lf * coneHalfW + (Math.random() - 0.5) * (0.45 + distFrac * 0.7);
            const alongJitter = (Math.random() - 0.5) * 0.4;
            const bx = _mouthPos.x + dirX * (sampleD + alongJitter) + perpX * lateralPos;
            const bz = _mouthPos.z + dirZ * (sampleD + alongJitter) + perpZ * lateralPos;
            // Slightly softer outer wings so edges stay ragged & natural, never a sharp triangle
            const wingFactor = lf === 0 ? 1.0 : 0.82;
            this.farm.burnMask.addBurnBrush(
              bx,
              bz,
              brushR,
              baseHeatAdd * leadSoft * wingFactor,
              baseCharAdd * leadSoft * wingFactor,
              1.0,
              0.96,
            );
          }
        }
      }
    }

    // Living dark smoky wind ambient bed scaled by action intensity (silent on title/pause/mute)
    const auraIntensity =
      this.beastState.action === 'breath_fire' ||
      this.beastState.action === 'dash' ||
      this.beastState.action === 'wing_dash' ||
      this.beastState.action === 'leap_up' ||
      this.beastState.action === 'leap_slam'
        ? 0.28
        : this.beastState.action === 'run' ||
            this.beastState.action === 'wing_skid' ||
            this.beastState.action === 'breath_charge' ||
            this.beastState.action === 'leap_charge'
          ? 0.21
          : this.beastState.action === 'walk'
            ? 0.15
            : 0.09;
    this.sound.updateSmokeAura(this.phase === 'playing', auraIntensity);

    // Expand GPU grass parting radius across the sweeping wingspan during Shadow-Wing Skim!
    const isWingSkimming = this.beastState.action === 'wing_dash';
    this.farm.setGrassPartingRadius(isWingSkimming ? 4.25 : 2.45);
    const grassPartY = isWingSkimming ? 0.2 : this.beastState.y;

    this.farm.update(
      dt,
      this.elapsed,
      (cx, cy, cz) => {
        this.vfx.emitSmokeDroplet(
          cx,
          cy,
          cz,
          (Math.random() - 0.5) * 0.6,
          1.1 + Math.random() * 0.9,
          (Math.random() - 0.5) * 0.6,
          0.75,
          1.15,
        );
      },
      (ev) => {
        // Tall toppling structure (Silo, Windmill, Water Tower) slams into the dirt!
        if (ev.material === 'metal') {
          this.sound.playMetalCrash();
        } else {
          this.sound.playBuildingCollapse(ev.tier);
        }
        this.vfx.spawnBuildingToppleSlamVfx(ev.x, ev.z, ev.material, ev.debrisColors);
        this.beastState.trauma = Math.min(1, this.beastState.trauma + 0.45);
      },
      this.beastState.x,
      grassPartY,
      this.beastState.z,
      (gx, gz) => {
        this.vfx.emitGrassIgniteWisp(gx, gz);
      },
    );

    this.vfx.update(dt, this.elapsed, (wx, wz, dx, dz) => {
      this.farm.burnMask.stampBurn(wx, wz, 1.8, 0.85, 0.75);
      this.farm.applyDestructionArea(wx, wz, 1.85, dx, dz, this.destruction, hitCallbacks, 1, 0.24);
    });

    // Smooth damped orthographic camera follow with slight velocity lead + Meteor Charge aim preview
    let desiredX = this.beastState.x + this.beastState.vx * 0.16;
    let desiredZ = this.beastState.z + this.beastState.vz * 0.16;
    if (this.beastState.action === 'leap_charge') {
      desiredX = THREE.MathUtils.lerp(this.beastState.x, this.beastState.leapTargetX, 0.24);
      desiredZ = THREE.MathUtils.lerp(this.beastState.z, this.beastState.leapTargetZ, 0.24);
    } else if (this.phase === 'title') {
      // Frame the Smoke Beast alongside the crossroads, barn, orange tractor, utility pole, and crops
      desiredX = this.beastState.x - 1.8 + Math.sin(this.elapsed * 0.45) * 0.65;
      desiredZ = this.beastState.z - 3.0 + Math.cos(this.elapsed * 0.35) * 0.45;
    }

    const camBlend = 1 - Math.exp(-5.5 * dt);
    this.camTargetX += (desiredX - this.camTargetX) * camBlend;
    this.camTargetZ += (desiredZ - this.camTargetZ) * camBlend;

    // Dynamic Orthographic Camera Zoom Framing (fixes Apex clipping & frames Stage 2 double-shockwave!)
    let targetZoomFactor = 1.0;
    const isAirborneMeteor =
      this.beastState.action === 'leap_up' || this.beastState.action === 'leap_slam';
    if (isAirborneMeteor) {
      targetZoomFactor = this.beastState.slamStage === 2 ? 1.21 : 1.1;
    } else if (this.beastState.action === 'wing_dash') {
      targetZoomFactor = 1.16;
    } else if (this.beastState.action === 'wing_skid') {
      targetZoomFactor = 1.07;
    } else if (this.beastState.action === 'leap_charge') {
      targetZoomFactor = 1.0 + this.beastState.slamCharge * 0.09;
    } else if (
      this.beastState.action === 'leap_recover' &&
      this.beastState.slamStage === 2 &&
      (this.beastState.hitstop > 0 || this.beastState.actionTimer < 0.26)
    ) {
      targetZoomFactor = 1.18;
    }
    const zoomLambda = targetZoomFactor > this.camZoomFactor ? 7.5 : 3.6;
    this.camZoomFactor += (targetZoomFactor - this.camZoomFactor) * (1 - Math.exp(-zoomLambda * dt));
    const desiredCamZoom = 1 / this.camZoomFactor;
    if (Math.abs(desiredCamZoom - this.camera.zoom) > 0.0004) {
      this.camera.zoom = desiredCamZoom;
      this.camera.updateProjectionMatrix();
    }

    // Vertical camera thump spring on heavy footsteps
    this.stompCamVel += (-this.stompCamDip * 150 - this.stompCamVel * 20) * dt;
    this.stompCamDip += this.stompCamVel * dt;

    // Decaying trauma^2 camera shake on slams, slashes, and pole snaps
    const shakeMag = this.beastState.trauma * this.beastState.trauma * 1.15;
    const shakeX = shakeMag > 0.001 ? Math.sin(this.elapsed * 62) * shakeMag : 0;
    const shakeY = shakeMag > 0.001 ? Math.cos(this.elapsed * 77) * shakeMag * 0.75 : 0;
    this.applyCameraTransform(shakeX, shakeY - this.stompCamDip);

    // Throttle React HUD updates to ~12 Hz (or ~30 Hz during Black Flame / Meteor charge gauge fill)
    this.hudThrottle -= dt;
    if (this.hudThrottle <= 0) {
      this.hudThrottle =
        this.beastState.action === 'breath_charge' || this.beastState.action === 'leap_charge'
          ? 0.033
          : 0.08;
      this.emitHud();
    }
  }

  private renderScene(): void {
    if (this.bloomPass.enabled) {
      // Selective HDR Bloom pipeline: RenderPass (HalfFloat) -> capped-res UnrealBloomPass -> OutputPass (ACES + sRGB)
      this.composer.render();
    } else {
      // Zero-overhead direct pixel-art render when Bloom is Off (skips 64-bit HalfFloat RT & blit for max mobile FPS!)
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(cb, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(cb, 80);
    }
  }

  private tick = (): void => {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    // Rolling smoothed FPS tracker (~3 Hz updates, zero overhead)
    if (rawDt > 0 && rawDt < 0.5) {
      this.fpsFrames++;
      this.fpsAccum += rawDt;
      if (this.fpsAccum >= 0.35) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
        this.fpsFrames = 0;
        this.fpsAccum = 0;
        if (this.phase === 'paused') {
          this.emitHud();
        }
      }
    }

    this.stepFrame(rawDt);
    this.renderScene();

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private emitHud(): void {
    this.onHudUpdate({
      phase: this.phase,
      action: this.beastState.action,
      cooldowns: { ...this.beastState.cooldowns },
      maxCooldowns: SKILL_COOLDOWNS,
      destruction: { ...this.destruction },
      muted: this.sound.isMuted(),
      combo: this.combo,
      inputDevice: this.inputDevice,
      gamepadConnected: this.gamepadConnected,
      breathCharge: this.beastState.breathCharge,
      breathCharging: this.beastState.action === 'breath_charge',
      breathFiring: this.beastState.action === 'breath_fire',
      slamCharge: this.beastState.slamCharge,
      slamCharging: this.beastState.action === 'leap_charge',
      slamStage: this.beastState.slamStage,
      wingComboReady: this.isWingComboWindowActive(),
      dashStage: this.beastState.dashStage,
      fps: this.currentFps,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('pointerdown', this.handlePointerUnlock);
    window.removeEventListener('touchstart', this.handlePointerUnlock);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    document.removeEventListener('fullscreenchange', this.handleViewportChange);
    document.removeEventListener('webkitfullscreenchange', this.handleViewportChange);
    window.removeEventListener('orientationchange', this.handleViewportChange);
    window.removeEventListener('gamepadconnected', this.handleGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('dragstart', this.handleDragStart);
    this.renderer.domElement.removeEventListener('contextmenu', this.handleContextMenu);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.farm.dispose();
    this.beastRig.dispose();
    this.meteorForm.dispose();
    this.wingForm.dispose();
    this.vfx.dispose();
    this.sound.dispose();
    this.dirLight.shadow.map?.dispose();
    this.dirLight.shadow.mapPass?.dispose();
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.renderPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
