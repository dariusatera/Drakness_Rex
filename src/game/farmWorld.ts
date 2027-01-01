import * as THREE from 'three';
import { WorldBurnMask } from './burnMask';
import {
  FarmAssetKey,
  FarmAssetLibrary,
  FitAssetOptions,
  InstancedGlbBatch,
  TintableMaterialEntry,
} from './farmAssets';
import {
  applyWorldBurnToMaterial,
  createCorrugatedMetalTexture,
  createFarmGroundMaterial,
  createFarmGroundTexture,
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
  DestructionStats,
  StructureCollider,
  StructureCollapseStyle,
  StructureMaterial,
  WORLD_HALF_EXTENT,
} from './types';

export interface UtilityPole {
  id: string;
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
  lines: THREE.Line[];
  wireIndexOffsets: number[];
  intactBaked: boolean;
  fallenBaked: boolean;
}

export interface FenceSegment {
  id: string;
  kind: 'wood' | 'guardrail' | 'stone';
  instanceIndex: number;
  x: number;
  z: number;
  len: number;
  yaw: number;
  destroyed: boolean;
  color: number;
}

type CropKind = 'rice' | 'wheat' | 'corn' | 'cabbage';

export interface CropInstance {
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
  group: THREE.Group;
  visualGroup: THREE.Group;
  x: number;
  z: number;
  radius: number;
  canopyY: number;
  shakeAmp: number;
  shakePhase: number;
  smokeClingTimer: number;
  hasBeenHit: boolean;
  assetKey: FarmAssetKey;
}

export interface DestructibleProp {
  id: string;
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
  tintableMaterials: TintableMaterialEntry[];
  debrisColors: number[];
  assetSwap?: { key: FarmAssetKey; fit: FitAssetOptions };
  damageCooldown: number;
  hitShakeTimer: number;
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
  onBuildingDamage?: (ev: BuildingDamageEvent) => void;
  onBuildingCollapse?: (ev: BuildingDamageEvent) => void;
  onBuildingToppleSlam?: (ev: BuildingDamageEvent) => void;
}

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _worldA = new THREE.Vector3();
const _worldB = new THREE.Vector3();
const _charColor = new THREE.Color(0x231c2b);

export class FarmWorld {
  public readonly root = new THREE.Group();
  public readonly poles: UtilityPole[] = [];
  public readonly spans: PowerSpan[] = [];
  public readonly fences: FenceSegment[] = [];
  public readonly trees: FarmTree[] = [];
  public readonly props: DestructibleProp[] = [];
  public readonly buildings: DestructibleBuilding[] = [];
  public readonly burnMask = new WorldBurnMask(WORLD_HALF_EXTENT);

  private readonly crops: CropInstance[] = [];
  private riceMesh!: THREE.InstancedMesh;
  private wheatMesh!: THREE.InstancedMesh;
  private cornMesh!: THREE.InstancedMesh;
  private cabbageMesh!: THREE.InstancedMesh;
  private readonly grassChunks: Array<{ mesh: THREE.InstancedMesh; maxCount: number }> = [];
  private readonly flowerChunks: Array<{ mesh: THREE.InstancedMesh; maxCount: number }> = [];
  private readonly treeBlobShadows: THREE.Mesh[] = [];
  private realShadowsEnabled = true;
  private grassGeo: THREE.BufferGeometry | null = null;
  private flowerGeo: THREE.BufferGeometry | null = null;
  private grassDensityScale = 1.0;
  private grassUniforms!: LushGrassUniforms;
  private grassMat!: THREE.Material;
  private flowerMat!: THREE.Material;
  private groundTex!: THREE.CanvasTexture;
  private groundMat!: THREE.MeshLambertMaterial;
  private groundBurnUniforms!: FarmGroundBurnUniforms;

  // Upgraded instanced 3D GLB batches for real rice paddies, wheat, corn & cabbages
  private riceGlbBatch: InstancedGlbBatch | null = null;
  private wheatGlbBatch: InstancedGlbBatch | null = null;
  private cornGlbBatch: InstancedGlbBatch | null = null;
  private cabbageGlbBatch: InstancedGlbBatch | null = null;

  // Instanced fence/guardrail/stone-wall batches (locked 60 FPS!)
  private woodFencePostMesh!: THREE.InstancedMesh;
  private woodFenceRailMesh!: THREE.InstancedMesh;
  private guardrailBeamMesh!: THREE.InstancedMesh;
  private guardrailPostMesh!: THREE.InstancedMesh;
  private stoneWallMesh!: THREE.InstancedMesh;
  private pondWaterMesh!: THREE.Mesh;

  private readonly poleMap = new Map<string, UtilityPole>();
  private readonly wireSegments = 10;
  private readonly assetLibrary = new FarmAssetLibrary();
  private disposed = false;

  // Shared corrugated textures reused cleanly across cloned building materials
  private readonly barnWallTex: THREE.CanvasTexture;
  private readonly roofMetalTex: THREE.CanvasTexture;
  private readonly siloMetalTex: THREE.CanvasTexture;
  private readonly ghFrameTex: THREE.CanvasTexture;

  constructor() {
    this.barnWallTex = createCorrugatedMetalTexture('#a83e34', '#862e26', '#612822');
    this.barnWallTex.repeat.set(3, 1);
    this.roofMetalTex = createCorrugatedMetalTexture('#697b86', '#51616c', '#7f5941');
    this.roofMetalTex.repeat.set(4, 2);
    this.siloMetalTex = createCorrugatedMetalTexture('#9aa9b1', '#7d8c95', '#87624c');
    this.siloMetalTex.repeat.set(4, 3);
    this.ghFrameTex = createCorrugatedMetalTexture('#5d7f86', '#4a686e', '#6f5c4e');
    this.ghFrameTex.repeat.set(2, 1);

    this.buildGround();
    this.buildPondAndDock();
    this.buildZone1Barnyard();
    this.buildZone2GreenhouseNursery();
    this.buildZone3OrchardStructures();
    this.buildZone4RoadsideVillage();
    this.buildUtilityPolesAndPowerLines();
    this.buildFencesAndWalls();
    this.buildCrops();
    this.buildTreesAndOrchard();
    this.buildWildflowersAndGrass();
    this.buildBorderTreelineAndHedgerows();
    this.buildFarmProps();
    this.loadAndSwapGlbVisuals();
  }

  public getTotalBuildingCount(): number {
    return this.buildings.length;
  }

  /**
   * Hides legacy fake circular blob shadows under trees whenever real directional shadows are active.
   */
  public setRealShadowsEnabled(enabled: boolean): void {
    this.realShadowsEnabled = enabled;
    for (const s of this.treeBlobShadows) {
      s.visible = !enabled;
    }
  }

  /**
   * Dynamically scales the GPU grass parting radius (e.g. expanded to ~4.2u during Shadow-Wing Skim!).
   */
  public setGrassPartingRadius(radius: number): void {
    if (this.grassUniforms) {
      this.grassUniforms.uBeastRadius.value = radius;
    }
  }

  /**
   * Smoothly scales rendered grass & wildflower instances without reallocating GPU buffers.
   */
  public setGrassDensity(scale: number): void {
    this.grassDensityScale = Math.max(0.1, Math.min(1, scale));
    for (const chunk of this.grassChunks) {
      const nextCount = Math.max(0, Math.round(chunk.maxCount * this.grassDensityScale));
      chunk.mesh.count = nextCount;
      chunk.mesh.visible = nextCount > 0;
    }
    for (const chunk of this.flowerChunks) {
      const nextCount = Math.max(0, Math.round(chunk.maxCount * this.grassDensityScale));
      chunk.mesh.count = nextCount;
      chunk.mesh.visible = nextCount > 0;
    }
  }

  private buildGround(): void {
    this.groundTex = createFarmGroundTexture();
    const groundGeo = new THREE.PlaneGeometry(160, 160);
    groundGeo.rotateX(-Math.PI / 2);
    const groundBundle = createFarmGroundMaterial(
      this.groundTex,
      this.burnMask.texture,
      WORLD_HALF_EXTENT,
    );
    this.groundMat = groundBundle.material;
    this.groundBurnUniforms = groundBundle.uniforms;
    const ground = new THREE.Mesh(groundGeo, this.groundMat);
    ground.receiveShadow = true;
    ground.position.y = 0;
    ground.updateMatrix();
    ground.matrixAutoUpdate = false;
    this.root.add(ground);
  }

  private buildPondAndDock(): void {
    // Shimmering translucent pastel aqua pond surface in Zone 3 SE
    const waterGeo = new THREE.CircleGeometry(7.2, 20);
    waterGeo.rotateX(-Math.PI / 2);
    waterGeo.scale(1.0, 1.0, 0.78);
    const waterMat = new THREE.MeshLambertMaterial({
      color: 0x72c5cc,
      transparent: true,
      opacity: 0.72,
    });
    this.pondWaterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.pondWaterMesh.position.set(36, 0.05, 36);
    this.pondWaterMesh.rotation.y = 0.18;
    this.root.add(this.pondWaterMesh);

    // Cozy sunlit wooden pier / dock edge jutting into the pond (destructible props!)
    const dockWood = new THREE.MeshLambertMaterial({ color: 0x9b744b });
    const postWood = new THREE.MeshLambertMaterial({ color: 0x6f5032 });
    const dockSpots: Array<[number, number]> = [
      [29.2, 34.0],
      [31.0, 34.7],
      [32.8, 35.4],
    ];
    dockSpots.forEach(([dx, dz], idx) => {
      const grp = new THREE.Group();
      grp.position.set(dx, 0, dz);
      grp.rotation.y = -0.35;
      const visualGroup = new THREE.Group();
      grp.add(visualGroup);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.22, 2.3), dockWood);
      deck.position.y = 0.36;
      deck.castShadow = true;
      deck.receiveShadow = true;
      visualGroup.add(deck);
      for (const pz of [-0.95, 0.95]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.85, 6), postWood);
        post.position.set(0.65, 0.42, pz);
        post.castShadow = true;
        visualGroup.add(post);
      }
      this.root.add(grp);
      this.props.push({
        id: `dock_seg_${idx}`,
        group: grp,
        visualGroup,
        x: dx,
        z: dz,
        radius: 1.15,
        destroyed: false,
        color: 0x9b744b,
      });
    });

    // Pond reed clusters along sandy rim
    const reedMat = new THREE.MeshLambertMaterial({ color: 0x5c8b38 });
    const cattailMat = new THREE.MeshLambertMaterial({ color: 0x6b472b });
    const reedSpots: Array<[number, number]> = [
      [31.5, 31.2],
      [38.5, 30.8],
      [42.5, 35.2],
      [40.2, 40.5],
      [32.5, 40.2],
    ];
    for (const [rx, rz] of reedSpots) {
      const rg = new THREE.Group();
      rg.position.set(rx, 0, rz);
      for (let i = 0; i < 4; i++) {
        const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 1.15 + (i % 2) * 0.3, 5), reedMat);
        stalk.position.set((i - 1.5) * 0.22, 0.58, ((i * 3) % 2 - 0.5) * 0.24);
        stalk.rotation.z = (i - 1.5) * 0.08;
        rg.add(stalk);
        if (i % 2 === 0) {
          const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.28, 5), cattailMat);
          tip.position.set(stalk.position.x, 1.05, stalk.position.z);
          rg.add(tip);
        }
      }
      this.root.add(rg);
    }
  }

  /**
   * Registers a destructible Tier 2 or Tier 3 building with cloned per-structure materials
   * (so charring stays isolated), solid AABB collision, and a pre-built walkable charred rubble pile.
   */
  private registerBuilding(cfg: {
    id: string;
    name: string;
    tier: 2 | 3;
    material: StructureMaterial;
    collapseStyle: StructureCollapseStyle;
    x: number;
    z: number;
    halfW: number;
    halfD: number;
    height: number;
    baseYaw?: number;
    debrisColors: number[];
    shadowW?: number;
    shadowD?: number;
    assetSwap?: { key: FarmAssetKey; fit: FitAssetOptions };
    buildPivot: (
      pivot: THREE.Group,
      makeMat: (params: THREE.MeshLambertMaterialParameters) => THREE.MeshLambertMaterial,
    ) => { windmillBlades?: THREE.Group } | void;
  }): DestructibleBuilding {
    const group = new THREE.Group();
    group.position.set(cfg.x, 0, cfg.z);
    this.root.add(group);

    const pivot = new THREE.Group();
    const baseYaw = cfg.baseYaw ?? 0;
    pivot.rotation.y = baseYaw;
    group.add(pivot);

    // Persistent grounded contact shadow stays intact across in-place GLB mesh swap
    this.addBuildingShadow(
      pivot,
      cfg.shadowW ?? cfg.halfW * 2.15,
      cfg.shadowD ?? cfg.halfD * 2.15,
    );

    // Isolated visual container swapped in-place once cached .glb loads (procedural acts as instant fallback!)
    const visualGroup = new THREE.Group();
    pivot.add(visualGroup);

    const tintableMaterials: TintableMaterialEntry[] = [];
    const makeMat = (params: THREE.MeshLambertMaterialParameters) => {
      const mat = new THREE.MeshLambertMaterial(params);
      tintableMaterials.push({ mat, baseColor: mat.color.clone() });
      return mat;
    };

    const extra = cfg.buildPivot(visualGroup, makeMat) ?? {};

    // Pre-built flat walkable charred rubble pile (zero per-collapse geometry allocation!)
    const rubbleGroup = this.createCharredRubblePile(
      cfg.halfW,
      cfg.halfD,
      cfg.material,
      cfg.debrisColors,
    );
    rubbleGroup.visible = false;
    group.add(rubbleGroup);

    const maxHp = cfg.tier === 3 ? 5 : 3;
    const building: DestructibleBuilding = {
      id: cfg.id,
      name: cfg.name,
      tier: cfg.tier,
      material: cfg.material,
      collapseStyle: cfg.collapseStyle,
      x: cfg.x,
      z: cfg.z,
      halfW: cfg.halfW,
      halfD: cfg.halfD,
      radius: Math.hypot(cfg.halfW, cfg.halfD),
      height: cfg.height,
      baseYaw,
      hp: maxHp,
      maxHp,
      solid: true,
      group,
      pivot,
      visualGroup,
      rubbleGroup,
      tintableMaterials,
      debrisColors: cfg.debrisColors,
      assetSwap: cfg.assetSwap,
      damageCooldown: 0,
      hitShakeTimer: 0,
      dentSignX: (this.buildings.length % 2 === 0 ? 1 : -1),
      dentSignZ: (this.buildings.length % 3 === 0 ? 1 : -1),
      collapsing: false,
      collapsed: false,
      collapseTimer: 0,
      collapseDuration: cfg.collapseStyle === 'topple' ? 0.52 : 0.44,
      fallAngle: 0,
      fallVel: 0,
      fallYaw: baseYaw,
      fallDirX: 1,
      fallDirZ: 0,
      toppleSlamFired: false,
      windmillBlades: extra.windmillBlades,
    };

    this.buildings.push(building);
    return building;
  }

  private createCharredRubblePile(
    halfW: number,
    halfD: number,
    material: StructureMaterial,
    debrisColors: readonly number[],
  ): THREE.Group {
    const rubble = new THREE.Group();
    const ashMat = new THREE.MeshLambertMaterial({ color: 0x26202c });
    const stoneMat = new THREE.MeshLambertMaterial({ color: 0x4b474f });
    const accentColor = new THREE.Color(debrisColors[0] ?? 0x6b4c38).lerp(
      new THREE.Color(0x1f1926),
      0.55,
    );
    const accentMat = new THREE.MeshLambertMaterial({ color: accentColor });
    const shardMat =
      material === 'glass'
        ? new THREE.MeshLambertMaterial({ color: 0x99d6dc, transparent: true, opacity: 0.78 })
        : new THREE.MeshLambertMaterial({
            color: new THREE.Color(debrisColors[1] ?? 0x5c6870).lerp(new THREE.Color(0x1d1724), 0.48),
          });

    // Flat charred ash foundation bed (walkable at y=0.04)
    const ashBed = new THREE.Mesh(
      new THREE.CylinderGeometry(Math.max(halfW, halfD) * 0.92, Math.max(halfW, halfD) * 1.04, 0.12, 10),
      ashMat,
    );
    ashBed.scale.set(
      halfW / Math.max(0.5, Math.max(halfW, halfD)),
      1,
      halfD / Math.max(0.5, Math.max(halfW, halfD)),
    );
    ashBed.position.y = 0.05;
    ashBed.receiveShadow = true;
    rubble.add(ashBed);

    // Deterministic scattered low planks / bent metal panels / broken glass / foundation stones
    const count = Math.min(18, Math.max(8, Math.round((halfW + halfD) * 1.6)));
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (i % 3) * 0.35;
      const rFrac = 0.22 + ((i * 37) % 100) / 135;
      const px = Math.cos(ang) * halfW * rFrac;
      const pz = Math.sin(ang) * halfD * rFrac;

      if (i % 3 === 0) {
        // Broken foundation stone / rubble chunk
        const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32 + (i % 3) * 0.12, 0), stoneMat);
        chunk.scale.set(1.25, 0.48, 1.05);
        chunk.position.set(px, 0.16, pz);
        chunk.rotation.set(0.2 * i, ang, 0.15 * i);
        rubble.add(chunk);
      } else if (i % 3 === 1) {
        // Charred timber beam or bent structural sheet
        const plank = new THREE.Mesh(
          new THREE.BoxGeometry(1.1 + (i % 3) * 0.45, 0.12, 0.34 + (i % 2) * 0.2),
          accentMat,
        );
        plank.position.set(px, 0.14 + (i % 2) * 0.06, pz);
        plank.rotation.set((i % 2 ? 1 : -1) * 0.12, ang + 0.6, (i % 3 - 1) * 0.1);
        rubble.add(plank);
      } else {
        // Roof panel / shimmering glass shard / metallic scrap
        const plate = new THREE.Mesh(
          new THREE.BoxGeometry(0.85 + (i % 2) * 0.55, 0.08, 0.62 + (i % 3) * 0.18),
          shardMat,
        );
        plate.position.set(px, 0.12 + (i % 2) * 0.05, pz);
        plate.rotation.set(0.08, ang - 0.4, -0.09);
        rubble.add(plate);
      }
    }

    return rubble;
  }

  private addBuildingShadow(parent: THREE.Group, w: number, d: number): void {
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshBasicMaterial({
        color: 0x1e2518,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0.4, 0.02, 0.4);
    parent.add(shadow);
  }

  // =========================================================================
  // ZONE 1 — CENTRAL BARNYARD (Classic Red Barn, Twin Silos, Windmill, Water Tower, Red Tractor & Hay Trailer)
  // =========================================================================
  private buildZone1Barnyard(): void {
    // 1. Main Farm Barn (Tier 3 — 5 HP)
    this.registerBuilding({
      id: 'barn_main',
      name: 'Main Farm Barn',
      tier: 3,
      material: 'wood',
      collapseStyle: 'cave_in',
      x: -22,
      z: -24,
      halfW: 7.2,
      halfD: 4.5,
      height: 8.6,
      shadowW: 15.6,
      shadowD: 10.2,
      debrisColors: [0xa83e34, 0x697b86, 0xefe7d5, 0x5c3e2a],
      assetSwap: {
        key: 'barn',
        fit: {
          targetW: 13.8,
          targetH: 8.8,
          targetD: 8.8,
          fitMode: 'footprint',
          brightnessLift: 1.16,
        },
      },
      buildPivot: (pivot, makeMat) => {
        const wallMat = makeMat({ map: this.barnWallTex, color: 0xffffff });
        const roofMat = makeMat({ map: this.roofMetalTex, color: 0xffffff });
        const trimMat = makeMat({ color: 0xf0e8d6 }); // Crisp cream barn trim
        const darkTrimMat = makeMat({ color: 0x3b444d });
        const doorMat = makeMat({ color: 0x8c3027 });
        const windowMat = makeMat({ color: 0x262932 });

        // Main crimson barn hall
        const body = new THREE.Mesh(new THREE.BoxGeometry(14.0, 5.4, 8.6), wallMat);
        body.position.set(0, 2.7, 0);
        body.castShadow = true;
        body.receiveShadow = true;
        pivot.add(body);

        // Cream corner pillars
        for (const cx of [-6.95, 6.95]) {
          for (const cz of [-4.25, 4.25]) {
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.38, 5.45, 0.38), trimMat);
            post.position.set(cx, 2.72, cz);
            pivot.add(post);
          }
        }

        // Classic gambrel / gable pitched metal roof
        const roofShape = new THREE.Shape();
        roofShape.moveTo(-4.85, 0);
        roofShape.lineTo(-3.2, 1.85);
        roofShape.lineTo(0, 3.05);
        roofShape.lineTo(3.2, 1.85);
        roofShape.lineTo(4.85, 0);
        roofShape.closePath();

        const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
          depth: 14.8,
          bevelEnabled: false,
        });
        roofGeo.rotateY(Math.PI / 2);
        roofGeo.translate(-7.4, 5.25, 0);
        const roof = new THREE.Mesh(roofGeo, roofMat);
        roof.castShadow = true;
        roof.receiveShadow = true;
        pivot.add(roof);

        // Ridge cap & twin galvanized roof cupolas
        const ridge = new THREE.Mesh(new THREE.BoxGeometry(15.0, 0.32, 0.55), darkTrimMat);
        ridge.position.set(0, 8.35, 0);
        pivot.add(ridge);

        for (const vx of [-3.6, 3.6]) {
          const cupola = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 1.1), trimMat);
          cupola.position.set(vx, 8.55, 0);
          pivot.add(cupola);
          const cap = new THREE.Mesh(new THREE.ConeGeometry(0.9, 0.55, 4), roofMat);
          cap.rotation.y = Math.PI / 4;
          cap.position.set(vx, 9.25, 0);
          pivot.add(cap);
        }

        // Iconic white-framed sliding double barn doors with X braces (+Z yard side)
        const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(4.6, 4.0, 0.28), trimMat);
        doorFrame.position.set(0.8, 2.0, 4.26);
        pivot.add(doorFrame);

        for (const dx of [-1.05, 1.05]) {
          const panel = new THREE.Mesh(new THREE.BoxGeometry(1.95, 3.65, 0.24), doorMat);
          panel.position.set(0.8 + dx, 1.92, 4.36);
          pivot.add(panel);
          const braceA = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.6, 0.14), trimMat);
          braceA.position.set(0.8 + dx, 1.92, 4.46);
          braceA.rotation.z = 0.48;
          pivot.add(braceA);
          const braceB = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.6, 0.14), trimMat);
          braceB.position.set(0.8 + dx, 1.92, 4.46);
          braceB.rotation.z = -0.48;
          pivot.add(braceB);
        }

        // Windows with white trim
        for (const wx of [-4.6, -2.6, 4.8]) {
          const wTrim = new THREE.Mesh(new THREE.BoxGeometry(1.28, 1.18, 0.18), trimMat);
          wTrim.position.set(wx, 3.55, 4.3);
          pivot.add(wTrim);
          const pane = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.9, 0.22), windowMat);
          pane.position.set(wx, 3.55, 4.33);
          pivot.add(pane);
        }
      },
    });

    // 2 & 3. Twin Metallic Silver Grain Silos (Tier 2 — 3 HP each, topple!)
    const buildSilo = (
      id: string,
      name: string,
      x: number,
      z: number,
      radius: number,
      h: number,
      assetKey: 'silo' | 'silo_house',
    ) => {
      this.registerBuilding({
        id,
        name,
        tier: 2,
        material: 'metal',
        collapseStyle: 'topple',
        x,
        z,
        halfW: radius + 0.2,
        halfD: radius + 0.2,
        height: h + 1.8,
        shadowW: radius * 2.5,
        shadowD: radius * 2.5,
        debrisColors: [0xa6b5bd, 0x7c8c95, 0x455159, 0xc7d2d8],
        assetSwap: {
          key: assetKey,
          fit: {
            targetW: (radius + 0.25) * 2.15,
            targetH: h + 1.9,
            targetD: (radius + 0.2) * 2.05,
            fitMode: 'uniform',
            isMetal: true,
            brightnessLift: 1.14,
          },
        },
        buildPivot: (pivot, makeMat) => {
          const siloMat = makeMat({ map: this.siloMetalTex, color: 0xffffff });
          const roofMat = makeMat({ map: this.roofMetalTex, color: 0xc2cfd6 });
          const bandMat = makeMat({ color: 0x445059 });

          const cyl = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius + 0.06, h, 12), siloMat);
          cyl.position.y = h * 0.5;
          cyl.castShadow = true;
          cyl.receiveShadow = true;
          pivot.add(cyl);

          const hoopCount = 4;
          for (let i = 1; i <= hoopCount; i++) {
            const hy = (i / (hoopCount + 0.4)) * h;
            const hoop = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.06, 0.08, 6, 14), bandMat);
            hoop.rotation.x = Math.PI / 2;
            hoop.position.y = hy;
            pivot.add(hoop);
          }

          const dome = new THREE.Mesh(new THREE.ConeGeometry(radius + 0.2, 1.75, 12), roofMat);
          dome.position.y = h + 0.85;
          dome.castShadow = true;
          pivot.add(dome);

          const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.46, 0.55, 8), bandMat);
          cap.position.y = h + 1.85;
          pivot.add(cap);
        },
      });
    };
    buildSilo('silo_1', 'Grain Silo North', -11.8, -24.5, 2.15, 7.8, 'silo');
    buildSilo('silo_2', 'Grain Silo East', -7.4, -22.2, 1.85, 6.4, 'silo_house');

    // 4. Wooden Windmill (Tier 3 — 5 HP, topple!)
    this.registerBuilding({
      id: 'windmill_main',
      name: 'Farm Windmill',
      tier: 3,
      material: 'wood',
      collapseStyle: 'topple',
      x: -35,
      z: -16,
      halfW: 2.8,
      halfD: 2.8,
      height: 11.2,
      baseYaw: 0.45,
      shadowW: 6.4,
      shadowD: 6.4,
      debrisColors: [0xa67c52, 0x7c5838, 0xf2ead5, 0x5c6d75],
      assetSwap: {
        key: 'windmill',
        fit: {
          targetW: 6.2,
          targetH: 11.2,
          targetD: 5.8,
          fitMode: 'uniform',
          brightnessLift: 1.14,
        },
      },
      buildPivot: (pivot, makeMat) => {
        const stoneMat = makeMat({ color: 0x8f8b83 });
        const timberMat = makeMat({ color: 0x9b7049 });
        const darkTimberMat = makeMat({ color: 0x6e4b2e });
        const capMat = makeMat({ color: 0x5d727b });
        const sailMat = makeMat({ color: 0xf5eedb });

        // Stone octagonal base
        const base = new THREE.Mesh(new THREE.CylinderGeometry(2.35, 2.75, 2.4, 8), stoneMat);
        base.position.y = 1.2;
        base.castShadow = true;
        base.receiveShadow = true;
        pivot.add(base);

        // Tapered timber tower body
        const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.3, 6.6, 8), timberMat);
        tower.position.y = 5.5;
        tower.castShadow = true;
        tower.receiveShadow = true;
        pivot.add(tower);

        // Conical wooden cap
        const cap = new THREE.Mesh(new THREE.ConeGeometry(1.85, 2.2, 8), capMat);
        cap.position.y = 9.9;
        cap.castShadow = true;
        pivot.add(cap);

        // Door & balcony ring
        const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.8, 0.3), darkTimberMat);
        door.position.set(0, 0.9, 2.52);
        pivot.add(door);

        const collar = new THREE.Mesh(new THREE.TorusGeometry(1.72, 0.14, 6, 10), darkTimberMat);
        collar.rotation.x = Math.PI / 2;
        collar.position.y = 7.4;
        pivot.add(collar);

        // Rotating 4-vane sails mounted on front hub
        const blades = new THREE.Group();
        blades.position.set(0, 8.6, 1.75);
        pivot.add(blades);

        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.65, 8), darkTimberMat);
        hub.rotation.x = Math.PI / 2;
        blades.add(hub);

        for (let i = 0; i < 4; i++) {
          const arm = new THREE.Group();
          arm.rotation.z = (i * Math.PI) / 2;
          const spar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 4.1, 0.16), darkTimberMat);
          spar.position.y = 2.05;
          spar.castShadow = true;
          arm.add(spar);

          const cloth = new THREE.Mesh(new THREE.BoxGeometry(0.95, 3.2, 0.08), sailMat);
          cloth.position.set(0.5, 2.25, 0.04);
          cloth.castShadow = true;
          arm.add(cloth);
          blades.add(arm);
        }

        return { windmillBlades: blades };
      },
    });

    // 5. Wooden Water Tower (Tier 2 — 3 HP, topple!)
    this.registerBuilding({
      id: 'water_tower',
      name: 'Water Tower',
      tier: 2,
      material: 'wood',
      collapseStyle: 'topple',
      x: -34,
      z: -31,
      halfW: 2.4,
      halfD: 2.4,
      height: 8.8,
      shadowW: 5.2,
      shadowD: 5.2,
      debrisColors: [0x8c6340, 0x65452a, 0x6e808a, 0x94bfd4],
      assetSwap: {
        key: 'water_tower',
        fit: {
          targetW: 4.6,
          targetH: 9.2,
          targetD: 4.6,
          fitMode: 'uniform',
          isMetal: true,
          brightnessLift: 1.06,
        },
      },
      buildPivot: (pivot, makeMat) => {
        const legMat = makeMat({ color: 0x704e32 });
        const barrelMat = makeMat({ color: 0x9c724c });
        const hoopMat = makeMat({ color: 0x3b444c });
        const roofMat = makeMat({ color: 0x60747d });

        // 4 splayed timber support legs + cross braces
        for (const [lx, lz] of [
          [-1.35, -1.35],
          [1.35, -1.35],
          [-1.35, 1.35],
          [1.35, 1.35],
        ]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 4.6, 0.28), legMat);
          leg.position.set(lx, 2.3, lz);
          leg.castShadow = true;
          pivot.add(leg);
        }
        const platform = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.28, 3.6), legMat);
        platform.position.y = 4.6;
        platform.castShadow = true;
        pivot.add(platform);

        // Cedar water barrel tank
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.82, 2.8, 12), barrelMat);
        tank.position.y = 6.1;
        tank.castShadow = true;
        pivot.add(tank);

        for (const hy of [5.3, 6.1, 6.9]) {
          const hoop = new THREE.Mesh(new THREE.TorusGeometry(1.82, 0.06, 5, 14), hoopMat);
          hoop.rotation.x = Math.PI / 2;
          hoop.position.y = hy;
          pivot.add(hoop);
        }

        const cap = new THREE.Mesh(new THREE.ConeGeometry(2.1, 1.45, 12), roofMat);
        cap.position.y = 8.2;
        cap.castShadow = true;
        pivot.add(cap);
      },
    });

    // 6. Parked Red Tractor (Tier 2 — 3 HP, metal)
    this.buildTractorBuilding('tractor_red', 'Red Tractor', -11.5, -11.5, 0.65, 0xd84c20, 0xa83614);

    // 7. Hay Trailer (Tier 2 — 3 HP, wood)
    this.registerBuilding({
      id: 'hay_trailer',
      name: 'Hay Trailer',
      tier: 2,
      material: 'wood',
      collapseStyle: 'cave_in',
      x: -18.0,
      z: -11.2,
      halfW: 2.6,
      halfD: 1.7,
      height: 2.8,
      baseYaw: 0.14,
      shadowW: 5.4,
      shadowD: 3.4,
      debrisColors: [0xdcb452, 0x9b7044, 0x3b4047, 0xe8c96e],
      buildPivot: (pivot, makeMat) => {
        const bedMat = makeMat({ color: 0x8f663e });
        const frameMat = makeMat({ color: 0x3c4148 });
        const hayMat = makeMat({ color: 0xddb655 });
        const hayDarkMat = makeMat({ color: 0xc59d40 });
        const tireMat = makeMat({ color: 0x26262b });

        const bed = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.34, 2.5), bedMat);
        bed.position.y = 0.92;
        bed.castShadow = true;
        pivot.add(bed);

        const hitch = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.18, 0.2), frameMat);
        hitch.position.set(2.9, 0.86, 0);
        pivot.add(hitch);

        for (const [wx, wz] of [
          [-1.5, -1.25],
          [-1.5, 1.25],
          [1.5, -1.25],
          [1.5, 1.25],
        ]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.34, 9), tireMat);
          wheel.rotation.x = Math.PI / 2;
          wheel.position.set(wx, 0.56, wz);
          wheel.castShadow = true;
          pivot.add(wheel);
        }

        // Stacked golden hay bales
        const baleSpots: Array<[number, number, number, boolean]> = [
          [-1.4, 1.55, -0.55, false],
          [0.0, 1.55, -0.55, true],
          [1.4, 1.55, -0.55, false],
          [-1.4, 1.55, 0.55, true],
          [0.0, 1.55, 0.55, false],
          [1.4, 1.55, 0.55, true],
          [-0.75, 2.38, 0.0, false],
          [0.75, 2.38, 0.0, true],
        ];
        for (const [bx, by, bz, alt] of baleSpots) {
          const bale = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.82, 0.96), alt ? hayDarkMat : hayMat);
          bale.position.set(bx, by, bz);
          bale.castShadow = true;
          pivot.add(bale);
        }
      },
    });
  }

  private buildTractorBuilding(
    id: string,
    name: string,
    x: number,
    z: number,
    yaw: number,
    bodyHex: number,
    darkHex: number,
    glbTintHex?: number,
  ): void {
    this.registerBuilding({
      id,
      name,
      tier: 2,
      material: 'metal',
      collapseStyle: 'cave_in',
      x,
      z,
      halfW: 2.0,
      halfD: 2.1,
      height: 3.3,
      baseYaw: yaw,
      shadowW: 4.4,
      shadowD: 4.4,
      debrisColors: [bodyHex, 0x3b3f45, 0x9ec4d6, 0xd9cbb3],
      assetSwap: {
        key: 'tractor',
        fit: {
          targetW: 3.6,
          targetH: 3.4,
          targetD: 4.3,
          fitMode: 'uniform',
          isMetal: true,
          tintHex: glbTintHex,
          brightnessLift: 1.06,
        },
      },
      buildPivot: (pivot, makeMat) => {
        const bodyMat = makeMat({ color: bodyHex });
        const darkBodyMat = makeMat({ color: darkHex });
        const chassisMat = makeMat({ color: 0x3b3f45 });
        const tireMat = makeMat({ color: 0x26262a });
        const rimMat = makeMat({ color: 0xd9cbb3 });
        const glassMat = makeMat({ color: 0x95c3d6 });

        const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.72, 3.3), chassisMat);
        chassis.position.set(0, 0.92, 0);
        chassis.castShadow = true;
        pivot.add(chassis);

        const hood = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.15, 2.15), bodyMat);
        hood.position.set(0, 1.55, 0.62);
        hood.castShadow = true;
        pivot.add(hood);

        const grille = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.85, 0.12), chassisMat);
        grille.position.set(0, 1.5, 1.72);
        pivot.add(grille);

        const lampMat = makeMat({ color: 0xfff3b0 });
        for (const sx of [-0.52, 0.52]) {
          const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.16), lampMat);
          lamp.position.set(sx, 1.68, 1.7);
          pivot.add(lamp);
        }

        const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.45, 6), chassisMat);
        exhaust.position.set(0.45, 2.65, 1.15);
        pivot.add(exhaust);

        const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(1.58, 1.35, 1.35), glassMat);
        cabGlass.position.set(0, 2.35, -0.78);
        pivot.add(cabGlass);

        const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.22, 1.65), darkBodyMat);
        cabRoof.position.set(0, 3.12, -0.78);
        cabRoof.castShadow = true;
        pivot.add(cabRoof);

        for (const side of [-1, 1]) {
          const fender = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.2, 1.65), bodyMat);
          fender.position.set(side * 1.12, 1.88, -0.82);
          pivot.add(fender);
        }

        const addWheel = (wx: number, wy: number, wz: number, r: number, w: number) => {
          const wg = new THREE.Group();
          wg.position.set(wx, wy, wz);
          const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 10), tireMat);
          tire.rotation.z = Math.PI / 2;
          tire.castShadow = true;
          wg.add(tire);
          const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.54, r * 0.54, w + 0.06, 8), rimMat);
          rim.rotation.z = Math.PI / 2;
          wg.add(rim);
          pivot.add(wg);
        };
        addWheel(1.12, 0.96, -0.85, 0.96, 0.54);
        addWheel(-1.12, 0.96, -0.85, 0.96, 0.54);
        addWheel(0.95, 0.58, 1.25, 0.58, 0.36);
        addWheel(-0.95, 0.58, 1.25, 0.58, 0.36);
      },
    });
  }

  // =========================================================================
  // ZONE 2 — GLASS GREENHOUSE & FLOWER NURSERY (3 Pastel-Teal Glass Greenhouses + Garden Shed)
  // =========================================================================
  private buildZone2GreenhouseNursery(): void {
    const buildGlassGreenhouse = (
      id: string,
      name: string,
      x: number,
      z: number,
      w: number,
      d: number,
      yaw = 0,
    ) => {
      this.registerBuilding({
        id,
        name,
        tier: 2,
        material: 'glass',
        collapseStyle: 'cave_in',
        x,
        z,
        halfW: w * 0.52,
        halfD: d * 0.52,
        height: 4.5,
        baseYaw: yaw,
        shadowW: w + 1.0,
        shadowD: d + 1.0,
        debrisColors: [0xc5eef2, 0x9dd8e2, 0x5c7f85, 0xe8f9fb],
        buildPivot: (pivot, makeMat) => {
          const baseWallMat = makeMat({ map: this.ghFrameTex, color: 0xffffff });
          const frameMat = makeMat({ color: 0x5a7b82 }); // Weathered pastel-teal/blue-grey metal frame
          const glassMat = makeMat({
            color: 0xcbeee9,
            transparent: true,
            opacity: 0.62,
          });
          const benchMat = makeMat({ color: 0x9a754c });
          const plantMat = makeMat({ color: 0x67a842 });
          const bloomMat = makeMat({ color: 0xf17ca5 });

          // Low weathered teal knee-wall foundation
          const knee = new THREE.Mesh(new THREE.BoxGeometry(w, 0.9, d), baseWallMat);
          knee.position.y = 0.45;
          knee.castShadow = true;
          knee.receiveShadow = true;
          pivot.add(knee);

          // Interior potting benches & colorful seedlings visible through glass
          for (const bz of [-d * 0.24, d * 0.24]) {
            const bench = new THREE.Mesh(new THREE.BoxGeometry(w - 1.4, 0.55, 1.05), benchMat);
            bench.position.set(0, 1.0, bz);
            pivot.add(bench);
            const greens = new THREE.Mesh(new THREE.BoxGeometry(w - 1.8, 0.38, 0.78), plantMat);
            greens.position.set(0, 1.42, bz);
            pivot.add(greens);
            const blooms = new THREE.Mesh(new THREE.BoxGeometry(w - 2.4, 0.16, 0.45), bloomMat);
            blooms.position.set(0, 1.66, bz);
            pivot.add(blooms);
          }

          // Translucent glass side walls
          const wallGlass = new THREE.Mesh(new THREE.BoxGeometry(w - 0.16, 2.0, d - 0.16), glassMat);
          wallGlass.position.y = 1.9;
          pivot.add(wallGlass);

          // Pitched glass gable roof
          const rShape = new THREE.Shape();
          rShape.moveTo(-d * 0.52, 0);
          rShape.lineTo(0, 1.65);
          rShape.lineTo(d * 0.52, 0);
          rShape.closePath();
          const rGeo = new THREE.ExtrudeGeometry(rShape, { depth: w, bevelEnabled: false });
          rGeo.rotateY(Math.PI / 2);
          rGeo.translate(-w * 0.5, 2.88, 0);
          const roofGlass = new THREE.Mesh(rGeo, glassMat);
          roofGlass.castShadow = true;
          pivot.add(roofGlass);

          // Crisp pastel-teal steel frame ribs & ridge beam
          const ridge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.18, 0.18), frameMat);
          ridge.position.y = 4.55;
          pivot.add(ridge);

          const ribCount = 5;
          for (let i = 0; i < ribCount; i++) {
            const rx = -w * 0.48 + (i / (ribCount - 1)) * (w * 0.96);
            for (const sz of [-d * 0.49, d * 0.49]) {
              const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.95, 0.14), frameMat);
              post.position.set(rx, 1.48, sz);
              pivot.add(post);
            }
            const rafterLen = Math.hypot(d * 0.52, 1.65);
            const rafterAng = Math.atan2(1.65, d * 0.52);
            for (const side of [-1, 1]) {
              const rafter = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, rafterLen), frameMat);
              rafter.position.set(rx, 3.7, side * d * 0.25);
              rafter.rotation.x = side * rafterAng;
              pivot.add(rafter);
            }
          }
        },
      });
    };

    buildGlassGreenhouse('greenhouse_1', 'North-West Glass Greenhouse', 18, -24, 8.8, 5.6, 0);
    buildGlassGreenhouse('greenhouse_2', 'North-East Glass Greenhouse', 31, -24, 8.8, 5.6, 0);
    buildGlassGreenhouse('greenhouse_3', 'Nursery Conservatory', 26, -12.5, 9.6, 5.6, 0);

    // Cozy Wooden Garden Shed beside the greenhouses
    this.registerBuilding({
      id: 'garden_shed',
      name: 'Garden Shed',
      tier: 2,
      material: 'wood',
      collapseStyle: 'cave_in',
      x: 11.5,
      z: -14.5,
      halfW: 2.5,
      halfD: 2.1,
      height: 4.1,
      shadowW: 5.6,
      shadowD: 4.8,
      debrisColors: [0xd9d2b8, 0x5c807c, 0x8a6440, 0xf28bb0],
      assetSwap: {
        key: 'garden_shed',
        fit: {
          targetW: 5.0,
          targetH: 3.6,
          targetD: 4.0,
          fitMode: 'uniform',
          brightnessLift: 1.0,
        },
      },
      buildPivot: (pivot, makeMat) => {
        const wallMat = makeMat({ color: 0xd9d3bc });
        const roofMat = makeMat({ color: 0x577b79 });
        const doorMat = makeMat({ color: 0x8d6744 });
        const flowerMat = makeMat({ color: 0xf17ca5 });

        const body = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.7, 3.8), wallMat);
        body.position.y = 1.35;
        body.castShadow = true;
        body.receiveShadow = true;
        pivot.add(body);

        const roof = new THREE.Mesh(new THREE.ConeGeometry(3.45, 1.6, 4), roofMat);
        roof.rotation.y = Math.PI / 4;
        roof.scale.set(1.12, 1.0, 0.94);
        roof.position.y = 3.45;
        roof.castShadow = true;
        pivot.add(roof);

        const door = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.0, 0.16), doorMat);
        door.position.set(-0.7, 1.0, 1.9);
        pivot.add(door);

        const flowerBox = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.35, 0.4), doorMat);
        flowerBox.position.set(1.05, 1.25, 2.02);
        pivot.add(flowerBox);
        const blooms = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.25, 0.3), flowerMat);
        blooms.position.set(1.05, 1.52, 2.02);
        pivot.add(blooms);
      },
    });
  }

  // =========================================================================
  // ZONE 3 — GOLDEN CROP FIELDS & ORCHARD STRUCTURES (Tool Shack + South Tractor)
  // =========================================================================
  private buildZone3OrchardStructures(): void {
    // Rustic Tool Shack near the orchard & pond
    this.registerBuilding({
      id: 'tool_shack',
      name: 'Orchard Tool Shack',
      tier: 2,
      material: 'wood',
      collapseStyle: 'cave_in',
      x: 27,
      z: 22.5,
      halfW: 2.6,
      halfD: 2.2,
      height: 3.9,
      baseYaw: -0.15,
      shadowW: 5.8,
      shadowD: 5.0,
      debrisColors: [0x9c734b, 0x6a7a82, 0x765334, 0xd8b159],
      assetSwap: {
        key: 'open_barn',
        fit: {
          targetW: 5.2,
          targetH: 4.3,
          targetD: 4.4,
          fitMode: 'footprint',
          brightnessLift: 1.15,
        },
      },
      buildPivot: (pivot, makeMat) => {
        const woodMat = makeMat({ color: 0x9b734b });
        const trimMat = makeMat({ color: 0x6e4e31 });
        const roofMat = makeMat({ map: this.roofMetalTex, color: 0xd9e0e3 });

        const body = new THREE.Mesh(new THREE.BoxGeometry(4.8, 2.75, 4.0), woodMat);
        body.position.y = 1.38;
        body.castShadow = true;
        body.receiveShadow = true;
        pivot.add(body);

        // Slanted corrugated shed roof overhanging front porch
        const roof = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.22, 5.2), roofMat);
        roof.position.set(0, 3.05, 0.25);
        roof.rotation.x = 0.16;
        roof.castShadow = true;
        pivot.add(roof);

        for (const px of [-2.2, 2.2]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.6, 0.2), trimMat);
          post.position.set(px, 1.3, 2.55);
          post.castShadow = true;
          pivot.add(post);
        }

        const door = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.05, 0.16), trimMat);
        door.position.set(0, 1.02, 2.02);
        pivot.add(door);
      },
    });

    // Second countryside tractor parked beside south wheat field
    this.buildTractorBuilding('tractor_south', 'Orchard Tractor', 6.5, 29.5, -0.85, 0x3b869e, 0x2b6478, 0x9ad8eb);
  }

  // =========================================================================
  // ZONE 4 — ROADSIDE VILLAGE & UTILITY CORRIDOR (Farmhouse Cottage, Farm Stand, Pickup Truck)
  // =========================================================================
  private buildZone4RoadsideVillage(): void {
    // 1. Cozy Farmhouse Cottage (Tier 3 — 5 HP)
    this.registerBuilding({
      id: 'farmhouse_cottage',
      name: 'Farmhouse Cottage',
      tier: 3,
      material: 'wood',
      collapseStyle: 'cave_in',
      x: -31,
      z: 21,
      halfW: 5.1,
      halfD: 4.0,
      height: 6.8,
      shadowW: 11.4,
      shadowD: 9.0,
      debrisColors: [0xebe0c7, 0xc86b4c, 0x8a613f, 0xf7e396],
      assetSwap: {
        key: 'farmhouse',
        fit: {
          targetW: 10.2,
          targetH: 7.4,
          targetD: 8.2,
          fitMode: 'uniform',
          brightnessLift: 1.0,
        },
      },
      buildPivot: (pivot, makeMat) => {
        const wallMat = makeMat({ color: 0xeee4cc }); // Warm pastel butter-cream stucco
        const beamMat = makeMat({ color: 0x7c5839 });
        const roofMat = makeMat({ color: 0xc96949 }); // Warm terracotta-peach tile roof
        const roofTrimMat = makeMat({ color: 0xa24d34 });
        const chimneyMat = makeMat({ color: 0x9b5748 });
        const windowMat = makeMat({ color: 0xf7dd83 }); // Warm cozy lit glass
        const porchMat = makeMat({ color: 0x9a754e });

        // Main cottage body
        const body = new THREE.Mesh(new THREE.BoxGeometry(9.6, 4.0, 7.2), wallMat);
        body.position.y = 2.0;
        body.castShadow = true;
        body.receiveShadow = true;
        pivot.add(body);

        // Timber framing beams
        for (const cx of [-4.76, 0, 4.76]) {
          for (const cz of [-3.56, 3.56]) {
            const beam = new THREE.Mesh(new THREE.BoxGeometry(0.28, 4.05, 0.28), beamMat);
            beam.position.set(cx, 2.02, cz);
            pivot.add(beam);
          }
        }

        // Pitched terracotta gable roof
        const roofShape = new THREE.Shape();
        roofShape.moveTo(-4.2, 0);
        roofShape.lineTo(0, 2.65);
        roofShape.lineTo(4.2, 0);
        roofShape.closePath();
        const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 10.6, bevelEnabled: false });
        roofGeo.rotateY(Math.PI / 2);
        roofGeo.translate(-5.3, 3.9, 0);
        const roof = new THREE.Mesh(roofGeo, roofMat);
        roof.castShadow = true;
        roof.receiveShadow = true;
        pivot.add(roof);

        const ridge = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.28, 0.42), roofTrimMat);
        ridge.position.y = 6.58;
        pivot.add(ridge);

        // Brick chimney
        const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.8, 1.1), chimneyMat);
        chimney.position.set(-2.6, 5.7, -1.6);
        chimney.castShadow = true;
        pivot.add(chimney);

        // Cozy front porch facing east toward the village lane (+X side)
        const porchDeck = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.28, 4.0), porchMat);
        porchDeck.position.set(5.4, 0.14, 0);
        pivot.add(porchDeck);
        const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.2, 4.4), roofTrimMat);
        porchRoof.position.set(5.5, 2.85, 0);
        porchRoof.rotation.z = -0.18;
        porchRoof.castShadow = true;
        pivot.add(porchRoof);
        for (const pz of [-1.7, 1.7]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.6, 0.2), beamMat);
          post.position.set(6.05, 1.4, pz);
          pivot.add(post);
        }

        const frontDoor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.2, 1.2), beamMat);
        frontDoor.position.set(4.82, 1.15, 0);
        pivot.add(frontDoor);

        // Warm sunlit cottage windows on front & south wall
        for (const wx of [-2.4, 2.4]) {
          const frame = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.25, 0.18), beamMat);
          frame.position.set(wx, 2.25, 3.62);
          pivot.add(frame);
          const pane = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, 0.22), windowMat);
          pane.position.set(wx, 2.25, 3.65);
          pivot.add(pane);
        }
      },
    });

    // 2. Roadside Farm Stand (Tier 2 — 3 HP, wood)
    this.registerBuilding({
      id: 'farm_stand',
      name: 'Roadside Farm Stand',
      tier: 2,
      material: 'wood',
      collapseStyle: 'cave_in',
      x: -17.5,
      z: 11.2,
      halfW: 2.4,
      halfD: 1.8,
      height: 3.3,
      baseYaw: 0.12,
      shadowW: 5.2,
      shadowD: 4.0,
      debrisColors: [0xa67a4b, 0xd8574b, 0xf6edd9, 0x7cb342],
      assetSwap: {
        key: 'farm_stand',
        fit: {
          targetW: 4.6,
          targetH: 3.6,
          targetD: 3.4,
          fitMode: 'footprint',
          brightnessLift: 1.24,
        },
      },
      buildPivot: (pivot, makeMat) => {
        const woodMat = makeMat({ color: 0xa67a4b });
        const postMat = makeMat({ color: 0x7a5735 });
        const redStripe = makeMat({ color: 0xd95648 });
        const creamStripe = makeMat({ color: 0xf6eedb });
        const crateMat = makeMat({ color: 0x8e643b });
        const produceA = makeMat({ color: 0xef9c38 });
        const produceB = makeMat({ color: 0x69ab3f });

        const counter = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.1, 1.6), woodMat);
        counter.position.set(0, 0.55, 0.4);
        counter.castShadow = true;
        pivot.add(counter);

        for (const [px, pz] of [
          [-2.0, -1.0],
          [2.0, -1.0],
          [-2.0, 1.0],
          [2.0, 1.0],
        ]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.7, 0.18), postMat);
          post.position.set(px, 1.35, pz);
          post.castShadow = true;
          pivot.add(post);
        }

        // Striped pastel red & cream market awning
        for (let i = 0; i < 6; i++) {
          const strip = new THREE.Mesh(
            new THREE.BoxGeometry(0.8, 0.18, 3.0),
            i % 2 === 0 ? redStripe : creamStripe,
          );
          strip.position.set(-2.0 + i * 0.8, 2.85, 0);
          strip.rotation.x = 0.22;
          strip.castShadow = true;
          pivot.add(strip);
        }

        // Produce display crates
        for (let c = 0; c < 3; c++) {
          const crate = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.45, 0.85), crateMat);
          crate.position.set(-1.35 + c * 1.35, 1.32, 0.42);
          pivot.add(crate);
          const mound = new THREE.Mesh(
            new THREE.DodecahedronGeometry(0.36, 0),
            c % 2 === 0 ? produceA : produceB,
          );
          mound.scale.set(1.2, 0.65, 1.0);
          mound.position.set(-1.35 + c * 1.35, 1.62, 0.42);
          pivot.add(mound);
        }
      },
    });

    // 3. Countryside Pickup Truck (Tier 2 — 3 HP, metal)
    this.registerBuilding({
      id: 'pickup_truck',
      name: 'Farm Pickup Truck',
      tier: 2,
      material: 'metal',
      collapseStyle: 'cave_in',
      x: -25.5,
      z: 31.5,
      halfW: 2.5,
      halfD: 1.6,
      height: 2.5,
      baseYaw: 0.22,
      shadowW: 5.2,
      shadowD: 3.2,
      debrisColors: [0x589aa6, 0x3f7882, 0x9c7249, 0xa8d4e0],
      assetSwap: {
        key: 'pickup_truck',
        fit: {
          targetW: 5.0,
          targetH: 2.6,
          targetD: 3.1,
          fitMode: 'uniform',
          yawOffset: Math.PI / 2,
          isMetal: true,
          brightnessLift: 1.04,
        },
      },
      buildPivot: (pivot, makeMat) => {
        const paintMat = makeMat({ color: 0x5c9ea9 }); // Pastel teal truck body
        const bedWoodMat = makeMat({ color: 0x966e46 });
        const glassMat = makeMat({ color: 0xaad8e6 });
        const tireMat = makeMat({ color: 0x26262b });
        const bumperMat = makeMat({ color: 0xcfd6d9 });

        const lower = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.82, 2.05), paintMat);
        lower.position.set(0, 0.92, 0);
        lower.castShadow = true;
        pivot.add(lower);

        const cab = new THREE.Mesh(new THREE.BoxGeometry(1.75, 1.05, 1.88), paintMat);
        cab.position.set(0.55, 1.82, 0);
        cab.castShadow = true;
        pivot.add(cab);

        const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.72, 1.94), glassMat);
        windshield.position.set(0.65, 1.84, 0);
        pivot.add(windshield);

        const bedRails = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.45, 1.82), bedWoodMat);
        bedRails.position.set(-1.2, 1.48, 0);
        pivot.add(bedRails);

        const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.26, 2.15), bumperMat);
        bumper.position.set(2.35, 0.68, 0);
        pivot.add(bumper);

        for (const [wx, wz] of [
          [-1.35, -1.02],
          [-1.35, 1.02],
          [1.45, -1.02],
          [1.45, 1.02],
        ]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.34, 9), tireMat);
          wheel.rotation.x = Math.PI / 2;
          wheel.position.set(wx, 0.54, wz);
          wheel.castShadow = true;
          pivot.add(wheel);
        }
      },
    });
  }

  // =========================================================================
  // EXTENDED OVERHEAD UTILITY POLES & CATENARY POWER LINES (11 Poles, 10 Spans)
  // =========================================================================
  private buildUtilityPolesAndPowerLines(): void {
    const poleDefs: Array<{ id: string; x: number; z: number; yaw: number; transformer?: boolean }> = [
      // Main East-West road corridor
      { id: 'pole_0', x: -40.5, z: -1.8, yaw: 0.08 },
      { id: 'pole_1', x: -26.0, z: -2.4, yaw: 0.06, transformer: true },
      { id: 'pole_2', x: -11.5, z: -2.8, yaw: 0.05 },
      { id: 'pole_3', x: 2.5, z: -2.5, yaw: 0.06, transformer: true },
      { id: 'pole_4', x: 16.5, z: -1.7, yaw: 0.07 },
      { id: 'pole_5', x: 31.0, z: -0.8, yaw: 0.08, transformer: true },
      { id: 'pole_6', x: 44.5, z: 0.3, yaw: 0.06 },
      // South crossroads branch toward crop fields & orchard
      { id: 'pole_7', x: 5.2, z: 11.5, yaw: 1.48 },
      { id: 'pole_8', x: 4.8, z: 25.5, yaw: 1.52, transformer: true },
      { id: 'pole_9', x: 5.4, z: 39.5, yaw: 1.5 },
      // North branch toward barnyard & greenhouse junction
      { id: 'pole_10', x: 2.0, z: -16.8, yaw: 1.54 },
    ];

    const poleWoodMat = new THREE.MeshLambertMaterial({ color: 0x7a6855 });
    const concreteMat = new THREE.MeshLambertMaterial({ color: 0x9ea29d });
    const crossarmMat = new THREE.MeshLambertMaterial({ color: 0x5d4c3d });
    const insulatorMat = new THREE.MeshLambertMaterial({ color: 0xe6eae8 });
    const hazardYellowMat = new THREE.MeshLambertMaterial({ color: 0xeec43a });
    const hazardBlackMat = new THREE.MeshLambertMaterial({ color: 0x222026 });
    const transMat = new THREE.MeshLambertMaterial({ color: 0x6f7a82 });

    const height = 8.4;

    for (let i = 0; i < poleDefs.length; i++) {
      const def = poleDefs[i];
      const group = new THREE.Group();
      group.position.set(def.x, 0, def.z);
      this.root.add(group);

      const pivot = new THREE.Group();
      pivot.rotation.y = def.yaw;
      group.add(pivot);

      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.24, height, 7),
        i % 2 === 0 ? concreteMat : poleWoodMat,
      );
      shaft.position.y = height / 2;
      shaft.castShadow = true;
      pivot.add(shaft);

      for (let s = 0; s < 4; s++) {
        const band = new THREE.Mesh(
          new THREE.CylinderGeometry(0.245, 0.25, 0.26, 7),
          s % 2 === 0 ? hazardYellowMat : hazardBlackMat,
        );
        band.position.y = 0.75 + s * 0.28;
        pivot.add(band);
      }

      const crossarm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 2.3), crossarmMat);
      crossarm.position.set(0, height - 0.65, 0);
      crossarm.castShadow = true;
      pivot.add(crossarm);

      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1.4), crossarmMat);
      brace.position.set(0, height - 1.1, 0);
      pivot.add(brace);

      const attachOffsets: THREE.Vector3[] = [];
      for (const oz of [-0.95, 0, 0.95]) {
        const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.26, 6), insulatorMat);
        ins.position.set(0, height - 0.42, oz);
        pivot.add(ins);
        attachOffsets.push(new THREE.Vector3(0, height - 0.34, oz));
      }

      if (def.transformer) {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.92, 8), transMat);
        drum.position.set(0.38, height - 1.75, 0.22);
        drum.castShadow = true;
        pivot.add(drum);
      }

      const pole: UtilityPole = {
        id: def.id,
        group,
        pivot,
        x: def.x,
        z: def.z,
        height,
        initialYaw: def.yaw,
        destroyed: false,
        fallAngle: 0,
        fallVel: 0,
        fallDirX: 1,
        fallDirZ: 0,
        fallYaw: 0,
        wireAttachOffsets: attachOffsets,
      };
      this.poles.push(pole);
      this.poleMap.set(def.id, pole);
    }

    const spanDefs: Array<[string, string]> = [
      ['pole_0', 'pole_1'],
      ['pole_1', 'pole_2'],
      ['pole_2', 'pole_3'],
      ['pole_3', 'pole_4'],
      ['pole_4', 'pole_5'],
      ['pole_5', 'pole_6'],
      ['pole_3', 'pole_7'],
      ['pole_7', 'pole_8'],
      ['pole_8', 'pole_9'],
      ['pole_3', 'pole_10'],
    ];

    const wireMat = new THREE.LineBasicMaterial({ color: 0x16141d });

    spanDefs.forEach(([aId, bId], idx) => {
      const lines: THREE.Line[] = [];
      const wireIndexOffsets = [0, 1, 2];
      for (let w = 0; w < 3; w++) {
        const positions = new Float32Array((this.wireSegments + 1) * 3);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const line = new THREE.Line(geo, wireMat);
        line.frustumCulled = false;
        this.root.add(line);
        lines.push(line);
      }
      this.spans.push({
        id: `span_${idx}`,
        poleA: aId,
        poleB: bId,
        snapped: false,
        danglingFrom: null,
        swingPhase: idx * 0.9,
        swingAmp: 0,
        lines,
        wireIndexOffsets,
        intactBaked: false,
        fallenBaked: false,
      });
    });

    this.updatePowerLines(0);
  }

  // =========================================================================
  // INSTANCED WOODEN FENCES, GUARDRAILS & LOW STONE WALLS (5 Draw Calls Total!)
  // =========================================================================
  private buildFencesAndWalls(): void {
    const woodSegments: FenceSegment[] = [];
    const railSegments: FenceSegment[] = [];
    const stoneSegments: FenceSegment[] = [];

    const addRun = (
      kind: 'wood' | 'stone',
      x1: number,
      z1: number,
      x2: number,
      z2: number,
      count: number,
      prefix: string,
    ) => {
      for (let i = 0; i < count; i++) {
        const t0 = i / count;
        const t1 = (i + 1) / count;
        const ax = x1 + (x2 - x1) * t0;
        const az = z1 + (z2 - z1) * t0;
        const bx = x1 + (x2 - x1) * t1;
        const bz = z1 + (z2 - z1) * t1;
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;
        const len = Math.hypot(bx - ax, bz - az);
        const yaw = Math.atan2(bx - ax, bz - az);

        const targetArr = kind === 'wood' ? woodSegments : stoneSegments;
        const seg: FenceSegment = {
          id: `${prefix}_${targetArr.length}`,
          kind,
          instanceIndex: targetArr.length,
          x: mx,
          z: mz,
          len,
          yaw,
          destroyed: false,
          color: kind === 'stone' ? 0x9b988e : 0x9e774d,
        };
        targetArr.push(seg);
        this.fences.push(seg);
      }
    };

    // Zone 1 Barnyard Corral Fences
    addRun('wood', -26.5, -6.5, -7.0, -6.5, 7, 'fence');
    addRun('wood', -28.0, -16.0, -28.0, -7.0, 4, 'fence');
    addRun('wood', -3.5, -36.5, -24.5, -36.5, 8, 'fence');
    // Zone 2 Greenhouse Nursery Fences
    addRun('wood', 8.5, -3.5, 34.0, -3.5, 9, 'fence');
    addRun('wood', 40.5, -30.0, 40.5, -9.0, 8, 'fence');
    // Zone 3 Crop Field Fences
    addRun('wood', 6.5, 7.2, 23.5, 7.2, 6, 'fence');
    addRun('wood', 27.0, 7.2, 41.5, 7.2, 5, 'fence');
    addRun('wood', -17.5, 15.2, -3.5, 15.2, 5, 'fence');
    addRun('wood', -3.5, 16.0, -3.5, 29.0, 5, 'fence');
    addRun('wood', 6.5, 42.5, 22.5, 42.5, 6, 'fence');

    // Low Cobblestone Walls framing Village Cottage & Barnyard entrance
    addRun('stone', -38.5, 14.2, -24.5, 14.2, 6, 'stonewall');
    addRun('stone', -38.5, 27.5, -25.0, 27.5, 6, 'stonewall');
    addRun('stone', -38.8, 14.8, -38.8, 27.0, 5, 'stonewall');
    addRun('stone', -10.5, -17.2, -4.5, -17.2, 3, 'stonewall');

    // Curved white steel guardrails along Western asphalt road
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-62, 0, -19.0),
      new THREE.Vector3(-42.5, 0, -10.0),
      new THREE.Vector3(-40.2, 0, 38.0),
    );
    const pts = curve.getPoints(16);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const len = a.distanceTo(b);
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      const seg: FenceSegment = {
        id: `guardrail_${railSegments.length}`,
        kind: 'guardrail',
        instanceIndex: railSegments.length,
        x: mx,
        z: mz,
        len,
        yaw,
        destroyed: false,
        color: 0xe6ebe6,
      };
      railSegments.push(seg);
      this.fences.push(seg);
    }

    // Build InstancedMeshes for all wood fences (2 posts + 2 rails per segment)
    const darkWoodMat = new THREE.MeshLambertMaterial({ color: 0x7b5a38 });
    const woodMat = new THREE.MeshLambertMaterial({ color: 0xa27b50 });
    this.woodFencePostMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.18, 1.22, 0.18),
      darkWoodMat,
      Math.max(1, woodSegments.length * 2),
    );
    this.woodFencePostMesh.castShadow = true;
    this.woodFencePostMesh.frustumCulled = false;

    this.woodFenceRailMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.11, 0.15, 1.0),
      woodMat,
      Math.max(1, woodSegments.length * 2),
    );
    this.woodFenceRailMesh.castShadow = true;
    this.woodFenceRailMesh.frustumCulled = false;

    // Build InstancedMeshes for steel guardrails
    const railBeamMat = new THREE.MeshLambertMaterial({ color: 0xeef1ec });
    const railPostMat = new THREE.MeshLambertMaterial({ color: 0x7b848c });
    this.guardrailBeamMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.14, 0.34, 1.0),
      railBeamMat,
      Math.max(1, railSegments.length),
    );
    this.guardrailBeamMesh.castShadow = true;
    this.guardrailBeamMesh.frustumCulled = false;

    this.guardrailPostMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.16, 0.96, 0.16),
      railPostMat,
      Math.max(1, railSegments.length),
    );
    this.guardrailPostMesh.castShadow = true;
    this.guardrailPostMesh.frustumCulled = false;

    // Build InstancedMesh for low rustic cobblestone walls
    const stoneWallMat = new THREE.MeshLambertMaterial({ color: 0xa8a397 });
    this.stoneWallMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.62, 0.92, 1.0),
      stoneWallMat,
      Math.max(1, stoneSegments.length),
    );
    this.stoneWallMesh.castShadow = true;
    this.stoneWallMesh.receiveShadow = true;
    this.stoneWallMesh.frustumCulled = false;

    for (const seg of this.fences) {
      this.writeFenceSegment(seg);
    }
    this.markFenceMatricesDirty();

    this.root.add(
      this.woodFencePostMesh,
      this.woodFenceRailMesh,
      this.guardrailBeamMesh,
      this.guardrailPostMesh,
      this.stoneWallMesh,
    );
  }

  private writeFenceSegment(seg: FenceSegment): void {
    const idx = seg.instanceIndex;
    if (seg.destroyed) {
      _mat4.makeScale(0, 0, 0);
      if (seg.kind === 'wood') {
        this.woodFencePostMesh.setMatrixAt(idx * 2, _mat4);
        this.woodFencePostMesh.setMatrixAt(idx * 2 + 1, _mat4);
        this.woodFenceRailMesh.setMatrixAt(idx * 2, _mat4);
        this.woodFenceRailMesh.setMatrixAt(idx * 2 + 1, _mat4);
      } else if (seg.kind === 'guardrail') {
        this.guardrailBeamMesh.setMatrixAt(idx, _mat4);
        this.guardrailPostMesh.setMatrixAt(idx, _mat4);
      } else {
        this.stoneWallMesh.setMatrixAt(idx, _mat4);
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
      this.woodFencePostMesh.setMatrixAt(idx * 2, _mat4);

      _pos.set(seg.x + sinY * half, 0.61, seg.z + cosY * half);
      _mat4.compose(_pos, _quat, _scale);
      this.woodFencePostMesh.setMatrixAt(idx * 2 + 1, _mat4);

      _scale.set(1, 1, seg.len + 0.08);
      _pos.set(seg.x, 0.46, seg.z);
      _mat4.compose(_pos, _quat, _scale);
      this.woodFenceRailMesh.setMatrixAt(idx * 2, _mat4);

      _pos.set(seg.x, 0.93, seg.z);
      _mat4.compose(_pos, _quat, _scale);
      this.woodFenceRailMesh.setMatrixAt(idx * 2 + 1, _mat4);
    } else if (seg.kind === 'guardrail') {
      _scale.set(1, 1, seg.len + 0.12);
      _pos.set(seg.x, 0.72, seg.z);
      _mat4.compose(_pos, _quat, _scale);
      this.guardrailBeamMesh.setMatrixAt(idx, _mat4);

      _scale.set(1, 1, 1);
      _pos.set(seg.x - sinY * seg.len * 0.44, 0.48, seg.z - cosY * seg.len * 0.44);
      _mat4.compose(_pos, _quat, _scale);
      this.guardrailPostMesh.setMatrixAt(idx, _mat4);
    } else {
      _scale.set(1, 1, seg.len + 0.04);
      _pos.set(seg.x, 0.46, seg.z);
      _mat4.compose(_pos, _quat, _scale);
      this.stoneWallMesh.setMatrixAt(idx, _mat4);
    }
  }

  private markFenceMatricesDirty(): void {
    this.woodFencePostMesh.instanceMatrix.needsUpdate = true;
    this.woodFenceRailMesh.instanceMatrix.needsUpdate = true;
    this.guardrailBeamMesh.instanceMatrix.needsUpdate = true;
    this.guardrailPostMesh.instanceMatrix.needsUpdate = true;
    this.stoneWallMesh.instanceMatrix.needsUpdate = true;
  }

  // =========================================================================
  // ZONE 3 INSTANCED CROPS: RICE PADDY, GOLDEN WHEAT, TALL CORN & LEAFY CABBAGES
  // =========================================================================
  private buildCrops(): void {
    let seed = 4242;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const riceList: CropInstance[] = [];
    const wheatList: CropInstance[] = [];
    const cornList: CropInstance[] = [];
    const cabbageList: CropInstance[] = [];

    const addPlotCrops = (
      kind: CropKind,
      cx: number,
      cz: number,
      w: number,
      d: number,
      cols: number,
      rows: number,
    ) => {
      const target =
        kind === 'rice'
          ? riceList
          : kind === 'wheat'
            ? wheatList
            : kind === 'corn'
              ? cornList
              : cabbageList;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = cx - w / 2 + ((c + 0.5) / cols) * w + (rand() - 0.5) * 0.22;
          const z = cz - d / 2 + ((r + 0.5) / rows) * d + (rand() - 0.5) * 0.22;
          const item: CropInstance = {
            kind,
            meshIndex: target.length,
            x,
            z,
            baseScale: 0.86 + rand() * 0.28,
            rotY: rand() * Math.PI * 2,
            swayPhase: rand() * Math.PI * 2,
            trampled: false,
          };
          target.push(item);
          this.crops.push(item);
        }
      }
    };

    // Plot 1 (SE crossroads): Lush drooping Rice Paddy (Padi Sawah)
    addPlotCrops('rice', 15, 13.5, 14.6, 9.8, 8, 6);
    // Plot 4 (South): Golden Swaying Wheat (Gandum Emas)
    addPlotCrops('wheat', 14.5, 36, 13.8, 9.8, 9, 7);
    // Plot 2 (Far SE): Tall Leafy Corn (Jagung)
    addPlotCrops('corn', 34, 13.5, 11.8, 9.8, 7, 7);
    // Plot 3 (SW near crossroads): Leafy Cabbages / Lettuce (Kubis / Selada)
    addPlotCrops('cabbage', -10.5, 22, 11.6, 10.6, 6, 7);

    // 0. Rice Paddy fallback mesh (swapped in-place with crop_rice.glb!)
    const riceGeo = new THREE.ConeGeometry(0.45, 1.25, 5);
    riceGeo.translate(0, 0.62, 0);
    const riceFallbackMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    applyWorldBurnToMaterial(riceFallbackMat, this.groundBurnUniforms);
    this.riceMesh = new THREE.InstancedMesh(
      riceGeo,
      riceFallbackMat,
      Math.max(1, riceList.length),
    );
    this.riceMesh.castShadow = false;
    this.riceMesh.receiveShadow = true;
    this.riceMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(15, 1.0, 13.5), 11.2);
    this.riceMesh.frustumCulled = true;
    const ricePalette = [
      new THREE.Color('#7db542'),
      new THREE.Color('#95c44b'),
      new THREE.Color('#c2c74c'),
      new THREE.Color('#6ca839'),
    ];
    for (const c of riceList) {
      this.writeCropMatrix(c, 0);
      this.riceMesh.setColorAt(c.meshIndex, ricePalette[c.meshIndex % ricePalette.length]);
    }
    this.riceMesh.instanceMatrix.needsUpdate = true;
    if (this.riceMesh.instanceColor) this.riceMesh.instanceColor.needsUpdate = true;
    this.riceMesh.updateMatrix();
    this.riceMesh.matrixAutoUpdate = false;

    // 1. Golden Wheat fallback mesh (swapped in-place with crop_wheat.glb!)
    const wheatGeo = new THREE.ConeGeometry(0.42, 1.35, 5);
    wheatGeo.translate(0, 0.65, 0);
    const wheatFallbackMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    applyWorldBurnToMaterial(wheatFallbackMat, this.groundBurnUniforms);
    this.wheatMesh = new THREE.InstancedMesh(
      wheatGeo,
      wheatFallbackMat,
      Math.max(1, wheatList.length),
    );
    this.wheatMesh.castShadow = false;
    this.wheatMesh.receiveShadow = true;
    this.wheatMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(14.5, 1.0, 36.0), 11.0);
    this.wheatMesh.frustumCulled = true;
    const wheatPalette = [
      new THREE.Color('#e3bc52'),
      new THREE.Color('#d4a73e'),
      new THREE.Color('#ecc865'),
      new THREE.Color('#c89a38'),
    ];
    for (const c of wheatList) {
      this.writeCropMatrix(c, 0);
      this.wheatMesh.setColorAt(c.meshIndex, wheatPalette[c.meshIndex % wheatPalette.length]);
    }
    this.wheatMesh.instanceMatrix.needsUpdate = true;
    if (this.wheatMesh.instanceColor) this.wheatMesh.instanceColor.needsUpdate = true;
    this.wheatMesh.updateMatrix();
    this.wheatMesh.matrixAutoUpdate = false;

    // 2. Tall Leafy Corn stalks
    const cornGeo = new THREE.CylinderGeometry(0.22, 0.36, 1.9, 6);
    cornGeo.translate(0, 0.95, 0);
    const cornFallbackMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    applyWorldBurnToMaterial(cornFallbackMat, this.groundBurnUniforms);
    this.cornMesh = new THREE.InstancedMesh(
      cornGeo,
      cornFallbackMat,
      Math.max(1, cornList.length),
    );
    this.cornMesh.castShadow = false;
    this.cornMesh.receiveShadow = true;
    this.cornMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(34.0, 1.4, 13.5), 10.5);
    this.cornMesh.frustumCulled = true;
    const cornPalette = [
      new THREE.Color('#5a9834'),
      new THREE.Color('#6ca83e'),
      new THREE.Color('#4c852b'),
      new THREE.Color('#8cb546'),
    ];
    for (const c of cornList) {
      this.writeCropMatrix(c, 0);
      this.cornMesh.setColorAt(c.meshIndex, cornPalette[c.meshIndex % cornPalette.length]);
    }
    this.cornMesh.instanceMatrix.needsUpdate = true;
    if (this.cornMesh.instanceColor) this.cornMesh.instanceColor.needsUpdate = true;
    this.cornMesh.updateMatrix();
    this.cornMesh.matrixAutoUpdate = false;

    // 3. Plump Pastel Green Cabbages
    const cabbageGeo = new THREE.DodecahedronGeometry(0.56, 0);
    cabbageGeo.scale(1.12, 0.82, 1.12);
    cabbageGeo.translate(0, 0.36, 0);
    const cabbageFallbackMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    applyWorldBurnToMaterial(cabbageFallbackMat, this.groundBurnUniforms);
    this.cabbageMesh = new THREE.InstancedMesh(
      cabbageGeo,
      cabbageFallbackMat,
      Math.max(1, cabbageList.length),
    );
    this.cabbageMesh.castShadow = false;
    this.cabbageMesh.receiveShadow = true;
    this.cabbageMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(-10.5, 0.8, 22.0), 10.5);
    this.cabbageMesh.frustumCulled = true;
    const cabbagePalette = [
      new THREE.Color('#559437'),
      new THREE.Color('#68a944'),
      new THREE.Color('#7aba52'),
      new THREE.Color('#48822e'),
    ];
    for (const c of cabbageList) {
      this.writeCropMatrix(c, 0);
      this.cabbageMesh.setColorAt(c.meshIndex, cabbagePalette[c.meshIndex % cabbagePalette.length]);
    }
    this.cabbageMesh.instanceMatrix.needsUpdate = true;
    if (this.cabbageMesh.instanceColor) this.cabbageMesh.instanceColor.needsUpdate = true;
    this.cabbageMesh.updateMatrix();
    this.cabbageMesh.matrixAutoUpdate = false;

    this.root.add(this.riceMesh, this.wheatMesh, this.cornMesh, this.cabbageMesh);
  }

  private writeCropMatrix(crop: CropInstance, swayElapsed: number): void {
    _pos.set(crop.x, 0, crop.z);
    if (crop.trampled) {
      _euler.set(0, crop.rotY, 0);
      _quat.setFromEuler(_euler);
      _scale.set(crop.baseScale * 1.3, crop.baseScale * 0.14, crop.baseScale * 1.3);
    } else {
      const swayAmt =
        crop.kind === 'rice' ? 0.095 : crop.kind === 'wheat' ? 0.105 : crop.kind === 'corn' ? 0.06 : 0;
      const sway = swayAmt > 0 ? Math.sin(swayElapsed * 2.2 + crop.swayPhase) * swayAmt : 0;
      _euler.set(sway * 0.6, crop.rotY, sway);
      _quat.setFromEuler(_euler);
      _scale.set(crop.baseScale, crop.baseScale, crop.baseScale);
    }
    _mat4.compose(_pos, _quat, _scale);

    if (crop.kind === 'rice') {
      if (this.riceGlbBatch) this.riceGlbBatch.setMatrixAt(crop.meshIndex, _mat4);
      else this.riceMesh.setMatrixAt(crop.meshIndex, _mat4);
    } else if (crop.kind === 'wheat') {
      if (this.wheatGlbBatch) this.wheatGlbBatch.setMatrixAt(crop.meshIndex, _mat4);
      else this.wheatMesh.setMatrixAt(crop.meshIndex, _mat4);
    } else if (crop.kind === 'corn') {
      if (this.cornGlbBatch) this.cornGlbBatch.setMatrixAt(crop.meshIndex, _mat4);
      else this.cornMesh.setMatrixAt(crop.meshIndex, _mat4);
    } else {
      if (this.cabbageGlbBatch) this.cabbageGlbBatch.setMatrixAt(crop.meshIndex, _mat4);
      else this.cabbageMesh.setMatrixAt(crop.meshIndex, _mat4);
    }
  }

  private markCropBatchDirty(rice: boolean, wheat: boolean, corn: boolean, cabbage: boolean): void {
    if (rice) {
      if (this.riceGlbBatch) this.riceGlbBatch.markMatrixDirty();
      else this.riceMesh.instanceMatrix.needsUpdate = true;
    }
    if (wheat) {
      if (this.wheatGlbBatch) this.wheatGlbBatch.markMatrixDirty();
      else this.wheatMesh.instanceMatrix.needsUpdate = true;
    }
    if (corn) {
      if (this.cornGlbBatch) this.cornGlbBatch.markMatrixDirty();
      else this.cornMesh.instanceMatrix.needsUpdate = true;
    }
    if (cabbage) {
      if (this.cabbageGlbBatch) this.cabbageGlbBatch.markMatrixDirty();
      else this.cabbageMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // =========================================================================
  // FIBROUS FINE-STROKE ("SERABUT") 2-DRAW-CALL GPU-ANIMATED GRASS & WILDFLOWERS
  // =========================================================================
  private buildGrassTuftGeometry(): THREE.BufferGeometry {
    // 6 razor-thin, hair-like slender vertical blades per cluster (~0.036-0.048 world units wide,
    // 2 triangles per slightly curved tapered strand = 12 opaque tris/instance -> 80,000+ crisp strokes in 1 draw call!)
    const positions: number[] = [];
    const normals: number[] = [];
    const bladeInfo: number[] = []; // [normalizedHeight 0..1, perStrandShade]

    const blades: Array<{
      ang: number;
      h: number;
      halfW: number;
      lean: number;
      ox: number;
      oz: number;
      shade: number;
    }> = [
      { ang: 0.14, h: 1.00, halfW: 0.023, lean: 0.15, ox: 0.00, oz: 0.00, shade: 1.08 },
      { ang: 1.21, h: 0.89, halfW: 0.021, lean: 0.21, ox: 0.09, oz: 0.04, shade: 0.92 },
      { ang: 2.18, h: 0.95, halfW: 0.022, lean: 0.18, ox: -0.08, oz: 0.08, shade: 1.12 },
      { ang: 3.27, h: 0.78, halfW: 0.019, lean: 0.23, ox: -0.10, oz: -0.05, shade: 0.86 },
      { ang: 4.32, h: 0.86, halfW: 0.020, lean: 0.17, ox: 0.06, oz: -0.09, shade: 1.03 },
      { ang: 5.41, h: 0.72, halfW: 0.018, lean: 0.24, ox: 0.13, oz: -0.03, shade: 0.90 },
    ];

    for (const b of blades) {
      const ca = Math.cos(b.ang);
      const sa = Math.sin(b.ang);
      // Blade width tangent perpendicular to outward lean direction
      const tx = -sa;
      const tz = ca;

      const rlx = b.ox - tx * b.halfW;
      const rlz = b.oz - tz * b.halfW;
      const rrx = b.ox + tx * b.halfW;
      const rrz = b.oz + tz * b.halfW;

      // Midpoint at 52% height keeps slender stroke crisp in 384p pixel-art & enables graceful parabolic wind bend
      const midH = b.h * 0.52;
      const midLean = b.lean * 0.32;
      const mx = b.ox + tx * (b.halfW * 0.72) + ca * midLean;
      const mz = b.oz + tz * (b.halfW * 0.72) + sa * midLean;

      // Tapered razor tip fanning subtly outward
      const tipX = b.ox + ca * b.lean;
      const tipZ = b.oz + sa * b.lean;

      // Triangle 1: rootLeft -> rootRight -> midRight
      positions.push(
        rlx, 0.0, rlz,
        rrx, 0.0, rrz,
        mx, midH, mz,
      );
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      bladeInfo.push(0.0, b.shade, 0.0, b.shade, 0.52, b.shade);

      // Triangle 2: rootLeft -> midRight -> sharp tip
      positions.push(
        rlx, 0.0, rlz,
        mx, midH, mz,
        tipX, b.h, tipZ,
      );
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      bladeInfo.push(0.0, b.shade, 0.52, b.shade, 1.0, b.shade);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('aBladeInfo', new THREE.Float32BufferAttribute(bladeInfo, 2));
    return geo;
  }

  private buildWildflowerClusterGeometry(): THREE.BufferGeometry {
    // Tiny merged opaque clustered blossom tuft: 2 green stems + 3 pastel petal triangles (8 tris total!)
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

    // 2 tiny crossed green grass/stem blades at base
    pushTri(-0.08, 0.0, 0.0, 0.08, 0.0, 0.0, 0.02, 0.56, 0.02, 0);
    pushTri(0.0, 0.0, -0.08, 0.0, 0.0, 0.08, -0.03, 0.52, -0.02, 0);

    // 3 clustered pastel blossom crowns perched at top of stems (opaque diamond/petal facets)
    const blooms: Array<[number, number, number, number]> = [
      [0.03, 0.56, 0.02, 0.16],
      [-0.12, 0.48, 0.09, 0.13],
      [0.11, 0.46, -0.1, 0.125],
    ];
    for (const [cx, cy, cz, r] of blooms) {
      // Crossed vertical/angled tiny petals so blooms read crisply from isometric camera
      pushTri(cx - r, cy - r * 0.3, cz, cx + r, cy - r * 0.3, cz, cx, cy + r * 0.95, cz + r * 0.25, 1);
      pushTri(cx, cy - r * 0.3, cz - r, cx, cy - r * 0.3, cz + r, cx + r * 0.22, cy + r * 0.9, cz, 1);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('aPetal', new THREE.Float32BufferAttribute(petals, 1));
    return geo;
  }

  private buildWildflowersAndGrass(): void {
    let seed = 8080;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // Dual layered 2D FBM noise: macro density patches + secondary independent height waves
    const hash2 = (ix: number, iz: number): number => {
      let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
      n = (n ^ (n >>> 13)) * 1274126177;
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
    const noise2D = (x: number, z: number): number => {
      const ix = Math.floor(x);
      const iz = Math.floor(z);
      const fx = x - ix;
      const fz = z - iz;
      const ux = fx * fx * (3 - 2 * fx);
      const uz = fz * fz * (3 - 2 * fz);
      const a = hash2(ix, iz);
      const b = hash2(ix + 1, iz);
      const c = hash2(ix, iz + 1);
      const d = hash2(ix + 1, iz + 1);
      return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
    };
    const densityFbm = (x: number, z: number): number =>
      noise2D(x * 0.078, z * 0.078) * 0.62 +
      noise2D(x * 0.19 + 19.4, z * 0.19 - 11.2) * 0.28 +
      noise2D(x * 0.42 - 7.7, z * 0.42 + 23.1) * 0.10;
    const heightFbm = (x: number, z: number): number =>
      noise2D(x * 0.095 + 73.1, z * 0.095 - 41.7) * 0.65 +
      noise2D(x * 0.24 - 31.8, z * 0.24 + 58.3) * 0.35;

    // Exact road polylines matching createFarmGroundTexture() so zero grass pokes through roads or ruts!
    const dirtRoads: ReadonlyArray<{ pts: ReadonlyArray<[number, number]>; halfW: number }> = [
      {
        pts: [[-58, 5], [-26, 5.5], [-3, 3.2], [20, 2.0], [46, 4.0], [62, 5.5]],
        halfW: 4.15,
      },
      {
        pts: [[-2, -52], [-2.5, -24], [-2.2, 3.2], [0.5, 25], [2.5, 52]],
        halfW: 3.95,
      },
      {
        pts: [[-2.5, -12], [-15, -13], [-28, -16], [-28, -32], [-12, -33], [-2.5, -28]],
        halfW: 3.6,
      },
      {
        pts: [[-2.5, -28], [15, -33], [38, -28], [39, -11], [22, 2.0]],
        halfW: 3.25,
      },
      {
        pts: [[0.5, 24], [17, 25], [28, 29]],
        halfW: 2.95,
      },
      {
        pts: [[-16, 5.2], [-20, 15], [-20, 28], [-38, 28]],
        halfW: 3.15,
      },
    ];

    // Sample western asphalt curve for exact masking
    const asphaltPts: Array<[number, number]> = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const omt = 1 - t;
      const ax = omt * omt * -76 + 2 * omt * t * -47 + t * t * -45;
      const az = omt * omt * -24 + 2 * omt * t * -14 + t * t * 34;
      asphaltPts.push([ax, az]);
    }
    asphaltPts.push([-43, 76]);

    const distToSegSq = (
      px: number, pz: number,
      ax: number, az: number,
      bx: number, bz: number,
    ): number => {
      const dx = bx - ax;
      const dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq)) : 0;
      const cx = ax + dx * t;
      const cz = az + dz * t;
      return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
    };

    const distToPoly = (px: number, pz: number, pts: ReadonlyArray<[number, number]>): number => {
      let minSq = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const dSq = distToSegSq(px, pz, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        if (dSq < minSq) minSq = dSq;
      }
      return Math.sqrt(minSq);
    };

    const cropBeds: ReadonlyArray<{ cx: number; cz: number; hw: number; hd: number }> = [
      { cx: 15, cz: 13.5, hw: 8.3, hd: 5.8 },
      { cx: 34, cz: 13.5, hw: 6.8, hd: 5.8 },
      { cx: -10.5, cz: 22, hw: 6.8, hd: 6.3 },
      { cx: 14.5, cz: 36, hw: 7.8, hd: 5.8 },
    ];

    const checkTerrainMask = (
      x: number,
      z: number,
    ): { blocked: boolean; roadTransition: number; wildEdge: number } => {
      // 1. Pond water & sandy shore (tall lush grass hugs the outer pond bank!)
      const pondNorm = Math.hypot((x - 36) / 8.7, (z - 36) / 6.9);
      if (pondNorm < 1.0) return { blocked: true, roadTransition: 0, wildEdge: 0 };

      // 2. Crossroads & Barnyard dirt clearings (worn short-grass edges around clearings)
      const crossNorm = Math.hypot((x + 2.5) / 9.4, (z - 3.0) / 7.5);
      if (crossNorm < 1.0) return { blocked: true, roadTransition: 0, wildEdge: 0 };
      const yardNorm = Math.hypot((x + 16.5) / 14.4, (z + 16.5) / 9.5);
      if (yardNorm < 1.0) return { blocked: true, roadTransition: 0, wildEdge: 0 };

      // 3. Western slate asphalt road & gravel shoulder (exact match to 9.4u shoulder -> 4.7u half-width)
      const dAsphalt = distToPoly(x, z, asphaltPts);
      if (dAsphalt < 4.75) return { blocked: true, roadTransition: 0, wildEdge: 0 };

      // 4. All winding ochre dirt roads & wheel ruts (track trodden transition zone beside roads!)
      let minRoadMargin = 99;
      for (const road of dirtRoads) {
        const d = distToPoly(x, z, road.pts) - road.halfW;
        if (d < 0) return { blocked: true, roadTransition: 0, wildEdge: 0 };
        if (d < minRoadMargin) minRoadMargin = d;
      }

      // 5. All 4 tilled crop beds & flower nursery soil strips (overgrown wild grass along field corners!)
      let cropBorderWeight = 0;
      for (const bed of cropBeds) {
        const dx = Math.abs(x - bed.cx) - bed.hw;
        const dz = Math.abs(z - bed.cz) - bed.hd;
        if (dx < 0 && dz < 0) return { blocked: true, roadTransition: 0, wildEdge: 0 };
        if (dx < 2.2 && dz < 2.2) {
          const edgeD = Math.max(0, Math.max(dx, dz));
          const cornerBoost = dx > -1.4 && dz > -1.4 ? 1.0 : 0.72;
          cropBorderWeight = Math.max(cropBorderWeight, (1.0 - edgeD / 2.2) * cornerBoost);
        }
      }
      if (Math.abs(x - 12.5) < 4.5 && Math.abs(z + 7.2) < 2.3) {
        return { blocked: true, roadTransition: 0, wildEdge: 0 };
      }
      if (Math.abs(x - 24.0) < 5.3 && Math.abs(z + 5.8) < 2.2) {
        return { blocked: true, roadTransition: 0, wildEdge: 0 };
      }

      // 6. Intact building footprints & foundation pads (untrimmed wild grass hugs outer walls!)
      let buildingEdgeWeight = 0;
      for (const b of this.buildings) {
        const dx = Math.abs(x - b.x) - (b.halfW + 0.55);
        const dz = Math.abs(z - b.z) - (b.halfD + 0.55);
        if (dx < 0 && dz < 0) return { blocked: true, roadTransition: 0, wildEdge: 0 };
        if (dx < 1.9 && dz < 1.9) {
          const edgeD = Math.max(0, Math.max(dx, dz));
          buildingEdgeWeight = Math.max(buildingEdgeWeight, 1.0 - edgeD / 1.9);
        }
      }

      // Trodden short-grass transition beside dirt roads, crossroads & worn barnyard edges
      let roadTransition = 0;
      if (minRoadMargin < 2.35) roadTransition = Math.max(roadTransition, 1.0 - minRoadMargin / 2.35);
      if (dAsphalt < 6.8) roadTransition = Math.max(roadTransition, (6.8 - dAsphalt) / 2.05);
      if (crossNorm < 1.28) roadTransition = Math.max(roadTransition, (1.28 - crossNorm) / 0.28);
      if (yardNorm < 1.24) roadTransition = Math.max(roadTransition, (1.24 - yardNorm) / 0.24);

      // Overgrown wild grass bias along pond banks, building perimeters, field corners & farm borders
      let wildEdge = Math.max(cropBorderWeight, buildingEdgeWeight * 0.95);
      if (pondNorm < 1.42) wildEdge = Math.max(wildEdge, (1.42 - pondNorm) / 0.42);
      const outerPerimeter = Math.max(Math.abs(x), Math.abs(z));
      if (outerPerimeter > 43.5) {
        wildEdge = Math.max(wildEdge, Math.min(1.0, (outerPerimeter - 43.5) / 8.5));
      }

      return { blocked: false, roadTransition, wildEdge };
    };

    // Lightweight desktop vs mobile/touch density scaling (80k+ fibers on PC, 37k+ on mobile, 60 FPS locked!)
    const isMobileOrTouch =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches ||
        'ontouchstart' in window ||
        (navigator.maxTouchPoints ?? 0) > 0 ||
        window.innerWidth < 820);

    const targetGrassCount = isMobileOrTouch ? 6200 : 13500;
    const targetFlowerCount = isMobileOrTouch ? 850 : 1300;

    type GrassTier = 'short' | 'medium' | 'tall';
    const grassSpots: Array<{
      x: number;
      z: number;
      sx: number;
      sy: number;
      rotY: number;
      leanX: number;
      leanZ: number;
      tintIdx: number;
    }> = [];

    const pushGrass = (x: number, z: number, tier: GrassTier) => {
      if (grassSpots.length >= targetGrassCount) return;
      let sy: number;
      let sx: number;
      let tintIdx: number;
      if (tier === 'short') {
        // Tier 1 — Sparse & Short Grass (0.35–0.60) with warmer sunlit green-ochre tints
        sy = 0.35 + rand() * 0.25;
        sx = 0.85 + rand() * 0.32;
        tintIdx = rand() < 0.5 ? 0 : 1;
      } else if (tier === 'medium') {
        // Tier 2 — Medium Meadow Grass (0.65–1.05) across open rolling pastures
        sy = 0.65 + rand() * 0.40;
        sx = 0.90 + rand() * 0.34;
        tintIdx = 2 + Math.floor(rand() * 2);
      } else {
        // Tier 3 — Dense & Tall Overgrown Wild Grass (1.15–1.75) in thick wild clumps
        sy = 1.15 + rand() * 0.60;
        sx = 0.95 + rand() * 0.40;
        tintIdx = 4 + Math.floor(rand() * 2);
      }
      grassSpots.push({
        x,
        z,
        sx,
        sy,
        rotY: rand() * Math.PI * 2,
        leanX: (rand() - 0.5) * 0.22,
        leanZ: (rand() - 0.5) * 0.22,
        tintIdx,
      });
    };

    // --- TIER 3 LANDMARK ANCHOR CLUMPS (Tall overgrown wild grass hugging countryside landmarks) ---
    // 1. Thick wild rings hugging tree trunks + medium outer collar
    const treeTallCount = isMobileOrTouch ? 18 : 34;
    for (const tree of this.trees) {
      for (let i = 0; i < treeTallCount; i++) {
        const ang = rand() * Math.PI * 2;
        const inner = i < treeTallCount * 0.72;
        const rad = inner ? 0.7 + rand() * 1.55 : 1.9 + rand() * 1.3;
        const gx = tree.x + Math.cos(ang) * rad;
        const gz = tree.z + Math.sin(ang) * rad;
        if (Math.abs(gx) > 53.5 || Math.abs(gz) > 53.5) continue;
        if (!checkTerrainMask(gx, gz).blocked) {
          pushGrass(gx, gz, inner ? 'tall' : 'medium');
        }
      }
    }

    // 2. Heavily packed tall wild grass along wooden fence lines & low stone borders
    const fenceTuftCount = isMobileOrTouch ? 7 : 13;
    for (const fence of this.fences) {
      if (fence.kind === 'guardrail') continue;
      for (let i = 0; i < fenceTuftCount; i++) {
        const gx = fence.x + (rand() - 0.5) * 2.1;
        const gz = fence.z + (rand() - 0.5) * 2.1;
        if (Math.abs(gx) > 53.5 || Math.abs(gz) > 53.5) continue;
        if (!checkTerrainMask(gx, gz).blocked) {
          pushGrass(gx, gz, rand() < 0.78 ? 'tall' : 'medium');
        }
      }
    }

    // 3. Untrimmed wild grass clumps around every utility pole base
    const poleTuftCount = isMobileOrTouch ? 10 : 18;
    for (const pole of this.poles) {
      for (let i = 0; i < poleTuftCount; i++) {
        const ang = rand() * Math.PI * 2;
        const rad = 0.42 + rand() * 1.05;
        const gx = pole.x + Math.cos(ang) * rad;
        const gz = pole.z + Math.sin(ang) * rad;
        if (Math.abs(gx) > 53.5 || Math.abs(gz) > 53.5) continue;
        if (!checkTerrainMask(gx, gz).blocked) {
          pushGrass(gx, gz, 'tall');
        }
      }
    }

    // 4. Lush reed-like overgrown grass hugging the sunlit pond banks
    const pondBankCount = isMobileOrTouch ? 80 : 155;
    for (let i = 0; i < pondBankCount; i++) {
      const ang = rand() * Math.PI * 2;
      const radialFactor = 1.02 + rand() * 0.28;
      const gx = 36 + Math.cos(ang) * 8.7 * radialFactor;
      const gz = 36 + Math.sin(ang) * 6.9 * radialFactor;
      if (Math.abs(gx) > 53.5 || Math.abs(gz) > 53.5) continue;
      if (!checkTerrainMask(gx, gz).blocked) {
        pushGrass(gx, gz, radialFactor < 1.2 ? 'tall' : 'medium');
      }
    }

    // 5. Untrimmed wild grass along intact building edges & corners
    const buildingEdgeCount = isMobileOrTouch ? 16 : 30;
    for (const b of this.buildings) {
      for (let i = 0; i < buildingEdgeCount; i++) {
        const side = Math.floor(rand() * 4);
        const pad = 0.65 + rand() * 0.95;
        let gx = b.x;
        let gz = b.z;
        if (side === 0) {
          gx += (rand() * 2 - 1) * (b.halfW + pad);
          gz -= b.halfD + pad;
        } else if (side === 1) {
          gx += (rand() * 2 - 1) * (b.halfW + pad);
          gz += b.halfD + pad;
        } else if (side === 2) {
          gx -= b.halfW + pad;
          gz += (rand() * 2 - 1) * (b.halfD + pad);
        } else {
          gx += b.halfW + pad;
          gz += (rand() * 2 - 1) * (b.halfD + pad);
        }
        if (Math.abs(gx) > 53.5 || Math.abs(gz) > 53.5) continue;
        if (!checkTerrainMask(gx, gz).blocked) {
          pushGrass(gx, gz, rand() < 0.72 ? 'tall' : 'medium');
        }
      }
    }

    // --- 3-TIER ORGANIC NOISE-DRIVEN MEADOW DISTRIBUTION (NO UNIFORM CARPET!) ---
    const maxAttempts = targetGrassCount * 7;
    for (let attempt = 0; attempt < maxAttempts && grassSpots.length < targetGrassCount; attempt++) {
      const x = -53.5 + rand() * 107.0;
      const z = -53.5 + rand() * 107.0;
      const mask = checkTerrainMask(x, z);
      if (mask.blocked) continue;

      const dField = densityFbm(x, z);
      const hField = heightFbm(x, z);

      // Combine macro density, height patch noise, landmark wild edges, and trodden road transitions
      const wildScore = Math.max(
        0,
        Math.min(1, dField * 0.52 + hField * 0.34 + mask.wildEdge * 0.50 - mask.roadTransition * 0.44),
      );

      if (wildScore < 0.36) {
        // Tier 1 — Sparse & Short Grass: lower density lets warm sunlit meadow clearings & road verges breathe
        const acceptProb = 0.14 + wildScore * 0.48;
        if (rand() > acceptProb) continue;
        pushGrass(x, z, 'short');
      } else if (wildScore < 0.67) {
        // Tier 2 — Medium Meadow Grass: rolling waves across open pastures & between crop plots
        const acceptProb = 0.46 + (wildScore - 0.36) * 1.05;
        if (rand() > acceptProb) continue;
        pushGrass(x, z, 'medium');
      } else {
        // Tier 3 — Dense & Tall Overgrown Wild Grass: heavily packed 2-tuft micro-clumps!
        if (rand() > 0.94) continue;
        pushGrass(x, z, 'tall');
        // Pack a tight companion clump right next to it so wild pockets read genuinely thick & lush
        const cx = x + (rand() - 0.5) * 0.62;
        const cz = z + (rand() - 0.5) * 0.62;
        if (Math.abs(cx) <= 53.5 && Math.abs(cz) <= 53.5 && !checkTerrainMask(cx, cz).blocked) {
          pushGrass(cx, cz, rand() < 0.8 ? 'tall' : 'medium');
        }
      }
    }

    // Bake WorldBurnMask Channel B (fuel density) & Channel A (surface mask: 0=water, 128=asphalt, 255=land) ONCE at init
    this.burnMask.bakeFuel((wx, wz) => {
      const pondNorm = Math.hypot((wx - 36) / 8.2, (wz - 36) / 6.4);
      if (pondNorm < 0.98) {
        return { fuel: 0, isWater: true, isPaved: false };
      }
      // Paved western slate asphalt surface ONLY (7.2u wide -> 3.6u half-width) gets dampened ember glow,
      // while the gravel shoulder (3.65..4.75) keeps fuel=0 (firebreak) and chars seamlessly with the meadow edge!
      const dAsphalt = distToPoly(wx, wz, asphaltPts);
      if (dAsphalt < 3.65) {
        return { fuel: 0, isWater: false, isPaved: true };
      }
      // Crop plots carry crop fuel (dry wheat/rice/corn catch fire nicely; cabbages resist spread)
      for (const bed of cropBeds) {
        if (Math.abs(wx - bed.cx) < bed.hw && Math.abs(wz - bed.cz) < bed.hd) {
          const isCabbagePlot = bed.cx < 0;
          return { fuel: isCabbagePlot ? 0.48 : 0.78, isWater: false, isPaved: false };
        }
      }
      const mask = checkTerrainMask(wx, wz);
      if (mask.blocked) {
        return { fuel: 0, isWater: false, isPaved: false };
      }
      const dField = densityFbm(wx, wz);
      const hField = heightFbm(wx, wz);
      const wildScore = Math.max(
        0,
        Math.min(1, dField * 0.52 + hField * 0.34 + mask.wildEdge * 0.50 - mask.roadTransition * 0.44),
      );
      // Sparse clearings stay below spread threshold (< 0.58), while thick wild clumps hit 0.80-1.0 fuel!
      const fuel = Math.max(0.18, Math.min(1.0, 0.20 + wildScore * 0.84));
      return { fuel, isWater: false, isPaved: false };
    });
    for (const tree of this.trees) {
      this.burnMask.boostFuelSpot(tree.x, tree.z, 2.3, 0.94);
    }
    for (const pole of this.poles) {
      this.burnMask.boostFuelSpot(pole.x, pole.z, 1.6, 0.92);
    }
    for (const fence of this.fences) {
      if (fence.kind !== 'guardrail') {
        this.burnMask.boostFuelSpot(fence.x, fence.z, 1.45, 0.90);
      }
    }

    // Create shared zero-CPU GPU wind, T-Rex parting & GPU burn mask materials
    const { material: grassMat, uniforms: grassUniforms } = createLushGrassMaterial(
      this.burnMask.texture,
      WORLD_HALF_EXTENT,
    );
    this.grassUniforms = grassUniforms;
    this.grassMat = grassMat;
    this.flowerMat = createLushWildflowerMaterial(grassUniforms);

    // 4x4 spatial frustum-culled chunks for 6,200–13,500 fibrous 6-strand grass clusters!
    // Culls ~75-80% of off-screen grass triangles & vertex shader texture fetches every frame!
    const GRASS_GRID = 4;
    const CELL_SPAN = (WORLD_HALF_EXTENT * 2) / GRASS_GRID;
    const cellIdxOf = (x: number, z: number): number => {
      const gx = Math.max(0, Math.min(GRASS_GRID - 1, Math.floor((x + WORLD_HALF_EXTENT) / CELL_SPAN)));
      const gz = Math.max(0, Math.min(GRASS_GRID - 1, Math.floor((z + WORLD_HALF_EXTENT) / CELL_SPAN)));
      return gz * GRASS_GRID + gx;
    };

    const grassBuckets: Array<typeof grassSpots> = Array.from(
      { length: GRASS_GRID * GRASS_GRID },
      () => [],
    );
    for (const g of grassSpots) {
      grassBuckets[cellIdxOf(g.x, g.z)].push(g);
    }

    const grassGeo = this.buildGrassTuftGeometry();
    this.grassGeo = grassGeo;

    const grassTints = [
      // Tier 1 (Short/Sparse): warmer sunlit green-ochre variations
      new THREE.Color('#fff4c4'),
      new THREE.Color('#f4ebb8'),
      // Tier 2 (Medium Meadow): balanced fresh sunlit pasture greens
      new THREE.Color('#f5ffdb'),
      new THREE.Color('#e4f7c5'),
      // Tier 3 (Tall/Overgrown): lush vibrant depth-rich chartreuse-greens
      new THREE.Color('#eefad2'),
      new THREE.Color('#d7f0b6'),
    ];

    for (let ci = 0; ci < grassBuckets.length; ci++) {
      const bucket = grassBuckets[ci];
      if (bucket.length === 0) continue;
      // Deterministically shuffle within each cell so density scaling thins every meadow evenly
      for (let i = bucket.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = bucket[i];
        bucket[i] = bucket[j];
        bucket[j] = tmp;
      }

      const gx = ci % GRASS_GRID;
      const gz = Math.floor(ci / GRASS_GRID);
      const cellCenterX = -WORLD_HALF_EXTENT + (gx + 0.5) * CELL_SPAN;
      const cellCenterZ = -WORLD_HALF_EXTENT + (gz + 0.5) * CELL_SPAN;

      const chunkMesh = new THREE.InstancedMesh(grassGeo, grassMat, bucket.length);
      const initCount = Math.max(0, Math.round(bucket.length * this.grassDensityScale));
      chunkMesh.count = initCount;
      chunkMesh.visible = initCount > 0;
      chunkMesh.castShadow = false;
      chunkMesh.receiveShadow = true;
      chunkMesh.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(cellCenterX, 1.0, cellCenterZ),
        Math.hypot(CELL_SPAN * 0.5 + 1.5, CELL_SPAN * 0.5 + 1.5, 2.2),
      );
      chunkMesh.frustumCulled = true;

      for (let idx = 0; idx < bucket.length; idx++) {
        const g = bucket[idx];
        _pos.set(g.x, 0, g.z);
        _euler.set(g.leanX, g.rotY, g.leanZ);
        _quat.setFromEuler(_euler);
        _scale.set(g.sx, g.sy, g.sx);
        _mat4.compose(_pos, _quat, _scale);
        chunkMesh.setMatrixAt(idx, _mat4);
        chunkMesh.setColorAt(idx, grassTints[g.tintIdx]);
      }
      chunkMesh.instanceMatrix.needsUpdate = true;
      if (chunkMesh.instanceColor) chunkMesh.instanceColor.needsUpdate = true;
      chunkMesh.updateMatrix();
      chunkMesh.matrixAutoUpdate = false;

      this.grassChunks.push({ mesh: chunkMesh, maxCount: bucket.length });
      this.root.add(chunkMesh);
    }

    // Collect wildflower accent instances: Zone 2 Nursery flowerbeds + Cottage garden + dense meadow clusters
    const flowerSpots: Array<{ x: number; z: number; s: number; rotY: number; colIdx: number }> = [];
    const addFlowerBed = (cx: number, cz: number, w: number, d: number, count: number) => {
      for (let i = 0; i < count; i++) {
        flowerSpots.push({
          x: cx + (rand() - 0.5) * w,
          z: cz + (rand() - 0.5) * d,
          s: 0.92 + rand() * 0.55,
          rotY: rand() * Math.PI * 2,
          colIdx: Math.floor(rand() * 5),
        });
      }
    };
    addFlowerBed(12.5, -7.2, 8.2, 3.8, isMobileOrTouch ? 65 : 95);
    addFlowerBed(24.0, -5.8, 9.6, 3.6, isMobileOrTouch ? 75 : 115);
    addFlowerBed(-31, 16.2, 8.5, 2.2, isMobileOrTouch ? 35 : 52);

    const maxFlowerAttempts = targetFlowerCount * 6;
    for (let attempt = 0; attempt < maxFlowerAttempts && flowerSpots.length < targetFlowerCount; attempt++) {
      const x = -52.5 + rand() * 105.0;
      const z = -52.5 + rand() * 105.0;
      const mask = checkTerrainMask(x, z);
      if (mask.blocked) continue;
      // Flowers cluster naturally in sunny medium-to-wild meadow pockets
      const patch = densityFbm(x + 31.4, z - 22.8);
      if (rand() > 0.20 + patch * 0.65 + mask.wildEdge * 0.35 - mask.roadTransition * 0.20) continue;

      const baseCol = Math.floor(rand() * 5);
      // Spawn small natural bouquet of 1-3 blossoms tucked inside the grass
      const bouquet = rand() < 0.45 ? 2 : 1;
      for (let b = 0; b < bouquet && flowerSpots.length < targetFlowerCount; b++) {
        const fx = x + (b === 0 ? 0 : (rand() - 0.5) * 1.15);
        const fz = z + (b === 0 ? 0 : (rand() - 0.5) * 1.15);
        if (b > 0 && checkTerrainMask(fx, fz).blocked) continue;
        flowerSpots.push({
          x: fx,
          z: fz,
          s: 0.78 + rand() * 0.62,
          rotY: rand() * Math.PI * 2,
          colIdx: rand() < 0.75 ? baseCol : Math.floor(rand() * 5),
        });
      }
    }

    // 4x4 spatial frustum-culled chunks for wildflowers (shares single flowerGeo!)
    const flowerBuckets: Array<typeof flowerSpots> = Array.from(
      { length: GRASS_GRID * GRASS_GRID },
      () => [],
    );
    for (const f of flowerSpots) {
      flowerBuckets[cellIdxOf(f.x, f.z)].push(f);
    }

    const flowerGeo = this.buildWildflowerClusterGeometry();
    this.flowerGeo = flowerGeo;

    const flowerPalette = [
      new THREE.Color('#ef6f6c'), // soft pastel coral-red
      new THREE.Color('#f7da56'), // warm butter yellow
      new THREE.Color('#f27ba8'), // pastel pink
      new THREE.Color('#a78ce2'), // soft lavender
      new THREE.Color('#faf3d8'), // sunlit cream
    ];

    for (let ci = 0; ci < flowerBuckets.length; ci++) {
      const bucket = flowerBuckets[ci];
      if (bucket.length === 0) continue;
      for (let i = bucket.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = bucket[i];
        bucket[i] = bucket[j];
        bucket[j] = tmp;
      }

      const gx = ci % GRASS_GRID;
      const gz = Math.floor(ci / GRASS_GRID);
      const cellCenterX = -WORLD_HALF_EXTENT + (gx + 0.5) * CELL_SPAN;
      const cellCenterZ = -WORLD_HALF_EXTENT + (gz + 0.5) * CELL_SPAN;

      const chunkMesh = new THREE.InstancedMesh(flowerGeo, this.flowerMat, bucket.length);
      const initCount = Math.max(0, Math.round(bucket.length * this.grassDensityScale));
      chunkMesh.count = initCount;
      chunkMesh.visible = initCount > 0;
      chunkMesh.castShadow = false;
      chunkMesh.receiveShadow = true;
      chunkMesh.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(cellCenterX, 0.8, cellCenterZ),
        Math.hypot(CELL_SPAN * 0.5 + 1.5, CELL_SPAN * 0.5 + 1.5, 2.0),
      );
      chunkMesh.frustumCulled = true;

      for (let idx = 0; idx < bucket.length; idx++) {
        const f = bucket[idx];
        _pos.set(f.x, 0, f.z);
        _euler.set((rand() - 0.5) * 0.14, f.rotY, (rand() - 0.5) * 0.14);
        _quat.setFromEuler(_euler);
        _scale.setScalar(f.s);
        _mat4.compose(_pos, _quat, _scale);
        chunkMesh.setMatrixAt(idx, _mat4);
        chunkMesh.setColorAt(idx, flowerPalette[f.colIdx]);
      }
      chunkMesh.instanceMatrix.needsUpdate = true;
      if (chunkMesh.instanceColor) chunkMesh.instanceColor.needsUpdate = true;
      chunkMesh.updateMatrix();
      chunkMesh.matrixAutoUpdate = false;

      this.flowerChunks.push({ mesh: chunkMesh, maxCount: bucket.length });
      this.root.add(chunkMesh);
    }
  }

  // =========================================================================
  // INTERACTIVE TREES & FRUIT TREE ORCHARD ROWS
  // =========================================================================
  private buildTreesAndOrchard(): void {
    const treeDefs: Array<{ x: number; z: number; scale: number; fruit?: 'apple' | 'peach' }> = [
      // Mid-ground sunlit trees framing crossroads & zones
      { x: 9.5, z: -3.0, scale: 1.02 },
      { x: -7.5, z: 9.2, scale: 0.92 },
      { x: -24.5, z: 9.5, scale: 1.08 },
      { x: -39.0, z: 10.0, scale: 1.18 },
      { x: -38.5, z: 33.5, scale: 1.16 },
      { x: -16.5, z: 36.5, scale: 1.15 },
      { x: -4.5, z: 38.5, scale: 1.18 },
      // Zone 1 Barnyard backdrop trees
      { x: -40.5, z: -24.0, scale: 1.24 },
      { x: -38.5, z: -39.0, scale: 1.18 },
      { x: -22.0, z: -40.5, scale: 1.22 },
      { x: -8.0, z: -38.5, scale: 1.15 },
      // Zone 2 Greenhouse Nursery decorative trees
      { x: 8.5, z: -36.0, scale: 1.12 },
      { x: 24.5, z: -37.5, scale: 1.2 },
      { x: 42.0, z: -34.0, scale: 1.18 },
      { x: 44.0, z: -18.5, scale: 1.22 },
      // Zone 3 Fruit Tree Orchard Rows (bright apples & peaches!)
      { x: 25.5, z: 3.5, scale: 1.05, fruit: 'apple' },
      { x: 33.0, z: 3.8, scale: 1.1, fruit: 'peach' },
      { x: 41.0, z: 4.5, scale: 1.08, fruit: 'apple' },
      { x: 43.5, z: 13.5, scale: 1.12, fruit: 'peach' },
      { x: 43.5, z: 22.0, scale: 1.08, fruit: 'apple' },
      { x: 35.5, z: 23.5, scale: 1.04, fruit: 'peach' },
      { x: 18.5, z: 24.0, scale: 1.02, fruit: 'apple' },
      { x: 26.0, z: 42.5, scale: 1.12, fruit: 'peach' },
      { x: 44.5, z: 39.5, scale: 1.18, fruit: 'apple' },
      { x: 12.0, z: 45.5, scale: 1.14, fruit: 'apple' },
    ];

    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5c3f29 });
    const leafMats = [
      new THREE.MeshLambertMaterial({ color: 0x42802e }),
      new THREE.MeshLambertMaterial({ color: 0x56993b }),
      new THREE.MeshLambertMaterial({ color: 0x336824 }),
      new THREE.MeshLambertMaterial({ color: 0x67aa44 }),
    ];
    const appleMat = new THREE.MeshLambertMaterial({ color: 0xe34b44 });
    const peachMat = new THREE.MeshLambertMaterial({ color: 0xf7a55b });
    const treeShadowMat = new THREE.MeshBasicMaterial({
      color: 0x1c2b14,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    const treeShadowGeo = new THREE.CircleGeometry(2.15, 12);
    treeShadowGeo.rotateX(-Math.PI / 2);
    const puffGeo = new THREE.IcosahedronGeometry(1.42, 1);
    const fruitGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);

    treeDefs.forEach((def, idx) => {
      const group = new THREE.Group();
      group.position.set(def.x, 0, def.z);
      group.scale.setScalar(def.scale);
      this.root.add(group);

      const shadow = new THREE.Mesh(treeShadowGeo, treeShadowMat);
      shadow.position.set(0.35, 0.025, 0.25);
      shadow.visible = !this.realShadowsEnabled;
      this.treeBlobShadows.push(shadow);
      group.add(shadow);

      const visualGroup = new THREE.Group();
      group.add(visualGroup);

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 2.4, 6), trunkMat);
      trunk.position.y = 1.2;
      trunk.castShadow = true;
      visualGroup.add(trunk);

      const crownConfigs: Array<[number, number, number, number, number]> = [
        [0, 3.3, 0, 1.18, 0],
        [0.95, 2.85, 0.5, 0.88, 2],
        [-0.9, 2.95, -0.45, 0.92, 1],
        [0.2, 4.35, -0.15, 0.94, 3],
        [-0.35, 3.15, 0.85, 0.82, 0],
      ];
      for (const [cx, cy, cz, cs, mIdx] of crownConfigs) {
        const puff = new THREE.Mesh(puffGeo, leafMats[(mIdx + idx) % leafMats.length]);
        puff.position.set(cx, cy, cz);
        puff.scale.set(cs * 1.05, cs * 0.88, cs);
        puff.castShadow = true;
        puff.receiveShadow = true;
        visualGroup.add(puff);
      }

      if (def.fruit) {
        const fMat = def.fruit === 'apple' ? appleMat : peachMat;
        const spots: Array<[number, number, number]> = [
          [1.15, 3.1, 0.9],
          [-0.95, 3.4, 0.95],
          [0.35, 4.2, 1.05],
          [1.25, 2.7, -0.45],
          [-1.1, 2.9, -0.65],
        ];
        for (const [fx, fy, fz] of spots) {
          const fruit = new THREE.Mesh(fruitGeo, fMat);
          fruit.position.set(fx, fy, fz);
          group.add(fruit);
        }
      }

      this.trees.push({
        id: `tree_${idx}`,
        group,
        visualGroup,
        x: def.x,
        z: def.z,
        radius: 1.55 * def.scale,
        canopyY: 3.4 * def.scale,
        shakeAmp: 0,
        shakePhase: 0,
        smokeClingTimer: 0,
        hasBeenHit: false,
        assetKey: idx % 2 === 0 ? 'tree_1' : 'tree_2',
      });
    });
  }

  // =========================================================================
  // INSTANCED DENSE BORDER TREELINE & HEDGEROWS (3 Draw Calls framing +/-54..66!)
  // =========================================================================
  private buildBorderTreelineAndHedgerows(): void {
    let seed = 9191;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const borderTrees: Array<{ x: number; z: number; s: number; colIdx: number }> = [];
    const hedges: Array<{ x: number; z: number; sx: number; sy: number; sz: number; colIdx: number }> = [];

    // Perimeter ring outside playable extent (+/- 54..65)
    for (let side = 0; side < 4; side++) {
      for (let i = -56; i <= 56; i += 4.2) {
        const jitterAlong = (rand() - 0.5) * 2.2;
        const depth1 = 56.5 + rand() * 3.8;
        const depth2 = 61.5 + rand() * 4.5;
        for (const depth of [depth1, depth2]) {
          let x = 0;
          let z = 0;
          if (side === 0) {
            x = i + jitterAlong;
            z = -depth;
          } else if (side === 1) {
            x = i + jitterAlong;
            z = depth;
          } else if (side === 2) {
            x = -depth;
            z = i + jitterAlong;
          } else {
            x = depth;
            z = i + jitterAlong;
          }
          // Leave clean opening where the western asphalt road enters/exits
          if (x < -42 && x > -52 && Math.abs(z) > 50) continue;
          borderTrees.push({ x, z, s: 1.05 + rand() * 0.52, colIdx: Math.floor(rand() * 4) });
        }

        // Lush inner hedgerow bush right along +/- 54.6 perimeter
        let hx = 0;
        let hz = 0;
        if (side === 0) {
          hx = i;
          hz = -54.8;
        } else if (side === 1) {
          hx = i;
          hz = 54.8;
        } else if (side === 2) {
          hx = -54.8;
          hz = i;
        } else {
          hx = 54.8;
          hz = i;
        }
        hedges.push({
          x: hx + (rand() - 0.5) * 1.2,
          z: hz + (rand() - 0.5) * 1.2,
          sx: 1.5 + rand() * 0.9,
          sy: 1.0 + rand() * 0.55,
          sz: 1.5 + rand() * 0.9,
          colIdx: Math.floor(rand() * 3),
        });
      }
    }

    // Split border treeline & hedges into 8 tight frustum-culled perimeter octants (culls ~75-100% when in playable center!)
    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.48, 2.8, 6);
    trunkGeo.translate(0, 1.4, 0);
    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x573b27 });

    const canopyGeo = new THREE.IcosahedronGeometry(2.1, 1);
    canopyGeo.scale(1.1, 0.95, 1.1);
    canopyGeo.translate(0, 4.1, 0);
    const canopyMat = new THREE.MeshLambertMaterial({ color: 0xffffff });

    const canopyPalette = [
      new THREE.Color('#3b7328'),
      new THREE.Color('#4a8632'),
      new THREE.Color('#2f6021'),
      new THREE.Color('#5a973d'),
    ];

    const hedgeGeo = new THREE.DodecahedronGeometry(1.0, 0);
    hedgeGeo.translate(0, 0.65, 0);
    const hedgeMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const hedgePalette = [
      new THREE.Color('#4c8532'),
      new THREE.Color('#5d9a3e'),
      new THREE.Color('#3e7329'),
    ];

    const borderOctantOf = (x: number, z: number): number => {
      if (Math.abs(z) >= Math.abs(x)) {
        return (z < 0 ? 0 : 2) + (x < 0 ? 0 : 1);
      }
      return (x < 0 ? 4 : 6) + (z < 0 ? 0 : 1);
    };

    const treeBuckets: Array<typeof borderTrees> = Array.from({ length: 8 }, () => []);
    for (const t of borderTrees) {
      treeBuckets[borderOctantOf(t.x, t.z)].push(t);
    }
    const hedgeBuckets: Array<typeof hedges> = Array.from({ length: 8 }, () => []);
    for (const h of hedges) {
      hedgeBuckets[borderOctantOf(h.x, h.z)].push(h);
    }

    const computeBucketSphere = (items: ReadonlyArray<{ x: number; z: number }>, yCenter: number, pad: number): THREE.Sphere => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const it of items) {
        if (it.x < minX) minX = it.x;
        if (it.x > maxX) maxX = it.x;
        if (it.z < minZ) minZ = it.z;
        if (it.z > maxZ) maxZ = it.z;
      }
      const cx = (minX + maxX) * 0.5;
      const cz = (minZ + maxZ) * 0.5;
      const rad = Math.hypot((maxX - minX) * 0.5, (maxZ - minZ) * 0.5) + pad;
      return new THREE.Sphere(new THREE.Vector3(cx, yCenter, cz), rad);
    };

    for (let oi = 0; oi < 8; oi++) {
      const tb = treeBuckets[oi];
      if (tb.length > 0) {
        const sphere = computeBucketSphere(tb, 3.6, 5.5);
        const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, tb.length);
        trunkMesh.boundingSphere = sphere.clone();
        trunkMesh.frustumCulled = true;
        const canopyMesh = new THREE.InstancedMesh(canopyGeo, canopyMat, tb.length);
        canopyMesh.boundingSphere = sphere.clone();
        canopyMesh.frustumCulled = true;

        tb.forEach((t, idx) => {
          _pos.set(t.x, 0, t.z);
          _euler.set(0, (oi * 37 + idx) * 0.9, 0);
          _quat.setFromEuler(_euler);
          _scale.setScalar(t.s);
          _mat4.compose(_pos, _quat, _scale);
          trunkMesh.setMatrixAt(idx, _mat4);
          canopyMesh.setMatrixAt(idx, _mat4);
          canopyMesh.setColorAt(idx, canopyPalette[t.colIdx]);
        });
        trunkMesh.instanceMatrix.needsUpdate = true;
        canopyMesh.instanceMatrix.needsUpdate = true;
        if (canopyMesh.instanceColor) canopyMesh.instanceColor.needsUpdate = true;
        trunkMesh.updateMatrix();
        trunkMesh.matrixAutoUpdate = false;
        canopyMesh.updateMatrix();
        canopyMesh.matrixAutoUpdate = false;
        this.root.add(trunkMesh, canopyMesh);
      }

      const hb = hedgeBuckets[oi];
      if (hb.length > 0) {
        const hedgeMesh = new THREE.InstancedMesh(hedgeGeo, hedgeMat, hb.length);
        hedgeMesh.boundingSphere = computeBucketSphere(hb, 1.0, 3.5);
        hedgeMesh.frustumCulled = true;
        hb.forEach((h, idx) => {
          _pos.set(h.x, 0, h.z);
          _euler.set(0, (oi * 23 + idx) * 0.6, 0);
          _quat.setFromEuler(_euler);
          _scale.set(h.sx, h.sy, h.sz);
          _mat4.compose(_pos, _quat, _scale);
          hedgeMesh.setMatrixAt(idx, _mat4);
          hedgeMesh.setColorAt(idx, hedgePalette[h.colIdx]);
        });
        hedgeMesh.instanceMatrix.needsUpdate = true;
        if (hedgeMesh.instanceColor) hedgeMesh.instanceColor.needsUpdate = true;
        hedgeMesh.updateMatrix();
        hedgeMesh.matrixAutoUpdate = false;
        this.root.add(hedgeMesh);
      }
    }
  }

  // =========================================================================
  // TIER 1 LIGHT DESTRUCTIBLE PROPS ACROSS ALL 4 ZONES
  // =========================================================================
  private buildFarmProps(): void {
    const hayMat = new THREE.MeshLambertMaterial({ color: 0xddb655 });
    const crateMat = new THREE.MeshLambertMaterial({ color: 0xa87c4b });
    const drumMat = new THREE.MeshLambertMaterial({ color: 0x4b748c });
    const potMat = new THREE.MeshLambertMaterial({ color: 0xc96f4b });
    const bushMat = new THREE.MeshLambertMaterial({ color: 0x528d37 });
    const mailboxMat = new THREE.MeshLambertMaterial({ color: 0x4c78a6 });
    const mailPostMat = new THREE.MeshLambertMaterial({ color: 0x7b5a3a });
    const cartMat = new THREE.MeshLambertMaterial({ color: 0x916740 });
    const tableMat = new THREE.MeshLambertMaterial({ color: 0x9b744b });

    const propConfigs: Array<{
      x: number;
      z: number;
      kind: 'hay' | 'crate' | 'drum' | 'potting_table' | 'bush' | 'mailbox' | 'cart' | 'pumpkin';
    }> = [
      // Zone 1 Barnyard props
      { x: -15.5, z: -17.0, kind: 'hay' },
      { x: -13.4, z: -16.6, kind: 'hay' },
      { x: -24.5, z: -14.5, kind: 'hay' },
      { x: -26.2, z: -13.6, kind: 'crate' },
      { x: -5.2, z: -13.5, kind: 'crate' },
      { x: -4.2, z: -14.6, kind: 'drum' },
      { x: -29.0, z: -22.5, kind: 'hay' },
      // Zone 2 Greenhouse Nursery props (potting tables, pots, crates, bushes)
      { x: 16.5, z: -16.2, kind: 'potting_table' },
      { x: 22.0, z: -17.0, kind: 'potting_table' },
      { x: 34.5, z: -16.5, kind: 'crate' },
      { x: 15.2, z: -11.5, kind: 'crate' },
      { x: 9.2, z: -10.5, kind: 'bush' },
      { x: 35.0, z: -8.5, kind: 'bush' },
      // Zone 3 Crop Fields & Orchard props (wooden carts, hay bales, drums, bushes, pumpkins)
      { x: 22.5, z: 22.0, kind: 'cart' },
      { x: 10.5, z: 22.5, kind: 'hay' },
      { x: 12.2, z: 23.2, kind: 'hay' },
      { x: 25.0, z: 18.0, kind: 'crate' },
      { x: 26.2, z: 18.5, kind: 'drum' },
      { x: 8.2, z: 6.1, kind: 'drum' },
      { x: 9.6, z: 6.2, kind: 'crate' },
      { x: 21.0, z: 32.5, kind: 'bush' },
      { x: 19.5, z: 22.0, kind: 'pumpkin' },
      { x: 18.2, z: 23.0, kind: 'pumpkin' },
      // Zone 4 Roadside Village props (mailboxes, crates, bushes, cart, pumpkins)
      { x: -22.2, z: 19.2, kind: 'mailbox' },
      { x: -13.8, z: 9.5, kind: 'mailbox' },
      { x: -14.8, z: 12.6, kind: 'crate' },
      { x: -15.6, z: 13.8, kind: 'crate' },
      { x: -16.8, z: 14.2, kind: 'pumpkin' },
      { x: -18.4, z: 14.1, kind: 'pumpkin' },
      { x: -24.5, z: 24.5, kind: 'bush' },
      { x: -35.5, z: 26.0, kind: 'bush' },
      { x: -26.5, z: 25.6, kind: 'pumpkin' },
      { x: -28.0, z: 25.8, kind: 'pumpkin' },
      { x: -17.5, z: 25.5, kind: 'cart' },
      { x: -7.5, z: 6.8, kind: 'crate' },
    ];

    propConfigs.forEach((cfg, idx) => {
      const grp = new THREE.Group();
      grp.position.set(cfg.x, 0, cfg.z);
      const visualGroup = new THREE.Group();
      grp.add(visualGroup);
      let color = 0xddb655;
      let radius = 0.95;
      let assetSwap: { key: FarmAssetKey; fit: FitAssetOptions } | undefined;

      if (cfg.kind === 'hay') {
        const bale = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.78, 1.35, 9), hayMat);
        bale.rotation.z = Math.PI / 2;
        bale.rotation.y = idx * 0.5;
        bale.position.y = 0.78;
        bale.castShadow = true;
        visualGroup.add(bale);
        color = 0xddb655;
        assetSwap = {
          key: 'hay',
          fit: {
            targetW: 1.55,
            targetH: 1.4,
            targetD: 1.55,
            yawOffset: idx * 0.5,
            brightnessLift: 1.24,
          },
        };
      } else if (cfg.kind === 'crate') {
        const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 1.1), crateMat);
        box.position.y = 0.5;
        box.rotation.y = idx * 0.4;
        box.castShadow = true;
        visualGroup.add(box);
        color = 0xa87c4b;
        assetSwap = {
          key: 'crate',
          fit: {
            targetW: 1.15,
            targetH: 1.1,
            targetD: 1.15,
            yawOffset: idx * 0.4,
            brightnessLift: 1.28,
          },
        };
      } else if (cfg.kind === 'drum') {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.15, 8), drumMat);
        drum.position.y = 0.58;
        drum.castShadow = true;
        visualGroup.add(drum);
        color = 0x4b748c;
        assetSwap = {
          key: 'barrel',
          fit: {
            targetW: 0.95,
            targetH: 1.22,
            targetD: 0.95,
            yawOffset: idx * 0.6,
            brightnessLift: 1.28,
          },
        };
      } else if (cfg.kind === 'potting_table') {
        const top = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.16, 1.05), tableMat);
        top.position.y = 0.95;
        top.castShadow = true;
        visualGroup.add(top);
        for (const [lx, lz] of [
          [-0.9, -0.4],
          [0.9, -0.4],
          [-0.9, 0.4],
          [0.9, 0.4],
        ]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.95, 0.12), mailPostMat);
          leg.position.set(lx, 0.47, lz);
          visualGroup.add(leg);
        }
        for (const px of [-0.55, 0.0, 0.55]) {
          const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.13, 0.3, 7), potMat);
          pot.position.set(px, 1.18, 0);
          visualGroup.add(pot);
        }
        color = 0xc96f4b;
        radius = 1.2;
      } else if (cfg.kind === 'bush') {
        const b1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 0), bushMat);
        b1.scale.set(1.25, 0.85, 1.15);
        b1.position.y = 0.58;
        b1.castShadow = true;
        visualGroup.add(b1);
        color = 0x528d37;
        radius = 1.05;
        assetSwap = {
          key: 'bush',
          fit: {
            targetW: 1.75,
            targetH: 1.45,
            targetD: 1.75,
            yawOffset: idx * 0.9,
            brightnessLift: 1.0,
            materialColorOverrides: {
              Leaves: idx % 2 === 0 ? 0x43852e : 0x529639,
              Tree: 0x5e3f27,
            },
          },
        };
      } else if (cfg.kind === 'mailbox') {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.2, 0.16), mailPostMat);
        post.position.y = 0.6;
        post.castShadow = true;
        visualGroup.add(post);
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.32, 0.62), mailboxMat);
        box.position.y = 1.28;
        box.castShadow = true;
        visualGroup.add(box);
        color = 0x4c78a6;
        radius = 0.65;
      } else if (cfg.kind === 'pumpkin') {
        const pump = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.52, 0),
          new THREE.MeshLambertMaterial({ color: 0xe67e29 }),
        );
        pump.scale.set(1.15, 0.85, 1.15);
        pump.position.y = 0.42;
        pump.castShadow = true;
        visualGroup.add(pump);
        color = 0xe67e29;
        radius = 0.85;
        assetSwap = {
          key: 'crop_pumpkin',
          fit: {
            targetW: 1.55,
            targetH: 0.85,
            targetD: 1.55,
            yawOffset: idx * 1.2,
            brightnessLift: 1.0,
            materialColorOverrides: {
              Orange: 0xea8128,
              Green: 0x569634,
              DarkGreen: 0x3e7826,
            },
          },
        };
      } else {
        // Wooden farm cart
        const bed = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 1.35), cartMat);
        bed.position.y = 0.78;
        bed.castShadow = true;
        visualGroup.add(bed);
        for (const wz of [-0.75, 0.75]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.16, 8), mailPostMat);
          wheel.rotation.x = Math.PI / 2;
          wheel.position.set(0, 0.48, wz);
          wheel.castShadow = true;
          visualGroup.add(wheel);
        }
        color = 0x916740;
        radius = 1.3;
        assetSwap = {
          key: 'cart',
          fit: {
            targetW: 1.85,
            targetH: 1.65,
            targetD: 2.45,
            yawOffset: idx * 0.55,
            brightnessLift: 1.24,
          },
        };
      }

      this.root.add(grp);
      this.props.push({
        id: `prop_${idx}`,
        group: grp,
        visualGroup,
        x: cfg.x,
        z: cfg.z,
        radius,
        destroyed: false,
        color,
        assetSwap,
      });
    });
  }

  /**
   * Asynchronously preloads each unique CC0 `.glb` asset once from `/models/farm/` and swaps
   * the procedural visual meshes IN-PLACE inside each existing building, tree, and prop container.
   * Footprint, collision bounds, HP tiers, charring, collapse/topple physics, and rubble stay 100% intact.
   */
  private loadAndSwapGlbVisuals(): void {
    // 1. Swap Tier 2 & Tier 3 destructible buildings
    for (const b of this.buildings) {
      if (!b.assetSwap) continue;
      const { key, fit } = b.assetSwap;
      void this.assetLibrary.loadAsset(key).then((template) => {
        if (!template || this.disposed) return;
        const { group, tintableMaterials } = this.assetLibrary.instantiateFitted(template, fit);

        // Dispose replaced procedural fallback materials cleanly
        for (const oldEntry of b.tintableMaterials) {
          oldEntry.mat.dispose();
        }
        b.visualGroup.clear();
        b.visualGroup.add(group);
        b.tintableMaterials = tintableMaterials;

        // Baked low-poly windmill mesh does not use the procedural detached blade pivot
        if (key === 'windmill') {
          b.windmillBlades = undefined;
        }

        // Preserve any progressive charring already applied if building took hits while loading
        if (b.hp > 0 && b.hp < b.maxHp) {
          const dmgRatio = 1 - b.hp / b.maxHp;
          for (const entry of b.tintableMaterials) {
            entry.mat.color.copy(entry.baseColor).lerp(_charColor, dmgRatio * 0.44);
          }
        }
      });
    }

    // 2. Swap interactive farm & orchard trees (keeping grounded shadow + orchard fruit markers!)
    const treeYawOffsets = [0.2, 1.4, 2.7, 4.1, 5.3];
    const treeLeafGreens = [0x3d7e2a, 0x4b8f33, 0x336e23, 0x589b3b];
    this.trees.forEach((tree, idx) => {
      void this.assetLibrary.loadAsset(tree.assetKey).then((template) => {
        if (!template || this.disposed) return;
        const isBroadTree = tree.assetKey === 'tree_2';
        const { group } = this.assetLibrary.instantiateFitted(template, {
          targetW: isBroadTree ? 6.2 : 4.8,
          targetH: isBroadTree ? 6.4 : 6.0,
          targetD: isBroadTree ? 6.6 : 4.8,
          fitMode: 'uniform',
          yawOffset: treeYawOffsets[idx % treeYawOffsets.length],
          brightnessLift: 1.0,
          materialColorOverrides: {
            Leaves: treeLeafGreens[idx % treeLeafGreens.length],
            Tree: 0x624229,
          },
        });
        tree.visualGroup.clear();
        tree.visualGroup.add(group);
      });
    });

    // 3. Swap Tier 1 hay bales, crates, barrels, wooden carts, pumpkins & bushes
    for (const prop of this.props) {
      if (!prop.assetSwap) continue;
      const { key, fit } = prop.assetSwap;
      void this.assetLibrary.loadAsset(key).then((template) => {
        if (!template || this.disposed) return;
        const { group } = this.assetLibrary.instantiateFitted(template, fit);
        prop.visualGroup.clear();
        prop.visualGroup.add(group);
      });
    }

    // 4. Swap instanced 3D Crops (Real Rice Paddy, Golden Wheat, Corn with Cobs, Leafy Cabbages)
    const swapCropKind = (
      kind: CropKind,
      assetKey: FarmAssetKey,
      fit: FitAssetOptions,
      fallbackMesh: THREE.InstancedMesh,
      plotCenter: [number, number, number],
      plotRadius: number,
      assignBatch: (batch: InstancedGlbBatch) => void,
    ) => {
      const list = this.crops.filter((c) => c.kind === kind);
      if (list.length === 0) return;
      void this.assetLibrary.loadAsset(assetKey).then((template) => {
        if (!template || this.disposed) return;
        const { group } = this.assetLibrary.instantiateFitted(template, fit);
        // Disable shadow casting on hundreds of small crops (~30k+ fewer shadow triangles/frame) while keeping receiveShadow!
        const batch = new InstancedGlbBatch(group, list.length, { castShadow: false, receiveShadow: true });
        // Enable tight frustum culling per crop plot (culls up to 213k off-screen crop triangles every frame!)
        batch.setBoundingSphere(new THREE.Vector3(plotCenter[0], plotCenter[1], plotCenter[2]), plotRadius);
        // Patch every cloned crop GLB material to char, wilt & glow in sync with WorldBurnMask on the GPU!
        for (const part of batch.parts) {
          const mats = Array.isArray(part.mesh.material)
            ? part.mesh.material
            : [part.mesh.material];
          for (const m of mats) {
            if (m) applyWorldBurnToMaterial(m, this.groundBurnUniforms);
          }
        }
        assignBatch(batch);
        for (const crop of list) {
          this.writeCropMatrix(crop, 0);
        }
        batch.markMatrixDirty();
        this.root.add(batch.group);
        fallbackMesh.visible = false;
      });
    };

    swapCropKind(
      'rice',
      'crop_rice',
      {
        targetW: 1.65,
        targetH: 1.55,
        targetD: 1.65,
        fitMode: 'uniform',
        brightnessLift: 1.0,
        materialColorOverrides: {
          Green: 0x559633,
          LightGreen: 0xe2c14a,
        },
      },
      this.riceMesh,
      [15, 1.0, 13.5],
      11.2,
      (b) => {
        this.riceGlbBatch = b;
      },
    );

    swapCropKind(
      'wheat',
      'crop_wheat',
      {
        targetW: 1.15,
        targetH: 1.6,
        targetD: 1.15,
        fitMode: 'uniform',
        brightnessLift: 1.0,
        materialColorOverrides: {
          Yellow: 0xe4bb46,
        },
      },
      this.wheatMesh,
      [14.5, 1.0, 36.0],
      11.0,
      (b) => {
        this.wheatGlbBatch = b;
      },
    );

    swapCropKind(
      'corn',
      'crop_corn',
      {
        targetW: 1.35,
        targetH: 2.35,
        targetD: 1.35,
        fitMode: 'uniform',
        brightnessLift: 1.0,
        materialColorOverrides: {
          Green: 0x4b8d2d,
          Yellow: 0xf4cd42,
        },
      },
      this.cornMesh,
      [34.0, 1.4, 13.5],
      10.5,
      (b) => {
        this.cornGlbBatch = b;
      },
    );

    swapCropKind(
      'cabbage',
      'crop_cabbage',
      {
        targetW: 1.35,
        targetH: 0.75,
        targetD: 1.35,
        fitMode: 'uniform',
        brightnessLift: 1.0,
        materialColorOverrides: {
          DarkGreen: 0x5ca33a,
        },
      },
      this.cabbageMesh,
      [-10.5, 0.8, 22.0],
      10.5,
      (b) => {
        this.cabbageGlbBatch = b;
      },
    );
  }

  /**
   * Tramples crops directly under the beast's heavy stomping feet.
   */
  public trampleCropsAt(
    x: number,
    z: number,
    radius: number,
    stats: DestructionStats,
    onCropFlatten?: (cx: number, cz: number) => void,
  ): void {
    let riceDirty = false;
    let wheatDirty = false;
    let cornDirty = false;
    let cabbageDirty = false;
    for (const crop of this.crops) {
      if (crop.trampled) continue;
      if (circleOverlap(x, z, radius, crop.x, crop.z, 0.55)) {
        crop.trampled = true;
        this.writeCropMatrix(crop, 0);
        if (crop.kind === 'rice') riceDirty = true;
        else if (crop.kind === 'wheat') wheatDirty = true;
        else if (crop.kind === 'corn') cornDirty = true;
        else cabbageDirty = true;
        registerDestruction(stats, 'crops', 1);
        onCropFlatten?.(crop.x, crop.z);
      }
    }
    this.markCropBatchDirty(riceDirty, wheatDirty, cornDirty, cabbageDirty);
  }

  private damageBuilding(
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
      // Non-lethal damage feedback: sharp 0.18s structural jolt, slight dent tilt, progressive charring
      b.hitShakeTimer = 0.18;
      const dmgRatio = 1 - b.hp / b.maxHp;
      for (const entry of b.tintableMaterials) {
        entry.mat.color.copy(entry.baseColor).lerp(_charColor, dmgRatio * 0.44);
      }
      callbacks.onBuildingDamage?.(ev);
    } else {
      // LETHAL COLLAPSE: immediately disable solid collision so T-Rex walks through smoking ruins!
      b.solid = false;
      b.collapsing = true;
      b.collapseTimer = 0;
      b.hitShakeTimer = 0;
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

  /**
   * Applies destructive force at (x, z) with given radius, impulse direction, and tiered skill damage.
   */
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

    // 1. Tier 2 & Tier 3 Destructible Buildings
    for (const b of this.buildings) {
      if (b.hp <= 0) continue;
      if (circleIntersectsCollider(x, z, radius, b)) {
        if (this.damageBuilding(b, damage, dirX, dirZ, x, z, hitCooldownSec, stats, callbacks)) {
          hits++;
        }
      }
    }

    // 2. Utility Poles & Power Line Cascade (Tier 1)
    for (const pole of this.poles) {
      if (pole.destroyed) continue;
      if (circleOverlap(x, z, radius, pole.x, pole.z, 0.9)) {
        pole.destroyed = true;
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

        const toSnap = findSpansToSnap(this.spans, pole.id);
        for (const snapInfo of toSnap) {
          const span = this.spans.find((s) => s.id === snapInfo.id);
          if (span) {
            span.snapped = true;
            const neighbor = this.poleMap.get(snapInfo.danglingFromPoleId);
            span.danglingFrom = neighbor && !neighbor.destroyed ? neighbor.id : null;
            span.swingAmp = 0.85;
          }
        }
      }
    }

    // 3. Instanced Wooden Fences, Guardrails & Low Stone Walls (Tier 1)
    let fenceDirty = false;
    for (const fence of this.fences) {
      if (fence.destroyed) continue;
      if (circleOverlap(x, z, radius, fence.x, fence.z, 1.2)) {
        fence.destroyed = true;
        this.writeFenceSegment(fence);
        fenceDirty = true;
        hits++;
        registerDestruction(stats, 'fences', 3);
        callbacks.onWoodBreak(fence.x, fence.z, fence.color);
      }
    }
    if (fenceDirty) this.markFenceMatricesDirty();

    // 4. Farm Props (hay bales, crates, barrels, potting tables, carts, mailboxes, dock)
    for (const prop of this.props) {
      if (prop.destroyed) continue;
      if (circleOverlap(x, z, radius, prop.x, prop.z, prop.radius)) {
        prop.destroyed = true;
        prop.group.visible = false;
        hits++;
        registerDestruction(stats, 'props', 4);
        callbacks.onWoodBreak(prop.x, prop.z, prop.color);
      }
    }

    // 5. Crops
    this.trampleCropsAt(x, z, radius + 0.6, stats, callbacks.onCropFlatten);

    // 6. Trees & Orchard — shake vigorously and catch clinging black smoke wisps
    for (const tree of this.trees) {
      if (circleOverlap(x, z, radius + 0.5, tree.x, tree.z, tree.radius)) {
        tree.shakeAmp = Math.min(0.24, tree.shakeAmp + 0.17);
        tree.smokeClingTimer = 9.0;
        if (!tree.hasBeenHit) {
          tree.hasBeenHit = true;
          registerDestruction(stats, 'trees', 5);
        }
        hits++;
        callbacks.onTreeHit(tree.x, tree.canopyY, tree.z);
      }
    }

    return hits;
  }

  /**
   * Wide wingspan destruction swath (~7.0u wide perpendicular to flight) for Comet Dash Stage 2
   * ("Blazing Shadow-Wing Skim"):
   * - Tier 1 (poles, fences, props, crops, trees): instant obliteration across the entire wing sweep,
   *   flinging debris outward left/right!
   * - Tier 2 Structures (Greenhouses, Sheds, Silos, Water Tower, Tractors): instant catastrophic
   *   demolition (4 dmg) on fly-through without stopping flight.
   * - Tier 3 Landmarks (Barn, Farmhouse, Windmill): heavy 4 dmg slam; if destroyed, blasts straight
   *   through; if still standing with remaining HP right in the fuselage path, returns `blockedByTier3`
   *   to trigger a dramatic wing-scrape skid stop!
   */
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

    // 1. Tier 2 & Tier 3 Destructible Buildings (+ massive 7.0u demolition shockwave!)
    for (const b of this.buildings) {
      if (b.hp <= 0) continue;
      const effRadius = Math.max(b.halfW, b.halfD) * 0.9;
      const check = pointInWingSwath(originX, originZ, dirX, dirZ, b.x, b.z, effRadius, halfWidth, 2.8, 1.5);
      if (!check.hit) continue;

      const dmg = structureDamage; // Instant demolition for Tier 2 (3 HP), heavy slam on Tier 3 (5 HP)!
      const cd = b.tier === 3 ? 0.45 : 0;
      if (this.damageBuilding(b, dmg, dirX, dirZ, originX, originZ, cd, stats, callbacks)) {
        hits++;
        structureBlastPoints.push({ x: b.x, z: b.z, tier: b.tier });
      }

      // If a massive Tier 3 landmark survives right in our flight core, trigger dramatic wing-scrape stop!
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

    // 2. Utility Poles & Power Line Cascade
    for (const pole of this.poles) {
      if (pole.destroyed) continue;
      const check = pointInWingSwath(originX, originZ, dirX, dirZ, pole.x, pole.z, 0.95, halfWidth);
      if (!check.hit) continue;
      pole.destroyed = true;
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

      const toSnap = findSpansToSnap(this.spans, pole.id);
      for (const snapInfo of toSnap) {
        const span = this.spans.find((s) => s.id === snapInfo.id);
        if (span) {
          span.snapped = true;
          const neighbor = this.poleMap.get(snapInfo.danglingFromPoleId);
          span.danglingFrom = neighbor && !neighbor.destroyed ? neighbor.id : null;
          span.swingAmp = 0.95;
        }
      }
    }

    // 3. Instanced Wooden Fences, Guardrails & Low Stone Walls (flung outward left/right!)
    let fenceDirty = false;
    for (const fence of this.fences) {
      if (fence.destroyed) continue;
      const check = pointInWingSwath(originX, originZ, dirX, dirZ, fence.x, fence.z, 1.25, halfWidth);
      if (!check.hit) continue;
      fence.destroyed = true;
      this.writeFenceSegment(fence);
      fenceDirty = true;
      hits++;
      if (tier1BlastPoints.length < 2) {
        tier1BlastPoints.push({ x: fence.x, z: fence.z });
      }
      registerDestruction(stats, 'fences', 3);
      if (callbacks.onWingSideBurst) {
        callbacks.onWingSideBurst(fence.x, fence.z, fence.color, perpX * check.perpSide, perpZ * check.perpSide);
      } else {
        callbacks.onWoodBreak(fence.x, fence.z, fence.color);
      }
    }
    if (fenceDirty) this.markFenceMatricesDirty();

    // 4. Tier 1 Farm Props (hay bales, crates, barrels, carts, pumpkins, bushes)
    for (const prop of this.props) {
      if (prop.destroyed) continue;
      const check = pointInWingSwath(originX, originZ, dirX, dirZ, prop.x, prop.z, prop.radius, halfWidth);
      if (!check.hit) continue;
      prop.destroyed = true;
      prop.group.visible = false;
      hits++;
      tier1BlastPoints.push({ x: prop.x, z: prop.z });
      registerDestruction(stats, 'props', 4);
      if (callbacks.onWingSideBurst) {
        callbacks.onWingSideBurst(prop.x, prop.z, prop.color, perpX * check.perpSide, perpZ * check.perpSide);
      } else {
        callbacks.onWoodBreak(prop.x, prop.z, prop.color);
      }
    }

    // 5. Crops shredded across the entire 7.0u wing swath
    let riceDirty = false;
    let wheatDirty = false;
    let cornDirty = false;
    let cabbageDirty = false;
    for (const crop of this.crops) {
      if (crop.trampled) continue;
      const check = pointInWingSwath(originX, originZ, dirX, dirZ, crop.x, crop.z, 0.65, halfWidth);
      if (!check.hit) continue;
      crop.trampled = true;
      this.writeCropMatrix(crop, 0);
      if (crop.kind === 'rice') riceDirty = true;
      else if (crop.kind === 'wheat') wheatDirty = true;
      else if (crop.kind === 'corn') cornDirty = true;
      else cabbageDirty = true;
      hits++;
      registerDestruction(stats, 'crops', 1);
      callbacks.onCropFlatten(crop.x, crop.z);
    }
    this.markCropBatchDirty(riceDirty, wheatDirty, cornDirty, cabbageDirty);

    // 6. Trees & Orchard shaken violently by the sweeping wing wake
    for (const tree of this.trees) {
      const check = pointInWingSwath(originX, originZ, dirX, dirZ, tree.x, tree.z, tree.radius, halfWidth + 0.4);
      if (!check.hit) continue;
      const shouldNotify = tree.shakeAmp < 0.14;
      tree.shakeAmp = Math.min(0.28, tree.shakeAmp + 0.22);
      tree.smokeClingTimer = 9.0;
      if (!tree.hasBeenHit) {
        tree.hasBeenHit = true;
        registerDestruction(stats, 'trees', 5);
      }
      if (shouldNotify) {
        hits++;
        callbacks.onTreeHit(tree.x, tree.canopyY, tree.z);
      }
    }

    // 7. Secondary Collision Blast Shockwaves!
    // Compact Tier 1 blast pulse (radius 3.2u) scatters adjacent props/fences/crops outward
    if (tier1BlastPoints.length > 0 && structureBlastPoints.length === 0) {
      const pt = tier1BlastPoints[0];
      hits += this.applyDestructionArea(
        pt.x,
        pt.z,
        BEAST_WING_TIER1_BLAST_RADIUS,
        dirX,
        dirZ,
        stats,
        callbacks,
        1,
        0.35,
      );
    }
    // Massive Tier 2/3 building smash demolition shockwave (radius 7.0u, bonus 3 dmg to adjacent props/structures!)
    for (const sHit of structureBlastPoints) {
      hits += this.applyDestructionArea(
        sHit.x,
        sHit.z,
        BEAST_WING_STRUCTURE_BLAST_RADIUS,
        dirX,
        dirZ,
        stats,
        callbacks,
        3,
        0.28,
      );
    }

    return { hits, tier1BlastPoints, structureBlastPoints, blockedByTier3 };
  }

  /**
   * Sweeping cone destruction check for the Black Flame Breath torrent.
   * Damages/demolishes Tier 2 & Tier 3 buildings, snaps utility poles, shatters fences & crops.
   */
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

    // 1. Tier 2 & Tier 3 Destructible Buildings
    for (const b of this.buildings) {
      if (b.hp <= 0) continue;
      const effRadius = Math.max(b.halfW, b.halfD) * 0.92;
      if (pointInBreathCone(originX, originZ, dirX, dirZ, b.x, b.z, effRadius, length, cosHalf)) {
        if (this.damageBuilding(b, damage, dirX, dirZ, originX, originZ, hitCooldownSec, stats, callbacks)) {
          hits++;
        }
      }
    }

    // 2. Utility Poles & Power Line Cascade
    for (const pole of this.poles) {
      if (pole.destroyed) continue;
      if (pointInBreathCone(originX, originZ, dirX, dirZ, pole.x, pole.z, 0.9, length, cosHalf)) {
        pole.destroyed = true;
        const len = Math.hypot(dirX, dirZ) || 1;
        pole.fallDirX = dirX / len;
        pole.fallDirZ = dirZ / len;
        pole.fallYaw = Math.atan2(pole.fallDirX, pole.fallDirZ);
        pole.fallVel = 2.6;
        hits++;
        registerDestruction(stats, 'poles', 10);
        callbacks.onPoleSnap(pole.x, pole.height - 0.6, pole.z);

        const toSnap = findSpansToSnap(this.spans, pole.id);
        for (const snapInfo of toSnap) {
          const span = this.spans.find((s) => s.id === snapInfo.id);
          if (span) {
            span.snapped = true;
            const neighbor = this.poleMap.get(snapInfo.danglingFromPoleId);
            span.danglingFrom = neighbor && !neighbor.destroyed ? neighbor.id : null;
            span.swingAmp = 0.85;
          }
        }
      }
    }

    // 3. Instanced Fences, Guardrails & Stone Walls
    let fenceDirty = false;
    for (const fence of this.fences) {
      if (fence.destroyed) continue;
      if (pointInBreathCone(originX, originZ, dirX, dirZ, fence.x, fence.z, 1.2, length, cosHalf)) {
        fence.destroyed = true;
        this.writeFenceSegment(fence);
        fenceDirty = true;
        hits++;
        registerDestruction(stats, 'fences', 3);
        callbacks.onWoodBreak(fence.x, fence.z, fence.color);
      }
    }
    if (fenceDirty) this.markFenceMatricesDirty();

    // 4. Farm Props
    for (const prop of this.props) {
      if (prop.destroyed) continue;
      if (pointInBreathCone(originX, originZ, dirX, dirZ, prop.x, prop.z, prop.radius, length, cosHalf)) {
        prop.destroyed = true;
        prop.group.visible = false;
        hits++;
        registerDestruction(stats, 'props', 4);
        callbacks.onWoodBreak(prop.x, prop.z, prop.color);
      }
    }

    // 5. Crops
    let riceDirty = false;
    let wheatDirty = false;
    let cornDirty = false;
    let cabbageDirty = false;
    for (const crop of this.crops) {
      if (crop.trampled) continue;
      if (pointInBreathCone(originX, originZ, dirX, dirZ, crop.x, crop.z, 0.55, length, cosHalf)) {
        crop.trampled = true;
        this.writeCropMatrix(crop, 0);
        if (crop.kind === 'rice') riceDirty = true;
        else if (crop.kind === 'wheat') wheatDirty = true;
        else if (crop.kind === 'corn') cornDirty = true;
        else cabbageDirty = true;
        hits++;
        registerDestruction(stats, 'crops', 1);
        callbacks.onCropFlatten?.(crop.x, crop.z);
      }
    }
    this.markCropBatchDirty(riceDirty, wheatDirty, cornDirty, cabbageDirty);

    // 6. Trees
    for (const tree of this.trees) {
      if (pointInBreathCone(originX, originZ, dirX, dirZ, tree.x, tree.z, tree.radius, length, cosHalf)) {
        const shouldNotify = tree.shakeAmp < 0.12;
        tree.shakeAmp = Math.min(0.24, tree.shakeAmp + 0.15);
        tree.smokeClingTimer = 9.0;
        if (!tree.hasBeenHit) {
          tree.hasBeenHit = true;
          registerDestruction(stats, 'trees', 5);
        }
        if (shouldNotify) {
          hits++;
          callbacks.onTreeHit(tree.x, tree.canopyY, tree.z);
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
  ): void {
    // 0. Zero-CPU GPU grass/wildflower/ground burn mask + wind wave + interactive T-Rex parting uniforms
    if (this.grassUniforms) {
      this.grassUniforms.uTime.value = elapsed;
      if (beastX !== undefined && beastY !== undefined && beastZ !== undefined) {
        this.grassUniforms.uBeastPos.value.set(beastX, beastY, beastZ);
      }
    }
    if (this.groundBurnUniforms) {
      this.groundBurnUniforms.uTime.value = elapsed;
    }
    this.burnMask.update(dt, onGrassIgnite);

    // 1. Update Destructible Buildings (damage jolt, windmill rotation, cave-in / topple collapse & rubble reveal)
    for (const b of this.buildings) {
      if (b.damageCooldown > 0) {
        b.damageCooldown = Math.max(0, b.damageCooldown - dt);
      }

      if (b.windmillBlades && b.hp > 0 && !b.collapsing) {
        b.windmillBlades.rotation.z -= dt * 1.15;
      }

      if (b.collapsing) {
        b.collapseTimer += dt;
        const p = Math.min(1, b.collapseTimer / b.collapseDuration);

        // Reveal flat walkable charred rubble pile smoothly as collapse unfolds
        if (p >= 0.25) {
          b.rubbleGroup.visible = true;
          const rProg = Math.min(1, (p - 0.25) / 0.45);
          b.rubbleGroup.scale.set(1, 0.12 + 0.88 * rProg, 1);
        }

        if (b.collapseStyle === 'topple') {
          // Tall structure (Silo, Windmill, Water Tower) topples sideways away from impact before shattering!
          const maxAngle = Math.PI * 0.485;
          b.fallVel += 12.0 * dt;
          b.fallAngle = Math.min(maxAngle, b.fallAngle + b.fallVel * dt);

          b.group.rotation.y = b.fallYaw;
          b.pivot.rotation.set(b.fallAngle, 0, 0);
          const shatterFade = p > 0.72 ? Math.max(0.05, 1 - (p - 0.72) / 0.28) : 1.0;
          b.pivot.scale.set(1 + (1 - shatterFade) * 0.18, shatterFade, 1 + (1 - shatterFade) * 0.18);

          if (!b.toppleSlamFired && b.fallAngle >= maxAngle * 0.92) {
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
          // Cave-in collapse: violently buckles downward with uneven pitch/roll into the rubble pile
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
        // Intact or partially damaged building: sharp 0.18s hit jolt + persistent structural dent tilt
        const dmgRatio = 1 - b.hp / b.maxHp;
        const dentX = b.dentSignX * dmgRatio * 0.055;
        const dentZ = b.dentSignZ * dmgRatio * 0.065;
        const dentScaleY = 1 - dmgRatio * 0.055;

        if (b.hitShakeTimer > 0) {
          b.hitShakeTimer = Math.max(0, b.hitShakeTimer - dt);
          const k = b.hitShakeTimer / 0.18;
          const amp = 0.26 * k;
          b.pivot.position.set(Math.sin(elapsed * 78) * amp, 0, Math.cos(elapsed * 69) * amp);
          b.pivot.rotation.set(
            dentX + Math.sin(elapsed * 55) * 0.06 * k,
            b.baseYaw,
            dentZ + Math.cos(elapsed * 62) * 0.07 * k,
          );
          b.pivot.scale.set(1 + 0.03 * k, dentScaleY - 0.04 * k, 1 + 0.03 * k);
        } else {
          b.pivot.position.set(0, 0, 0);
          b.pivot.rotation.set(dentX, b.baseYaw, dentZ);
          b.pivot.scale.set(1, dentScaleY, 1);
        }
      }
    }

    // 2. Standing crops now sway 100% on the GPU vertex shader inside applyWorldBurnToMaterial() (ZERO CPU matrix uploads!)

    // 3. Subtle pond water shimmer pulse
    if (this.pondWaterMesh) {
      this.pondWaterMesh.position.y = 0.048 + Math.sin(elapsed * 1.8) * 0.012;
    }

    // 4. Animate toppling utility poles with gravity + ground bounce
    const maxFallAngle = Math.PI * 0.485;
    for (const pole of this.poles) {
      if (pole.destroyed && (pole.fallAngle < maxFallAngle || Math.abs(pole.fallVel) > 0.05)) {
        pole.fallVel += 11.5 * dt;
        pole.fallAngle += pole.fallVel * dt;
        if (pole.fallAngle >= maxFallAngle) {
          pole.fallAngle = maxFallAngle;
          pole.fallVel = -pole.fallVel * 0.26;
          if (Math.abs(pole.fallVel) < 0.35) {
            pole.fallVel = 0;
          }
        }
        pole.group.rotation.y = pole.fallYaw;
        pole.pivot.rotation.y = 0;
        pole.pivot.rotation.x = pole.fallAngle;
      }
    }

    // 5. Update sagging & snapped dangling black power lines
    this.updatePowerLines(elapsed, dt);

    // 6. Animate shaking trees & emit clinging black smoke wisps on hit canopies
    for (const tree of this.trees) {
      if (tree.shakeAmp > 0.002) {
        tree.shakePhase += dt * 26;
        tree.shakeAmp *= Math.exp(-3.6 * dt);
        tree.group.rotation.z = Math.sin(tree.shakePhase) * tree.shakeAmp;
        tree.group.rotation.x = Math.cos(tree.shakePhase * 0.8) * tree.shakeAmp * 0.7;
      } else {
        tree.group.rotation.z = 0;
        tree.group.rotation.x = 0;
      }

      if (tree.smokeClingTimer > 0) {
        tree.smokeClingTimer = Math.max(0, tree.smokeClingTimer - dt);
        if (onTreeClingSmoke && Math.random() < dt * 7.5) {
          onTreeClingSmoke(
            tree.x + (Math.random() - 0.5) * 2.4,
            tree.canopyY + (Math.random() - 0.3) * 1.4,
            tree.z + (Math.random() - 0.5) * 2.4,
          );
        }
      }
    }
  }

  private updatePowerLines(elapsed: number, dt = 0): void {
    for (const span of this.spans) {
      // Skip static already-baked intact or fully-grounded spans (ZERO per-frame GPU wire uploads!)
      if (!span.snapped && span.intactBaked) continue;
      if (span.snapped && !span.danglingFrom && span.fallenBaked) continue;

      const poleA = this.poleMap.get(span.poleA)!;
      const poleB = this.poleMap.get(span.poleB)!;

      if (span.snapped && span.danglingFrom) {
        const anchor = this.poleMap.get(span.danglingFrom);
        if (!anchor || anchor.destroyed) {
          span.danglingFrom = null;
        }
      }

      if (span.snapped) {
        span.swingPhase += dt * 3.8;
        span.swingAmp = Math.max(0.12, span.swingAmp * Math.exp(-0.55 * dt));
      }

      for (let w = 0; w < span.lines.length; w++) {
        const line = span.lines[w];
        const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;

        if (!span.snapped) {
          poleA.pivot.updateMatrixWorld(true);
          poleB.pivot.updateMatrixWorld(true);
          _worldA.copy(poleA.wireAttachOffsets[w]).applyMatrix4(poleA.pivot.matrixWorld);
          _worldB.copy(poleB.wireAttachOffsets[w]).applyMatrix4(poleB.pivot.matrixWorld);

          const sag = 1.15 + w * 0.08 + Math.sin(elapsed * 1.4 + w) * 0.04;
          for (let i = 0; i <= this.wireSegments; i++) {
            const t = i / this.wireSegments;
            const px = _worldA.x + (_worldB.x - _worldA.x) * t;
            const pz = _worldA.z + (_worldB.z - _worldA.z) * t;
            const py = _worldA.y + (_worldB.y - _worldA.y) * t - Math.sin(t * Math.PI) * sag;
            arr[i * 3] = px;
            arr[i * 3 + 1] = Math.max(0.08, py);
            arr[i * 3 + 2] = pz;
          }
        } else if (span.danglingFrom) {
          const anchorPole = this.poleMap.get(span.danglingFrom)!;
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

          for (let i = 0; i <= this.wireSegments; i++) {
            const t = i / this.wireSegments;
            const curve = t * t;
            const px = _worldA.x + nx * (t * 2.2) + perpX * (sway * curve);
            const pz = _worldA.z + nz * (t * 2.2) + perpZ * (sway * curve);
            const py = Math.max(0.06, _worldA.y - t * cableLen + Math.sin(t * Math.PI) * 0.45);
            arr[i * 3] = px;
            arr[i * 3 + 1] = py;
            arr[i * 3 + 2] = pz;
          }
        } else {
          for (let i = 0; i <= this.wireSegments; i++) {
            const t = i / this.wireSegments;
            arr[i * 3] = poleA.x + (poleB.x - poleA.x) * t;
            arr[i * 3 + 1] = 0.08;
            arr[i * 3 + 2] = poleA.z + (poleB.z - poleA.z) * t + Math.sin(t * Math.PI * 2 + w) * 0.4;
          }
        }
        posAttr.needsUpdate = true;
      }

      if (!span.snapped) {
        span.intactBaked = true;
      } else if (!span.danglingFrom) {
        span.fallenBaked = true;
      }
    }
  }

  public reset(): void {
    // 1. Restore all Tier 2 & Tier 3 buildings cleanly (zero allocations!)
    for (const b of this.buildings) {
      b.hp = b.maxHp;
      b.solid = true;
      b.damageCooldown = 0;
      b.hitShakeTimer = 0;
      b.collapsing = false;
      b.collapsed = false;
      b.collapseTimer = 0;
      b.fallAngle = 0;
      b.fallVel = 0;
      b.toppleSlamFired = false;

      b.group.rotation.set(0, 0, 0);
      b.pivot.visible = true;
      b.pivot.position.set(0, 0, 0);
      b.pivot.rotation.set(0, b.baseYaw, 0);
      b.pivot.scale.set(1, 1, 1);

      b.rubbleGroup.visible = false;
      b.rubbleGroup.scale.set(1, 1, 1);

      for (const entry of b.tintableMaterials) {
        entry.mat.color.copy(entry.baseColor);
      }
    }

    // 2. Restore utility poles
    for (const pole of this.poles) {
      pole.destroyed = false;
      pole.fallAngle = 0;
      pole.fallVel = 0;
      pole.group.rotation.set(0, 0, 0);
      pole.pivot.rotation.set(0, pole.initialYaw, 0);
    }

    // 3. Restore power lines
    for (const span of this.spans) {
      span.snapped = false;
      span.danglingFrom = null;
      span.swingAmp = 0;
      span.intactBaked = false;
      span.fallenBaked = false;
    }
    this.updatePowerLines(0);

    // 4. Restore instanced wooden fences, guardrails & stone walls
    for (const fence of this.fences) {
      fence.destroyed = false;
      this.writeFenceSegment(fence);
    }
    this.markFenceMatricesDirty();

    // 5. Restore props
    for (const prop of this.props) {
      prop.destroyed = false;
      prop.group.visible = true;
    }

    // 6. Restore crops
    for (const crop of this.crops) {
      crop.trampled = false;
      this.writeCropMatrix(crop, 0);
    }
    this.markCropBatchDirty(true, true, true, true);

    // 7. Clear tree smoke & shake
    for (const tree of this.trees) {
      tree.shakeAmp = 0;
      tree.smokeClingTimer = 0;
      tree.hasBeenHit = false;
      tree.group.rotation.set(0, 0, 0);
    }

    // 8. Clear persistent grass/ground char & active heat cleanly (preserves baked fuel & zero leaks!)
    this.burnMask.reset();
  }

  public dispose(): void {
    this.disposed = true;
    this.burnMask.dispose();
    this.riceGlbBatch?.dispose();
    this.wheatGlbBatch?.dispose();
    this.cornGlbBatch?.dispose();
    this.cabbageGlbBatch?.dispose();
    this.grassGeo?.dispose();
    this.flowerGeo?.dispose();
    this.grassMat?.dispose();
    this.flowerMat?.dispose();
    this.groundMat?.dispose();
    this.groundTex?.dispose();
    this.assetLibrary.dispose();
    this.barnWallTex.dispose();
    this.roofMetalTex.dispose();
    this.siloMetalTex.dispose();
    this.ghFrameTex.dispose();
  }
}
