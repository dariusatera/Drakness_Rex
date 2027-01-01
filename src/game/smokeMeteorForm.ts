import * as THREE from 'three';
import {
  BlazingEyeTrailUniforms,
  BlazingEyeUniforms,
  BlazingFireUniforms,
  BlazingSmokeCloudUniforms,
  createBlazingCoreFireMaterial,
  createBlazingEyeMaterial,
  createBlazingEyeTrailMaterial,
  createBlazingSmokeCloudMaterial,
  createMeteorSmokeRibbonMaterial,
  createPixelShadowBlobTexture,
  createTargetReticleMaterial,
  MeteorRibbonUniforms,
  TargetReticleUniforms,
} from './shaders';
import {
  BEAST_LEAP_HEIGHT,
  BEAST_LEAP_SLAM_DURATION,
  BEAST_LEAP_STAGE2_HEIGHT,
  BeastState,
  METEOR_ASCENT_END,
  METEOR_MELT_END,
} from './types';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const ISO_CAM_DIR = new THREE.Vector3(1, 1, 1).normalize();
const TRAIL_SEGMENTS = 24;
const TRAIL_RADIAL = 10;
const HISTORY_CAPACITY = 40;
const EYE_TRAIL_SEGMENTS = 18;
const EYE_HISTORY_CAPACITY = 26;
const LAUNCH_PUFF_COUNT = 6;
const IMPACT_WAVE_PLUME_COUNT = 28;
const IMPACT_ROLL_CLOUD_COUNT = 20;
const IMPACT_BILLOW_TOTAL = IMPACT_WAVE_PLUME_COUNT + IMPACT_ROLL_CLOUD_COUNT;
const IMPACT_HEAT_GROUPS = 4;
const AFTERSHOCK_PLUME_COUNT = 32;
const ARC_BEAD_COUNT = 18;

const _arcMat4 = new THREE.Matrix4();
const _arcPos = new THREE.Vector3();
const _arcQuat = new THREE.Quaternion();
const _arcScale = new THREE.Vector3();
const _arcEuler = new THREE.Euler();

const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vEyeL = new THREE.Vector3();
const _vEyeR = new THREE.Vector3();
const _vEyeSide = new THREE.Vector3();
const _vEyeTan = new THREE.Vector3();
const _vEyeCenter = new THREE.Vector3();
const _vHoriz = new THREE.Vector3();
const _vAxisX = new THREE.Vector3();
const _vAxisY = new THREE.Vector3();
const _vAxisZ = new THREE.Vector3();
const _vTan = new THREE.Vector3();
const _vNextTan = new THREE.Vector3();
const _vNorm = new THREE.Vector3();
const _vBinorm = new THREE.Vector3();
const _vRotAxis = new THREE.Vector3();
const _vRingPos = new THREE.Vector3();
const _vApex = new THREE.Vector3();
const _vSkyTop = new THREE.Vector3();
const _vPlungeDir = new THREE.Vector3();
const _mBasis = new THREE.Matrix4();
const _qTransport = new THREE.Quaternion();

/**
 * Builds a smooth-shaded, organically tapered beast-snout / arrowhead smoke volume
 * (ZERO sharp rock facets, ZERO round ball look!). Local +Z tapers cleanly to a fierce
 * pointed dark smoke snout tip; cheeks/brow broaden smoothly behind it for the V-eyes.
 */
function buildSmoothSmokeSnoutGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1.0, 18, 14);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    if (z > 0) {
      // Streamlined pointed dark beast snout extending forward along +Z
      const t = z; // 0 -> 1
      const taper = Math.pow(1 - t * 0.72, 0.85);
      x *= 1.18 * taper;
      // Subtle predator brow arch above snout
      const browArch = Math.sin(t * Math.PI) * 0.16;
      y = y * (0.92 * taper) + browArch * (y > 0 ? 1 : 0.25);
      z = t * 2.05;
    } else {
      // Broad muscular cranium/shoulders tapering organically into the swept smoke mane
      const t = -z; // 0 -> 1
      const broad = 1.18 * (1 - t * 0.22);
      x *= broad;
      y *= 0.98 * (1 - t * 0.12);
      z = -t * 1.45;
    }

    pos.setXYZ(i, x, y, z);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth, curved, tapering 3D smoke-plume / brush-stroke tongue volume
 * (smooth vertex normals, ZERO hard polygonal crystal edges!).
 * Rooted thick & rounded near local z = 0, sweeping organically backward along -Z
 * with a gentle upward curl and tapering cleanly to a soft wispy smoke tip.
 */
function buildSmoothSmokePlumeGeometry(
  length = 2.9,
  baseRadiusX = 0.62,
  baseRadiusY = 0.48,
  curlY = 0.55,
): THREE.BufferGeometry {
  const segs = 12;
  const radial = 10;
  const ringCount = segs + 1;
  const vertPerRing = radial + 1;
  const vertCount = ringCount * vertPerRing;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let s = 0; s < ringCount; s++) {
    const t = s / segs; // 0 = thick rounded root, 1 = wispy tapered tip
    const z = -t * length;
    const cy = Math.pow(t, 1.55) * curlY;
    // Smooth teardrop envelope: rounded cap at root, full mid-plume, soft tapered tail tip
    const rootRound = s === 0 ? 0.04 : Math.sin(Math.min(1, t * 5.2) * Math.PI * 0.5);
    const tailTaper = Math.pow(Math.max(0.02, 1 - t), 0.78);
    const billow = 1 + Math.sin(t * Math.PI * 2.2) * 0.12;
    const rx = baseRadiusX * rootRound * tailTaper * billow;
    const ry = baseRadiusY * rootRound * tailTaper * billow;

    for (let r = 0; r < vertPerRing; r++) {
      const u = r / radial;
      const theta = u * Math.PI * 2;
      const idx = s * vertPerRing + r;
      positions[idx * 3] = Math.cos(theta) * rx;
      positions[idx * 3 + 1] = cy + Math.sin(theta) * ry;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = t;
    }
  }

  for (let s = 0; s < segs; s++) {
    for (let r = 0; r < radial; r++) {
      const a = s * vertPerRing + r;
      const b = (s + 1) * vertPerRing + r;
      const c = (s + 1) * vertPerRing + (r + 1);
      const d = s * vertPerRing + (r + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds fierce, curved angular glowing golden-yellow predator eyes (#ffd93b / #fff3b0)
 * matching the expressive glowing slanted gaze in the reference frames.
 */
function buildMeteorEyeGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.46, 0.16);
  shape.lineTo(0.48, -0.09);
  shape.lineTo(0.16, -0.25);
  shape.lineTo(-0.36, -0.05);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.15,
    bevelEnabled: false,
  });
  geo.center();
  return geo;
}

/**
 * Builds a compact pale-yellow/white starburst glint disc for the brief crater core flash on impact.
 */
function buildCoreGlintGeometry(innerR: number, outerR: number, spikes = 8): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const total = spikes * 2;
  for (let i = 0; i < total; i++) {
    const ang = (i / total) * Math.PI * 2;
    const isOuter = i % 2 === 0;
    const r = isOuter ? outerR : innerR;
    const px = Math.cos(ang) * r;
    const py = Math.sin(ang) * r;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/**
 * Zero-allocation pre-allocated soft-edged dark smoke ribbon mesh whose rings & smooth normals
 * update in-place every frame from a 3D spine path using twist-free parallel transport frames.
 * Fresnel-FBM silhouette `discard` shreds outer borders into soft, boiling pixel-art smoke wisps
 * so it NEVER reads as a stiff geometric pipe.
 */
class DynamicSmokeRibbon {
  public readonly mesh: THREE.Mesh;
  public readonly uniforms: MeteorRibbonUniforms;
  public readonly geometry: THREE.BufferGeometry;

  private readonly segments: number;
  private readonly radial: number;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly normAttr: THREE.BufferAttribute;
  private readonly spine: THREE.Vector3[] = [];
  private readonly radii: Float32Array;
  private readonly wavePhase: number;

  constructor(
    segments: number,
    radial: number,
    materialBundle: { material: THREE.Material; uniforms: MeteorRibbonUniforms },
    wavePhase = 0,
  ) {
    this.segments = segments;
    this.radial = radial;
    this.uniforms = materialBundle.uniforms;
    this.wavePhase = wavePhase;

    const ringCount = segments + 1;
    const vertPerRing = radial + 1;
    const vertCount = ringCount * vertPerRing;

    this.positions = new Float32Array(vertCount * 3);
    this.normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let s = 0; s < ringCount; s++) {
      const v = s / segments;
      this.spine.push(new THREE.Vector3());
      for (let r = 0; r < vertPerRing; r++) {
        const u = r / radial;
        const idx = (s * vertPerRing + r) * 2;
        uvs[idx] = u;
        uvs[idx + 1] = v;
      }
    }

    for (let s = 0; s < segments; s++) {
      for (let r = 0; r < radial; r++) {
        const a = s * vertPerRing + r;
        const b = (s + 1) * vertPerRing + r;
        const c = (s + 1) * vertPerRing + (r + 1);
        const d = s * vertPerRing + (r + 1);
        indices.push(a, b, d);
        indices.push(b, c, d);
      }
    }

    this.radii = new Float32Array(ringCount);
    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.normAttr = new THREE.BufferAttribute(this.normals, 3);
    this.normAttr.setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('normal', this.normAttr);
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geometry.setIndex(indices);

    this.mesh = new THREE.Mesh(this.geometry, materialBundle.material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.visible = false;
  }

  public getSpinePoint(index: number): THREE.Vector3 {
    return this.spine[index];
  }

  public setRadius(index: number, r: number): void {
    this.radii[index] = r;
  }

  public getRingCount(): number {
    return this.segments + 1;
  }

  public rebuildMesh(elapsed: number, billowAmp = 0.24): void {
    const ringCount = this.segments + 1;
    const vertPerRing = this.radial + 1;

    _vTan.copy(this.spine[1]).sub(this.spine[0]);
    if (_vTan.lengthSq() < 1e-6) {
      _vTan.set(0, -1, 0);
    } else {
      _vTan.normalize();
    }

    if (Math.abs(_vTan.y) < 0.92) {
      _vNorm.crossVectors(_vTan, WORLD_UP).normalize();
    } else {
      _vNorm.set(1, 0, 0);
      _vNorm.addScaledVector(_vTan, -_vNorm.dot(_vTan)).normalize();
    }
    _vBinorm.crossVectors(_vTan, _vNorm).normalize();

    for (let s = 0; s < ringCount; s++) {
      if (s > 0) {
        if (s < ringCount - 1) {
          _vNextTan.copy(this.spine[s + 1]).sub(this.spine[s - 1]);
        } else {
          _vNextTan.copy(this.spine[s]).sub(this.spine[s - 1]);
        }
        if (_vNextTan.lengthSq() > 1e-6) {
          _vNextTan.normalize();
          const dot = THREE.MathUtils.clamp(_vTan.dot(_vNextTan), -1, 1);
          if (dot < 0.9999) {
            _vRotAxis.crossVectors(_vTan, _vNextTan);
            if (_vRotAxis.lengthSq() > 1e-8) {
              _vRotAxis.normalize();
              _qTransport.setFromAxisAngle(_vRotAxis, Math.acos(dot));
              _vNorm.applyQuaternion(_qTransport).normalize();
            }
          }
          _vTan.copy(_vNextTan);
          _vBinorm.crossVectors(_vTan, _vNorm).normalize();
        }
      }

      const center = this.spine[s];
      const baseR = this.radii[s];
      const v = s / this.segments;

      for (let r = 0; r < vertPerRing; r++) {
        const theta = (r / this.radial) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);

        const swell =
          1 +
          billowAmp *
            (Math.sin(theta * 2 + v * 9.0 - elapsed * 12.0 + this.wavePhase) * 0.65 +
              Math.cos(theta * 3 - v * 6.0 + elapsed * 8.5) * 0.35) *
            (0.45 + 0.55 * Math.sin(v * Math.PI));
        const rad = Math.max(0.02, baseR * swell);

        const nx = _vNorm.x * cosT + _vBinorm.x * sinT;
        const ny = _vNorm.y * cosT + _vBinorm.y * sinT;
        const nz = _vNorm.z * cosT + _vBinorm.z * sinT;

        const outIdx = (s * vertPerRing + r) * 3;
        this.positions[outIdx] = center.x + nx * rad;
        this.positions[outIdx + 1] = center.y + ny * rad;
        this.positions[outIdx + 2] = center.z + nz * rad;

        this.normals[outIdx] = nx;
        this.normals[outIdx + 1] = ny;
        this.normals[outIdx + 2] = nz;
      }
    }

    this.posAttr.needsUpdate = true;
    this.normAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/**
 * Zero-allocation camera-facing blazing golden eye-streak ribbon updated every frame from
 * each eye's live world-space position history buffer. Always stays face-on to the 2.5D
 * isometric camera across all 360° leap/turn/plunge directions.
 */
class DynamicEyeTrail {
  public readonly mesh: THREE.Mesh;
  public readonly uniforms: BlazingEyeTrailUniforms;
  public readonly geometry: THREE.BufferGeometry;

  private readonly segments: number;
  private readonly positions: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly history: THREE.Vector3[] = [];
  private readonly spine: THREE.Vector3[] = [];
  private historyCount = 0;
  private sampleTimer = 0;
  private readonly wavePhase: number;

  constructor(
    segments: number,
    materialBundle: { material: THREE.ShaderMaterial; uniforms: BlazingEyeTrailUniforms },
    wavePhase = 0,
  ) {
    this.segments = segments;
    this.uniforms = materialBundle.uniforms;
    this.wavePhase = wavePhase;

    for (let i = 0; i < EYE_HISTORY_CAPACITY; i++) {
      this.history.push(new THREE.Vector3());
    }

    const ringCount = segments + 1;
    const vertCount = ringCount * 2;
    this.positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const indices: number[] = [];

    for (let s = 0; s < ringCount; s++) {
      const v = s / segments;
      this.spine.push(new THREE.Vector3());
      const baseUv = s * 4;
      uvs[baseUv] = 0;
      uvs[baseUv + 1] = v;
      uvs[baseUv + 2] = 1;
      uvs[baseUv + 3] = v;
    }

    for (let s = 0; s < segments; s++) {
      const a = s * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geometry.setIndex(indices);

    this.mesh = new THREE.Mesh(this.geometry, materialBundle.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    this.mesh.visible = false;
  }

  public resetAt(pos: THREE.Vector3): void {
    this.historyCount = 1;
    this.sampleTimer = 0;
    this.history[0].copy(pos);
    this.mesh.visible = false;
  }

  public clear(): void {
    this.historyCount = 0;
    this.sampleTimer = 0;
    this.mesh.visible = false;
  }

  /**
   * Records a new live world-space eye point into the bounded sliding trail buffer,
   * while letting older points drift gently backward along `-driftDir` so the eye flame
   * keeps streaming smoothly even during Melt or Apex hover!
   */
  public recordAndRebuild(
    eyePos: THREE.Vector3,
    driftDir: THREE.Vector3,
    dt: number,
    elapsed: number,
    maxHistoryLen: number,
    headWidth: number,
    driftSpeed: number,
  ): void {
    // Gently stream older points backward + slightly upward like rising eye-flame wisps
    for (let i = 0; i < this.historyCount; i++) {
      const ageRatio = 1 - i / Math.max(1, this.historyCount);
      this.history[i].addScaledVector(driftDir, -driftSpeed * dt * (0.35 + ageRatio * 0.65));
      this.history[i].y += 1.45 * dt * ageRatio;
    }

    this.sampleTimer -= dt;
    if (this.historyCount === 0) {
      this.history[0].copy(eyePos);
      this.historyCount = 1;
    } else if (this.sampleTimer <= 0) {
      this.sampleTimer = 0.011;
      const cap = Math.min(EYE_HISTORY_CAPACITY, Math.max(4, maxHistoryLen));
      if (this.historyCount < cap) {
        this.history[this.historyCount].copy(eyePos);
        this.historyCount++;
      } else {
        for (let i = 0; i < cap - 1; i++) {
          this.history[i].copy(this.history[i + 1]);
        }
        this.history[cap - 1].copy(eyePos);
        this.historyCount = cap;
      }
    } else {
      this.history[this.historyCount - 1].copy(eyePos);
    }

    if (this.historyCount < 2) {
      this.mesh.visible = false;
      return;
    }

    this.mesh.visible = true;
    const rings = this.segments + 1;
    for (let s = 0; s < rings; s++) {
      const v = s / this.segments; // 0 = eye head, 1 = wispy tail
      const idxFloat = (1 - v) * (this.historyCount - 1);
      const i0 = Math.floor(idxFloat);
      const i1 = Math.min(this.historyCount - 1, i0 + 1);
      const frac = idxFloat - i0;
      this.spine[s].lerpVectors(this.history[i0], this.history[i1], frac);
    }

    this.buildQuadStrip(elapsed, headWidth);
  }

  /**
   * Keeps the frozen plunge trail gently drifting & whipping as it fades on impact.
   */
  public coastAndRebuild(dt: number, elapsed: number, headWidth: number): void {
    if (this.historyCount < 2) {
      this.mesh.visible = false;
      return;
    }
    const rings = this.segments + 1;
    for (let s = 0; s < rings; s++) {
      const v = s / this.segments;
      this.spine[s].y += (1.2 + v * 1.8) * dt;
    }
    this.buildQuadStrip(elapsed, headWidth);
  }

  private buildQuadStrip(elapsed: number, headWidth: number): void {
    const rings = this.segments + 1;
    for (let s = 0; s < rings; s++) {
      const v = s / this.segments;
      if (s === 0) {
        _vEyeTan.copy(this.spine[1]).sub(this.spine[0]);
      } else if (s === rings - 1) {
        _vEyeTan.copy(this.spine[s]).sub(this.spine[s - 1]);
      } else {
        _vEyeTan.copy(this.spine[s + 1]).sub(this.spine[s - 1]);
      }
      if (_vEyeTan.lengthSq() < 1e-6) {
        _vEyeTan.set(0, -1, 0);
      } else {
        _vEyeTan.normalize();
      }

      // Always perpendicular to the isometric camera view vector so trails NEVER turn edge-on!
      _vEyeSide.crossVectors(_vEyeTan, ISO_CAM_DIR);
      if (_vEyeSide.lengthSq() < 1e-6) {
        _vEyeSide.crossVectors(_vEyeTan, WORLD_UP);
      }
      if (_vEyeSide.lengthSq() < 1e-6) {
        _vEyeSide.set(1, 0, 0);
      } else {
        _vEyeSide.normalize();
      }

      // Organic dancing flame-whip oscillation along the trailing tail
      const wave = Math.sin(v * 11.5 - elapsed * 24.0 + this.wavePhase) * 0.14 * Math.pow(v, 0.7);
      const halfW = headWidth * (1 - v * 0.76) * (0.9 + 0.18 * Math.sin(v * 16.0 - elapsed * 28.0));

      // Nudge slightly toward camera (+ISO_CAM_DIR) so the blazing streak glides crisply over dark smoke
      _vEyeCenter
        .copy(this.spine[s])
        .addScaledVector(ISO_CAM_DIR, 0.18)
        .addScaledVector(_vEyeSide, wave);

      const baseIdx = s * 6;
      this.positions[baseIdx] = _vEyeCenter.x - _vEyeSide.x * halfW;
      this.positions[baseIdx + 1] = _vEyeCenter.y - _vEyeSide.y * halfW;
      this.positions[baseIdx + 2] = _vEyeCenter.z - _vEyeSide.z * halfW;

      this.positions[baseIdx + 3] = _vEyeCenter.x + _vEyeSide.x * halfW;
      this.positions[baseIdx + 4] = _vEyeCenter.y + _vEyeSide.y * halfW;
      this.positions[baseIdx + 5] = _vEyeCenter.z + _vEyeSide.z * halfW;
    }

    this.posAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

interface ManePlumeSlot {
  mesh: THREE.Mesh;
  // Base pose (Ascent feathered spear silhouette)
  ascentPos: THREE.Vector3;
  ascentRot: THREE.Euler;
  ascentScale: THREE.Vector3;
  // Apex pose (Wide flared coiled beast-head silhouette)
  apexPos: THREE.Vector3;
  apexRot: THREE.Euler;
  apexScale: THREE.Vector3;
  // Puddle pose (Phase 1 flat churning ground puddle)
  puddlePos: THREE.Vector3;
  puddleRot: THREE.Euler;
  puddleScale: THREE.Vector3;
  phase: number;
}

interface ImpactBillowSlot {
  active: boolean;
  mesh: THREE.Mesh;
  isPlume: boolean;
  groupIndex: number;
  angle: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  drag: number;
  buoyancy: number;
  startScale: number;
  peakScale: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  vRotX: number;
  vRotY: number;
  vRotZ: number;
  delay: number;
  maxAge: number;
}

export interface MeteorFlightTelemetry {
  active: boolean;
  stage2: boolean;
  airborne: boolean;
  melt: boolean;
  ascent: boolean;
  apex: boolean;
  diving: boolean;
  columnDissolving: boolean;
  columnErodeProgress: number;
}

/**
 * Dedicated `SmokeMeteorForm` rig/group active ONLY during Meteor Slam (`SPACE`).
 * Pure 3-tone matte dark charcoal-violet ink-smoke (`#120e1c / #28203d / #4e406b`)
 * with ONLY sharp glowing golden-yellow predator eyes (`#ffd93b / #fff3b0`) — ZERO orange fire,
 * ZERO hard obsidian rock/crystal facets, ZERO stiff cylinder pipes:
 * - Sculpted smooth curved dark smoke snout + 7 layered swept smoky mane plumes that morph
 *   between:
 *   1. Flat churning dark smoke puddle (0.00s - 0.14s)
 *   2. Sleek feathered launch spear + 3 smoky streamers (thick wavy primary column, slender
 *      lower secondary tendril, upper dorsal wisp) (0.14s - 0.42s)
 *   3. Huge pointed coiled dark-smoke beast-head pitching down-right with flared mane & glaring V-eyes (0.42s - 0.56s)
 *   4. Massive thick wavy dark-smoke diagonal dive column (0.56s - 0.72s)
 *   5. 360° rolling dark-smoke wave surge + top-to-bottom column erosion + brief pale-gold crater glint (0.72s+)
 */
export class SmokeMeteorForm {
  public readonly smokeMeteorGroup = new THREE.Group();

  // 1. Sculpted Smooth-Shaded Dark Smoke Beast Core (snout + 7 curved smoky mane plumes + Stage 2 inner fire)
  private readonly coreGroup = new THREE.Group();
  private readonly coreSmoke: { material: THREE.Material; uniforms: BlazingSmokeCloudUniforms };
  private readonly snoutMesh: THREE.Mesh;
  private readonly manePlumes: ManePlumeSlot[] = [];
  private readonly stage2InnerFireMesh: THREE.Mesh;
  private readonly stage2InnerFireUniforms: BlazingFireUniforms;

  // 1b. Dynamic Ground Target Reticle (active ONLY during Hold SPACE Meteor Charge)
  private readonly reticleMesh: THREE.Mesh;
  private readonly reticleUniforms: TargetReticleUniforms;
  private readonly arcBeadsMesh: THREE.InstancedMesh;
  private readonly arcBeadsMat: THREE.MeshBasicMaterial;
  private readonly targetSpireMesh: THREE.Mesh;
  private readonly targetSpireMat: THREE.MeshBasicMaterial;

  // 2. Blazing animated golden predator eyes (#fff9d1 / #ffd93b / #ff7a0f) + dynamic dual eye trails
  private readonly eyesGroup = new THREE.Group();
  private readonly eyeLHolder = new THREE.Group();
  private readonly eyeRHolder = new THREE.Group();
  private readonly eyeCornerWispL: THREE.Mesh;
  private readonly eyeCornerWispR: THREE.Mesh;
  private readonly eyeUniforms: BlazingEyeUniforms;
  private readonly eyeCornerUniforms: BlazingEyeTrailUniforms;
  private readonly eyeTrailL: DynamicEyeTrail;
  private readonly eyeTrailR: DynamicEyeTrail;
  private eyeTrailFadeActive = false;
  private eyeTrailFadeAge = 0;

  // 3. Soft-edged wavy dark smoke tendrils (Primary column + Lower secondary tendril + Upper dorsal wisp)
  private readonly primaryRibbon: DynamicSmokeRibbon;
  private readonly secondaryRibbon: DynamicSmokeRibbon;
  private readonly dorsalRibbon: DynamicSmokeRibbon;
  private readonly launchCloudGroup = new THREE.Group();
  private readonly launchCloudSmoke: { material: THREE.Material; uniforms: BlazingSmokeCloudUniforms };
  private readonly launchPuffs: Array<{ mesh: THREE.Mesh; baseX: number; baseY: number; baseZ: number; baseScale: number; phase: number }> = [];

  // 4. Dynamic ground shadow blob (y = 0.02)
  private readonly meteorShadow: THREE.Mesh;
  private readonly shadowTex: THREE.CanvasTexture;
  private readonly shadowMat: THREE.MeshBasicMaterial;

  // 5. Impact — Brief Pale-Gold Crater Glint + 28 Rolling Dark Smoke Wave Plumes & Billows
  private readonly impactGlintGroup = new THREE.Group();
  private readonly glintOuterMesh: THREE.Mesh;
  private readonly glintInnerMesh: THREE.Mesh;
  private readonly glintOuterMat: THREE.MeshBasicMaterial;
  private readonly glintInnerMat: THREE.MeshBasicMaterial;

  private readonly billowGroup = new THREE.Group();
  private readonly billowMaterials: Array<{ material: THREE.Material; uniforms: BlazingSmokeCloudUniforms }> = [];
  private readonly billowPool: ImpactBillowSlot[] = [];

  // 6. Stage 2 Wave 1 Blazing Ignition + Wave 2 Rolling Aftershock Ring (pooled, hidden in Stage 1)
  private readonly stage2Wave1Group = new THREE.Group();
  private readonly stage2Wave1RingMesh: THREE.Mesh;
  private readonly stage2Wave1RingUniforms: BlazingFireUniforms;
  private readonly stage2Wave1CoreMesh: THREE.Mesh;
  private readonly stage2Wave1CoreUniforms: BlazingFireUniforms;

  private readonly stage2Wave2Group = new THREE.Group();
  private readonly stage2Wave2RingMesh: THREE.Mesh;
  private readonly stage2Wave2RingUniforms: BlazingFireUniforms;
  private readonly aftershockMaterials: Array<{ material: THREE.Material; uniforms: BlazingSmokeCloudUniforms }> = [];
  private readonly aftershockPool: ImpactBillowSlot[] = [];
  private aftershockActive = false;
  private aftershockAge = 0;

  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  // Pre-allocated position history buffer (zero runtime allocations)
  private readonly history: THREE.Vector3[] = [];
  private historyCount = 0;
  private historySampleTimer = 0;

  // Live animation state
  private activeCast = false;
  private isStage2 = false;
  private impactIsStage2 = false;
  private impactRadiusMul = 1.0;
  private aftershockRadiusMul = 1.0;
  private currentPhase = 0;
  private launchX = 0;
  private launchZ = 0;
  private targetX = 0;
  private targetZ = 0;
  private launchFacing = 0;
  private launchCloudActive = false;
  private launchCloudAge = 0;

  private plungeInitialized = false;
  private impactActive = false;
  private impactAge = 0;
  private impactX = 0;
  private impactZ = 0;
  private columnErodeActive = false;
  private columnErodeAge = 0;
  private columnErodeProgress = 0;
  private readonly frozenColumnTop = new THREE.Vector3();
  private readonly frozenColumnBottom = new THREE.Vector3();

  private readonly lastCoreWorldPos = new THREE.Vector3();
  private readonly smoothedVelDir = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.smokeMeteorGroup.name = 'smokeMeteorGroup';
    this.smokeMeteorGroup.visible = false;

    for (let i = 0; i < HISTORY_CAPACITY; i++) {
      this.history.push(new THREE.Vector3());
    }

    // Smooth organic geometries (ZERO rock facets, ZERO sharp crystal spikes!)
    const snoutGeo = buildSmoothSmokeSnoutGeometry();
    const manePlumeGeo = buildSmoothSmokePlumeGeometry(2.95, 0.64, 0.48, 0.48);
    const wavePlumeGeo = buildSmoothSmokePlumeGeometry(2.65, 0.85, 0.62, 0.92);
    const smoothPuffGeo = new THREE.SphereGeometry(1.0, 14, 10);
    const eyeGeo = buildMeteorEyeGeometry();
    const glintOuterGeo = buildCoreGlintGeometry(0.95, 2.2, 8);
    const glintInnerGeo = buildCoreGlintGeometry(0.55, 1.35, 8);
    this.ownedGeometries.push(
      snoutGeo,
      manePlumeGeo,
      wavePlumeGeo,
      smoothPuffGeo,
      eyeGeo,
      glintOuterGeo,
      glintInnerGeo,
    );

    // -------------------------------------------------------------------------
    // 1. PURE DARK CHARCOAL-VIOLET SMOKE BEAST CORE (Snout + 7 Swept Smoke Plumes)
    // -------------------------------------------------------------------------
    this.coreSmoke = createBlazingSmokeCloudMaterial({
      displacement: 0.2,
      speed: 2.5,
      erosion: 0.05,
      heat: 0.0, // Pure dark charcoal-violet ink-smoke (ZERO orange!)
      silhouetteErode: 0.3,
      coreHex: '#120e1c',
      midHex: '#28203d',
      rimHex: '#4e406b',
    });
    this.ownedMaterials.push(this.coreSmoke.material);

    this.snoutMesh = new THREE.Mesh(snoutGeo, this.coreSmoke.material);
    this.snoutMesh.position.set(0, 0.04, 0.35);
    this.snoutMesh.frustumCulled = false;
    this.coreGroup.add(this.snoutMesh);

    // Stage 2 Blazing Inner Fire Core peeking through smoke crevices (hidden in Stage 1!)
    const innerFireGeo = new THREE.SphereGeometry(0.92, 12, 10);
    this.ownedGeometries.push(innerFireGeo);
    const innerFireBundle = createBlazingCoreFireMaterial(false);
    this.stage2InnerFireUniforms = innerFireBundle.uniforms;
    this.ownedMaterials.push(innerFireBundle.material);
    this.stage2InnerFireMesh = new THREE.Mesh(innerFireGeo, innerFireBundle.material);
    this.stage2InnerFireMesh.position.set(0, 0.06, 0.2);
    this.stage2InnerFireMesh.frustumCulled = false;
    this.stage2InnerFireMesh.visible = false;
    this.coreGroup.add(this.stage2InnerFireMesh);

    // Dynamic pixel-art Ground Target Reticle (active ONLY while Hold SPACE charging!)
    const reticleGeo = new THREE.PlaneGeometry(2.0, 2.0);
    reticleGeo.rotateX(-Math.PI / 2);
    this.ownedGeometries.push(reticleGeo);
    const reticleBundle = createTargetReticleMaterial();
    this.reticleUniforms = reticleBundle.uniforms;
    this.ownedMaterials.push(reticleBundle.material);
    this.reticleMesh = new THREE.Mesh(reticleGeo, reticleBundle.material);
    this.reticleMesh.position.set(0, 0.04, 0);
    this.reticleMesh.frustumCulled = false;
    this.reticleMesh.visible = false;
    this.smokeMeteorGroup.add(this.reticleMesh);

    // 3D parabolic jump-arc beads & vertical landing spire beacon (active ONLY while charging Meteor Slam)
    const arcBeadGeo = new THREE.OctahedronGeometry(0.24, 0);
    this.ownedGeometries.push(arcBeadGeo);
    this.arcBeadsMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(1.8, 1.45, 0.45),
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
      depthWrite: false,
    });
    this.ownedMaterials.push(this.arcBeadsMat);
    this.arcBeadsMesh = new THREE.InstancedMesh(arcBeadGeo, this.arcBeadsMat, ARC_BEAD_COUNT);
    this.arcBeadsMesh.frustumCulled = false;
    this.arcBeadsMesh.visible = false;
    this.arcBeadsMesh.renderOrder = 7;
    this.smokeMeteorGroup.add(this.arcBeadsMesh);

    const spireGeo = new THREE.CylinderGeometry(0.08, 0.34, 4.4, 8, 1, true);
    spireGeo.translate(0, 2.2, 0);
    this.ownedGeometries.push(spireGeo);
    this.targetSpireMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(1.7, 1.25, 0.35),
      transparent: true,
      opacity: 0.48,
      toneMapped: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ownedMaterials.push(this.targetSpireMat);
    this.targetSpireMesh = new THREE.Mesh(spireGeo, this.targetSpireMat);
    this.targetSpireMesh.frustumCulled = false;
    this.targetSpireMesh.visible = false;
    this.targetSpireMesh.renderOrder = 6;
    this.smokeMeteorGroup.add(this.targetSpireMesh);

    // 7 overlapping smooth curved smoke-tongue plumes sculpting the exact silhouette of
    // Ref Image 2 (feathered swept-back rocket) AND Ref Image 1 (wide flared beast-head crest)!
    const plumeConfigs: Array<{
      ascentPos: [number, number, number];
      ascentRot: [number, number, number];
      ascentScale: [number, number, number];
      apexPos: [number, number, number];
      apexRot: [number, number, number];
      apexScale: [number, number, number];
      puddlePos: [number, number, number];
      puddleRot: [number, number, number];
      puddleScale: [number, number, number];
    }> = [
      // 0: Tall curling dorsal crown crest (the prominent top-left curling horn in Ref Image 1!)
      {
        ascentPos: [0.0, 0.58, -0.3],
        ascentRot: [0.24, 0.0, 0.0],
        ascentScale: [1.12, 1.05, 1.25],
        apexPos: [0.0, 0.72, -0.2],
        apexRot: [0.58, 0.0, 0.0],
        apexScale: [1.35, 1.25, 1.48],
        puddlePos: [0.0, 0.12, -0.15],
        puddleRot: [0.08, 0.0, 0.0],
        puddleScale: [1.3, 0.45, 0.95],
      },
      // 1: Upper-left swept brow/mane feather
      {
        ascentPos: [0.68, 0.44, -0.32],
        ascentRot: [0.16, 0.24, -0.26],
        ascentScale: [0.95, 0.92, 1.18],
        apexPos: [0.92, 0.56, -0.28],
        apexRot: [0.34, 0.42, -0.45],
        apexScale: [1.22, 1.12, 1.28],
        puddlePos: [1.05, 0.08, 0.1],
        puddleRot: [0.0, 0.55, 0.0],
        puddleScale: [1.15, 0.42, 0.95],
      },
      // 2: Upper-right swept brow/mane feather
      {
        ascentPos: [-0.68, 0.44, -0.32],
        ascentRot: [0.16, -0.24, 0.26],
        ascentScale: [0.95, 0.92, 1.18],
        apexPos: [-0.92, 0.56, -0.28],
        apexRot: [0.34, -0.42, 0.45],
        apexScale: [1.22, 1.12, 1.28],
        puddlePos: [-1.05, 0.08, 0.1],
        puddleRot: [0.0, -0.55, 0.0],
        puddleScale: [1.15, 0.42, 0.95],
      },
      // 3: Broad mid-left layered shoulder smoke feather (key layered silhouette in Ref 2!)
      {
        ascentPos: [0.85, -0.05, -0.55],
        ascentRot: [-0.08, 0.28, -0.48],
        ascentScale: [1.02, 0.9, 1.32],
        apexPos: [1.08, 0.04, -0.42],
        apexRot: [0.04, 0.52, -0.62],
        apexScale: [1.28, 1.12, 1.35],
        puddlePos: [1.25, 0.04, -0.45],
        puddleRot: [0.0, 0.85, 0.0],
        puddleScale: [1.25, 0.4, 1.05],
      },
      // 4: Broad mid-right layered shoulder smoke feather
      {
        ascentPos: [-0.85, -0.05, -0.55],
        ascentRot: [-0.08, -0.28, 0.48],
        ascentScale: [1.02, 0.9, 1.32],
        apexPos: [-1.08, 0.04, -0.42],
        apexRot: [0.04, -0.52, 0.62],
        apexScale: [1.28, 1.12, 1.35],
        puddlePos: [-1.25, 0.04, -0.45],
        puddleRot: [0.0, -0.85, 0.0],
        puddleScale: [1.25, 0.4, 1.05],
      },
      // 5: Lower smoky jaw/cheek plume (gives the bold lower-left curled jaw mass in Ref 1!)
      {
        ascentPos: [0.42, -0.48, -0.35],
        ascentRot: [-0.28, 0.16, -0.22],
        ascentScale: [0.88, 0.84, 1.1],
        apexPos: [0.58, -0.62, -0.18],
        apexRot: [-0.46, 0.28, -0.3],
        apexScale: [1.18, 1.08, 1.24],
        puddlePos: [0.55, 0.04, 0.45],
        puddleRot: [0.0, 0.28, 0.0],
        puddleScale: [1.1, 0.38, 0.92],
      },
      // 6: Lower-right smoky jaw/cheek plume
      {
        ascentPos: [-0.42, -0.48, -0.35],
        ascentRot: [-0.28, -0.16, 0.22],
        ascentScale: [0.88, 0.84, 1.1],
        apexPos: [-0.58, -0.62, -0.18],
        apexRot: [-0.46, -0.28, 0.3],
        apexScale: [1.18, 1.08, 1.24],
        puddlePos: [-0.55, 0.04, 0.45],
        puddleRot: [0.0, -0.28, 0.0],
        puddleScale: [1.1, 0.38, 0.92],
      },
    ];

    for (let i = 0; i < plumeConfigs.length; i++) {
      const cfg = plumeConfigs[i];
      const mesh = new THREE.Mesh(manePlumeGeo, this.coreSmoke.material);
      mesh.frustumCulled = false;
      this.coreGroup.add(mesh);
      this.manePlumes.push({
        mesh,
        ascentPos: new THREE.Vector3(...cfg.ascentPos),
        ascentRot: new THREE.Euler(...cfg.ascentRot),
        ascentScale: new THREE.Vector3(...cfg.ascentScale),
        apexPos: new THREE.Vector3(...cfg.apexPos),
        apexRot: new THREE.Euler(...cfg.apexRot),
        apexScale: new THREE.Vector3(...cfg.apexScale),
        puddlePos: new THREE.Vector3(...cfg.puddlePos),
        puddleRot: new THREE.Euler(...cfg.puddleRot),
        puddleScale: new THREE.Vector3(...cfg.puddleScale),
        phase: i * 1.17,
      });
    }

    // -------------------------------------------------------------------------
    // 2. BLAZING ANIMATED PREDATOR EYES + CORNER FLAME WISPS + DUAL EYE TRAILS
    // -------------------------------------------------------------------------
    const eyeMatBundle = createBlazingEyeMaterial();
    this.eyeUniforms = eyeMatBundle.uniforms;
    this.ownedMaterials.push(eyeMatBundle.material);

    const eyeInnerHotMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(2.05, 1.94, 1.25),
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.ownedMaterials.push(eyeInnerHotMat);

    // Tapered corner flame-lick wisps shooting off the outer corners of both eyes
    const cornerWispGeo = new THREE.PlaneGeometry(0.46, 1.35);
    cornerWispGeo.translate(0, 0.62, 0);
    // Rotate so uv.y = 0 sits at the eye corner and uv.y = 1 streams back along -X (outer corner)
    cornerWispGeo.rotateZ(Math.PI * 0.54);
    this.ownedGeometries.push(cornerWispGeo);

    const cornerWispBundle = createBlazingEyeTrailMaterial();
    this.eyeCornerUniforms = cornerWispBundle.uniforms;
    this.ownedMaterials.push(cornerWispBundle.material);

    this.eyeCornerWispL = new THREE.Mesh(cornerWispGeo, cornerWispBundle.material);
    this.eyeCornerWispR = new THREE.Mesh(cornerWispGeo, cornerWispBundle.material);

    const buildEyeSide = (side: 1 | -1, holder: THREE.Group, cornerWisp: THREE.Mesh) => {
      holder.position.set(side * 0.68, 0.42, 1.08);
      holder.rotation.set(-0.24, side * Math.PI * 0.33, side * 0.24);

      const mirrorY = side > 0 ? Math.PI : 0;

      const outer = new THREE.Mesh(eyeGeo, eyeMatBundle.material);
      outer.scale.set(1.3, 1.16, 1.05);
      outer.rotation.y = mirrorY;
      outer.frustumCulled = false;

      const inner = new THREE.Mesh(eyeGeo, eyeInnerHotMat);
      inner.scale.set(0.62, 0.5, 1.3);
      inner.rotation.y = mirrorY;
      inner.position.z = 0.025;
      inner.frustumCulled = false;

      // Flame-lick streamer peeling backward off the outer-back eye corner symmetrically on both sides
      cornerWisp.position.set(side * 0.26, 0.06, 0.01);
      cornerWisp.rotation.y = mirrorY;
      cornerWisp.scale.set(1.0, 1.0, 1.0);
      cornerWisp.frustumCulled = false;
      cornerWisp.renderOrder = 9;

      holder.add(outer, inner, cornerWisp);
    };
    buildEyeSide(1, this.eyeLHolder, this.eyeCornerWispL);
    buildEyeSide(-1, this.eyeRHolder, this.eyeCornerWispR);
    this.eyesGroup.add(this.eyeLHolder, this.eyeRHolder);
    this.coreGroup.add(this.eyesGroup);

    this.coreGroup.visible = false;
    this.smokeMeteorGroup.add(this.coreGroup);

    // World-space dual blazing golden eye-streak trails following both eyes across all phases
    this.eyeTrailL = new DynamicEyeTrail(
      EYE_TRAIL_SEGMENTS,
      createBlazingEyeTrailMaterial(),
      0.0,
    );
    this.eyeTrailR = new DynamicEyeTrail(
      EYE_TRAIL_SEGMENTS,
      createBlazingEyeTrailMaterial(),
      1.9,
    );
    this.smokeMeteorGroup.add(this.eyeTrailL.mesh, this.eyeTrailR.mesh);

    // -------------------------------------------------------------------------
    // 3. THREE SOFT-EDGED DARK SMOKE STREAMERS (Primary + Lower Secondary + Upper Dorsal)
    // -------------------------------------------------------------------------
    this.primaryRibbon = new DynamicSmokeRibbon(
      TRAIL_SEGMENTS,
      TRAIL_RADIAL,
      createMeteorSmokeRibbonMaterial({
        displacement: 0.3,
        speed: 2.7,
        erosion: 0.09,
        tailFade: 0.32,
        flowSpeed: 8.0,
        heat: 0.0, // Pure dark smoke (ZERO orange!)
        silhouetteErode: 0.42,
        coreHex: '#120e1c',
        midHex: '#28203d',
        rimHex: '#4e406b',
      }),
      0.0,
    );
    this.secondaryRibbon = new DynamicSmokeRibbon(
      TRAIL_SEGMENTS,
      TRAIL_RADIAL,
      createMeteorSmokeRibbonMaterial({
        displacement: 0.22,
        speed: 3.1,
        erosion: 0.12,
        tailFade: 0.46,
        flowSpeed: 9.2,
        heat: 0.0,
        silhouetteErode: 0.46,
        coreHex: '#120e1c',
        midHex: '#28203d',
        rimHex: '#4e406b',
      }),
      2.1,
    );
    this.dorsalRibbon = new DynamicSmokeRibbon(
      TRAIL_SEGMENTS,
      TRAIL_RADIAL,
      createMeteorSmokeRibbonMaterial({
        displacement: 0.24,
        speed: 3.0,
        erosion: 0.14,
        tailFade: 0.52,
        flowSpeed: 8.8,
        heat: 0.0,
        silhouetteErode: 0.48,
        coreHex: '#120e1c',
        midHex: '#28203d',
        rimHex: '#4e406b',
      }),
      4.2,
    );
    this.smokeMeteorGroup.add(
      this.primaryRibbon.mesh,
      this.secondaryRibbon.mesh,
      this.dorsalRibbon.mesh,
    );

    // Churning dark charcoal-violet ground launch puddle (6 overlapping smooth boiling smoke puffs)
    this.launchCloudSmoke = createBlazingSmokeCloudMaterial({
      displacement: 0.24,
      speed: 2.3,
      erosion: 0.06,
      heat: 0.0,
      silhouetteErode: 0.36,
      coreHex: '#120e1c',
      midHex: '#28203d',
      rimHex: '#4e406b',
    });
    this.ownedMaterials.push(this.launchCloudSmoke.material);

    const launchPuffSpecs: Array<[number, number, number, number]> = [
      [0.0, 0.42, 0.0, 1.85],
      [1.35, 0.35, 0.52, 1.38],
      [-1.32, 0.35, 0.45, 1.42],
      [0.58, 0.32, -1.22, 1.32],
      [-0.75, 0.34, -1.08, 1.36],
      [0.05, 0.48, 1.15, 1.28],
    ];
    for (let i = 0; i < LAUNCH_PUFF_COUNT; i++) {
      const [lx, ly, lz, sc] = launchPuffSpecs[i];
      const m = new THREE.Mesh(smoothPuffGeo, this.launchCloudSmoke.material);
      m.position.set(lx, ly, lz);
      m.scale.set(sc, sc * 0.44, sc);
      m.frustumCulled = false;
      this.launchCloudGroup.add(m);
      this.launchPuffs.push({
        mesh: m,
        baseX: lx,
        baseY: ly,
        baseZ: lz,
        baseScale: sc,
        phase: i * 1.25,
      });
    }
    this.launchCloudGroup.visible = false;
    this.smokeMeteorGroup.add(this.launchCloudGroup);

    // -------------------------------------------------------------------------
    // 4. DYNAMIC GROUND SHADOW BLOB (y = 0.02)
    // -------------------------------------------------------------------------
    this.shadowTex = createPixelShadowBlobTexture();
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.ownedMaterials.push(this.shadowMat);
    const shadowGeo = new THREE.PlaneGeometry(5.6, 5.6);
    shadowGeo.rotateX(-Math.PI / 2);
    this.ownedGeometries.push(shadowGeo);
    this.meteorShadow = new THREE.Mesh(shadowGeo, this.shadowMat);
    this.meteorShadow.position.set(0, 0.02, 0);
    this.meteorShadow.frustumCulled = false;
    this.meteorShadow.visible = false;
    this.smokeMeteorGroup.add(this.meteorShadow);

    // -------------------------------------------------------------------------
    // 5. IMPACT — BRIEF PALE-YELLOW CRATER CORE GLINT + 28 DARK SMOKE WAVE BILLOWS
    // -------------------------------------------------------------------------
    this.glintOuterMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(1.85, 1.48, 0.36),
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.glintInnerMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(2.25, 2.08, 1.38),
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.ownedMaterials.push(this.glintOuterMat, this.glintInnerMat);

    this.glintOuterMesh = new THREE.Mesh(glintOuterGeo, this.glintOuterMat);
    this.glintOuterMesh.position.y = 0.24;
    this.glintOuterMesh.frustumCulled = false;
    this.glintInnerMesh = new THREE.Mesh(glintInnerGeo, this.glintInnerMat);
    this.glintInnerMesh.position.y = 0.34;
    this.glintInnerMesh.frustumCulled = false;
    this.impactGlintGroup.add(this.glintOuterMesh, this.glintInnerMesh);
    this.impactGlintGroup.visible = false;
    this.smokeMeteorGroup.add(this.impactGlintGroup);

    // 4 pooled pure dark-smoke cel-eroding materials for the 360° rolling surge (ZERO orange!)
    for (let g = 0; g < IMPACT_HEAT_GROUPS; g++) {
      const matBundle = createBlazingSmokeCloudMaterial({
        displacement: 0.26 + g * 0.03,
        speed: 2.3 + g * 0.25,
        erosion: 0.06,
        heat: 0.0,
        silhouetteErode: 0.38 + g * 0.03,
        coreHex: '#120e1c',
        midHex: '#28203d',
        rimHex: '#4e406b',
      });
      this.billowMaterials.push(matBundle);
      this.ownedMaterials.push(matBundle.material);
    }

    // 16 curved smooth-shaded outward-sweeping smoke wave plumes + 12 rolling dark smoke clouds
    for (let i = 0; i < IMPACT_BILLOW_TOTAL; i++) {
      const isPlume = i < IMPACT_WAVE_PLUME_COUNT;
      const groupIndex = i % IMPACT_HEAT_GROUPS;
      const geo = isPlume ? wavePlumeGeo : smoothPuffGeo;
      const mesh = new THREE.Mesh(geo, this.billowMaterials[groupIndex].material);
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.visible = false;
      this.billowGroup.add(mesh);

      const ringIdx = isPlume ? i : i - IMPACT_WAVE_PLUME_COUNT;
      const ringTotal = isPlume ? IMPACT_WAVE_PLUME_COUNT : IMPACT_ROLL_CLOUD_COUNT;
      const jitterAng = Math.sin(i * 19.7) * 0.14;
      const angle = (ringIdx / ringTotal) * Math.PI * 2 + (isPlume ? 0 : 0.22) + jitterAng;

      this.billowPool.push({
        active: false,
        mesh,
        isPlume,
        groupIndex,
        angle,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        drag: isPlume ? 3.8 : 4.6,
        buoyancy: isPlume ? 2.2 + (i % 3) * 0.5 : 3.4 + (i % 4) * 0.65,
        startScale: isPlume ? 0.85 : 0.82,
        peakScale: isPlume ? 1.55 + (i % 3) * 0.22 : 2.0 + (i % 4) * 0.25,
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        vRotX: isPlume ? 0.45 : (i % 2 === 0 ? 1 : -1) * (1.8 + (i % 3) * 0.7),
        vRotY: isPlume ? 0.0 : (i % 3 === 0 ? -1 : 1) * (2.0 + (i % 4) * 0.6),
        vRotZ: ((i % 2 === 1 ? 1 : -1) * (isPlume ? 0.35 : 1.4)),
        delay: isPlume ? 0.0 : 0.02 + (i % 3) * 0.014,
        maxAge: isPlume ? 0.58 + (i % 4) * 0.06 : 0.74 + (i % 4) * 0.06,
      });
    }
    this.billowGroup.visible = false;
    this.smokeMeteorGroup.add(this.billowGroup);

    // -------------------------------------------------------------------------
    // 6. STAGE 2 WAVE 1 BLAZING IGNITION + WAVE 2 ROLLING AFTERSHOCK RING (POOLED)
    // -------------------------------------------------------------------------
    const ringGeo = new THREE.PlaneGeometry(2.0, 2.0, 8, 8);
    ringGeo.rotateX(-Math.PI / 2);
    const wave1CoreGeo = new THREE.SphereGeometry(1.55, 14, 10);
    this.ownedGeometries.push(ringGeo, wave1CoreGeo);

    const w1RingBundle = createBlazingCoreFireMaterial(true);
    this.stage2Wave1RingUniforms = w1RingBundle.uniforms;
    this.ownedMaterials.push(w1RingBundle.material);
    this.stage2Wave1RingMesh = new THREE.Mesh(ringGeo, w1RingBundle.material);
    this.stage2Wave1RingMesh.position.y = 0.25;
    this.stage2Wave1RingMesh.frustumCulled = false;

    const w1CoreBundle = createBlazingCoreFireMaterial(false);
    this.stage2Wave1CoreUniforms = w1CoreBundle.uniforms;
    this.ownedMaterials.push(w1CoreBundle.material);
    this.stage2Wave1CoreMesh = new THREE.Mesh(wave1CoreGeo, w1CoreBundle.material);
    this.stage2Wave1CoreMesh.position.y = 0.95;
    this.stage2Wave1CoreMesh.frustumCulled = false;

    this.stage2Wave1Group.add(this.stage2Wave1RingMesh, this.stage2Wave1CoreMesh);
    this.stage2Wave1Group.visible = false;
    this.smokeMeteorGroup.add(this.stage2Wave1Group);

    const w2RingBundle = createBlazingCoreFireMaterial(true);
    this.stage2Wave2RingUniforms = w2RingBundle.uniforms;
    this.ownedMaterials.push(w2RingBundle.material);
    this.stage2Wave2RingMesh = new THREE.Mesh(ringGeo, w2RingBundle.material);
    this.stage2Wave2RingMesh.position.y = 0.2;
    this.stage2Wave2RingMesh.frustumCulled = false;
    this.stage2Wave2Group.add(this.stage2Wave2RingMesh);

    for (let g = 0; g < 2; g++) {
      const m = createBlazingSmokeCloudMaterial({
        displacement: 0.28 + g * 0.04,
        speed: 2.6 + g * 0.3,
        erosion: 0.06,
        heat: 0.55,
        silhouetteErode: 0.42,
        coreHex: '#120e1c',
        midHex: '#2f2542',
        rimHex: '#584a70',
      });
      this.aftershockMaterials.push(m);
      this.ownedMaterials.push(m.material);
    }

    for (let i = 0; i < AFTERSHOCK_PLUME_COUNT; i++) {
      const groupIndex = i % 2;
      const mesh = new THREE.Mesh(wavePlumeGeo, this.aftershockMaterials[groupIndex].material);
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.stage2Wave2Group.add(mesh);

      const angle = (i / AFTERSHOCK_PLUME_COUNT) * Math.PI * 2 + Math.sin(i * 11.3) * 0.1;
      this.aftershockPool.push({
        active: false,
        mesh,
        isPlume: true,
        groupIndex,
        angle,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        drag: 3.1,
        buoyancy: 1.85 + (i % 3) * 0.45,
        startScale: 1.05,
        peakScale: 1.95 + (i % 3) * 0.25,
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        vRotX: 0.38,
        vRotY: 0,
        vRotZ: (i % 2 === 0 ? 1 : -1) * 0.28,
        delay: 0,
        maxAge: 0.68 + (i % 3) * 0.06,
      });
    }
    this.stage2Wave2Group.visible = false;
    this.smokeMeteorGroup.add(this.stage2Wave2Group);
  }

  public onLeapStart(state: BeastState): void {
    this.activeCast = true;
    this.isStage2 = state.slamStage === 2;
    this.currentPhase = 1;
    this.launchX = state.leapStartX;
    this.launchZ = state.leapStartZ;
    this.targetX = state.leapTargetX;
    this.targetZ = state.leapTargetZ;
    this.launchFacing = state.facing;

    this.launchCloudActive = true;
    this.launchCloudAge = 0;
    this.plungeInitialized = false;
    this.columnErodeActive = false;
    this.columnErodeAge = 0;
    this.columnErodeProgress = 0;
    this.impactActive = false;
    this.impactAge = 0;
    this.aftershockActive = false;
    this.aftershockAge = 0;

    this.historyCount = 1;
    this.historySampleTimer = 0;
    this.history[0].set(this.launchX, 0.42, this.launchZ);
    this.lastCoreWorldPos.set(this.launchX, 0.42, this.launchZ);
    this.smoothedVelDir.set(Math.sin(this.launchFacing), 0.35, Math.cos(this.launchFacing)).normalize();

    this.smokeMeteorGroup.visible = true;
    this.reticleMesh.visible = false;
    this.coreGroup.visible = false;
    this.stage2InnerFireMesh.visible = false;
    this.primaryRibbon.mesh.visible = false;
    this.secondaryRibbon.mesh.visible = false;
    this.dorsalRibbon.mesh.visible = false;
    this.impactGlintGroup.visible = false;
    this.billowGroup.visible = false;
    this.stage2Wave1Group.visible = false;
    this.stage2Wave2Group.visible = false;
    this.eyeTrailL.clear();
    this.eyeTrailR.clear();
    this.eyeTrailFadeActive = false;
    this.eyeTrailFadeAge = 0;

    // Reset Stage 1 vs Stage 2 heat uniforms cleanly
    this.coreSmoke.uniforms.uHeat.value = this.isStage2 ? 0.55 : 0.0;
    this.primaryRibbon.uniforms.uHeat.value = this.isStage2 ? 0.72 : 0.0;
    this.secondaryRibbon.uniforms.uHeat.value = this.isStage2 ? 0.5 : 0.0;
    this.dorsalRibbon.uniforms.uHeat.value = this.isStage2 ? 0.5 : 0.0;
    this.launchCloudSmoke.uniforms.uHeat.value = this.isStage2 ? 0.45 : 0.0;

    this.launchCloudGroup.visible = true;
    this.launchCloudGroup.position.set(this.launchX, 0.02, this.launchZ);
    this.launchCloudGroup.rotation.y = this.launchFacing;
    this.launchCloudGroup.scale.set(0.38, 0.35, 0.38);
    this.launchCloudSmoke.uniforms.uErosion.value = 0.06;

    this.meteorShadow.visible = true;
    this.meteorShadow.position.set(this.launchX, 0.02, this.launchZ);
    this.meteorShadow.rotation.y = this.launchFacing;
    this.meteorShadow.scale.set(this.isStage2 ? 1.35 : 1.05, 1, this.isStage2 ? 1.65 : 1.35);
    this.shadowMat.opacity = 0.65;
  }

  public onSlamImpact(x: number, z: number, state: BeastState, radiusMult = 1.0): void {
    this.currentPhase = 5;
    this.impactIsStage2 = state.slamStage === 2;
    this.impactRadiusMul = Math.max(0.75, radiusMult);
    this.impactX = x;
    this.impactZ = z;
    this.impactActive = true;
    this.impactAge = 0;

    const s2 = this.impactIsStage2;
    const rMul = this.impactRadiusMul;
    const szMul = Math.min(1.22, 1 + (rMul - 1) * 0.14);
    // Lock the diagonal dark smoky dive column into the crater for top-to-bottom erosion
    this.frozenColumnBottom.set(x, 0.3, z);
    const dx = this.targetX - this.launchX;
    const dz = this.targetZ - this.launchZ;
    const apexX = this.launchX + dx * 0.58;
    const apexZ = this.launchZ + dz * 0.58;
    const apexY = Math.max(9.5, state.leapPeakY - 0.25);

    _vPlungeDir.set(x - apexX, -apexY, z - apexZ).normalize();
    this.frozenColumnTop.set(apexX, apexY, apexZ).addScaledVector(_vPlungeDir, s2 ? -5.8 : -4.6);

    this.columnErodeActive = true;
    this.columnErodeAge = 0;
    this.columnErodeProgress = 0;
    this.primaryRibbon.mesh.visible = true;
    this.secondaryRibbon.mesh.visible = false;
    this.dorsalRibbon.mesh.visible = false;
    this.primaryRibbon.uniforms.uErodeFromTail.value = 0.0;
    this.primaryRibbon.uniforms.uErosion.value = 0.09;
    this.primaryRibbon.uniforms.uTailFade.value = 0.2;
    this.primaryRibbon.uniforms.uHeat.value = s2 ? 0.92 : 0.0;
    this.populateLinearColumn(
      this.frozenColumnBottom,
      this.frozenColumnTop,
      s2 ? 2.1 : 1.58,
      s2 ? 1.55 : 1.18,
      0,
      0,
    );

    // Brief pale-yellow/white crater center glint (stronger searing hit-stop flash on Stage 2!)
    this.impactGlintGroup.visible = true;
    this.impactGlintGroup.position.set(x, 0.05, z);
    this.impactGlintGroup.scale.setScalar((s2 ? 1.45 : 0.95) * rMul);
    this.glintOuterMat.opacity = 1.0;
    this.glintInnerMat.opacity = 1.0;

    // Stage 2 Wave 1 Blazing Core Ignition Ring + Fireball
    if (s2) {
      this.stage2Wave1Group.visible = true;
      this.stage2Wave1Group.position.set(x, 0.05, z);
      this.stage2Wave1RingMesh.scale.set(2.2 * rMul, 1, 2.2 * rMul);
      this.stage2Wave1RingUniforms.uIntensity.value = 1.4;
      this.stage2Wave1RingUniforms.uErosion.value = 0.05;
      this.stage2Wave1CoreMesh.scale.set(1.5 * rMul, 1.1 * szMul, 1.5 * rMul);
      this.stage2Wave1CoreUniforms.uIntensity.value = 1.45;
      this.stage2Wave1CoreUniforms.uErosion.value = 0.06;
    } else {
      this.stage2Wave1Group.visible = false;
    }

    // Launch 28 rolling & sweeping smoke wave plumes & clouds radially 360°!
    // Stage 1: pure dark smoke (uHeat = 0); Stage 2 Wave 1: 1.25x larger glowing fiery orange-gold rims!
    this.billowGroup.visible = true;
    this.billowGroup.position.set(x, 0, z);
    for (let g = 0; g < IMPACT_HEAT_GROUPS; g++) {
      this.billowMaterials[g].uniforms.uHeat.value = s2 ? 0.92 : 0.0;
      this.billowMaterials[g].uniforms.uErosion.value = 0.05;
      this.billowMaterials[g].uniforms.uTurbulence.value = s2 ? 2.05 : 1.75;
    }

    const speedMul = (s2 ? 1.24 : 1.0) * rMul;
    const scaleMul = (s2 ? 1.28 : 1.0) * szMul;
    const activeWaves = Math.min(
      IMPACT_WAVE_PLUME_COUNT,
      Math.max(16, Math.round(16 * Math.pow(rMul, 0.9))),
    );
    const activeClouds = Math.min(
      IMPACT_ROLL_CLOUD_COUNT,
      Math.max(12, Math.round(12 * Math.pow(rMul, 0.9))),
    );
    for (let i = 0; i < this.billowPool.length; i++) {
      const b = this.billowPool[i];
      if (b.isPlume) {
        const ringIdx = i;
        if (ringIdx >= activeWaves) {
          b.active = false;
          b.mesh.visible = false;
          continue;
        }
        b.angle = (ringIdx / activeWaves) * Math.PI * 2 + Math.sin(i * 19.7) * 0.11;
      } else {
        const ringIdx = i - IMPACT_WAVE_PLUME_COUNT;
        if (ringIdx >= activeClouds) {
          b.active = false;
          b.mesh.visible = false;
          continue;
        }
        b.angle = (ringIdx / activeClouds) * Math.PI * 2 + 0.22 + Math.sin(i * 19.7) * 0.11;
      }
      b.active = true;
      const speed =
        (b.isPlume
          ? 17.5 + ((i * 37) % 10) * 0.8
          : 12.0 + ((i * 29) % 10) * 0.65) * speedMul;
      const startR =
        (b.isPlume ? 1.15 + (i % 3) * 0.25 : 0.65 + (i % 3) * 0.25) *
        (s2 ? 1.2 : 1.0) *
        rMul;
      const dirX = Math.sin(b.angle);
      const dirZ = Math.cos(b.angle);

      b.x = dirX * startR;
      b.y = b.isPlume ? 0.35 + (i % 3) * 0.14 : 0.72 + (i % 4) * 0.2;
      b.z = dirZ * startR;
      b.vx = dirX * speed;
      b.vy = (b.isPlume ? 1.6 + (i % 3) * 0.5 : 2.8 + (i % 4) * 0.75) * (s2 ? 1.2 : 1.0);
      b.vz = dirZ * speed;
      b.rotX = b.isPlume ? -0.18 : i * 0.9;
      b.rotY = b.isPlume ? b.angle + Math.PI : b.angle;
      b.rotZ = b.isPlume ? ((i % 3) - 1) * 0.22 : i * 1.2;

      b.mesh.visible = true;
      b.mesh.position.set(b.x, b.y, b.z);
      b.mesh.rotation.order = 'YXZ';
      b.mesh.rotation.set(b.rotX, b.rotY, b.rotZ);
      b.mesh.scale.setScalar(b.startScale * scaleMul);
    }

    // Hold beast snout slammed into crater core only during the 50-60ms hitstop impact frame
    this.coreGroup.visible = true;
    this.coreGroup.position.set(x, 0.65, z);
    this.coreGroup.scale.set(s2 ? 1.8 : 1.38, s2 ? 0.88 : 0.72, s2 ? 1.68 : 1.3);
    this.coreSmoke.uniforms.uErosion.value = 0.08;
    this.lastCoreWorldPos.set(x, 0.65, z);

    // Let the dual blazing golden eye trails swiftly whip & dissolve into the impact flash
    this.eyeTrailFadeActive = true;
    this.eyeTrailFadeAge = 0;
  }

  /**
   * Stage 2 Wave 2 — Rolling Aftershock Ring (triggered at t = 0.14s, expanding out to ~1.7x Stage 1 radius).
   */
  public onSlamAftershock(x: number, z: number, radiusMult = 1.0): void {
    this.aftershockActive = true;
    this.aftershockAge = 0;
    this.aftershockRadiusMul = Math.max(0.75, radiusMult);
    const rMul = this.aftershockRadiusMul;
    const szMul = Math.min(1.22, 1 + (rMul - 1) * 0.14);
    this.smokeMeteorGroup.visible = true;
    this.stage2Wave2Group.visible = true;
    this.stage2Wave2Group.position.set(x, 0.04, z);

    this.stage2Wave2RingMesh.scale.set(3.2 * rMul, 1, 3.2 * rMul);
    this.stage2Wave2RingUniforms.uIntensity.value = 1.25;
    this.stage2Wave2RingUniforms.uErosion.value = 0.08;

    for (let g = 0; g < this.aftershockMaterials.length; g++) {
      this.aftershockMaterials[g].uniforms.uHeat.value = 0.62;
      this.aftershockMaterials[g].uniforms.uErosion.value = 0.06;
      this.aftershockMaterials[g].uniforms.uTurbulence.value = 1.85;
    }

    const activeAfter = Math.min(
      AFTERSHOCK_PLUME_COUNT,
      Math.max(18, Math.round(18 * Math.pow(rMul, 0.95))),
    );
    for (let i = 0; i < this.aftershockPool.length; i++) {
      const b = this.aftershockPool[i];
      if (i >= activeAfter) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      b.active = true;
      b.angle = (i / activeAfter) * Math.PI * 2 + Math.sin(i * 11.3) * 0.08;
      const speed = (26.0 + ((i * 23) % 10) * 1.1) * rMul;
      const startR = (2.6 + (i % 3) * 0.35) * rMul;
      const dirX = Math.sin(b.angle);
      const dirZ = Math.cos(b.angle);

      b.x = dirX * startR;
      b.y = 0.32 + (i % 3) * 0.12;
      b.z = dirZ * startR;
      b.vx = dirX * speed;
      b.vy = 1.35 + (i % 3) * 0.35;
      b.vz = dirZ * speed;
      b.rotX = -0.14;
      b.rotY = b.angle + Math.PI;
      b.rotZ = ((i % 3) - 1) * 0.25;

      b.mesh.visible = true;
      b.mesh.position.set(b.x, b.y, b.z);
      b.mesh.rotation.order = 'YXZ';
      b.mesh.rotation.set(b.rotX, b.rotY, b.rotZ);
      b.mesh.scale.setScalar(b.startScale * szMul);
    }
  }

  public getFlightTelemetry(outPos: THREE.Vector3, outVel: THREE.Vector3): MeteorFlightTelemetry {
    outPos.copy(this.lastCoreWorldPos);
    outVel.copy(this.smoothedVelDir);
    return {
      active: this.activeCast,
      stage2: this.isStage2,
      airborne: this.activeCast && this.currentPhase >= 2 && this.currentPhase <= 4,
      melt: this.activeCast && this.currentPhase === 1,
      ascent: this.activeCast && this.currentPhase === 2,
      apex: this.activeCast && this.currentPhase === 3,
      diving: this.activeCast && this.currentPhase === 4,
      columnDissolving: this.columnErodeActive,
      columnErodeProgress: this.columnErodeProgress,
    };
  }

  public getDissolvingColumnSegment(outBottom: THREE.Vector3, outTop: THREE.Vector3): boolean {
    if (!this.columnErodeActive) return false;
    outBottom.copy(this.frozenColumnBottom);
    outTop.copy(this.frozenColumnTop);
    return true;
  }

  private pushHistoryPoint(x: number, y: number, z: number): void {
    if (this.historyCount < HISTORY_CAPACITY) {
      this.history[this.historyCount].set(x, y, z);
      this.historyCount++;
    } else {
      for (let i = 1; i < HISTORY_CAPACITY - 1; i++) {
        this.history[i].copy(this.history[i + 1]);
      }
      this.history[HISTORY_CAPACITY - 1].set(x, y, z);
    }
  }

  private sampleHistoryAt(tFromHead: number, out: THREE.Vector3): void {
    const count = this.historyCount;
    if (count <= 1) {
      out.copy(this.history[0]);
      return;
    }
    const clamped = THREE.MathUtils.clamp(tFromHead, 0, 1);
    const idxFloat = (1 - clamped) * (count - 1);
    const i0 = Math.floor(idxFloat);
    const i1 = Math.min(count - 1, i0 + 1);
    const frac = idxFloat - i0;
    out.lerpVectors(this.history[i0], this.history[i1], frac);
  }

  private populateLinearColumn(
    bottom: THREE.Vector3,
    top: THREE.Vector3,
    headRadius: number,
    tailRadius: number,
    elapsed: number,
    billowSwell: number,
  ): void {
    const ringCount = this.primaryRibbon.getRingCount();
    _vHoriz.set(Math.sin(this.launchFacing), 0, Math.cos(this.launchFacing));
    _vAxisX.crossVectors(WORLD_UP, _vHoriz).normalize();
    _vAxisY.crossVectors(_vHoriz, _vAxisX).normalize();

    for (let s = 0; s < ringCount; s++) {
      const v = s / (ringCount - 1);
      const sp = this.primaryRibbon.getSpinePoint(s);
      sp.lerpVectors(bottom, top, v);
      const env = Math.sin(v * Math.PI);
      const waveA = Math.sin(v * 10.5 - elapsed * 22.0) * (0.34 + billowSwell * 0.3) * env;
      const waveB = Math.cos(v * 7.2 - elapsed * 16.0) * (0.22 + billowSwell * 0.22) * env;
      sp.addScaledVector(_vAxisX, waveA);
      sp.addScaledVector(_vAxisY, waveB);

      const pulse = 1 + Math.sin(v * 13.0 - elapsed * 19.0) * 0.2;
      const r = THREE.MathUtils.lerp(headRadius, tailRadius, v) * pulse * (1 + billowSwell * 0.42);
      this.primaryRibbon.setRadius(s, r);
    }
    this.primaryRibbon.rebuildMesh(elapsed, 0.28 + billowSwell * 0.14);
  }

  private orientCoreAlong(fwd: THREE.Vector3): void {
    _vHoriz.set(Math.sin(this.launchFacing), 0, Math.cos(this.launchFacing)).normalize();
    _vAxisX.crossVectors(WORLD_UP, _vHoriz);
    if (_vAxisX.lengthSq() < 1e-6) {
      _vAxisX.set(1, 0, 0);
    } else {
      _vAxisX.normalize();
    }
    _vAxisZ.copy(fwd).normalize();
    _vAxisY.crossVectors(_vAxisZ, _vAxisX);
    if (_vAxisY.lengthSq() < 1e-6) {
      _vAxisY.copy(WORLD_UP);
    } else {
      _vAxisY.normalize();
    }
    _vAxisX.crossVectors(_vAxisY, _vAxisZ).normalize();
    _mBasis.makeBasis(_vAxisX, _vAxisY, _vAxisZ);
    this.coreGroup.quaternion.setFromRotationMatrix(_mBasis);
  }

  /**
   * Morphs the 7 curved smoke-plume mane meshes smoothly between:
   * - `mode = 'puddle'` (Phase 1 flat churning puddle)
   * - `mode = 'ascent'` (Phase 2/4 sleek swept-back feathered spear — Ref Image 2!)
   * - `mode = 'apex'` (Phase 3 huge flared coiled beast-head silhouette — Ref Image 1!)
   */
  private poseManePlumes(mode: 'puddle' | 'ascent' | 'apex', blend: number, elapsed: number): void {
    for (let i = 0; i < this.manePlumes.length; i++) {
      const slot = this.manePlumes[i];
      const flutter = Math.sin(elapsed * 13.0 + slot.phase) * 0.08;
      const breath = 1 + Math.cos(elapsed * 10.5 + slot.phase) * 0.08;

      if (mode === 'puddle') {
        slot.mesh.position.copy(slot.puddlePos);
        slot.mesh.rotation.set(
          slot.puddleRot.x + flutter * 0.5,
          slot.puddleRot.y + flutter,
          slot.puddleRot.z,
        );
        slot.mesh.scale.copy(slot.puddleScale).multiplyScalar(breath);
      } else if (mode === 'ascent') {
        slot.mesh.position.copy(slot.ascentPos);
        slot.mesh.rotation.set(
          slot.ascentRot.x + flutter,
          slot.ascentRot.y + flutter * 0.6,
          slot.ascentRot.z,
        );
        slot.mesh.scale.copy(slot.ascentScale).multiplyScalar(breath);
      } else {
        // Smooth morph from ascent spear into wide flared beast-head crest!
        slot.mesh.position.lerpVectors(slot.ascentPos, slot.apexPos, blend);
        slot.mesh.rotation.set(
          THREE.MathUtils.lerp(slot.ascentRot.x, slot.apexRot.x, blend) + flutter,
          THREE.MathUtils.lerp(slot.ascentRot.y, slot.apexRot.y, blend) + flutter * 0.6,
          THREE.MathUtils.lerp(slot.ascentRot.z, slot.apexRot.z, blend),
        );
        slot.mesh.scale.lerpVectors(slot.ascentScale, slot.apexScale, blend).multiplyScalar(breath);
      }
    }
  }

  public update(
    state: BeastState,
    elapsed: number,
    dt: number,
    slamRadiusMult = 1.0,
    previewPeakY = BEAST_LEAP_STAGE2_HEIGHT,
  ): void {
    this.coreSmoke.uniforms.uTime.value = elapsed;
    this.stage2InnerFireUniforms.uTime.value = elapsed;
    this.reticleUniforms.uTime.value = elapsed;
    this.stage2Wave1RingUniforms.uTime.value = elapsed;
    this.stage2Wave1CoreUniforms.uTime.value = elapsed;
    this.stage2Wave2RingUniforms.uTime.value = elapsed;
    this.eyeUniforms.uTime.value = elapsed;
    this.eyeCornerUniforms.uTime.value = elapsed;
    this.eyeTrailL.uniforms.uTime.value = elapsed;
    this.eyeTrailR.uniforms.uTime.value = elapsed;
    this.primaryRibbon.uniforms.uTime.value = elapsed;
    this.secondaryRibbon.uniforms.uTime.value = elapsed;
    this.dorsalRibbon.uniforms.uTime.value = elapsed;
    this.launchCloudSmoke.uniforms.uTime.value = elapsed;
    for (let g = 0; g < this.billowMaterials.length; g++) {
      this.billowMaterials[g].uniforms.uTime.value = elapsed;
    }
    for (let g = 0; g < this.aftershockMaterials.length; g++) {
      this.aftershockMaterials[g].uniforms.uTime.value = elapsed;
    }

    const eyePulse = 1 + Math.sin(elapsed * 28.0) * 0.08 + Math.cos(elapsed * 43.0) * 0.04;
    const wispFlicker = 0.92 + Math.sin(elapsed * 32.0) * 0.22;

    const isLeapCharge = state.action === 'leap_charge';
    const isLeapUp = state.action === 'leap_up';
    const isLeapSlam = state.action === 'leap_slam';
    const isLeapRecover = state.action === 'leap_recover';

    // -------------------------------------------------------------------------
    // DYNAMIC GROUND TARGET RETICLE (Hold SPACE Meteor Charge)
    // -------------------------------------------------------------------------
    if (isLeapCharge) {
      const c = state.slamCharge;
      const ready = c >= 0.95 ? 1.0 : 0.0;
      const pulse = ready > 0.5 ? 1 + Math.sin(elapsed * 18.0) * 0.05 : 1.0;
      // Plane is 2x2 units, so scale = radius (expands from 3.4 -> 10.2 units, scaled by Slam AoE!)
      const rad = THREE.MathUtils.lerp(3.4, 10.2, c) * Math.max(0.75, slamRadiusMult) * pulse;
      this.reticleMesh.visible = true;
      this.reticleMesh.position.set(state.leapTargetX, 0.04, state.leapTargetZ);
      this.reticleMesh.scale.set(rad, 1, rad);
      this.reticleUniforms.uCharge.value = c;
      this.reticleUniforms.uReady.value = ready;

      // Update flowing 3D parabolic jump-arc beads (zero allocation!)
      if (ready > 0.5) {
        this.arcBeadsMat.color.setRGB(2.15, 1.45, 0.35);
        this.targetSpireMat.color.setRGB(2.1, 1.15, 0.28);
      } else {
        this.arcBeadsMat.color.setRGB(
          THREE.MathUtils.lerp(1.25, 1.85, c),
          THREE.MathUtils.lerp(0.82, 1.5, c),
          THREE.MathUtils.lerp(1.75, 0.45, c),
        );
        this.targetSpireMat.color.setRGB(
          THREE.MathUtils.lerp(1.15, 1.75, c),
          THREE.MathUtils.lerp(0.72, 1.32, c),
          THREE.MathUtils.lerp(1.65, 0.38, c),
        );
      }

      this.arcBeadsMesh.visible = true;
      const startY = 1.9;
      const arcPeakY = THREE.MathUtils.lerp(BEAST_LEAP_HEIGHT * 0.45, previewPeakY * 0.52, c);
      const flowOffset = (elapsed * 3.8) % 1;
      for (let i = 0; i < ARC_BEAD_COUNT; i++) {
        const t = (i + flowOffset) / ARC_BEAD_COUNT;
        const px = THREE.MathUtils.lerp(state.x, state.leapTargetX, t);
        const pz = THREE.MathUtils.lerp(state.z, state.leapTargetZ, t);
        const py = THREE.MathUtils.lerp(startY, 0.14, t) + 4 * t * (1 - t) * arcPeakY;
        const s = (0.72 + Math.sin(t * Math.PI) * 0.55) * (ready > 0.5 ? 1.18 : 1.0);
        _arcPos.set(px, py, pz);
        _arcEuler.set(elapsed * 4 + i * 0.5, elapsed * 3.2 + i * 0.35, 0);
        _arcQuat.setFromEuler(_arcEuler);
        _arcScale.setScalar(s);
        _arcMat4.compose(_arcPos, _arcQuat, _arcScale);
        this.arcBeadsMesh.setMatrixAt(i, _arcMat4);
      }
      this.arcBeadsMesh.instanceMatrix.needsUpdate = true;

      this.targetSpireMesh.visible = true;
      this.targetSpireMesh.position.set(state.leapTargetX, 0.04, state.leapTargetZ);
      this.targetSpireMesh.rotation.y = elapsed * 2.4;
      this.targetSpireMesh.scale.set(
        (0.85 + c * 0.55) * pulse,
        (0.7 + c * 0.85) * pulse,
        (0.85 + c * 0.55) * pulse,
      );
      this.targetSpireMat.opacity = 0.34 + c * 0.34;
    } else {
      this.reticleMesh.visible = false;
      this.arcBeadsMesh.visible = false;
      this.targetSpireMesh.visible = false;
    }

    // -------------------------------------------------------------------------
    // LEFTOVER LAUNCH SMOKE CLOUD PUFFS (Phase 1 churning puddle -> Phase 2 ground anchor)
    // -------------------------------------------------------------------------
    if (this.launchCloudActive) {
      this.launchCloudAge += dt;
      for (let i = 0; i < this.launchPuffs.length; i++) {
        const lp = this.launchPuffs[i];
        const boil = 1 + Math.sin(elapsed * 10.0 + lp.phase) * 0.14;
        lp.mesh.position.set(
          lp.baseX + Math.sin(elapsed * 4.2 + lp.phase) * 0.16,
          lp.baseY + Math.cos(elapsed * 5.0 + lp.phase) * 0.08,
          lp.baseZ + Math.cos(elapsed * 4.0 + lp.phase) * 0.16,
        );
        lp.mesh.rotation.y = elapsed * (i % 2 === 0 ? 1.6 : -1.6) + lp.phase;
        lp.mesh.scale.set(lp.baseScale * boil, lp.baseScale * 0.48 * boil, lp.baseScale * boil);
      }

      if (isLeapUp && state.actionTimer < METEOR_MELT_END) {
        const p = THREE.MathUtils.clamp(state.actionTimer / METEOR_MELT_END, 0, 1);
        const s2Mul = this.isStage2 ? 1.32 : 1.0;
        const expand = (0.42 + 1.05 * (1 - Math.pow(1 - p, 2.2))) * s2Mul;
        this.launchCloudGroup.scale.set(expand, (0.42 + p * 0.46) * (this.isStage2 ? 1.2 : 1.0), expand);
        this.launchCloudSmoke.uniforms.uErosion.value = 0.06;
        this.launchCloudSmoke.uniforms.uHeat.value = this.isStage2 ? 0.35 + p * 0.5 : 0.0;
        this.launchCloudSmoke.uniforms.uTurbulence.value = this.isStage2 ? 2.1 : 1.7;
      } else {
        const afterLaunch = Math.max(0, this.launchCloudAge - METEOR_MELT_END);
        const fadeT = THREE.MathUtils.clamp(afterLaunch / 0.38, 0, 1);
        const s2Mul = this.isStage2 ? 1.32 : 1.0;
        const swell = (1.47 + fadeT * 0.45) * s2Mul;
        this.launchCloudGroup.position.y = 0.02 + fadeT * 0.65;
        this.launchCloudGroup.scale.set(swell, 0.88 + fadeT * 0.25, swell);
        this.launchCloudSmoke.uniforms.uErosion.value = 0.06 + Math.pow(fadeT, 1.25) * 0.96;
        this.launchCloudSmoke.uniforms.uHeat.value = this.isStage2 ? Math.max(0, 0.82 * (1 - fadeT * 1.4)) : 0.0;
        this.launchCloudSmoke.uniforms.uTurbulence.value = 1.4;
        if (fadeT >= 1) {
          this.launchCloudActive = false;
          this.launchCloudGroup.visible = false;
        }
      }
    }

    // -------------------------------------------------------------------------
    // PHASES 1–4: PURE DARK CHARCOAL-VIOLET SMOKE BEAST METEOR FLIGHT
    // -------------------------------------------------------------------------
    if (isLeapUp) {
      const t = state.actionTimer;
      this.activeCast = true;
      this.smokeMeteorGroup.visible = true;

      if (t < METEOR_MELT_END) {
        // PHASE 1 — Melt / Squash into Dark Smoke Puddle (0.00s - 0.14s)
        this.currentPhase = 1;
        const p = THREE.MathUtils.clamp(t / METEOR_MELT_END, 0, 1);
        const reveal = THREE.MathUtils.clamp((p - 0.2) / 0.8, 0, 1);
        this.coreGroup.visible = reveal > 0.02;

        const coreY = 0.36 + reveal * 0.18;
        this.coreGroup.position.set(this.launchX, coreY, this.launchZ);
        this.lastCoreWorldPos.set(this.launchX, coreY, this.launchZ);

        _vHoriz.set(Math.sin(this.launchFacing), 0.12, Math.cos(this.launchFacing)).normalize();
        this.orientCoreAlong(_vHoriz);

        const s2Mul = this.isStage2 ? 1.28 : 1.0;
        this.coreGroup.scale.set(
          (1.24 + reveal * 0.42) * s2Mul,
          (0.42 + reveal * 0.16) * (this.isStage2 ? 1.18 : 1.0),
          (1.05 + reveal * 0.32) * s2Mul,
        );
        this.coreSmoke.uniforms.uHeat.value = this.isStage2 ? 0.35 + reveal * 0.42 : 0.0;
        this.coreSmoke.uniforms.uTurbulence.value = this.isStage2 ? 2.1 : 1.75;
        this.coreSmoke.uniforms.uErosion.value = 0.05;
        this.stage2InnerFireMesh.visible = this.isStage2 && reveal > 0.25;
        if (this.stage2InnerFireMesh.visible) {
          this.stage2InnerFireMesh.scale.setScalar(0.65 + reveal * 0.42);
          this.stage2InnerFireUniforms.uIntensity.value = 1.05 + reveal * 0.3;
          this.stage2InnerFireUniforms.uErosion.value = 0.14;
        }
        this.poseManePlumes('puddle', 1, elapsed);

        this.eyesGroup.position.set(0, 0.36, 0.22);
        this.eyesGroup.scale.setScalar((0.88 + reveal * 0.38) * eyePulse);
        this.eyeLHolder.rotation.set(-0.42, Math.PI * 0.32, 0.24 + Math.sin(elapsed * 22.0) * 0.04);
        this.eyeRHolder.rotation.set(-0.42, -Math.PI * 0.32, -0.24 - Math.sin(elapsed * 22.0) * 0.04);
        this.eyeUniforms.uFlare.value = 0.95 + reveal * 0.35;
        this.eyeCornerUniforms.uFlare.value = 1.0 + reveal * 0.35;
        this.eyeCornerUniforms.uFade.value = reveal;
        this.eyeCornerWispL.scale.set(0.85, (0.7 + reveal * 0.55) * wispFlicker, 1);
        this.eyeCornerWispR.scale.set(0.85, (0.7 + reveal * 0.55) * wispFlicker, 1);

        if (this.coreGroup.visible) {
          this.coreGroup.updateMatrixWorld(true);
          this.eyeLHolder.getWorldPosition(_vEyeL);
          this.eyeRHolder.getWorldPosition(_vEyeR);
          this.eyeTrailL.uniforms.uFade.value = reveal * 0.85;
          this.eyeTrailR.uniforms.uFade.value = reveal * 0.85;
          this.eyeTrailL.uniforms.uFlare.value = 1.1;
          this.eyeTrailR.uniforms.uFlare.value = 1.1;
          this.eyeTrailL.recordAndRebuild(_vEyeL, _vHoriz, dt, elapsed, 10, 0.24, 5.2);
          this.eyeTrailR.recordAndRebuild(_vEyeR, _vHoriz, dt, elapsed, 10, 0.24, 5.2);
        }

        this.primaryRibbon.mesh.visible = false;
        this.secondaryRibbon.mesh.visible = false;
        this.dorsalRibbon.mesh.visible = false;

        this.meteorShadow.visible = true;
        this.meteorShadow.position.set(this.launchX, 0.02, this.launchZ);
        this.meteorShadow.rotation.y = this.launchFacing;
        this.meteorShadow.scale.set(1.38, 1, 1.48);
        this.shadowMat.opacity = 0.72;
      } else if (t < METEOR_ASCENT_END) {
        // PHASE 2 — Sleek Feathered Launch Rocket & 3 Smoky Streamers (0.14s - 0.42s, Ref Image 2!)
        this.currentPhase = 2;
        const u = THREE.MathUtils.clamp(
          (t - METEOR_MELT_END) / (METEOR_ASCENT_END - METEOR_MELT_END),
          0,
          1,
        );
        this.coreGroup.visible = true;

        const coreY = state.y + 0.58;
        this.lastCoreWorldPos.set(state.x, coreY, state.z);
        this.coreGroup.position.copy(this.lastCoreWorldPos);

        const dx = this.targetX - this.launchX;
        const dz = this.targetZ - this.launchZ;
        const dHoriz = 0.52 * 1.55 * Math.pow(Math.max(0.02, 1 - u), 0.55);
        const dVert = state.leapPeakY * 2.35 * Math.pow(Math.max(0.02, 1 - u), 1.35);
        _vTan.set(dx * dHoriz, dVert, dz * dHoriz);
        if (_vTan.lengthSq() < 1e-6) {
          _vTan.set(Math.sin(this.launchFacing), 1.4, Math.cos(this.launchFacing));
        }
        _vTan.normalize();
        this.smoothedVelDir.lerp(_vTan, 1 - Math.exp(-26 * dt)).normalize();
        this.orientCoreAlong(this.smoothedVelDir);

        // Sleek aerodynamic stretch along velocity (+Z) matching Ref Image 2! (Stage 2 scales ~1.22x & blazes!)
        const stretchEnv = Math.sin(Math.min(1, u * 1.05) * Math.PI * 0.85);
        const s2Mul = this.isStage2 ? 1.22 : 1.0;
        this.coreGroup.scale.set(
          THREE.MathUtils.lerp(0.95, 0.84, stretchEnv) * s2Mul,
          THREE.MathUtils.lerp(0.96, 0.88, stretchEnv) * s2Mul,
          THREE.MathUtils.lerp(1.24, 1.55, stretchEnv) * s2Mul,
        );
        this.coreSmoke.uniforms.uHeat.value = this.isStage2 ? 0.72 : 0.0;
        this.coreSmoke.uniforms.uTurbulence.value = this.isStage2 ? 2.3 : 1.95;
        this.coreSmoke.uniforms.uErosion.value = 0.05;
        this.stage2InnerFireMesh.visible = this.isStage2;
        if (this.isStage2) {
          this.stage2InnerFireMesh.scale.set(0.95, 0.95, 1.25);
          this.stage2InnerFireUniforms.uIntensity.value = 1.25;
          this.stage2InnerFireUniforms.uErosion.value = 0.12;
        }
        this.poseManePlumes('ascent', 1, elapsed);

        this.eyesGroup.position.set(0, 0.06, 0.16);
        this.eyesGroup.scale.setScalar(1.24 * eyePulse);
        const ascentGlare = Math.sin(elapsed * 26.0) * 0.04;
        this.eyeLHolder.rotation.set(-0.22, Math.PI * 0.34, 0.26 + ascentGlare);
        this.eyeRHolder.rotation.set(-0.22, -Math.PI * 0.34, -0.26 - ascentGlare);
        this.eyeUniforms.uFlare.value = 1.32;
        this.eyeCornerUniforms.uFlare.value = 1.35;
        this.eyeCornerUniforms.uFade.value = 1.0;
        this.eyeCornerWispL.scale.set(0.95, 1.35 * wispFlicker, 1);
        this.eyeCornerWispR.scale.set(0.95, 1.35 * wispFlicker, 1);

        this.coreGroup.updateMatrixWorld(true);
        this.eyeLHolder.getWorldPosition(_vEyeL);
        this.eyeRHolder.getWorldPosition(_vEyeR);
        this.eyeTrailL.uniforms.uFade.value = 0.96;
        this.eyeTrailR.uniforms.uFade.value = 0.96;
        this.eyeTrailL.uniforms.uFlare.value = 1.32;
        this.eyeTrailR.uniforms.uFlare.value = 1.32;
        this.eyeTrailL.recordAndRebuild(_vEyeL, this.smoothedVelDir, dt, elapsed, 18, 0.32, 4.8);
        this.eyeTrailR.recordAndRebuild(_vEyeR, this.smoothedVelDir, dt, elapsed, 18, 0.32, 4.8);

        this.historySampleTimer -= dt;
        if (this.historyCount < 2 || this.historySampleTimer <= 0) {
          this.historySampleTimer = 0.011;
          this.pushHistoryPoint(state.x, coreY, state.z);
        } else {
          this.history[this.historyCount - 1].set(state.x, coreY, state.z);
        }

        // Update 3 smoky streamers: Primary long wavy column + Lower secondary tendril + Upper dorsal wisp!
        if (this.historyCount >= 2) {
          this.primaryRibbon.mesh.visible = true;
          this.secondaryRibbon.mesh.visible = true;
          this.dorsalRibbon.mesh.visible = true;

          const lateErode = Math.max(0, (u - 0.76) / 0.24);
          this.primaryRibbon.uniforms.uErodeFromTail.value = lateErode * 0.28;
          this.primaryRibbon.uniforms.uErosion.value = 0.09;
          this.primaryRibbon.uniforms.uTailFade.value = 0.3;
          this.primaryRibbon.uniforms.uTurbulence.value = 1.65;

          this.secondaryRibbon.uniforms.uErodeFromTail.value = lateErode * 0.38;
          this.secondaryRibbon.uniforms.uErosion.value = 0.12;
          this.secondaryRibbon.uniforms.uTailFade.value = 0.46;
          this.secondaryRibbon.uniforms.uTurbulence.value = 1.8;

          this.dorsalRibbon.uniforms.uErodeFromTail.value = lateErode * 0.44;
          this.dorsalRibbon.uniforms.uErosion.value = 0.13;
          this.dorsalRibbon.uniforms.uTailFade.value = 0.54;
          this.dorsalRibbon.uniforms.uTurbulence.value = 1.85;

          const rings = this.primaryRibbon.getRingCount();
          _vHoriz.set(Math.sin(this.launchFacing), 0, Math.cos(this.launchFacing)).normalize();
          _vAxisX.crossVectors(WORLD_UP, _vHoriz).normalize();
          _vA.copy(this.lastCoreWorldPos).addScaledVector(this.smoothedVelDir, -0.65);

          for (let s = 0; s < rings; s++) {
            const v = s / (rings - 1);

            // 1. Primary thick wavy dark-smoke column anchored back down to launch spot
            const sp1 = this.primaryRibbon.getSpinePoint(s);
            if (s === 0) {
              sp1.copy(_vA);
            } else {
              this.sampleHistoryAt(v, sp1);
              const wave = Math.sin(v * 9.5 - elapsed * 14.0) * 0.35 * Math.sin(v * Math.PI);
              sp1.addScaledVector(_vAxisX, wave);
            }
            const r1 =
              THREE.MathUtils.lerp(1.18, 0.42, Math.pow(v, 0.85)) *
              (1 + 0.18 * Math.sin(v * 12.0 - elapsed * 14.0));
            this.primaryRibbon.setRadius(s, r1);

            // 2. Slender lower secondary wispy tendril peeling off underneath & arcing diagonally down-left
            const sp2 = this.secondaryRibbon.getSpinePoint(s);
            const secT = Math.min(1, v * 0.78);
            this.sampleHistoryAt(secT, sp2);
            const peel = Math.pow(v, 0.76);
            const dropOff = 0.5 + peel * 2.6;
            const sideCurl = (0.35 + peel * 1.15) * (1 + 0.28 * Math.sin(v * 9.5 - elapsed * 14.0));
            sp2.y = Math.max(0.24, sp2.y - dropOff);
            sp2.addScaledVector(_vAxisX, -sideCurl);
            if (s === 0) {
              sp2.copy(this.lastCoreWorldPos).addScaledVector(this.smoothedVelDir, -0.75);
              sp2.y -= 0.42;
            }
            this.secondaryRibbon.setRadius(s, THREE.MathUtils.lerp(0.5, 0.07, Math.pow(v, 0.72)));

            // 3. Upper dorsal horizontal smoke streamer whipping straight back-left behind the crown
            const sp3 = this.dorsalRibbon.getSpinePoint(s);
            const dorsalLen = 3.2 + u * 2.8;
            sp3
              .copy(this.lastCoreWorldPos)
              .addScaledVector(_vHoriz, -(0.45 + v * dorsalLen))
              .addScaledVector(WORLD_UP, 0.58 - v * 0.35 + Math.sin(v * 8.0 - elapsed * 13.0) * 0.24);
            sp3.addScaledVector(_vAxisX, Math.cos(v * 6.5 - elapsed * 10.0) * 0.22 * v);
            this.dorsalRibbon.setRadius(s, THREE.MathUtils.lerp(0.58, 0.06, Math.pow(v, 0.68)));
          }

          this.primaryRibbon.rebuildMesh(elapsed, 0.24);
          this.secondaryRibbon.rebuildMesh(elapsed, 0.3);
          this.dorsalRibbon.rebuildMesh(elapsed, 0.32);
        }

        const heightRatio = THREE.MathUtils.clamp(state.y / Math.max(1, state.leapPeakY), 0, 1);
        const shadowMidX = THREE.MathUtils.lerp(this.launchX, state.x, 0.62);
        const shadowMidZ = THREE.MathUtils.lerp(this.launchZ, state.z, 0.62);
        const horizSpan = Math.hypot(state.x - this.launchX, state.z - this.launchZ);
        this.meteorShadow.visible = true;
        this.meteorShadow.position.set(shadowMidX, 0.02, shadowMidZ);
        this.meteorShadow.rotation.y = this.launchFacing;
        this.meteorShadow.scale.set(
          THREE.MathUtils.lerp(1.15, 0.78, heightRatio),
          1,
          Math.max(1.15, 0.95 + horizSpan * 0.28),
        );
        this.shadowMat.opacity = THREE.MathUtils.lerp(0.68, 0.36, heightRatio);
      } else {
        // PHASE 3 — Huge Pointed Coiled Beast-Head Turnaround (Stage 2 gets +0.15s extra hang-time & ~1.45x swell + molten flare!)
        this.currentPhase = 3;
        const apexDur = Math.max(0.01, state.actionDuration - METEOR_ASCENT_END);
        const u = THREE.MathUtils.clamp((t - METEOR_ASCENT_END) / apexDur, 0, 1);
        this.coreGroup.visible = true;

        const coreY = state.y + 0.58;
        this.lastCoreWorldPos.set(state.x, coreY, state.z);
        this.coreGroup.position.copy(this.lastCoreWorldPos);

        // Pitch steeply downward straight toward the target landing spot
        _vPlungeDir.set(this.targetX - state.x, -coreY, this.targetZ - state.z).normalize();
        const pitchBlend = 1 - Math.pow(1 - u, 2.3);
        _vA.set(Math.sin(this.launchFacing), 0.72, Math.cos(this.launchFacing)).normalize();
        _vB.lerpVectors(_vA, _vPlungeDir, pitchBlend).normalize();
        this.smoothedVelDir.copy(_vB);
        this.orientCoreAlong(_vB);

        const swellCurve = Math.sin(u * Math.PI * 0.85);
        const stage2Boost = this.isStage2 ? 1.42 : 1.0;
        const bulk = (1.2 + 0.32 * swellCurve) * stage2Boost;
        this.coreGroup.scale.set(bulk * 1.1, bulk * 1.16, bulk * 1.06);
        // Stage 2: bright molten orange-gold flash right before locking onto target!
        const moltenSpike = this.isStage2 ? Math.pow(Math.sin(u * Math.PI), 0.75) : 0;
        this.coreSmoke.uniforms.uHeat.value = this.isStage2 ? 0.75 + 0.35 * moltenSpike : 0.0;
        this.coreSmoke.uniforms.uTurbulence.value = this.isStage2 ? 2.65 : 2.25;
        this.coreSmoke.uniforms.uErosion.value = 0.04;
        this.stage2InnerFireMesh.visible = this.isStage2;
        if (this.isStage2) {
          this.stage2InnerFireMesh.scale.setScalar(1.15 + 0.55 * moltenSpike);
          this.stage2InnerFireUniforms.uIntensity.value = 1.35 + 0.45 * moltenSpike;
          this.stage2InnerFireUniforms.uErosion.value = 0.06;
        }
        this.poseManePlumes('apex', Math.min(1, u * 1.6), elapsed);

        // Bold fierce V-shaped golden-yellow eyes glaring & blazing fiercely down at the target!
        this.eyesGroup.position.set(0, 0.14, 0.24);
        this.eyesGroup.scale.setScalar((1.4 + 0.16 * swellCurve) * eyePulse);
        const apexFlare = 1.48 + 0.32 * swellCurve;
        this.eyeLHolder.rotation.set(-0.34, Math.PI * 0.32, 0.36 + Math.sin(elapsed * 30.0) * 0.05);
        this.eyeRHolder.rotation.set(-0.34, -Math.PI * 0.32, -0.36 - Math.sin(elapsed * 30.0) * 0.05);
        this.eyeUniforms.uFlare.value = apexFlare;
        this.eyeCornerUniforms.uFlare.value = apexFlare;
        this.eyeCornerUniforms.uFade.value = 1.0;
        this.eyeCornerWispL.scale.set(1.15, (1.45 + 0.35 * swellCurve) * wispFlicker, 1);
        this.eyeCornerWispR.scale.set(1.15, (1.45 + 0.35 * swellCurve) * wispFlicker, 1);

        this.coreGroup.updateMatrixWorld(true);
        this.eyeLHolder.getWorldPosition(_vEyeL);
        this.eyeRHolder.getWorldPosition(_vEyeR);
        this.eyeTrailL.uniforms.uFade.value = 1.0;
        this.eyeTrailR.uniforms.uFade.value = 1.0;
        this.eyeTrailL.uniforms.uFlare.value = apexFlare;
        this.eyeTrailR.uniforms.uFlare.value = apexFlare;
        this.eyeTrailL.recordAndRebuild(_vEyeL, this.smoothedVelDir, dt, elapsed, 22, 0.38, 6.8);
        this.eyeTrailR.recordAndRebuild(_vEyeR, this.smoothedVelDir, dt, elapsed, 22, 0.38, 6.8);

        // Rapidly erode ascent ribbons away so the massive coiled beast-head silhouette reads crystal clear!
        if (this.primaryRibbon.mesh.visible) {
          this.primaryRibbon.uniforms.uErodeFromTail.value = 0.28 + u * 1.0;
          this.secondaryRibbon.uniforms.uErodeFromTail.value = 0.38 + u * 1.05;
          this.dorsalRibbon.uniforms.uErodeFromTail.value = 0.44 + u * 1.05;
          if (u > 0.78) {
            this.primaryRibbon.mesh.visible = false;
            this.secondaryRibbon.mesh.visible = false;
            this.dorsalRibbon.mesh.visible = false;
          }
        }

        this.meteorShadow.visible = true;
        this.meteorShadow.position.set(state.x, 0.02, state.z);
        this.meteorShadow.rotation.y = this.launchFacing;
        this.meteorShadow.scale.set(1.12, 1, 1.22);
        this.shadowMat.opacity = 0.42;
      }
    } else if (isLeapSlam) {
      // PHASE 4 — Steep Dark Smoke Column Plunge (0.56s - 0.72s)
      this.currentPhase = 4;
      this.activeCast = true;
      this.smokeMeteorGroup.visible = true;
      this.coreGroup.visible = true;
      this.secondaryRibbon.mesh.visible = false;
      this.dorsalRibbon.mesh.visible = false;

      const p = THREE.MathUtils.clamp(
        state.actionTimer / Math.max(0.01, BEAST_LEAP_SLAM_DURATION),
        0,
        1,
      );
      const coreY = Math.max(0.4, state.y + 0.48);
      this.lastCoreWorldPos.set(state.x, coreY, state.z);
      this.coreGroup.position.copy(this.lastCoreWorldPos);

      const dx = this.targetX - this.launchX;
      const dz = this.targetZ - this.launchZ;
      const apexX = this.launchX + dx * 0.58;
      const apexZ = this.launchZ + dz * 0.58;
      const apexY = Math.max(9.5, state.leapPeakY - 0.25);

      _vApex.set(apexX, apexY, apexZ);
      _vPlungeDir.set(this.targetX - apexX, -apexY, this.targetZ - apexZ).normalize();
      this.smoothedVelDir.copy(_vPlungeDir);
      this.orientCoreAlong(_vPlungeDir);

      // Fuse pointed snout & swept mane seamlessly into the roaring diagonal column (Stage 2 bigger & blazing!)
      const s2Mul = this.isStage2 ? 1.32 : 1.0;
      this.coreGroup.scale.set(1.22 * s2Mul, 1.24 * s2Mul, (1.48 + p * 0.28) * s2Mul);
      this.coreSmoke.uniforms.uHeat.value = this.isStage2 ? 0.92 : 0.0;
      this.coreSmoke.uniforms.uTurbulence.value = this.isStage2 ? 2.75 : 2.4;
      this.coreSmoke.uniforms.uErosion.value = 0.04;
      this.stage2InnerFireMesh.visible = this.isStage2;
      if (this.isStage2) {
        this.stage2InnerFireMesh.scale.set(1.12, 1.12, 1.42);
        this.stage2InnerFireUniforms.uIntensity.value = 1.45;
        this.stage2InnerFireUniforms.uErosion.value = 0.07;
      }
      this.poseManePlumes('ascent', 1, elapsed);

      this.eyesGroup.position.set(0, 0.16, 0.28);
      this.eyesGroup.scale.setScalar(1.42 * eyePulse);
      this.eyeLHolder.rotation.set(-0.28, Math.PI * 0.32, 0.32);
      this.eyeRHolder.rotation.set(-0.28, -Math.PI * 0.32, -0.32);
      this.eyeUniforms.uFlare.value = 1.62;
      this.eyeCornerUniforms.uFlare.value = 1.62;
      this.eyeCornerUniforms.uFade.value = 1.0;
      this.eyeCornerWispL.scale.set(1.15, 1.65 * wispFlicker, 1);
      this.eyeCornerWispR.scale.set(1.15, 1.65 * wispFlicker, 1);

      this.coreGroup.updateMatrixWorld(true);
      this.eyeLHolder.getWorldPosition(_vEyeL);
      this.eyeRHolder.getWorldPosition(_vEyeR);
      this.eyeTrailL.uniforms.uFade.value = 1.0;
      this.eyeTrailR.uniforms.uFade.value = 1.0;
      this.eyeTrailL.uniforms.uFlare.value = 1.65;
      this.eyeTrailR.uniforms.uFlare.value = 1.65;
      this.eyeTrailL.recordAndRebuild(_vEyeL, _vPlungeDir, dt, elapsed, 24, 0.44, 3.2);
      this.eyeTrailR.recordAndRebuild(_vEyeR, _vPlungeDir, dt, elapsed, 24, 0.44, 3.2);

      if (!this.plungeInitialized) {
        this.plungeInitialized = true;
        this.historyCount = 2;
        _vSkyTop.copy(_vApex).addScaledVector(_vPlungeDir, -4.2);
        this.history[0].copy(_vSkyTop);
        this.history[1].copy(this.lastCoreWorldPos);
      } else {
        this.pushHistoryPoint(state.x, coreY, state.z);
      }

      const skyExtend = THREE.MathUtils.lerp(2.2, this.isStage2 ? 5.6 : 4.6, p);
      _vSkyTop.copy(_vApex).addScaledVector(_vPlungeDir, -skyExtend);
      _vRingPos.copy(this.lastCoreWorldPos).addScaledVector(_vPlungeDir, -0.35);

      this.primaryRibbon.mesh.visible = true;
      this.primaryRibbon.uniforms.uErodeFromTail.value = 0.0;
      this.primaryRibbon.uniforms.uErosion.value = 0.09;
      this.primaryRibbon.uniforms.uTailFade.value = 0.22;
      this.primaryRibbon.uniforms.uHeat.value = this.isStage2 ? 0.9 : 0.0;
      this.primaryRibbon.uniforms.uTurbulence.value = this.isStage2 ? 2.45 : 2.15;
      this.populateLinearColumn(
        _vRingPos,
        _vSkyTop,
        this.isStage2 ? 2.05 : 1.56,
        this.isStage2 ? 1.52 : 1.18,
        elapsed,
        0,
      );

      this.meteorShadow.visible = true;
      this.meteorShadow.position.set(
        THREE.MathUtils.lerp(state.x, this.targetX, 0.5 + p * 0.5),
        0.02,
        THREE.MathUtils.lerp(state.z, this.targetZ, 0.5 + p * 0.5),
      );
      this.meteorShadow.rotation.y = this.launchFacing;
      this.meteorShadow.scale.set(
        THREE.MathUtils.lerp(0.95, 1.65, p),
        1,
        THREE.MathUtils.lerp(1.55, 1.95, p),
      );
      this.shadowMat.opacity = THREE.MathUtils.lerp(0.42, 0.85, p);
    } else {
      if (isLeapRecover && state.hitstop > 0) {
        this.coreGroup.visible = true;
        this.coreSmoke.uniforms.uErosion.value = 0.1;
        this.meteorShadow.visible = true;
        this.meteorShadow.position.set(this.impactX, 0.02, this.impactZ);
        this.meteorShadow.scale.set(1.85, 1, 1.85);
        this.shadowMat.opacity = 0.72;
      } else {
        this.activeCast = false;
        this.coreGroup.visible = false;
        this.stage2InnerFireMesh.visible = false;
        this.meteorShadow.visible = false;
        this.secondaryRibbon.mesh.visible = false;
        this.dorsalRibbon.mesh.visible = false;
        if (!this.columnErodeActive) {
          this.primaryRibbon.mesh.visible = false;
        }
        if (!this.eyeTrailFadeActive) {
          this.eyeTrailL.clear();
          this.eyeTrailR.clear();
        }
      }
    }

    // -------------------------------------------------------------------------
    // IMPACT COLUMN EROSION — BILLOW WIDER & SHRED TOP-TO-BOTTOM (0.00s - 0.24s)
    // -------------------------------------------------------------------------
    if (this.columnErodeActive) {
      this.columnErodeAge += dt;
      const holdTime = 0.055;
      const erodeDuration = this.impactIsStage2 ? 0.22 : 0.185;
      const baseHead = this.impactIsStage2 ? 2.1 : 1.6;
      const baseTail = this.impactIsStage2 ? 1.55 : 1.2;
      if (this.columnErodeAge <= holdTime) {
        this.columnErodeProgress = 0;
        this.primaryRibbon.uniforms.uErodeFromTail.value = 0.0;
        this.primaryRibbon.uniforms.uHeat.value = this.impactIsStage2 ? 0.9 : 0.0;
        this.populateLinearColumn(this.frozenColumnBottom, this.frozenColumnTop, baseHead, baseTail, elapsed, 0.1);
      } else {
        const ep = THREE.MathUtils.clamp((this.columnErodeAge - holdTime) / erodeDuration, 0, 1);
        this.columnErodeProgress = ep;
        const sweep = Math.pow(ep, 0.85) * 1.32;
        this.primaryRibbon.uniforms.uErodeFromTail.value = sweep;
        this.primaryRibbon.uniforms.uErosion.value = 0.09 + ep * 0.52;
        this.primaryRibbon.uniforms.uHeat.value = this.impactIsStage2 ? Math.max(0, 0.9 * (1 - ep * 1.45)) : 0.0;
        this.populateLinearColumn(
          this.frozenColumnBottom,
          this.frozenColumnTop,
          baseHead + ep * 0.65,
          baseTail + ep * 0.78,
          elapsed,
          0.15 + ep * 0.68,
        );
        if (ep >= 1) {
          this.columnErodeActive = false;
          this.primaryRibbon.mesh.visible = false;
        }
      }
    }

    // -------------------------------------------------------------------------
    // IMPACT BURST — BRIEF GLINT + STAGE 2 WAVE 1 BLAZING FLASH + 28 WAVE BILLOWS
    // -------------------------------------------------------------------------
    if (this.impactActive) {
      this.impactAge += dt;
      const s2 = this.impactIsStage2;

      const glintDur = s2 ? 0.18 : 0.14;
      const rMul = this.impactRadiusMul;
      const szMul = Math.min(1.22, 1 + (rMul - 1) * 0.14);
      if (this.impactAge < glintDur) {
        const fp = this.impactAge / glintDur;
        this.impactGlintGroup.visible = true;
        const baseS = (s2 ? 1.45 : 0.9) * rMul;
        const pop =
          fp < 0.28
            ? baseS + (fp / 0.28) * 0.7 * rMul
            : baseS + (0.7 - ((fp - 0.28) / 0.72) * 0.85) * rMul;
        this.impactGlintGroup.scale.set(pop, 1, pop);
        this.impactGlintGroup.rotation.y = elapsed * 4.5;
        const fade = fp < 0.3 ? 1.0 : Math.max(0, 1 - (fp - 0.3) / 0.7);
        this.glintOuterMat.opacity = fade;
        this.glintInnerMat.opacity = fade;
      } else {
        this.impactGlintGroup.visible = false;
      }

      if (s2 && this.impactAge < 0.2) {
        const fp = this.impactAge / 0.2;
        this.stage2Wave1Group.visible = true;
        const ringExpand = (2.2 + 6.4 * (1 - Math.pow(1 - fp, 2.5))) * rMul;
        this.stage2Wave1RingMesh.scale.set(ringExpand, 1, ringExpand);
        this.stage2Wave1RingMesh.rotation.y = elapsed * 4.2;
        this.stage2Wave1RingUniforms.uIntensity.value = 1.45 * (1 - fp * 0.45);
        this.stage2Wave1RingUniforms.uErosion.value = 0.05 + Math.pow(fp, 1.35) * 0.94;

        const corePop =
          (fp < 0.26 ? 1.5 + (fp / 0.26) * 0.95 : 2.45 * (1 - (fp - 0.26) * 0.45)) * szMul;
        this.stage2Wave1CoreMesh.scale.set(corePop, corePop * 0.74, corePop);
        this.stage2Wave1CoreUniforms.uIntensity.value = 1.45 * (1 - fp * 0.55);
        this.stage2Wave1CoreUniforms.uErosion.value = 0.06 + Math.pow(fp, 1.15) * 0.95;
      } else {
        this.stage2Wave1Group.visible = false;
      }

      const burstDuration = s2 ? 0.96 : 0.85;
      if (this.impactAge < burstDuration) {
        this.billowGroup.visible = true;
        const gt = this.impactAge / burstDuration;
        const scaleMul = (s2 ? 1.28 : 1.0) * szMul;

        for (let g = 0; g < IMPACT_HEAT_GROUPS; g++) {
          const stagger = g * 0.04;
          const coolT = THREE.MathUtils.clamp((this.impactAge - stagger) / 0.48, 0, 1);
          const erodeStart = 0.28 + stagger;
          const erodeT = THREE.MathUtils.clamp(
            (this.impactAge - erodeStart) / (burstDuration - erodeStart),
            0,
            1,
          );
          const u = this.billowMaterials[g].uniforms;
          u.uHeat.value = s2 ? 0.92 * Math.pow(1 - coolT, 1.55) : 0.0;
          u.uErosion.value = 0.05 + Math.pow(erodeT, 1.35) * 0.95;
          u.uTurbulence.value = THREE.MathUtils.lerp(s2 ? 2.1 : 1.8, 1.15, gt);
        }

        for (let i = 0; i < this.billowPool.length; i++) {
          const b = this.billowPool[i];
          if (!b.active) continue;
          const localAge = this.impactAge - b.delay;
          if (localAge < 0 || localAge >= b.maxAge) {
            b.mesh.visible = false;
            continue;
          }
          b.mesh.visible = true;
          const lt = localAge / b.maxAge;

          const dragFactor = Math.exp(-b.drag * dt);
          b.vx *= dragFactor;
          b.vz *= dragFactor;
          b.vy += (b.buoyancy - b.vy * 1.45) * dt;

          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z += b.vz * dt;

          b.rotX += b.vRotX * dt * (1 - lt * 0.45);
          b.rotY += b.vRotY * dt * (1 - lt * 0.45);
          b.rotZ += b.vRotZ * dt * (1 - lt * 0.45);

          const swellEase = 1 - Math.pow(1 - Math.min(1, lt / 0.36), 2.3);
          const sc = THREE.MathUtils.lerp(b.startScale, b.peakScale, swellEase) * (1 + lt * 0.12) * scaleMul;

          b.mesh.position.set(b.x, b.y, b.z);
          b.mesh.rotation.set(b.rotX, b.rotY, b.rotZ);
          if (b.isPlume) {
            b.mesh.scale.set(sc * 0.95, sc * 1.05, sc * 1.18);
          } else {
            b.mesh.scale.set(sc * 1.06, sc * 0.88, sc * 1.06);
          }
        }
      } else {
        this.billowGroup.visible = false;
        this.impactActive = false;
      }
    }

    // -------------------------------------------------------------------------
    // STAGE 2 WAVE 2 — ROLLING GROUND-HUGGING AFTERSHOCK RING (t = 0.14s onward)
    // -------------------------------------------------------------------------
    if (this.aftershockActive) {
      this.aftershockAge += dt;
      const aMul = this.aftershockRadiusMul;
      const aSzMul = Math.min(1.22, 1 + (aMul - 1) * 0.14);
      const ringDur = 0.28;
      if (this.aftershockAge < ringDur) {
        const rp = this.aftershockAge / ringDur;
        this.stage2Wave2RingMesh.visible = true;
        const ringRad = (3.2 + 8.6 * (1 - Math.pow(1 - rp, 2.2))) * aMul;
        this.stage2Wave2RingMesh.scale.set(ringRad, 1, ringRad);
        this.stage2Wave2RingMesh.rotation.y = -elapsed * 3.5;
        this.stage2Wave2RingUniforms.uIntensity.value = 1.25 * (1 - rp * 0.55);
        this.stage2Wave2RingUniforms.uErosion.value = 0.08 + Math.pow(rp, 1.3) * 0.92;
      } else {
        this.stage2Wave2RingMesh.visible = false;
      }

      const surgeDur = 0.82;
      if (this.aftershockAge < surgeDur) {
        const st = this.aftershockAge / surgeDur;
        for (let g = 0; g < this.aftershockMaterials.length; g++) {
          const coolT = THREE.MathUtils.clamp(this.aftershockAge / 0.34, 0, 1);
          const erodeT = THREE.MathUtils.clamp((this.aftershockAge - 0.26) / (surgeDur - 0.26), 0, 1);
          this.aftershockMaterials[g].uniforms.uHeat.value = 0.62 * Math.pow(1 - coolT, 1.5);
          this.aftershockMaterials[g].uniforms.uErosion.value = 0.06 + Math.pow(erodeT, 1.3) * 0.94;
          this.aftershockMaterials[g].uniforms.uTurbulence.value = THREE.MathUtils.lerp(1.9, 1.15, st);
        }
        for (let i = 0; i < this.aftershockPool.length; i++) {
          const b = this.aftershockPool[i];
          if (!b.active) continue;
          if (this.aftershockAge >= b.maxAge) {
            b.mesh.visible = false;
            continue;
          }
          b.mesh.visible = true;
          const lt = this.aftershockAge / b.maxAge;
          const dragFactor = Math.exp(-b.drag * dt);
          b.vx *= dragFactor;
          b.vz *= dragFactor;
          b.vy += (b.buoyancy - b.vy * 1.5) * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z += b.vz * dt;
          b.rotX += b.vRotX * dt * (1 - lt * 0.4);
          b.rotZ += b.vRotZ * dt * (1 - lt * 0.4);

          const swell = 1 - Math.pow(1 - Math.min(1, lt / 0.35), 2.2);
          const sc = THREE.MathUtils.lerp(b.startScale, b.peakScale, swell) * aSzMul;
          b.mesh.position.set(b.x, b.y, b.z);
          b.mesh.rotation.set(b.rotX, b.rotY, b.rotZ);
          b.mesh.scale.set(sc * 1.05, sc * 0.9, sc * 1.24);
        }
      } else {
        this.stage2Wave2Group.visible = false;
        this.aftershockActive = false;
      }
    }

    // -------------------------------------------------------------------------
    // POST-IMPACT EYE TRAIL FADE-OUT (0.00s - 0.18s)
    // -------------------------------------------------------------------------
    if (this.eyeTrailFadeActive) {
      this.eyeTrailFadeAge += dt;
      const ft = THREE.MathUtils.clamp(this.eyeTrailFadeAge / 0.18, 0, 1);
      const fade = Math.pow(1 - ft, 1.4);
      this.eyeTrailL.uniforms.uFade.value = fade;
      this.eyeTrailR.uniforms.uFade.value = fade;
      this.eyeTrailL.coastAndRebuild(dt, elapsed, 0.42 * (1 - ft * 0.45));
      this.eyeTrailR.coastAndRebuild(dt, elapsed, 0.42 * (1 - ft * 0.45));
      if (ft >= 1) {
        this.eyeTrailFadeActive = false;
        this.eyeTrailL.clear();
        this.eyeTrailR.clear();
      }
    }

    const anyVisible =
      isLeapCharge ||
      this.activeCast ||
      this.launchCloudActive ||
      this.columnErodeActive ||
      this.impactActive ||
      this.aftershockActive ||
      this.eyeTrailFadeActive;
    this.smokeMeteorGroup.visible = anyVisible;
  }

  /**
   * Immediately clears any in-progress Meteor Slam launch/flight visuals (puddle, core, ribbons,
   * shadow, eye trails) when cancelled mid-launch into Wing Skim Stage 2, preventing frozen VFX
   * from reappearing on the next Meteor Charge.
   */
  public cancelActiveFlight(): void {
    this.activeCast = false;
    this.currentPhase = 0;
    this.launchCloudActive = false;
    this.launchCloudAge = 0;
    this.plungeInitialized = false;
    this.historyCount = 0;
    this.columnErodeActive = false;
    this.columnErodeAge = 0;
    this.columnErodeProgress = 0;
    this.eyeTrailFadeActive = false;
    this.eyeTrailFadeAge = 0;

    this.reticleMesh.visible = false;
    this.arcBeadsMesh.visible = false;
    this.targetSpireMesh.visible = false;
    this.coreGroup.visible = false;
    this.stage2InnerFireMesh.visible = false;
    this.launchCloudGroup.visible = false;
    this.meteorShadow.visible = false;
    this.primaryRibbon.mesh.visible = false;
    this.secondaryRibbon.mesh.visible = false;
    this.dorsalRibbon.mesh.visible = false;
    this.eyeTrailL.clear();
    this.eyeTrailR.clear();
  }

  public reset(): void {
    this.activeCast = false;
    this.isStage2 = false;
    this.impactIsStage2 = false;
    this.currentPhase = 0;
    this.launchCloudActive = false;
    this.launchCloudAge = 0;
    this.plungeInitialized = false;
    this.impactActive = false;
    this.impactAge = 0;
    this.aftershockActive = false;
    this.aftershockAge = 0;
    this.columnErodeActive = false;
    this.columnErodeAge = 0;
    this.columnErodeProgress = 0;
    this.historyCount = 0;

    this.smokeMeteorGroup.visible = false;
    this.reticleMesh.visible = false;
    this.arcBeadsMesh.visible = false;
    this.targetSpireMesh.visible = false;
    this.coreGroup.visible = false;
    this.stage2InnerFireMesh.visible = false;
    this.primaryRibbon.mesh.visible = false;
    this.secondaryRibbon.mesh.visible = false;
    this.dorsalRibbon.mesh.visible = false;
    this.launchCloudGroup.visible = false;
    this.meteorShadow.visible = false;
    this.impactGlintGroup.visible = false;
    this.billowGroup.visible = false;
    this.stage2Wave1Group.visible = false;
    this.stage2Wave2Group.visible = false;
    this.eyeTrailFadeActive = false;
    this.eyeTrailFadeAge = 0;
    this.eyeTrailL.clear();
    this.eyeTrailR.clear();
    for (let i = 0; i < this.billowPool.length; i++) {
      this.billowPool[i].active = false;
      this.billowPool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.aftershockPool.length; i++) {
      this.aftershockPool[i].active = false;
      this.aftershockPool[i].mesh.visible = false;
    }
  }

  public dispose(): void {
    this.primaryRibbon.dispose();
    this.secondaryRibbon.dispose();
    this.dorsalRibbon.dispose();
    this.eyeTrailL.dispose();
    this.eyeTrailR.dispose();
    this.shadowTex.dispose();
    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedMaterials.length = 0;
    for (const geo of this.ownedGeometries) {
      geo.dispose();
    }
    this.ownedGeometries.length = 0;
  }
}
