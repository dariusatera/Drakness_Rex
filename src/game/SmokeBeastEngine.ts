import * as THREE from 'three';
import { FastSelectiveBloom } from './fastBloom';
import { SoundEngine } from './audio';
import { computeTppFogBounds } from './chunkManager';
import { BuildingDamageEvent, FarmWorld } from './farmWorld';
import {
  pickActiveGamepad,
  pollConfiguredSlots,
  RumblePreset,
  XboxGamepadController,
} from './gamepad';
import {
  InputConfig,
  loadInputConfig,
  matchesPcBind,
  matchPcSlot,
  mouseButtonToCode,
  saveInputConfig,
} from './inputConfig';
import {
  ACTIVE_SLOT_COUNT,
  ActiveSkillId,
  assignSkillToSlot,
  autoEquipSkill,
  clearLoadoutSlot,
  createInitialLoadout,
  EquippedLoadout,
  pruneLockedSkillsFromLoadout,
  SKILL_REGISTRY,
  SlotIndex,
} from './skillRegistry';
import { SlotInputRouter } from './slotInputRouter';
import {
  BLOOM_RADII,
  BLOOM_STRENGTHS,
  detectMobileGraphicsDefault,
  getTppDrawRadiusChunks,
  GRASS_DENSITY_FACTORS,
  GraphicsSettings,
  loadGraphicsSettings,
  saveGraphicsSettings,
  SHADOW_MAP_SIZES,
} from './graphicsSettings';
import {
  applyWingStructureHitPunch,
  clampWorldPos,
  computeTppPitchAimDistance,
  createEmptyInput,
  createInitialBeastState,
  createInitialDestructionStats,
  resolveBeastBuildingCollisions,
  screenInputToCameraWorld,
  stepBeastSimulation,
  triggerWingSkidStop,
} from './rules';
import {
  BeastModifiers,
  canAllocateNode,
  canRefundNode,
  computeBeastModifiers,
  computeProgressionFromDestruction,
  createInitialAllocatedNodes,
  getEffectiveSlamAftershockMult,
  getEffectiveSlamHeightMult,
  getEffectiveSlamRadiusMult,
  SKILL_TREE_NODES,
} from './skillTree';
import { SmokeBeastRig } from './smokeBeast';
import { SmokeMeteorForm } from './smokeMeteorForm';
import { SmokeWingForm } from './smokeWingForm';
import {
  BEAST_BREATH_MAX_LENGTH,
  BEAST_BREATH_MIN_CHARGE,
  BEAST_BREATH_MIN_LENGTH,
  BEAST_COLLISION_RADIUS,
  BEAST_LEAP_STAGE2_HEIGHT,
  BEAST_SLAM_MAX_AIM_RANGE,
  BEAST_WING_HALF_WIDTH,
  BeastState,
  CameraMode,
  DestructionStats,
  GamePhase,
  HudSnapshot,
  INPUT_BUFFER_WINDOW,
  InputDevice,
  InputState,
  METEOR_ASCENT_END,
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

export class SmokeBeastEngine {
  private readonly container: HTMLElement;
  private readonly onHudUpdate: (snapshot: HudSnapshot) => void;
  private readonly isSoftwareGl: boolean;
  private readonly gpuLabel: string;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly isoCamera: THREE.OrthographicCamera;
  private readonly tppCamera: THREE.PerspectiveCamera;
  private activeCamera: THREE.Camera;
  private readonly dirLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly fireLightA: THREE.PointLight;
  private readonly fireLightB: THREE.PointLight;

  // Fused Dual-Kawase Selective HDR Bloom pipeline (single HalfFloat RT + 4 mip RTs + fused ACES/sRGB)
  private readonly isMobileDevice: boolean = detectMobileGraphicsDefault();
  private readonly bloomPipeline: FastSelectiveBloom;
  private graphicsSettings: GraphicsSettings;
  private lastShadowHalfSize = BASE_SHADOW_HALF_EXTENT;
  private lastShadowCenterX = 0;
  private lastShadowCenterZ = 0;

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
  private allocatedSkillNodes: Set<string> = createInitialAllocatedNodes();
  private skillModifiers: BeastModifiers = computeBeastModifiers(this.allocatedSkillNodes);
  private equippedLoadout: EquippedLoadout = createInitialLoadout();
  private readonly slotRouter = new SlotInputRouter();
  private inputConfig: InputConfig;
  private readonly onToggleSkillTree?: () => void;
  private lastKnownLevel = 1;
  private phase: GamePhase = 'title';
  private inputDevice: InputDevice = 'keyboard';
  private gamepadConnected = false;
  private kbSprint = false;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSprint = false;
  private touchBreathAimX = 0;
  private touchBreathAimY = 0;
  private touchSlamAimX = 0;
  private touchSlamAimY = 0;
  private clearTouchSlamAimAfterStep = false;
  private prevWingComboReady = false;
  private hasCursorWorld = false;
  private cursorWorldX = 0;
  private cursorWorldZ = 0;
  private combo = 0;
  private comboTimer = 0;

  private camTargetX = -2.0;
  private camTargetY = 0;
  private camTargetZ = 1.5;
  private camZoomFactor = 1.0;
  private cinematicFovOffset = 0;
  private cinematicPitchOffset = 0;
  private cinematicYawOffset = 0;
  private cinematicYawSign = 1;
  private cinematicBloomBoost = 0;
  private cataclysmCinematic = 0;
  private cataclysmImpactHoldTimer = 0;
  private cameraMode: CameraMode = 'iso';
  private pointerLocked = false;
  private touchControlsActive = false;
  private tppYaw = Math.PI * 0.25;
  private tppPitch = 0.44;
  private tppDistance = 16.5;
  private tppTargetDistance = 16.5;
  private isoUserZoom = 1.0;
  private isoTargetUserZoom = 1.0;
  private tppOrbitDragging = false;
  private lastOrbitClientX = 0;
  private lastOrbitClientY = 0;
  private stompCamDip = 0;
  private stompCamVel = 0;
  private elapsed = 0;
  private lastTime = 0;
  private hudThrottle = 0;
  private breathBurnFront = 0;
  private lastBreathOriginX = 0;
  private lastBreathOriginZ = 0;
  private lastBreathDirX = 0;
  private lastBreathDirZ = 1;
  private lastBreathBeamLen = 4.6;
  private lastBreathCastAge = 0;
  private readonly breathParticleBrushCb = (
    bx: number,
    bz: number,
    r: number,
    heatDelta: number,
    charDelta: number,
    maxHeat: number,
    maxChar: number,
  ): void => {
    this.farm.burnMask.addBurnBrush(bx, bz, r, heatDelta, charDelta, maxHeat, maxChar);
  };
  private readonly meteorBurnWaves: Array<{
    active: boolean;
    x: number;
    z: number;
    startR: number;
    endR: number;
    prevR: number;
    drag: number;
    age: number;
    duration: number;
    heat: number;
    char: number;
  }> = Array.from({ length: 4 }, () => ({
    active: false,
    x: 0,
    z: 0,
    startR: 0,
    endR: 0,
    prevR: 0,
    drag: 3.8,
    age: 0,
    duration: 0.34,
    heat: 0,
    char: 0,
  }));
  private frameId = 0;
  private disposed = false;

  private readonly resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    onHudUpdate: (snapshot: HudSnapshot) => void,
    initialPhase: GamePhase = 'title',
    initialSettings?: GraphicsSettings,
    initialInputConfig?: InputConfig,
    onToggleSkillTree?: () => void,
  ) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.phase = initialPhase;
    this.inputConfig = initialInputConfig ? initialInputConfig : loadInputConfig();
    this.onToggleSkillTree = onToggleSkillTree;
    const gpuInfo = detectGpuInfo();
    this.isSoftwareGl = gpuInfo.isSoftwareGl;
    this.gpuLabel = gpuInfo.gpuLabel;
    this.graphicsSettings = initialSettings ? { ...initialSettings } : loadGraphicsSettings();

    // 1. Pixel-crisp WebGLRenderer with ACESFilmic Tone Mapping & SRGB Color Space
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.setPixelRatio(1);
    const initialShadowSize = Math.min(2048, SHADOW_MAP_SIZES[this.graphicsSettings.shadowQuality]);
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

    // 2. Golden-Afternoon Pastel Countryside Scene (zero PMREM/IBL overhead — matte Lambert/Phong lighting!)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#7aa647');
    this.scene.fog = new THREE.Fog('#b4cd92', 92, 165);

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

    // 3. Dual Camera Setup: Classic 2.5D Isometric Orthographic + 360° TPP Perspective
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;
    this.isoCamera = new THREE.OrthographicCamera(
      (-ISO_FRUSTUM_HEIGHT * aspect) / 2,
      (ISO_FRUSTUM_HEIGHT * aspect) / 2,
      ISO_FRUSTUM_HEIGHT / 2,
      -ISO_FRUSTUM_HEIGHT / 2,
      1,
      260,
    );
    this.tppCamera = new THREE.PerspectiveCamera(52, aspect, 0.4, 340);
    this.activeCamera = this.isoCamera;

    // 4. Fused Dual-Kawase Selective HDR Bloom Pipeline (single HalfFloat RT + 4 tiny mip targets)
    const { renderW, renderH } = this.computeRenderDimensions(width, height);
    const { bloomW, bloomH } = this.computeBloomDimensions(renderW, renderH);
    this.renderer.setSize(renderW, renderH, false);

    this.bloomPipeline = new FastSelectiveBloom(this.renderer, renderW, renderH, bloomW, bloomH, {
      strength: BLOOM_STRENGTHS[this.graphicsSettings.bloom],
      radius: BLOOM_RADII[this.graphicsSettings.bloom],
      threshold: SELECTIVE_BLOOM_THRESHOLD,
      isSoftwareGl: this.isSoftwareGl,
    });
    this.bloomPipeline.enabled = !this.isSoftwareGl && this.graphicsSettings.bloom !== 'off';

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

    this.camTargetX = this.beastState.x;
    this.camTargetZ = this.beastState.z;
    this.syncViewDistanceAndFog();
    this.applyCameraTransform(0, 0);
    this.farm.updateVisibilityAndLod(
      this.activeCamera,
      this.beastState.x,
      this.beastState.z,
      this.lastShadowCenterX,
      this.lastShadowCenterZ,
      this.lastShadowHalfSize,
    );

    // Pre-warm shaders on GPU
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.activeCamera);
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
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
    window.addEventListener('orientationchange', this.handleViewportChange);
    window.addEventListener('gamepadconnected', this.handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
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
    // Cap Dual-Kawase bloom base pyramid tightly (360px desktop / 288px mobile) for silky soft glow at low fill cost
    const maxW = this.isMobileDevice ? 288 : 360;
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

    this.isoCamera.left = (-ISO_FRUSTUM_HEIGHT * aspect) / 2;
    this.isoCamera.right = (ISO_FRUSTUM_HEIGHT * aspect) / 2;
    this.isoCamera.top = ISO_FRUSTUM_HEIGHT / 2;
    this.isoCamera.bottom = -ISO_FRUSTUM_HEIGHT / 2;
    this.isoCamera.updateProjectionMatrix();
    this.tppCamera.aspect = aspect;
    this.tppCamera.updateProjectionMatrix();

    const { renderW, renderH } = this.computeRenderDimensions(width, height);
    this.renderer.setSize(renderW, renderH, false);
    const { bloomW, bloomH } = this.computeBloomDimensions(renderW, renderH);
    this.bloomPipeline.setSize(renderW, renderH, bloomW, bloomH);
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
    const prevShadowSize = Math.min(2048, SHADOW_MAP_SIZES[prev.shadowQuality]);
    const nextShadowSize = Math.min(2048, SHADOW_MAP_SIZES[next.shadowQuality]);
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
    this.bloomPipeline.strength = BLOOM_STRENGTHS[next.bloom];
    this.bloomPipeline.radius = BLOOM_RADII[next.bloom];
    this.bloomPipeline.threshold = SELECTIVE_BLOOM_THRESHOLD;
    this.bloomPipeline.enabled = !this.isSoftwareGl && next.bloom !== 'off';

    // 4. Dynamic Combat Fire PointLights + Cool Back-Rim Fill
    this.rimLight.intensity = next.dynamicLights ? 0.38 : 0;
    if (!next.dynamicLights) {
      this.fireLightA.intensity = 0;
      this.fireLightB.intensity = 0;
    }

    // 5. Grass & Wildflower Density (O(1) InstancedMesh.count update, ZERO reallocation!)
    this.farm.setGrassDensity(GRASS_DENSITY_FACTORS[next.grassDensity]);
    this.syncViewDistanceAndFog();

    // 6. VFX Particle Quality
    this.vfx.setParticleQuality(next.vfxParticles);

    // Ensure at least 1 shadow update runs immediately while paused so live preview reflects new settings
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  private getActiveCameraYaw(): number {
    return this.cameraMode === 'tpp' ? this.tppYaw : Math.PI / 4;
  }

  private requestPointerLockSafe(): void {
    try {
      const canvas = this.renderer.domElement;
      if (document.pointerLockElement === canvas) return;
      const req = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (req && typeof req.catch === 'function') {
        req.catch(() => {});
      }
    } catch {
      // Ignore browsers/sandboxes that block pointer lock
    }
  }

  private exitPointerLockSafe(): void {
    try {
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Ignore pointer lock exit errors
    }
  }

  private handlePointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.emitHud();
  };

  private syncViewDistanceAndFog(): void {
    const tppRadius = getTppDrawRadiusChunks(this.graphicsSettings);
    this.farm.setViewConfig(this.cameraMode, tppRadius);
    if (this.cameraMode === 'tpp') {
      const { near, far, cameraFar } = computeTppFogBounds(tppRadius);
      // 100% sky-matched atmospheric horizon fog blending completely before outer chunk edge
      this.scene.background = new THREE.Color('#dce8f2');
      this.scene.fog = new THREE.Fog('#dce8f2', near, far);
      if (Math.abs(this.tppCamera.far - cameraFar) > 0.5) {
        this.tppCamera.far = cameraFar;
        this.tppCamera.updateProjectionMatrix();
      }
    } else {
      this.scene.background = new THREE.Color('#7aa647');
      this.scene.fog = new THREE.Fog('#b4cd92', 110, 190);
    }
  }

  public setTouchControlsEnabled(enabled: boolean): void {
    this.touchControlsActive = enabled;
    if (enabled) {
      this.tppOrbitDragging = false;
      this.exitPointerLockSafe();
    }
  }

  public setCameraMode(mode: CameraMode, requestLock = false): void {
    if (this.cameraMode === mode) {
      if (
        mode === 'tpp' &&
        requestLock &&
        !this.touchControlsActive &&
        this.phase === 'playing' &&
        this.inputDevice === 'keyboard'
      ) {
        this.requestPointerLockSafe();
      }
      return;
    }
    this.cameraMode = mode;
    this.tppOrbitDragging = false;
    if (mode === 'tpp') {
      this.activeCamera = this.tppCamera;
      this.tppYaw = this.beastState.facing + Math.PI;
      this.tppPitch = 0.42;
      this.tppTargetDistance = 16.5;
      this.tppDistance = 16.5;
      if (
        requestLock &&
        !this.touchControlsActive &&
        this.phase === 'playing' &&
        this.inputDevice === 'keyboard'
      ) {
        this.requestPointerLockSafe();
      }
    } else {
      this.activeCamera = this.isoCamera;
      this.exitPointerLockSafe();
    }
    this.syncViewDistanceAndFog();
    this.applyCameraTransform(0, 0);
    this.farm.updateVisibilityAndLod(
      this.activeCamera,
      this.beastState.x,
      this.beastState.z,
      this.lastShadowCenterX,
      this.lastShadowCenterZ,
      this.lastShadowHalfSize,
    );
    this.emitHud();
  }

  public toggleCameraMode(requestLock = true): void {
    this.setCameraMode(this.cameraMode === 'iso' ? 'tpp' : 'iso', requestLock);
  }

  public orbitCameraBy(deltaYaw: number, deltaPitch: number): void {
    if (this.cameraMode !== 'tpp') return;
    this.tppYaw -= deltaYaw;
    this.tppPitch = THREE.MathUtils.clamp(this.tppPitch + deltaPitch, 0.14, 1.18);
  }

  public zoomCameraBy(scaleFactor: number): void {
    if (this.cameraMode === 'tpp') {
      this.tppTargetDistance = THREE.MathUtils.clamp(
        this.tppTargetDistance * scaleFactor,
        7.5,
        42.0,
      );
    } else {
      this.isoTargetUserZoom = THREE.MathUtils.clamp(
        this.isoTargetUserZoom / scaleFactor,
        0.62,
        1.55,
      );
    }
  }

  private handleBlur = (): void => {
    this.tppOrbitDragging = false;
    this.exitPointerLockSafe();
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

  public applyInputConfig(next: InputConfig): void {
    this.inputConfig = next;
    saveInputConfig(next);
    this.clearHeldInputs();
    this.emitHud();
  }

  public assignSkillToSlot(skillId: ActiveSkillId, slotIndex: SlotIndex): void {
    this.slotRouter.reset();
    this.equippedLoadout = assignSkillToSlot(this.equippedLoadout, skillId, slotIndex);
    this.emitHud();
  }

  public clearLoadoutSlot(slotIndex: SlotIndex): void {
    this.slotRouter.reset();
    this.equippedLoadout = clearLoadoutSlot(this.equippedLoadout, slotIndex);
    this.emitHud();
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
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchSprint = false;
    this.touchBreathAimX = 0;
    this.touchBreathAimY = 0;
    this.touchSlamAimX = 0;
    this.touchSlamAimY = 0;
    this.clearTouchSlamAimAfterStep = false;
    this.prevWingComboReady = false;
    this.slotRouter.reset();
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

  private getCursorAimVector(): { x: number; z: number } | null {
    if (!this.hasCursorWorld) return null;
    const dx = this.cursorWorldX - this.beastState.x;
    const dz = this.cursorWorldZ - this.beastState.z;
    if (Math.hypot(dx, dz) > 0.3) return { x: dx, z: dz };
    return null;
  }

  private getTouchFallbackAim(): { x: number; z: number } | null {
    if (Math.hypot(this.touchMoveX, this.touchMoveY) > 0.08) {
      const aimWorld = screenInputToCameraWorld(
        this.touchMoveX,
        this.touchMoveY,
        this.getActiveCameraYaw(),
      );
      if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) return aimWorld;
    }
    return null;
  }

  private isWingComboWindowActive(): boolean {
    return this.slotRouter.isWingComboWindowActive(
      this.beastState,
      this.skillModifiers,
      this.equippedLoadout,
    );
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
      const aimWorld = screenInputToCameraWorld(axisX, axisY, this.getActiveCameraYaw());
      if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
        this.input.cursorAimX = aimWorld.x;
        this.input.cursorAimZ = aimWorld.z;
      }
    }
  }

  /**
   * Slot-driven touch press/release handler for hold/evolution skills (`bite`, `meteor_slam`).
   */
  public setTouchSlotHold(slotIndex: SlotIndex, held: boolean): void {
    this.sound.unlock();
    this.setInputDevice('touch');
    if (this.phase !== 'playing') {
      this.slotRouter.reset();
      this.input.breathHeld = false;
      this.input.breathReleased = false;
      this.input.slamHeld = false;
      this.input.slamReleased = false;
      return;
    }

    const skillId = this.equippedLoadout[slotIndex];
    if (held) {
      if (skillId === 'bite') {
        this.touchBreathAimX = 0;
        this.touchBreathAimY = 0;
        const aim = this.getTouchFallbackAim();
        if (aim) {
          this.input.cursorAimX = aim.x;
          this.input.cursorAimZ = aim.z;
        }
      } else if (skillId === 'meteor_slam') {
        this.touchSlamAimX = 0;
        this.touchSlamAimY = 0;
        this.clearTouchSlamAimAfterStep = false;
      }
      const res = this.slotRouter.onSlotDown(
        slotIndex,
        this.beastState,
        this.input,
        this.skillModifiers,
        this.equippedLoadout,
        this.getTouchFallbackAim(),
      );
      if (res.stoppedSlamCharge) this.sound.stopSlamCharge();
    } else {
      let releaseAim = this.getTouchFallbackAim();
      if (skillId === 'bite' && Math.hypot(this.touchBreathAimX, this.touchBreathAimY) > 0.08) {
        releaseAim = screenInputToCameraWorld(
          this.touchBreathAimX,
          this.touchBreathAimY,
          this.getActiveCameraYaw(),
        );
      }
      this.slotRouter.onSlotUp(slotIndex, this.input, this.equippedLoadout, releaseAim);
      if (skillId === 'bite') {
        this.touchBreathAimX = 0;
        this.touchBreathAimY = 0;
      } else if (skillId === 'meteor_slam') {
        // Preserve dragged aim until stepBeastSimulation consumes slamReleased on the next tick!
        this.clearTouchSlamAimAfterStep = true;
      }
    }
  }

  /**
   * Slot-driven touch drag aim handler (steers Black Flame Breath OR Meteor Charge reticle).
   */
  public setTouchSlotAim(slotIndex: SlotIndex, axisX: number, axisY: number): void {
    const skillId = this.equippedLoadout[slotIndex];
    if (skillId === 'meteor_slam') {
      this.touchSlamAimX = axisX;
      this.touchSlamAimY = axisY;
      this.clearTouchSlamAimAfterStep = false;
      if (this.phase === 'playing') {
        const dragMag = Math.min(1, Math.hypot(axisX, axisY));
        if (dragMag > 0.08) {
          const camAim = screenInputToCameraWorld(axisX, axisY, this.getActiveCameraYaw());
          const aimDist =
            4.0 + dragMag * (BEAST_SLAM_MAX_AIM_RANGE * this.skillModifiers.slamRangeMult - 4.0);
          this.input.slamTargetX = this.beastState.x + camAim.x * aimDist;
          this.input.slamTargetZ = this.beastState.z + camAim.z * aimDist;
        }
      }
      return;
    }
    this.touchBreathAimX = axisX;
    this.touchBreathAimY = axisY;
    if (this.phase !== 'playing') return;
    if (Math.hypot(axisX, axisY) > 0.08) {
      const aimWorld = screenInputToCameraWorld(axisX, axisY, this.getActiveCameraYaw());
      if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
        this.input.cursorAimX = aimWorld.x;
        this.input.cursorAimZ = aimWorld.z;
      }
    }
  }

  /**
   * Slot-driven touch tap/flick trigger for directional skills (`smoke_slash`, `comet_dash`).
   */
  public triggerTouchAimedSlot(slotIndex: SlotIndex, axisX: number, axisY: number): void {
    this.sound.unlock();
    this.setInputDevice('touch');
    if (this.phase !== 'playing') return;

    let aim: { x: number; z: number } | null = null;
    if (Math.hypot(axisX, axisY) > 0.08) {
      const aimWorld = screenInputToCameraWorld(axisX, axisY, this.getActiveCameraYaw());
      if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) aim = aimWorld;
    } else {
      aim = this.getTouchFallbackAim();
    }

    const res = this.slotRouter.onSlotDown(
      slotIndex,
      this.beastState,
      this.input,
      this.skillModifiers,
      this.equippedLoadout,
      aim,
    );
    if (res.stoppedSlamCharge) this.sound.stopSlamCharge();
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    const pc = this.inputConfig.pc;

    // Prevent scrolling / Tab focus cycling during active gameplay
    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      (code === 'Tab' && this.phase === 'playing')
    ) {
      e.preventDefault();
    }

    // Ignore keystrokes typed inside modal search/input fields
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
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

    // Skill Tree toggle via configured PC keybind (default Tab / T)
    if (matchesPcBind(pc.skillTree, code) && !e.repeat) {
      e.preventDefault();
      this.onToggleSkillTree?.();
      return;
    }

    // Pause toggle via configured PC keybind (default Escape / P)
    if (matchesPcBind(pc.pause, code) && !e.repeat) {
      this.setPhase(this.phase === 'playing' ? 'paused' : 'playing');
      return;
    }

    // Mute toggle via configured PC keybind (default M)
    if (code === pc.mute && !e.repeat) {
      this.toggleMute();
      return;
    }

    // Camera Mode toggle (ISO <-> TPP 360°) via configured PC keybind (default C)
    if (code === pc.cameraToggle && !e.repeat && this.phase === 'playing') {
      this.toggleCameraMode(true);
      return;
    }

    // Reset farm via configured PC keybind (default R)
    if (code === pc.resetFarm && !e.repeat && this.phase === 'playing') {
      this.resetFarm();
      return;
    }

    if (this.phase !== 'playing') return;

    if (code === pc.moveUp || code === 'ArrowUp') this.input.up = true;
    if (code === pc.moveDown || code === 'ArrowDown') this.input.down = true;
    if (code === pc.moveLeft || code === 'ArrowLeft') this.input.left = true;
    if (code === pc.moveRight || code === 'ArrowRight') this.input.right = true;
    if (code === pc.sprint || code === 'ShiftRight') {
      this.kbSprint = true;
      this.input.sprint = true;
    }

    if (!e.repeat) {
      const slotIdx = matchPcSlot(pc, code);
      if (slotIdx !== -1) {
        const res = this.slotRouter.onSlotDown(
          slotIdx,
          this.beastState,
          this.input,
          this.skillModifiers,
          this.equippedLoadout,
          this.getCursorAimVector(),
        );
        if (res.stoppedSlamCharge) this.sound.stopSlamCharge();
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    const code = e.code;
    const pc = this.inputConfig.pc;
    if (code === pc.moveUp || code === 'ArrowUp') this.input.up = false;
    if (code === pc.moveDown || code === 'ArrowDown') this.input.down = false;
    if (code === pc.moveLeft || code === 'ArrowLeft') this.input.left = false;
    if (code === pc.moveRight || code === 'ArrowRight') this.input.right = false;
    if (code === pc.sprint || code === 'ShiftRight') {
      this.kbSprint = false;
      this.input.sprint = false;
    }

    const slotIdx = matchPcSlot(pc, code);
    if (slotIdx !== -1) {
      this.slotRouter.onSlotUp(
        slotIdx,
        this.input,
        this.equippedLoadout,
        this.getCursorAimVector(),
      );
    }
  };

  private updateCursorWorld(clientX: number, clientY: number): boolean {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    _ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    _raycaster.setFromCamera(_ndc, this.activeCamera);
    const maxAimDist = BEAST_SLAM_MAX_AIM_RANGE * this.skillModifiers.slamRangeMult;
    const hit = _raycaster.ray.intersectPlane(_groundPlane, _hitPoint);
    if (hit) {
      if (this.cameraMode !== 'tpp') {
        this.cursorWorldX = _hitPoint.x;
        this.cursorWorldZ = _hitPoint.z;
        this.hasCursorWorld = true;
        return true;
      }
      const distFromBeast = Math.hypot(
        _hitPoint.x - this.beastState.x,
        _hitPoint.z - this.beastState.z,
      );
      if (distFromBeast <= maxAimDist * 1.4) {
        this.cursorWorldX = _hitPoint.x;
        this.cursorWorldZ = _hitPoint.z;
        this.hasCursorWorld = true;
        return true;
      }
    }
    if (this.cameraMode === 'tpp') {
      // Cursor pointing above horizon or wildly far away in TPP: project along ray XZ at maxRange
      const rx = _raycaster.ray.direction.x;
      const rz = _raycaster.ray.direction.z;
      const rLen = Math.hypot(rx, rz);
      const dirX = rLen > 1e-4 ? rx / rLen : -Math.sin(this.tppYaw);
      const dirZ = rLen > 1e-4 ? rz / rLen : -Math.cos(this.tppYaw);
      const clamped = clampWorldPos(
        this.beastState.x + dirX * maxAimDist,
        this.beastState.z + dirZ * maxAimDist,
      );
      this.cursorWorldX = clamped.x;
      this.cursorWorldZ = clamped.z;
      this.hasCursorWorld = true;
      return true;
    }
    return false;
  }

  private updateTppCrosshairAim(): void {
    // Decoupled from camera raycast & cinematic offsets: raw tppPitch maps smoothly to distance!
    const fwdX = -Math.sin(this.tppYaw);
    const fwdZ = -Math.cos(this.tppYaw);
    const maxAimDist = BEAST_SLAM_MAX_AIM_RANGE * this.skillModifiers.slamRangeMult;
    const desiredDist = computeTppPitchAimDistance(this.tppPitch, maxAimDist, 3.8);
    const clamped = clampWorldPos(
      this.beastState.x + fwdX * desiredDist,
      this.beastState.z + fwdZ * desiredDist,
    );
    this.cursorWorldX = clamped.x;
    this.cursorWorldZ = clamped.z;
    this.hasCursorWorld = true;
  }

  private handleWheel = (e: WheelEvent): void => {
    if (this.phase !== 'playing') return;
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.1 : 0.91;
    this.zoomCameraBy(factor);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' || this.phase !== 'playing') return;
    if (this.cameraMode === 'tpp') {
      if (this.pointerLocked) {
        this.tppYaw -= e.movementX * 0.0038;
        this.tppPitch = THREE.MathUtils.clamp(this.tppPitch + e.movementY * 0.0032, 0.14, 1.18);
        return;
      }
      if (this.tppOrbitDragging || e.altKey) {
        const dx =
          e.movementX !== 0 ? e.movementX : e.clientX - this.lastOrbitClientX;
        const dy =
          e.movementY !== 0 ? e.movementY : e.clientY - this.lastOrbitClientY;
        this.lastOrbitClientX = e.clientX;
        this.lastOrbitClientY = e.clientY;
        this.tppYaw -= dx * 0.0055;
        this.tppPitch = THREE.MathUtils.clamp(this.tppPitch + dy * 0.0042, 0.14, 1.18);
      }
    }
    this.updateCursorWorld(e.clientX, e.clientY);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    const mouseCode = mouseButtonToCode(e.button);
    if (!mouseCode) return;
    e.preventDefault();
    this.sound.unlock();
    this.setInputDevice('keyboard');
    if (this.phase !== 'playing') return;

    this.lastOrbitClientX = e.clientX;
    this.lastOrbitClientY = e.clientY;

    if (this.cameraMode === 'tpp' && !this.pointerLocked) {
      if (e.button === 1 || e.altKey) {
        this.tppOrbitDragging = true;
        if (e.altKey) return;
        const boundMmb = matchPcSlot(this.inputConfig.pc, mouseCode);
        if (boundMmb === -1) return;
      } else if (e.button === 0 && !this.touchControlsActive) {
        this.requestPointerLockSafe();
      }
    }

    if (this.cameraMode === 'tpp' && this.pointerLocked) {
      this.updateTppCrosshairAim();
    } else {
      this.updateCursorWorld(e.clientX, e.clientY);
    }

    const slotIdx = matchPcSlot(this.inputConfig.pc, mouseCode);
    if (slotIdx === -1) return;

    const res = this.slotRouter.onSlotDown(
      slotIdx,
      this.beastState,
      this.input,
      this.skillModifiers,
      this.equippedLoadout,
      this.getCursorAimVector(),
    );
    if (res.stoppedSlamCharge) this.sound.stopSlamCharge();
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (e.button === 1) {
      this.tppOrbitDragging = false;
    }
    const mouseCode = mouseButtonToCode(e.button);
    if (!mouseCode) return;
    const slotIdx = matchPcSlot(this.inputConfig.pc, mouseCode);
    if (slotIdx === -1) return;
    this.slotRouter.onSlotUp(
      slotIdx,
      this.input,
      this.equippedLoadout,
      this.getCursorAimVector(),
    );
  };

  private handlePointerCancel = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    this.tppOrbitDragging = false;
    const mouseCode = mouseButtonToCode(e.button);
    if (!mouseCode) return;
    const slotIdx = matchPcSlot(this.inputConfig.pc, mouseCode);
    if (slotIdx === -1) return;
    this.slotRouter.onSlotUp(slotIdx, this.input, this.equippedLoadout, null, true);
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
    if (next !== 'playing') {
      this.tppOrbitDragging = false;
      this.exitPointerLockSafe();
    }
    if (next === 'title') {
      this.camTargetY = 0;
      this.cinematicFovOffset = 0;
      this.cinematicPitchOffset = 0;
      this.cinematicYawOffset = 0;
      this.cinematicYawSign = 1;
      this.cinematicBloomBoost = 0;
      this.cataclysmCinematic = 0;
      this.cataclysmImpactHoldTimer = 0;
      if (Math.abs(this.tppCamera.fov - 52) > 0.04) {
        this.tppCamera.fov = 52;
        this.tppCamera.updateProjectionMatrix();
      }
      if (this.bloomPipeline.enabled) {
        this.bloomPipeline.strength = BLOOM_STRENGTHS[this.graphicsSettings.bloom];
      }
    }
    // Freeze shadow-map re-renders while paused to eliminate unnecessary 2K/4K depth passes behind modals
    this.renderer.shadowMap.autoUpdate = next !== 'paused';
    if (next !== 'paused' && this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.clearHeldInputs();
    this.emitHud();
  }

  public triggerSlot(slotIndex: SlotIndex): void {
    this.sound.unlock();
    if (this.phase !== 'playing') return;
    const skillId = this.equippedLoadout[slotIndex];
    if (!skillId) return;
    const res = this.slotRouter.onSlotDown(
      slotIndex,
      this.beastState,
      this.input,
      this.skillModifiers,
      this.equippedLoadout,
      null,
    );
    if (res.stoppedSlamCharge) this.sound.stopSlamCharge();
    // Instant release for click-on-HUD-slot button taps so Tap-to-fire skills work immediately
    this.slotRouter.onSlotUp(slotIndex, this.input, this.equippedLoadout, null);
  }

  public triggerSkill(skill: SkillId): void {
    const mappedId: ActiveSkillId =
      skill === 'slash'
        ? 'smoke_slash'
        : skill === 'dash'
          ? 'comet_dash'
          : skill === 'slam'
            ? 'meteor_slam'
            : 'bite';
    const idx = this.equippedLoadout.indexOf(mappedId);
    if (idx !== -1) {
      this.triggerSlot(idx as SlotIndex);
    }
  }

  public toggleMute(): void {
    this.sound.toggleMute();
    this.emitHud();
  }

  public allocateSkillNode(nodeId: string): boolean {
    const prog = computeProgressionFromDestruction(this.destruction.total);
    const spent = Math.max(0, this.allocatedSkillNodes.size - 1);
    const available = Math.max(0, prog.totalPointsEarned - spent);
    if (!canAllocateNode(nodeId, this.allocatedSkillNodes, available)) {
      return false;
    }
    this.allocatedSkillNodes.add(nodeId);
    this.skillModifiers = computeBeastModifiers(this.allocatedSkillNodes);
    // Smart auto-equip newly unlocked active skill into the first free slot!
    for (const def of SKILL_REGISTRY) {
      if (def.unlockNodeId === nodeId) {
        this.equippedLoadout = autoEquipSkill(this.equippedLoadout, def.id);
      }
    }
    this.emitHud();
    return true;
  }

  public refundSkillNode(nodeId: string): boolean {
    if (!canRefundNode(nodeId, this.allocatedSkillNodes)) {
      return false;
    }
    this.allocatedSkillNodes.delete(nodeId);
    this.skillModifiers = computeBeastModifiers(this.allocatedSkillNodes);
    this.equippedLoadout = pruneLockedSkillsFromLoadout(this.equippedLoadout, this.skillModifiers);
    this.emitHud();
    return true;
  }

  public respecSkillTree(): void {
    this.allocatedSkillNodes = createInitialAllocatedNodes();
    this.skillModifiers = computeBeastModifiers(this.allocatedSkillNodes);
    this.equippedLoadout = pruneLockedSkillsFromLoadout(this.equippedLoadout, this.skillModifiers);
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
    this.allocatedSkillNodes = createInitialAllocatedNodes();
    this.skillModifiers = computeBeastModifiers(this.allocatedSkillNodes);
    this.equippedLoadout = createInitialLoadout();
    this.lastKnownLevel = 1;
    this.combo = 0;
    this.comboTimer = 0;
    this.clearHeldInputs();
    this.stompCamDip = 0;
    this.stompCamVel = 0;
    this.breathBurnFront = 0;
    this.lastBreathCastAge = 0;
    for (let i = 0; i < this.meteorBurnWaves.length; i++) {
      this.meteorBurnWaves[i].active = false;
    }
    this.craterLightPower = 0;
    this.craterLightAge = 0;
    this.fireLightA.intensity = 0;
    this.fireLightB.intensity = 0;
    this.camZoomFactor = 1.0;
    this.camTargetY = 0;
    this.cinematicFovOffset = 0;
    this.cinematicPitchOffset = 0;
    this.cinematicYawOffset = 0;
    this.cinematicYawSign = 1;
    this.cinematicBloomBoost = 0;
    this.cataclysmCinematic = 0;
    this.cataclysmImpactHoldTimer = 0;
    this.isoCamera.zoom = this.isoUserZoom;
    this.isoCamera.updateProjectionMatrix();
    if (Math.abs(this.tppCamera.fov - 52) > 0.04) {
      this.tppCamera.fov = 52;
      this.tppCamera.updateProjectionMatrix();
    }
    if (this.bloomPipeline.enabled) {
      this.bloomPipeline.strength = BLOOM_STRENGTHS[this.graphicsSettings.bloom];
    }
    this.camTargetX = this.beastState.x;
    this.camTargetZ = this.beastState.z;
    this.syncViewDistanceAndFog();
    this.applyCameraTransform(0, 0);
    this.farm.updateVisibilityAndLod(
      this.activeCamera,
      this.beastState.x,
      this.beastState.z,
      this.lastShadowCenterX,
      this.lastShadowCenterZ,
      this.lastShadowHalfSize,
    );
    this.emitHud();
  }

  private bumpCombo(amount = 1): void {
    this.combo += amount;
    this.comboTimer = 2.6 + this.skillModifiers.comboDurationBonus;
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
      onTreeFall: (
        x: number,
        canopyY: number,
        z: number,
        dirX: number,
        dirZ: number,
        scale: number,
      ) => {
        this.sound.playWoodBreak();
        this.rumble('wood');
        this.vfx.spawnTreeSnapVfx(x, canopyY, z, dirX, dirZ, scale);
        this.beastState.trauma = Math.min(1, this.beastState.trauma + 0.16);
        this.bumpCombo(2);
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

  private queueMeteorBurnWave(
    x: number,
    z: number,
    startR: number,
    endR: number,
    drag: number,
    duration: number,
    heat: number,
    char: number,
  ): void {
    let slot = this.meteorBurnWaves[0];
    let bestFrac = -1;
    for (let i = 0; i < this.meteorBurnWaves.length; i++) {
      const candidate = this.meteorBurnWaves[i];
      if (!candidate.active) {
        slot = candidate;
        break;
      }
      const frac = candidate.age / Math.max(0.01, candidate.duration);
      if (frac > bestFrac) {
        bestFrac = frac;
        slot = candidate;
      }
    }
    slot.active = true;
    slot.x = x;
    slot.z = z;
    slot.startR = startR;
    slot.endR = endR;
    slot.prevR = startR;
    slot.drag = drag;
    slot.age = 0;
    slot.duration = duration;
    slot.heat = heat;
    slot.char = char;
    this.farm.burnMask.stampBurnRing(x, z, 0, startR, endR, heat, char);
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
    if (this.cameraMode === 'tpp') {
      const dist = this.tppDistance * this.camZoomFactor;
      const pivotY = 2.1 + this.beastState.y * 0.42 + this.camTargetY * 0.35;
      const effYaw = this.tppYaw + this.cinematicYawOffset;
      const effPitch = THREE.MathUtils.clamp(
        this.tppPitch + this.cinematicPitchOffset,
        0.08,
        1.32,
      );
      const targetFov = 52 + this.cinematicFovOffset;
      if (Math.abs(this.tppCamera.fov - targetFov) > 0.04) {
        this.tppCamera.fov = targetFov;
        this.tppCamera.updateProjectionMatrix();
      }
      const cosP = Math.cos(effPitch);
      const sinP = Math.sin(effPitch);
      const camX = this.camTargetX + Math.sin(effYaw) * cosP * dist + shakeX;
      const camY = Math.max(1.15, pivotY + sinP * dist + shakeY);
      const camZ = this.camTargetZ + Math.cos(effYaw) * cosP * dist - shakeX * 0.5;
      this.tppCamera.position.set(camX, camY, camZ);
      this.tppCamera.lookAt(
        this.camTargetX + shakeX * 0.25,
        pivotY + 0.35,
        this.camTargetZ - shakeX * 0.2,
      );
    } else {
      this.isoCamera.position.set(
        this.camTargetX + ISO_CAMERA_DIST + shakeX,
        ISO_CAMERA_DIST + this.camTargetY + shakeY,
        this.camTargetZ + ISO_CAMERA_DIST - shakeX * 0.5,
      );
      this.isoCamera.lookAt(
        this.camTargetX + shakeX * 0.35,
        this.camTargetY,
        this.camTargetZ - shakeX * 0.25,
      );
    }

    // Tight camera-following directional shadow frustum capped strictly at ±28u (sharp 2048x2048 PCFSoft, locked 60 FPS)
    const shadowHalf = Math.min(
      28,
      BASE_SHADOW_HALF_EXTENT *
        Math.max(
          1.0,
          this.cameraMode === 'tpp'
            ? this.tppDistance / 17.5
            : this.camZoomFactor / Math.max(0.62, this.isoUserZoom),
        ),
    );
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
    if (this.cameraMode === 'tpp') {
      // Shift TPP shadow frustum forward along horizontal camera look direction so crisp shadows cover the visible view!
      const effYaw = this.tppYaw + this.cinematicYawOffset;
      _shadowCenter.set(
        this.camTargetX - Math.sin(effYaw) * 10.0,
        0,
        this.camTargetZ - Math.cos(effYaw) * 10.0,
      );
    } else {
      _shadowCenter.set(this.camTargetX, 0, this.camTargetZ);
    }
    this.lastShadowCenterX = _shadowCenter.x;
    this.lastShadowCenterZ = _shadowCenter.z;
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

  private pollGamepad(dt: number): void {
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

    const gpCfg = pollConfiguredSlots(gp, this.inputConfig.xbox);

    if (this.phase === 'title') {
      if (gp.confirm || gpCfg.pause) {
        this.startGame();
      }
      return;
    }

    if (this.phase === 'paused') {
      if (gpCfg.pause || gp.confirm || gp.cancel) {
        this.setPhase('playing');
      } else if (gpCfg.skillTree) {
        this.onToggleSkillTree?.();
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
    if (gpCfg.pause) {
      this.setPhase('paused');
      return;
    }
    if (gpCfg.skillTree) {
      this.onToggleSkillTree?.();
      return;
    }

    this.input.moveAxisX =
      Math.hypot(this.touchMoveX, this.touchMoveY) > 0.01 ? this.touchMoveX : gp.moveAxisX;
    this.input.moveAxisY =
      Math.hypot(this.touchMoveX, this.touchMoveY) > 0.01 ? this.touchMoveY : gp.moveAxisY;
    this.input.sprint = this.kbSprint || this.touchSprint || gpCfg.sprint;

    let aimVec: { x: number; z: number } | null = null;
    if (gp.hasAim) {
      if (this.cameraMode === 'tpp') {
        // Right stick smoothly orbits the 360° TPP camera
        this.tppYaw -= gp.aimAxisX * 2.5 * dt;
        this.tppPitch = THREE.MathUtils.clamp(this.tppPitch - gp.aimAxisY * 1.6 * dt, 0.14, 1.18);
      } else {
        const aimWorld = screenInputToCameraWorld(
          gp.aimAxisX,
          gp.aimAxisY,
          this.getActiveCameraYaw(),
        );
        if (Math.hypot(aimWorld.x, aimWorld.z) > 0.01) {
          aimVec = aimWorld;
          this.input.cursorAimX = aimWorld.x;
          this.input.cursorAimZ = aimWorld.z;
        }
      }
    }

    // Route all 5 remappable Xbox slots through the unified SlotInputRouter!
    for (let i = 0; i < ACTIVE_SLOT_COUNT; i++) {
      const slotState = gpCfg.slots[i];
      const slotIdx = i as SlotIndex;
      if (slotState.justPressed) {
        const res = this.slotRouter.onSlotDown(
          slotIdx,
          this.beastState,
          this.input,
          this.skillModifiers,
          this.equippedLoadout,
          aimVec,
        );
        if (res.stoppedSlamCharge) this.sound.stopSlamCharge();
      } else if (slotState.justReleased) {
        this.slotRouter.onSlotUp(slotIdx, this.input, this.equippedLoadout, aimVec);
      }
    }
  }

  private stepFrame(rawDt: number): void {
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsed += dt;

    // Poll Xbox controller in all phases (title / playing / paused)
    this.pollGamepad(dt);

    if (this.phase === 'paused') {
      this.sound.updateSmokeAura(false, 0);
      return;
    }

    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer === 0) this.combo = 0;
    }

    const hitCallbacks = this.hitCallbacks;
    const mods = this.skillModifiers;
    const prevDestructionTotal = this.destruction.total;

    if (this.phase === 'playing') {
      // Advance slot-driven Tap/Hold promotion timers (Black Flame Breath & Meteor Charge Stage 2)
      this.slotRouter.step(dt, this.input, this.skillModifiers, this.equippedLoadout);

      // Immediately cue HUD when Wing Skim combo window opens (>= 0.12s hold!) or closes
      const curWingCombo = this.isWingComboWindowActive();
      if (curWingCombo !== this.prevWingComboReady) {
        this.prevWingComboReady = curWingCombo;
        this.emitHud();
      }

      // Keep cursor / crosshair / Android drag-pad aiming synced for Bite, Black Flame sweep, & Meteor Charge reticle
      const activeYaw = this.getActiveCameraYaw();
      if (this.cameraMode === 'tpp' && (this.pointerLocked || this.inputDevice === 'xbox')) {
        this.updateTppCrosshairAim();
      }
      if (
        (this.inputDevice === 'keyboard' ||
          (this.inputDevice === 'xbox' && this.cameraMode === 'tpp')) &&
        this.hasCursorWorld
      ) {
        this.input.cursorAimX = this.cursorWorldX - this.beastState.x;
        this.input.cursorAimZ = this.cursorWorldZ - this.beastState.z;
        this.input.slamTargetX = this.cursorWorldX;
        this.input.slamTargetZ = this.cursorWorldZ;
      } else if (this.inputDevice === 'touch') {
        const dragMag = Math.min(1, Math.hypot(this.touchSlamAimX, this.touchSlamAimY));
        if (dragMag > 0.08) {
          const camAim = screenInputToCameraWorld(
            this.touchSlamAimX,
            this.touchSlamAimY,
            activeYaw,
          );
          const aimDist = 4.0 + dragMag * (BEAST_SLAM_MAX_AIM_RANGE * mods.slamRangeMult - 4.0);
          this.input.slamTargetX = this.beastState.x + camAim.x * aimDist;
          this.input.slamTargetZ = this.beastState.z + camAim.z * aimDist;
        } else if (this.beastState.action === 'leap_charge' && this.input.slamReleased) {
          // Do not overwrite the previewed landing reticle with the movement stick on finger lift
          this.input.slamTargetX = null;
          this.input.slamTargetZ = null;
        } else if (Math.hypot(this.touchMoveX, this.touchMoveY) > 0.12) {
          const stickMag = Math.min(1, Math.hypot(this.touchMoveX, this.touchMoveY));
          const camMove = screenInputToCameraWorld(
            this.touchMoveX,
            this.touchMoveY,
            activeYaw,
          );
          const aimDist = 6.5 + stickMag * 7.5;
          this.input.slamTargetX = this.beastState.x + camMove.x * aimDist;
          this.input.slamTargetZ = this.beastState.z + camMove.z * aimDist;
        } else {
          this.input.slamTargetX = null;
          this.input.slamTargetZ = null;
        }
      } else {
        this.input.slamTargetX = null;
        this.input.slamTargetZ = null;
      }

      // Dramatic mini slow-motion hang beat at the apex of Cataclysmic Aftershock Stage 2 leaps
      let simDt = dt;
      if (
        mods.ksStage2Cataclysm &&
        this.beastState.action === 'leap_up' &&
        this.beastState.slamStage === 2 &&
        this.beastState.actionTimer >= METEOR_ASCENT_END
      ) {
        const apexDur = Math.max(0.01, this.beastState.actionDuration - METEOR_ASCENT_END);
        const u = (this.beastState.actionTimer - METEOR_ASCENT_END) / apexDur;
        if (u >= 0.48 && u <= 0.96) {
          simDt = dt * 0.52;
        }
      }

      const events = stepBeastSimulation(
        this.beastState,
        this.input,
        simDt,
        this.farm.getNearbyBuildingColliders(this.beastState.x, this.beastState.z, 14),
        mods,
        activeYaw,
      );

      if (this.clearTouchSlamAimAfterStep) {
        this.clearTouchSlamAimAfterStep = false;
        this.touchSlamAimX = 0;
        this.touchSlamAimY = 0;
      }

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
        this.vfx.spawnBiteSnapVfx(_mouthPos, dirX, dirZ, mods.biteRadiusMult, mods.burnRadiusMult);

        // Humble starter bite hitbox (grows noticeably with Bite Reach nodes on the Skill Tree!)
        const biteHitX = _mouthPos.x + dirX * 1.15;
        const biteHitZ = _mouthPos.z + dirZ * 1.15;
        this.farm.burnMask.stampBurn(biteHitX, biteHitZ, 1.0 * mods.burnRadiusMult, 0.55, 0.5);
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
        const biteDmg = 1 + mods.biteDamageBonus + mods.globalDamageBonus;
        const hits = this.farm.applyDestructionArea(
          biteHitX,
          biteHitZ,
          1.65 * mods.biteRadiusMult,
          dirX,
          dirZ,
          this.destruction,
          biteHitCallbacks,
          biteDmg,
          0.12,
        );
        if (hits > 0) {
          this.sound.playBiteCrunch();
          this.rumble('bite');
          this.beastState.trauma = Math.min(1, this.beastState.trauma + 0.28);
          this.beastState.hitstop = Math.max(this.beastState.hitstop, 0.03);
          if (mods.ksBiteCdr) {
            this.beastState.cooldowns.slam = Math.max(0, this.beastState.cooldowns.slam - 0.5);
            this.beastState.cooldowns.slash = Math.max(0, this.beastState.cooldowns.slash - 0.5);
            this.beastState.cooldowns.dash = Math.max(0, this.beastState.cooldowns.dash - 0.5);
            this.beastState.cooldowns.breath = Math.max(0, this.beastState.cooldowns.breath - 0.5);
          }
        }
        this.emitHud();
      }

      if (events.breathChargeStarted) {
        this.sound.startBreathCharge();
        this.emitHud();
      }

      if (events.breathFired) {
        const { dirX, dirZ, power, fullCharge } = events.breathFired;
        this.breathBurnFront = 0;
        this.lastBreathCastAge = 0;
        this.sound.playBreathFire(power, this.beastState.actionDuration, fullCharge);
        this.rumble('breath_fire');
        if (!this.beastRig.getMouthWorldPosition(_mouthPos)) {
          _mouthPos.set(
            this.beastState.x + Math.sin(this.beastState.facing) * 2.2,
            this.beastState.y + 3.0,
            this.beastState.z + Math.cos(this.beastState.facing) * 2.2,
          );
        }
        this.vfx.spawnBlackFlameMuzzleBlast(
          _mouthPos,
          dirX,
          dirZ,
          fullCharge,
          mods.breathLengthMult,
          mods.breathAngleMult,
        );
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
        this.cinematicYawSign *= -1;
        this.sound.stopSlamCharge();
        this.sound.playLeapStart();
        this.meteorForm.onLeapStart(this.beastState);
        this.emitHud();
      }

      if (events.slamApexFlare) {
        this.sound.playStage2ApexFlare();
        if (mods.ksStage2Cataclysm) {
          this.cinematicBloomBoost = Math.max(this.cinematicBloomBoost, 0.28);
        }
      }

      if (events.slamImpact) {
        const { x, z, stage } = events.slamImpact;
        const impactRadiusMult = getEffectiveSlamRadiusMult(mods, stage);
        this.rumble('slam');
        this.meteorForm.onSlamImpact(x, z, this.beastState, impactRadiusMult);
        if (stage === 2) {
          // Stage 2 Wave 1 — Blazing Core Starburst (full skill tree AoE & Damage!)
          if (mods.ksStage2Cataclysm) {
            this.cataclysmImpactHoldTimer = 0.72;
            this.stompCamVel += 10.5;
            this.cinematicBloomBoost = Math.max(this.cinematicBloomBoost, 0.42);
          }
          const slam2Dmg = 5 + mods.slamDamageBonus + mods.globalDamageBonus;
          this.sound.playStage2ImpactWave1();
          this.vfx.spawnMeteorCrater(x, z, 2, impactRadiusMult, mods.burnRadiusMult);
          this.triggerCraterFireLight(x, z, 11.2, 4.8);
          const stage2BurnBonus = Math.min(1.22, 1 + (mods.burnRadiusMult - 1) * 0.16);
          this.queueMeteorBurnWave(
            x,
            z,
            1.7 * impactRadiusMult,
            6.8 * impactRadiusMult * stage2BurnBonus,
            3.8,
            0.34,
            1.0,
            1.0,
          );
          this.farm.applyDestructionArea(
            x,
            z,
            6.2 * 1.15 * impactRadiusMult,
            0,
            0,
            this.destruction,
            hitCallbacks,
            slam2Dmg,
            0,
          );
        } else {
          // Stage 1 (Tap) — Crisp compact Dark Smoke Slam
          const slam1Dmg = 3 + mods.slamDamageBonus + mods.globalDamageBonus;
          const stage1BurnScale = Math.min(1.5, 1 + (mods.burnRadiusMult - 1) * 0.45);
          this.sound.playMeteorSlam();
          this.vfx.spawnMeteorCrater(x, z, 1, impactRadiusMult, stage1BurnScale);
          this.triggerCraterFireLight(x, z, 5.4, 2.2);
          const stage1BurnBonus = Math.min(1.18, 1 + (mods.burnRadiusMult - 1) * 0.14);
          this.queueMeteorBurnWave(
            x,
            z,
            1.4 * impactRadiusMult,
            5.4 * impactRadiusMult * stage1BurnBonus,
            3.8,
            0.34,
            0.65,
            0.9,
          );
          this.farm.applyDestructionArea(
            x,
            z,
            6.2 * impactRadiusMult,
            0,
            0,
            this.destruction,
            hitCallbacks,
            slam1Dmg,
            0,
          );
        }
        // If T-Rex landed on a Tier 3 landmark that survived Stage 1, slide cleanly outside its intact footprint
        const postImpactCol = resolveBeastBuildingCollisions(
          this.beastState.x,
          this.beastState.z,
          BEAST_COLLISION_RADIUS,
          this.farm.getNearbyBuildingColliders(this.beastState.x, this.beastState.z, 14),
        );
        if (postImpactCol.hitId !== null) {
          const clamped = clampWorldPos(postImpactCol.x, postImpactCol.z);
          this.beastState.x = clamped.x;
          this.beastState.z = clamped.z;
        }
        this.emitHud();
      }

      if (events.slamAftershock) {
        // Stage 2 (Hold) Wave 2 — Rolling Aftershock Ring (empowered by Cataclysmic Aftershock keystone!)
        const { x, z } = events.slamAftershock;
        if (mods.ksStage2Cataclysm) {
          this.cataclysmImpactHoldTimer = Math.max(this.cataclysmImpactHoldTimer, 0.62);
          this.stompCamVel += 14.0;
          this.cinematicBloomBoost = Math.max(this.cinematicBloomBoost, 0.55);
        }
        const aftershockRadiusMult = getEffectiveSlamAftershockMult(mods);
        const aftershockDmg =
          5 + (mods.ksStage2Cataclysm ? 3 : 0) + mods.slamDamageBonus + mods.globalDamageBonus;
        this.sound.playStage2AftershockWave2();
        this.rumble('slam');
        this.meteorForm.onSlamAftershock(x, z, aftershockRadiusMult);
        this.vfx.spawnMeteorAftershock(x, z, aftershockRadiusMult, mods.burnRadiusMult);
        this.triggerCraterFireLight(x, z, 11.8, 5.0);
        const afterBurnBonus = Math.min(1.22, 1 + (mods.burnRadiusMult - 1) * 0.16);
        this.queueMeteorBurnWave(
          x,
          z,
          2.8 * aftershockRadiusMult,
          10.0 * aftershockRadiusMult * afterBurnBonus,
          3.1,
          0.44,
          0.85,
          0.85,
        );
        this.farm.applyDestructionArea(
          x,
          z,
          6.2 * 1.7 * aftershockRadiusMult,
          0,
          0,
          this.destruction,
          hitCallbacks,
          aftershockDmg,
          0,
        );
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
        const slashDmg = 1 + mods.slashDamageBonus + mods.globalDamageBonus;
        const angles = mods.ksTripleSlash ? [-0.38, 0, 0.38] : [0];
        for (const ang of angles) {
          const cosA = Math.cos(ang);
          const sinA = Math.sin(ang);
          const rdx = dirX * cosA - dirZ * sinA;
          const rdz = dirX * sinA + dirZ * cosA;
          this.vfx.spawnSmokeSlashWaves(x, z, rdx, rdz, mods.slashRadiusMult, mods.burnRadiusMult);
          this.farm.burnMask.stampBurn(
            x + rdx * 1.6,
            z + rdz * 1.6,
            1.8 * mods.burnRadiusMult,
            0.85,
            0.75,
          );
          this.farm.applyDestructionArea(
            x + rdx * 2.2,
            z + rdz * 2.2,
            3.4 * mods.slashRadiusMult,
            rdx,
            rdz,
            this.destruction,
            hitCallbacks,
            slashDmg,
            0.2,
          );
        }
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
        this.meteorForm.cancelActiveFlight();
        this.wingForm.onWingDashStart(this.beastState);
        this.vfx.spawnWingUnfurlBurst(x, z, dirX, dirZ, mods.wingWidthMult);
        this.farm.burnMask.stampBurn(x, z, 2.8 * mods.burnRadiusMult, 0.9, 0.85);
        this.emitHud();
      }

      if (events.wingSkimPulse) {
        const { x, z, dirX, dirZ } = events.wingSkimPulse;
        const perpX = -dirZ;
        const perpZ = dirX;
        // Gap-free dynamic grass scorch swath matching the full upgraded Shadow-Wing span!
        const wingHalfW = BEAST_WING_HALF_WIDTH * mods.wingWidthMult;
        const wingBrushR = 2.15 * Math.min(1.5, Math.sqrt(Math.max(0.8, mods.burnRadiusMult)));
        const wingLanes = Math.min(7, Math.max(3, Math.ceil((wingHalfW * 2) / (wingBrushR * 1.15)) + 1));
        for (let k = 0; k < wingLanes; k++) {
          const frac = -1 + (2 * k) / (wingLanes - 1);
          const off = frac * (wingHalfW * 0.78);
          const centerBoost = Math.abs(frac) < 0.25 ? 1.0 : 0.82;
          this.farm.burnMask.addBurnBrush(
            x + perpX * off,
            z + perpZ * off,
            wingBrushR * (Math.abs(frac) < 0.25 ? 1.25 : 1.0),
            0.95 * centerBoost,
            0.9 * centerBoost,
            1.0,
            0.95,
          );
        }

        this.vfx.spawnWingSkimWake(x, z, dirX, dirZ, mods.wingWidthMult, mods.burnRadiusMult);

        const swath = this.farm.applyWingSkimSwath(
          x,
          z,
          dirX,
          dirZ,
          BEAST_WING_HALF_WIDTH * mods.wingWidthMult,
          this.destruction,
          this.wingHitCallbacks,
          4 + mods.dashDamageBonus + mods.globalDamageBonus,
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
            this.farm.getNearbyBuildingColliders(this.beastState.x, this.beastState.z, 14),
          );
          if (resolved.hitId !== null) {
            const clamped = clampWorldPos(resolved.x, resolved.z);
            this.beastState.x = clamped.x;
            this.beastState.z = clamped.z;
          }
          this.wingForm.onWingSkidStart();
          this.sound.playWingBrakingSkid(true);
          this.rumble('slam');
          this.vfx.spawnWingBrakingSkidFan(
            this.beastState.x,
            this.beastState.z,
            dirX,
            dirZ,
            true,
            mods.wingWidthMult,
            mods.burnRadiusMult,
          );
          this.triggerCraterFireLight(this.beastState.x, this.beastState.z, 8.5, 2.4);
          this.emitHud();
        }
      }

      if (events.wingSkidStarted) {
        const { x, z, dirX, dirZ, blocked } = events.wingSkidStarted;
        this.wingForm.onWingSkidStart();
        this.sound.playWingBrakingSkid(blocked);
        this.rumble('step_run');
        this.vfx.spawnWingBrakingSkidFan(
          x,
          z,
          dirX,
          dirZ,
          blocked,
          mods.wingWidthMult,
          mods.burnRadiusMult,
        );
        this.farm.burnMask.stampBurn(
          x + dirX * 1.4,
          z + dirZ * 1.4,
          3.6 * mods.burnRadiusMult * Math.sqrt(mods.wingWidthMult),
          0.9,
          0.85,
        );
        this.triggerCraterFireLight(x + dirX * 1.2, z + dirZ * 1.2, 6.5, 2.0);
        this.emitHud();
      }

      if (events.dashTrenchPoint) {
        const { x, z, dirX, dirZ } = events.dashTrenchPoint;
        this.vfx.spawnDashTrenchSegment(x, z, dirX, dirZ, mods.dashRadiusMult, mods.burnRadiusMult);
        this.farm.burnMask.stampBurn(x, z, 2.2 * mods.burnRadiusMult, 0.9, 0.85);
        this.farm.applyDestructionArea(
          this.beastState.x + dirX * 1.6,
          this.beastState.z + dirZ * 1.6,
          3.2 * mods.dashRadiusMult,
          dirX,
          dirZ,
          this.destruction,
          hitCallbacks,
          2 + mods.dashDamageBonus + mods.globalDamageBonus,
          0.36,
        );
      }

      // Heavy walking/running tramples crops underfoot
      if (this.beastState.action === 'walk' || this.beastState.action === 'run') {
        this.farm.trampleCropsAt(
          this.beastState.x,
          this.beastState.z,
          1.75 * mods.trampleRadiusMult,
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
    const previewSlamRadiusMult = getEffectiveSlamAftershockMult(mods);
    const previewPeakY = BEAST_LEAP_STAGE2_HEIGHT * getEffectiveSlamHeightMult(mods, 2);
    this.meteorForm.update(this.beastState, this.elapsed, dt, previewSlamRadiusMult, previewPeakY);
    if (this.phase === 'playing') {
      for (let i = 0; i < this.meteorBurnWaves.length; i++) {
        const w = this.meteorBurnWaves[i];
        if (!w.active) continue;
        w.age += dt;
        const clampedAge = Math.min(w.age, w.duration);
        const denom = 1 - Math.exp(-w.drag * w.duration);
        const frac = denom > 1e-4 ? (1 - Math.exp(-w.drag * clampedAge)) / denom : 1;
        const curR = w.startR + (w.endR - w.startR) * frac;
        this.farm.burnMask.stampBurnRing(
          w.x,
          w.z,
          Math.max(0, w.prevR - 0.9),
          curR,
          w.endR,
          w.heat,
          w.char,
        );
        w.prevR = curR;
        if (w.age >= w.duration) {
          w.active = false;
        }
      }
    }
    this.wingForm.update(this.beastState, this.elapsed, dt, mods.wingWidthMult);
    const meteorTel = this.meteorForm.getFlightTelemetry(_meteorCorePos, _meteorVelDir);
    const wingTel = this.wingForm.getTelemetry(this.beastState, _wingCorePos, _wingTipL, _wingTipR);
    const hasCol = this.meteorForm.getDissolvingColumnSegment(_meteorColBottom, _meteorColTop);
    const activeFlightCore = meteorTel.active
      ? _meteorCorePos
      : wingTel.active
        ? _wingCorePos
        : null;
    this.vfx.syncBeastAura(this.beastState, this.beastRig, dt, activeFlightCore, mods.dashRadiusMult);
    this.vfx.syncMeteorChargeVfx(this.beastState, dt, previewSlamRadiusMult);
    this.vfx.syncMeteorFlightVfx(
      meteorTel,
      _meteorCorePos,
      _meteorVelDir,
      hasCol ? _meteorColBottom : null,
      hasCol ? _meteorColTop : null,
      dt,
    );
    this.vfx.syncWingSkimVfx(wingTel, _wingCorePos, _wingTipL, _wingTipR, mods.wingWidthMult);

    // Sync Black Flame Breath VFX (mouth orb, torrent mesh, stream/sparks, sequential rolling scorching wake)
    if (!this.beastRig.getMouthWorldPosition(_mouthPos)) {
      _mouthPos.set(
        this.beastState.x + Math.sin(this.beastState.facing) * 2.2,
        this.beastState.y + 3.0,
        this.beastState.z + Math.cos(this.beastState.facing) * 2.2,
      );
    }

    // Track live Black Flame Breath reach from real rolling particle positions (zero fake easing curve)
    const isFiringBreath = this.phase === 'playing' && this.beastState.action === 'breath_fire';
    let breathBeamLen = this.lastBreathBeamLen;
    if (isFiringBreath) {
      const power = this.beastState.breathPower;
      const isQuick = power < BEAST_BREATH_MIN_CHARGE;
      breathBeamLen =
        (isQuick
          ? 4.6
          : BEAST_BREATH_MIN_LENGTH + power * (BEAST_BREATH_MAX_LENGTH - BEAST_BREATH_MIN_LENGTH)) *
        mods.breathLengthMult;
      this.lastBreathOriginX = _mouthPos.x;
      this.lastBreathOriginZ = _mouthPos.z;
      this.lastBreathDirX = this.beastState.breathDirX;
      this.lastBreathDirZ = this.beastState.breathDirZ;
      this.lastBreathBeamLen = breathBeamLen;
      this.lastBreathCastAge = this.beastState.actionTimer + 0.05;
    } else if (this.phase === 'playing' && this.vfx.hasActiveBlackFlameParticles()) {
      this.lastBreathCastAge += dt;
    } else {
      this.breathBurnFront = 0;
      this.lastBreathCastAge = 0;
    }

    this.vfx.syncBlackFlame(
      this.beastState,
      _mouthPos,
      dt,
      this.breathBurnFront,
      mods.breathLengthMult,
      mods.breathAngleMult,
      mods.burnRadiusMult,
    );
    this.updateDynamicFireLights(dt, meteorTel);

    // Sweeping Black Flame cone destruction hitbox synced to the live rolling flame front
    if (isFiringBreath) {
      const power = this.beastState.breathPower;
      const beamLen = breathBeamLen;
      const activeConeLen = Math.min(beamLen, Math.max(1.8, this.breathBurnFront + 0.9));
      const halfAngle = THREE.MathUtils.degToRad((20 + power * 8) * mods.breathAngleMult);
      const dirX = this.beastState.breathDirX;
      const dirZ = this.beastState.breathDirZ;
      const breathDmg = 1 + mods.breathDamageBonus + mods.globalDamageBonus;
      this.farm.applyDestructionCone(
        _mouthPos.x,
        _mouthPos.z,
        dirX,
        dirZ,
        activeConeLen,
        halfAngle,
        this.destruction,
        this.breathHitCallbacks,
        breathDmg,
        power >= 0.85 ? 0.24 : 0.32,
      );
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
    this.farm.setGrassPartingRadius(isWingSkimming ? 4.25 * mods.wingWidthMult : 2.45);
    const grassPartY = isWingSkimming ? 0.2 : this.beastState.y;

    const tppLookX = this.cameraMode === 'tpp' ? -Math.sin(this.tppYaw) : undefined;
    const tppLookZ = this.cameraMode === 'tpp' ? -Math.cos(this.tppYaw) : undefined;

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
      tppLookX,
      tppLookZ,
      (tx, tz, tScale) => {
        this.sound.playWoodBreak();
        this.vfx.spawnTreeFallSlamVfx(tx, tz, tScale);
        this.farm.burnMask.stampBurn(tx, tz, 1.8 * tScale, 0.72, 0.82);
      },
    );

    this.vfx.update(dt, this.elapsed, (wx, wz, dx, dz) => {
      this.farm.burnMask.stampBurn(wx, wz, 1.8 * mods.burnRadiusMult, 0.85, 0.75);
      this.farm.applyDestructionArea(
        wx,
        wz,
        1.85 * mods.slashRadiusMult,
        dx,
        dz,
        this.destruction,
        hitCallbacks,
        1 + mods.slashDamageBonus + mods.globalDamageBonus,
        0.24,
      );
    });

    // Stamp ground scorching directly beneath live rendered Black Flame particles (zero lag/lead!)
    if (
      this.phase === 'playing' &&
      (isFiringBreath || this.vfx.hasActiveBlackFlameParticles())
    ) {
      this.breathBurnFront = this.vfx.stampBlackFlameFromParticles(
        this.lastBreathOriginX,
        this.lastBreathOriginZ,
        this.lastBreathDirX,
        this.lastBreathDirZ,
        dt,
        this.lastBreathCastAge,
        this.lastBreathBeamLen,
        mods.breathLengthMult,
        mods.burnRadiusMult,
        this.breathParticleBrushCb,
      );
    }

    // Apply Skill Tree Destruction Score & XP multiplier and check for Level-Up
    const gainedDestruction = this.destruction.total - prevDestructionTotal;
    if (gainedDestruction > 0 && mods.scoreMult !== 1) {
      this.destruction.total += gainedDestruction * (mods.scoreMult - 1);
    }
    const prog = computeProgressionFromDestruction(this.destruction.total);
    if (prog.level > this.lastKnownLevel) {
      this.lastKnownLevel = prog.level;
      this.emitHud();
    }

    // Smooth damped camera follow with velocity lead, stratospheric leap tracking & Cataclysmic cinematics
    this.cataclysmImpactHoldTimer = Math.max(0, this.cataclysmImpactHoldTimer - dt);
    const isAirborneMeteor =
      this.beastState.action === 'leap_up' || this.beastState.action === 'leap_slam';
    const isStage2Leap = isAirborneMeteor && this.beastState.slamStage === 2;
    const isCataclysmFlight = mods.ksStage2Cataclysm && isStage2Leap;
    const isCataclysmAfter =
      mods.ksStage2Cataclysm &&
      (this.cataclysmImpactHoldTimer > 0 ||
        (this.beastState.action === 'leap_recover' &&
          this.beastState.slamStage === 2 &&
          this.beastState.actionTimer < 0.42));

    let desiredX = this.beastState.x + this.beastState.vx * 0.16;
    let desiredZ = this.beastState.z + this.beastState.vz * 0.16;
    let desiredTargetY = 0;
    if (this.beastState.action === 'leap_charge') {
      const aimLead = Math.min(0.42, 0.24 + Math.max(0, mods.slamRangeMult - 1) * 0.16);
      desiredX = THREE.MathUtils.lerp(this.beastState.x, this.beastState.leapTargetX, aimLead);
      desiredZ = THREE.MathUtils.lerp(this.beastState.z, this.beastState.leapTargetZ, aimLead);
    } else if (this.beastState.action === 'leap_up') {
      const upLead = isCataclysmFlight ? 0.36 : 0.28;
      desiredX = THREE.MathUtils.lerp(this.beastState.x, this.beastState.leapTargetX, upLead);
      desiredZ = THREE.MathUtils.lerp(this.beastState.z, this.beastState.leapTargetZ, upLead);
      desiredTargetY = Math.min(6.8, this.beastState.y * 0.22);
    } else if (this.beastState.action === 'leap_slam') {
      desiredX = THREE.MathUtils.lerp(this.beastState.x, this.beastState.leapTargetX, 0.65);
      desiredZ = THREE.MathUtils.lerp(this.beastState.z, this.beastState.leapTargetZ, 0.65);
      desiredTargetY = Math.min(3.0, this.beastState.y * 0.12);
    } else if (this.phase === 'title') {
      // Frame the Smoke Beast alongside the crossroads, barn, orange tractor, utility pole, and crops
      desiredX = this.beastState.x - 1.8 + Math.sin(this.elapsed * 0.45) * 0.65;
      desiredZ = this.beastState.z - 3.0 + Math.cos(this.elapsed * 0.35) * 0.45;
    }

    const camBlend = 1 - Math.exp(-(isCataclysmFlight ? 6.8 : 5.5) * dt);
    this.camTargetX += (desiredX - this.camTargetX) * camBlend;
    this.camTargetZ += (desiredZ - this.camTargetZ) * camBlend;
    this.camTargetY += (desiredTargetY - this.camTargetY) * (1 - Math.exp(-6.5 * dt));

    // Dynamic Camera Zoom Framing (scales with leap height, target radius & Cataclysmic Aftershock!)
    let targetZoomFactor = 1.0;
    if (isAirborneMeteor) {
      const heightZoomExtra = Math.min(0.28, Math.max(0, this.beastState.leapPeakY - 15.2) * 0.014);
      const cataclysmExtra = isCataclysmFlight ? 0.18 : 0;
      targetZoomFactor = Math.min(
        1.65,
        this.beastState.slamStage === 2
          ? 1.21 + heightZoomExtra + cataclysmExtra
          : 1.1 + heightZoomExtra * 0.45,
      );
    } else if (this.beastState.action === 'wing_dash') {
      targetZoomFactor = 1.16;
    } else if (this.beastState.action === 'wing_skid') {
      targetZoomFactor = 1.07;
    } else if (this.beastState.action === 'leap_charge') {
      targetZoomFactor =
        1.0 +
        this.beastState.slamCharge *
          Math.min(0.36, 0.09 + Math.max(0, previewSlamRadiusMult - 1) * 0.14);
    } else if (isCataclysmAfter) {
      targetZoomFactor = Math.min(
        1.62,
        1.36 + Math.max(0, previewSlamRadiusMult - 1.5) * 0.18,
      );
    } else if (
      this.beastState.action === 'leap_recover' &&
      this.beastState.slamStage === 2 &&
      (this.beastState.hitstop > 0 || this.beastState.actionTimer < 0.26)
    ) {
      targetZoomFactor = Math.min(
        1.4,
        1.18 + Math.min(0.22, Math.max(0, previewSlamRadiusMult - 1) * 0.14),
      );
    }
    const zoomLambda = targetZoomFactor > this.camZoomFactor ? 7.5 : 3.6;
    this.camZoomFactor += (targetZoomFactor - this.camZoomFactor) * (1 - Math.exp(-zoomLambda * dt));

    // Cataclysmic Aftershock cinematic FOV warp, heroic pitch/orbit sweep, letterbox & bloom surge
    let targetFovOffset = 0;
    let targetPitchOffset = 0;
    let targetYawOffset = 0;
    let targetCataclysmBar = 0;
    if (this.beastState.action === 'leap_charge') {
      if (this.cameraMode === 'tpp') {
        // Tactical over-the-shoulder lift so the landing reticle & 3D arc stay clearly visible
        targetPitchOffset = 0.18 * (0.35 + 0.65 * this.beastState.slamCharge);
      }
      if (mods.ksStage2Cataclysm && this.beastState.slamCharge > 0.35) {
        targetFovOffset = -2.2 * this.beastState.slamCharge;
        targetCataclysmBar = Math.max(0, (this.beastState.slamCharge - 0.5) * 0.7);
      }
    } else if (isCataclysmFlight && this.beastState.action === 'leap_up') {
      const inApex = this.beastState.actionTimer >= METEOR_ASCENT_END;
      targetFovOffset = inApex ? 3.5 : 9.5;
      targetPitchOffset = inApex ? -0.13 : -0.22;
      targetYawOffset = (inApex ? 0.28 : 0.16) * this.cinematicYawSign;
      targetCataclysmBar = 1.0;
    } else if (isCataclysmFlight && this.beastState.action === 'leap_slam') {
      targetFovOffset = 13.0;
      targetPitchOffset = 0.24;
      targetYawOffset = 0.24 * this.cinematicYawSign;
      targetCataclysmBar = 1.0;
    } else if (isCataclysmAfter) {
      const holdFrac = THREE.MathUtils.clamp(this.cataclysmImpactHoldTimer / 0.72, 0, 1);
      targetFovOffset = 7.5 * holdFrac;
      targetPitchOffset = 0.14 * holdFrac;
      targetYawOffset = 0.1 * holdFrac * this.cinematicYawSign;
      targetCataclysmBar = Math.min(1, holdFrac * 1.25);
    }

    const cineLambda = targetCataclysmBar > this.cataclysmCinematic ? 8.5 : 4.2;
    const cineStep = 1 - Math.exp(-cineLambda * dt);
    this.cinematicFovOffset += (targetFovOffset - this.cinematicFovOffset) * cineStep;
    this.cinematicPitchOffset += (targetPitchOffset - this.cinematicPitchOffset) * cineStep;
    this.cinematicYawOffset += (targetYawOffset - this.cinematicYawOffset) * cineStep;
    this.cataclysmCinematic += (targetCataclysmBar - this.cataclysmCinematic) * cineStep;
    if (this.cataclysmCinematic < 0.005 && targetCataclysmBar === 0) {
      this.cataclysmCinematic = 0;
    }

    if (this.cinematicBloomBoost > 0) {
      this.cinematicBloomBoost *= Math.exp(-5.2 * dt);
      if (this.cinematicBloomBoost < 0.004) this.cinematicBloomBoost = 0;
      if (this.bloomPipeline.enabled) {
        this.bloomPipeline.strength =
          BLOOM_STRENGTHS[this.graphicsSettings.bloom] + this.cinematicBloomBoost;
      }
    }

    this.tppDistance += (this.tppTargetDistance - this.tppDistance) * (1 - Math.exp(-10 * dt));
    this.isoUserZoom += (this.isoTargetUserZoom - this.isoUserZoom) * (1 - Math.exp(-10 * dt));
    const desiredCamZoom = this.isoUserZoom / this.camZoomFactor;
    if (Math.abs(desiredCamZoom - this.isoCamera.zoom) > 0.0004) {
      this.isoCamera.zoom = desiredCamZoom;
      this.isoCamera.updateProjectionMatrix();
    }

    // Vertical camera thump spring on heavy footsteps
    this.stompCamVel += (-this.stompCamDip * 150 - this.stompCamVel * 20) * dt;
    this.stompCamDip += this.stompCamVel * dt;

    // Decaying trauma^2 camera shake on slams, slashes, and pole snaps
    const shakeMag = this.beastState.trauma * this.beastState.trauma * 1.15;
    const shakeX = shakeMag > 0.001 ? Math.sin(this.elapsed * 62) * shakeMag : 0;
    const shakeY = shakeMag > 0.001 ? Math.cos(this.elapsed * 77) * shakeMag * 0.75 : 0;
    this.applyCameraTransform(shakeX, shakeY - this.stompCamDip);
    this.farm.updateVisibilityAndLod(
      this.activeCamera,
      this.beastState.x,
      this.beastState.z,
      this.lastShadowCenterX,
      this.lastShadowCenterZ,
      this.lastShadowHalfSize,
    );

    // Throttle React HUD updates to ~12 Hz (or ~30 Hz during charge / Cataclysmic cinematic bars)
    this.hudThrottle -= dt;
    if (this.hudThrottle <= 0) {
      this.hudThrottle =
        this.beastState.action === 'breath_charge' ||
        this.beastState.action === 'leap_charge' ||
        this.cataclysmCinematic > 0.01
          ? 0.033
          : 0.08;
      this.emitHud();
    }
  }

  private renderScene(): void {
    // Fused Dual-Kawase Selective HDR Bloom (or direct pixel-art render when disabled)
    this.bloomPipeline.render(this.scene, this.activeCamera);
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
    const mods = this.skillModifiers;
    const prog = computeProgressionFromDestruction(this.destruction.total);
    const spent = Math.max(0, this.allocatedSkillNodes.size - 1);
    const availablePoints = Math.max(0, prog.totalPointsEarned - spent);
    this.onHudUpdate({
      phase: this.phase,
      action: this.beastState.action,
      cooldowns: { ...this.beastState.cooldowns },
      maxCooldowns: {
        slam: SKILL_COOLDOWNS.slam * mods.cooldownMult * mods.slamCooldownMult,
        slash: SKILL_COOLDOWNS.slash * mods.cooldownMult * mods.slashCooldownMult,
        dash: SKILL_COOLDOWNS.dash * mods.cooldownMult * mods.dashCooldownMult,
        bite: SKILL_COOLDOWNS.bite * mods.cooldownMult * mods.biteCooldownMult,
        breath: SKILL_COOLDOWNS.breath * mods.cooldownMult * mods.breathCooldownMult,
      },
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
      skillTree: {
        level: prog.level,
        availablePoints,
        allocatedCount: spent,
        totalNodes: SKILL_TREE_NODES.length - 1,
        xpProgress: prog.xpProgress,
        nextLevelScore: prog.nextLevelThreshold,
        allocatedIds: Array.from(this.allocatedSkillNodes),
      },
      unlockedSkills: {
        bite: mods.unlockedBite,
        slash: mods.unlockedSlash,
        dash: mods.unlockedDash,
        slam: mods.unlockedSlam,
        slamStage2: mods.unlockedSlamStage2,
        wingCombo: mods.unlockedWingCombo,
        breath: mods.unlockedBreath,
      },
      equippedLoadout: [...this.equippedLoadout] as EquippedLoadout,
      cameraMode: this.cameraMode,
      pointerLocked: this.pointerLocked,
      cataclysmCinematic: this.cataclysmCinematic,
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.exitPointerLockSafe();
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
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    window.removeEventListener('orientationchange', this.handleViewportChange);
    window.removeEventListener('gamepadconnected', this.handleGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('wheel', this.handleWheel);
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
    this.bloomPipeline.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
