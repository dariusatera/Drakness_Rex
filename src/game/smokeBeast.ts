import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createSkinnedSmokeMaterial, SmokeShaderUniforms } from './shaders';
import {
  BEAST_RUN_SPEED,
  BEAST_WALK_SPEED,
  BEAST_WING_MELT_END,
  BeastState,
  METEOR_MELT_END,
} from './types';
import type { BeastAuraAnchors } from './vfxSystem';

interface BoneRestData {
  bone: THREE.Bone;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
  /** Model-space +X axis expressed in the bone's PARENT local rest frame (pitch) */
  parentAxisX: THREE.Vector3;
  /** Model-space +Y axis expressed in the bone's PARENT local rest frame (yaw) */
  parentAxisY: THREE.Vector3;
  /** Model-space +Z axis expressed in the bone's PARENT local rest frame (roll) */
  parentAxisZ: THREE.Vector3;
}

interface LegIKChain {
  side: 1 | -1; // +1 = Left (+X in local model space), -1 = Right (-X)
  label: 'L' | 'R';
  thigh: THREE.Bone;
  shin: THREE.Bone;
  meta: THREE.Bone;
  foot: THREE.Bone;
  restQuat: {
    thigh: THREE.Quaternion;
    shin: THREE.Quaternion;
    meta: THREE.Quaternion;
    foot: THREE.Quaternion;
  };
  footRestModelQuat: THREE.Quaternion;
  L1: number; // |shin - thigh| scaled world length
  L2: number; // |metatarsus - shin| scaled world length
  L3: number; // |foot - metatarsus| scaled world length
  soleY: number; // foot bone height above ground (y=0) when flat
}

interface FootGaitState {
  side: 1 | -1;
  worldPos: THREE.Vector3; // exact ground/arc target in world space (locked at y=0 when planted!)
  stepStartPos: THREE.Vector3;
  stepTargetPos: THREE.Vector3;
  stepping: boolean;
  stepProgress: number;
  stepDuration: number;
  stepHeight: number;
  plantTimer: number;
  initialized: boolean;
  isSettleStep: boolean;
}

// Massive 1.35x scaled T-Rex (was 4.0 -> 5.4 units tall, ~11.8 units snout-to-tail)
const TARGET_HEIGHT = 5.4;
const MODEL_CENTER_Y = 2.5;
const GLB_URL = '/models/T-Rex_dark.glb';

const CANONICAL_BONES = [
  'root',
  'pelvis',
  'spine.01',
  'spine.02',
  'chest',
  'neck.01',
  'neck.02',
  'head',
  'jaw',
  'shoulder.L',
  'upper_arm.L',
  'forearm.L',
  'hand.L',
  'shoulder.R',
  'upper_arm.R',
  'forearm.R',
  'hand.R',
  'tail.01',
  'tail.02',
  'tail.03',
  'tail.04',
  'tail.05',
  'thigh.L',
  'shin.L',
  'metatarsus.L',
  'foot.L',
  'thigh.R',
  'shin.R',
  'metatarsus.R',
  'foot.R',
] as const;

const WORLD_UP = new THREE.Vector3(0, 1, 0);

const _qPitch = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _qRoll = new THREE.Quaternion();
const _qDelta = new THREE.Quaternion();
const _qTarget = new THREE.Quaternion();
const _qParentWorld = new THREE.Quaternion();
const _qModelWorld = new THREE.Quaternion();
const _qSwingWorld = new THREE.Quaternion();
const _qSwingLocal = new THREE.Quaternion();
const _qMetaWorld = new THREE.Quaternion();
const _qFootDesired = new THREE.Quaternion();
const _qToePitch = new THREE.Quaternion();
const _qRootYaw = new THREE.Quaternion();

const _vAxisInParent = new THREE.Vector3();
const _vTemp = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _vLeft = new THREE.Vector3();
const _vHip = new THREE.Vector3();
const _vBall = new THREE.Vector3();
const _vAnkle = new THREE.Vector3();
const _vKnee = new THREE.Vector3();
const _vBonePos = new THREE.Vector3();
const _vChildPos = new THREE.Vector3();
const _vCurDir = new THREE.Vector3();
const _vDstDir = new THREE.Vector3();
const _vToA = new THREE.Vector3();
const _vToF = new THREE.Vector3();
const _vU = new THREE.Vector3();
const _vPole = new THREE.Vector3();
const _vPerp = new THREE.Vector3();
const _vDigiDir = new THREE.Vector3();
const _vInlineDir = new THREE.Vector3();
const _vNeutral = new THREE.Vector3();
const _vIdeal = new THREE.Vector3();
const _vSideAxis = new THREE.Vector3();

/**
 * Strips dots, underscores, and spaces and lowercases a bone name so Blender names
 * (`thigh.L`, `spine.01`) match Three.js GLTFLoader-sanitized names (`thighL`, `spine01`).
 */
export function normalizeBoneName(name: string): string {
  return name.toLowerCase().replace(/[._\s]/g, '');
}

/**
 * Finds a bone in a Three.js scene graph case-insensitively after stripping `.` and `_`.
 */
export function findBone(root: THREE.Object3D, name: string): THREE.Bone | null {
  const target = normalizeBoneName(name);
  let matched: THREE.Bone | null = null;
  root.traverse((obj) => {
    if (!matched && (obj as THREE.Bone).isBone && normalizeBoneName(obj.name) === target) {
      matched = obj as THREE.Bone;
    }
  });
  return matched;
}

/**
 * Rotates a bone around a clean character/model-space axis relative to its rest quaternion
 * by transforming the axis into the bone's parent local space and premultiplying.
 * Guarantees Blender bone-roll differences never twist left/right limbs sideways.
 */
export function rotateBoneInModelSpace(
  bone: THREE.Bone,
  restQuat: THREE.Quaternion,
  modelRoot: THREE.Object3D,
  worldAxisVec: THREE.Vector3,
  angleRad: number,
  blend = 1,
): void {
  if (!bone.parent) return;
  modelRoot.getWorldQuaternion(_qModelWorld);
  bone.parent.getWorldQuaternion(_qParentWorld);
  _vAxisInParent
    .copy(worldAxisVec)
    .applyQuaternion(_qModelWorld)
    .applyQuaternion(_qParentWorld.invert())
    .normalize();
  _qDelta.setFromAxisAngle(_vAxisInParent, angleRad);
  _qTarget.copy(restQuat).premultiply(_qDelta);
  if (blend >= 1) {
    bone.quaternion.copy(_qTarget);
  } else {
    bone.quaternion.slerp(_qTarget, blend);
  }
}

function buildEyeGeometry(): THREE.BufferGeometry {
  const eyeShape = new THREE.Shape();
  eyeShape.moveTo(-0.26, 0.09);
  eyeShape.lineTo(0.28, -0.05);
  eyeShape.lineTo(0.08, -0.17);
  eyeShape.lineTo(-0.22, -0.06);
  eyeShape.closePath();
  const geo = new THREE.ExtrudeGeometry(eyeShape, {
    depth: 0.14,
    bevelEnabled: false,
  });
  geo.center();
  return geo;
}

function shortestAngleDiff(from: number, to: number): number {
  let d = (to - from + Math.PI) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return d - Math.PI;
}

function createFootGaitState(side: 1 | -1): FootGaitState {
  return {
    side,
    worldPos: new THREE.Vector3(),
    stepStartPos: new THREE.Vector3(),
    stepTargetPos: new THREE.Vector3(),
    stepping: false,
    stepProgress: 0,
    stepDuration: 0.36,
    stepHeight: 0.5,
    plantTimer: 0.5,
    initialized: false,
    isSettleStep: false,
  };
}

/**
 * Massive rigged 3D T-Rex Smoke Beast (`public/models/T-Rex_dark.glb`, scaled ~1.35x)
 * driven by:
 * - World-Space Foot-Planting Gait State Machine (locked ground targets, zero ice-skating)
 * - 3-Joint Digitigrade Pole-Constrained Analytic Leg IK (`thigh -> shin -> metatarsus -> foot`)
 * - ARK-style Procedural Spine & Tail Turn Bending (C-Curve) with cascaded tail lag wave
 * - Skinning-safe 3-tone matte charcoal-violet CSM smoke shader (`#140f1d / #2f2542 / #584a70`)
 * - Zero rigid comb-like dorsal iguana spikes — billowing cel-shaded smoke is driven by `three.quarks`.
 */
export class SmokeBeastRig {
  public readonly root = new THREE.Group();
  public readonly contactShadow: THREE.Mesh;

  private readonly modelPivot = new THREE.Group();
  private readonly modelSpinGroup = new THREE.Group();
  private readonly headEyeHolders: Array<{ holder: THREE.Group; baseScale: THREE.Vector3 }> = [];
  private mouthAnchor: THREE.Object3D | null = null;
  private eyeDashFlare = 0;
  private eyeBreathFlare = 0;

  private readonly skinnedSmoke: {
    material: THREE.Material;
    uniforms: SmokeShaderUniforms;
  };
  private readonly eyeMat: THREE.MeshBasicMaterial;
  private readonly eyeCoreMat: THREE.MeshBasicMaterial;
  private readonly eyeGeo: THREE.BufferGeometry;

  /** Map keyed by normalizeBoneName(name) */
  private readonly boneMap = new Map<string, BoneRestData>();
  private pelvisUpInParent = new THREE.Vector3(0, 1, 0);

  private legL: LegIKChain | null = null;
  private legR: LegIKChain | null = null;
  private readonly leftFoot = createFootGaitState(1);
  private readonly rightFoot = createFootGaitState(-1);

  private wasMidAir = false;

  private gltfScene: THREE.Group | null = null;
  private modelLoaded = false;
  private disposed = false;

  private prevFacing = 0;
  private facingInitialized = false;
  private smoothedTurnRate = 0;
  private frontTurnBend = 0;
  private readonly tailTurnBend: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  private runBlend = 0;
  private stompDrop = 0;
  private stompDropVel = 0;
  private chestLag = 0;
  private chestLagVel = 0;
  private stompRoll = 0;
  private stompRollVel = 0;

  private scaleX = 1;
  private scaleY = 1;
  private scaleZ = 1;
  private modelScale = 6.2;
  private modelMinY = 0;
  private realShadowsEnabled = true;

  constructor() {
    // Skinning-safe storm-black 3-tone matte charcoal-violet CSM smoke material (ZERO gloss!)
    this.skinnedSmoke = createSkinnedSmokeMaterial({
      displacement: 0.022,
      speed: 1.65,
      coreHex: '#110d1b',
      midHex: '#251e38',
      rimHex: '#42355c',
    });

    // Piercing HDR golden-yellow eyes (#ffd93b) clearly readable & selectively blooming above 1.05 threshold
    this.eyeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(1.65, 1.32, 0.22),
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.eyeCoreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(2.05, 1.92, 1.15),
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.eyeGeo = buildEyeGeometry();

    // Elongated ground contact shadow scaled 1.35x for massive T-Rex footprint
    const shadowGeo = new THREE.CircleGeometry(2.45, 24);
    shadowGeo.rotateX(-Math.PI / 2);
    shadowGeo.scale(1.06, 1, 2.55);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x0b0912,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.contactShadow.position.set(0, 0.03, -0.25);
    this.contactShadow.visible = false;
    this.root.add(this.contactShadow);

    // Hierarchy: root -> modelPivot (leap Y / squash-stretch) -> modelSpinGroup (mid-air curl spin) -> gltf.scene
    this.modelSpinGroup.position.set(0, MODEL_CENTER_Y, 0);
    this.modelPivot.add(this.modelSpinGroup);
    this.root.add(this.modelPivot);

    this.loadModel();
  }

  public isLoaded(): boolean {
    return this.modelLoaded;
  }

  /**
   * Hides the legacy flat oval blob contact shadow whenever real directional shadows are active,
   * and restores it gracefully only when Shadow Quality is turned Off.
   */
  public setRealShadowsEnabled(enabled: boolean): void {
    this.realShadowsEnabled = enabled;
    if (enabled) {
      this.contactShadow.visible = false;
    }
  }

  private getBone(canonicalName: string): THREE.Bone | null {
    return this.boneMap.get(normalizeBoneName(canonicalName))?.bone ?? null;
  }

  private loadModel(): void {
    const loader = new GLTFLoader();
    loader.load(
      GLB_URL,
      (gltf) => {
        if (this.disposed) return;

        const rootScene = gltf.scene;

        // 1. Completely remove backup / unrigged static nodes (T-Rex_Original_Backup, T-Rex_Green_Backup)
        const toRemove: THREE.Object3D[] = [];
        rootScene.traverse((obj) => {
          if (/backup/i.test(obj.name)) {
            toRemove.push(obj);
          }
        });
        for (const obj of toRemove) {
          obj.parent?.remove(obj);
        }

        const skinnedMeshes: THREE.SkinnedMesh[] = [];
        const strayMeshes: THREE.Object3D[] = [];
        rootScene.traverse((obj) => {
          if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
            skinnedMeshes.push(obj as THREE.SkinnedMesh);
          } else if ((obj as THREE.Mesh).isMesh) {
            strayMeshes.push(obj);
          }
        });
        for (const stray of strayMeshes) {
          stray.parent?.remove(stray);
        }

        const primaryMesh: THREE.SkinnedMesh | undefined =
          skinnedMeshes.find((m) => m.name === 'T-Rex_Shadow') ??
          skinnedMeshes.find((m) => m.name === 'T-Rex_LowPoly') ??
          skinnedMeshes[0];

        for (const sm of skinnedMeshes) {
          if (sm !== primaryMesh) {
            sm.parent?.remove(sm);
          }
        }

        if (!primaryMesh) {
          console.error('[SmokeBeastRig] No SkinnedMesh found in', GLB_URL);
          return;
        }

        primaryMesh.material = this.skinnedSmoke.material;
        primaryMesh.frustumCulled = false;
        primaryMesh.castShadow = true;
        primaryMesh.receiveShadow = false;

        // 2. Capture exact bind-pose world axes in EACH BONE'S PARENT LOCAL SPACE
        rootScene.position.set(0, 0, 0);
        rootScene.rotation.set(0, 0, 0);
        rootScene.scale.set(1, 1, 1);
        rootScene.updateMatrixWorld(true);

        const rawBox = new THREE.Box3().setFromObject(primaryMesh);
        const rawHeight = Math.max(0.001, rawBox.max.y - rawBox.min.y);
        this.modelMinY = rawBox.min.y;
        this.modelScale = TARGET_HEIGHT / rawHeight;

        const parentWorldQuat = new THREE.Quaternion();
        rootScene.traverse((obj) => {
          if ((obj as THREE.Bone).isBone) {
            const bone = obj as THREE.Bone;
            if (bone.parent) {
              bone.parent.getWorldQuaternion(parentWorldQuat);
            } else {
              parentWorldQuat.identity();
            }
            const invParentQuat = parentWorldQuat.clone().invert();
            this.boneMap.set(normalizeBoneName(bone.name), {
              bone,
              restPos: bone.position.clone(),
              restQuat: bone.quaternion.clone(),
              parentAxisX: new THREE.Vector3(1, 0, 0).applyQuaternion(invParentQuat).normalize(),
              parentAxisY: new THREE.Vector3(0, 1, 0).applyQuaternion(invParentQuat).normalize(),
              parentAxisZ: new THREE.Vector3(0, 0, 1).applyQuaternion(invParentQuat).normalize(),
            });
          }
        });

        const boundReport: Record<string, string> = {};
        const missingBones: string[] = [];
        for (const cname of CANONICAL_BONES) {
          const found = findBone(rootScene, cname);
          if (found) boundReport[cname] = found.name;
          else missingBones.push(cname);
        }
        console.info(
          `[SmokeBeastRig] Bound bones (${Object.keys(boundReport).length}/${CANONICAL_BONES.length}):`,
          boundReport,
        );
        if (missingBones.length > 0) {
          console.warn('[SmokeBeastRig] Missing bones:', missingBones);
        }

        const pelvisData = this.boneMap.get(normalizeBoneName('pelvis'));
        if (pelvisData?.bone.parent) {
          pelvisData.bone.parent.getWorldQuaternion(parentWorldQuat);
          this.pelvisUpInParent = new THREE.Vector3(0, 1, 0)
            .applyQuaternion(parentWorldQuat.invert())
            .normalize();
        }

        // 3. Attach glowing golden-yellow eyes to `head` (NO upright comb-like iguana spikes!)
        this.attachEyesToHead(rootScene);

        // 4. Normalize massive 1.35x scale and ground feet cleanly at y = 0
        rootScene.scale.setScalar(this.modelScale);
        rootScene.position.set(0, -MODEL_CENTER_Y - this.modelMinY * this.modelScale, 0);
        this.modelSpinGroup.add(rootScene);
        this.root.updateMatrixWorld(true);

        // 5. Build 3-joint digitigrade Leg IK chains measuring exact scaled L1/L2/L3 per leg
        this.legL = this.buildLegIKChain('L', 1);
        this.legR = this.buildLegIKChain('R', -1);

        // Ensure tail bones keep matrixAutoUpdate = true so ARK C-curve bending updates cleanly
        for (const tName of ['tail.01', 'tail.02', 'tail.03', 'tail.04', 'tail.05'] as const) {
          const tb = this.getBone(tName);
          if (tb) tb.matrixAutoUpdate = true;
        }

        this.gltfScene = rootScene;
        this.modelLoaded = true;
      },
      undefined,
      (err) => {
        console.error('[SmokeBeastRig] Failed to load', GLB_URL, err);
      },
    );
  }

  private buildLegIKChain(label: 'L' | 'R', side: 1 | -1): LegIKChain | null {
    const thigh = this.getBone(`thigh.${label}`);
    const shin = this.getBone(`shin.${label}`);
    const meta = this.getBone(`metatarsus.${label}`);
    const foot = this.getBone(`foot.${label}`);
    if (!thigh || !shin || !meta || !foot) return null;

    const pT = thigh.getWorldPosition(new THREE.Vector3());
    const pS = shin.getWorldPosition(new THREE.Vector3());
    const pM = meta.getWorldPosition(new THREE.Vector3());
    const pF = foot.getWorldPosition(new THREE.Vector3());

    // Measure foot orientation relative to root in bind pose so feet always plant flat
    const rootWQ = this.root.getWorldQuaternion(new THREE.Quaternion()).invert();
    const footWQ = foot.getWorldQuaternion(new THREE.Quaternion());
    const footRestModelQuat = rootWQ.multiply(footWQ);

    return {
      side,
      label,
      thigh,
      shin,
      meta,
      foot,
      restQuat: {
        thigh: thigh.quaternion.clone(),
        shin: shin.quaternion.clone(),
        meta: meta.quaternion.clone(),
        foot: foot.quaternion.clone(),
      },
      footRestModelQuat,
      L1: pT.distanceTo(pS),
      L2: pS.distanceTo(pM),
      L3: pM.distanceTo(pF),
      soleY: Math.max(0.08, pF.y),
    };
  }

  private attachEyesToHead(rootScene: THREE.Group): void {
    const headBone = this.getBone('head');
    if (!headBone) return;

    // Socket measured in raw model space on T-Rex_Shadow: (±0.094, 0.798, 0.772)
    for (const side of [-1, 1]) {
      const eyeHolder = new THREE.Group();
      eyeHolder.position.set(side * 0.094, 0.798, 0.772);
      eyeHolder.rotation.y = side * Math.PI * 0.42;
      eyeHolder.rotation.z = side * 0.08;

      const eyeOuter = new THREE.Mesh(this.eyeGeo, this.eyeMat);
      eyeOuter.scale.set(0.115, 0.115, 0.11);
      eyeOuter.frustumCulled = false;
      eyeHolder.add(eyeOuter);

      const eyeInner = new THREE.Mesh(this.eyeGeo, this.eyeCoreMat);
      eyeInner.scale.set(0.06, 0.056, 0.13);
      eyeInner.position.z = 0.004;
      eyeInner.frustumCulled = false;
      eyeHolder.add(eyeInner);

      rootScene.add(eyeHolder);
      rootScene.updateMatrixWorld(true);
      headBone.attach(eyeHolder);
      this.headEyeHolders.push({
        holder: eyeHolder,
        baseScale: eyeHolder.scale.clone(),
      });
    }

    // Mouth cavity anchor measured in raw model space on T-Rex_Shadow open jaws
    const mouth = new THREE.Object3D();
    mouth.position.set(0, 0.65, 0.9);
    rootScene.add(mouth);
    rootScene.updateMatrixWorld(true);
    headBone.attach(mouth);
    this.mouthAnchor = mouth;
  }

  public getMouthWorldPosition(out: THREE.Vector3): boolean {
    if (!this.mouthAnchor || !this.modelLoaded) return false;
    this.mouthAnchor.getWorldPosition(out);
    return true;
  }

  private setBonePose(
    canonicalName: string,
    pitch: number,
    yaw: number,
    roll: number,
    blend: number,
  ): void {
    const data = this.boneMap.get(normalizeBoneName(canonicalName));
    if (!data) return;

    _qDelta.identity();
    if (yaw !== 0) {
      _qYaw.setFromAxisAngle(data.parentAxisY, yaw);
      _qDelta.multiply(_qYaw);
    }
    if (pitch !== 0) {
      _qPitch.setFromAxisAngle(data.parentAxisX, pitch);
      _qDelta.multiply(_qPitch);
    }
    if (roll !== 0) {
      _qRoll.setFromAxisAngle(data.parentAxisZ, roll);
      _qDelta.multiply(_qRoll);
    }

    _qTarget.copy(data.restQuat).premultiply(_qDelta);
    data.bone.quaternion.slerp(_qTarget, blend);
  }

  private setPelvisOffset(modelOffsetY: number, blend: number): void {
    const pelvis = this.boneMap.get(normalizeBoneName('pelvis'));
    if (!pelvis) return;
    _vTemp.copy(pelvis.restPos).addScaledVector(this.pelvisUpInParent, modelOffsetY);
    pelvis.bone.position.lerp(_vTemp, blend);
  }

  /**
   * Minimal-arc bone aim from its rest quaternion so `child` points toward `targetWorld`.
   */
  private aimBoneWorld(
    bone: THREE.Bone,
    child: THREE.Bone,
    restQuat: THREE.Quaternion,
    targetWorld: THREE.Vector3,
  ): void {
    bone.quaternion.copy(restQuat);
    bone.updateWorldMatrix(true, false);
    child.updateWorldMatrix(true, false);
    bone.getWorldPosition(_vBonePos);
    child.getWorldPosition(_vChildPos);
    _vCurDir.copy(_vChildPos).sub(_vBonePos);
    _vDstDir.copy(targetWorld).sub(_vBonePos);
    if (_vCurDir.lengthSq() < 1e-8 || _vDstDir.lengthSq() < 1e-8) return;
    _vCurDir.normalize();
    _vDstDir.normalize();
    _qSwingWorld.setFromUnitVectors(_vCurDir, _vDstDir);
    if (bone.parent) {
      bone.parent.getWorldQuaternion(_qParentWorld);
      _qSwingLocal.copy(_qParentWorld).invert().multiply(_qSwingWorld).multiply(_qParentWorld);
      bone.quaternion.premultiply(_qSwingLocal);
    } else {
      bone.quaternion.premultiply(_qSwingWorld);
    }
    bone.updateWorldMatrix(true, false);
  }

  /**
   * Analytic pole-constrained 3-joint digitigrade IK solver (`thigh -> shin -> metatarsus -> foot`).
   * Uses each leg's exact measured segment lengths (`L1`, `L2`, `L3`) so asymmetrical Blender rigs
   * hit their locked world-space foot targets cleanly with zero backward knee inversion.
   */
  private solveDigitigradeLegIK(
    leg: LegIKChain,
    footState: FootGaitState,
    state: BeastState,
  ): void {
    // Desired ankle-ball position F sitting at soleY above footState.worldPos
    _vBall.copy(footState.worldPos).addScaledVector(WORLD_UP, leg.soleY);
    leg.thigh.updateWorldMatrix(true, false);
    leg.thigh.getWorldPosition(_vHip);

    _vToF.copy(_vBall).sub(_vHip);
    const distHF = _vToF.length();

    // Desired hock/ankle A: backward (-fwd) & up (+up) from ball by L3, folding slightly sharper during step lift
    const liftFactor = footState.stepping ? Math.sin(footState.stepProgress * Math.PI) : 0;
    const backBias = THREE.MathUtils.lerp(-0.56, -0.46, liftFactor);
    const upBias = THREE.MathUtils.lerp(0.83, 0.89, liftFactor);
    _vDigiDir
      .copy(_vFwd)
      .multiplyScalar(backBias)
      .addScaledVector(WORLD_UP, upBias)
      .normalize();
    _vInlineDir.copy(_vHip).sub(_vBall).normalize();
    const stretch = THREE.MathUtils.clamp(
      (distHF - (leg.L1 + leg.L2) * 0.72) / Math.max(0.01, leg.L3 * 1.15),
      0,
      0.9,
    );
    _vDigiDir.lerp(_vInlineDir, stretch).normalize();
    _vAnkle.copy(_vBall).addScaledVector(_vDigiDir, leg.L3);

    // Ankle ceiling clamp keeps Leg R (min |L1-L2|=0.844) inside healthy IK margin & out of belly
    if (_vAnkle.y > _vHip.y - 0.65) {
      _vAnkle.y = _vHip.y - 0.65;
      _vAnkle.sub(_vBall).normalize().multiplyScalar(leg.L3).add(_vBall);
    }

    // 2-bone Law of Cosines for Hip -> Knee -> Ankle with strictly FORWARD knee pole
    _vToA.copy(_vAnkle).sub(_vHip);
    const rawD = _vToA.length();
    const minD = Math.abs(leg.L1 - leg.L2) + 0.04;
    const maxD = (leg.L1 + leg.L2) * 0.992;
    const d = THREE.MathUtils.clamp(rawD, minD, maxD);
    _vU.copy(_vToA).normalize();

    const cos1 = THREE.MathUtils.clamp(
      (d * d + leg.L1 * leg.L1 - leg.L2 * leg.L2) / (2 * d * leg.L1),
      -1,
      1,
    );
    const sin1 = Math.sqrt(Math.max(0, 1 - cos1 * cos1));

    _vPole
      .copy(_vFwd)
      .addScaledVector(WORLD_UP, 0.25)
      .addScaledVector(_vLeft, leg.side * 0.08)
      .normalize();
    _vPerp.copy(_vPole).addScaledVector(_vU, -_vPole.dot(_vU));
    if (_vPerp.lengthSq() < 1e-6) {
      _vPerp.copy(_vFwd);
    } else {
      _vPerp.normalize();
    }

    _vKnee
      .copy(_vHip)
      .addScaledVector(_vU, cos1 * leg.L1)
      .addScaledVector(_vPerp, sin1 * leg.L1);

    // Orient thigh -> K, shin -> A, metatarsus -> F sequentially
    this.aimBoneWorld(leg.thigh, leg.shin, leg.restQuat.thigh, _vKnee);
    this.aimBoneWorld(leg.shin, leg.meta, leg.restQuat.shin, _vAnkle);
    this.aimBoneWorld(leg.meta, leg.foot, leg.restQuat.meta, _vBall);

    // Plant foot flat parallel to ground facing travel direction (peel toe droop, then flat slam before touchdown)
    _qRootYaw.setFromAxisAngle(WORLD_UP, state.facing);
    _qFootDesired.copy(_qRootYaw).multiply(leg.footRestModelQuat);
    if (footState.stepping) {
      const sp = footState.stepProgress;
      let toePitch = 0;
      if (sp < 0.62) {
        toePitch = Math.sin((sp / 0.62) * Math.PI * 0.5) * 0.32;
      } else if (sp < 0.78) {
        toePitch = (1 - (sp - 0.62) / 0.16) * 0.32;
      }
      if (toePitch > 0.005) {
        _vSideAxis.copy(_vLeft);
        _qToePitch.setFromAxisAngle(_vSideAxis, toePitch);
        _qFootDesired.premultiply(_qToePitch);
      }
    }
    leg.meta.getWorldQuaternion(_qMetaWorld);
    leg.foot.quaternion.copy(_qMetaWorld.invert().multiply(_qFootDesired));
    leg.foot.updateWorldMatrix(true, false);
  }

  /**
   * Predictive-touchdown World-Space Foot-Planting Gait State Machine (zero foot sliding).
   * Predicts where the hip will be at touchdown so planted feet sweep cleanly from +1.5 to -1.4
   * like a heavy kaiju/T-Rex instead of frantic short steps beneath the pelvis.
   */
  private updateFootGait(
    foot: FootGaitState,
    other: FootGaitState,
    state: BeastState,
    dt: number,
    speed: number,
    runBlend: number,
    onFootPlant?: (x: number, z: number, facing: number, strength: number, isRun: boolean) => void,
  ): void {
    const hipOffsetSide = foot.side * 1.05;
    const hipOffsetFwd = 0.28;

    // Neutral grounded spot straight beneath the T-Rex's hip
    _vNeutral.set(
      state.x + _vLeft.x * hipOffsetSide + _vFwd.x * hipOffsetFwd,
      0,
      state.z + _vLeft.z * hipOffsetSide + _vFwd.z * hipOffsetFwd,
    );

    // Snap cleanly on spawn, reset, or after airborne leap / comet dash
    if (!foot.initialized || foot.worldPos.distanceTo(_vNeutral) > 5.8) {
      const stagger = foot.side > 0 ? 0.42 : -0.42;
      foot.worldPos.set(
        _vNeutral.x + _vFwd.x * stagger,
        0,
        _vNeutral.z + _vFwd.z * stagger,
      );
      foot.stepStartPos.copy(foot.worldPos);
      foot.stepTargetPos.copy(foot.worldPos);
      foot.stepping = false;
      foot.stepProgress = 0;
      foot.plantTimer = 0.5;
      foot.initialized = true;
      return;
    }

    // Desired placement ahead of the hip at touchdown (clamped down when starting/stopping from idle)
    const speedScale = THREE.MathUtils.clamp(speed / (BEAST_WALK_SPEED * 0.65), 0.35, 1);
    const reachAhead = THREE.MathUtils.lerp(1.18, 1.72, runBlend) * speedScale;
    const velDirX = speed > 0.25 ? state.vx / speed : _vFwd.x;
    const velDirZ = speed > 0.25 ? state.vz / speed : _vFwd.z;

    if (foot.stepping) {
      foot.stepProgress += dt / Math.max(0.08, foot.stepDuration);
      if (foot.stepProgress < 0.62 && speed > 0.45) {
        // Predictive touchdown: aim where hip WILL be when remaining step finishes + reachAhead
        const remainingTime = Math.max(0, 1 - foot.stepProgress) * foot.stepDuration;
        _vIdeal.set(
          _vNeutral.x + state.vx * remainingTime + velDirX * reachAhead,
          0,
          _vNeutral.z + state.vz * remainingTime + velDirZ * reachAhead,
        );
        foot.stepTargetPos.lerp(_vIdeal, 1 - Math.exp(-18 * dt));
      }

      if (foot.stepProgress >= 1) {
        // Firm heavy foot plant locked to ground at y = 0!
        const wasSettle = foot.isSettleStep;
        foot.stepping = false;
        foot.stepProgress = 0;
        foot.plantTimer = 0;
        foot.isSettleStep = false;
        foot.worldPos.set(foot.stepTargetPos.x, 0, foot.stepTargetPos.z);

        if (wasSettle) {
          // Quiet idle-stance correction: gentle weight shift without firing a duplicate stomp boom
          this.stompDropVel -= 1.2;
          this.stompRollVel += foot.side * 1.1;
        } else {
          const settleScale = speed < 1.2 ? 0.72 : 1.0;
          const plantStrength = THREE.MathUtils.lerp(0.9, 1.28, runBlend) * settleScale;
          this.stompDropVel -= 4.2 * plantStrength;
          this.stompRollVel += foot.side * 3.8 * plantStrength;
          onFootPlant?.(foot.worldPos.x, foot.worldPos.z, state.facing, plantStrength, runBlend > 0.5);
        }
      } else {
        const p = foot.stepProgress;
        // Arrive horizontally slightly early so the final phase slams straight down
        const horizP = Math.min(1, p / 0.88);
        const u = horizP * horizP * (3 - 2 * horizP);
        const px = THREE.MathUtils.lerp(foot.stepStartPos.x, foot.stepTargetPos.x, u);
        const pz = THREE.MathUtils.lerp(foot.stepStartPos.z, foot.stepTargetPos.z, u);

        // Asymmetric heavy lift-hang-SLAM vertical arc
        const peakP = THREE.MathUtils.lerp(0.48, 0.44, runBlend);
        let arc: number;
        if (p <= peakP) {
          const t = p / peakP;
          arc = Math.pow(Math.sin(t * Math.PI * 0.5), 1.18);
        } else {
          const t = (p - peakP) / (1 - peakP);
          arc = Math.max(0, 1 - Math.pow(t, 2.4));
        }
        const py = arc * foot.stepHeight;
        foot.worldPos.set(px, py, pz);
      }
      return;
    }

    // Planted: KEEP world position locked on dirt (y = 0) while the body moves over it!
    foot.worldPos.y = 0;
    foot.plantTimer += dt;

    // Distance behind hip along travel direction (positive = trailing behind hip)
    const behindHip =
      (_vNeutral.x - foot.worldPos.x) * velDirX +
      (_vNeutral.z - foot.worldPos.z) * velDirZ;
    const distToNeutral = Math.hypot(
      foot.worldPos.x - _vNeutral.x,
      foot.worldPos.z - _vNeutral.z,
    );

    // Walk locks both feet briefly (heavy double-support weight transfer); Run overlaps aggressively
    let canLift: boolean;
    if (runBlend < 0.45) {
      const minDoubleSupport = THREE.MathUtils.lerp(0.085, 0.02, runBlend / 0.45);
      canLift = !other.stepping && other.plantTimer >= minDoubleSupport;
    } else {
      const overlap = THREE.MathUtils.lerp(0.95, 0.78, (runBlend - 0.45) / 0.55);
      canLift = !other.stepping || other.stepProgress > overlap;
    }
    if (!canLift) return;

    const behindThreshold = THREE.MathUtils.lerp(1.06, 1.38, runBlend);
    const distThreshold = THREE.MathUtils.lerp(1.62, 2.02, runBlend);

    if (speed > 0.45) {
      if (behindHip > behindThreshold || distToNeutral > distThreshold) {
        const stepDur = THREE.MathUtils.lerp(0.36, 0.23, runBlend);
        foot.stepping = true;
        foot.isSettleStep = false;
        foot.stepProgress = 0;
        foot.stepStartPos.copy(foot.worldPos);
        foot.stepDuration = stepDur;
        foot.stepHeight = THREE.MathUtils.lerp(0.5, 0.64, runBlend);
        foot.stepTargetPos.set(
          _vNeutral.x + state.vx * stepDur + velDirX * reachAhead,
          0,
          _vNeutral.z + state.vz * stepDur + velDirZ * reachAhead,
        );
      }
    } else if (distToNeutral > 1.15 && !other.stepping && other.plantTimer >= 0.22) {
      // Quiet corrective settle step when coming to a halt with splayed feet
      foot.stepping = true;
      foot.isSettleStep = true;
      foot.stepProgress = 0;
      foot.stepStartPos.copy(foot.worldPos);
      foot.stepTargetPos.copy(_vNeutral);
      foot.stepDuration = 0.28;
      foot.stepHeight = 0.3;
    }
  }

  public resetGait(state: BeastState): void {
    this.leftFoot.initialized = false;
    this.rightFoot.initialized = false;
    this.leftFoot.stepping = false;
    this.rightFoot.stepping = false;
    this.leftFoot.isSettleStep = false;
    this.rightFoot.isSettleStep = false;
    this.leftFoot.plantTimer = 0.5;
    this.rightFoot.plantTimer = 0.5;
    this.facingInitialized = false;
    this.smoothedTurnRate = 0;
    this.frontTurnBend = 0;
    this.tailTurnBend.fill(0);
    this.runBlend = 0;
    this.stompDrop = 0;
    this.stompDropVel = 0;
    this.chestLag = 0;
    this.chestLagVel = 0;
    this.stompRoll = 0;
    this.stompRollVel = 0;
    this.wasMidAir = false;
    this.eyeDashFlare = 0;
    this.eyeBreathFlare = 0;
    this.prevFacing = state.facing;
    this.modelPivot.visible = true;
    this.contactShadow.visible = !this.realShadowsEnabled;
    this.modelSpinGroup.rotation.set(0, 0, 0);
    this.scaleX = 1;
    this.scaleY = 1;
    this.scaleZ = 1;
    this.modelPivot.scale.set(1, 1, 1);
  }

  /**
   * Provides live world-space bone positions so `three.quarks` aura/wake emitters
   * hug the massive 1.35x animated T-Rex skeleton and spring tail every frame.
   */
  public getAuraAnchorPositions(out: BeastAuraAnchors): boolean {
    if (!this.modelLoaded || this.boneMap.size === 0) return false;
    const pelvis = this.getBone('pelvis');
    const neck = this.getBone('neck.01');
    const chest = this.getBone('chest');
    const spineMid = this.getBone('spine.02');
    const spineBack = this.getBone('spine.01');
    const tailBase = this.getBone('tail.01');
    const tailMid = this.getBone('tail.03');
    const tailTip = this.getBone('tail.05');
    if (!pelvis || !neck || !chest || !spineMid || !spineBack || !tailBase || !tailMid || !tailTip) {
      return false;
    }

    pelvis.getWorldPosition(out.belly);
    neck.getWorldPosition(out.neck);
    chest.getWorldPosition(out.chest);
    spineMid.getWorldPosition(out.spineMid);
    spineBack.getWorldPosition(out.spineBack);
    tailBase.getWorldPosition(out.tailBase);
    tailMid.getWorldPosition(out.tailMid);
    tailTip.getWorldPosition(out.tailTip);

    // Pull neck mane slightly behind the head so the glowing yellow eyes stay crisp & unobstructed
    out.neck.x -= _vFwd.x * 0.25;
    out.neck.z -= _vFwd.z * 0.25;
    out.neck.y += 0.38;
    out.chest.y += 0.32;
    out.spineMid.y += 0.36;
    out.spineBack.y += 0.3;
    out.tailBase.y += 0.22;
    out.tailMid.y += 0.14;
    out.tailTip.y += 0.06;
    out.belly.y = Math.max(0.55, out.belly.y - 1.95);
    return true;
  }

  public update(
    state: BeastState,
    elapsed: number,
    dt: number,
    onFootPlant?: (x: number, z: number, facing: number, strength: number, isRun: boolean) => void,
  ): void {
    const turbulence =
      state.action === 'breath_fire'
        ? 2.2
        : state.action === 'breath_charge'
          ? 1.35 + state.breathCharge * 0.85
          : state.action === 'leap_charge'
            ? 1.4 + state.slamCharge * 1.1
            : state.action === 'dash' || state.action === 'leap_slam'
              ? 2.0
              : state.action === 'slash' || state.action === 'leap_up'
                ? 1.55
                : 1.05;

    this.skinnedSmoke.uniforms.uTime.value = elapsed;
    this.skinnedSmoke.uniforms.uTurbulence.value = turbulence;

    this.root.position.set(state.x, 0, state.z);
    this.root.rotation.y = state.facing;

    // Character-space forward & left axes in world XZ
    _vFwd.set(Math.sin(state.facing), 0, Math.cos(state.facing));
    _vLeft.set(Math.cos(state.facing), 0, -Math.sin(state.facing));

    // Smooth turning rate for predator lean/banking & tail whip response
    if (!this.facingInitialized) {
      this.prevFacing = state.facing;
      this.facingInitialized = true;
    }
    const rawTurnRate = shortestAngleDiff(this.prevFacing, state.facing) / Math.max(0.004, dt);
    this.prevFacing = state.facing;
    this.smoothedTurnRate +=
      (THREE.MathUtils.clamp(rawTurnRate, -8, 8) - this.smoothedTurnRate) *
      (1 - Math.exp(-10 * dt));

    // Coupled heavy-weight stomp springs (pelvis shock drop -> delayed chest/head lag + hip roll lurch)
    this.stompDropVel += (-this.stompDrop * 74 - this.stompDropVel * 11.2) * dt;
    this.stompDrop = THREE.MathUtils.clamp(this.stompDrop + this.stompDropVel * dt, -0.42, 0.14);
    this.chestLagVel += ((this.stompDrop - this.chestLag) * 58 - this.chestLagVel * 9.2) * dt;
    this.chestLag += this.chestLagVel * dt;
    this.stompRollVel += (-this.stompRoll * 68 - this.stompRollVel * 10.5) * dt;
    this.stompRoll += this.stompRollVel * dt;

    // Grounded contact shadow scaled for massive 1.35x T-Rex
    const shadowScale = Math.max(0.45, 1.05 - state.y * 0.036);
    const dashShadowZ = state.action === 'dash' ? 1.55 : 1.0;
    this.contactShadow.scale.set(shadowScale, 1, shadowScale * dashShadowZ);
    (this.contactShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(
      0.2,
      0.44 - state.y * 0.018,
    );

    const isMeteorMelt = state.action === 'leap_up' && state.actionTimer < METEOR_MELT_END;
    const isMeteorAirborne =
      (state.action === 'leap_up' && state.actionTimer >= METEOR_MELT_END) ||
      state.action === 'leap_slam';
    const isWingMelt = state.action === 'wing_dash' && state.actionTimer < BEAST_WING_MELT_END;
    const isWingAirborne = state.action === 'wing_dash' && state.actionTimer >= BEAST_WING_MELT_END;
    const isWingSkid = state.action === 'wing_skid';
    const isImpactFreeze = state.action === 'leap_recover' && state.hitstop > 0;
    const isComet = state.action === 'dash';

    // Flare the real head-attached eyes fiercely during Comet Dash, Wing Skim & Black Flame Breath
    this.eyeDashFlare = THREE.MathUtils.damp(this.eyeDashFlare, isComet || isWingSkid ? 1 : 0, 16, dt);
    const targetBreathEye =
      state.action === 'breath_fire'
        ? 1.0
        : state.action === 'breath_charge'
          ? 0.25 + state.breathCharge * 0.65
          : state.action === 'leap_charge'
            ? 0.35 + state.slamCharge * 0.85
            : state.action === 'leap_recover' && state.slamStage === 2
              ? 0.75
              : 0;
    this.eyeBreathFlare = THREE.MathUtils.damp(this.eyeBreathFlare, targetBreathEye, 16, dt);
    const eyeFlareScale = 1 + Math.max(this.eyeDashFlare * 0.42, this.eyeBreathFlare * 0.48);
    for (const eye of this.headEyeHolders) {
      eye.holder.scale.copy(eye.baseScale).multiplyScalar(eyeFlareScale);
    }

    // Visibility & Squash/Reform handoff across the 6-phase SmokeMeteorForm sequence:
    // - Phase 1 (0.00-0.14s): Rapidly squash T-Rex_LowPoly flat (scale.y -> 0.25, widen X/Z) and hide inside puddle
    // - Phases 2-5 (0.14-0.78s incl. impact hitstop): Hide solid dinosaur mesh & shadow completely
    // - Phase 6 (0.78-0.98s): Unhide inside settling impact cloud and spring up from low crouched landing pose
    if (isMeteorMelt || isWingMelt) {
      const meltDur = isWingMelt ? BEAST_WING_MELT_END : METEOR_MELT_END;
      const meltP = THREE.MathUtils.clamp(state.actionTimer / meltDur, 0, 1);
      const squashEase = 1 - Math.pow(1 - meltP, 2.2);
      this.modelPivot.visible = meltP < 0.74;
      this.contactShadow.visible = !this.realShadowsEnabled && meltP < 0.55;
      this.modelPivot.position.set(0, 0, 0);
      this.modelSpinGroup.rotation.set(0, 0, 0);
      this.scaleX = 1 + squashEase * (isWingMelt ? 0.52 : 0.46);
      this.scaleY = Math.max(0.24, 1 - squashEase * 0.76);
      this.scaleZ = 1 + squashEase * (isWingMelt ? 0.42 : 0.34);
      this.modelPivot.scale.set(this.scaleX, this.scaleY, this.scaleZ);
    } else if (isMeteorAirborne || isWingAirborne || isImpactFreeze) {
      this.modelPivot.visible = false;
      this.contactShadow.visible = false;
      this.modelPivot.position.set(0, 0, 0);
      this.modelSpinGroup.rotation.set(0, 0, 0);
      // Pre-seed crouched landing/braking squash so Reform springs cleanly up on the very first visible frame
      this.scaleX = isWingAirborne ? 1.24 : 1.32;
      this.scaleY = isWingAirborne ? 0.56 : 0.42;
      this.scaleZ = isWingAirborne ? 1.28 : 1.24;
      this.modelPivot.scale.set(this.scaleX, this.scaleY, this.scaleZ);
    } else {
      this.modelPivot.visible = true;
      this.contactShadow.visible = !this.realShadowsEnabled;
      if (isComet) {
        this.modelPivot.position.set(0, 0.42, 0);
        this.modelSpinGroup.rotation.x = 0.08;
        this.modelSpinGroup.rotation.z = 0;
      } else {
        this.modelPivot.position.set(0, state.y, 0);
        this.modelSpinGroup.rotation.x = 0;
        this.modelSpinGroup.rotation.z = 0;
      }

      // Subtle impact & stomp squash-and-stretch damping
      let targetSX = 1;
      let targetSY = 1;
      let targetSZ = 1;
      if (state.action === 'leap_recover') {
        // Phase 6: Spring cleanly up from crouched landing compression into normal stance (faster rise for Stage 2 Roar!)
        const p = THREE.MathUtils.clamp(state.actionTimer / Math.max(0.01, state.actionDuration), 0, 1);
        const riseWindow = state.slamStage === 2 ? Math.min(1, p / 0.36) : p;
        const rise = 1 - Math.pow(1 - riseWindow, 2.4);
        const overshoot = Math.sin(riseWindow * Math.PI) * (state.slamStage === 2 ? 0.1 : 0.07);
        this.scaleX = THREE.MathUtils.lerp(1.32, 1.0, rise) - overshoot * 0.4;
        this.scaleY = THREE.MathUtils.lerp(0.42, 1.0, rise) + overshoot;
        this.scaleZ = THREE.MathUtils.lerp(1.24, 1.0, rise) - overshoot * 0.3;
        this.modelPivot.scale.set(this.scaleX, this.scaleY, this.scaleZ);
      } else if (isWingSkid) {
        // Phase 3 Wing Skim Braking Skid: spring cleanly out of crouched skid into upright stance!
        const p = THREE.MathUtils.clamp(state.actionTimer / Math.max(0.01, state.actionDuration), 0, 1);
        const rise = 1 - Math.pow(1 - Math.min(1, p / 0.65), 2.2);
        const overshoot = Math.sin(Math.min(1, p / 0.65) * Math.PI) * 0.07;
        this.scaleX = THREE.MathUtils.lerp(1.24, 1.0, rise) - overshoot * 0.35;
        this.scaleY = THREE.MathUtils.lerp(0.56, 1.0, rise) + overshoot;
        this.scaleZ = THREE.MathUtils.lerp(1.28, 1.0, rise) - overshoot * 0.3;
        this.modelPivot.scale.set(this.scaleX, this.scaleY, this.scaleZ);
      } else {
        if (state.action === 'leap_charge') {
          const c = state.slamCharge;
          const vib = c >= 0.95 ? Math.sin(elapsed * 62) * 0.025 : 0;
          targetSX = 1 + c * 0.12 + vib;
          targetSY = 1 - c * 0.14 - vib;
          targetSZ = 1 + c * 0.08;
        } else if (state.action === 'slash') {
          const p = state.actionTimer / Math.max(0.01, state.actionDuration);
          const lunge = Math.sin(p * Math.PI);
          targetSX = 1 - lunge * 0.06;
          targetSY = 1 + lunge * 0.05;
          targetSZ = 1 + lunge * 0.14;
        } else if (isComet) {
          targetSX = 0.9;
          targetSY = 0.86;
          targetSZ = 1.2;
        } else {
          const squashAmt = Math.max(0, -this.stompDrop);
          targetSY = 1 - squashAmt * 0.16;
          targetSX = 1 + squashAmt * 0.08;
          targetSZ = 1 + squashAmt * 0.05;
        }

        const damp = 1 - Math.exp(-15 * dt);
        this.scaleX += (targetSX - this.scaleX) * damp;
        this.scaleY += (targetSY - this.scaleY) * damp;
        this.scaleZ += (targetSZ - this.scaleZ) * damp;
        this.modelPivot.scale.set(this.scaleX, this.scaleY, this.scaleZ);
      }
    }

    if (!this.modelLoaded) return;

    const blend = 1 - Math.exp(-16 * dt);
    const fastBlend = 1 - Math.exp(-26 * dt);
    const speed = Math.hypot(state.vx, state.vz);
    const targetRunBlend =
      state.action === 'run'
        ? 1
        : THREE.MathUtils.clamp(
            (speed - BEAST_WALK_SPEED * 0.9) / (BEAST_RUN_SPEED - BEAST_WALK_SPEED * 0.9),
            0,
            1,
          );
    this.runBlend += (targetRunBlend - this.runBlend) * (1 - Math.exp(-9 * dt));
    const runBlend = this.runBlend;
    const moveBlend = THREE.MathUtils.clamp(speed / (BEAST_WALK_SPEED * 0.55), 0, 1);

    // -------------------------------------------------------------------------
    // METEOR SLAM & WING SKIM MELT / AIRBORNE HANDOFF
    // -------------------------------------------------------------------------
    if (isMeteorMelt || isWingMelt) {
      const meltDur = isWingMelt ? BEAST_WING_MELT_END : METEOR_MELT_END;
      const meltP = THREE.MathUtils.clamp(state.actionTimer / meltDur, 0, 1);
      this.frontTurnBend = 0;
      this.tailTurnBend.fill(0);

      // Crouch spine, head, and tail rapidly down into the erupting smoke puddle
      this.setPelvisOffset(-0.18 * meltP, fastBlend);
      this.setBonePose('pelvis', 0.24 * meltP, 0, 0, fastBlend);
      this.setBonePose('spine.01', 0.26 * meltP, 0, 0, fastBlend);
      this.setBonePose('spine.02', 0.28 * meltP, 0, 0, fastBlend);
      this.setBonePose('chest', 0.32 * meltP, 0, 0, fastBlend);
      this.setBonePose('neck.01', 0.28 * meltP, 0, 0, fastBlend);
      this.setBonePose('neck.02', 0.16 * meltP, 0, 0, fastBlend);
      this.setBonePose('head', -0.22 * meltP, 0, 0, fastBlend);
      this.setBonePose('jaw', -0.34 + 0.38 * meltP, 0, 0, fastBlend);
      this.root.updateMatrixWorld(true);
      return;
    }

    if (isMeteorAirborne || isWingAirborne || isImpactFreeze) {
      this.wasMidAir = true;
      this.leftFoot.initialized = false;
      this.rightFoot.initialized = false;
      this.frontTurnBend = 0;
      this.tailTurnBend.fill(0);
      this.root.updateMatrixWorld(true);
      return;
    }

    if (this.wasMidAir) {
      this.wasMidAir = false;
    }

    // -------------------------------------------------------------------------
    // COMET DASH (horizontal predator spear, legs pinned back, tail streams straight!)
    // -------------------------------------------------------------------------
    if (isComet) {
      this.leftFoot.initialized = false;
      this.rightFoot.initialized = false;
      this.frontTurnBend = 0;
      for (let i = 0; i < 5; i++) {
        this.tailTurnBend[i] = THREE.MathUtils.damp(this.tailTurnBend[i], 0, 14, dt);
      }

      const jit = Math.sin(elapsed * 34) * 0.035;
      this.setPelvisOffset(-0.03, fastBlend);
      this.setBonePose('pelvis', 0.14, 0, jit * 0.5, fastBlend);
      this.setBonePose('spine.01', 0.1, 0, 0, fastBlend);
      this.setBonePose('spine.02', 0.12, 0, 0, fastBlend);
      this.setBonePose('chest', 0.18, 0, 0, fastBlend);
      this.setBonePose('neck.01', 0.22, 0, 0, fastBlend);
      this.setBonePose('neck.02', 0.14, 0, 0, fastBlend);
      this.setBonePose('head', -0.22, 0, 0, fastBlend);
      this.setBonePose('jaw', -0.02 + Math.sin(elapsed * 26) * 0.05, 0, 0, fastBlend);

      const tailNames = ['tail.01', 'tail.02', 'tail.03', 'tail.04', 'tail.05'] as const;
      for (let i = 0; i < 5; i++) {
        const flutter = Math.sin(elapsed * 22 - i * 0.7) * (0.03 + i * 0.015);
        this.setBonePose(tailNames[i], -0.02, flutter, 0, fastBlend);
      }

      for (const side of ['L', 'R'] as const) {
        const alt = side === 'L' ? 0.08 : -0.08;
        this.setBonePose(`thigh.${side}`, 0.78 + alt, 0, 0, fastBlend);
        this.setBonePose(`shin.${side}`, 0.35, 0, 0, fastBlend);
        this.setBonePose(`metatarsus.${side}`, -0.18, 0, 0, fastBlend);
        this.setBonePose(`foot.${side}`, 0.42, 0, 0, fastBlend);
        this.setBonePose(`upper_arm.${side}`, 0.62, 0, 0, fastBlend);
        this.setBonePose(`forearm.${side}`, -0.35, 0, 0, fastBlend);
      }

      this.root.updateMatrixWorld(true);
      return;
    }

    // -------------------------------------------------------------------------
    // GROUNDED LOCOMOTION: World-Space Foot-Planting Gait + Digitigrade Leg IK
    // -------------------------------------------------------------------------
    this.updateFootGait(this.leftFoot, this.rightFoot, state, dt, speed, runBlend, onFootPlant);
    this.updateFootGait(this.rightFoot, this.leftFoot, state, dt, speed, runBlend, onFootPlant);

    // Measure forward foot spread & grounded weight side from actual world-space feet
    const leftFwd =
      (this.leftFoot.worldPos.x - state.x) * _vFwd.x +
      (this.leftFoot.worldPos.z - state.z) * _vFwd.z;
    const rightFwd =
      (this.rightFoot.worldPos.x - state.x) * _vFwd.x +
      (this.rightFoot.worldPos.z - state.z) * _vFwd.z;
    const footSpread = Math.abs(leftFwd - rightFwd);
    const avgFootLift = (this.leftFoot.worldPos.y + this.rightFoot.worldPos.y) * 0.5;
    const weightShift =
      (this.leftFoot.stepping ? -1 : 0) + (this.rightFoot.stepping ? 1 : 0);

    // Responsive ARK-style C-curve turn curvature: fast bend-in, slower weighty uncurl
    const signedYawError = shortestAngleDiff(state.facing, state.targetFacing);
    const angularVel = rawTurnRate;
    const turnTarget = THREE.MathUtils.clamp(
      (angularVel / 3.8) * 0.55 + THREE.MathUtils.clamp(signedYawError / 0.65, -1, 1) * 0.65,
      -1,
      1,
    );
    const frontRising =
      Math.abs(turnTarget) > Math.abs(this.frontTurnBend) &&
      turnTarget * this.frontTurnBend >= 0;
    this.frontTurnBend = THREE.MathUtils.damp(
      this.frontTurnBend,
      turnTarget,
      frontRising ? 14.0 : 5.2,
      dt,
    );

    // Tail bends quickly WITH the turn for a bold full-body C-curve,
    // then uncurls sequentially (tail.01 -> tail.05) in an ARK follow-through wave
    const tailRiseLambdas = [13.5, 11.5, 9.8, 8.4, 7.2] as const;
    const tailDecayLambdas = [7.5, 6.4, 5.5, 4.7, 4.0] as const;
    for (let i = 0; i < 5; i++) {
      const ref =
        i === 0
          ? this.frontTurnBend
          : THREE.MathUtils.lerp(this.tailTurnBend[i - 1], this.frontTurnBend, 0.35);
      const rising = Math.abs(ref) > Math.abs(this.tailTurnBend[i]) && ref * this.tailTurnBend[i] >= 0;
      this.tailTurnBend[i] = THREE.MathUtils.damp(
        this.tailTurnBend[i],
        ref,
        rising ? tailRiseLambdas[i] : tailDecayLambdas[i],
        dt,
      );
    }

    // Subtle inward body banking roll (max ±0.10 rad) around model forward axis when sprinting around corners
    const speedFactor = THREE.MathUtils.clamp(speed / BEAST_RUN_SPEED, 0, 1);
    const inwardBankRoll = THREE.MathUtils.clamp(
      -this.frontTurnBend * speedFactor * 0.1,
      -0.1,
      0.1,
    );
    const bendPoseBlend = 1 - Math.exp(-24 * dt);
    const strideYawScale = 1 - Math.abs(this.frontTurnBend) * 0.65;
    const breath = Math.sin(elapsed * 2.1);
    let activePelvisYaw = 0;

    // 3-Phase Upper-Body Ferocious Bite overlay (layers cleanly over idle / walk / run!)
    let bitePelvisDip = 0;
    let biteSpine2Pitch = 0;
    let biteChestPitch = 0;
    let biteNeck1Pitch = 0;
    let biteNeck2Pitch = 0;
    let biteHeadPitch = 0;
    let biteJawOverride: number | null = null;
    let biteShakeYaw = 0;
    let biteTailWhip = 0;
    if (state.biteActive) {
      const bt = state.biteTimer;
      if (bt < 0.09) {
        // Phase 1 (0.00-0.09s): Predatory pull-back anticipation, pelvis dip, fling jaw wide open (~0.85 rad)
        const u = bt / 0.09;
        const ease = u * u * (3 - 2 * u);
        bitePelvisDip = -0.04 * ease;
        biteChestPitch = -0.14 * ease;
        biteNeck1Pitch = -0.24 * ease;
        biteNeck2Pitch = -0.22 * ease;
        biteHeadPitch = -0.12 * ease;
        biteJawOverride = -0.34 + 0.85 * ease;
      } else if (bt < 0.17) {
        // Phase 2 (0.09-0.17s): Aggressive forward/downward lunge & violent jaw snap shut at t=0.14s
        const u = Math.min(1, (bt - 0.09) / 0.055);
        const snap = 1 - (1 - u) * (1 - u);
        bitePelvisDip = -0.04 * (1 - snap * 0.4);
        biteSpine2Pitch = 0.24 * snap;
        biteChestPitch = THREE.MathUtils.lerp(-0.14, 0.34, snap);
        biteNeck1Pitch = THREE.MathUtils.lerp(-0.24, 0.38, snap);
        biteNeck2Pitch = THREE.MathUtils.lerp(-0.22, 0.34, snap);
        biteHeadPitch = THREE.MathUtils.lerp(-0.12, -0.1, snap);
        // Slam jaw violently shut from +0.51 -> -0.34 in ~0.055s
        biteJawOverride = THREE.MathUtils.lerp(-0.34 + 0.85, -0.34, snap);
      } else {
        // Phase 3 (0.17-0.36s): Fierce side-to-side head shake + tail counter-whip & smooth recovery
        const r = Math.min(1, (bt - 0.17) / 0.19);
        const decay = Math.pow(1 - r, 1.35);
        bitePelvisDip = -0.024 * decay;
        biteSpine2Pitch = 0.24 * decay;
        biteChestPitch = 0.34 * decay;
        biteNeck1Pitch = 0.38 * decay;
        biteNeck2Pitch = 0.34 * decay;
        biteHeadPitch = -0.1 * decay;
        biteJawOverride = -0.34;
        biteShakeYaw = Math.sin(r * Math.PI * 3.0) * (1 - r) * 0.34;
        biteTailWhip = -Math.sin(r * Math.PI * 2.5) * (1 - r);
      }
    }
    const upperBiteBlend = state.biteActive ? fastBlend : bendPoseBlend;

    if (state.action === 'leap_charge') {
      // Hold SPACE Meteor Charge: crouched low predator coil + intense muscular tremor once >= 0.95!
      const c = state.slamCharge;
      const ready = c >= 0.95;
      const tremor = ready ? Math.sin(elapsed * 60) * 0.045 : c * Math.sin(elapsed * 28) * 0.012;
      const tremorYaw = ready ? Math.cos(elapsed * 53) * 0.035 : 0;
      const crouch = 0.25 + c * 0.75;

      this.setPelvisOffset(Math.max(-0.115, -0.11 * crouch + this.stompDrop * 0.1), blend);
      this.setBonePose('pelvis', 0.16 * crouch, 0, tremor * 0.5 + this.stompRoll * 0.12, blend);
      this.setBonePose('spine.01', 0.2 * crouch + tremor * 0.4, 0.14 * this.frontTurnBend, 0, bendPoseBlend);
      this.setBonePose('spine.02', 0.24 * crouch + tremor * 0.5, 0.16 * this.frontTurnBend, 0, bendPoseBlend);
      this.setBonePose('chest', 0.28 * crouch + tremor * 0.7, 0.18 * this.frontTurnBend + tremorYaw, 0, bendPoseBlend);
      this.setBonePose('neck.01', 0.2 * crouch + tremor, 0.22 * this.frontTurnBend - tremorYaw, 0, bendPoseBlend);
      this.setBonePose('neck.02', 0.1 * crouch + tremor, 0.22 * this.frontTurnBend + tremorYaw, 0, bendPoseBlend);
      this.setBonePose('head', -0.26 * crouch + tremor * 1.2, 0.24 * this.frontTurnBend + tremorYaw, 0, bendPoseBlend);
      this.setBonePose('jaw', -0.34 + (ready ? 0.22 + Math.sin(elapsed * 42) * 0.04 : 0.1 * c), 0, 0, fastBlend);

      for (const side of ['L', 'R'] as const) {
        this.setBonePose(`upper_arm.${side}`, -0.36 * crouch, 0, 0, blend);
        this.setBonePose(`forearm.${side}`, 0.3 * crouch, 0, 0, blend);
      }
    } else if (isWingSkid) {
      // Phase 3 Blazing Braking Skid: pelvis dipped low, torso & head leaned sharply back against momentum,
      // jaws snarling open, arms flared to brace, before snapping cleanly upright!
      const p = THREE.MathUtils.clamp(state.actionTimer / Math.max(0.01, state.actionDuration), 0, 1);
      const brace = Math.pow(Math.max(0, 1 - p), 1.25);
      const recoilBoost = state.wingSkidBlocked ? 1.25 : 1.0;
      const slideRumble = Math.sin(elapsed * 48) * 0.025 * brace;

      this.setPelvisOffset(Math.max(-0.115, -0.11 * brace), fastBlend);
      this.setBonePose('pelvis', -0.18 * brace * recoilBoost, 0, slideRumble, fastBlend);
      this.setBonePose('spine.01', -0.15 * brace * recoilBoost, 0.12 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('spine.02', -0.18 * brace * recoilBoost, 0.14 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('chest', -0.22 * brace * recoilBoost, 0.16 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('neck.01', -0.16 * brace, 0.18 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('neck.02', -0.1 * brace, 0.18 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('head', 0.14 * brace, 0.2 * this.frontTurnBend, 0, fastBlend);
      // Fierce braking snarl snapping shut as T-Rex settles upright
      this.setBonePose('jaw', -0.34 + 0.44 * brace + Math.sin(elapsed * 32) * 0.03 * brace, 0, 0, fastBlend);

      for (const side of ['L', 'R'] as const) {
        this.setBonePose(`upper_arm.${side}`, -0.45 * brace, 0, 0, fastBlend);
        this.setBonePose(`forearm.${side}`, 0.35 * brace, 0, 0, fastBlend);
      }
    } else if (state.action === 'leap_recover' && state.slamStage === 2) {
      // Stage 2 Phase 6 (~0.42s): Rise from crouch -> triumphant Predator Roar Finisher (jaw open ~0.8 rad + tail whip!)
      const p = THREE.MathUtils.clamp(state.actionTimer / Math.max(0.01, state.actionDuration), 0, 1);
      const crouch = Math.pow(Math.max(0, 1 - p / 0.24), 1.5);
      const roarUp = THREE.MathUtils.clamp((p - 0.1) / 0.16, 0, 1);
      const roarDown = p > 0.68 ? Math.max(0, 1 - (p - 0.68) / 0.32) : 1.0;
      const roar = roarUp * roarDown;
      const roarTremor = roar * Math.sin(elapsed * 52) * 0.032;
      const roarYaw = roar * Math.sin(elapsed * 18) * 0.12;

      this.setPelvisOffset(-0.115 * crouch + 0.025 * roar, fastBlend);
      this.setBonePose('pelvis', 0.22 * crouch - 0.06 * roar, roarYaw * 0.25, 0, fastBlend);
      this.setBonePose('spine.01', 0.24 * crouch - 0.1 * roar, roarYaw * 0.3, 0, fastBlend);
      this.setBonePose('spine.02', 0.22 * crouch - 0.14 * roar, roarYaw * 0.35, 0, fastBlend);
      this.setBonePose('chest', 0.26 * crouch - 0.2 * roar + roarTremor, roarYaw * 0.4, 0, fastBlend);
      this.setBonePose('neck.01', 0.22 * crouch - 0.24 * roar + roarTremor, roarYaw * 0.5, 0, fastBlend);
      this.setBonePose('neck.02', 0.12 * crouch - 0.22 * roar - roarTremor, roarYaw * 0.55, 0, fastBlend);
      this.setBonePose('head', -0.24 * crouch - 0.26 * roar + roarTremor * 1.2, roarYaw * 0.6, 0, fastBlend);
      // Snap jaw wide open (~0.8 rad from -0.34 rest -> +0.46) during triumphant roar!
      this.setBonePose('jaw', -0.34 + 0.8 * roar + roarTremor * 1.3, 0, 0, fastBlend);

      for (const side of ['L', 'R'] as const) {
        this.setBonePose(`upper_arm.${side}`, -0.32 * crouch + 0.28 * roar, 0, 0, fastBlend);
        this.setBonePose(`forearm.${side}`, 0.26 * crouch - 0.22 * roar, 0, 0, fastBlend);
      }
    } else if (state.action === 'leap_recover') {
      // Phase 6 (0.78s - 0.98s): Reform up out of low crouched landing pose (pelvis dipped, head low, jaw snapping shut)
      const p = THREE.MathUtils.clamp(state.actionTimer / Math.max(0.01, state.actionDuration), 0, 1);
      const crouch = Math.pow(Math.max(0, 1 - p), 1.45);
      // Jaw starts open right as T-Rex emerges, then snaps sharply shut across p = 0 -> 0.38
      const jawSnapT = THREE.MathUtils.clamp(p / 0.38, 0, 1);
      const jawAngle = THREE.MathUtils.lerp(0.28, -0.34, jawSnapT * jawSnapT);

      // Keep pelvis dip clamped within healthy Leg R IK margin (-0.115) while visual pivot scale handles deep squash
      this.setPelvisOffset(-0.115 * crouch + this.stompDrop * 0.06, fastBlend);
      this.setBonePose('pelvis', 0.24 * crouch, 0, inwardBankRoll * 0.4, fastBlend);
      this.setBonePose('spine.01', 0.28 * crouch, 0.19 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('spine.02', 0.26 * crouch, 0.22 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('chest', 0.3 * crouch, 0.24 * 0.55 * this.frontTurnBend, inwardBankRoll * 0.2, fastBlend);
      this.setBonePose('neck.01', 0.24 * crouch, 0.26 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('neck.02', 0.14 * crouch, 0.26 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('head', -0.28 * crouch, 0.25 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('jaw', jawAngle, 0, 0, fastBlend);

      for (const side of ['L', 'R'] as const) {
        this.setBonePose(`upper_arm.${side}`, -0.34 * crouch, 0, 0, fastBlend);
        this.setBonePose(`forearm.${side}`, 0.28 * crouch, 0, 0, fastBlend);
      }
    } else if (state.action === 'slash') {
      // Smoke Slash: anticipation pull-back -> aggressive neck/head lunge + jaw snap
      const p = state.actionTimer / Math.max(0.01, state.actionDuration);
      let lunge = 0;
      let yawSweep = 0;
      let jawOpen = -0.34;
      if (p < 0.2) {
        const k = p / 0.2;
        lunge = -0.45 * k;
        yawSweep = -0.26 * k;
        jawOpen = -0.3 + k * 0.28;
      } else if (p < 0.62) {
        const k = Math.sin(((p - 0.2) / 0.42) * Math.PI);
        lunge = 0.32 + k * 1.0;
        yawSweep = 0.28 * k;
        jawOpen = -0.26 + 0.48 * Math.max(0.55, k) + Math.sin(elapsed * 28) * 0.04;
      } else {
        const k = (p - 0.62) / 0.38;
        lunge = 0.32 * (1 - k);
        yawSweep = 0.12 * (1 - k);
        jawOpen = 0.06 * (1 - k) - 0.33 * k;
      }

      this.setPelvisOffset(-0.04 * Math.max(0, lunge) + this.stompDrop * 0.06, fastBlend);
      this.setBonePose('pelvis', 0.08 * lunge, yawSweep * 0.35, 0, fastBlend);
      this.setBonePose('spine.01', 0.16 * lunge, yawSweep * 0.32 + 0.19 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('spine.02', 0.2 * lunge, yawSweep * 0.42 + 0.22 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('chest', 0.24 * lunge, yawSweep * 0.52 + 0.24 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('neck.01', 0.2 * lunge, yawSweep * 0.42 + 0.26 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('neck.02', 0.1 * lunge, yawSweep * 0.3 + 0.26 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('head', -0.22 * lunge, yawSweep * 0.28 + 0.25 * 0.55 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('jaw', jawOpen, 0, 0, fastBlend);

      for (const side of ['L', 'R'] as const) {
        this.setBonePose(`upper_arm.${side}`, -0.5 * Math.max(0.2, lunge), 0, 0, fastBlend);
        this.setBonePose(`forearm.${side}`, 0.28, 0, 0, fastBlend);
      }
    } else if (state.action === 'breath_charge') {
      // Deep predator inhale anticipation: pull back/up, pry jaw open, braced crouch
      const c = state.breathCharge;
      const tremor = c >= 0.95 ? Math.sin(elapsed * 54) * 0.032 : 0;
      const tremorYaw = c >= 0.95 ? Math.cos(elapsed * 47) * 0.025 : 0;
      this.setPelvisOffset(Math.max(-0.115, -0.055 * c + this.stompDrop * 0.14), blend);
      this.setBonePose('pelvis', 0.05 * c, 0, this.stompRoll * 0.16, blend);
      this.setBonePose('spine.01', -0.1 * c, 0.15 * this.frontTurnBend, 0, bendPoseBlend);
      this.setBonePose('spine.02', -0.13 * c, 0.18 * this.frontTurnBend, 0, bendPoseBlend);
      this.setBonePose('chest', -0.16 * c, 0.2 * this.frontTurnBend, inwardBankRoll * 0.25, bendPoseBlend);
      this.setBonePose('neck.01', -0.2 * c + tremor, 0.24 * this.frontTurnBend + tremorYaw, 0, bendPoseBlend);
      this.setBonePose('neck.02', -0.18 * c + tremor * 1.1, 0.24 * this.frontTurnBend - tremorYaw, 0, bendPoseBlend);
      this.setBonePose('head', -0.12 * c + tremor * 1.2, 0.25 * this.frontTurnBend + tremorYaw, 0, bendPoseBlend);
      // Pry jaw open from 0.25 rad to 0.55 rad relative to calibrated -0.34 closed rest
      this.setBonePose('jaw', -0.34 + 0.25 + 0.3 * c + tremor * 1.4, 0, 0, fastBlend);

      for (const side of ['L', 'R'] as const) {
        this.setBonePose(`upper_arm.${side}`, -0.22 * c, 0, 0, blend);
        this.setBonePose(`forearm.${side}`, 0.2 * c, 0, 0, blend);
      }
    } else if (state.action === 'breath_fire') {
      // Violent forward neck/head thrust, chest recoil, jaw snapped wide open (~0.75 rad)
      const p = Math.min(1, state.actionTimer / Math.max(0.01, state.actionDuration));
      const power = Math.max(0.25, state.breathPower);
      const thrust = p < 0.12 ? p / 0.12 : p > 0.84 ? (1 - p) / 0.16 : 1.0;
      const jit = Math.sin(elapsed * 46) * 0.028 * thrust * power;

      this.setPelvisOffset(Math.max(-0.115, -0.068 * thrust), fastBlend);
      this.setBonePose('pelvis', 0.07 * thrust, 0, Math.sin(elapsed * 22) * 0.022 * thrust, fastBlend);
      this.setBonePose('spine.01', -0.04 * thrust, 0.14 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('spine.02', -0.07 * thrust, 0.16 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('chest', -0.1 * thrust, 0.18 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('neck.01', 0.26 * thrust + jit, 0.22 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('neck.02', 0.22 * thrust - jit, 0.22 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose('head', -0.16 * thrust + jit * 1.2, 0.24 * this.frontTurnBend, 0, fastBlend);
      this.setBonePose(
        'jaw',
        -0.34 + (0.64 + 0.12 * power) * thrust + Math.sin(elapsed * 38) * 0.04,
        0,
        0,
        fastBlend,
      );

      for (const side of ['L', 'R'] as const) {
        this.setBonePose(`upper_arm.${side}`, 0.32 * thrust, 0, 0, fastBlend);
        this.setBonePose(`forearm.${side}`, -0.25 * thrust, 0, 0, fastBlend);
      }
    } else {
      // Distinct Heavy Walk (proud upright stalk, broad sway) vs Heavy Run (lower aggressive charge)
      // Clamped >= -0.115 raw model units so Leg R (|L1-L2|=0.844) IK never folds
      const pelvisDrop = Math.max(
        -0.115,
        -0.008 * moveBlend -
          0.028 * runBlend -
          Math.min(0.024, footSpread * 0.007) +
          avgFootLift * 0.022 +
          this.stompDrop * 0.21 +
          breath * 0.012 * (1 - moveBlend * 0.55) +
          bitePelvisDip,
      );

      const pelvisRoll =
        weightShift * 0.085 * moveBlend * (1 - runBlend * 0.45) +
        this.stompRoll * 0.22 +
        inwardBankRoll * 0.65 +
        Math.sin(elapsed * 1.1) * 0.025 * (1 - moveBlend);
      const pelvisYaw =
        ((leftFwd - rightFwd) * (0.058 * moveBlend * (1 - runBlend * 0.28)) +
          Math.sin(elapsed * 1.05) * 0.03 * (1 - moveBlend)) *
        strideYawScale;
      activePelvisYaw = pelvisYaw;
      const pelvisPitch =
        0.015 + 0.02 * moveBlend + 0.055 * runBlend - this.stompDrop * 0.14;

      this.setPelvisOffset(pelvisDrop, state.biteActive ? fastBlend : blend);
      this.setBonePose('pelvis', pelvisPitch, pelvisYaw, pelvisRoll, blend);

      // Walk: proud back + strong delayed stomp nod | Run: lower forward predator charge + sharper jolt
      // Front chain yaw bends bold & smooth INTO the turn (+ sign with frontTurnBend) for a clear ARK C-curve
      const walkPitchBase = moveBlend * (1 - runBlend);
      const spineLag = -this.chestLag;
      this.setBonePose(
        'spine.01',
        0.015 * walkPitchBase + 0.05 * runBlend + spineLag * THREE.MathUtils.lerp(0.2, 0.26, runBlend) + breath * 0.03,
        0.19 * this.frontTurnBend - pelvisYaw * 0.28,
        -pelvisRoll * 0.12 * runBlend,
        upperBiteBlend,
      );
      this.setBonePose(
        'spine.02',
        0.02 * walkPitchBase + 0.065 * runBlend + spineLag * THREE.MathUtils.lerp(0.24, 0.26, runBlend) + breath * 0.045 + biteSpine2Pitch,
        0.22 * this.frontTurnBend - pelvisYaw * 0.3 + biteShakeYaw * 0.22,
        -pelvisRoll * 0.15 * runBlend,
        upperBiteBlend,
      );
      this.setBonePose(
        'chest',
        0.025 * walkPitchBase + 0.085 * runBlend + spineLag * THREE.MathUtils.lerp(0.28, 0.26, runBlend) + breath * 0.06 + biteChestPitch,
        0.24 * this.frontTurnBend - pelvisYaw * 0.3 + biteShakeYaw * 0.42,
        inwardBankRoll * 0.35,
        upperBiteBlend,
      );

      // Head: leads INTO the turn with subtle scanning sway & heavy delayed stomp nod (+ bite chomp overlay)
      this.setBonePose(
        'neck.01',
        0.01 * walkPitchBase + 0.04 * runBlend + spineLag * 0.28 + breath * 0.025 + biteNeck1Pitch,
        0.26 * this.frontTurnBend + Math.sin(elapsed * 1.2) * 0.045 * (1 - runBlend * 0.8) * strideYawScale + biteShakeYaw * 0.52,
        -pelvisRoll * 0.35,
        upperBiteBlend,
      );
      this.setBonePose(
        'neck.02',
        -0.02 * walkPitchBase - 0.05 * runBlend - spineLag * 0.14 + breath * 0.018 + biteNeck2Pitch,
        0.26 * this.frontTurnBend - pelvisYaw * 0.18 + biteShakeYaw * 0.85,
        -pelvisRoll * 0.25,
        upperBiteBlend,
      );
      this.setBonePose(
        'head',
        -0.05 * walkPitchBase - 0.15 * runBlend - spineLag * 0.24 - breath * 0.022 + biteHeadPitch,
        0.25 * this.frontTurnBend - pelvisYaw * 0.25 + Math.sin(elapsed * 1.15 - 0.4) * 0.045 * (1 - runBlend * 0.85) * strideYawScale + biteShakeYaw,
        -pelvisRoll * 0.72,
        upperBiteBlend,
      );
      const idleBreathJaw = Math.max(0, Math.sin(elapsed * 1.6)) * 0.055 * (1 - moveBlend);
      const stompClack = Math.max(0, spineLag) * 0.12;
      this.setBonePose(
        'jaw',
        biteJawOverride !== null
          ? biteJawOverride
          : -0.34 + 0.04 * runBlend + idleBreathJaw + stompClack,
        0,
        0,
        state.biteActive ? fastBlend : blend,
      );

      // Tiny arms drop & follow-through heavily on every stomp impact
      const armBob = Math.max(0, spineLag) * 0.85;
      this.setBonePose('upper_arm.L', -0.06 * runBlend + armBob + Math.sin(elapsed * 2.4) * 0.06, 0, 0, blend);
      this.setBonePose('upper_arm.R', -0.06 * runBlend + armBob + Math.sin(elapsed * 2.4 + 1.0) * 0.06, 0, 0, blend);
      this.setBonePose('forearm.L', -0.1 * runBlend + armBob * 0.45 + Math.sin(elapsed * 2.4) * 0.05, 0, 0, blend);
      this.setBonePose('forearm.R', -0.1 * runBlend + armBob * 0.45 + Math.sin(elapsed * 2.4 + 0.8) * 0.05, 0, 0, blend);
    }

    // Rear tail chain (tail.01–tail.05): OPPOSITE (-) yaw sign forms a bold continuous concave C-curve
    // trailing along the turn arc, layered cleanly over organic phase-lagged walk/run/idle swish
    const tailNames = ['tail.01', 'tail.02', 'tail.03', 'tail.04', 'tail.05'] as const;
    const tailTurnCoeffs = [-0.24, -0.26, -0.28, -0.28, -0.28] as const;
    const tailBlend =
      state.action === 'leap_recover' ||
      state.action === 'slash' ||
      state.action === 'breath_fire'
        ? fastBlend
        : bendPoseBlend;
    for (let i = 0; i < 5; i++) {
      let swish: number;
      let tailPitch: number;
      if (state.action === 'breath_fire') {
        // Stiff braced counterweight tail with recoil flutter
        swish = Math.sin(elapsed * 24 - i * 0.6) * (0.02 + i * 0.008);
        tailPitch = -0.04;
      } else {
        const idleSwish = Math.sin(elapsed * 1.45 - i * 0.55) * (0.045 + i * 0.028);
        const walkSwish =
          -activePelvisYaw * (0.45 - i * 0.06) +
          Math.sin(elapsed * 3.1 - i * 0.55) * (0.05 + i * 0.032);
        const runSwish = Math.sin(elapsed * 6.8 - i * 0.6) * (0.035 + i * 0.024);
        const locoSwish = THREE.MathUtils.lerp(walkSwish, runSwish, runBlend);
        swish = THREE.MathUtils.lerp(idleSwish, locoSwish, moveBlend) * strideYawScale;
        if (state.action === 'leap_recover' && state.slamStage === 2) {
          // Dramatic triumphant tail whip during Stage 2 Predator Roar Finisher!
          const rp = THREE.MathUtils.clamp(state.actionTimer / Math.max(0.01, state.actionDuration), 0, 1);
          swish = Math.sin(rp * Math.PI * 3.0 - i * 0.55) * (1 - rp * 0.45) * (0.22 + i * 0.06);
        } else if (isWingSkid) {
          // Sharp counterbalance tail whip during Phase 3 braking skid!
          const sp = THREE.MathUtils.clamp(state.actionTimer / Math.max(0.01, state.actionDuration), 0, 1);
          swish = Math.sin(sp * Math.PI * 2.6 - i * 0.5) * (1 - sp * 0.5) * (0.26 + i * 0.07);
        } else if (state.action === 'leap_charge') {
          const c = state.slamCharge;
          swish = Math.sin(elapsed * (c >= 0.95 ? 36 : 8) - i * 0.6) * (0.04 + c * 0.05);
        } else if (state.action === 'leap_recover' || state.action === 'slash') {
          swish *= 0.35;
        } else if (state.action === 'breath_charge') {
          swish *= 0.35;
          if (state.breathCharge >= 0.95) {
            swish += Math.sin(elapsed * 44 + i * 0.9) * 0.02;
          }
        }
        tailPitch =
          this.chestLag * (0.06 + i * 0.028) -
          0.02 * runBlend +
          (state.action === 'leap_recover' ? -0.08 : 0);
      }
      const tailTurnYaw = tailTurnCoeffs[i] * this.tailTurnBend[i];
      const biteCounterWhip =
        biteTailWhip !== 0
          ? biteTailWhip * Math.cos(i * 0.42) * (0.14 + i * 0.04)
          : 0;
      this.setBonePose(tailNames[i], tailPitch, tailTurnYaw + swish + biteCounterWhip, 0, tailBlend);
    }

    // Update world matrices so hip positions reflect final pelvis pitch/roll/drop BEFORE Leg IK
    this.root.updateMatrixWorld(true);

    // Solve 3-joint digitigrade IK for both legs to lock onto world-space foot targets!
    if (this.legL) this.solveDigitigradeLegIK(this.legL, this.leftFoot, state);
    if (this.legR) this.solveDigitigradeLegIK(this.legR, this.rightFoot, state);

    // Final world-matrix update after turn bend + IK so smoke anchors follow the exact bent curve
    this.root.updateMatrixWorld(true);
  }

  public dispose(): void {
    this.disposed = true;
    this.mouthAnchor = null;
    this.headEyeHolders.length = 0;
    this.skinnedSmoke.material.dispose();
    this.eyeMat.dispose();
    this.eyeCoreMat.dispose();
    this.eyeGeo.dispose();
    if (this.gltfScene) {
      this.gltfScene.parent?.remove(this.gltfScene);
      this.gltfScene = null;
    }
  }
}
