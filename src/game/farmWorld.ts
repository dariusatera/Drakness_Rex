import * as THREE from 'three';
import { createCorrugatedMetalTexture, createFarmGroundTexture } from './shaders';
import { circleOverlap, findSpansToSnap, pointInBreathCone, registerDestruction } from './rules';
import { DestructionStats } from './types';

export interface UtilityPole {
  id: string;
  group: THREE.Group;
  pivot: THREE.Group;
  x: number;
  z: number;
  height: number;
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
  mesh: THREE.Group;
  x: number;
  z: number;
  destroyed: boolean;
}

export interface CropInstance {
  index: number;
  x: number;
  z: number;
  baseScale: number;
  rotY: number;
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

export interface HitCallbacks {
  onPoleSnap: (x: number, y: number, z: number) => void;
  onWoodBreak: (x: number, z: number, color: number) => void;
  onCropFlatten: (x: number, z: number) => void;
  onTreeHit: (x: number, canopyY: number, z: number) => void;
}

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _worldA = new THREE.Vector3();
const _worldB = new THREE.Vector3();

export class FarmWorld {
  public readonly root = new THREE.Group();
  public readonly poles: UtilityPole[] = [];
  public readonly spans: PowerSpan[] = [];
  public readonly fences: FenceSegment[] = [];
  public readonly trees: FarmTree[] = [];
  public readonly props: DestructibleProp[] = [];

  private readonly crops: CropInstance[] = [];
  private cropMesh!: THREE.InstancedMesh;
  private flowerMesh!: THREE.InstancedMesh;
  private readonly poleMap = new Map<string, UtilityPole>();
  private readonly tractorGroup = new THREE.Group();
  private tractorShake = 0;

  private readonly wireSegments = 10;

  constructor() {
    this.buildGround();
    this.buildBarnAndSilo();
    this.buildOrangeTractor();
    this.buildGreenhouseAndGazebo();
    this.buildGuardrails();
    this.buildUtilityPolesAndPowerLines();
    this.buildFences();
    this.buildCrops();
    this.buildWildflowers();
    this.buildTrees();
    this.buildFarmProps();
  }

  private buildGround(): void {
    const groundTex = createFarmGroundTexture();
    const groundGeo = new THREE.PlaneGeometry(140, 140);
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

  private buildBarnAndSilo(): void {
    const barnGroup = new THREE.Group();
    barnGroup.position.set(-17.5, 0, -21.5);
    this.root.add(barnGroup);

    const wallTex = createCorrugatedMetalTexture('#5c707e', '#455562', '#81563c');
    wallTex.repeat.set(3, 1);
    const roofTex = createCorrugatedMetalTexture('#748692', '#5b6c77', '#8c6046');
    roofTex.repeat.set(4, 2);
    const siloTex = createCorrugatedMetalTexture('#89979f', '#6d7b83', '#875e46');
    siloTex.repeat.set(4, 3);

    const wallMat = new THREE.MeshLambertMaterial({ map: wallTex, color: 0xffffff });
    const roofMat = new THREE.MeshLambertMaterial({ map: roofTex, color: 0xffffff });
    const trimMat = new THREE.MeshLambertMaterial({ color: 0x3d4a54 });
    const doorMat = new THREE.MeshLambertMaterial({ color: 0x4c5d69 });
    const darkMat = new THREE.MeshLambertMaterial({ color: 0x262c32 });

    // Grounded contact shadow beneath barn & silo
    const barnShadowMat = new THREE.MeshBasicMaterial({
      color: 0x1e2518,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const barnShadow = new THREE.Mesh(new THREE.PlaneGeometry(15.6, 10.2), barnShadowMat);
    barnShadow.rotation.x = -Math.PI / 2;
    barnShadow.position.set(0.6, 0.02, 0.5);
    barnGroup.add(barnShadow);

    // Main corrugated barn hall
    const body = new THREE.Mesh(new THREE.BoxGeometry(14, 5.4, 8.6), wallMat);
    body.position.set(0, 2.7, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    barnGroup.add(body);

    // Pitched gable roof (extruded triangle)
    const roofShape = new THREE.Shape();
    roofShape.moveTo(-4.8, 0);
    roofShape.lineTo(0, 2.7);
    roofShape.lineTo(4.8, 0);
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
    barnGroup.add(roof);

    // Ridge cap & twin galvanized roof ventilators
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(15.0, 0.32, 0.55), trimMat);
    ridge.position.set(0, 8.0, 0);
    barnGroup.add(ridge);

    for (const vx of [-3.5, 3.5]) {
      const ventBase = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.9), trimMat);
      ventBase.position.set(vx, 8.2, 0);
      barnGroup.add(ventBase);
      const ventCap = new THREE.Mesh(new THREE.ConeGeometry(0.72, 0.45, 4), roofMat);
      ventCap.rotation.y = Math.PI / 4;
      ventCap.position.set(vx, 8.75, 0);
      barnGroup.add(ventCap);
    }

    // Large sliding front barn doors facing the farmyard (+Z)
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(4.4, 3.8, 0.3), darkMat);
    doorFrame.position.set(1.2, 1.9, 4.25);
    barnGroup.add(doorFrame);

    for (const dx of [-0.95, 0.95]) {
      const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(1.9, 3.55, 0.25), doorMat);
      doorPanel.position.set(1.2 + dx, 1.85, 4.38);
      barnGroup.add(doorPanel);
    }

    // Side windows with dark frames
    for (const wx of [-4.6, -2.5, 5.0]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 0.2), darkMat);
      win.position.set(wx, 3.5, 4.32);
      barnGroup.add(win);
    }

    // Corrugated metal grain silo right beside the barn (frame 00:01)
    const siloGroup = new THREE.Group();
    siloGroup.position.set(9.4, 0, 0.4);
    barnGroup.add(siloGroup);

    const siloMat = new THREE.MeshLambertMaterial({ map: siloTex, color: 0xffffff });
    const siloCyl = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.2, 7.6, 12), siloMat);
    siloCyl.position.y = 3.8;
    siloCyl.castShadow = true;
    siloCyl.receiveShadow = true;
    siloGroup.add(siloCyl);

    // Steel reinforcement hoops around silo
    for (const hy of [1.8, 3.8, 5.8, 7.3]) {
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(2.2, 0.08, 6, 14), trimMat);
      hoop.rotation.x = Math.PI / 2;
      hoop.position.y = hy;
      siloGroup.add(hoop);
    }

    const siloCone = new THREE.Mesh(new THREE.ConeGeometry(2.35, 1.7, 12), roofMat);
    siloCone.position.y = 8.45;
    siloCone.castShadow = true;
    siloGroup.add(siloCone);

    const siloTop = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.55, 8), trimMat);
    siloTop.position.y = 9.45;
    siloGroup.add(siloTop);
  }

  private buildOrangeTractor(): void {
    // Positioned right in the sunlit yard near the barn & utility pole (frames 00:01, 00:02, 00:06, 00:07)
    this.tractorGroup.position.set(-8.2, 0, -10.8);
    this.tractorGroup.rotation.y = 0.65;
    this.root.add(this.tractorGroup);

    // Grounded contact shadow beneath tractor
    const tShadow = new THREE.Mesh(
      new THREE.CircleGeometry(2.2, 16),
      new THREE.MeshBasicMaterial({
        color: 0x221b12,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      }),
    );
    tShadow.rotation.x = -Math.PI / 2;
    tShadow.position.set(0.2, 0.025, 0.1);
    this.tractorGroup.add(tShadow);

    const orangeMat = new THREE.MeshLambertMaterial({ color: 0xd9551c });
    const darkOrangeMat = new THREE.MeshLambertMaterial({ color: 0xad3e12 });
    const chassisMat = new THREE.MeshLambertMaterial({ color: 0x3b3f45 });
    const tireMat = new THREE.MeshLambertMaterial({ color: 0x26262a });
    const rimMat = new THREE.MeshLambertMaterial({ color: 0xd9cbb3 });
    const glassMat = new THREE.MeshLambertMaterial({ color: 0x8fb5c9 });

    // Chassis base
    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.72, 3.3), chassisMat);
    chassis.position.set(0, 0.92, 0);
    chassis.castShadow = true;
    this.tractorGroup.add(chassis);

    // Bright orange engine hood
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.15, 2.15), orangeMat);
    hood.position.set(0, 1.55, 0.62);
    hood.castShadow = true;
    this.tractorGroup.add(hood);

    // Front radiator grille & headlights
    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.85, 0.12), chassisMat);
    grille.position.set(0, 1.5, 1.72);
    this.tractorGroup.add(grille);

    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff3b0 });
    for (const sx of [-0.52, 0.52]) {
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.16), lampMat);
      lamp.position.set(sx, 1.68, 1.7);
      this.tractorGroup.add(lamp);
    }

    // Upright exhaust stack
    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 1.45, 6), chassisMat);
    exhaust.position.set(0.45, 2.65, 1.15);
    this.tractorGroup.add(exhaust);

    // Tractor cab frame + roof
    const cabGlass = new THREE.Mesh(new THREE.BoxGeometry(1.58, 1.35, 1.35), glassMat);
    cabGlass.position.set(0, 2.35, -0.78);
    this.tractorGroup.add(cabGlass);

    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.22, 1.65), darkOrangeMat);
    cabRoof.position.set(0, 3.12, -0.78);
    cabRoof.castShadow = true;
    this.tractorGroup.add(cabRoof);

    // Rear mudguards
    for (const side of [-1, 1]) {
      const fender = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.2, 1.65), orangeMat);
      fender.position.set(side * 1.12, 1.88, -0.82);
      this.tractorGroup.add(fender);
    }

    // Large rear lugged wheels & smaller front wheels
    const addWheel = (x: number, y: number, z: number, radius: number, width: number) => {
      const wheelGrp = new THREE.Group();
      wheelGrp.position.set(x, y, z);
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, width, 10), tireMat);
      tire.rotation.z = Math.PI / 2;
      tire.castShadow = true;
      wheelGrp.add(tire);
      const rim = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 0.54, radius * 0.54, width + 0.06, 8),
        rimMat,
      );
      rim.rotation.z = Math.PI / 2;
      wheelGrp.add(rim);
      this.tractorGroup.add(wheelGrp);
    };
    addWheel(1.12, 0.96, -0.85, 0.96, 0.54);
    addWheel(-1.12, 0.96, -0.85, 0.96, 0.54);
    addWheel(0.95, 0.58, 1.25, 0.58, 0.36);
    addWheel(-0.95, 0.58, 1.25, 0.58, 0.36);
  }

  private buildGreenhouseAndGazebo(): void {
    // Small wooden garden pavilion / gazebo on east edge (like frame 00:10–00:11)
    const gazebo = new THREE.Group();
    gazebo.position.set(27, 0, 12);
    this.root.add(gazebo);

    const woodMat = new THREE.MeshLambertMaterial({ color: 0x876244 });
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x557379 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.3, 4.2), woodMat);
    deck.position.y = 0.15;
    deck.receiveShadow = true;
    gazebo.add(deck);

    for (const [px, pz] of [
      [-1.7, -1.7],
      [1.7, -1.7],
      [-1.7, 1.7],
      [1.7, 1.7],
    ]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.5, 0.24), woodMat);
      post.position.set(px, 1.4, pz);
      post.castShadow = true;
      gazebo.add(post);
    }
    const gRoof = new THREE.Mesh(new THREE.ConeGeometry(3.4, 1.5, 4), roofMat);
    gRoof.rotation.y = Math.PI / 4;
    gRoof.position.y = 3.35;
    gRoof.castShadow = true;
    gazebo.add(gRoof);

    // Translucent pale-mint hoop greenhouse north-east (frame 00:10)
    const gh = new THREE.Group();
    gh.position.set(25, 0, -21);
    gh.rotation.y = -0.25;
    this.root.add(gh);

    const ghMat = new THREE.MeshLambertMaterial({
      color: 0xd9ebe2,
      transparent: true,
      opacity: 0.82,
    });
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x6f827c });
    const tunnel = new THREE.Mesh(
      new THREE.CylinderGeometry(3.1, 3.1, 10, 10, 1, false, 0, Math.PI),
      ghMat,
    );
    tunnel.rotation.z = Math.PI / 2;
    tunnel.rotation.y = Math.PI / 2;
    tunnel.position.y = 0.4;
    tunnel.castShadow = true;
    gh.add(tunnel);

    for (let z = -4.5; z <= 4.5; z += 2.25) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(3.15, 0.08, 5, 10, Math.PI), frameMat);
      rib.position.set(0, 0.4, z);
      gh.add(rib);
    }
  }

  private buildGuardrails(): void {
    // White painted steel guardrails curving along the asphalt road corner
    const postMat = new THREE.MeshLambertMaterial({ color: 0x7c848c });
    const railMat = new THREE.MeshLambertMaterial({ color: 0xeef1ec });

    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-54, 0, -10.5),
      new THREE.Vector3(-28.5, 0, -9.0),
      new THREE.Vector3(-21.2, 0, 32.0),
    );
    const pts = curve.getPoints(14);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
      const len = a.distanceTo(b);
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);

      const seg = new THREE.Group();
      seg.position.set(mid.x, 0, mid.z);
      seg.rotation.y = yaw;

      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, len + 0.1), railMat);
      beam.position.y = 0.72;
      beam.castShadow = true;
      seg.add(beam);

      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.95, 0.16), postMat);
      post.position.set(0, 0.47, -len * 0.45);
      post.castShadow = true;
      seg.add(post);

      this.root.add(seg);
      this.fences.push({
        id: `guardrail_${i}`,
        mesh: seg,
        x: mid.x,
        z: mid.z,
        destroyed: false,
      });
    }
  }

  private buildUtilityPolesAndPowerLines(): void {
    // 7 utility poles framing the sunlit crossroads & farm road (like video 00:01–00:08)
    const poleDefs: Array<{ id: string; x: number; z: number; yaw: number; transformer?: boolean }> = [
      { id: 'pole_0', x: -24.5, z: -2.5, yaw: 0.08 },
      { id: 'pole_1', x: -11.5, z: -3.2, yaw: 0.06, transformer: true },
      { id: 'pole_2', x: 2.0, z: -2.8, yaw: 0.05 },
      { id: 'pole_3', x: 15.0, z: -1.8, yaw: 0.08, transformer: true },
      { id: 'pole_4', x: 28.0, z: -0.6, yaw: 0.06 },
      { id: 'pole_5', x: 6.2, z: 10.5, yaw: 1.45 },
      { id: 'pole_6', x: 5.5, z: 24.5, yaw: 1.52 },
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

      // Main utility pole column
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.24, height, 7),
        i % 2 === 0 ? concreteMat : poleWoodMat,
      );
      shaft.position.y = height / 2;
      shaft.castShadow = true;
      pivot.add(shaft);

      // Iconic yellow/black visibility stripes near the base (seen in video 00:01 & 00:02!)
      for (let s = 0; s < 4; s++) {
        const band = new THREE.Mesh(
          new THREE.CylinderGeometry(0.245, 0.25, 0.26, 7),
          s % 2 === 0 ? hazardYellowMat : hazardBlackMat,
        );
        band.position.y = 0.75 + s * 0.28;
        pivot.add(band);
      }

      // Upper wooden crossarm
      const crossarm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 2.3), crossarmMat);
      crossarm.position.set(0, height - 0.65, 0);
      crossarm.castShadow = true;
      pivot.add(crossarm);

      // Diagonal brace
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 1.4), crossarmMat);
      brace.position.set(0, height - 1.1, 0);
      pivot.add(brace);

      // Three white ceramic insulators along the crossarm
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

    // Power line spans connecting adjacent utility poles
    const spanDefs: Array<[string, string]> = [
      ['pole_0', 'pole_1'],
      ['pole_1', 'pole_2'],
      ['pole_2', 'pole_3'],
      ['pole_3', 'pole_4'],
      ['pole_2', 'pole_5'],
      ['pole_5', 'pole_6'],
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

  private buildFences(): void {
    const woodMat = new THREE.MeshLambertMaterial({ color: 0x9b754c });
    const darkWoodMat = new THREE.MeshLambertMaterial({ color: 0x7b5a38 });

    const fenceRuns: Array<{ x1: number; z1: number; x2: number; z2: number; count: number }> = [
      // Bordering South-West crop plot along the crossroads
      { x1: -21.5, z1: 9.8, x2: -6.8, z2: 9.8, count: 6 },
      { x1: -6.4, z1: 10.5, x2: -6.4, z2: 23.5, count: 5 },
      // Bordering South-East crop plot
      { x1: 7.5, z1: 10.2, x2: 22.5, z2: 10.2, count: 6 },
      // Yard fence near tractor & barn
      { x1: -5.5, z1: -16.5, x2: 11.5, z2: -16.5, count: 6 },
      // East meadow crop fence
      { x1: 15.2, z1: -14.2, x2: 15.2, z2: -1.8, count: 5 },
    ];

    let idCounter = 0;
    for (const run of fenceRuns) {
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

        const seg = new THREE.Group();
        seg.position.set(mx, 0, mz);
        seg.rotation.y = yaw;

        const postL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.2, 0.18), darkWoodMat);
        postL.position.set(0, 0.6, -len * 0.44);
        postL.castShadow = true;
        seg.add(postL);

        const postR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.2, 0.18), darkWoodMat);
        postR.position.set(0, 0.6, len * 0.44);
        postR.castShadow = true;
        seg.add(postR);

        for (const ry of [0.45, 0.92]) {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.14, len + 0.08), woodMat);
          rail.position.set(0, ry, 0);
          rail.castShadow = true;
          seg.add(rail);
        }

        this.root.add(seg);
        this.fences.push({
          id: `fence_${idCounter++}`,
          mesh: seg,
          x: mx,
          z: mz,
          destroyed: false,
        });
      }
    }
  }

  private buildCrops(): void {
    // Neat rows of lush green farm crops across all 3 furrowed beds
    let seed = 4242;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const addPlotCrops = (
      cx: number,
      cz: number,
      w: number,
      d: number,
      cols: number,
      rows: number,
    ) => {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = cx - w / 2 + ((c + 0.5) / cols) * w + (rand() - 0.5) * 0.25;
          const z = cz - d / 2 + ((r + 0.5) / rows) * d + (rand() - 0.5) * 0.25;
          this.crops.push({
            index: this.crops.length,
            x,
            z,
            baseScale: 0.78 + rand() * 0.34,
            rotY: rand() * Math.PI * 2,
            trampled: false,
          });
        }
      }
    };

    addPlotCrops(-14, 17, 13.8, 11.8, 8, 9);
    addPlotCrops(15, 17, 13.8, 10.8, 9, 7);
    addPlotCrops(22, -8, 11.8, 10.8, 7, 7);

    const cropGeo = new THREE.DodecahedronGeometry(0.54, 0);
    cropGeo.scale(1.1, 0.85, 1.1);
    cropGeo.translate(0, 0.36, 0);
    const cropMat = new THREE.MeshLambertMaterial({ color: 0xffffff });

    this.cropMesh = new THREE.InstancedMesh(cropGeo, cropMat, this.crops.length);
    this.cropMesh.castShadow = true;
    this.cropMesh.receiveShadow = true;
    this.cropMesh.frustumCulled = false;

    const palette = [
      new THREE.Color('#477c28'),
      new THREE.Color('#5a9232'),
      new THREE.Color('#6ba338'),
      new THREE.Color('#3b6921'),
      new THREE.Color('#74aa3f'),
    ];

    for (const crop of this.crops) {
      this.writeCropMatrix(crop);
      this.cropMesh.setColorAt(crop.index, palette[crop.index % palette.length]);
    }
    this.cropMesh.instanceMatrix.needsUpdate = true;
    if (this.cropMesh.instanceColor) this.cropMesh.instanceColor.needsUpdate = true;
    this.root.add(this.cropMesh);
  }

  private writeCropMatrix(crop: CropInstance): void {
    _pos.set(crop.x, 0, crop.z);
    _euler.set(0, crop.rotY, 0);
    _quat.setFromEuler(_euler);
    if (crop.trampled) {
      _scale.set(crop.baseScale * 1.28, crop.baseScale * 0.16, crop.baseScale * 1.28);
    } else {
      _scale.set(crop.baseScale, crop.baseScale, crop.baseScale);
    }
    _mat4.compose(_pos, _quat, _scale);
    this.cropMesh.setMatrixAt(crop.index, _mat4);
  }

  private buildWildflowers(): void {
    // Hundreds of tiny pastel wildflowers (pink, yellow, lavender, cream) scattered in meadows
    let seed = 8080;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const positions: Array<{ x: number; z: number; s: number; colIdx: number }> = [];
    for (let i = 0; i < 420; i++) {
      const x = -38 + rand() * 76;
      const z = -34 + rand() * 70;
      // Avoid dirt roads, barn pad, and tilled crop beds
      if (Math.abs(z - 4) < 5.0 || Math.abs(x + 1) < 4.8) continue;
      if (Math.hypot(x + 14, z + 15) < 14) continue;
      if (Math.abs(x + 14) < 8.5 && Math.abs(z - 17) < 7.5) continue;
      if (Math.abs(x - 15) < 8.5 && Math.abs(z - 17) < 7.0) continue;
      if (Math.abs(x - 22) < 7.5 && Math.abs(z + 8) < 7.0) continue;
      if (x < -21 && z > -15) continue; // asphalt road area

      positions.push({
        x,
        z,
        s: 0.75 + rand() * 0.65,
        colIdx: Math.floor(rand() * 4),
      });
    }

    const flowerGeo = new THREE.BoxGeometry(0.16, 0.32, 0.16);
    flowerGeo.translate(0, 0.16, 0);
    const flowerMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.flowerMesh = new THREE.InstancedMesh(flowerGeo, flowerMat, positions.length);
    this.flowerMesh.frustumCulled = false;

    const colors = [
      new THREE.Color('#ec6997'), // pastel pink
      new THREE.Color('#f4d64e'), // butter yellow
      new THREE.Color('#9279d4'), // soft lavender
      new THREE.Color('#f7f0d6'), // cream white
    ];

    positions.forEach((f, idx) => {
      _pos.set(f.x, 0, f.z);
      _euler.set(0, idx * 0.7, 0);
      _quat.setFromEuler(_euler);
      _scale.set(f.s, f.s, f.s);
      _mat4.compose(_pos, _quat, _scale);
      this.flowerMesh.setMatrixAt(idx, _mat4);
      this.flowerMesh.setColorAt(idx, colors[f.colIdx]);
    });
    this.flowerMesh.instanceMatrix.needsUpdate = true;
    if (this.flowerMesh.instanceColor) this.flowerMesh.instanceColor.needsUpdate = true;
    this.root.add(this.flowerMesh);
  }

  private buildTrees(): void {
    // Layered pixel-cluster leafy trees framing the countryside and groves (frames 00:02–00:11)
    const treeCoords: Array<[number, number, number]> = [
      // Close foreground / mid-ground trees right near the crossroads & fields
      [11.5, -10.5, 1.05],
      [14.5, 6.2, 1.15],
      [21.0, 5.5, 1.22],
      [18.8, 1.8, 0.92],
      [-10.5, 7.2, 0.88],
      [-23.5, 14.5, 1.12],
      [-24.0, 23.0, 1.2],
      // Grove to the east/south-east (seen in frames 00:04, 00:10, 00:11)
      [26.5, 2.5, 1.18],
      [30.5, 8.0, 1.25],
      [25.5, 19.5, 1.1],
      [21.5, 26.0, 1.05],
      [11.0, 27.5, 1.15],
      [-1.5, 27.5, 1.22],
      [-12.5, 27.8, 1.08],
      // Northern treeline behind barn & greenhouse
      [-29.5, -18.5, 1.25],
      [-28.0, -28.0, 1.15],
      [-16.5, -31.5, 1.2],
      [-4.0, -29.5, 1.12],
      [6.5, -26.0, 1.18],
      [15.5, -27.0, 1.28],
      [32.0, -14.0, 1.15],
      [33.5, -4.5, 1.22],
      // Western meadow trees across the asphalt curve
      [-34.5, -2.5, 1.15],
      [-33.5, 8.5, 1.2],
      [-32.0, 20.5, 1.1],
    ];

    const trunkMat = new THREE.MeshLambertMaterial({ color: 0x5c3f29 });
    const leafMats = [
      new THREE.MeshLambertMaterial({ color: 0x3e7a2b }),
      new THREE.MeshLambertMaterial({ color: 0x529237 }),
      new THREE.MeshLambertMaterial({ color: 0x2f6122 }),
      new THREE.MeshLambertMaterial({ color: 0x63a341 }),
    ];
    const treeShadowMat = new THREE.MeshBasicMaterial({
      color: 0x1c2b14,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    });
    const treeShadowGeo = new THREE.CircleGeometry(2.15, 14);
    treeShadowGeo.rotateX(-Math.PI / 2);

    const puffGeo = new THREE.IcosahedronGeometry(1.45, 1);

    treeCoords.forEach(([x, z, scale], idx) => {
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      group.scale.setScalar(scale);
      this.root.add(group);

      // Soft sunlit contact shadow beneath each tree canopy
      const shadow = new THREE.Mesh(treeShadowGeo, treeShadowMat);
      shadow.position.set(0.35, 0.025, 0.25);
      group.add(shadow);

      // Trunk
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.44, 2.4, 6), trunkMat);
      trunk.position.y = 1.2;
      trunk.castShadow = true;
      group.add(trunk);

      // Layered multi-puff pixel foliage crown (5 distinct overlapping clusters)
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

      this.trees.push({
        id: `tree_${idx}`,
        group,
        x,
        z,
        radius: 1.55 * scale,
        canopyY: 3.4 * scale,
        shakeAmp: 0,
        shakePhase: 0,
        smokeClingTimer: 0,
        hasBeenHit: false,
      });
    });
  }

  private buildFarmProps(): void {
    // Hay bales, wooden crates, and barrels clustered around the barn & crossroads
    const hayMat = new THREE.MeshLambertMaterial({ color: 0xdab254 });
    const crateMat = new THREE.MeshLambertMaterial({ color: 0xa67a48 });
    const drumMat = new THREE.MeshLambertMaterial({ color: 0x4b7088 });

    const propConfigs: Array<{ x: number; z: number; kind: 'hay' | 'crate' | 'drum' }> = [
      { x: -13.5, z: -15.5, kind: 'hay' },
      { x: -11.5, z: -15.2, kind: 'hay' },
      { x: -12.5, z: -13.8, kind: 'crate' },
      { x: -4.2, z: -11.5, kind: 'crate' },
      { x: -3.2, z: -12.6, kind: 'drum' },
      { x: 5.5, z: -12.0, kind: 'hay' },
      { x: 7.5, z: -11.4, kind: 'hay' },
      { x: -6.2, z: 7.8, kind: 'crate' },
      { x: 9.2, z: 8.4, kind: 'drum' },
      { x: 10.4, z: 8.8, kind: 'crate' },
    ];

    propConfigs.forEach((cfg, idx) => {
      const grp = new THREE.Group();
      grp.position.set(cfg.x, 0, cfg.z);
      let color = 0xdab254;
      if (cfg.kind === 'hay') {
        const bale = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.78, 1.35, 9), hayMat);
        bale.rotation.z = Math.PI / 2;
        bale.rotation.y = idx * 0.5;
        bale.position.y = 0.78;
        bale.castShadow = true;
        grp.add(bale);
        color = 0xdab254;
      } else if (cfg.kind === 'crate') {
        const box = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.0, 1.1), crateMat);
        box.position.y = 0.5;
        box.rotation.y = idx * 0.4;
        box.castShadow = true;
        grp.add(box);
        color = 0xa67a48;
      } else {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.15, 8), drumMat);
        drum.position.y = 0.58;
        drum.castShadow = true;
        grp.add(drum);
        color = 0x4b7088;
      }
      this.root.add(grp);
      this.props.push({
        id: `prop_${idx}`,
        group: grp,
        x: cfg.x,
        z: cfg.z,
        radius: 0.95,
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
    let dirty = false;
    for (const crop of this.crops) {
      if (crop.trampled) continue;
      if (circleOverlap(x, z, radius, crop.x, crop.z, 0.55)) {
        crop.trampled = true;
        this.writeCropMatrix(crop);
        dirty = true;
        registerDestruction(stats, 'crops', 1);
        onCropFlatten?.(crop.x, crop.z);
      }
    }
    if (dirty) {
      this.cropMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Applies destructive force at (x, z) with given radius and impulse direction.
   * Destroys utility poles (snapping power lines!), shatters fences & props,
   * flattens crops, and shakes trees with clinging black smoke wisps.
   */
  public applyDestructionArea(
    x: number,
    z: number,
    radius: number,
    dirX: number,
    dirZ: number,
    stats: DestructionStats,
    callbacks: HitCallbacks,
  ): number {
    let hits = 0;

    // 1. Utility Poles & Power Line Cascade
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

        // Snap connected power lines so they dangle loosely from intact neighbors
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

    // 2. Wooden Fences & Guardrails
    for (const fence of this.fences) {
      if (fence.destroyed) continue;
      if (circleOverlap(x, z, radius, fence.x, fence.z, 1.15)) {
        fence.destroyed = true;
        fence.mesh.visible = false;
        hits++;
        registerDestruction(stats, 'fences', 3);
        callbacks.onWoodBreak(fence.x, fence.z, fence.id.startsWith('guardrail') ? 0xdde2dd : 0x9b754c);
      }
    }

    // 3. Farm Props (hay bales, crates, barrels)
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

    // 4. Crops
    this.trampleCropsAt(x, z, radius + 0.6, stats, callbacks.onCropFlatten);

    // 5. Trees — shake vigorously and catch clinging black smoke wisps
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

    // 6. Rattle orange tractor if struck nearby
    if (circleOverlap(x, z, radius + 1.0, this.tractorGroup.position.x, this.tractorGroup.position.z, 2.2)) {
      this.tractorShake = 0.22;
    }

    return hits;
  }

  /**
   * Sweeping cone destruction check for the Black Flame Breath torrent.
   * Smashes utility poles (snapping power lines), fences, props, crops, and shakes trees.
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
  ): number {
    let hits = 0;
    const cosHalf = Math.cos(halfAngleRad);

    // 1. Utility Poles & Power Line Cascade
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

    // 2. Wooden Fences & Guardrails
    for (const fence of this.fences) {
      if (fence.destroyed) continue;
      if (pointInBreathCone(originX, originZ, dirX, dirZ, fence.x, fence.z, 1.15, length, cosHalf)) {
        fence.destroyed = true;
        fence.mesh.visible = false;
        hits++;
        registerDestruction(stats, 'fences', 3);
        callbacks.onWoodBreak(fence.x, fence.z, fence.id.startsWith('guardrail') ? 0xdde2dd : 0x9b754c);
      }
    }

    // 3. Farm Props (hay bales, crates, barrels)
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

    // 4. Crops (batched matrix update)
    let cropDirty = false;
    for (const crop of this.crops) {
      if (crop.trampled) continue;
      if (pointInBreathCone(originX, originZ, dirX, dirZ, crop.x, crop.z, 0.55, length, cosHalf)) {
        crop.trampled = true;
        this.writeCropMatrix(crop);
        cropDirty = true;
        hits++;
        registerDestruction(stats, 'crops', 1);
        callbacks.onCropFlatten?.(crop.x, crop.z);
      }
    }
    if (cropDirty) {
      this.cropMesh.instanceMatrix.needsUpdate = true;
    }

    // 5. Trees — shake & cling black smoke without spamming audio every frame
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

    // 6. Rattle orange tractor if swept by flame cone
    if (
      pointInBreathCone(
        originX,
        originZ,
        dirX,
        dirZ,
        this.tractorGroup.position.x,
        this.tractorGroup.position.z,
        2.2,
        length,
        cosHalf,
      )
    ) {
      this.tractorShake = 0.22;
    }

    return hits;
  }

  public update(
    dt: number,
    elapsed: number,
    onTreeClingSmoke?: (x: number, y: number, z: number) => void,
  ): void {
    // Animate toppling utility poles with gravity + ground bounce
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
        // Orient pole to topple cleanly along (fallDirX, fallDirZ)
        pole.group.rotation.y = pole.fallYaw;
        pole.pivot.rotation.y = 0;
        pole.pivot.rotation.x = pole.fallAngle;
      }
    }

    // Update sagging & snapped dangling black power lines
    this.updatePowerLines(elapsed, dt);

    // Animate shaking trees & emit clinging black smoke wisps on hit canopies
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

    // Tractor rattle decay
    if (this.tractorShake > 0.002) {
      this.tractorShake *= Math.exp(-5.0 * dt);
      this.tractorGroup.rotation.z = Math.sin(elapsed * 32) * this.tractorShake;
    } else {
      this.tractorGroup.rotation.z = 0;
    }
  }

  private updatePowerLines(elapsed: number, dt = 0): void {
    for (const span of this.spans) {
      const poleA = this.poleMap.get(span.poleA)!;
      const poleB = this.poleMap.get(span.poleB)!;

      // Check if dangling anchor pole also fell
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
          // Intact sagging catenary cable between poleA & poleB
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
          // Snapped cable dangling loosely from the remaining standing pole (frames 00:06–00:08)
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
          // Both ends collapsed — limp cable resting on the ground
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
    // Restore utility poles
    const initialYaws = [0.08, 0.06, 0.05, 0.08, 0.06, 1.45, 1.52];
    this.poles.forEach((pole, idx) => {
      pole.destroyed = false;
      pole.fallAngle = 0;
      pole.fallVel = 0;
      pole.group.rotation.set(0, 0, 0);
      pole.pivot.rotation.set(0, initialYaws[idx] ?? 0, 0);
    });

    // Restore power lines
    for (const span of this.spans) {
      span.snapped = false;
      span.danglingFrom = null;
      span.swingAmp = 0;
    }
    this.updatePowerLines(0);

    // Restore fences & guardrails
    for (const fence of this.fences) {
      fence.destroyed = false;
      fence.mesh.visible = true;
    }

    // Restore props
    for (const prop of this.props) {
      prop.destroyed = false;
      prop.group.visible = true;
    }

    // Restore crops
    for (const crop of this.crops) {
      crop.trampled = false;
      this.writeCropMatrix(crop);
    }
    this.cropMesh.instanceMatrix.needsUpdate = true;

    // Clear tree smoke & shake
    for (const tree of this.trees) {
      tree.shakeAmp = 0;
      tree.smokeClingTimer = 0;
      tree.hasBeenHit = false;
      tree.group.rotation.set(0, 0, 0);
    }
    this.tractorShake = 0;
    this.tractorGroup.rotation.z = 0;
  }
}
