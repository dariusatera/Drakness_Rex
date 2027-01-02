import * as THREE from 'three';
import { WorldBurnMask } from './burnMask';
import {
  generateChunkBlueprint,
  ResolvedBuilding,
  ResolvedChunkBlueprint,
  ResolvedProp,
  sampleChunkFuel,
  sampleChunkTerrainMask,
  worldDensityFbm,
  worldHeightFbm,
  worldToChunkCoord,
} from './chunkGenerator';
import {
  CHUNK_GROUND_TEX_RES,
  ChunkLodBand,
  ChunkStreamController,
  computeChunkLodBand,
  computeGrassLodFactor,
  ISO_STREAM_RADIUS_CHUNKS,
  paintChunkGroundCanvas,
} from './chunkManager';
import { MAX_GRASS_TUFTS_PER_CHUNK } from './graphicsSettings';
import { CropKind } from './chunkTemplates';
import {
  FarmAssetKey,
  FarmAssetLibrary,
  FitAssetOptions,
  InstancedGlbBatch,
  TintableMaterialEntry,
} from './farmAssets';
import {
  applyWorldBurnToMaterial,
  applyWorldBurnToTreeMaterial,
  createCorrugatedMetalTexture,
  createFarmGroundMaterial,
  createLushGrassMaterial,
  createLushWildflowerMaterial,
  FarmGroundBurnUniforms,
  LushGrassUniforms,
} from './shaders';
import {
  circleIntersectsCollider,
  circleOverlap,
  findSpansToSnap,
  pointInBreathCone,
  pointInWingSwath,
  registerDestruction,
} from './rules';
import {
  BEAST_COLLISION_RADIUS,
  BEAST_WING_STRUCTURE_BLAST_RADIUS,
  BEAST_WING_TIER1_BLAST_RADIUS,
  CameraMode,
  CHUNK_HALF,
  CHUNK_SIZE,
  DestructionStats,
  StructureCollider,
  StructureCollapseStyle,
  StructureMaterial,
} from './types';

export interface UtilityPole {
  id: string;
  localId: string;
  group: THREE.Group;
  pivot: THREE.Group;
  x: number;
  z: number;
  height: number;
  initialYaw: number;
  destroyed: boolean;
  fallAngle: number;
  fallVel: number;
  fallDirX: number;
  fallDirZ: number;
  fallYaw: number;
  wireAttachOffsets: THREE.Vector3[];
}

export interface PowerSpan {
  id: string;
  poleA: string;
  poleB: string;
  snapped: boolean;
  danglingFrom: string | null;
  swingPhase: number;
  swingAmp: number;
  lineSegments: THREE.LineSegments;
  intactBaked: boolean;
  fallenBaked: boolean;
}

export interface FenceSegment {
  id: string;
  localId: string;
  kind: 'wood' | 'stone';
  instanceIndex: number;
  x: number;
  z: number;
  len: number;
  yaw: number;
  destroyed: boolean;
  color: number;
}

export interface CropInstance {
  cropIdx: number;
  kind: CropKind;
  meshIndex: number;
  x: number;
  z: number;
  baseScale: number;
  rotY: number;
  swayPhase: number;
  trampled: boolean;
}

export interface FarmTree {
  id: string;
  localId: string;
  group: THREE.Group;
  visualGroup: THREE.Group;
  stumpMesh: THREE.Mesh;
  blobShadow: THREE.Mesh;
  x: number;
  z: number;
  radius: number;
  canopyY: number;
  scale: number;
  hp: number;
  maxHp: number;
  damageCooldown: number;
  destroyed: boolean;
  falling: boolean;
  fallYaw: number;
  fallAngle: number;
  fallVel: number;
  shakeAmp: number;
  shakePhase: number;
  wasShaking: boolean;
  smokeClingTimer: number;
  hasBeenHit: boolean;
  assetKey: FarmAssetKey;
}

export interface DestructibleProp {
  id: string;
  localId: string;
  group: THREE.Group;
  visualGroup: THREE.Group;
  x: number;
  z: number;
  radius: number;
  destroyed: boolean;
  color: number;
  assetSwap?: { key: FarmAssetKey; fit: FitAssetOptions };
}

export interface BuildingDamageEvent {
  id: string;
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  height: number;
  tier: 2 | 3;
  material: StructureMaterial;
  debrisColors: readonly number[];
  destroyed: boolean;
  dirX: number;
  dirZ: number;
}

export interface DestructibleBuilding extends StructureCollider {
  localId: string;
  name: string;
  tier: 2 | 3;
  material: StructureMaterial;
  collapseStyle: StructureCollapseStyle;
  height: number;
  baseYaw: number;
  hp: number;
  maxHp: number;
  group: THREE.Group;
  pivot: THREE.Group;
  visualGroup: THREE.Group;
  rubbleGroup: THREE.Group;
  rubbleBuilt: boolean;
  tintableMaterials: TintableMaterialEntry[];
  ownedMaterials: THREE.Material[];
  debrisColors: number[];
  assetSwap?: { key: FarmAssetKey; fit: FitAssetOptions };
  damageCooldown: number;
  hitShakeTimer: number;
  wasShaking: boolean;
  dentSignX: number;
  dentSignZ: number;
  collapsing: boolean;
  collapsed: boolean;
  collapseTimer: number;
  collapseDuration: number;
  fallAngle: number;
  fallVel: number;
  fallYaw: number;
  fallDirX: number;
  fallDirZ: number;
  toppleSlamFired: boolean;
  windmillBlades?: THREE.Group;
}

export interface HitCallbacks {
  onPoleSnap: (x: number, y: number, z: number) => void;
  onWoodBreak: (x: number, z: number, color: number) => void;
  onCropFlatten: (x: number, z: number) => void;
  onTreeHit: (x: number, canopyY: number, z: number) => void;
  onTreeFall?: (
    x: number,
    canopyY: number,
    z: number,
    dirX: number,
    dirZ: number,
    scale: number,
  ) => void;
  onBuildingDamage?: (ev: BuildingDamageEvent) => void;
  onBuildingCollapse?: (ev: BuildingDamageEvent) => void;
  onBuildingToppleSlam?: (ev: BuildingDamageEvent) => void;
}

interface ChunkSlot {
  id: number;
  generation: number;
  bounds: THREE.Box3;
  slotRoot: THREE.Group;
  landmarkGroup: THREE.Group;
  cropGroup: THREE.Group;
  detailGroup: THREE.Group;
  groundCanvas: HTMLCanvasElement;
  groundTex: THREE.CanvasTexture;
  groundMat: THREE.MeshLambertMaterial;
  groundMesh: THREE.Mesh;
  grassMesh: THREE.InstancedMesh;
  grassMaxCount: number;
  flowerMesh: THREE.InstancedMesh;
  flowerMaxCount: number;
  woodFencePostMesh: THREE.InstancedMesh;
  woodFenceRailMesh: THREE.InstancedMesh;
  stoneWallMesh: THREE.InstancedMesh;
}

interface ActiveChunk {
  key: string;
  cx: number;
  cz: number;
  slot: ChunkSlot;
  bp: ResolvedChunkBlueprint;
  currentLod: -1 | ChunkLodBand;
  lastShadowActive: boolean;
  lastDist: number;
  revealTimer: number;
  revealDuration: number;
  buildings: DestructibleBuilding[];
  poles: UtilityPole[];
  poleMap: Map<string, UtilityPole>;
  spans: PowerSpan[];
  fences: FenceSegment[];
  props: DestructibleProp[];
  trees: FarmTree[];
  crops: CropInstance[];
  pondMeshes: THREE.Mesh[];
  cropMeshes: Partial<Record<CropKind, THREE.InstancedMesh>>;
  cropGlbBatches: Partial<Record<CropKind, InstancedGlbBatch>>;
  ownedGeometries: THREE.BufferGeometry[];
  ownedMaterials: THREE.Material[];
}

const CHUNK_POOL_SIZE = 12;
const MAX_FENCE_SEGMENTS_PER_CHUNK = 48;
const WIRE_SEGMENTS = 10;

const _projScreenMatrix = new THREE.Matrix4();
const _cameraFrustum = new THREE.Frustum();

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _worldA = new THREE.Vector3();
const _worldB = new THREE.Vector3();
const _charColor = new THREE.Color(0x231c2b);

const GRASS_TINTS = [
  // Subtle harmonized pastel multipliers so chunky voxel clusters blend cohesively (zero noisy spots!)
  new THREE.Color('#f8fce8'),
  new THREE.Color('#eef7dc'),
  new THREE.Color('#fdfce2'),
  new THREE.Color('#e7f3d4'),
];

const FLOWER_PALETTE = [
  new THREE.Color('#ef6f6c'),
  new THREE.Color('#f7da56'),
  new THREE.Color('#f27ba8'),
  new THREE.Color('#a78ce2'),
  new THREE.Color('#faf3d8'),
];

function isMobileOrTouchEnv(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    (navigator.maxTouchPoints ?? 0) > 0 ||
    window.innerWidth < 820
  );
}

interface ColoredGeoPart {
  geo: THREE.BufferGeometry;
  color: number;
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

function mergeColoredGeometries(parts: ColoredGeoPart[]): THREE.BufferGeometry {
  const nonIndexedParts: THREE.BufferGeometry[] = [];
  let totalVerts = 0;
  const mat = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const e = new THREE.Euler();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const col = new THREE.Color();

  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    p.set(part.x ?? 0, part.y ?? 0, part.z ?? 0);
    e.set(part.rx ?? 0, part.ry ?? 0, part.rz ?? 0);
    q.setFromEuler(e);
    s.set(part.sx ?? 1, part.sy ?? 1, part.sz ?? 1);
    mat.compose(p, q, s);
    g.applyMatrix4(mat);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    totalVerts += g.getAttribute('position').count;
    nonIndexedParts.push(g);
    part.geo.dispose();
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (let i = 0; i < nonIndexedParts.length; i++) {
    const g = nonIndexedParts[i];
    const posAttr = g.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = g.getAttribute('normal') as THREE.BufferAttribute;
    positions.set(posAttr.array as Float32Array, offset * 3);
    normals.set(normAttr.array as Float32Array, offset * 3);
    col.setHex(parts[i].color);
    for (let v = 0; v < posAttr.count; v++) {
      const idx = (offset + v) * 3;
      colors[idx] = col.r;
      colors[idx + 1] = col.g;
      colors[idx + 2] = col.b;
    }
    offset += posAttr.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return merged;
}

function buildMergedPoleGeometry(isConcrete: boolean, hasTransformer: boolean): THREE.BufferGeometry {
  const height = 8.4;
  const parts: ColoredGeoPart[] = [
    { geo: new THREE.CylinderGeometry(0.16, 0.24, height, 6), color: isConcrete ? 0x9ea29d : 0x7a6855, y: height / 2 },
    { geo: new THREE.CylinderGeometry(0.245, 0.25, 0.26, 6), color: 0xeec43a, y: 0.78 },
    { geo: new THREE.CylinderGeometry(0.245, 0.25, 0.26, 6), color: 0x222026, y: 1.08 },
    { geo: new THREE.CylinderGeometry(0.245, 0.25, 0.26, 6), color: 0xeec43a, y: 1.38 },
    { geo: new THREE.BoxGeometry(0.22, 0.22, 2.25), color: 0x5d4c3d, y: height - 0.65 },
    { geo: new THREE.CylinderGeometry(0.09, 0.11, 0.24, 6), color: 0xe6eae8, y: height - 0.42, z: -0.95 },
    { geo: new THREE.CylinderGeometry(0.09, 0.11, 0.24, 6), color: 0xe6eae8, y: height - 0.42, z: 0 },
    { geo: new THREE.CylinderGeometry(0.09, 0.11, 0.24, 6), color: 0xe6eae8, y: height - 0.42, z: 0.95 },
  ];
  if (hasTransformer) {
    parts.push({
      geo: new THREE.CylinderGeometry(0.36, 0.36, 0.9, 7),
      color: 0x6f7a82,
      x: 0.38,
      y: height - 1.75,
      z: 0.22,
    });
  }
  return mergeColoredGeometries(parts);
}

function hashChunkPrng(seed: number, cx: number, cz: number, salt: number): () => number {
  let s =
    (Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) +
      Math.imul(cx | 0, 374761393) +
      Math.imul(cz | 0, 668265263) +
      Math.imul(salt | 0, 1442695041)) >>>
    0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Modular auto-expanding infinite countryside world powered by:
 * - Deterministic shared-edge road matching & 14 handcrafted set-piece templates (`CHUNK_SIZE = 36`)
 * - Pooled 3x3 chunk streaming with hysteresis & max-1-chunk/frame time-slicing
 * - Lightweight destruction persistence keyed by `"cx,cz"`
 * - Per-chunk fibrous GPU-animated grass & wildflowers sharing a single `192x192` sliding-window `WorldBurnMask`
 * - Chunk-grid spatial partitioning for solid collision and all skill hit detection
 */
export class FarmWorld {
  public readonly root = new THREE.Group();
  public readonly burnMask = new WorldBurnMask((CHUNK_SIZE * 3) / 2);

  private readonly streamController: ChunkStreamController;
  private readonly activeChunks = new Map<string, ActiveChunk>();
  private readonly freeSlots: ChunkSlot[] = [];
  private readonly allSlots: ChunkSlot[] = [];
  private readonly queryChunksScratch: ActiveChunk[] = [];
  private readonly nearbyCollidersScratch: StructureCollider[] = [];

  private readonly isMobile: boolean;
  private readonly grassCapacity: number;
  private readonly flowerCapacity: number;

  private realShadowsEnabled = true;
  private grassDensityScale = 1.0;
  private cameraMode: CameraMode = 'iso';
  private streamRadiusChunks = ISO_STREAM_RADIUS_CHUNKS;
  private lastBeastX = 0;
  private lastBeastZ = 0;
  private hasLastBeastPos = false;
  private disposed = false;

  // Distant fog-receiving horizon pasture skirt (TPP 360° only, prevents any sky gap under far edges)
  private readonly horizonSkirtMesh: THREE.Mesh;
  private readonly horizonSkirtGeo: THREE.CircleGeometry;
  private readonly horizonSkirtMat: THREE.MeshLambertMaterial;

  // Shared immutable GPU resources (NEVER disposed on chunk recycle!)
  private readonly groundBurnUniforms: FarmGroundBurnUniforms;
  private readonly grassUniforms: LushGrassUniforms;
  private readonly grassMat: THREE.Material;
  private readonly flowerMat: THREE.Material;
  private readonly sharedGroundGeo: THREE.PlaneGeometry;
  private readonly grassGeo: THREE.BufferGeometry;
  private readonly flowerGeo: THREE.BufferGeometry;
  private readonly woodFencePostGeo: THREE.BoxGeometry;
  private readonly woodFenceRailGeo: THREE.BoxGeometry;
  private readonly stoneWallGeo: THREE.BoxGeometry;
  private readonly darkWoodMat: THREE.MeshLambertMaterial;
  private readonly woodMat: THREE.MeshLambertMaterial;
  private readonly stoneWallMat: THREE.MeshLambertMaterial;
  private readonly buildingShadowMat: THREE.MeshBasicMaterial;
  private readonly treeShadowGeo: THREE.CircleGeometry;
  private readonly treeShadowMat: THREE.MeshBasicMaterial;
  private readonly treeStumpGeo: THREE.CylinderGeometry;
  private readonly treeStumpMat: THREE.MeshLambertMaterial;
  private readonly rubbleAshMat: THREE.MeshLambertMaterial;
  private readonly rubbleStoneMat: THREE.MeshLambertMaterial;
  private readonly rubbleGlassMat: THREE.MeshLambertMaterial;
  private readonly rubbleBedGeo: THREE.CylinderGeometry;
  private readonly rubbleRockGeo: THREE.DodecahedronGeometry;
  private readonly rubblePlankGeo: THREE.BoxGeometry;
  private readonly rubblePlateGeo: THREE.BoxGeometry;
  private readonly wireMat: THREE.LineBasicMaterial;
  private readonly poleMergedMat: THREE.MeshLambertMaterial;
  private readonly poleGeoConcrete: THREE.BufferGeometry;
  private readonly poleGeoConcreteTrans: THREE.BufferGeometry;
  private readonly poleGeoWood: THREE.BufferGeometry;
  private readonly poleGeoWoodTrans: THREE.BufferGeometry;
  private readonly pondWaterMat: THREE.MeshLambertMaterial;
  private readonly cropFallbackGeos: Record<CropKind, THREE.BufferGeometry>;

  // Shared corrugated textures reused across cloned building materials
  private readonly barnWallTex: THREE.CanvasTexture;
  private readonly roofMetalTex: THREE.CanvasTexture;
  private readonly siloMetalTex: THREE.CanvasTexture;
  private readonly ghFrameTex: THREE.CanvasTexture;

  private readonly assetLibrary = new FarmAssetLibrary();

  constructor(initialSeed = 1337) {
    this.isMobile = isMobileOrTouchEnv();
    this.grassCapacity = this.isMobile ? 320 : MAX_GRASS_TUFTS_PER_CHUNK;
    this.flowerCapacity = this.isMobile ? 55 : 95;
    this.streamController = new ChunkStreamController(initialSeed);

    this.barnWallTex = createCorrugatedMetalTexture('#a83e34', '#862e26', '#612822');
    this.barnWallTex.repeat.set(3, 1);
    this.roofMetalTex = createCorrugatedMetalTexture('#697b86', '#51616c', '#7f5941');
    this.roofMetalTex.repeat.set(4, 2);
    this.siloMetalTex = createCorrugatedMetalTexture('#9aa9b1', '#7d8c95', '#87624c');
    this.siloMetalTex.repeat.set(4, 3);
    this.ghFrameTex = createCorrugatedMetalTexture('#5d7f86', '#4a686e', '#6f5c4e');
    this.ghFrameTex.repeat.set(2, 1);

    // Shared burn uniforms updated in O(1) across all active chunk ground, crop, grass & flower shaders
    this.groundBurnUniforms = {
      uTime: { value: 0 },
      uBurnMask: { value: this.burnMask.texture },
      uBurnMaskOrigin: { value: new THREE.Vector2(0, 0) },
      uBurnMaskSize: { value: this.burnMask.maskSize },
    };

    const { material: grassMat, uniforms: grassUniforms } = createLushGrassMaterial(
      this.burnMask.texture,
      this.burnMask.maskSize,
    );
    this.grassUniforms = grassUniforms;
    this.grassMat = grassMat;
    this.flowerMat = createLushWildflowerMaterial(grassUniforms);

    this.sharedGroundGeo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE);
    this.sharedGroundGeo.rotateX(-Math.PI / 2);

    this.horizonSkirtGeo = new THREE.CircleGeometry(340, 32);
    this.horizonSkirtGeo.rotateX(-Math.PI / 2);
    this.horizonSkirtMat = new THREE.MeshLambertMaterial({ color: 0x74a341, fog: true });
    this.horizonSkirtMesh = new THREE.Mesh(this.horizonSkirtGeo, this.horizonSkirtMat);
    this.horizonSkirtMesh.position.set(0, -0.15, 0);
    this.horizonSkirtMesh.castShadow = false;
    this.horizonSkirtMesh.receiveShadow = false;
    this.horizonSkirtMesh.visible = false;
    this.horizonSkirtMesh.frustumCulled = false;
    this.root.add(this.horizonSkirtMesh);

    this.grassGeo = this.buildGrassTuftGeometry();
    this.flowerGeo = this.buildWildflowerClusterGeometry();

    this.woodFencePostGeo = new THREE.BoxGeometry(0.18, 1.22, 0.18);
    this.woodFenceRailGeo = new THREE.BoxGeometry(0.11, 0.15, 1.0);
    this.stoneWallGeo = new THREE.BoxGeometry(0.62, 0.92, 1.0);
    this.darkWoodMat = new THREE.MeshLambertMaterial({ color: 0x7b5a38 });
    this.woodMat = new THREE.MeshLambertMaterial({ color: 0xa27b50 });
    this.stoneWallMat = new THREE.MeshLambertMaterial({ color: 0xa8a397 });

    this.buildingShadowMat = new THREE.MeshBasicMaterial({
      color: 0x1e2518,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.treeShadowGeo = new THREE.CircleGeometry(2.15, 12);
    this.treeShadowGeo.rotateX(-Math.PI / 2);
    this.treeShadowMat = new THREE.MeshBasicMaterial({
      color: 0x202b18,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.treeStumpGeo = new THREE.CylinderGeometry(0.32, 0.56, 0.68, 7);
    this.treeStumpGeo.translate(0, 0.34, 0);
    const stumpPos = this.treeStumpGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < stumpPos.count; i++) {
      if (stumpPos.getY(i) > 0.5) {
        stumpPos.setY(i, stumpPos.getY(i) + Math.sin(i * 4.3) * 0.14);
      }
    }
    this.treeStumpGeo.computeVertexNormals();
    this.treeStumpMat = new THREE.MeshLambertMaterial({ color: 0x201928 });
    applyWorldBurnToTreeMaterial(this.treeStumpMat, this.groundBurnUniforms);
    this.rubbleAshMat = new THREE.MeshLambertMaterial({ color: 0x26202c });
    this.rubbleStoneMat = new THREE.MeshLambertMaterial({ color: 0x4b474f });
    this.rubbleGlassMat = new THREE.MeshLambertMaterial({
      color: 0x99d6dc,
      transparent: true,
      opacity: 0.78,
    });
    this.rubbleBedGeo = new THREE.CylinderGeometry(0.92, 1.04, 0.12, 9);
    this.rubbleRockGeo = new THREE.DodecahedronGeometry(0.36, 0);
    this.rubblePlankGeo = new THREE.BoxGeometry(1.15, 0.12, 0.36);
    this.rubblePlateGeo = new THREE.BoxGeometry(0.95, 0.08, 0.62);

    this.wireMat = new THREE.LineBasicMaterial({ color: 0x16141d });
    this.poleMergedMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.poleGeoConcrete = buildMergedPoleGeometry(true, false);
    this.poleGeoConcreteTrans = buildMergedPoleGeometry(true, true);
    this.poleGeoWood = buildMergedPoleGeometry(false, false);
    this.poleGeoWoodTrans = buildMergedPoleGeometry(false, true);

    this.pondWaterMat = new THREE.MeshLambertMaterial({
      color: 0x72c5cc,
      transparent: true,
      opacity: 0.72,
    });

    const riceGeo = new THREE.ConeGeometry(0.45, 1.25, 5);
    riceGeo.translate(0, 0.62, 0);
    const wheatGeo = new THREE.ConeGeometry(0.42, 1.35, 5);
    wheatGeo.translate(0, 0.65, 0);
    const cornGeo = new THREE.CylinderGeometry(0.22, 0.36, 1.9, 6);
    cornGeo.translate(0, 0.95, 0);
    const cabbageGeo = new THREE.DodecahedronGeometry(0.56, 0);
    cabbageGeo.scale(1.12, 0.82, 1.12);
    cabbageGeo.translate(0, 0.36, 0);
    this.cropFallbackGeos = {
      rice: riceGeo,
      wheat: wheatGeo,
      corn: cornGeo,
      cabbage: cabbageGeo,
    };

    // Allocate reusable chunk GPU pool (12 slots -> zero GC on streaming!)
    for (let i = 0; i < CHUNK_POOL_SIZE; i++) {
      const slot = this.createChunkSlot(i);
      this.allSlots.push(slot);
      this.freeSlots.push(slot);
      this.root.add(slot.slotRoot);
    }

    // Begin caching all 23 .glb farm models immediately so frontier chunks stream instantaneously
    this.assetLibrary.preloadAllAssets();

    // Synchronously build initial 3x3 grid around (0, 0) (`starter_homestead` first!)
    const initialCoords = this.streamController.initImmediate(0, 0);
    for (const c of initialCoords) {
      this.loadChunk(c.cx, c.cz);
    }
  }

  /** Infinite world: returns 0 so HUD cleanly displays `Structures N` without a fixed denominator. */
  public getTotalBuildingCount(): number {
    return 0;
  }

  public getWorldSeed(): number {
    return this.streamController.worldSeed;
  }

  public getActiveChunkCount(): number {
    return this.activeChunks.size;
  }

  public setRealShadowsEnabled(enabled: boolean): void {
    this.realShadowsEnabled = enabled;
    for (const chunk of this.activeChunks.values()) {
      chunk.currentLod = -1;
      for (const t of chunk.trees) {
        t.blobShadow.visible = !enabled && !t.destroyed;
      }
    }
  }

  public setGrassPartingRadius(radius: number): void {
    this.grassUniforms.uBeastRadius.value = radius;
  }

  public setGrassDensity(scale: number): void {
    this.grassDensityScale = Math.max(0.1, Math.min(1, scale));
    for (const chunk of this.activeChunks.values()) {
      this.applyChunkGrassDensity(chunk, chunk.lastDist);
    }
  }

  public setViewConfig(cameraMode: CameraMode, tppRadiusChunks: number): void {
    this.cameraMode = cameraMode;
    const nextRadius = cameraMode === 'tpp' ? tppRadiusChunks : ISO_STREAM_RADIUS_CHUNKS;
    this.streamRadiusChunks = nextRadius;
    this.streamController.setStreamingRadius(nextRadius);
    this.horizonSkirtMesh.visible = cameraMode === 'tpp';
    // Force LOD/shadow flags to refresh cleanly on the next visibility pass
    for (const chunk of this.activeChunks.values()) {
      chunk.currentLod = -1;
    }
  }

  public getActiveWorldRadius(): number {
    return this.streamRadiusChunks * CHUNK_SIZE;
  }

  private applyChunkGrassDensity(chunk: ActiveChunk, distWorld: number): void {
    const slot = chunk.slot;
    // Aggressive 3-ring grass LOD: Near (<1.0 chunk) = 100%, Mid (1.0-1.8) = 40% (-60%), Far (>1.8) = hidden!
    const grassLodFactor =
      this.cameraMode === 'iso'
        ? distWorld <= CHUNK_SIZE * 1.6
          ? 1.0
          : 0.4
        : computeGrassLodFactor(distWorld);
    if (grassLodFactor <= 0) {
      slot.grassMesh.visible = false;
      slot.flowerMesh.visible = false;
      return;
    }
    const gCount = Math.max(
      0,
      Math.round(slot.grassMaxCount * this.grassDensityScale * grassLodFactor),
    );
    slot.grassMesh.count = gCount;
    slot.grassMesh.visible = gCount > 0;
    if (grassLodFactor < 0.99) {
      slot.flowerMesh.visible = false;
    } else {
      const fCount = Math.max(0, Math.round(slot.flowerMaxCount * this.grassDensityScale));
      slot.flowerMesh.count = fCount;
      slot.flowerMesh.visible = fCount > 0;
    }
  }

  private setGroupCastShadow(group: THREE.Group, enabled: boolean): void {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (
        mesh.isMesh &&
        mesh.material !== this.buildingShadowMat &&
        mesh.material !== this.treeShadowMat &&
        mesh.material !== this.pondWaterMat
      ) {
        mesh.castShadow = enabled;
      }
    });
  }

  /**
   * True camera view-frustum culling (`THREE.Frustum`) + 3-ring distance LOD:
   * - Out-of-view chunks consume ZERO draw calls (`slotRoot.visible = false`), except adjacent
   *   behind-camera landmark casters within `1.15 * CHUNK_SIZE` so their shadows stay intact.
   * - Near (`<= 1.25 * CHUNK_SIZE` or ISO): full grass/wildflowers/clutter/shadows.
   * - Mid (`1.25–2.1 * CHUNK_SIZE`): 35% grass, no wildflowers, no small detail castShadow.
   * - Far (`> 2.1 * CHUNK_SIZE`, TPP only): terrain + roads + landmark silhouettes ONLY.
   */
  public updateVisibilityAndLod(
    camera: THREE.Camera,
    focusX: number,
    focusZ: number,
    shadowCenterX = focusX,
    shadowCenterZ = focusZ,
    shadowHalf = 28,
  ): void {
    camera.updateMatrixWorld();
    _projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _cameraFrustum.setFromProjectionMatrix(_projScreenMatrix);

    const shadowPad = shadowHalf + 6.0;

    for (const chunk of this.activeChunks.values()) {
      const slot = chunk.slot;
      const inFrustum = _cameraFrustum.intersectsBox(slot.bounds);
      const dist = Math.hypot(chunk.bp.centerX - focusX, chunk.bp.centerZ - focusZ);
      chunk.lastDist = dist;

      const inShadowRange =
        slot.bounds.max.x >= shadowCenterX - shadowPad &&
        slot.bounds.min.x <= shadowCenterX + shadowPad &&
        slot.bounds.max.z >= shadowCenterZ - shadowPad &&
        slot.bounds.min.z <= shadowCenterZ + shadowPad;

      if (!inFrustum) {
        if (this.realShadowsEnabled && inShadowRange) {
          // Keep nearby behind-camera landmark silhouette visible strictly for shadow continuity
          slot.slotRoot.visible = true;
          slot.landmarkGroup.visible = true;
          slot.groundMesh.visible = false;
          slot.grassMesh.visible = false;
          slot.flowerMesh.visible = false;
          slot.cropGroup.visible = false;
          slot.detailGroup.visible = false;
          slot.woodFencePostMesh.visible = false;
          slot.woodFenceRailMesh.visible = false;
          slot.stoneWallMesh.visible = false;
          if (!chunk.lastShadowActive) {
            chunk.lastShadowActive = true;
            this.setGroupCastShadow(slot.landmarkGroup, true);
          }
        } else {
          slot.slotRoot.visible = false;
          chunk.lastShadowActive = false;
        }
        continue;
      }

      slot.slotRoot.visible = true;
      slot.groundMesh.visible = true;
      slot.landmarkGroup.visible = true;

      const lod = computeChunkLodBand(dist, this.cameraMode);
      const hasWoodFences = slot.woodFencePostMesh.count > 0;
      const hasStoneWalls = slot.stoneWallMesh.count > 0;

      if (lod === 2) {
        slot.cropGroup.visible = false;
        slot.detailGroup.visible = false;
        slot.woodFencePostMesh.visible = false;
        slot.woodFenceRailMesh.visible = false;
        slot.stoneWallMesh.visible = false;
      } else {
        slot.cropGroup.visible = true;
        slot.detailGroup.visible = true;
        slot.woodFencePostMesh.visible = hasWoodFences;
        slot.woodFenceRailMesh.visible = hasWoodFences;
        slot.stoneWallMesh.visible = hasStoneWalls;
      }

      this.applyChunkGrassDensity(chunk, dist);

      if (lod !== chunk.currentLod || inShadowRange !== chunk.lastShadowActive) {
        chunk.currentLod = lod;
        chunk.lastShadowActive = inShadowRange;
        const landmarkShadows = this.realShadowsEnabled && lod < 2 && inShadowRange;
        const detailShadows = this.realShadowsEnabled && lod === 0 && inShadowRange;
        this.setGroupCastShadow(slot.landmarkGroup, landmarkShadows);
        this.setGroupCastShadow(slot.detailGroup, detailShadows);
        slot.woodFencePostMesh.castShadow = detailShadows;
        slot.woodFenceRailMesh.castShadow = detailShadows;
        slot.stoneWallMesh.castShadow = detailShadows;
      }
    }
  }

  private getOverlappingChunks(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
  ): ActiveChunk[] {
    this.queryChunksScratch.length = 0;
    const cx0 = worldToChunkCoord(minX);
    const cx1 = worldToChunkCoord(maxX);
    const cz0 = worldToChunkCoord(minZ);
    const cz1 = worldToChunkCoord(maxZ);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const chunk = this.activeChunks.get(`${cx},${cz}`);
        if (chunk) {
          this.queryChunksScratch.push(chunk);
        }
      }
    }
    return this.queryChunksScratch;
  }

  /**
   * Zero-allocation spatial collision query returning ONLY solid intact buildings
   * from active chunks overlapping `(x ± radius, z ± radius)`.
   */
  public getNearbyBuildingColliders(x: number, z: number, radius = 14): StructureCollider[] {
    this.nearbyCollidersScratch.length = 0;
    const chunks = this.getOverlappingChunks(x - radius, x + radius, z - radius, z + radius);
    for (let i = 0; i < chunks.length; i++) {
      const buildings = chunks[i].buildings;
      for (let j = 0; j < buildings.length; j++) {
        const b = buildings[j];
        if (b.solid) {
          this.nearbyCollidersScratch.push(b);
        }
      }
    }
    return this.nearbyCollidersScratch;
  }

  private createChunkSlot(id: number): ChunkSlot {
    const slotRoot = new THREE.Group();
    slotRoot.visible = false;

    const landmarkGroup = new THREE.Group();
    slotRoot.add(landmarkGroup);

    const cropGroup = new THREE.Group();
    slotRoot.add(cropGroup);

    const detailGroup = new THREE.Group();
    slotRoot.add(detailGroup);

    const bounds = new THREE.Box3();

    const groundCanvas = document.createElement('canvas');
    groundCanvas.width = CHUNK_GROUND_TEX_RES;
    groundCanvas.height = CHUNK_GROUND_TEX_RES;
    const groundTex = new THREE.CanvasTexture(groundCanvas);
    groundTex.colorSpace = THREE.SRGBColorSpace;
    groundTex.magFilter = THREE.NearestFilter;
    groundTex.minFilter = THREE.LinearMipmapLinearFilter;

    const { material: groundMat } = createFarmGroundMaterial(
      groundTex,
      this.burnMask.texture,
      this.burnMask.maskSize,
      this.groundBurnUniforms,
    );
    const groundMesh = new THREE.Mesh(this.sharedGroundGeo, groundMat);
    groundMesh.receiveShadow = true;
    groundMesh.position.y = 0;
    groundMesh.matrixAutoUpdate = false;
    groundMesh.updateMatrix();
    slotRoot.add(groundMesh);

    const grassMesh = new THREE.InstancedMesh(this.grassGeo, this.grassMat, this.grassCapacity);
    grassMesh.count = 0;
    grassMesh.visible = false;
    grassMesh.castShadow = false;
    grassMesh.receiveShadow = true;
    grassMesh.frustumCulled = true;
    grassMesh.matrixAutoUpdate = false;
    grassMesh.updateMatrix();
    slotRoot.add(grassMesh);

    const flowerMesh = new THREE.InstancedMesh(this.flowerGeo, this.flowerMat, this.flowerCapacity);
    flowerMesh.count = 0;
    flowerMesh.visible = false;
    flowerMesh.castShadow = false;
    flowerMesh.receiveShadow = true;
    flowerMesh.frustumCulled = true;
    flowerMesh.matrixAutoUpdate = false;
    flowerMesh.updateMatrix();
    slotRoot.add(flowerMesh);

    const woodFencePostMesh = new THREE.InstancedMesh(
      this.woodFencePostGeo,
      this.darkWoodMat,
      MAX_FENCE_SEGMENTS_PER_CHUNK * 2,
    );
    woodFencePostMesh.count = 0;
    woodFencePostMesh.castShadow = true;
    woodFencePostMesh.frustumCulled = true;
    woodFencePostMesh.matrixAutoUpdate = false;
    woodFencePostMesh.updateMatrix();
    slotRoot.add(woodFencePostMesh);

    const woodFenceRailMesh = new THREE.InstancedMesh(
      this.woodFenceRailGeo,
      this.woodMat,
      MAX_FENCE_SEGMENTS_PER_CHUNK * 2,
    );
    woodFenceRailMesh.count = 0;
    woodFenceRailMesh.castShadow = true;
    woodFenceRailMesh.frustumCulled = true;
    woodFenceRailMesh.matrixAutoUpdate = false;
    woodFenceRailMesh.updateMatrix();
    slotRoot.add(woodFenceRailMesh);

    const stoneWallMesh = new THREE.InstancedMesh(
      this.stoneWallGeo,
      this.stoneWallMat,
      MAX_FENCE_SEGMENTS_PER_CHUNK,
    );
    stoneWallMesh.count = 0;
    stoneWallMesh.castShadow = true;
    stoneWallMesh.receiveShadow = true;
    stoneWallMesh.frustumCulled = true;
    stoneWallMesh.matrixAutoUpdate = false;
    stoneWallMesh.updateMatrix();
    slotRoot.add(stoneWallMesh);

    return {
      id,
      generation: 0,
      bounds,
      slotRoot,
      landmarkGroup,
      cropGroup,
      detailGroup,
      groundCanvas,
      groundTex,
      groundMat,
      groundMesh,
      grassMesh,
      grassMaxCount: 0,
      flowerMesh,
      flowerMaxCount: 0,
      woodFencePostMesh,
      woodFenceRailMesh,
      stoneWallMesh,
    };
  }

  private unloadChunk(key: string): void {
    const chunk = this.activeChunks.get(key);
    if (!chunk) return;
    this.activeChunks.delete(key);

    const slot = chunk.slot;
    slot.generation++; // Cancel any in-flight async .glb swaps belonging to this chunk!

    // Dispose ONLY chunk-unique GPU resources (never shared pool geometries/materials!)
    for (const b of chunk.buildings) {
      for (const entry of b.tintableMaterials) entry.mat.dispose();
      for (const m of b.ownedMaterials) m.dispose();
    }
    for (const batch of Object.values(chunk.cropGlbBatches)) {
      batch?.dispose();
    }
    for (const geo of chunk.ownedGeometries) geo.dispose();
    for (const mat of chunk.ownedMaterials) mat.dispose();

    slot.landmarkGroup.clear();
    slot.landmarkGroup.scale.set(1, 1, 1);
    slot.cropGroup.clear();
    slot.detailGroup.clear();
    slot.grassMesh.count = 0;
    slot.grassMesh.visible = false;
    slot.flowerMesh.count = 0;
    slot.flowerMesh.visible = false;
    slot.grassMaxCount = 0;
    slot.flowerMaxCount = 0;
    slot.woodFencePostMesh.count = 0;
    slot.woodFenceRailMesh.count = 0;
    slot.stoneWallMesh.count = 0;
    slot.slotRoot.visible = false;

    this.freeSlots.push(slot);
  }

  private bakeChunkFuelAndBoosts(chunk: ActiveChunk): void {
    this.burnMask.bakeChunkRegion(chunk.cx, chunk.cz, (wx, wz) =>
      sampleChunkFuel(chunk.bp, wx, wz),
    );
    for (const tree of chunk.trees) {
      this.burnMask.boostFuelSpot(tree.x, tree.z, 2.2, 0.94);
    }
    for (const pole of chunk.poles) {
      this.burnMask.boostFuelSpot(pole.x, pole.z, 1.5, 0.92);
    }
    for (const fence of chunk.fences) {
      this.burnMask.boostFuelSpot(fence.x, fence.z, 1.4, 0.9);
    }
  }

  private loadChunk(cx: number, cz: number, isFrontier = false): void {
    const key = `${cx},${cz}`;
    if (this.activeChunks.has(key)) return;

    const slot = this.freeSlots.pop() ?? this.createChunkSlot(this.allSlots.length);
    if (!this.allSlots.includes(slot)) {
      this.allSlots.push(slot);
      this.root.add(slot.slotRoot);
    }

    const gen = ++slot.generation;
    const bp = generateChunkBlueprint(this.streamController.worldSeed, cx, cz);
    const saved = this.streamController.getDestructionState(key);

    const smoothReveal = isFrontier && this.cameraMode === 'tpp';
    const chunk: ActiveChunk = {
      key,
      cx,
      cz,
      slot,
      bp,
      currentLod: -1,
      lastShadowActive: false,
      lastDist: 0,
      revealTimer: smoothReveal ? 0 : 0.25,
      revealDuration: 0.25,
      buildings: [],
      poles: [],
      poleMap: new Map(),
      spans: [],
      fences: [],
      props: [],
      trees: [],
      crops: [],
      pondMeshes: [],
      cropMeshes: {},
      cropGlbBatches: {},
      ownedGeometries: [],
      ownedMaterials: [],
    };

    // Precompute padded world-space frustum Box3 (tall ceiling for windmills/trees, +2u XZ margin)
    slot.bounds.min.set(bp.centerX - CHUNK_HALF - 2.0, -2.0, bp.centerZ - CHUNK_HALF - 2.0);
    slot.bounds.max.set(bp.centerX + CHUNK_HALF + 2.0, 26.0, bp.centerZ + CHUNK_HALF + 2.0);

    // Assign accurate world-space bounding spheres to fence InstancedMeshes for tight frustum culling
    const fenceSphere = new THREE.Sphere(
      new THREE.Vector3(bp.centerX, 1.0, bp.centerZ),
      Math.hypot(CHUNK_HALF + 2.0, CHUNK_HALF + 2.0, 2.5),
    );
    slot.woodFencePostMesh.boundingSphere = fenceSphere.clone();
    slot.woodFenceRailMesh.boundingSphere = fenceSphere.clone();
    slot.stoneWallMesh.boundingSphere = fenceSphere;

    // Position ground mesh at chunk center (world coordinates keep instanced/dynamic meshes exact!)
    slot.groundMesh.position.set(bp.centerX, 0, bp.centerZ);
    slot.groundMesh.updateMatrix();
    paintChunkGroundCanvas(slot.groundCanvas, bp);
    slot.groundTex.needsUpdate = true;
    slot.landmarkGroup.scale.set(1, smoothReveal ? 0.01 : 1, 1);
    slot.slotRoot.visible = true;

    // 1. Ponds & reeds (all 5 reed clusters per pond merged into ONE vertex-colored draw call!)
    for (const pond of bp.ponds) {
      const waterGeo = new THREE.CircleGeometry(pond.rx, 18);
      waterGeo.rotateX(-Math.PI / 2);
      waterGeo.scale(1.0, 1.0, pond.rz / Math.max(0.1, pond.rx));
      chunk.ownedGeometries.push(waterGeo);
      const waterMesh = new THREE.Mesh(waterGeo, this.pondWaterMat);
      waterMesh.position.set(pond.x, 0.05, pond.z);
      slot.landmarkGroup.add(waterMesh);
      chunk.pondMeshes.push(waterMesh);

      const reedParts: ColoredGeoPart[] = [];
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2 + 0.4;
        const rx = pond.x + Math.cos(ang) * (pond.rx * 0.94);
        const rz = pond.z + Math.sin(ang) * (pond.rz * 0.94);
        for (let j = 0; j < 3; j++) {
          const ox = rx + (j - 1) * 0.2;
          const oz = rz + (((j * 3) % 2) - 0.5) * 0.2;
          reedParts.push({
            geo: new THREE.CylinderGeometry(0.04, 0.06, 1.1 + (j % 2) * 0.25, 5),
            color: 0x5c8b38,
            x: ox,
            y: 0.55,
            z: oz,
          });
          if (j === 1) {
            reedParts.push({
              geo: new THREE.CylinderGeometry(0.07, 0.07, 0.26, 5),
              color: 0x6b472b,
              x: ox,
              y: 1.02,
              z: oz,
            });
          }
        }
      }
      const mergedReedsGeo = mergeColoredGeometries(reedParts);
      chunk.ownedGeometries.push(mergedReedsGeo);
      const reedsMesh = new THREE.Mesh(mergedReedsGeo, this.poleMergedMat);
      reedsMesh.castShadow = false;
      reedsMesh.receiveShadow = true;
      reedsMesh.updateMatrix();
      reedsMesh.matrixAutoUpdate = false;
      slot.detailGroup.add(reedsMesh);
    }

    // 2. Tier 2 & Tier 3 Destructible Buildings (+ apply saved destruction state!)
    for (const def of bp.buildings) {
      const b = this.buildChunkBuilding(chunk, def);
      const savedHp = saved?.buildingHp.get(b.localId);
      if (savedHp !== undefined) {
        if (savedHp <= 0) {
          b.hp = 0;
          b.solid = false;
          b.collapsed = true;
          b.collapsing = false;
          b.pivot.visible = false;
          this.ensureBuildingRubbleBuilt(b);
          b.rubbleGroup.visible = true;
          b.rubbleGroup.scale.set(1, 1, 1);
        } else if (savedHp < b.maxHp) {
          b.hp = savedHp;
          const dmgRatio = 1 - b.hp / b.maxHp;
          for (const entry of b.tintableMaterials) {
            entry.mat.color.copy(entry.baseColor).lerp(_charColor, dmgRatio * 0.44);
          }
        }
      }
      if (b.assetSwap && !b.collapsed && !this.assetLibrary.getCachedAsset(b.assetSwap.key)) {
        this.scheduleBuildingGlbSwap(chunk, b, gen);
      }
    }

    // 3. Utility Poles & Power Lines
    this.buildChunkPolesAndLines(chunk, saved);

    // 4. Instanced Wooden Fences & Stone Walls
    this.buildChunkFences(chunk, saved);

    // 5. Instanced 3D Crops (rice, wheat, corn, cabbage)
    this.buildChunkCrops(chunk, saved, gen);

    // 6. Interactive Farm & Orchard Trees
    this.buildChunkTrees(chunk, saved, gen);

    // 7. Tier 1 Destructible Props
    this.buildChunkProps(chunk, saved, gen);

    // 8. Per-chunk fibrous GPU grass & wildflowers masked strictly off roads/crops/ponds/buildings
    this.populateChunkGrassAndFlowers(chunk);

    // 9. Bake sliding-window burn mask fuel region strictly for this chunk if inside active 3x3 burn window
    this.bakeChunkFuelAndBoosts(chunk);

    this.activeChunks.set(key, chunk);
  }

  private buildChunkBuilding(
    chunk: ActiveChunk,
    def: ResolvedBuilding,
  ): DestructibleBuilding {
    const group = new THREE.Group();
    group.position.set(def.x, 0, def.z);
    chunk.slot.landmarkGroup.add(group);

    const pivot = new THREE.Group();
    pivot.rotation.y = def.yaw;
    group.add(pivot);

    const shadowGeo = new THREE.PlaneGeometry(def.halfW * 2.15, def.halfD * 2.15);
    chunk.ownedGeometries.push(shadowGeo);
    const shadow = new THREE.Mesh(shadowGeo, this.buildingShadowMat);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0.35, 0.02, 0.35);
    pivot.add(shadow);

    const visualGroup = new THREE.Group();
    pivot.add(visualGroup);

    const tintableMaterials: TintableMaterialEntry[] = [];
    const ownedMaterials: THREE.Material[] = [];
    const makeMat = (params: THREE.MeshLambertMaterialParameters) => {
      const mat = new THREE.MeshLambertMaterial(params);
      tintableMaterials.push({ mat, baseColor: mat.color.clone() });
      return mat;
    };
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      chunk.ownedGeometries.push(g);
      return g;
    };

    let material: StructureMaterial = 'wood';
    let collapseStyle: StructureCollapseStyle = 'cave_in';
    let debrisColors: number[] = [0x9b734b, 0x6e4e31];
    let assetSwap: { key: FarmAssetKey; fit: FitAssetOptions } | undefined;
    let windmillBlades: THREE.Group | undefined;

    switch (def.kind) {
      case 'barn':
        material = 'wood';
        debrisColors = [0xa83e34, 0x697b86, 0xefe7d5, 0x5c3e2a];
        assetSwap = {
          key: 'barn',
          fit: { targetW: 12.6, targetH: 8.4, targetD: 8.2, fitMode: 'footprint', brightnessLift: 1.16 },
        };
        break;
      case 'silo':
      case 'silo_house': {
        const isHouse = def.kind === 'silo_house';
        material = 'metal';
        collapseStyle = 'topple';
        debrisColors = [0xa6b5bd, 0x7c8c95, 0x455159, 0xc7d2d8];
        const r = isHouse ? 1.8 : 2.05;
        const h = isHouse ? 6.4 : 7.6;
        assetSwap = {
          key: isHouse ? 'silo_house' : 'silo',
          fit: { targetW: r * 2.15, targetH: h + 1.8, targetD: r * 2.05, fitMode: 'uniform', isMetal: true, brightnessLift: 1.14 },
        };
        break;
      }
      case 'windmill':
        material = 'wood';
        collapseStyle = 'topple';
        debrisColors = [0xa67c52, 0x7c5838, 0xf2ead5, 0x5c6d75];
        assetSwap = {
          key: 'windmill',
          fit: { targetW: 5.4, targetH: 10.6, targetD: 5.2, fitMode: 'uniform', brightnessLift: 1.14 },
        };
        break;
      case 'water_tower':
        material = 'wood';
        collapseStyle = 'topple';
        debrisColors = [0x8c6340, 0x65452a, 0x6e808a, 0x94bfd4];
        assetSwap = {
          key: 'water_tower',
          fit: { targetW: 4.4, targetH: 8.8, targetD: 4.4, fitMode: 'uniform', isMetal: true, brightnessLift: 1.06 },
        };
        break;
      case 'tractor_red':
      case 'tractor_blue': {
        const isBlue = def.kind === 'tractor_blue';
        const bodyHex = isBlue ? 0x3b869e : 0xd84c20;
        material = 'metal';
        debrisColors = [bodyHex, 0x3b3f45, 0x9ec4d6, 0xd9cbb3];
        assetSwap = {
          key: 'tractor',
          fit: {
            targetW: 3.5,
            targetH: 3.3,
            targetD: 4.1,
            fitMode: 'uniform',
            isMetal: true,
            tintHex: isBlue ? 0x9ad8eb : undefined,
            brightnessLift: 1.06,
          },
        };
        break;
      }
      case 'hay_trailer':
        material = 'wood';
        debrisColors = [0xdcb452, 0x9b7044, 0x3b4047, 0xe8c96e];
        break;
      case 'greenhouse':
        material = 'glass';
        debrisColors = [0xc5eef2, 0x9dd8e2, 0x5c7f85, 0xe8f9fb];
        break;
      case 'garden_shed':
        material = 'wood';
        debrisColors = [0xd9d2b8, 0x5c807c, 0x8a6440, 0xf28bb0];
        assetSwap = {
          key: 'garden_shed',
          fit: { targetW: 4.7, targetH: 3.6, targetD: 3.9, fitMode: 'uniform', brightnessLift: 1.0 },
        };
        break;
      case 'open_barn':
        material = 'wood';
        debrisColors = [0x9c734b, 0x6a7a82, 0x765334, 0xd8b159];
        assetSwap = {
          key: 'open_barn',
          fit: { targetW: 4.8, targetH: 4.1, targetD: 4.1, fitMode: 'footprint', brightnessLift: 1.15 },
        };
        break;
      case 'farmhouse':
        material = 'wood';
        debrisColors = [0xebe0c7, 0xc86b4c, 0x8a613f, 0xf7e396];
        assetSwap = {
          key: 'farmhouse',
          fit: { targetW: 9.0, targetH: 7.0, targetD: 7.1, fitMode: 'uniform', brightnessLift: 1.0 },
        };
        break;
      case 'farm_stand':
        material = 'wood';
        debrisColors = [0xa67a4b, 0xd8574b, 0xf6edd9, 0x7cb342];
        assetSwap = {
          key: 'farm_stand',
          fit: { targetW: 4.3, targetH: 3.4, targetD: 3.1, fitMode: 'footprint', brightnessLift: 1.24 },
        };
        break;
      case 'pickup_truck':
        material = 'metal';
        debrisColors = [0x589aa6, 0x3f7882, 0x9c7249, 0xa8d4e0];
        assetSwap = {
          key: 'pickup_truck',
          fit: { targetW: 4.6, targetH: 2.5, targetD: 2.9, fitMode: 'uniform', yawOffset: Math.PI / 2, isMetal: true, brightnessLift: 1.04 },
        };
        break;
    }

    // Synchronous cached .glb mounting skips creating throwaway fallback meshes/materials entirely!
    const cachedTemplate = assetSwap ? this.assetLibrary.getCachedAsset(assetSwap.key) : null;
    if (cachedTemplate && assetSwap) {
      const fitted = this.assetLibrary.instantiateFitted(cachedTemplate, assetSwap.fit);
      visualGroup.add(fitted.group);
      tintableMaterials.push(...fitted.tintableMaterials);
    } else switch (def.kind) {
      case 'barn': {
        const wallMat = makeMat({ map: this.barnWallTex, color: 0xffffff });
        const roofMat = makeMat({ map: this.roofMetalTex, color: 0xffffff });
        const trimMat = makeMat({ color: 0xf0e8d6 });
        const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(12.2, 5.2, 7.8)), wallMat);
        body.position.y = 2.6;
        body.castShadow = true;
        body.receiveShadow = true;
        visualGroup.add(body);
        const roof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(7.2, 3.2, 4)), roofMat);
        roof.rotation.y = Math.PI / 4;
        roof.scale.set(1.3, 1.0, 0.85);
        roof.position.y = 6.7;
        roof.castShadow = true;
        visualGroup.add(roof);
        const door = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(3.8, 3.6, 0.25)), trimMat);
        door.position.set(0, 1.8, 3.92);
        visualGroup.add(door);
        break;
      }
      case 'silo':
      case 'silo_house': {
        const isHouse = def.kind === 'silo_house';
        const r = isHouse ? 1.8 : 2.05;
        const h = isHouse ? 6.4 : 7.6;
        const siloMat = makeMat({ map: this.siloMetalTex, color: 0xffffff });
        const roofMat = makeMat({ map: this.roofMetalTex, color: 0xc2cfd6 });
        const cyl = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(r, r + 0.05, h, 10)), siloMat);
        cyl.position.y = h * 0.5;
        cyl.castShadow = true;
        visualGroup.add(cyl);
        const dome = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(r + 0.18, 1.65, 10)), roofMat);
        dome.position.y = h + 0.8;
        dome.castShadow = true;
        visualGroup.add(dome);
        break;
      }
      case 'windmill': {
        const stoneMat = makeMat({ color: 0x8f8b83 });
        const timberMat = makeMat({ color: 0x9b7049 });
        const capMat = makeMat({ color: 0x5d727b });
        const sailMat = makeMat({ color: 0xf5eedb });
        const base = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.1, 2.45, 2.3, 8)), stoneMat);
        base.position.y = 1.15;
        base.castShadow = true;
        visualGroup.add(base);
        const tower = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.35, 2.1, 6.2, 8)), timberMat);
        tower.position.y = 5.3;
        tower.castShadow = true;
        visualGroup.add(tower);
        const cap = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(1.7, 2.1, 8)), capMat);
        cap.position.y = 9.4;
        cap.castShadow = true;
        visualGroup.add(cap);
        windmillBlades = new THREE.Group();
        windmillBlades.position.set(0, 8.2, 1.65);
        visualGroup.add(windmillBlades);
        for (let i = 0; i < 4; i++) {
          const arm = new THREE.Group();
          arm.rotation.z = (i * Math.PI) / 2;
          const cloth = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.85, 3.0, 0.08)), sailMat);
          cloth.position.set(0.45, 2.1, 0);
          arm.add(cloth);
          windmillBlades.add(arm);
        }
        break;
      }
      case 'water_tower': {
        const legMat = makeMat({ color: 0x704e32 });
        const barrelMat = makeMat({ color: 0x9c724c });
        const roofMat = makeMat({ color: 0x60747d });
        for (const [lx, lz] of [[-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2], [1.2, 1.2]]) {
          const leg = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 4.4, 0.26)), legMat);
          leg.position.set(lx, 2.2, lz);
          leg.castShadow = true;
          visualGroup.add(leg);
        }
        const tank = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.65, 1.72, 2.7, 10)), barrelMat);
        tank.position.y = 5.8;
        tank.castShadow = true;
        visualGroup.add(tank);
        const cap = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(2.0, 1.4, 10)), roofMat);
        cap.position.y = 7.8;
        cap.castShadow = true;
        visualGroup.add(cap);
        break;
      }
      case 'tractor_red':
      case 'tractor_blue': {
        const isBlue = def.kind === 'tractor_blue';
        const bodyHex = isBlue ? 0x3b869e : 0xd84c20;
        const darkHex = isBlue ? 0x2b6478 : 0xa83614;
        const bodyMat = makeMat({ color: bodyHex });
        const darkMat = makeMat({ color: darkHex });
        const tireMat = makeMat({ color: 0x26262a });
        const hood = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.5, 1.15, 2.6)), bodyMat);
        hood.position.set(0, 1.35, 0.25);
        hood.castShadow = true;
        visualGroup.add(hood);
        const cab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.6, 1.35, 1.4)), darkMat);
        cab.position.set(0, 2.45, -0.75);
        cab.castShadow = true;
        visualGroup.add(cab);
        for (const sx of [-1.02, 1.02]) {
          const wheel = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.85, 0.85, 0.45, 9)), tireMat);
          wheel.rotation.z = Math.PI / 2;
          wheel.position.set(sx, 0.85, -0.7);
          wheel.castShadow = true;
          visualGroup.add(wheel);
        }
        break;
      }
      case 'hay_trailer': {
        const bedMat = makeMat({ color: 0x8f663e });
        const hayMat = makeMat({ color: 0xddb655 });
        const tireMat = makeMat({ color: 0x26262b });
        const bed = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.6, 0.34, 2.4)), bedMat);
        bed.position.y = 0.9;
        bed.castShadow = true;
        visualGroup.add(bed);
        const bales = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.0, 1.45, 2.0)), hayMat);
        bales.position.y = 1.8;
        bales.castShadow = true;
        visualGroup.add(bales);
        for (const [wx, wz] of [[-1.4, -1.2], [-1.4, 1.2], [1.4, -1.2], [1.4, 1.2]]) {
          const w = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.52, 0.52, 0.32, 8)), tireMat);
          w.rotation.x = Math.PI / 2;
          w.position.set(wx, 0.52, wz);
          visualGroup.add(w);
        }
        break;
      }
      case 'greenhouse': {
        const w = 7.9;
        const d = 5.0;
        const baseWallMat = makeMat({ map: this.ghFrameTex, color: 0xffffff });
        const frameMat = makeMat({ color: 0x5a7b82 });
        const glassMat = makeMat({ color: 0xcbeee9, transparent: true, opacity: 0.62 });
        const plantMat = makeMat({ color: 0x67a842 });
        const knee = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, 0.85, d)), baseWallMat);
        knee.position.y = 0.42;
        knee.castShadow = true;
        knee.receiveShadow = true;
        visualGroup.add(knee);
        for (const bz of [-d * 0.24, d * 0.24]) {
          const greens = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w - 1.4, 0.45, 0.95)), plantMat);
          greens.position.set(0, 1.18, bz);
          visualGroup.add(greens);
        }
        const wallGlass = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w - 0.14, 1.9, d - 0.14)), glassMat);
        wallGlass.position.y = 1.8;
        visualGroup.add(wallGlass);
        const rShape = new THREE.Shape();
        rShape.moveTo(-d * 0.52, 0);
        rShape.lineTo(0, 1.55);
        rShape.lineTo(d * 0.52, 0);
        rShape.closePath();
        const rGeo = trackGeo(new THREE.ExtrudeGeometry(rShape, { depth: w, bevelEnabled: false }));
        rGeo.rotateY(Math.PI / 2);
        rGeo.translate(-w * 0.5, 2.74, 0);
        const roofGlass = new THREE.Mesh(rGeo, glassMat);
        roofGlass.castShadow = true;
        visualGroup.add(roofGlass);
        const ridge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w + 0.18, 0.18, 0.18)), frameMat);
        ridge.position.y = 4.32;
        visualGroup.add(ridge);
        for (let i = 0; i < 4; i++) {
          const rx = -w * 0.48 + (i / 3) * (w * 0.96);
          for (const sz of [-d * 0.49, d * 0.49]) {
            const post = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 2.8, 0.14)), frameMat);
            post.position.set(rx, 1.4, sz);
            visualGroup.add(post);
          }
        }
        break;
      }
      case 'garden_shed': {
        const wallMat = makeMat({ color: 0xd9d3bc });
        const roofMat = makeMat({ color: 0x577b79 });
        const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.4, 2.6, 3.6)), wallMat);
        body.position.y = 1.3;
        body.castShadow = true;
        visualGroup.add(body);
        const roof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(3.3, 1.5, 4)), roofMat);
        roof.rotation.y = Math.PI / 4;
        roof.position.y = 3.3;
        roof.castShadow = true;
        visualGroup.add(roof);
        break;
      }
      case 'open_barn': {
        const woodMat = makeMat({ color: 0x9b734b });
        const roofMat = makeMat({ map: this.roofMetalTex, color: 0xd9e0e3 });
        const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.6, 2.6, 3.8)), woodMat);
        body.position.y = 1.3;
        body.castShadow = true;
        visualGroup.add(body);
        const roof = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(5.2, 0.22, 4.8)), roofMat);
        roof.position.y = 2.85;
        roof.rotation.x = 0.14;
        roof.castShadow = true;
        visualGroup.add(roof);
        break;
      }
      case 'farmhouse': {
        const wallMat = makeMat({ color: 0xeee4cc });
        const roofMat = makeMat({ color: 0xc96949 });
        const body = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(8.6, 3.8, 6.4)), wallMat);
        body.position.y = 1.9;
        body.castShadow = true;
        body.receiveShadow = true;
        visualGroup.add(body);
        const roof = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(5.6, 2.7, 4)), roofMat);
        roof.rotation.y = Math.PI / 4;
        roof.scale.set(1.22, 1.0, 0.92);
        roof.position.y = 5.1;
        roof.castShadow = true;
        visualGroup.add(roof);
        break;
      }
      case 'farm_stand': {
        const woodMat = makeMat({ color: 0xa67a4b });
        const redMat = makeMat({ color: 0xd95648 });
        const counter = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.2, 1.1, 1.6)), woodMat);
        counter.position.set(0, 0.55, 0.3);
        counter.castShadow = true;
        visualGroup.add(counter);
        const awning = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.4, 0.25, 2.6)), redMat);
        awning.position.set(0, 2.7, 0);
        awning.rotation.x = 0.2;
        awning.castShadow = true;
        visualGroup.add(awning);
        break;
      }
      case 'pickup_truck': {
        const paintMat = makeMat({ color: 0x5c9ea9 });
        const tireMat = makeMat({ color: 0x26262b });
        const lower = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(4.3, 0.85, 2.0)), paintMat);
        lower.position.y = 0.9;
        lower.castShadow = true;
        visualGroup.add(lower);
        const cab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.7, 1.0, 1.85)), paintMat);
        cab.position.set(0.5, 1.75, 0);
        cab.castShadow = true;
        visualGroup.add(cab);
        for (const [wx, wz] of [[-1.3, -1.0], [-1.3, 1.0], [1.35, -1.0], [1.35, 1.0]]) {
          const wh = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.5, 0.5, 0.32, 8)), tireMat);
          wh.rotation.x = Math.PI / 2;
          wh.position.set(wx, 0.5, wz);
          visualGroup.add(wh);
        }
        break;
      }
    }

    // Lazily populate charred rubble ONLY when a building actually collapses (zero upfront waste!)
    const rubbleGroup = new THREE.Group();
    rubbleGroup.visible = false;
    group.add(rubbleGroup);

    const maxHp = def.tier === 3 ? 5 : 3;
    const building: DestructibleBuilding = {
      id: def.id,
      localId: def.localId,
      name: def.kind.replace(/_/g, ' '),
      tier: def.tier,
      material,
      collapseStyle,
      x: def.x,
      z: def.z,
      halfW: def.halfW,
      halfD: def.halfD,
      radius: Math.hypot(def.halfW, def.halfD),
      height: def.height,
      baseYaw: def.yaw,
      hp: maxHp,
      maxHp,
      solid: true,
      group,
      pivot,
      visualGroup,
      rubbleGroup,
      rubbleBuilt: false,
      tintableMaterials,
      ownedMaterials,
      debrisColors,
      assetSwap,
      damageCooldown: 0,
      hitShakeTimer: 0,
      wasShaking: false,
      dentSignX: chunk.buildings.length % 2 === 0 ? 1 : -1,
      dentSignZ: chunk.buildings.length % 3 === 0 ? 1 : -1,
      collapsing: false,
      collapsed: false,
      collapseTimer: 0,
      collapseDuration: collapseStyle === 'topple' ? 0.52 : 0.44,
      fallAngle: 0,
      fallVel: 0,
      fallYaw: def.yaw,
      fallDirX: 1,
      fallDirZ: 0,
      toppleSlamFired: false,
      windmillBlades,
    };

    chunk.buildings.push(building);
    return building;
  }

  private scheduleBuildingGlbSwap(
    chunk: ActiveChunk,
    b: DestructibleBuilding,
    gen: number,
  ): void {
    if (!b.assetSwap) return;
    const { key, fit } = b.assetSwap;
    void this.assetLibrary.loadAsset(key).then((template) => {
      if (!template || this.disposed || chunk.slot.generation !== gen || b.collapsed) return;
      const { group, tintableMaterials } = this.assetLibrary.instantiateFitted(template, fit);
      for (const oldEntry of b.tintableMaterials) oldEntry.mat.dispose();
      b.visualGroup.clear();
      b.visualGroup.add(group);
      b.tintableMaterials = tintableMaterials;
      if (chunk.currentLod === 2 || !this.realShadowsEnabled || !chunk.lastShadowActive) {
        this.setGroupCastShadow(group, false);
      }
      if (key === 'windmill') b.windmillBlades = undefined;
      if (b.hp > 0 && b.hp < b.maxHp) {
        const dmgRatio = 1 - b.hp / b.maxHp;
        for (const entry of b.tintableMaterials) {
          entry.mat.color.copy(entry.baseColor).lerp(_charColor, dmgRatio * 0.44);
        }
      }
    });
  }

  private ensureBuildingRubbleBuilt(b: DestructibleBuilding): void {
    if (b.rubbleBuilt) return;
    b.rubbleBuilt = true;
    const rubble = b.rubbleGroup;
    const accentColor = new THREE.Color(b.debrisColors[0] ?? 0x6b4c38).lerp(
      new THREE.Color(0x1f1926),
      0.55,
    );
    const accentMat = new THREE.MeshLambertMaterial({ color: accentColor });
    b.ownedMaterials.push(accentMat);

    const shardMat =
      b.material === 'glass'
        ? this.rubbleGlassMat
        : new THREE.MeshLambertMaterial({
            color: new THREE.Color(b.debrisColors[1] ?? 0x5c6870).lerp(new THREE.Color(0x1d1724), 0.48),
          });
    if (shardMat !== this.rubbleGlassMat) b.ownedMaterials.push(shardMat);

    const ashBed = new THREE.Mesh(this.rubbleBedGeo, this.rubbleAshMat);
    ashBed.scale.set(b.halfW, 1, b.halfD);
    ashBed.position.y = 0.05;
    ashBed.receiveShadow = true;
    rubble.add(ashBed);

    const count = Math.min(14, Math.max(7, Math.round((b.halfW + b.halfD) * 1.4)));
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (i % 3) * 0.35;
      const rFrac = 0.22 + ((i * 37) % 100) / 135;
      const px = Math.cos(ang) * b.halfW * rFrac;
      const pz = Math.sin(ang) * b.halfD * rFrac;

      if (i % 3 === 0) {
        const s = 0.88 + (i % 3) * 0.28;
        const chunkMesh = new THREE.Mesh(this.rubbleRockGeo, this.rubbleStoneMat);
        chunkMesh.scale.set(1.25 * s, 0.48 * s, 1.05 * s);
        chunkMesh.position.set(px, 0.16, pz);
        chunkMesh.rotation.set(0.2 * i, ang, 0.15 * i);
        rubble.add(chunkMesh);
      } else if (i % 3 === 1) {
        const plank = new THREE.Mesh(this.rubblePlankGeo, accentMat);
        plank.scale.set(0.87 + (i % 3) * 0.35, 1.0, 0.89 + (i % 2) * 0.5);
        plank.position.set(px, 0.14 + (i % 2) * 0.06, pz);
        plank.rotation.set((i % 2 ? 1 : -1) * 0.12, ang + 0.6, (i % 3 - 1) * 0.1);
        rubble.add(plank);
      } else {
        const plate = new THREE.Mesh(this.rubblePlateGeo, shardMat);
        plate.scale.set(0.84 + (i % 2) * 0.47, 1.0, 0.90 + (i % 3) * 0.26);
        plate.position.set(px, 0.12 + (i % 2) * 0.05, pz);
        plate.rotation.set(0.08, ang - 0.4, -0.09);
        rubble.add(plate);
      }
    }
  }

  private buildChunkPolesAndLines(
    chunk: ActiveChunk,
    saved?: { destroyedPoles: Set<string> },
  ): void {
    const height = 8.4;
    const attachOffsets = [
      new THREE.Vector3(0, height - 0.34, -0.95),
      new THREE.Vector3(0, height - 0.34, 0),
      new THREE.Vector3(0, height - 0.34, 0.95),
    ];

    for (let i = 0; i < chunk.bp.poles.length; i++) {
      const def = chunk.bp.poles[i];
      const group = new THREE.Group();
      group.position.set(def.x, 0, def.z);
      chunk.slot.detailGroup.add(group);

      const pivot = new THREE.Group();
      pivot.rotation.y = def.yaw;
      group.add(pivot);

      // Single merged vertex-colored mesh per pole (9 draw calls -> 1!)
      const isConcrete = i % 2 === 0;
      const poleGeo = isConcrete
        ? def.transformer
          ? this.poleGeoConcreteTrans
          : this.poleGeoConcrete
        : def.transformer
          ? this.poleGeoWoodTrans
          : this.poleGeoWood;
      const poleMesh = new THREE.Mesh(poleGeo, this.poleMergedMat);
      poleMesh.castShadow = true;
      poleMesh.receiveShadow = true;
      pivot.add(poleMesh);

      const wasDestroyed = saved?.destroyedPoles.has(def.localId) ?? false;
      const pole: UtilityPole = {
        id: def.id,
        localId: def.localId,
        group,
        pivot,
        x: def.x,
        z: def.z,
        height,
        initialYaw: def.yaw,
        destroyed: wasDestroyed,
        fallAngle: wasDestroyed ? Math.PI * 0.485 : 0,
        fallVel: 0,
        fallDirX: 1,
        fallDirZ: 0,
        fallYaw: def.yaw,
        wireAttachOffsets: attachOffsets,
      };
      if (wasDestroyed) {
        group.rotation.y = pole.fallYaw;
        pivot.rotation.set(pole.fallAngle, 0, 0);
      }
      chunk.poles.push(pole);
      chunk.poleMap.set(def.id, pole);
    }

    chunk.bp.spans.forEach(([aIdx, bIdx], sIdx) => {
      const poleA = chunk.poles.find((p) => p.localId === `p_${aIdx}`);
      const poleB = chunk.poles.find((p) => p.localId === `p_${bIdx}`);
      if (!poleA || !poleB) return;

      // Single LineSegments mesh carries all 3 wires per span (3 draw calls -> 1!)
      const positions = new Float32Array(3 * WIRE_SEGMENTS * 2 * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      chunk.ownedGeometries.push(geo);
      const lineSegments = new THREE.LineSegments(geo, this.wireMat);
      lineSegments.frustumCulled = false;
      lineSegments.matrixAutoUpdate = false;
      chunk.slot.detailGroup.add(lineSegments);

      const snapped = poleA.destroyed || poleB.destroyed;
      const danglingFrom = snapped
        ? !poleA.destroyed
          ? poleA.id
          : !poleB.destroyed
            ? poleB.id
            : null
        : null;
      chunk.spans.push({
        id: `${chunk.key}:span_${sIdx}`,
        poleA: poleA.id,
        poleB: poleB.id,
        snapped,
        danglingFrom,
        swingPhase: sIdx * 0.9,
        swingAmp: 0,
        lineSegments,
        intactBaked: false,
        fallenBaked: false,
      });
    });

    this.updateChunkPowerLines(chunk, 0, 0);
  }

  private buildChunkFences(
    chunk: ActiveChunk,
    saved?: { destroyedFences: Set<string> },
  ): void {
    let woodCount = 0;
    let stoneCount = 0;
    let segIdx = 0;

    for (const run of chunk.bp.fences) {
      for (let i = 0; i < run.count; i++) {
        const t0 = i / run.count;
        const t1 = (i + 1) / run.count;
        const ax = run.x1 + (run.x2 - run.x1) * t0;
        const az = run.z1 + (run.z2 - run.z1) * t0;
        const bx = run.x1 + (run.x2 - run.x1) * t1;
        const bz = run.z1 + (run.z2 - run.z1) * t1;
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;
        const len = Math.hypot(bx - ax, bz - az);
        const yaw = Math.atan2(bx - ax, bz - az);

        const isWood = run.kind === 'wood';
        const instanceIndex = isWood ? woodCount : stoneCount;
        if (instanceIndex >= MAX_FENCE_SEGMENTS_PER_CHUNK) continue;
        if (isWood) woodCount++;
        else stoneCount++;

        const localId = `f_${segIdx++}`;
        const seg: FenceSegment = {
          id: `c:${chunk.key}:${localId}`,
          localId,
          kind: run.kind,
          instanceIndex,
          x: mx,
          z: mz,
          len,
          yaw,
          destroyed: saved?.destroyedFences.has(localId) ?? false,
          color: isWood ? 0x9e774d : 0x9b988e,
        };
        chunk.fences.push(seg);
        this.writeFenceSegment(chunk.slot, seg);
      }
    }

    chunk.slot.woodFencePostMesh.count = woodCount * 2;
    chunk.slot.woodFenceRailMesh.count = woodCount * 2;
    chunk.slot.stoneWallMesh.count = stoneCount;
    chunk.slot.woodFencePostMesh.instanceMatrix.needsUpdate = true;
    chunk.slot.woodFenceRailMesh.instanceMatrix.needsUpdate = true;
    chunk.slot.stoneWallMesh.instanceMatrix.needsUpdate = true;
  }

  private writeFenceSegment(slot: ChunkSlot, seg: FenceSegment): void {
    const idx = seg.instanceIndex;
    if (seg.destroyed) {
      _mat4.makeScale(0, 0, 0);
      if (seg.kind === 'wood') {
        slot.woodFencePostMesh.setMatrixAt(idx * 2, _mat4);
        slot.woodFencePostMesh.setMatrixAt(idx * 2 + 1, _mat4);
        slot.woodFenceRailMesh.setMatrixAt(idx * 2, _mat4);
        slot.woodFenceRailMesh.setMatrixAt(idx * 2 + 1, _mat4);
      } else {
        slot.stoneWallMesh.setMatrixAt(idx, _mat4);
      }
      return;
    }

    const sinY = Math.sin(seg.yaw);
    const cosY = Math.cos(seg.yaw);
    _euler.set(0, seg.yaw, 0);
    _quat.setFromEuler(_euler);

    if (seg.kind === 'wood') {
      const half = seg.len * 0.44;
      _scale.set(1, 1, 1);
      _pos.set(seg.x - sinY * half, 0.61, seg.z - cosY * half);
      _mat4.compose(_pos, _quat, _scale);
      slot.woodFencePostMesh.setMatrixAt(idx * 2, _mat4);

      _pos.set(seg.x + sinY * half, 0.61, seg.z + cosY * half);
      _mat4.compose(_pos, _quat, _scale);
      slot.woodFencePostMesh.setMatrixAt(idx * 2 + 1, _mat4);

      _scale.set(1, 1, seg.len + 0.08);
      _pos.set(seg.x, 0.46, seg.z);
      _mat4.compose(_pos, _quat, _scale);
      slot.woodFenceRailMesh.setMatrixAt(idx * 2, _mat4);

      _pos.set(seg.x, 0.93, seg.z);
      _mat4.compose(_pos, _quat, _scale);
      slot.woodFenceRailMesh.setMatrixAt(idx * 2 + 1, _mat4);
    } else {
      _scale.set(1, 1, seg.len + 0.04);
      _pos.set(seg.x, 0.46, seg.z);
      _mat4.compose(_pos, _quat, _scale);
      slot.stoneWallMesh.setMatrixAt(idx, _mat4);
    }
  }

  private buildChunkCrops(
    chunk: ActiveChunk,
    saved: { trampledCrops: Set<number> } | undefined,
    gen: number,
  ): void {
    if (chunk.bp.cropBeds.length === 0) return;
    const rand = hashChunkPrng(chunk.bp.worldSeed, chunk.cx, chunk.cz, 4242);
    const byKind: Record<CropKind, CropInstance[]> = {
      rice: [],
      wheat: [],
      corn: [],
      cabbage: [],
    };
    let cropIdx = 0;

    for (const bed of chunk.bp.cropBeds) {
      for (let r = 0; r < bed.rows; r++) {
        for (let c = 0; c < bed.cols; c++) {
          const x = bed.x - bed.w / 2 + ((c + 0.5) / bed.cols) * bed.w + (rand() - 0.5) * 0.2;
          const z = bed.z - bed.d / 2 + ((r + 0.5) / bed.rows) * bed.d + (rand() - 0.5) * 0.2;
          const trampled = saved?.trampledCrops.has(cropIdx) ?? false;
          const item: CropInstance = {
            cropIdx: cropIdx++,
            kind: bed.kind,
            meshIndex: byKind[bed.kind].length,
            x,
            z,
            baseScale: 0.86 + rand() * 0.26,
            rotY: rand() * Math.PI * 2,
            swayPhase: rand() * Math.PI * 2,
            trampled,
          };
          byKind[bed.kind].push(item);
          chunk.crops.push(item);
        }
      }
    }

    const palettes: Record<CropKind, THREE.Color[]> = {
      rice: [new THREE.Color('#7db542'), new THREE.Color('#95c44b'), new THREE.Color('#c2c74c')],
      wheat: [new THREE.Color('#e3bc52'), new THREE.Color('#d4a73e'), new THREE.Color('#ecc865')],
      corn: [new THREE.Color('#5a9834'), new THREE.Color('#6ca83e'), new THREE.Color('#4c852b')],
      cabbage: [new THREE.Color('#559437'), new THREE.Color('#68a944'), new THREE.Color('#7aba52')],
    };

    const assetSpecs: Record<CropKind, { key: FarmAssetKey; fit: FitAssetOptions }> = {
      rice: {
        key: 'crop_rice',
        fit: { targetW: 1.55, targetH: 1.48, targetD: 1.55, fitMode: 'uniform', brightnessLift: 1.0, materialColorOverrides: { Green: 0x559633, LightGreen: 0xe2c14a } },
      },
      wheat: {
        key: 'crop_wheat',
        fit: { targetW: 1.15, targetH: 1.55, targetD: 1.15, fitMode: 'uniform', brightnessLift: 1.0, materialColorOverrides: { Yellow: 0xe4bb46 } },
      },
      corn: {
        key: 'crop_corn',
        fit: { targetW: 1.32, targetH: 2.25, targetD: 1.32, fitMode: 'uniform', brightnessLift: 1.0, materialColorOverrides: { Green: 0x4b8d2d, Yellow: 0xf4cd42 } },
      },
      cabbage: {
        key: 'crop_cabbage',
        fit: { targetW: 1.3, targetH: 0.72, targetD: 1.3, fitMode: 'uniform', brightnessLift: 1.0, materialColorOverrides: { DarkGreen: 0x5ca33a } },
      },
    };

    (['rice', 'wheat', 'corn', 'cabbage'] as CropKind[]).forEach((kind) => {
      const list = byKind[kind];
      if (list.length === 0) return;

      const spec = assetSpecs[kind];
      const mountBatch = (template: THREE.Group) => {
        const { group } = this.assetLibrary.instantiateFitted(template, spec.fit);
        const batch = new InstancedGlbBatch(group, list.length, {
          castShadow: false,
          receiveShadow: true,
        });
        batch.setBoundingSphere(
          new THREE.Vector3(chunk.bp.centerX, 1.0, chunk.bp.centerZ),
          CHUNK_HALF * 1.45,
        );
        for (const part of batch.parts) {
          const mats = Array.isArray(part.mesh.material)
            ? part.mesh.material
            : [part.mesh.material];
          for (const m of mats) {
            if (m) applyWorldBurnToMaterial(m, this.groundBurnUniforms);
          }
        }
        chunk.cropGlbBatches[kind] = batch;
        for (const c of list) {
          this.writeChunkCropMatrix(chunk, c);
        }
        batch.markMatrixDirty();
        chunk.slot.cropGroup.add(batch.group);
      };

      const cachedTemplate = this.assetLibrary.getCachedAsset(spec.key);
      if (cachedTemplate) {
        mountBatch(cachedTemplate);
        return;
      }

      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
      applyWorldBurnToMaterial(mat, this.groundBurnUniforms);
      chunk.ownedMaterials.push(mat);

      const fallbackMesh = new THREE.InstancedMesh(this.cropFallbackGeos[kind], mat, list.length);
      fallbackMesh.castShadow = false;
      fallbackMesh.receiveShadow = true;
      fallbackMesh.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(chunk.bp.centerX, 1.0, chunk.bp.centerZ),
        CHUNK_HALF * 1.45,
      );
      fallbackMesh.frustumCulled = true;
      const pal = palettes[kind];
      chunk.cropMeshes[kind] = fallbackMesh;
      for (const c of list) {
        this.writeChunkCropMatrix(chunk, c);
        fallbackMesh.setColorAt(c.meshIndex, pal[c.meshIndex % pal.length]);
      }
      fallbackMesh.instanceMatrix.needsUpdate = true;
      if (fallbackMesh.instanceColor) fallbackMesh.instanceColor.needsUpdate = true;
      fallbackMesh.updateMatrix();
      fallbackMesh.matrixAutoUpdate = false;
      chunk.slot.cropGroup.add(fallbackMesh);

      void this.assetLibrary.loadAsset(spec.key).then((template) => {
        if (!template || this.disposed || chunk.slot.generation !== gen) return;
        mountBatch(template);
        fallbackMesh.visible = false;
      });
    });
  }

  private writeChunkCropMatrix(chunk: ActiveChunk, crop: CropInstance): void {
    _pos.set(crop.x, 0, crop.z);
    if (crop.trampled) {
      _euler.set(0, crop.rotY, 0);
      _quat.setFromEuler(_euler);
      _scale.set(crop.baseScale * 1.3, crop.baseScale * 0.14, crop.baseScale * 1.3);
    } else {
      _euler.set(0, crop.rotY, 0);
      _quat.setFromEuler(_euler);
      _scale.set(crop.baseScale, crop.baseScale, crop.baseScale);
    }
    _mat4.compose(_pos, _quat, _scale);

    const batch = chunk.cropGlbBatches[crop.kind];
    if (batch) {
      batch.setMatrixAt(crop.meshIndex, _mat4);
    } else {
      chunk.cropMeshes[crop.kind]?.setMatrixAt(crop.meshIndex, _mat4);
    }
  }

  private markChunkCropDirty(chunk: ActiveChunk, dirtyKinds: Set<CropKind>): void {
    for (const kind of dirtyKinds) {
      const batch = chunk.cropGlbBatches[kind];
      if (batch) batch.markMatrixDirty();
      else {
        const mesh = chunk.cropMeshes[kind];
        if (mesh) mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  private applyBurnShaderToTreeGroup(group: THREE.Object3D): void {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (Array.isArray(mesh.material)) {
        for (const m of mesh.material) {
          applyWorldBurnToTreeMaterial(m, this.groundBurnUniforms);
        }
      } else if (mesh.material) {
        applyWorldBurnToTreeMaterial(mesh.material, this.groundBurnUniforms);
      }
    });
  }

  private buildChunkTrees(
    chunk: ActiveChunk,
    saved: { hitTrees: Set<string>; destroyedTrees: Set<string> } | undefined,
    gen: number,
  ): void {
    const leafColors = [0x3d7e2a, 0x4b8f33, 0x336e23, 0x589b3b];
    let trunkMat: THREE.MeshLambertMaterial | null = null;
    let fruitMatApple: THREE.MeshLambertMaterial | null = null;
    let fruitMatPeach: THREE.MeshLambertMaterial | null = null;

    chunk.bp.trees.forEach((def, idx) => {
      const isDestroyed = saved?.destroyedTrees.has(def.localId) ?? false;
      const wasHit = saved?.hitTrees.has(def.localId) ?? false;

      const group = new THREE.Group();
      group.position.set(def.x, 0, def.z);
      chunk.slot.landmarkGroup.add(group);

      const stumpMesh = new THREE.Mesh(this.treeStumpGeo, this.treeStumpMat);
      stumpMesh.scale.setScalar(def.scale);
      stumpMesh.receiveShadow = true;
      stumpMesh.castShadow = false;
      stumpMesh.visible = isDestroyed;
      group.add(stumpMesh);

      const blobShadow = new THREE.Mesh(this.treeShadowGeo, this.treeShadowMat);
      blobShadow.position.set(0.3, 0.03, 0.3);
      blobShadow.scale.setScalar(def.scale);
      blobShadow.visible = !isDestroyed && !this.realShadowsEnabled;
      blobShadow.updateMatrix();
      blobShadow.matrixAutoUpdate = false;
      group.add(blobShadow);

      const visualGroup = new THREE.Group();
      visualGroup.scale.setScalar(def.scale);
      visualGroup.visible = !isDestroyed;
      group.add(visualGroup);

      const assetKey: FarmAssetKey = (idx + chunk.cx + chunk.cz) % 2 === 0 ? 'tree_1' : 'tree_2';
      const isBroad = assetKey === 'tree_2';
      const fitOpts: FitAssetOptions = {
        targetW: isBroad ? 5.8 : 4.5,
        targetH: isBroad ? 6.0 : 5.6,
        targetD: isBroad ? 6.0 : 4.5,
        fitMode: 'uniform',
        shareMaterials: true,
        yawOffset: (idx * 1.4) % (Math.PI * 2),
        brightnessLift: 1.0,
        materialColorOverrides: {
          Leaves: leafColors[idx % leafColors.length],
          Tree: 0x624229,
        },
      };

      const tree: FarmTree = {
        id: def.id,
        localId: def.localId,
        group,
        visualGroup,
        stumpMesh,
        blobShadow,
        x: def.x,
        z: def.z,
        radius: 1.85 * def.scale,
        canopyY: 3.7 * def.scale,
        scale: def.scale,
        hp: isDestroyed ? 0 : wasHit ? 1 : 2,
        maxHp: 2,
        damageCooldown: 0,
        destroyed: isDestroyed,
        falling: false,
        fallYaw: 0,
        fallAngle: 0,
        fallVel: 0,
        shakeAmp: 0,
        shakePhase: 0,
        wasShaking: false,
        smokeClingTimer: 0,
        hasBeenHit: wasHit || isDestroyed,
        assetKey,
      };
      chunk.trees.push(tree);

      if (isDestroyed) {
        return;
      }

      const cachedTemplate = this.assetLibrary.getCachedAsset(assetKey);
      if (cachedTemplate) {
        const { group: glbGroup } = this.assetLibrary.instantiateFitted(cachedTemplate, fitOpts);
        this.applyBurnShaderToTreeGroup(glbGroup);
        visualGroup.add(glbGroup);
        if (!this.realShadowsEnabled) this.setGroupCastShadow(glbGroup, false);
        return;
      }

      // Fallback procedural tree only while .glb is still downloading on initial load
      if (!trunkMat) {
        trunkMat = new THREE.MeshLambertMaterial({ color: 0x624229 });
        fruitMatApple = new THREE.MeshLambertMaterial({ color: 0xd9483b });
        fruitMatPeach = new THREE.MeshLambertMaterial({ color: 0xf29f58 });
        chunk.ownedMaterials.push(trunkMat, fruitMatApple, fruitMatPeach);
      }

      const trunkGeo = new THREE.CylinderGeometry(0.28, 0.42, 2.5, 6);
      const canopyGeo = new THREE.DodecahedronGeometry(2.1, 0);
      const canopyMat = new THREE.MeshLambertMaterial({ color: leafColors[idx % leafColors.length] });
      chunk.ownedGeometries.push(trunkGeo, canopyGeo);
      chunk.ownedMaterials.push(canopyMat);

      const trunk = new THREE.Mesh(trunkGeo, trunkMat);
      trunk.position.y = 1.25;
      trunk.castShadow = true;
      visualGroup.add(trunk);

      const canopy = new THREE.Mesh(canopyGeo, canopyMat);
      canopy.scale.set(1.05, 0.92, 1.05);
      canopy.position.y = 3.7;
      canopy.castShadow = true;
      visualGroup.add(canopy);

      if (def.fruit) {
        const fMat = def.fruit === 'apple' ? fruitMatApple! : fruitMatPeach!;
        for (let fi = 0; fi < 3; fi++) {
          const ang = fi * 2.1 + idx;
          const fg = new THREE.SphereGeometry(0.22, 6, 5);
          chunk.ownedGeometries.push(fg);
          const fm = new THREE.Mesh(fg, fMat);
          fm.position.set(Math.cos(ang) * 1.45, 3.25 + (fi % 2) * 0.45, Math.sin(ang) * 1.45);
          visualGroup.add(fm);
        }
      }
      this.applyBurnShaderToTreeGroup(visualGroup);

      void this.assetLibrary.loadAsset(assetKey).then((template) => {
        if (!template || this.disposed || chunk.slot.generation !== gen || tree.destroyed) return;
        const { group: glbGroup } = this.assetLibrary.instantiateFitted(template, fitOpts);
        this.applyBurnShaderToTreeGroup(glbGroup);
        tree.visualGroup.clear();
        tree.visualGroup.add(glbGroup);
        if (chunk.currentLod === 2 || !this.realShadowsEnabled || !chunk.lastShadowActive) {
          this.setGroupCastShadow(glbGroup, false);
        }
      });
    });
  }

  private buildChunkProps(
    chunk: ActiveChunk,
    saved: { destroyedProps: Set<string> } | undefined,
    gen: number,
  ): void {
    const mats: Record<string, THREE.MeshLambertMaterial> = {
      hay: new THREE.MeshLambertMaterial({ color: 0xddb655 }),
      crate: new THREE.MeshLambertMaterial({ color: 0xa87c4b }),
      drum: new THREE.MeshLambertMaterial({ color: 0x4b748c }),
      pot: new THREE.MeshLambertMaterial({ color: 0xc96f4b }),
      bush: new THREE.MeshLambertMaterial({ color: 0x528d37 }),
      mailbox: new THREE.MeshLambertMaterial({ color: 0x4c78a6 }),
      post: new THREE.MeshLambertMaterial({ color: 0x7b5a3a }),
      cart: new THREE.MeshLambertMaterial({ color: 0x916740 }),
      table: new THREE.MeshLambertMaterial({ color: 0x9b744b }),
      pumpkin: new THREE.MeshLambertMaterial({ color: 0xe67e29 }),
      boulder: new THREE.MeshLambertMaterial({ color: 0x8a8780 }),
      dock: new THREE.MeshLambertMaterial({ color: 0x9b744b }),
    };
    chunk.ownedMaterials.push(...Object.values(mats));

    const track = <T extends THREE.BufferGeometry>(g: T): T => {
      chunk.ownedGeometries.push(g);
      return g;
    };

    chunk.bp.props.forEach((def: ResolvedProp, idx: number) => {
      const grp = new THREE.Group();
      grp.position.set(def.x, 0, def.z);
      const visualGroup = new THREE.Group();
      grp.add(visualGroup);

      let color = 0xddb655;
      let radius = 0.95;
      let assetSwap: { key: FarmAssetKey; fit: FitAssetOptions } | undefined;

      if (def.kind === 'hay') {
        color = 0xddb655;
        assetSwap = { key: 'hay', fit: { targetW: 1.5, targetH: 1.36, targetD: 1.5, yawOffset: def.yaw, brightnessLift: 1.24, shareMaterials: true } };
      } else if (def.kind === 'crate') {
        color = 0xa87c4b;
        assetSwap = { key: 'crate', fit: { targetW: 1.12, targetH: 1.08, targetD: 1.12, yawOffset: def.yaw, brightnessLift: 1.28, shareMaterials: true } };
      } else if (def.kind === 'drum') {
        color = 0x4b748c;
        assetSwap = { key: 'barrel', fit: { targetW: 0.95, targetH: 1.2, targetD: 0.95, yawOffset: def.yaw, brightnessLift: 1.28, shareMaterials: true } };
      } else if (def.kind === 'potting_table') {
        color = 0xc96f4b;
        radius = 1.18;
      } else if (def.kind === 'bush') {
        color = 0x528d37;
        radius = 1.02;
        assetSwap = {
          key: 'bush',
          fit: {
            targetW: 1.7,
            targetH: 1.4,
            targetD: 1.7,
            yawOffset: def.yaw,
            brightnessLift: 1.0,
            shareMaterials: true,
            materialColorOverrides: { Leaves: idx % 2 === 0 ? 0x43852e : 0x529639, Tree: 0x5e3f27 },
          },
        };
      } else if (def.kind === 'mailbox') {
        color = 0x4c78a6;
        radius = 0.65;
      } else if (def.kind === 'pumpkin') {
        color = 0xe67e29;
        radius = 0.82;
        assetSwap = {
          key: 'crop_pumpkin',
          fit: {
            targetW: 1.5,
            targetH: 0.82,
            targetD: 1.5,
            yawOffset: def.yaw,
            brightnessLift: 1.0,
            shareMaterials: true,
            materialColorOverrides: { Orange: 0xea8128, Green: 0x569634, DarkGreen: 0x3e7826 },
          },
        };
      } else if (def.kind === 'boulder') {
        color = 0x8a8780;
        radius = 1.05;
      } else if (def.kind === 'dock') {
        color = 0x9b744b;
        radius = 1.25;
      } else {
        color = 0x916740;
        radius = 1.28;
        assetSwap = { key: 'cart', fit: { targetW: 1.8, targetH: 1.6, targetD: 2.35, yawOffset: def.yaw, brightnessLift: 1.24, shareMaterials: true } };
      }

      const destroyed = saved?.destroyedProps.has(def.localId) ?? false;
      const cachedTemplate = assetSwap ? this.assetLibrary.getCachedAsset(assetSwap.key) : null;

      if (cachedTemplate && assetSwap) {
        if (!destroyed) {
          const { group: glbGroup } = this.assetLibrary.instantiateFitted(cachedTemplate, assetSwap.fit);
          visualGroup.add(glbGroup);
          if (!this.realShadowsEnabled) this.setGroupCastShadow(glbGroup, false);
        }
      } else if (def.kind === 'hay') {
        const bale = new THREE.Mesh(track(new THREE.CylinderGeometry(0.75, 0.75, 1.3, 8)), mats.hay);
        bale.rotation.z = Math.PI / 2;
        bale.rotation.y = def.yaw;
        bale.position.y = 0.75;
        bale.castShadow = true;
        visualGroup.add(bale);
      } else if (def.kind === 'crate') {
        const box = new THREE.Mesh(track(new THREE.BoxGeometry(1.08, 0.98, 1.08)), mats.crate);
        box.position.y = 0.49;
        box.rotation.y = def.yaw;
        box.castShadow = true;
        visualGroup.add(box);
      } else if (def.kind === 'drum') {
        const drum = new THREE.Mesh(track(new THREE.CylinderGeometry(0.42, 0.42, 1.12, 8)), mats.drum);
        drum.position.y = 0.56;
        drum.castShadow = true;
        visualGroup.add(drum);
      } else if (def.kind === 'potting_table') {
        const top = new THREE.Mesh(track(new THREE.BoxGeometry(2.0, 0.16, 1.0)), mats.table);
        top.position.y = 0.95;
        top.castShadow = true;
        visualGroup.add(top);
        for (const [lx, lz] of [[-0.85, -0.38], [0.85, -0.38], [-0.85, 0.38], [0.85, 0.38]]) {
          const leg = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 0.95, 0.12)), mats.post);
          leg.position.set(lx, 0.47, lz);
          visualGroup.add(leg);
        }
        for (const px of [-0.52, 0, 0.52]) {
          const pot = new THREE.Mesh(track(new THREE.CylinderGeometry(0.18, 0.13, 0.3, 6)), mats.pot);
          pot.position.set(px, 1.18, 0);
          visualGroup.add(pot);
        }
      } else if (def.kind === 'bush') {
        const b1 = new THREE.Mesh(track(new THREE.DodecahedronGeometry(0.82, 0)), mats.bush);
        b1.scale.set(1.22, 0.85, 1.12);
        b1.position.y = 0.56;
        b1.castShadow = true;
        visualGroup.add(b1);
      } else if (def.kind === 'mailbox') {
        const post = new THREE.Mesh(track(new THREE.BoxGeometry(0.16, 1.2, 0.16)), mats.post);
        post.position.y = 0.6;
        post.castShadow = true;
        visualGroup.add(post);
        const box = new THREE.Mesh(track(new THREE.BoxGeometry(0.38, 0.32, 0.62)), mats.mailbox);
        box.position.y = 1.28;
        box.castShadow = true;
        visualGroup.add(box);
      } else if (def.kind === 'pumpkin') {
        const pump = new THREE.Mesh(track(new THREE.DodecahedronGeometry(0.5, 0)), mats.pumpkin);
        pump.scale.set(1.15, 0.85, 1.15);
        pump.position.y = 0.4;
        pump.castShadow = true;
        visualGroup.add(pump);
      } else if (def.kind === 'boulder') {
        const rock = new THREE.Mesh(track(new THREE.DodecahedronGeometry(0.88, 0)), mats.boulder);
        rock.scale.set(1.3, 0.72, 1.05);
        rock.position.y = 0.52;
        rock.rotation.y = def.yaw;
        rock.castShadow = true;
        rock.receiveShadow = true;
        visualGroup.add(rock);
      } else if (def.kind === 'dock') {
        grp.rotation.y = def.yaw;
        const deck = new THREE.Mesh(track(new THREE.BoxGeometry(2.6, 0.22, 1.85)), mats.dock);
        deck.position.y = 0.34;
        deck.castShadow = true;
        deck.receiveShadow = true;
        visualGroup.add(deck);
        for (const pz of [-0.78, 0.78]) {
          const post = new THREE.Mesh(track(new THREE.CylinderGeometry(0.1, 0.12, 0.85, 6)), mats.post);
          post.position.set(1.05, 0.42, pz);
          visualGroup.add(post);
        }
      } else {
        const bed = new THREE.Mesh(track(new THREE.BoxGeometry(2.1, 0.52, 1.3)), mats.cart);
        bed.position.y = 0.76;
        bed.castShadow = true;
        visualGroup.add(bed);
        for (const wz of [-0.72, 0.72]) {
          const wheel = new THREE.Mesh(track(new THREE.CylinderGeometry(0.46, 0.46, 0.16, 8)), mats.post);
          wheel.rotation.x = Math.PI / 2;
          wheel.position.set(0, 0.46, wz);
          visualGroup.add(wheel);
        }
      }

      grp.visible = !destroyed;
      grp.updateMatrix();
      grp.matrixAutoUpdate = false;
      chunk.slot.detailGroup.add(grp);

      const prop: DestructibleProp = {
        id: def.id,
        localId: def.localId,
        group: grp,
        visualGroup,
        x: def.x,
        z: def.z,
        radius,
        destroyed,
        color,
        assetSwap,
      };
      chunk.props.push(prop);

      if (assetSwap && !destroyed && !cachedTemplate) {
        void this.assetLibrary.loadAsset(assetSwap.key).then((template) => {
          if (!template || this.disposed || chunk.slot.generation !== gen || prop.destroyed) return;
          const { group: glbGroup } = this.assetLibrary.instantiateFitted(template, assetSwap!.fit);
          prop.visualGroup.clear();
          prop.visualGroup.add(glbGroup);
          if (chunk.currentLod !== 0 || !this.realShadowsEnabled || !chunk.lastShadowActive) {
            this.setGroupCastShadow(glbGroup, false);
          }
        });
      }
    });
  }

  private populateChunkGrassAndFlowers(chunk: ActiveChunk): void {
    const { bp, slot } = chunk;
    const rand = hashChunkPrng(bp.worldSeed, bp.cx, bp.cz, 8080);
    const minX = bp.centerX - CHUNK_HALF + 0.45;
    const maxX = bp.centerX + CHUNK_HALF - 0.45;
    const minZ = bp.centerZ - CHUNK_HALF + 0.45;
    const maxZ = bp.centerZ + CHUNK_HALF - 0.45;

    const tufts: Array<{
      x: number;
      z: number;
      sx: number;
      sy: number;
      rotY: number;
      leanX: number;
      leanZ: number;
      tintIdx: number;
    }> = [];

    const pushTuft = (gx: number, gz: number, baseScale = 1.0) => {
      if (tufts.length >= this.grassCapacity) return;
      if (gx < minX || gx > maxX || gz < minZ || gz > maxZ) return;
      if (sampleChunkTerrainMask(bp, gx, gz).blocked) return;
      const sx = baseScale * (0.86 + rand() * 0.34);
      const sy = baseScale * (0.76 + rand() * 0.44);
      tufts.push({
        x: gx,
        z: gz,
        sx,
        sy,
        rotY: rand() * Math.PI * 2,
        leanX: (rand() - 0.5) * 0.12,
        leanZ: (rand() - 0.5) * 0.12,
        tintIdx: Math.floor(rand() * GRASS_TINTS.length),
      });
    };

    const pushCluster = (
      cx: number,
      cz: number,
      count: number,
      spread: number,
      baseScale: number,
    ) => {
      for (let i = 0; i < count && tufts.length < this.grassCapacity; i++) {
        const ang = rand() * Math.PI * 2;
        const rad = Math.sqrt(rand()) * spread;
        pushTuft(cx + Math.cos(ang) * rad, cz + Math.sin(ang) * rad, baseScale * (0.85 + rand() * 0.3));
      }
    };

    // 1. Natural clustered anchors hugging trees, fences, poles, pond rims & buildings
    for (const t of chunk.trees) {
      pushCluster(t.x, t.z, this.isMobile ? 4 : 6, 2.35, 1.12);
    }

    for (const f of chunk.fences) {
      if (rand() < 0.72) {
        pushCluster(f.x, f.z, this.isMobile ? 2 : 3, 1.15, 1.05);
      }
    }

    for (const p of chunk.poles) {
      pushCluster(p.x, p.z, this.isMobile ? 3 : 4, 1.1, 1.08);
    }

    for (const pond of bp.ponds) {
      const ringClusters = this.isMobile ? 5 : 8;
      for (let i = 0; i < ringClusters; i++) {
        const ang = (i / ringClusters) * Math.PI * 2 + rand() * 0.35;
        const rx = pond.x + Math.cos(ang) * (pond.rx + 1.45);
        const rz = pond.z + Math.sin(ang) * (pond.rz + 1.45);
        pushCluster(rx, rz, 3, 0.9, 1.15);
      }
    }

    for (const b of bp.buildings) {
      for (let side = 0; side < 4; side++) {
        const frac = (rand() - 0.5) * 1.4;
        const bx =
          side === 2 ? b.x - b.halfW - 1.15 : side === 3 ? b.x + b.halfW + 1.15 : b.x + frac * b.halfW;
        const bz =
          side === 0 ? b.z - b.halfD - 1.15 : side === 1 ? b.z + b.halfD + 1.15 : b.z + frac * b.halfD;
        pushCluster(bx, bz, 2, 0.85, 1.02);
      }
    }

    // 2. Charming clustered meadow pockets (not a noisy uniform carpet!)
    const maxAttempts = this.grassCapacity * 3;
    for (let attempt = 0; attempt < maxAttempts && tufts.length < this.grassCapacity; attempt++) {
      const cx = minX + rand() * (maxX - minX);
      const cz = minZ + rand() * (maxZ - minZ);
      const mask = sampleChunkTerrainMask(bp, cx, cz);
      if (mask.blocked) continue;
      const wildScore = Math.max(
        0,
        Math.min(
          1,
          worldDensityFbm(cx, cz) * 0.55 +
            worldHeightFbm(cx, cz) * 0.30 +
            mask.wildEdge * 0.45 +
            mask.roadTransition * 0.25,
        ),
      );
      if (wildScore < 0.34 && rand() > 0.28) continue;
      const clusterSize = wildScore > 0.62 ? (this.isMobile ? 3 : 5) : 2 + Math.floor(rand() * 2);
      const baseScale = wildScore > 0.65 ? 1.08 : 0.86 + wildScore * 0.22;
      pushCluster(cx, cz, clusterSize, 1.15, baseScale);
    }

    // Deterministically shuffle so Low/Med/High/Ultra & Mid-ring LOD thin every meadow evenly!
    for (let i = tufts.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = tufts[i];
      tufts[i] = tufts[j];
      tufts[j] = tmp;
    }

    for (let i = 0; i < tufts.length; i++) {
      const g = tufts[i];
      _pos.set(g.x, 0, g.z);
      _euler.set(g.leanX, g.rotY, g.leanZ);
      _quat.setFromEuler(_euler);
      _scale.set(g.sx, g.sy, g.sx);
      _mat4.compose(_pos, _quat, _scale);
      slot.grassMesh.setMatrixAt(i, _mat4);
      slot.grassMesh.setColorAt(i, GRASS_TINTS[g.tintIdx]);
    }

    slot.grassMaxCount = tufts.length;
    const initGrass = Math.max(0, Math.round(tufts.length * this.grassDensityScale));
    slot.grassMesh.count = initGrass;
    slot.grassMesh.visible = initGrass > 0;
    slot.grassMesh.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(bp.centerX, 1.0, bp.centerZ),
      Math.hypot(CHUNK_HALF + 1.5, CHUNK_HALF + 1.5, 2.2),
    );
    slot.grassMesh.instanceMatrix.needsUpdate = true;
    if (slot.grassMesh.instanceColor) slot.grassMesh.instanceColor.needsUpdate = true;

    // Wildflower accents in flowerbeds + sunny meadow bouquets
    let flowerCount = 0;
    const pushFlower = (fx: number, fz: number, scale: number, colIdx: number) => {
      if (flowerCount >= this.flowerCapacity) return;
      _pos.set(fx, 0, fz);
      _euler.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
      _quat.setFromEuler(_euler);
      _scale.setScalar(scale);
      _mat4.compose(_pos, _quat, _scale);
      slot.flowerMesh.setMatrixAt(flowerCount, _mat4);
      slot.flowerMesh.setColorAt(flowerCount, FLOWER_PALETTE[colIdx % FLOWER_PALETTE.length]);
      flowerCount++;
    };

    for (const fb of bp.flowerBeds) {
      const n = this.isMobile ? 16 : 26;
      for (let i = 0; i < n; i++) {
        pushFlower(
          fb.x + (rand() - 0.5) * fb.w,
          fb.z + (rand() - 0.5) * fb.d,
          0.9 + rand() * 0.5,
          Math.floor(rand() * FLOWER_PALETTE.length),
        );
      }
    }

    const flowerAttempts = this.flowerCapacity * 4;
    for (let attempt = 0; attempt < flowerAttempts && flowerCount < this.flowerCapacity; attempt++) {
      const fx = minX + rand() * (maxX - minX);
      const fz = minZ + rand() * (maxZ - minZ);
      const mask = sampleChunkTerrainMask(bp, fx, fz);
      if (mask.blocked) continue;
      if (rand() > 0.25 + worldDensityFbm(fx + 31.4, fz - 22.8) * 0.55) continue;
      pushFlower(fx, fz, 0.78 + rand() * 0.58, Math.floor(rand() * FLOWER_PALETTE.length));
    }

    slot.flowerMaxCount = flowerCount;
    const initFlowers = Math.max(0, Math.round(flowerCount * this.grassDensityScale));
    slot.flowerMesh.count = initFlowers;
    slot.flowerMesh.visible = initFlowers > 0;
    slot.flowerMesh.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(bp.centerX, 0.8, bp.centerZ),
      Math.hypot(CHUNK_HALF + 1.5, CHUNK_HALF + 1.5, 2.0),
    );
    slot.flowerMesh.instanceMatrix.needsUpdate = true;
    if (slot.flowerMesh.instanceColor) slot.flowerMesh.instanceColor.needsUpdate = true;
  }

  /**
   * Builds an indexed 56-vertex (70-triangle) chunky pixel-art voxel grass tuft composed of
   * 4 thick stepped 3D blade clumps (0.19-0.26u wide) with outward CCW winding (FrontSide culling!).
   * Cuts vertex shader invocations by 76.7% (240 -> 56 verts) while keeping the exact silhouette
   * and harmonized colors: `#3d6325 -> #528032 -> #88b335 -> #b2d442 -> #cbe058`.
   */
  private buildGrassTuftGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const heights: number[] = [];
    const indices: number[] = [];

    const cRoot = new THREE.Color('#3d6325');
    const cLow = new THREE.Color('#528032');
    const cMid = new THREE.Color('#88b335');
    const cHigh = new THREE.Color('#b2d442');
    const cTip = new THREE.Color('#cbe058');

    const MAX_H = 0.96;

    const pushV = (
      x: number,
      y: number,
      z: number,
      nx: number,
      ny: number,
      nz: number,
      col: THREE.Color,
      shade: number,
    ) => {
      const nLen = Math.hypot(nx, ny, nz) || 1;
      positions.push(x, y, z);
      normals.push(nx / nLen, ny / nLen, nz / nLen);
      colors.push(col.r * shade, col.g * shade, col.b * shade);
      heights.push(Math.max(0, Math.min(1, y / MAX_H)));
    };

    const addVoxelStep = (
      cx: number,
      cz: number,
      yaw: number,
      w: number,
      d: number,
      y0: number,
      y1: number,
      colBot: THREE.Color,
      colTop: THREE.Color,
    ) => {
      const hw = w * 0.5;
      const hd = d * 0.5;
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const base = positions.length / 3;

      const xformP = (lx: number, ly: number, lz: number): [number, number, number] => [
        cx + lx * cy + lz * sy,
        ly,
        cz - lx * sy + lz * cy,
      ];
      const xformN = (lx: number, ly: number, lz: number): [number, number, number] => [
        lx * cy + lz * sy,
        ly,
        -lx * sy + lz * cy,
      ];

      const b0 = xformP(-hw, y0, hd);
      const b1 = xformP(hw, y0, hd);
      const b2 = xformP(hw, y0, -hd);
      const b3 = xformP(-hw, y0, -hd);
      const t0 = xformP(-hw, y1, hd);
      const t1 = xformP(hw, y1, hd);
      const t2 = xformP(hw, y1, -hd);
      const t3 = xformP(-hw, y1, -hd);

      const nb0 = xformN(-0.66, 0.28, 0.66);
      const nb1 = xformN(0.66, 0.28, 0.66);
      const nb2 = xformN(0.66, 0.28, -0.66);
      const nb3 = xformN(-0.66, 0.28, -0.66);
      const nt0 = xformN(-0.42, 0.80, 0.42);
      const nt1 = xformN(0.42, 0.80, 0.42);
      const nt2 = xformN(0.42, 0.80, -0.42);
      const nt3 = xformN(-0.42, 0.80, -0.42);

      // Bottom ring (0..3)
      pushV(b0[0], b0[1], b0[2], nb0[0], nb0[1], nb0[2], colBot, 0.94);
      pushV(b1[0], b1[1], b1[2], nb1[0], nb1[1], nb1[2], colBot, 0.96);
      pushV(b2[0], b2[1], b2[2], nb2[0], nb2[1], nb2[2], colBot, 0.92);
      pushV(b3[0], b3[1], b3[2], nb3[0], nb3[1], nb3[2], colBot, 0.90);
      // Top ring (4..7)
      pushV(t0[0], t0[1], t0[2], nt0[0], nt0[1], nt0[2], colTop, 1.03);
      pushV(t1[0], t1[1], t1[2], nt1[0], nt1[1], nt1[2], colTop, 1.03);
      pushV(t2[0], t2[1], t2[2], nt2[0], nt2[1], nt2[2], colTop, 1.03);
      pushV(t3[0], t3[1], t3[2], nt3[0], nt3[1], nt3[2], colTop, 1.03);

      // Verified outward CCW faces: +Z, +X, -Z, -X, +Y (bottom face skipped)
      indices.push(
        base + 0, base + 1, base + 5, base + 0, base + 5, base + 4,
        base + 1, base + 2, base + 6, base + 1, base + 6, base + 5,
        base + 2, base + 3, base + 7, base + 2, base + 7, base + 6,
        base + 3, base + 0, base + 4, base + 3, base + 4, base + 7,
        base + 4, base + 5, base + 6, base + 4, base + 6, base + 7,
      );
    };

    // 4 chunky stepped pixel-art voxel blades (3×2-step + 1×1-step = 56 verts, 70 tris total!)
    const clumps = [
      { ox: 0.0, oz: -0.06, yaw: 0.25, w: 0.26, d: 0.11, h: 0.94, leanOut: 0.07, twoStep: true },
      { ox: -0.13, oz: 0.05, yaw: 2.02, w: 0.23, d: 0.10, h: 0.78, leanOut: 0.06, twoStep: true },
      { ox: 0.14, oz: 0.04, yaw: 3.92, w: 0.22, d: 0.10, h: 0.66, leanOut: 0.06, twoStep: true },
      { ox: 0.02, oz: 0.14, yaw: 5.58, w: 0.19, d: 0.09, h: 0.48, leanOut: 0.04, twoStep: false },
    ];

    for (const c of clumps) {
      if (c.twoStep) {
        const yMid = c.h * 0.54;
        addVoxelStep(c.ox, c.oz, c.yaw, c.w, c.d, 0, yMid, cRoot, cMid);
        const shiftX = Math.sin(c.yaw) * c.leanOut;
        const shiftZ = Math.cos(c.yaw) * c.leanOut;
        addVoxelStep(c.ox + shiftX, c.oz + shiftZ, c.yaw, c.w * 0.66, c.d * 0.92, yMid - 0.02, c.h, cHigh, cTip);
      } else {
        addVoxelStep(c.ox, c.oz, c.yaw, c.w, c.d, 0, c.h, cRoot, cLow);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('aTuftColor', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('aVertHeight', new THREE.Float32BufferAttribute(heights, 1));
    geo.setIndex(indices);
    return geo;
  }

  private buildWildflowerClusterGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const petals: number[] = [];
    const pushTri = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      isPetal: number,
    ) => {
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      petals.push(isPetal, isPetal, isPetal);
    };

    pushTri(-0.08, 0, 0, 0.08, 0, 0, 0.02, 0.56, 0.02, 0);
    pushTri(0, 0, -0.08, 0, 0, 0.08, -0.03, 0.52, -0.02, 0);
    const blooms: Array<[number, number, number, number]> = [
      [0.03, 0.56, 0.02, 0.16],
      [-0.12, 0.48, 0.09, 0.13],
      [0.11, 0.46, -0.1, 0.125],
    ];
    for (const [cx, cy, cz, r] of blooms) {
      pushTri(cx - r, cy - r * 0.3, cz, cx + r, cy - r * 0.3, cz, cx, cy + r * 0.95, cz + r * 0.25, 1);
      pushTri(cx, cy - r * 0.3, cz - r, cx, cy - r * 0.3, cz + r, cx + r * 0.22, cy + r * 0.9, cz, 1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('aPetal', new THREE.Float32BufferAttribute(petals, 1));
    return geo;
  }

  public trampleCropsAt(
    x: number,
    z: number,
    radius: number,
    stats: DestructionStats,
    onCropFlatten?: (cx: number, cz: number) => void,
  ): void {
    const pad = radius + 0.6;
    const chunks = this.getOverlappingChunks(x - pad, x + pad, z - pad, z + pad);
    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci];
      if (chunk.crops.length === 0) continue;
      const dirtyKinds = new Set<CropKind>();
      for (const crop of chunk.crops) {
        if (crop.trampled) continue;
        if (circleOverlap(x, z, radius, crop.x, crop.z, 0.55)) {
          crop.trampled = true;
          this.writeChunkCropMatrix(chunk, crop);
          dirtyKinds.add(crop.kind);
          this.streamController.recordTrampledCrop(chunk.key, crop.cropIdx);
          registerDestruction(stats, 'crops', 1);
          onCropFlatten?.(crop.x, crop.z);
        }
      }
      if (dirtyKinds.size > 0) this.markChunkCropDirty(chunk, dirtyKinds);
    }
  }

  private damageBuilding(
    chunk: ActiveChunk,
    b: DestructibleBuilding,
    damage: number,
    dirX: number,
    dirZ: number,
    originX: number,
    originZ: number,
    hitCooldownSec: number,
    stats: DestructionStats,
    callbacks: HitCallbacks,
  ): boolean {
    if (b.hp <= 0 || b.collapsing || b.collapsed) return false;
    if (hitCooldownSec > 0 && b.damageCooldown > 0) return false;

    const effectiveDmg = Math.max(1, Math.round(damage));
    b.hp = Math.max(0, b.hp - effectiveDmg);
    b.damageCooldown = Math.max(b.damageCooldown, hitCooldownSec);
    this.streamController.recordBuildingHp(chunk.key, b.localId, b.hp);

    const pushX = dirX !== 0 || dirZ !== 0 ? dirX : b.x - originX;
    const pushZ = dirX !== 0 || dirZ !== 0 ? dirZ : b.z - originZ;
    const len = Math.hypot(pushX, pushZ) || 1;
    const ndx = pushX / len;
    const ndz = pushZ / len;

    const ev: BuildingDamageEvent = {
      id: b.id,
      x: b.x,
      z: b.z,
      halfW: b.halfW,
      halfD: b.halfD,
      height: b.height,
      tier: b.tier,
      material: b.material,
      debrisColors: b.debrisColors,
      destroyed: b.hp <= 0,
      dirX: ndx,
      dirZ: ndz,
    };

    if (b.hp > 0) {
      b.hitShakeTimer = 0.18;
      const dmgRatio = 1 - b.hp / b.maxHp;
      for (const entry of b.tintableMaterials) {
        entry.mat.color.copy(entry.baseColor).lerp(_charColor, dmgRatio * 0.44);
      }
      callbacks.onBuildingDamage?.(ev);
    } else {
      b.solid = false;
      b.collapsing = true;
      b.collapseTimer = 0;
      b.hitShakeTimer = 0;
      this.ensureBuildingRubbleBuilt(b);
      b.fallDirX = ndx;
      b.fallDirZ = ndz;
      b.fallYaw = Math.atan2(ndx, ndz);
      b.fallAngle = 0;
      b.fallVel = 2.4;
      b.toppleSlamFired = false;

      const scorePts = b.tier === 3 ? 60 : 25;
      registerDestruction(stats, 'buildings', scorePts);
      callbacks.onBuildingCollapse?.(ev);
    }

    return true;
  }

  private damageTree(
    chunk: ActiveChunk,
    tree: FarmTree,
    damage: number,
    dirX: number,
    dirZ: number,
    originX: number,
    originZ: number,
    hitCooldownSec: number,
    stats: DestructionStats,
    callbacks: HitCallbacks,
    isFire = false,
  ): boolean {
    if (tree.destroyed) return false;
    if (hitCooldownSec > 0 && tree.damageCooldown > 0) return false;

    const effectiveDmg = Math.max(1, Math.round(damage));
    tree.hp = Math.max(0, tree.hp - effectiveDmg);
    tree.damageCooldown = Math.max(tree.damageCooldown, hitCooldownSec);
    tree.smokeClingTimer = 9.0;

    const pushX = dirX !== 0 || dirZ !== 0 ? dirX : tree.x - originX;
    const pushZ = dirX !== 0 || dirZ !== 0 ? dirZ : tree.z - originZ;
    const len = Math.hypot(pushX, pushZ) || 1;
    const ndx = pushX / len;
    const ndz = pushZ / len;

    if (tree.hp > 0) {
      tree.shakeAmp = Math.min(0.28, tree.shakeAmp + 0.22);
      if (!tree.hasBeenHit) {
        tree.hasBeenHit = true;
        this.streamController.recordHitTree(chunk.key, tree.localId);
        registerDestruction(stats, 'trees', 5);
      }
      this.burnMask.addBurnBrush(
        tree.x,
        tree.z,
        1.9 * tree.scale,
        isFire ? 0.55 : 0.32,
        isFire ? 0.5 : 0.36,
        0.95,
        0.9,
      );
      callbacks.onTreeHit(tree.x, tree.canopyY, tree.z);
    } else {
      tree.destroyed = true;
      tree.falling = true;
      tree.fallYaw = Math.atan2(ndx, ndz);
      tree.fallAngle = 0;
      tree.fallVel = 2.6;
      tree.shakeAmp = 0;
      tree.wasShaking = false;
      tree.blobShadow.visible = false;
      tree.stumpMesh.visible = true;
      this.streamController.recordDestroyedTree(chunk.key, tree.localId);
      registerDestruction(stats, 'trees', tree.hasBeenHit ? 8 : 12);
      tree.hasBeenHit = true;
      this.burnMask.stampBurn(tree.x, tree.z, 2.2 * tree.scale, 0.85, 0.9);
      if (callbacks.onTreeFall) {
        callbacks.onTreeFall(tree.x, tree.canopyY, tree.z, ndx, ndz, tree.scale);
      } else {
        callbacks.onTreeHit(tree.x, tree.canopyY, tree.z);
      }
    }

    return true;
  }

  public applyDestructionArea(
    x: number,
    z: number,
    radius: number,
    dirX: number,
    dirZ: number,
    stats: DestructionStats,
    callbacks: HitCallbacks,
    damage = 1,
    hitCooldownSec = 0,
  ): number {
    let hits = 0;
    const pad = radius + 7.5;
    const chunks = this.getOverlappingChunks(x - pad, x + pad, z - pad, z + pad);

    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci];

      for (const b of chunk.buildings) {
        if (b.hp <= 0) continue;
        if (circleIntersectsCollider(x, z, radius, b)) {
          if (this.damageBuilding(chunk, b, damage, dirX, dirZ, x, z, hitCooldownSec, stats, callbacks)) {
            hits++;
          }
        }
      }

      for (const pole of chunk.poles) {
        if (pole.destroyed) continue;
        if (circleOverlap(x, z, radius, pole.x, pole.z, 0.9)) {
          pole.destroyed = true;
          this.streamController.recordDestroyedPole(chunk.key, pole.localId);
          const pushX = dirX !== 0 || dirZ !== 0 ? dirX : pole.x - x;
          const pushZ = dirX !== 0 || dirZ !== 0 ? dirZ : pole.z - z;
          const len = Math.hypot(pushX, pushZ) || 1;
          pole.fallDirX = pushX / len;
          pole.fallDirZ = pushZ / len;
          pole.fallYaw = Math.atan2(pole.fallDirX, pole.fallDirZ);
          pole.fallVel = 2.6;
          hits++;
          registerDestruction(stats, 'poles', 10);
          callbacks.onPoleSnap(pole.x, pole.height - 0.6, pole.z);

          const toSnap = findSpansToSnap(chunk.spans, pole.id);
          for (const snapInfo of toSnap) {
            const span = chunk.spans.find((s) => s.id === snapInfo.id);
            if (span) {
              span.snapped = true;
              const neighbor = chunk.poleMap.get(snapInfo.danglingFromPoleId);
              span.danglingFrom = neighbor && !neighbor.destroyed ? neighbor.id : null;
              span.swingAmp = 0.85;
            }
          }
        }
      }

      let fenceDirty = false;
      for (const fence of chunk.fences) {
        if (fence.destroyed) continue;
        if (circleOverlap(x, z, radius, fence.x, fence.z, 1.2)) {
          fence.destroyed = true;
          this.streamController.recordDestroyedFence(chunk.key, fence.localId);
          this.writeFenceSegment(chunk.slot, fence);
          fenceDirty = true;
          hits++;
          registerDestruction(stats, 'fences', 3);
          callbacks.onWoodBreak(fence.x, fence.z, fence.color);
        }
      }
      if (fenceDirty) {
        chunk.slot.woodFencePostMesh.instanceMatrix.needsUpdate = true;
        chunk.slot.woodFenceRailMesh.instanceMatrix.needsUpdate = true;
        chunk.slot.stoneWallMesh.instanceMatrix.needsUpdate = true;
      }

      for (const prop of chunk.props) {
        if (prop.destroyed) continue;
        if (circleOverlap(x, z, radius, prop.x, prop.z, prop.radius)) {
          prop.destroyed = true;
          prop.group.visible = false;
          this.streamController.recordDestroyedProp(chunk.key, prop.localId);
          hits++;
          registerDestruction(stats, 'props', 4);
          callbacks.onWoodBreak(prop.x, prop.z, prop.color);
        }
      }

      for (const tree of chunk.trees) {
        if (circleOverlap(x, z, radius + 0.5, tree.x, tree.z, tree.radius)) {
          if (
            this.damageTree(chunk, tree, damage, dirX, dirZ, x, z, hitCooldownSec, stats, callbacks, false)
          ) {
            hits++;
          }
        }
      }
    }

    this.trampleCropsAt(x, z, radius + 0.6, stats, callbacks.onCropFlatten);
    return hits;
  }

  public applyWingSkimSwath(
    originX: number,
    originZ: number,
    dirX: number,
    dirZ: number,
    halfWidth: number,
    stats: DestructionStats,
    callbacks: HitCallbacks & {
      onWingSideBurst?: (x: number, z: number, color: number, sideDirX: number, sideDirZ: number) => void;
    },
    structureDamage = 4,
  ): {
    hits: number;
    tier1BlastPoints: Array<{ x: number; z: number }>;
    structureBlastPoints: Array<{ x: number; z: number; tier: 2 | 3 }>;
    blockedByTier3: BuildingDamageEvent | null;
  } {
    let hits = 0;
    const tier1BlastPoints: Array<{ x: number; z: number }> = [];
    const structureBlastPoints: Array<{ x: number; z: number; tier: 2 | 3 }> = [];
    let blockedByTier3: BuildingDamageEvent | null = null;
    const perpX = -dirZ;
    const perpZ = dirX;
    const qRad = halfWidth + 9.0;
    const chunks = this.getOverlappingChunks(originX - qRad, originX + qRad, originZ - qRad, originZ + qRad);

    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci];

      for (const b of chunk.buildings) {
        if (b.hp <= 0) continue;
        const effRadius = Math.max(b.halfW, b.halfD) * 0.9;
        const check = pointInWingSwath(originX, originZ, dirX, dirZ, b.x, b.z, effRadius, halfWidth, 2.8, 1.5);
        if (!check.hit) continue;

        const cd = b.tier === 3 ? 0.45 : 0;
        if (this.damageBuilding(chunk, b, structureDamage, dirX, dirZ, originX, originZ, cd, stats, callbacks)) {
          hits++;
          structureBlastPoints.push({ x: b.x, z: b.z, tier: b.tier });
        }

        if (
          b.tier === 3 &&
          b.hp > 0 &&
          circleIntersectsCollider(originX, originZ, BEAST_COLLISION_RADIUS + 0.65, b)
        ) {
          blockedByTier3 = {
            id: b.id,
            x: b.x,
            z: b.z,
            halfW: b.halfW,
            halfD: b.halfD,
            height: b.height,
            tier: b.tier,
            material: b.material,
            debrisColors: b.debrisColors,
            destroyed: false,
            dirX,
            dirZ,
          };
        }
      }

      for (const pole of chunk.poles) {
        if (pole.destroyed) continue;
        const check = pointInWingSwath(originX, originZ, dirX, dirZ, pole.x, pole.z, 0.95, halfWidth);
        if (!check.hit) continue;
        pole.destroyed = true;
        this.streamController.recordDestroyedPole(chunk.key, pole.localId);
        const fx = dirX * 0.65 + perpX * check.perpSide * 0.76;
        const fz = dirZ * 0.65 + perpZ * check.perpSide * 0.76;
        const flen = Math.hypot(fx, fz) || 1;
        pole.fallDirX = fx / flen;
        pole.fallDirZ = fz / flen;
        pole.fallYaw = Math.atan2(pole.fallDirX, pole.fallDirZ);
        pole.fallVel = 3.2;
        hits++;
        tier1BlastPoints.push({ x: pole.x, z: pole.z });
        registerDestruction(stats, 'poles', 10);
        callbacks.onPoleSnap(pole.x, pole.height - 0.6, pole.z);

        const toSnap = findSpansToSnap(chunk.spans, pole.id);
        for (const snapInfo of toSnap) {
          const span = chunk.spans.find((s) => s.id === snapInfo.id);
          if (span) {
            span.snapped = true;
            const neighbor = chunk.poleMap.get(snapInfo.danglingFromPoleId);
            span.danglingFrom = neighbor && !neighbor.destroyed ? neighbor.id : null;
            span.swingAmp = 0.95;
          }
        }
      }

      let fenceDirty = false;
      for (const fence of chunk.fences) {
        if (fence.destroyed) continue;
        const check = pointInWingSwath(originX, originZ, dirX, dirZ, fence.x, fence.z, 1.25, halfWidth);
        if (!check.hit) continue;
        fence.destroyed = true;
        this.streamController.recordDestroyedFence(chunk.key, fence.localId);
        this.writeFenceSegment(chunk.slot, fence);
        fenceDirty = true;
        hits++;
        if (tier1BlastPoints.length < 2) tier1BlastPoints.push({ x: fence.x, z: fence.z });
        registerDestruction(stats, 'fences', 3);
        if (callbacks.onWingSideBurst) {
          callbacks.onWingSideBurst(fence.x, fence.z, fence.color, perpX * check.perpSide, perpZ * check.perpSide);
        } else {
          callbacks.onWoodBreak(fence.x, fence.z, fence.color);
        }
      }
      if (fenceDirty) {
        chunk.slot.woodFencePostMesh.instanceMatrix.needsUpdate = true;
        chunk.slot.woodFenceRailMesh.instanceMatrix.needsUpdate = true;
        chunk.slot.stoneWallMesh.instanceMatrix.needsUpdate = true;
      }

      for (const prop of chunk.props) {
        if (prop.destroyed) continue;
        const check = pointInWingSwath(originX, originZ, dirX, dirZ, prop.x, prop.z, prop.radius, halfWidth);
        if (!check.hit) continue;
        prop.destroyed = true;
        prop.group.visible = false;
        this.streamController.recordDestroyedProp(chunk.key, prop.localId);
        hits++;
        tier1BlastPoints.push({ x: prop.x, z: prop.z });
        registerDestruction(stats, 'props', 4);
        if (callbacks.onWingSideBurst) {
          callbacks.onWingSideBurst(prop.x, prop.z, prop.color, perpX * check.perpSide, perpZ * check.perpSide);
        } else {
          callbacks.onWoodBreak(prop.x, prop.z, prop.color);
        }
      }

      const dirtyKinds = new Set<CropKind>();
      for (const crop of chunk.crops) {
        if (crop.trampled) continue;
        const check = pointInWingSwath(originX, originZ, dirX, dirZ, crop.x, crop.z, 0.65, halfWidth);
        if (!check.hit) continue;
        crop.trampled = true;
        this.writeChunkCropMatrix(chunk, crop);
        dirtyKinds.add(crop.kind);
        this.streamController.recordTrampledCrop(chunk.key, crop.cropIdx);
        hits++;
        registerDestruction(stats, 'crops', 1);
        callbacks.onCropFlatten(crop.x, crop.z);
      }
      if (dirtyKinds.size > 0) this.markChunkCropDirty(chunk, dirtyKinds);

      for (const tree of chunk.trees) {
        const check = pointInWingSwath(originX, originZ, dirX, dirZ, tree.x, tree.z, tree.radius, halfWidth + 0.4);
        if (!check.hit) continue;
        if (
          this.damageTree(chunk, tree, structureDamage, dirX, dirZ, originX, originZ, 0.25, stats, callbacks, true)
        ) {
          hits++;
          if (tier1BlastPoints.length < 3) {
            tier1BlastPoints.push({ x: tree.x, z: tree.z });
          }
        }
      }
    }

    if (tier1BlastPoints.length > 0 && structureBlastPoints.length === 0) {
      const pt = tier1BlastPoints[0];
      hits += this.applyDestructionArea(pt.x, pt.z, BEAST_WING_TIER1_BLAST_RADIUS, dirX, dirZ, stats, callbacks, 1, 0.35);
    }
    for (const sHit of structureBlastPoints) {
      hits += this.applyDestructionArea(sHit.x, sHit.z, BEAST_WING_STRUCTURE_BLAST_RADIUS, dirX, dirZ, stats, callbacks, 3, 0.28);
    }

    return { hits, tier1BlastPoints, structureBlastPoints, blockedByTier3 };
  }

  public applyDestructionCone(
    originX: number,
    originZ: number,
    dirX: number,
    dirZ: number,
    length: number,
    halfAngleRad: number,
    stats: DestructionStats,
    callbacks: HitCallbacks,
    damage = 1,
    hitCooldownSec = 0.26,
  ): number {
    let hits = 0;
    const cosHalf = Math.cos(halfAngleRad);
    const tipX = originX + dirX * length;
    const tipZ = originZ + dirZ * length;
    const halfSpread = Math.tan(Math.min(1.25, halfAngleRad)) * length + 4.0;
    const minX = Math.min(originX, tipX) - halfSpread;
    const maxX = Math.max(originX, tipX) + halfSpread;
    const minZ = Math.min(originZ, tipZ) - halfSpread;
    const maxZ = Math.max(originZ, tipZ) + halfSpread;
    const chunks = this.getOverlappingChunks(minX, maxX, minZ, maxZ);

    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci];

      for (const b of chunk.buildings) {
        if (b.hp <= 0) continue;
        const effRadius = Math.max(b.halfW, b.halfD) * 0.92;
        if (pointInBreathCone(originX, originZ, dirX, dirZ, b.x, b.z, effRadius, length, cosHalf)) {
          if (this.damageBuilding(chunk, b, damage, dirX, dirZ, originX, originZ, hitCooldownSec, stats, callbacks)) {
            hits++;
          }
        }
      }

      for (const pole of chunk.poles) {
        if (pole.destroyed) continue;
        if (pointInBreathCone(originX, originZ, dirX, dirZ, pole.x, pole.z, 0.9, length, cosHalf)) {
          pole.destroyed = true;
          this.streamController.recordDestroyedPole(chunk.key, pole.localId);
          const len = Math.hypot(dirX, dirZ) || 1;
          pole.fallDirX = dirX / len;
          pole.fallDirZ = dirZ / len;
          pole.fallYaw = Math.atan2(pole.fallDirX, pole.fallDirZ);
          pole.fallVel = 2.6;
          hits++;
          registerDestruction(stats, 'poles', 10);
          callbacks.onPoleSnap(pole.x, pole.height - 0.6, pole.z);

          const toSnap = findSpansToSnap(chunk.spans, pole.id);
          for (const snapInfo of toSnap) {
            const span = chunk.spans.find((s) => s.id === snapInfo.id);
            if (span) {
              span.snapped = true;
              const neighbor = chunk.poleMap.get(snapInfo.danglingFromPoleId);
              span.danglingFrom = neighbor && !neighbor.destroyed ? neighbor.id : null;
              span.swingAmp = 0.85;
            }
          }
        }
      }

      let fenceDirty = false;
      for (const fence of chunk.fences) {
        if (fence.destroyed) continue;
        if (pointInBreathCone(originX, originZ, dirX, dirZ, fence.x, fence.z, 1.2, length, cosHalf)) {
          fence.destroyed = true;
          this.streamController.recordDestroyedFence(chunk.key, fence.localId);
          this.writeFenceSegment(chunk.slot, fence);
          fenceDirty = true;
          hits++;
          registerDestruction(stats, 'fences', 3);
          callbacks.onWoodBreak(fence.x, fence.z, fence.color);
        }
      }
      if (fenceDirty) {
        chunk.slot.woodFencePostMesh.instanceMatrix.needsUpdate = true;
        chunk.slot.woodFenceRailMesh.instanceMatrix.needsUpdate = true;
        chunk.slot.stoneWallMesh.instanceMatrix.needsUpdate = true;
      }

      for (const prop of chunk.props) {
        if (prop.destroyed) continue;
        if (pointInBreathCone(originX, originZ, dirX, dirZ, prop.x, prop.z, prop.radius, length, cosHalf)) {
          prop.destroyed = true;
          prop.group.visible = false;
          this.streamController.recordDestroyedProp(chunk.key, prop.localId);
          hits++;
          registerDestruction(stats, 'props', 4);
          callbacks.onWoodBreak(prop.x, prop.z, prop.color);
        }
      }

      const dirtyKinds = new Set<CropKind>();
      for (const crop of chunk.crops) {
        if (crop.trampled) continue;
        if (pointInBreathCone(originX, originZ, dirX, dirZ, crop.x, crop.z, 0.55, length, cosHalf)) {
          crop.trampled = true;
          this.writeChunkCropMatrix(chunk, crop);
          dirtyKinds.add(crop.kind);
          this.streamController.recordTrampledCrop(chunk.key, crop.cropIdx);
          hits++;
          registerDestruction(stats, 'crops', 1);
          callbacks.onCropFlatten(crop.x, crop.z);
        }
      }
      if (dirtyKinds.size > 0) this.markChunkCropDirty(chunk, dirtyKinds);

      for (const tree of chunk.trees) {
        if (pointInBreathCone(originX, originZ, dirX, dirZ, tree.x, tree.z, tree.radius, length, cosHalf)) {
          if (
            this.damageTree(chunk, tree, damage, dirX, dirZ, originX, originZ, hitCooldownSec, stats, callbacks, true)
          ) {
            hits++;
          }
        }
      }
    }

    return hits;
  }

  public update(
    dt: number,
    elapsed: number,
    onTreeClingSmoke?: (x: number, y: number, z: number) => void,
    onBuildingToppleSlam?: (ev: BuildingDamageEvent) => void,
    beastX?: number,
    beastY?: number,
    beastZ?: number,
    onGrassIgnite?: (x: number, z: number) => void,
    lookDirX?: number,
    lookDirZ?: number,
    onTreeToppleSlam?: (x: number, z: number, scale: number) => void,
  ): void {
    // 0. Mode-aware circular chunk streaming & sliding-window burn mask shift
    if (beastX !== undefined && beastZ !== undefined) {
      let dirX = lookDirX ?? 0;
      let dirZ = lookDirZ ?? 0;
      if (lookDirX === undefined || lookDirZ === undefined) {
        if (this.hasLastBeastPos) {
          const dx = beastX - this.lastBeastX;
          const dz = beastZ - this.lastBeastZ;
          const dLen = Math.hypot(dx, dz);
          if (dLen > 0.005) {
            dirX = dx / dLen;
            dirZ = dz / dLen;
          }
        }
      }
      this.lastBeastX = beastX;
      this.lastBeastZ = beastZ;
      this.hasLastBeastPos = true;

      if (this.horizonSkirtMesh.visible) {
        this.horizonSkirtMesh.position.set(beastX, -0.15, beastZ);
      }

      const maxLoadsPerFrame = this.cameraMode === 'tpp' ? 2 : 1;
      const streamRes = this.streamController.updateFocus(
        beastX,
        beastZ,
        dirX,
        dirZ,
        maxLoadsPerFrame,
      );
      if (streamRes.centerChanged) {
        this.burnMask.shiftWindow(streamRes.centerCx, streamRes.centerCz);
        this.groundBurnUniforms.uBurnMaskOrigin.value.set(
          this.burnMask.originX,
          this.burnMask.originZ,
        );
        this.grassUniforms.uBurnMaskOrigin.value.set(
          this.burnMask.originX,
          this.burnMask.originZ,
        );
        // Bake fuel for any already-loaded outer TPP chunks that just entered the 3x3 burn window
        for (const chunk of this.activeChunks.values()) {
          const inNew =
            Math.max(
              Math.abs(chunk.cx - streamRes.centerCx),
              Math.abs(chunk.cz - streamRes.centerCz),
            ) <= 1;
          const inOld =
            Math.max(
              Math.abs(chunk.cx - streamRes.prevCenterCx),
              Math.abs(chunk.cz - streamRes.prevCenterCz),
            ) <= 1;
          if (inNew && !inOld) {
            this.bakeChunkFuelAndBoosts(chunk);
          }
        }
      }
      for (const unloadKey of streamRes.toUnload) {
        this.unloadChunk(unloadKey);
      }
      for (const coord of streamRes.toLoadBatch) {
        this.loadChunk(coord.cx, coord.cz, true);
      }
    }

    // 1. Update shared GPU grass/wildflower/ground uniforms + cooling burn mask
    this.grassUniforms.uTime.value = elapsed;
    if (beastX !== undefined && beastY !== undefined && beastZ !== undefined) {
      this.grassUniforms.uBeastPos.value.set(beastX, beastY, beastZ);
    }
    this.groundBurnUniforms.uTime.value = elapsed;
    this.burnMask.update(dt, onGrassIgnite);

    // 2. Animate entities & smooth frontier landmark reveal inside active chunks
    const maxFallAngle = Math.PI * 0.485;
    for (const chunk of this.activeChunks.values()) {
      if (chunk.revealTimer < chunk.revealDuration) {
        chunk.revealTimer = Math.min(chunk.revealDuration, chunk.revealTimer + dt);
        const t = chunk.revealTimer / Math.max(0.01, chunk.revealDuration);
        const ease = 1 - Math.pow(1 - t, 3);
        chunk.slot.landmarkGroup.scale.set(1, 0.01 + 0.99 * ease, 1);
      }
      for (const b of chunk.buildings) {
        if (b.damageCooldown > 0) b.damageCooldown = Math.max(0, b.damageCooldown - dt);
        if (b.windmillBlades && b.hp > 0 && !b.collapsing) {
          b.windmillBlades.rotation.z -= dt * 1.15;
        }
        if (b.collapsing) {
          b.collapseTimer += dt;
          const p = Math.min(1, b.collapseTimer / b.collapseDuration);
          if (p >= 0.25) {
            b.rubbleGroup.visible = true;
            const rProg = Math.min(1, (p - 0.25) / 0.45);
            b.rubbleGroup.scale.set(1, 0.12 + 0.88 * rProg, 1);
          }
          if (b.collapseStyle === 'topple') {
            b.fallVel += 12.0 * dt;
            b.fallAngle = Math.min(maxFallAngle, b.fallAngle + b.fallVel * dt);
            b.group.rotation.y = b.fallYaw;
            b.pivot.rotation.set(b.fallAngle, 0, 0);
            const shatterFade = p > 0.72 ? Math.max(0.05, 1 - (p - 0.72) / 0.28) : 1.0;
            b.pivot.scale.set(1 + (1 - shatterFade) * 0.18, shatterFade, 1 + (1 - shatterFade) * 0.18);
            if (!b.toppleSlamFired && b.fallAngle >= maxFallAngle * 0.92) {
              b.toppleSlamFired = true;
              onBuildingToppleSlam?.({
                id: b.id,
                x: b.x + b.fallDirX * b.height * 0.45,
                z: b.z + b.fallDirZ * b.height * 0.45,
                halfW: b.halfW,
                halfD: b.halfD,
                height: b.height,
                tier: b.tier,
                material: b.material,
                debrisColors: b.debrisColors,
                destroyed: true,
                dirX: b.fallDirX,
                dirZ: b.fallDirZ,
              });
            }
          } else {
            const crush = p * p;
            const sy = Math.max(0.06, 1 - crush * 0.94);
            const widen = 1 + crush * 0.16;
            b.pivot.scale.set(widen, sy, widen);
            b.pivot.position.set(
              Math.sin(p * 38) * 0.22 * (1 - p),
              -crush * 0.35,
              Math.cos(p * 31) * 0.22 * (1 - p),
            );
            b.pivot.rotation.set(
              b.dentSignX * 0.24 * crush,
              b.baseYaw + b.dentSignZ * 0.12 * crush,
              b.dentSignZ * 0.28 * crush,
            );
          }
          if (p >= 1) {
            b.collapsing = false;
            b.collapsed = true;
            b.pivot.visible = false;
            b.group.rotation.y = 0;
            b.rubbleGroup.visible = true;
            b.rubbleGroup.scale.set(1, 1, 1);
          }
        } else if (b.hp > 0) {
          const dmgRatio = 1 - b.hp / b.maxHp;
          const dentX = b.dentSignX * dmgRatio * 0.055;
          const dentZ = b.dentSignZ * dmgRatio * 0.065;
          const dentScaleY = 1 - dmgRatio * 0.055;
          if (b.hitShakeTimer > 0) {
            b.hitShakeTimer = Math.max(0, b.hitShakeTimer - dt);
            b.wasShaking = true;
            const k = b.hitShakeTimer / 0.18;
            const amp = 0.26 * k;
            b.pivot.position.set(Math.sin(elapsed * 78) * amp, 0, Math.cos(elapsed * 69) * amp);
            b.pivot.rotation.set(
              dentX + Math.sin(elapsed * 55) * 0.06 * k,
              b.baseYaw,
              dentZ + Math.cos(elapsed * 62) * 0.07 * k,
            );
            b.pivot.scale.set(1 + 0.03 * k, dentScaleY - 0.04 * k, 1 + 0.03 * k);
          } else if (b.wasShaking) {
            b.wasShaking = false;
            b.pivot.position.set(0, 0, 0);
            b.pivot.rotation.set(dentX, b.baseYaw, dentZ);
            b.pivot.scale.set(1, dentScaleY, 1);
          }
        }
      }

      for (const pond of chunk.pondMeshes) {
        pond.position.y = 0.048 + Math.sin(elapsed * 1.8) * 0.012;
      }

      for (const pole of chunk.poles) {
        if (pole.destroyed && (pole.fallAngle < maxFallAngle || Math.abs(pole.fallVel) > 0.05)) {
          pole.fallVel += 11.5 * dt;
          pole.fallAngle += pole.fallVel * dt;
          if (pole.fallAngle >= maxFallAngle) {
            pole.fallAngle = maxFallAngle;
            pole.fallVel = -pole.fallVel * 0.26;
            if (Math.abs(pole.fallVel) < 0.35) pole.fallVel = 0;
          }
          pole.group.rotation.y = pole.fallYaw;
          pole.pivot.rotation.y = 0;
          pole.pivot.rotation.x = pole.fallAngle;
        }
      }

      this.updateChunkPowerLines(chunk, elapsed, dt);

      for (const tree of chunk.trees) {
        if (tree.damageCooldown > 0) {
          tree.damageCooldown = Math.max(0, tree.damageCooldown - dt);
        }
        if (tree.falling) {
          tree.fallVel += 12.5 * dt;
          tree.fallAngle += tree.fallVel * dt;
          tree.group.rotation.set(0, tree.fallYaw, 0);
          tree.visualGroup.rotation.set(tree.fallAngle, 0, 0);
          if (tree.fallAngle >= Math.PI * 0.47) {
            tree.falling = false;
            tree.visualGroup.visible = false;
            tree.group.rotation.set(0, 0, 0);
            tree.visualGroup.rotation.set(0, 0, 0);
            const landX = tree.x + Math.sin(tree.fallYaw) * 2.5 * tree.scale;
            const landZ = tree.z + Math.cos(tree.fallYaw) * 2.5 * tree.scale;
            onTreeToppleSlam?.(landX, landZ, tree.scale);
          }
        } else if (!tree.destroyed) {
          if (tree.shakeAmp > 0.002) {
            tree.wasShaking = true;
            tree.shakePhase += dt * 26;
            tree.shakeAmp *= Math.exp(-3.6 * dt);
            tree.group.rotation.z = Math.sin(tree.shakePhase) * tree.shakeAmp;
            tree.group.rotation.x = Math.cos(tree.shakePhase * 0.8) * tree.shakeAmp * 0.7;
          } else if (tree.wasShaking) {
            tree.wasShaking = false;
            tree.group.rotation.z = 0;
            tree.group.rotation.x = 0;
          }
        }

        if (tree.smokeClingTimer > 0) {
          tree.smokeClingTimer = Math.max(0, tree.smokeClingTimer - dt);
          if (onTreeClingSmoke && Math.random() < dt * 7.5) {
            if (tree.destroyed && !tree.falling) {
              onTreeClingSmoke(
                tree.x + (Math.random() - 0.5) * 1.2,
                0.65 * tree.scale + Math.random() * 0.35,
                tree.z + (Math.random() - 0.5) * 1.2,
              );
            } else {
              onTreeClingSmoke(
                tree.x + (Math.random() - 0.5) * 2.4,
                tree.canopyY + (Math.random() - 0.3) * 1.4,
                tree.z + (Math.random() - 0.5) * 2.4,
              );
            }
          }
        }
      }
    }
  }

  private updateChunkPowerLines(chunk: ActiveChunk, elapsed: number, dt: number): void {
    for (const span of chunk.spans) {
      if (!span.snapped && span.intactBaked) continue;
      if (span.snapped && !span.danglingFrom && span.fallenBaked) continue;

      const poleA = chunk.poleMap.get(span.poleA);
      const poleB = chunk.poleMap.get(span.poleB);
      if (!poleA || !poleB) continue;

      if (span.snapped && span.danglingFrom) {
        const anchor = chunk.poleMap.get(span.danglingFrom);
        if (!anchor || anchor.destroyed) span.danglingFrom = null;
      }

      if (span.snapped) {
        span.swingPhase += dt * 3.8;
        span.swingAmp = Math.max(0.12, span.swingAmp * Math.exp(-0.55 * dt));
      }

      const posAttr = span.lineSegments.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      let cursor = 0;

      for (let w = 0; w < 3; w++) {
        let prevX = 0;
        let prevY = 0;
        let prevZ = 0;
        if (!span.snapped) {
          poleA.pivot.updateMatrixWorld(true);
          poleB.pivot.updateMatrixWorld(true);
          _worldA.copy(poleA.wireAttachOffsets[w]).applyMatrix4(poleA.pivot.matrixWorld);
          _worldB.copy(poleB.wireAttachOffsets[w]).applyMatrix4(poleB.pivot.matrixWorld);

          const sag = 1.05 + w * 0.08 + Math.sin(elapsed * 1.4 + w) * 0.03;
          for (let i = 0; i <= WIRE_SEGMENTS; i++) {
            const t = i / WIRE_SEGMENTS;
            const px = _worldA.x + (_worldB.x - _worldA.x) * t;
            const py = Math.max(0.08, _worldA.y + (_worldB.y - _worldA.y) * t - Math.sin(t * Math.PI) * sag);
            const pz = _worldA.z + (_worldB.z - _worldA.z) * t;
            if (i > 0) {
              arr[cursor++] = prevX; arr[cursor++] = prevY; arr[cursor++] = prevZ;
              arr[cursor++] = px; arr[cursor++] = py; arr[cursor++] = pz;
            }
            prevX = px; prevY = py; prevZ = pz;
          }
        } else if (span.danglingFrom) {
          const anchorPole = chunk.poleMap.get(span.danglingFrom)!;
          const brokenPole = span.danglingFrom === span.poleA ? poleB : poleA;
          anchorPole.pivot.updateMatrixWorld(true);
          _worldA.copy(anchorPole.wireAttachOffsets[w]).applyMatrix4(anchorPole.pivot.matrixWorld);

          const dirX = brokenPole.x - anchorPole.x;
          const dirZ = brokenPole.z - anchorPole.z;
          const len = Math.hypot(dirX, dirZ) || 1;
          const nx = dirX / len;
          const nz = dirZ / len;
          const perpX = -nz;
          const perpZ = nx;
          const cableLen = 6.2 + w * 0.5;
          const sway = Math.sin(span.swingPhase + w * 0.7) * span.swingAmp * 1.8;

          for (let i = 0; i <= WIRE_SEGMENTS; i++) {
            const t = i / WIRE_SEGMENTS;
            const curve = t * t;
            const px = _worldA.x + nx * (t * 2.2) + perpX * (sway * curve);
            const py = Math.max(0.06, _worldA.y - t * cableLen + Math.sin(t * Math.PI) * 0.45);
            const pz = _worldA.z + nz * (t * 2.2) + perpZ * (sway * curve);
            if (i > 0) {
              arr[cursor++] = prevX; arr[cursor++] = prevY; arr[cursor++] = prevZ;
              arr[cursor++] = px; arr[cursor++] = py; arr[cursor++] = pz;
            }
            prevX = px; prevY = py; prevZ = pz;
          }
        } else {
          for (let i = 0; i <= WIRE_SEGMENTS; i++) {
            const t = i / WIRE_SEGMENTS;
            const px = poleA.x + (poleB.x - poleA.x) * t;
            const py = 0.08;
            const pz = poleA.z + (poleB.z - poleA.z) * t + Math.sin(t * Math.PI * 2 + w) * 0.4;
            if (i > 0) {
              arr[cursor++] = prevX; arr[cursor++] = prevY; arr[cursor++] = prevZ;
              arr[cursor++] = px; arr[cursor++] = py; arr[cursor++] = pz;
            }
            prevX = px; prevY = py; prevZ = pz;
          }
        }
      }
      posAttr.needsUpdate = true;

      if (!span.snapped) span.intactBaked = true;
      else if (!span.danglingFrom) span.fallenBaked = true;
    }
  }

  public reset(): void {
    const keys = Array.from(this.activeChunks.keys());
    for (const k of keys) {
      this.unloadChunk(k);
    }

    const nextSeed = (Math.imul(this.streamController.worldSeed + 7919, 1664525) + 1013904223) >>> 0;
    this.streamController.reset(nextSeed);
    this.burnMask.recenter(0, 0);
    this.groundBurnUniforms.uBurnMaskOrigin.value.set(0, 0);
    this.grassUniforms.uBurnMaskOrigin.value.set(0, 0);
    this.hasLastBeastPos = false;
    this.lastBeastX = 0;
    this.lastBeastZ = 0;

    const initialCoords = this.streamController.initImmediate(0, 0);
    for (const c of initialCoords) {
      this.loadChunk(c.cx, c.cz);
    }
  }

  public dispose(): void {
    this.disposed = true;
    const keys = Array.from(this.activeChunks.keys());
    for (const k of keys) {
      this.unloadChunk(k);
    }

    for (const slot of this.allSlots) {
      slot.groundTex.dispose();
      slot.groundMat.dispose();
    }
    this.allSlots.length = 0;
    this.freeSlots.length = 0;

    this.burnMask.dispose();
    this.sharedGroundGeo.dispose();
    this.horizonSkirtGeo.dispose();
    this.horizonSkirtMat.dispose();
    this.grassGeo.dispose();
    this.flowerGeo.dispose();
    this.grassMat.dispose();
    this.flowerMat.dispose();
    this.woodFencePostGeo.dispose();
    this.woodFenceRailGeo.dispose();
    this.stoneWallGeo.dispose();
    this.darkWoodMat.dispose();
    this.woodMat.dispose();
    this.stoneWallMat.dispose();
    this.buildingShadowMat.dispose();
    this.treeShadowGeo.dispose();
    this.treeShadowMat.dispose();
    this.treeStumpGeo.dispose();
    this.treeStumpMat.dispose();
    this.rubbleAshMat.dispose();
    this.rubbleStoneMat.dispose();
    this.rubbleGlassMat.dispose();
    this.rubbleBedGeo.dispose();
    this.rubbleRockGeo.dispose();
    this.rubblePlankGeo.dispose();
    this.rubblePlateGeo.dispose();
    this.wireMat.dispose();
    this.poleMergedMat.dispose();
    this.poleGeoConcrete.dispose();
    this.poleGeoConcreteTrans.dispose();
    this.poleGeoWood.dispose();
    this.poleGeoWoodTrans.dispose();
    this.pondWaterMat.dispose();
    for (const g of Object.values(this.cropFallbackGeos)) g.dispose();

    this.assetLibrary.dispose();
    this.barnWallTex.dispose();
    this.roofMetalTex.dispose();
    this.siloMetalTex.dispose();
    this.ghFrameTex.dispose();
  }
}
