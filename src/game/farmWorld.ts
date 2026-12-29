import * as THREE from 'three';
import { createCorrugatedMetalTexture, createFarmGroundTexture } from './shaders';
import {
  circleIntersectsCollider,
  circleOverlap,
  findSpansToSnap,
  pointInBreathCone,
  registerDestruction,
} from './rules';
import {
  DestructionStats,
  StructureCollider,
  StructureCollapseStyle,
  StructureMaterial,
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

type CropKind = 'wheat' | 'corn' | 'cabbage';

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
  x: number;
  z: number;
  radius: number;
  canopyY: number;
  shakeAmp: number;
  shakePhase: number;
  smokeClingTimer: number;
  hasBeenHit: boolean;
}

export interface DestructibleProp {
  id: string;
  group: THREE.Group;
  x: number;
  z: number;
  radius: number;
  destroyed: boolean;
  color: number;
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
  rubbleGroup: THREE.Group;
  tintableMaterials: Array<{ mat: THREE.MeshLambertMaterial; baseColor: THREE.Color }>;
  debrisColors: number[];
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

  private readonly crops: CropInstance[] = [];
  private wheatMesh!: THREE.InstancedMesh;
  private cornMesh!: THREE.InstancedMesh;
  private cabbageMesh!: THREE.InstancedMesh;
  private flowerMesh!: THREE.InstancedMesh;
  private grassTuftMesh!: THREE.InstancedMesh;

  // Instanced fence/guardrail/stone-wall batches (locked 60 FPS!)
  private woodFencePostMesh!: THREE.InstancedMesh;
  private woodFenceRailMesh!: THREE.InstancedMesh;
  private guardrailBeamMesh!: THREE.InstancedMesh;
  private guardrailPostMesh!: THREE.InstancedMesh;
  private stoneWallMesh!: THREE.InstancedMesh;
  private pondWaterMesh!: THREE.Mesh;

  private readonly poleMap = new Map<string, UtilityPole>();
  private readonly wireSegments = 10;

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
    this.buildWildflowersAndGrass();
    this.buildTreesAndOrchard();
    this.buildBorderTreelineAndHedgerows();
    this.buildFarmProps();
  }

  public getTotalBuildingCount(): number {
    return this.buildings.length;
  }

  private buildGround(): void {
    const groundTex = createFarmGroundTexture();
    const groundGeo = new THREE.PlaneGeometry(160, 160);
    groundGeo.rotateX(-Math.PI / 2);
    const groundMat = new THREE.MeshLambertMaterial({
      map: groundTex,
      color: 0xffffff,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.receiveShadow = true;
    ground.position.y = 0;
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
      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.22, 2.3), dockWood);
      deck.position.y = 0.36;
      deck.castShadow = true;
      deck.receiveShadow = true;
      grp.add(deck);
      for (const pz of [-0.95, 0.95]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.85, 6), postWood);
        post.position.set(0.65, 0.42, pz);
        post.castShadow = true;
        grp.add(post);
      }
      this.root.add(grp);
      this.props.push({
        id: `dock_seg_${idx}`,
        group: grp,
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

    const tintableMaterials: Array<{ mat: THREE.MeshLambertMaterial; baseColor: THREE.Color }> = [];
    const makeMat = (params: THREE.MeshLambertMaterialParameters) => {
      const mat = new THREE.MeshLambertMaterial(params);
      tintableMaterials.push({ mat, baseColor: mat.color.clone() });
      return mat;
    };

    const extra = cfg.buildPivot(pivot, makeMat) ?? {};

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
      rubbleGroup,
      tintableMaterials,
      debrisColors: cfg.debrisColors,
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
      debrisColors: [0xa83e34, 0x697b86, 0xefe7d5, 0x5c3e2a],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 15.6, 10.2);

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
    const buildSilo = (id: string, name: string, x: number, z: number, radius: number, h: number) => {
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
        debrisColors: [0xa6b5bd, 0x7c8c95, 0x455159, 0xc7d2d8],
        buildPivot: (pivot, makeMat) => {
          this.addBuildingShadow(pivot, radius * 2.5, radius * 2.5);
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
    buildSilo('silo_1', 'Grain Silo North', -11.8, -24.5, 2.15, 7.8);
    buildSilo('silo_2', 'Grain Silo East', -7.4, -22.2, 1.85, 6.4);

    // 4. Wooden Windmill (Tier 3 — 5 HP, topple!, animated rotating sails!)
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
      debrisColors: [0xa67c52, 0x7c5838, 0xf2ead5, 0x5c6d75],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 6.4, 6.4);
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
      debrisColors: [0x8c6340, 0x65452a, 0x6e808a, 0x94bfd4],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 5.2, 5.2);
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
      debrisColors: [0xdcb452, 0x9b7044, 0x3b4047, 0xe8c96e],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 5.4, 3.4);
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
      debrisColors: [bodyHex, 0x3b3f45, 0x9ec4d6, 0xd9cbb3],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 4.4, 4.4);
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
        debrisColors: [0xc5eef2, 0x9dd8e2, 0x5c7f85, 0xe8f9fb],
        buildPivot: (pivot, makeMat) => {
          this.addBuildingShadow(pivot, w + 1.0, d + 1.0);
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
      debrisColors: [0xd9d2b8, 0x5c807c, 0x8a6440, 0xf28bb0],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 5.6, 4.8);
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
      debrisColors: [0x9c734b, 0x6a7a82, 0x765334, 0xd8b159],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 5.8, 5.0);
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
    this.buildTractorBuilding('tractor_south', 'Orchard Tractor', 6.5, 29.5, -0.85, 0x3b869e, 0x2b6478);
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
      debrisColors: [0xebe0c7, 0xc86b4c, 0x8a613f, 0xf7e396],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 11.4, 9.0);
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
      debrisColors: [0xa67a4b, 0xd8574b, 0xf6edd9, 0x7cb342],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 5.2, 4.0);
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
      debrisColors: [0x589aa6, 0x3f7882, 0x9c7249, 0xa8d4e0],
      buildPivot: (pivot, makeMat) => {
        this.addBuildingShadow(pivot, 5.2, 3.2);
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
  // ZONE 3 INSTANCED CROPS: GOLDEN WHEAT, TALL CORN & PASTEL CABBAGES
  // =========================================================================
  private buildCrops(): void {
    let seed = 4242;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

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
      const target = kind === 'wheat' ? wheatList : kind === 'corn' ? cornList : cabbageList;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = cx - w / 2 + ((c + 0.5) / cols) * w + (rand() - 0.5) * 0.25;
          const z = cz - d / 2 + ((r + 0.5) / rows) * d + (rand() - 0.5) * 0.25;
          const item: CropInstance = {
            kind,
            meshIndex: target.length,
            x,
            z,
            baseScale: 0.8 + rand() * 0.34,
            rotY: rand() * Math.PI * 2,
            swayPhase: rand() * Math.PI * 2,
            trampled: false,
          };
          target.push(item);
          this.crops.push(item);
        }
      }
    };

    // Plot 1 & Plot 4: Golden Swaying Wheat
    addPlotCrops('wheat', 15, 13.5, 14.8, 10.0, 10, 7);
    addPlotCrops('wheat', 14.5, 36, 13.8, 9.8, 9, 7);
    // Plot 2: Tall Leafy Corn
    addPlotCrops('corn', 34, 13.5, 11.8, 9.8, 7, 7);
    // Plot 3: Plump Pastel Cabbages (near starting crossroads!)
    addPlotCrops('cabbage', -10.5, 22, 11.8, 10.8, 7, 7);

    // 1. Golden Wheat stalks
    const wheatGeo = new THREE.ConeGeometry(0.42, 1.35, 5);
    wheatGeo.translate(0, 0.65, 0);
    this.wheatMesh = new THREE.InstancedMesh(
      wheatGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      Math.max(1, wheatList.length),
    );
    this.wheatMesh.castShadow = true;
    this.wheatMesh.frustumCulled = false;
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

    // 2. Tall Leafy Corn stalks
    const cornGeo = new THREE.CylinderGeometry(0.22, 0.36, 1.9, 6);
    cornGeo.translate(0, 0.95, 0);
    this.cornMesh = new THREE.InstancedMesh(
      cornGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      Math.max(1, cornList.length),
    );
    this.cornMesh.castShadow = true;
    this.cornMesh.frustumCulled = false;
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

    // 3. Plump Pastel Green Cabbages
    const cabbageGeo = new THREE.DodecahedronGeometry(0.56, 0);
    cabbageGeo.scale(1.12, 0.82, 1.12);
    cabbageGeo.translate(0, 0.36, 0);
    this.cabbageMesh = new THREE.InstancedMesh(
      cabbageGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      Math.max(1, cabbageList.length),
    );
    this.cabbageMesh.castShadow = true;
    this.cabbageMesh.receiveShadow = true;
    this.cabbageMesh.frustumCulled = false;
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

    this.root.add(this.wheatMesh, this.cornMesh, this.cabbageMesh);
  }

  private writeCropMatrix(crop: CropInstance, swayElapsed: number): void {
    _pos.set(crop.x, 0, crop.z);
    if (crop.trampled) {
      _euler.set(0, crop.rotY, 0);
      _quat.setFromEuler(_euler);
      _scale.set(crop.baseScale * 1.3, crop.baseScale * 0.14, crop.baseScale * 1.3);
    } else {
      const swayAmt = crop.kind === 'wheat' ? 0.11 : crop.kind === 'corn' ? 0.065 : 0;
      const sway = swayAmt > 0 ? Math.sin(swayElapsed * 2.2 + crop.swayPhase) * swayAmt : 0;
      _euler.set(sway * 0.6, crop.rotY, sway);
      _quat.setFromEuler(_euler);
      _scale.set(crop.baseScale, crop.baseScale, crop.baseScale);
    }
    _mat4.compose(_pos, _quat, _scale);

    if (crop.kind === 'wheat') {
      this.wheatMesh.setMatrixAt(crop.meshIndex, _mat4);
    } else if (crop.kind === 'corn') {
      this.cornMesh.setMatrixAt(crop.meshIndex, _mat4);
    } else {
      this.cabbageMesh.setMatrixAt(crop.meshIndex, _mat4);
    }
  }

  // =========================================================================
  // INSTANCED WILDFLOWERS, NURSERY FLOWERBEDS & PASTEL GRASS TUFTS
  // =========================================================================
  private buildWildflowersAndGrass(): void {
    let seed = 8080;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const flowers: Array<{ x: number; z: number; s: number; colIdx: number }> = [];

    // Dense vibrant pastel flowerbeds in Zone 2 Nursery (pink, yellow, lavender, coral!)
    const addFlowerBed = (cx: number, cz: number, w: number, d: number, count: number) => {
      for (let i = 0; i < count; i++) {
        flowers.push({
          x: cx + (rand() - 0.5) * w,
          z: cz + (rand() - 0.5) * d,
          s: 1.05 + rand() * 0.7,
          colIdx: Math.floor(rand() * 5),
        });
      }
    };
    addFlowerBed(12.5, -7.2, 8.0, 3.8, 95);
    addFlowerBed(24.0, -5.8, 9.5, 3.6, 110);
    addFlowerBed(-31, 16.2, 8.5, 2.2, 48); // Cottage garden flower strip

    // Meadow wildflowers scattered across the expanded countryside
    for (let i = 0; i < 560; i++) {
      const x = -50 + rand() * 100;
      const z = -48 + rand() * 96;
      if (this.isPointBlockedByBuildingOrWater(x, z, 1.2)) continue;
      if (Math.abs(z - 3.5) < 4.5 || Math.abs(x + 1.5) < 4.2) continue;
      if (x < -41) continue; // Asphalt road
      flowers.push({
        x,
        z,
        s: 0.72 + rand() * 0.65,
        colIdx: Math.floor(rand() * 5),
      });
    }

    const flowerGeo = new THREE.BoxGeometry(0.18, 0.36, 0.18);
    flowerGeo.translate(0, 0.18, 0);
    this.flowerMesh = new THREE.InstancedMesh(
      flowerGeo,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      Math.max(1, flowers.length),
    );
    this.flowerMesh.frustumCulled = false;

    const flowerColors = [
      new THREE.Color('#f272a0'), // pastel pink
      new THREE.Color('#f7d954'), // butter yellow
      new THREE.Color('#a48be0'), // soft lavender
      new THREE.Color('#faf3da'), // cream white
      new THREE.Color('#f4936c'), // warm peach coral
    ];
    flowers.forEach((f, idx) => {
      _pos.set(f.x, 0, f.z);
      _euler.set(0, idx * 0.7, 0);
      _quat.setFromEuler(_euler);
      _scale.set(f.s, f.s, f.s);
      _mat4.compose(_pos, _quat, _scale);
      this.flowerMesh.setMatrixAt(idx, _mat4);
      this.flowerMesh.setColorAt(idx, flowerColors[f.colIdx]);
    });
    this.flowerMesh.instanceMatrix.needsUpdate = true;
    if (this.flowerMesh.instanceColor) this.flowerMesh.instanceColor.needsUpdate = true;

    // Instanced sunlit pastel grass tufts adding meadow depth
    const tufts: Array<{ x: number; z: number; s: number; colIdx: number }> = [];
    for (let i = 0; i < 460; i++) {
      const x = -52 + rand() * 104;
      const z = -50 + rand() * 100;
      if (this.isPointBlockedByBuildingOrWater(x, z, 1.4)) continue;
      if (Math.abs(z - 3.5) < 4.8 || Math.abs(x + 1.5) < 4.6) continue;
      if (x < -41) continue;
      tufts.push({
        x,
        z,
        s: 0.7 + rand() * 0.7,
        colIdx: Math.floor(rand() * 3),
      });
    }
    const tuftGeo = new THREE.ConeGeometry(0.28, 0.52, 4);
    tuftGeo.translate(0, 0.24, 0);
    this.grassTuftMesh = new THREE.InstancedMesh(
      tuftGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      Math.max(1, tufts.length),
    );
    this.grassTuftMesh.frustumCulled = false;
    const tuftColors = [
      new THREE.Color('#6ea33c'),
      new THREE.Color('#86bc4d'),
      new THREE.Color('#5a8b30'),
    ];
    tufts.forEach((t, idx) => {
      _pos.set(t.x, 0, t.z);
      _euler.set(0, idx * 1.1, 0);
      _quat.setFromEuler(_euler);
      _scale.set(t.s * 1.2, t.s, t.s * 1.2);
      _mat4.compose(_pos, _quat, _scale);
      this.grassTuftMesh.setMatrixAt(idx, _mat4);
      this.grassTuftMesh.setColorAt(idx, tuftColors[t.colIdx]);
    });
    this.grassTuftMesh.instanceMatrix.needsUpdate = true;
    if (this.grassTuftMesh.instanceColor) this.grassTuftMesh.instanceColor.needsUpdate = true;

    this.root.add(this.flowerMesh, this.grassTuftMesh);
  }

  private isPointBlockedByBuildingOrWater(x: number, z: number, margin: number): boolean {
    if (Math.hypot((x - 36) / 8.8, (z - 36) / 7.0) < 1.0) return true;
    for (const b of this.buildings) {
      if (Math.abs(x - b.x) < b.halfW + margin && Math.abs(z - b.z) < b.halfD + margin) {
        return true;
      }
    }
    return false;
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
      group.add(shadow);

      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 2.4, 6), trunkMat);
      trunk.position.y = 1.2;
      trunk.castShadow = true;
      group.add(trunk);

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
        group.add(puff);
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
        x: def.x,
        z: def.z,
        radius: 1.55 * def.scale,
        canopyY: 3.4 * def.scale,
        shakeAmp: 0,
        shakePhase: 0,
        smokeClingTimer: 0,
        hasBeenHit: false,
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

    const trunkGeo = new THREE.CylinderGeometry(0.32, 0.48, 2.8, 6);
    trunkGeo.translate(0, 1.4, 0);
    const trunkMesh = new THREE.InstancedMesh(
      trunkGeo,
      new THREE.MeshLambertMaterial({ color: 0x573b27 }),
      borderTrees.length,
    );
    trunkMesh.frustumCulled = false;

    const canopyGeo = new THREE.IcosahedronGeometry(2.1, 1);
    canopyGeo.scale(1.1, 0.95, 1.1);
    canopyGeo.translate(0, 4.1, 0);
    const canopyMesh = new THREE.InstancedMesh(
      canopyGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      borderTrees.length,
    );
    canopyMesh.frustumCulled = false;

    const canopyPalette = [
      new THREE.Color('#3b7328'),
      new THREE.Color('#4a8632'),
      new THREE.Color('#2f6021'),
      new THREE.Color('#5a973d'),
    ];
    borderTrees.forEach((t, idx) => {
      _pos.set(t.x, 0, t.z);
      _euler.set(0, idx * 0.9, 0);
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

    const hedgeGeo = new THREE.DodecahedronGeometry(1.0, 0);
    hedgeGeo.translate(0, 0.65, 0);
    const hedgeMesh = new THREE.InstancedMesh(
      hedgeGeo,
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      hedges.length,
    );
    hedgeMesh.frustumCulled = false;
    const hedgePalette = [
      new THREE.Color('#4c8532'),
      new THREE.Color('#5d9a3e'),
      new THREE.Color('#3e7329'),
    ];
    hedges.forEach((h, idx) => {
      _pos.set(h.x, 0, h.z);
      _euler.set(0, idx * 0.6, 0);
      _quat.setFromEuler(_euler);
      _scale.set(h.sx, h.sy, h.sz);
      _mat4.compose(_pos, _quat, _scale);
      hedgeMesh.setMatrixAt(idx, _mat4);
      hedgeMesh.setColorAt(idx, hedgePalette[h.colIdx]);
    });
    hedgeMesh.instanceMatrix.needsUpdate = true;
    if (hedgeMesh.instanceColor) hedgeMesh.instanceColor.needsUpdate = true;

    this.root.add(trunkMesh, canopyMesh, hedgeMesh);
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
      kind: 'hay' | 'crate' | 'drum' | 'potting_table' | 'bush' | 'mailbox' | 'cart';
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
      // Zone 3 Crop Fields & Orchard props (wooden carts, hay bales, drums, bushes)
      { x: 22.5, z: 22.0, kind: 'cart' },
      { x: 10.5, z: 22.5, kind: 'hay' },
      { x: 12.2, z: 23.2, kind: 'hay' },
      { x: 25.0, z: 18.0, kind: 'crate' },
      { x: 26.2, z: 18.5, kind: 'drum' },
      { x: 8.5, z: 8.6, kind: 'drum' },
      { x: 9.8, z: 9.0, kind: 'crate' },
      { x: 21.0, z: 32.5, kind: 'bush' },
      // Zone 4 Roadside Village props (mailboxes, crates, bushes, cart)
      { x: -22.2, z: 19.2, kind: 'mailbox' },
      { x: -13.8, z: 9.5, kind: 'mailbox' },
      { x: -14.8, z: 12.6, kind: 'crate' },
      { x: -15.6, z: 13.8, kind: 'crate' },
      { x: -24.5, z: 24.5, kind: 'bush' },
      { x: -35.5, z: 26.0, kind: 'bush' },
      { x: -17.5, z: 25.5, kind: 'cart' },
      { x: -7.5, z: 6.8, kind: 'crate' },
    ];

    propConfigs.forEach((cfg, idx) => {
      const grp = new THREE.Group();
      grp.position.set(cfg.x, 0, cfg.z);
      let color = 0xddb655;
      let radius = 0.95;

      if (cfg.kind === 'hay') {
        const bale = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.78, 1.35, 9), hayMat);
        bale.rotation.z = Math.PI / 2;
        bale.rotation.y = idx * 0.5;
        bale.position.y = 0.78;
        bale.castShadow = true;
        grp.add(bale);
        color = 0xddb655;
      } else if (cfg.kind === 'crate') {
        const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 1.1), crateMat);
        box.position.y = 0.5;
        box.rotation.y = idx * 0.4;
        box.castShadow = true;
        grp.add(box);
        color = 0xa87c4b;
      } else if (cfg.kind === 'drum') {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.15, 8), drumMat);
        drum.position.y = 0.58;
        drum.castShadow = true;
        grp.add(drum);
        color = 0x4b748c;
      } else if (cfg.kind === 'potting_table') {
        const top = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.16, 1.05), tableMat);
        top.position.y = 0.95;
        top.castShadow = true;
        grp.add(top);
        for (const [lx, lz] of [
          [-0.9, -0.4],
          [0.9, -0.4],
          [-0.9, 0.4],
          [0.9, 0.4],
        ]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.95, 0.12), mailPostMat);
          leg.position.set(lx, 0.47, lz);
          grp.add(leg);
        }
        for (const px of [-0.55, 0.0, 0.55]) {
          const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.13, 0.3, 7), potMat);
          pot.position.set(px, 1.18, 0);
          grp.add(pot);
        }
        color = 0xc96f4b;
        radius = 1.2;
      } else if (cfg.kind === 'bush') {
        const b1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.85, 0), bushMat);
        b1.scale.set(1.25, 0.85, 1.15);
        b1.position.y = 0.58;
        b1.castShadow = true;
        grp.add(b1);
        color = 0x528d37;
        radius = 1.05;
      } else if (cfg.kind === 'mailbox') {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.2, 0.16), mailPostMat);
        post.position.y = 0.6;
        post.castShadow = true;
        grp.add(post);
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.32, 0.62), mailboxMat);
        box.position.y = 1.28;
        box.castShadow = true;
        grp.add(box);
        color = 0x4c78a6;
        radius = 0.65;
      } else {
        // Wooden farm cart
        const bed = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.55, 1.35), cartMat);
        bed.position.y = 0.78;
        bed.castShadow = true;
        grp.add(bed);
        for (const wz of [-0.75, 0.75]) {
          const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.16, 8), mailPostMat);
          wheel.rotation.x = Math.PI / 2;
          wheel.position.set(0, 0.48, wz);
          wheel.castShadow = true;
          grp.add(wheel);
        }
        color = 0x916740;
        radius = 1.3;
      }

      this.root.add(grp);
      this.props.push({
        id: `prop_${idx}`,
        group: grp,
        x: cfg.x,
        z: cfg.z,
        radius,
        destroyed: false,
        color,
      });
    });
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
    let wheatDirty = false;
    let cornDirty = false;
    let cabbageDirty = false;
    for (const crop of this.crops) {
      if (crop.trampled) continue;
      if (circleOverlap(x, z, radius, crop.x, crop.z, 0.55)) {
        crop.trampled = true;
        this.writeCropMatrix(crop, 0);
        if (crop.kind === 'wheat') wheatDirty = true;
        else if (crop.kind === 'corn') cornDirty = true;
        else cabbageDirty = true;
        registerDestruction(stats, 'crops', 1);
        onCropFlatten?.(crop.x, crop.z);
      }
    }
    if (wheatDirty) this.wheatMesh.instanceMatrix.needsUpdate = true;
    if (cornDirty) this.cornMesh.instanceMatrix.needsUpdate = true;
    if (cabbageDirty) this.cabbageMesh.instanceMatrix.needsUpdate = true;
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
    let wheatDirty = false;
    let cornDirty = false;
    let cabbageDirty = false;
    for (const crop of this.crops) {
      if (crop.trampled) continue;
      if (pointInBreathCone(originX, originZ, dirX, dirZ, crop.x, crop.z, 0.55, length, cosHalf)) {
        crop.trampled = true;
        this.writeCropMatrix(crop, 0);
        if (crop.kind === 'wheat') wheatDirty = true;
        else if (crop.kind === 'corn') cornDirty = true;
        else cabbageDirty = true;
        hits++;
        registerDestruction(stats, 'crops', 1);
        callbacks.onCropFlatten?.(crop.x, crop.z);
      }
    }
    if (wheatDirty) this.wheatMesh.instanceMatrix.needsUpdate = true;
    if (cornDirty) this.cornMesh.instanceMatrix.needsUpdate = true;
    if (cabbageDirty) this.cabbageMesh.instanceMatrix.needsUpdate = true;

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
  ): void {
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

    // 2. Gentle wind sway for standing golden wheat & corn plots
    let wheatUpdated = false;
    let cornUpdated = false;
    for (const crop of this.crops) {
      if (crop.trampled || crop.kind === 'cabbage') continue;
      this.writeCropMatrix(crop, elapsed);
      if (crop.kind === 'wheat') wheatUpdated = true;
      else cornUpdated = true;
    }
    if (wheatUpdated) this.wheatMesh.instanceMatrix.needsUpdate = true;
    if (cornUpdated) this.cornMesh.instanceMatrix.needsUpdate = true;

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
    this.wheatMesh.instanceMatrix.needsUpdate = true;
    this.cornMesh.instanceMatrix.needsUpdate = true;
    this.cabbageMesh.instanceMatrix.needsUpdate = true;

    // 7. Clear tree smoke & shake
    for (const tree of this.trees) {
      tree.shakeAmp = 0;
      tree.smokeClingTimer = 0;
      tree.hasBeenHit = false;
      tree.group.rotation.set(0, 0, 0);
    }
  }
}
