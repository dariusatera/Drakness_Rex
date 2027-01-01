import * as THREE from 'three';
import {
  BlazingEyeTrailUniforms,
  BlazingEyeUniforms,
  BlazingSmokeCloudUniforms,
  createBlazingEyeMaterial,
  createBlazingEyeTrailMaterial,
  createBlazingSmokeCloudMaterial,
  createMeteorSmokeRibbonMaterial,
  createShadowWingEdgeMaterial,
  MeteorRibbonUniforms,
} from './shaders';
import { BEAST_WING_MELT_END, BeastState } from './types';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const ISO_CAM_DIR = new THREE.Vector3(1, 1, 1).normalize();
const RIBBON_SEGMENTS = 28;
const RIBBON_RADIAL = 10;
const RIBBON_HISTORY_CAP = 24;
const RIBBON_MIN_STEP_SQ = 0.38 * 0.38;
const EYE_TRAIL_SEGMENTS = 14;
const EYE_HISTORY_CAP = 20;
const LAUNCH_PUFF_COUNT = 6;

const _vTan = new THREE.Vector3();
const _vNextTan = new THREE.Vector3();
const _vNorm = new THREE.Vector3();
const _vBinorm = new THREE.Vector3();
const _vRotAxis = new THREE.Vector3();
const _qTransport = new THREE.Quaternion();
const _vEyeTan = new THREE.Vector3();
const _vEyeSide = new THREE.Vector3();
const _vEyeCenter = new THREE.Vector3();
const _vTipL = new THREE.Vector3();
const _vTipR = new THREE.Vector3();
const _vTail = new THREE.Vector3();
const _vEyeL = new THREE.Vector3();
const _vEyeR = new THREE.Vector3();
const _vFwd = new THREE.Vector3();

/**
 * Generates a crisp 64x64 (16x16 pixel-art grid, NearestFilter) swept-wing ground shadow
 * texture so the low-altitude Shadow-Wing silhouette glides clearly across the meadow.
 */
function createPixelWingShadowTexture(): THREE.CanvasTexture {
  const cellRes = 24;
  const pxScale = 4;
  const size = cellRes * pxScale;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  for (let py = 0; py < cellRes; py++) {
    for (let px = 0; px < cellRes; px++) {
      // nx in [-1..1] across wingspan, ny in [-1..1] front (-1) to tail (+1)
      const nx = ((px + 0.5) / cellRes) * 2 - 1;
      const ny = ((py + 0.5) / cellRes) * 2 - 1;
      const ax = Math.abs(nx);

      // Swept pterosaur/wyvern wing envelope + central fuselage/tail
      const leadEdgeY = -0.35 + ax * 0.72;
      const trailEdgeY = 0.22 + ax * 0.52 - Math.pow(ax, 2.2) * 0.34;
      const inWing = ax < 0.94 && ny >= leadEdgeY && ny <= trailEdgeY;
      const inBody = Math.hypot(nx / 0.22, (ny + 0.08) / 0.74) < 1.0;

      if (!inWing && !inBody) continue;

      const edgeSoft =
        inBody
          ? Math.hypot(nx / 0.22, (ny + 0.08) / 0.74)
          : Math.max(
              ax / 0.94,
              Math.abs(ny - (leadEdgeY + trailEdgeY) * 0.5) /
                Math.max(0.08, (trailEdgeY - leadEdgeY) * 0.5),
            );

      if (edgeSoft < 0.62) {
        ctx.fillStyle = 'rgba(14, 10, 24, 0.64)';
      } else if (edgeSoft < 0.84) {
        ctx.fillStyle = 'rgba(22, 16, 36, 0.42)';
      } else {
        ctx.fillStyle = 'rgba(34, 26, 52, 0.20)';
      }
      ctx.fillRect(px * pxScale, py * pxScale, pxScale, pxScale);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a sleek horned Shadow-Wyvern / Pterosaur head & tapered neck snout (`+Z` forward).
 */
function buildWingHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1.0, 16, 12);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    if (z > 0) {
      // Razor-sharp aerodynamic beak/snout slicing forward along +Z
      const t = z;
      const taper = Math.pow(1 - t * 0.78, 0.88);
      x *= 0.84 * taper;
      y = y * (0.64 * taper) + Math.sin(t * Math.PI) * 0.14 * (y > 0 ? 1 : 0.2);
      z = t * 2.35;
    } else {
      // Swept-back predatory crest crown tapering cleanly into neck/shoulders
      const t = -z;
      x *= 0.88 * (1 - t * 0.28);
      const crestLift = y > 0.2 ? Math.pow(t, 1.35) * 0.62 : 0;
      y = y * (0.72 * (1 - t * 0.18)) + crestLift;
      z = -t * 1.75;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a streamlined predatory thorax & tapered tail-keel body (`+Z` chest to `-Z` tail).
 */
function buildWingTorsoGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1.0, 14, 10);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    if (z > 0) {
      x *= 1.02 * (1 - z * 0.35);
      y *= 0.62 * (1 - z * 0.25);
      z *= 1.55;
    } else {
      const t = -z;
      const taper = Math.pow(1 - t * 0.82, 0.9);
      x *= 0.95 * taper;
      y *= 0.56 * taper;
      z = -t * 2.85;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a smooth, sweeping razor-sharp curved 3D wing blade extending along `+X` (span)
 * with swept-back scythe leading edge (`-Z` sweep), aerodynamic camber, and razor wingtip.
 * Mirror via `scale.x = -1` for exact left/right symmetry!
 */
function buildSweptWingBladeGeometry(
  span = 3.65,
  rootChord = 1.85,
  sweepBack = 2.35,
  archY = 0.36,
  thickness = 0.22,
): THREE.BufferGeometry {
  const spanSegs = 12;
  const chordSegs = 6;
  const ringVerts = chordSegs * 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s <= spanSegs; s++) {
    const u = s / spanSegs; // 0 = wing shoulder, 1 = razor wingtip
    const x = u * span;
    // Slight forward elbow bend at u ~ 0.32, then fierce scythe sweep backward to tip
    const zLead = Math.sin(u * Math.PI * 0.65) * 0.38 - Math.pow(u, 1.48) * sweepBack;
    // Taper chord gracefully into a blazing razor tip (with feathered mid-wing fullness)
    const chord =
      rootChord * Math.pow(Math.max(0.06, 1 - u * 0.88), 0.72) * (1 + Math.sin(u * Math.PI) * 0.14);
    const yArch = Math.sin(u * Math.PI * 0.82) * archY - Math.pow(u, 2.2) * 0.12;
    const thick = thickness * Math.max(0.14, 1 - u * 0.84);

    for (let c = 0; c < ringVerts; c++) {
      const ang = (c / ringVerts) * Math.PI * 2;
      // 0 = leading edge, PI = trailing edge
      const chordFrac = (1 - Math.cos(ang)) * 0.5; // 0..1 along chord
      const z = zLead - chordFrac * chord;
      const camber = Math.sin(chordFrac * Math.PI) * 0.12 * (1 - u * 0.5);
      const y = yArch + camber + Math.sin(ang) * thick * (1 - chordFrac * 0.45);
      positions.push(x, y, z);
      uvs.push(u, chordFrac);
    }
  }

  for (let s = 0; s < spanSegs; s++) {
    for (let c = 0; c < ringVerts; c++) {
      const nextC = (c + 1) % ringVerts;
      const a = s * ringVerts + c;
      const b = (s + 1) * ringVerts + c;
      const d = s * ringVerts + nextC;
      const e = (s + 1) * ringVerts + nextC;
      indices.push(a, b, d);
      indices.push(b, e, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a sleek tapering smoke-pinion / feather-tongue plume sweeping along `-Z`.
 */
function buildWingPinionGeometry(
  length = 2.4,
  rx = 0.42,
  ry = 0.24,
  curlY = 0.22,
): THREE.BufferGeometry {
  const segs = 10;
  const radial = 8;
  const ringCount = segs + 1;
  const vertPerRing = radial + 1;
  const positions = new Float32Array(ringCount * vertPerRing * 3);
  const uvs = new Float32Array(ringCount * vertPerRing * 2);
  const indices: number[] = [];

  for (let s = 0; s < ringCount; s++) {
    const t = s / segs;
    const z = -t * length;
    const cy = Math.pow(t, 1.5) * curlY;
    const rootRound = s === 0 ? 0.05 : Math.sin(Math.min(1, t * 5.0) * Math.PI * 0.5);
    const taper = Math.pow(Math.max(0.02, 1 - t), 0.85);
    const crx = rx * rootRound * taper;
    const cry = ry * rootRound * taper;

    for (let r = 0; r < vertPerRing; r++) {
      const u = r / radial;
      const theta = u * Math.PI * 2;
      const idx = s * vertPerRing + r;
      positions[idx * 3] = Math.cos(theta) * crx;
      positions[idx * 3 + 1] = cy + Math.sin(theta) * cry;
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
 * Sharp slanted predatory V-eye geometry matching `SmokeMeteorForm`.
 */
function buildWingEyeGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.42, 0.14);
  shape.lineTo(0.45, -0.08);
  shape.lineTo(0.14, -0.22);
  shape.lineTo(-0.34, -0.04);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: false });
  geo.center();
  return geo;
}

/**
 * Zero-allocation Bishop parallel-transport contrail smoke ribbon updated in-place from a
 * live world-space sliding position history buffer (left wingtip, right wingtip, central tail).
 */
class DynamicWingRibbon {
  public readonly mesh: THREE.Mesh;
  public readonly uniforms: MeteorRibbonUniforms;
  public readonly geometry: THREE.BufferGeometry;

  private readonly segments: number;
  private readonly radial: number;
  private readonly positions: Float32Array;
  private readonly normals: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly normAttr: THREE.BufferAttribute;
  private readonly history: THREE.Vector3[] = [];
  private readonly spine: THREE.Vector3[] = [];
  private readonly radii: Float32Array;
  private historyCount = 0;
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

    for (let i = 0; i < RIBBON_HISTORY_CAP; i++) {
      this.history.push(new THREE.Vector3());
    }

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
        // Outward-facing CCW winding matching +N_outward so gl_FrontFacing is TRUE on the exterior
        // and the 3-tone cel-shaded smoke receives sunlit rim & midtone lighting cleanly!
        indices.push(a, d, b);
        indices.push(b, d, c);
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

  public resetAt(pos: THREE.Vector3): void {
    this.historyCount = 1;
    this.history[0].copy(pos);
    this.uniforms.uErodeFromTail.value = 0;
    this.mesh.visible = false;
  }

  public clear(): void {
    this.historyCount = 0;
    this.mesh.visible = false;
  }

  public recordAndRebuild(
    anchorPos: THREE.Vector3,
    perpDirX: number,
    perpDirZ: number,
    dt: number,
    elapsed: number,
    rootR: number,
    peakR: number,
    tailR: number,
    curlAmp = 0.32,
  ): void {
    // Let older trail segments rise softly like warm turbulent contrail smoke (keep head locked!)
    for (let i = 0; i < this.historyCount - 1; i++) {
      const ageFrac = 1 - i / Math.max(1, this.historyCount - 1);
      this.history[i].y += (0.45 + ageFrac * 1.35) * dt;
    }

    // Distance-based sampling: uniform smoothness across 60Hz/120Hz/144Hz with live head locked to anchorPos!
    if (this.historyCount === 0) {
      this.history[0].copy(anchorPos);
      this.historyCount = 1;
    } else if (this.historyCount === 1) {
      if (this.history[0].distanceToSquared(anchorPos) >= 0.04) {
        this.history[1].copy(anchorPos);
        this.historyCount = 2;
      }
    } else {
      const prevSample = this.history[this.historyCount - 2];
      if (prevSample.distanceToSquared(anchorPos) >= RIBBON_MIN_STEP_SQ) {
        if (this.historyCount < RIBBON_HISTORY_CAP) {
          this.history[this.historyCount].copy(anchorPos);
          this.historyCount++;
        } else {
          for (let i = 0; i < RIBBON_HISTORY_CAP - 1; i++) {
            this.history[i].copy(this.history[i + 1]);
          }
          this.history[RIBBON_HISTORY_CAP - 1].copy(anchorPos);
        }
      } else {
        this.history[this.historyCount - 1].copy(anchorPos);
      }
    }

    if (this.historyCount < 2) {
      this.mesh.visible = false;
      return;
    }

    let totalLen = 0;
    for (let i = 1; i < this.historyCount; i++) {
      totalLen += this.history[i].distanceTo(this.history[i - 1]);
    }
    if (totalLen < 0.25) {
      this.mesh.visible = false;
      return;
    }

    this.mesh.visible = true;
    const lenScale = THREE.MathUtils.clamp(totalLen / 2.2, 0.22, 1.0);
    const effPeakR = THREE.MathUtils.lerp(rootR, peakR, lenScale);
    const rings = this.segments + 1;
    const lastIdx = this.historyCount - 1;

    for (let s = 0; s < rings; s++) {
      const v = s / this.segments; // 0 = tucked cleanly inside wingtip/tail, 1 = wispy trailing tail
      const idxFloat = (1 - v) * lastIdx;
      const i1 = Math.min(lastIdx, Math.floor(idxFloat));
      const i2 = Math.min(lastIdx, i1 + 1);
      const t = idxFloat - i1;

      if (this.historyCount >= 4) {
        // Zero-allocation Catmull-Rom interpolation for butter-smooth curves with zero polygonal kinks
        const p0 = this.history[Math.max(0, i1 - 1)];
        const p1 = this.history[i1];
        const p2 = this.history[i2];
        const p3 = this.history[Math.min(lastIdx, i2 + 1)];
        const t2 = t * t;
        const t3 = t2 * t;
        this.spine[s].set(
          0.5 *
            (2 * p1.x +
              (-p0.x + p2.x) * t +
              (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
              (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
          0.5 *
            (2 * p1.y +
              (-p0.y + p2.y) * t +
              (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
              (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
          0.5 *
            (2 * p1.z +
              (-p0.z + p2.z) * t +
              (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
              (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
        );
      } else {
        this.spine[s].lerpVectors(this.history[i1], this.history[i2], t);
      }

      // Zero displacement at v = 0 so the ribbon stays locked 100% seamlessly to the wingtip,
      // then grows into an organic 3D vortex S-wave as smoke trails behind!
      const waveEnv = Math.pow(v, 1.35) * lenScale;
      const lateralWave = Math.sin(v * 9.5 - elapsed * 20.0 + this.wavePhase) * curlAmp * waveEnv;
      const vertWave = Math.cos(v * 8.0 - elapsed * 17.0 + this.wavePhase * 1.3) * curlAmp * 0.6 * waveEnv;
      this.spine[s].x += perpDirX * lateralWave;
      this.spine[s].z += perpDirZ * lateralWave;
      this.spine[s].y += vertWave;

      // Seamless pinched head (rootR -> effPeakR across v = 0..0.28) then organic billowing taper -> tailR
      // Eliminates any blunt flat cut-off edge where the ribbon leaves the wingtip!
      if (v < 0.28) {
        const j = v / 0.28;
        const smoothJoin = j * j * (3 - 2 * j);
        this.radii[s] = THREE.MathUtils.lerp(rootR, effPeakR, smoothJoin);
      } else {
        const tailT = (v - 0.28) / 0.72;
        const billow = 1 + Math.sin(tailT * Math.PI) * 0.26;
        this.radii[s] = THREE.MathUtils.lerp(effPeakR, tailR, Math.pow(tailT, 0.85)) * billow;
      }
    }

    this.rebuildGeometry(elapsed, 0.38);
  }

  public coastAndErode(dt: number, elapsed: number, erodeProgress: number): void {
    if (this.historyCount < 2 || erodeProgress >= 1.28) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    this.uniforms.uErodeFromTail.value = erodeProgress;
    const rings = this.segments + 1;
    for (let s = 0; s < rings; s++) {
      const v = s / this.segments;
      this.spine[s].y += (1.1 + v * 1.8) * dt;
      this.radii[s] *= 1 + dt * 0.65;
    }
    this.rebuildGeometry(elapsed, 0.34);
  }

  private rebuildGeometry(elapsed: number, billowAmp: number): void {
    const ringCount = this.segments + 1;
    const vertPerRing = this.radial + 1;

    _vTan.copy(this.spine[1]).sub(this.spine[0]);
    if (_vTan.lengthSq() < 1e-6) {
      _vTan.set(0, 0, -1);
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
            Math.sin(theta * 2 + v * 9.0 - elapsed * 15.0 + this.wavePhase) *
            (0.4 + 0.6 * Math.sin(v * Math.PI));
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
 * Zero-allocation camera-facing blazing golden eye-streak ribbon for the winged predator.
 */
class WingEyeTrail {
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

    for (let i = 0; i < EYE_HISTORY_CAP; i++) {
      this.history.push(new THREE.Vector3());
    }

    const ringCount = segments + 1;
    this.positions = new Float32Array(ringCount * 2 * 3);
    const uvs = new Float32Array(ringCount * 2 * 2);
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

  public recordAndRebuild(
    eyePos: THREE.Vector3,
    driftDir: THREE.Vector3,
    dt: number,
    elapsed: number,
    headWidth: number,
  ): void {
    for (let i = 0; i < this.historyCount; i++) {
      const ageFrac = 1 - i / Math.max(1, this.historyCount);
      this.history[i].addScaledVector(driftDir, -3.5 * dt * (0.4 + ageFrac * 0.6));
      this.history[i].y += 0.95 * dt * ageFrac;
    }

    this.sampleTimer -= dt;
    if (this.historyCount === 0) {
      this.history[0].copy(eyePos);
      this.historyCount = 1;
    } else if (this.sampleTimer <= 0) {
      this.sampleTimer = 0.012;
      if (this.historyCount < EYE_HISTORY_CAP) {
        this.history[this.historyCount].copy(eyePos);
        this.historyCount++;
      } else {
        for (let i = 0; i < EYE_HISTORY_CAP - 1; i++) {
          this.history[i].copy(this.history[i + 1]);
        }
        this.history[EYE_HISTORY_CAP - 1].copy(eyePos);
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
      const v = s / this.segments;
      const idxFloat = (1 - v) * (this.historyCount - 1);
      const i0 = Math.floor(idxFloat);
      const i1 = Math.min(this.historyCount - 1, i0 + 1);
      const frac = idxFloat - i0;
      this.spine[s].lerpVectors(this.history[i0], this.history[i1], frac);
    }
    this.buildQuadStrip(elapsed, headWidth);
  }

  public coastAndRebuild(dt: number, elapsed: number, headWidth: number): void {
    if (this.historyCount < 2) {
      this.mesh.visible = false;
      return;
    }
    for (let s = 0; s <= this.segments; s++) {
      const v = s / this.segments;
      this.spine[s].y += (1.1 + v * 1.6) * dt;
    }
    this.buildQuadStrip(elapsed, headWidth);
  }

  private buildQuadStrip(elapsed: number, headWidth: number): void {
    const rings = this.segments + 1;
    for (let s = 0; s < rings; s++) {
      const v = s / this.segments;
      if (s === 0) _vEyeTan.copy(this.spine[1]).sub(this.spine[0]);
      else if (s === rings - 1) _vEyeTan.copy(this.spine[s]).sub(this.spine[s - 1]);
      else _vEyeTan.copy(this.spine[s + 1]).sub(this.spine[s - 1]);

      if (_vEyeTan.lengthSq() < 1e-6) _vEyeTan.set(0, 0, -1);
      else _vEyeTan.normalize();

      _vEyeSide.crossVectors(_vEyeTan, ISO_CAM_DIR);
      if (_vEyeSide.lengthSq() < 1e-6) _vEyeSide.crossVectors(_vEyeTan, WORLD_UP);
      if (_vEyeSide.lengthSq() < 1e-6) _vEyeSide.set(1, 0, 0);
      else _vEyeSide.normalize();

      const wave = Math.sin(v * 12.0 - elapsed * 26.0 + this.wavePhase) * 0.12 * Math.pow(v, 0.7);
      const halfW = headWidth * (1 - v * 0.78);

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

export interface WingFlightTelemetry {
  active: boolean;
  melting: boolean;
  skimming: boolean;
  trailsDissolving: boolean;
}

/**
 * Dedicated pre-allocated `smokeWingGroup` rig for Comet Dash Stage 2 ("Blazing Shadow-Wing Skim"):
 * - Horned/crested predatory dark-smoke head with blazing HDR golden eyes & dual camera-facing eye trails
 * - Razor-sharp swept 3-tone charcoal-violet smoke wings (`wingspan ~7.2u`) edged in blazing molten fire
 * - 3 pooled Bishop-frame smoke contrail ribbons (`leftWingtip`, `rightWingtip`, central `tail`)
 * - Crisp pixel-art winged ground shadow (`y = 0.025`) gliding flush over the meadow
 * - Zero per-cast geometry or material allocation for locked 60 FPS!
 */
export class SmokeWingForm {
  public readonly smokeWingGroup = new THREE.Group();

  private readonly bodyGroup = new THREE.Group();
  private readonly wingPivotL = new THREE.Group();
  private readonly wingPivotR = new THREE.Group();
  private readonly launchCloudGroup = new THREE.Group();

  private readonly coreSmoke: { material: THREE.Material; uniforms: BlazingSmokeCloudUniforms };
  private readonly blazingWingSmoke: { material: THREE.Material; uniforms: BlazingSmokeCloudUniforms };
  private readonly launchCloudSmoke: { material: THREE.Material; uniforms: BlazingSmokeCloudUniforms };
  private readonly eyeUniforms: BlazingEyeUniforms;
  private readonly eyeCornerUniforms: BlazingEyeUniforms;
  private readonly eyeL: THREE.Mesh;
  private readonly eyeR: THREE.Mesh;
  private readonly eyeCornerWispL: THREE.Mesh;
  private readonly eyeCornerWispR: THREE.Mesh;
  private readonly eyeTrailL: WingEyeTrail;
  private readonly eyeTrailR: WingEyeTrail;

  private readonly wingTipAnchorL = new THREE.Object3D();
  private readonly wingTipAnchorR = new THREE.Object3D();
  private readonly tailAnchor = new THREE.Object3D();

  private readonly leftWingtipRibbon: DynamicWingRibbon;
  private readonly rightWingtipRibbon: DynamicWingRibbon;
  private readonly tailRibbon: DynamicWingRibbon;

  private readonly wingShadow: THREE.Mesh;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly shadowTex: THREE.CanvasTexture;

  private readonly launchPuffs: Array<{
    mesh: THREE.Mesh;
    baseX: number;
    baseY: number;
    baseZ: number;
    baseScale: number;
    phase: number;
  }> = [];

  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  private launchCloudActive = false;
  private launchCloudAge = 0;
  private trailsDissolving = false;
  private trailsDissolveAge = 0;
  private activeSkim = false;
  private wasWingDash = false;
  private readonly lastCoreWorldPos = new THREE.Vector3();
  private readonly lastTipLWorldPos = new THREE.Vector3();
  private readonly lastTipRWorldPos = new THREE.Vector3();

  constructor() {
    this.smokeWingGroup.name = 'smokeWingGroup';
    this.smokeWingGroup.visible = false;

    const headGeo = buildWingHeadGeometry();
    const torsoGeo = buildWingTorsoGeometry();
    const innerWingGeo = buildSweptWingBladeGeometry(2.55, 1.95, 1.55, 0.28, 0.24);
    const outerWingGeo = buildSweptWingBladeGeometry(3.62, 1.52, 2.32, 0.36, 0.18);
    const pinionGeo = buildWingPinionGeometry(2.15, 0.38, 0.22, 0.18);
    const hornGeo = buildWingPinionGeometry(1.45, 0.24, 0.2, 0.38);
    const eyeGeo = buildWingEyeGeometry();
    const eyeWispGeo = buildWingPinionGeometry(1.05, 0.14, 0.08, 0.12);
    const puffGeo = new THREE.SphereGeometry(1.0, 12, 9);
    this.ownedGeometries.push(
      headGeo,
      torsoGeo,
      innerWingGeo,
      outerWingGeo,
      pinionGeo,
      hornGeo,
      eyeGeo,
      eyeWispGeo,
      puffGeo,
    );

    // 1. Deep 3-tone charcoal-violet smoke core (~80% dark inky smoke, strictly < 0.85 luminance!)
    this.coreSmoke = createBlazingSmokeCloudMaterial({
      displacement: 0.2,
      speed: 3.1,
      erosion: 0.05,
      heat: 0.14,
      silhouetteErode: 0.28,
      coreHex: '#09070f',
      midHex: '#140f1d',
      rimHex: '#4e406b',
    });
    this.ownedMaterials.push(this.coreSmoke.material);

    // 2. Dark smoke outer wing blades with razor-thin HDR molten orange-gold rims & tips (ZERO whiteout!)
    this.blazingWingSmoke = createShadowWingEdgeMaterial({
      displacement: 0.18,
      speed: 3.6,
      heat: 0.78,
      silhouetteErode: 0.32,
    });
    this.ownedMaterials.push(this.blazingWingSmoke.material);

    // Head, twin swept horns & streamlined thorax/tail
    const headMesh = new THREE.Mesh(headGeo, this.coreSmoke.material);
    headMesh.position.set(0, 0.22, 1.38);
    headMesh.scale.set(0.86, 0.82, 0.92);
    headMesh.frustumCulled = false;
    this.bodyGroup.add(headMesh);

    for (const side of [-1, 1]) {
      const horn = new THREE.Mesh(hornGeo, this.blazingWingSmoke.material);
      horn.position.set(side * 0.42, 0.48, 0.95);
      horn.rotation.set(0.24, side * 0.28, side * -0.18);
      horn.frustumCulled = false;
      this.bodyGroup.add(horn);
    }

    const torsoMesh = new THREE.Mesh(torsoGeo, this.coreSmoke.material);
    torsoMesh.position.set(0, 0.05, -0.15);
    torsoMesh.frustumCulled = false;
    this.bodyGroup.add(torsoMesh);

    // Dorsal ridge smoke plumes flowing back along the spine
    for (let i = 0; i < 2; i++) {
      const dorsal = new THREE.Mesh(pinionGeo, i === 0 ? this.coreSmoke.material : this.blazingWingSmoke.material);
      dorsal.position.set(0, 0.46 - i * 0.12, 0.25 - i * 0.95);
      dorsal.rotation.set(0.22, 0, 0);
      dorsal.scale.set(0.85, 0.95, 1.15);
      dorsal.frustumCulled = false;
      this.bodyGroup.add(dorsal);
    }

    // 3. Blazing HDR Golden Predator Eyes + Corner Flame Wisps + Dual Eye Trails
    const eyeBundle = createBlazingEyeMaterial();
    this.eyeUniforms = eyeBundle.uniforms;
    this.ownedMaterials.push(eyeBundle.material);

    const eyeCornerBundle = createBlazingEyeMaterial();
    this.eyeCornerUniforms = eyeCornerBundle.uniforms;
    this.ownedMaterials.push(eyeCornerBundle.material);

    this.eyeL = new THREE.Mesh(eyeGeo, eyeBundle.material);
    this.eyeL.position.set(0.54, 0.34, 1.88);
    this.eyeL.rotation.set(0.06, 0.62, -0.18);
    this.eyeL.scale.set(0.76, 0.72, 0.76);
    this.eyeL.frustumCulled = false;

    this.eyeR = new THREE.Mesh(eyeGeo, eyeBundle.material);
    this.eyeR.position.set(-0.54, 0.34, 1.88);
    this.eyeR.rotation.set(0.06, -0.62, 0.18);
    this.eyeR.scale.set(-0.76, 0.72, 0.76);
    this.eyeR.frustumCulled = false;

    this.eyeCornerWispL = new THREE.Mesh(eyeWispGeo, eyeCornerBundle.material);
    this.eyeCornerWispL.position.set(0.62, 0.42, 1.56);
    this.eyeCornerWispL.rotation.set(0.14, 0.28, -0.15);
    this.eyeCornerWispL.frustumCulled = false;

    this.eyeCornerWispR = new THREE.Mesh(eyeWispGeo, eyeCornerBundle.material);
    this.eyeCornerWispR.position.set(-0.62, 0.42, 1.56);
    this.eyeCornerWispR.rotation.set(0.14, -0.28, 0.15);
    this.eyeCornerWispR.frustumCulled = false;

    this.bodyGroup.add(this.eyeL, this.eyeR, this.eyeCornerWispL, this.eyeCornerWispR);

    this.eyeTrailL = new WingEyeTrail(EYE_TRAIL_SEGMENTS, createBlazingEyeTrailMaterial(), 0.4);
    this.eyeTrailR = new WingEyeTrail(EYE_TRAIL_SEGMENTS, createBlazingEyeTrailMaterial(), 2.9);
    this.smokeWingGroup.add(this.eyeTrailL.mesh, this.eyeTrailR.mesh);

    // 4. Swept Razor-Sharp Dark-Smoke Wings (Wingspan ~7.2 world units, Left = +X, Right = -X)
    const populateWingSide = (pivot: THREE.Group, sideSign: 1 | -1, tipAnchor: THREE.Object3D) => {
      pivot.position.set(sideSign * 0.28, 0.18, 0.45);
      const mirrorWrap = new THREE.Group();
      mirrorWrap.scale.x = sideSign;
      pivot.add(mirrorWrap);

      // Inner dark smoke shoulder/membrane blade
      const innerBlade = new THREE.Mesh(innerWingGeo, this.coreSmoke.material);
      innerBlade.position.set(0, 0.04, 0.12);
      innerBlade.frustumCulled = false;
      mirrorWrap.add(innerBlade);

      // Outer razor swept wing blade glowing molten orange-gold along fiery edges
      const outerBlade = new THREE.Mesh(outerWingGeo, this.blazingWingSmoke.material);
      outerBlade.position.set(0.12, 0.0, 0.06);
      outerBlade.frustumCulled = false;
      mirrorWrap.add(outerBlade);

      // 3 layered swept dark-smoke & fiery trailing pinions fanning along the wing
      const pinionSpecs: Array<{ pos: [number, number, number]; rotY: number; scale: number; hot: boolean }> = [
        { pos: [1.25, -0.02, -0.68], rotY: -0.22, scale: 0.95, hot: false },
        { pos: [2.35, 0.08, -1.25], rotY: -0.32, scale: 1.05, hot: true },
        { pos: [3.35, 0.14, -1.92], rotY: -0.44, scale: 1.18, hot: true },
      ];
      for (const ps of pinionSpecs) {
        const pinion = new THREE.Mesh(
          pinionGeo,
          ps.hot ? this.blazingWingSmoke.material : this.coreSmoke.material,
        );
        pinion.position.set(ps.pos[0], ps.pos[1], ps.pos[2]);
        pinion.rotation.set(0.06, ps.rotY, 0);
        pinion.scale.setScalar(ps.scale);
        pinion.frustumCulled = false;
        mirrorWrap.add(pinion);
      }

      // Anchor tucked slightly forward inside the outer wing blade so the smoke contrail flows seamlessly out!
      tipAnchor.position.set(3.18, 0.12, -1.68);
      mirrorWrap.add(tipAnchor);
    };

    populateWingSide(this.wingPivotL, 1, this.wingTipAnchorL);
    populateWingSide(this.wingPivotR, -1, this.wingTipAnchorR);

    this.tailAnchor.position.set(0, 0.04, -1.85);
    this.bodyGroup.add(this.wingPivotL, this.wingPivotR, this.tailAnchor);
    this.bodyGroup.visible = false;
    this.smokeWingGroup.add(this.bodyGroup);

    // 5. Three Seamless Billowing 3-Tone Smoke Contrail Ribbons (root-pinned, outward-lit, ragged FBM edges!)
    this.leftWingtipRibbon = new DynamicWingRibbon(
      RIBBON_SEGMENTS,
      RIBBON_RADIAL,
      createMeteorSmokeRibbonMaterial({
        displacement: 0.34,
        speed: 3.6,
        erosion: 0.12,
        tailFade: 0.5,
        heat: 0.4,
        silhouetteErode: 0.62,
        rootPin: true,
        coreHex: '#140f1d',
        midHex: '#28203d',
        rimHex: '#4e406b',
      }),
      0.5,
    );
    this.rightWingtipRibbon = new DynamicWingRibbon(
      RIBBON_SEGMENTS,
      RIBBON_RADIAL,
      createMeteorSmokeRibbonMaterial({
        displacement: 0.34,
        speed: 3.6,
        erosion: 0.12,
        tailFade: 0.5,
        heat: 0.4,
        silhouetteErode: 0.62,
        rootPin: true,
        coreHex: '#140f1d',
        midHex: '#28203d',
        rimHex: '#4e406b',
      }),
      3.4,
    );
    this.tailRibbon = new DynamicWingRibbon(
      RIBBON_SEGMENTS,
      RIBBON_RADIAL,
      createMeteorSmokeRibbonMaterial({
        displacement: 0.38,
        speed: 3.2,
        erosion: 0.11,
        tailFade: 0.48,
        heat: 0.22,
        silhouetteErode: 0.58,
        rootPin: true,
        coreHex: '#140f1d',
        midHex: '#28203d',
        rimHex: '#4e406b',
      }),
      1.8,
    );
    this.smokeWingGroup.add(
      this.leftWingtipRibbon.mesh,
      this.rightWingtipRibbon.mesh,
      this.tailRibbon.mesh,
    );

    // 6. Launch Unfurl Cloud Group (6 pooled dark-smoke puffs with subtle amber edge hiding Phase 1 melt!)
    this.launchCloudSmoke = createBlazingSmokeCloudMaterial({
      displacement: 0.26,
      speed: 3.0,
      erosion: 0.08,
      heat: 0.34,
      silhouetteErode: 0.34,
      coreHex: '#09070f',
      midHex: '#28203d',
      rimHex: '#4e406b',
    });
    this.ownedMaterials.push(this.launchCloudSmoke.material);

    for (let i = 0; i < LAUNCH_PUFF_COUNT; i++) {
      const ang = (i / LAUNCH_PUFF_COUNT) * Math.PI * 2;
      const rad = i === 0 ? 0.2 : 1.15 + (i % 2) * 0.55;
      const mesh = new THREE.Mesh(puffGeo, this.launchCloudSmoke.material);
      const bx = Math.cos(ang) * rad;
      const bz = Math.sin(ang) * rad;
      const by = 0.42 + (i % 3) * 0.2;
      const bs = i === 0 ? 1.55 : 0.95 + (i % 3) * 0.26;
      mesh.position.set(bx, by, bz);
      mesh.scale.set(bs, bs * 0.65, bs);
      mesh.frustumCulled = false;
      this.launchCloudGroup.add(mesh);
      this.launchPuffs.push({ mesh, baseX: bx, baseY: by, baseZ: bz, baseScale: bs, phase: i * 1.15 });
    }
    this.launchCloudGroup.visible = false;
    this.smokeWingGroup.add(this.launchCloudGroup);

    // 7. Ground Skim Winged Shadow (`y = 0.025`) selling low-altitude skim height in 2.5D view!
    this.shadowTex = createPixelWingShadowTexture();
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.ownedMaterials.push(this.shadowMat);
    const shadowGeo = new THREE.PlaneGeometry(8.2, 6.2);
    shadowGeo.rotateX(-Math.PI / 2);
    this.ownedGeometries.push(shadowGeo);
    this.wingShadow = new THREE.Mesh(shadowGeo, this.shadowMat);
    this.wingShadow.position.set(0, 0.025, 0);
    this.wingShadow.frustumCulled = false;
    this.wingShadow.visible = false;
    this.smokeWingGroup.add(this.wingShadow);
  }

  public onWingDashStart(state: BeastState): void {
    this.smokeWingGroup.visible = true;
    this.activeSkim = true;
    this.wasWingDash = true;
    this.trailsDissolving = false;
    this.trailsDissolveAge = 0;

    this.launchCloudActive = true;
    this.launchCloudAge = 0;
    this.launchCloudGroup.visible = true;
    this.launchCloudGroup.position.set(state.x, 0, state.z);
    this.launchCloudGroup.scale.set(0.65, 0.55, 0.65);
    this.launchCloudSmoke.uniforms.uErosion.value = 0.06;
    this.launchCloudSmoke.uniforms.uHeat.value = 0.38;

    this.bodyGroup.visible = true;
    this.bodyGroup.position.set(state.x, 0.35, state.z);
    this.bodyGroup.rotation.set(0, state.facing, 0);
    this.bodyGroup.scale.set(0.75, 0.45, 0.75);
    this.wingPivotL.scale.set(0.18, 0.6, 0.6);
    this.wingPivotR.scale.set(0.18, 0.6, 0.6);
    this.bodyGroup.updateMatrixWorld(true);

    this.wingTipAnchorL.getWorldPosition(_vTipL);
    this.wingTipAnchorR.getWorldPosition(_vTipR);
    this.tailAnchor.getWorldPosition(_vTail);
    this.eyeL.getWorldPosition(_vEyeL);
    this.eyeR.getWorldPosition(_vEyeR);

    this.leftWingtipRibbon.resetAt(_vTipL);
    this.rightWingtipRibbon.resetAt(_vTipR);
    this.tailRibbon.resetAt(_vTail);
    this.eyeTrailL.resetAt(_vEyeL);
    this.eyeTrailR.resetAt(_vEyeR);

    this.lastCoreWorldPos.set(state.x, 0.8, state.z);
    this.lastTipLWorldPos.copy(_vTipL);
    this.lastTipRWorldPos.copy(_vTipR);

    this.wingShadow.visible = true;
    this.wingShadow.position.set(state.x, 0.025, state.z);
    this.wingShadow.rotation.y = state.facing;
    this.wingShadow.scale.set(0.45, 1, 0.45);
    this.shadowMat.opacity = 0.35;
  }

  public onWingSkidStart(): void {
    this.activeSkim = false;
    this.wasWingDash = false;
    this.bodyGroup.visible = false;
    this.wingShadow.visible = false;
    this.trailsDissolving = true;
    this.trailsDissolveAge = 0;
  }

  public update(state: BeastState, elapsed: number, dt: number, wingWidthMult = 1.0): void {
    const isWingDash = state.action === 'wing_dash';
    const wMul = Math.max(0.75, wingWidthMult);

    // Handle early external interruption cleanly
    if (this.wasWingDash && !isWingDash && !this.trailsDissolving) {
      this.onWingSkidStart();
    }

    if (!isWingDash && !this.launchCloudActive && !this.trailsDissolving) {
      this.smokeWingGroup.visible = false;
      return;
    }

    this.smokeWingGroup.visible = true;
    this.coreSmoke.uniforms.uTime.value = elapsed;
    this.blazingWingSmoke.uniforms.uTime.value = elapsed;
    this.launchCloudSmoke.uniforms.uTime.value = elapsed;
    this.eyeUniforms.uTime.value = elapsed;
    this.eyeCornerUniforms.uTime.value = elapsed;
    this.eyeTrailL.uniforms.uTime.value = elapsed;
    this.eyeTrailR.uniforms.uTime.value = elapsed;
    this.leftWingtipRibbon.uniforms.uTime.value = elapsed;
    this.rightWingtipRibbon.uniforms.uTime.value = elapsed;
    this.tailRibbon.uniforms.uTime.value = elapsed;

    // 1. Launch Unfurl Cloud Puff Fade
    if (this.launchCloudActive) {
      this.launchCloudAge += dt;
      const p = Math.min(1, this.launchCloudAge / 0.34);
      const scale = 0.72 + p * 0.95;
      this.launchCloudGroup.scale.set(scale, 0.65 + p * 0.5, scale);
      this.launchCloudSmoke.uniforms.uErosion.value = 0.06 + Math.pow(p, 1.35) * 1.15;
      this.launchCloudSmoke.uniforms.uHeat.value = Math.max(0, 0.72 * (1 - p * 1.4));
      for (let i = 0; i < this.launchPuffs.length; i++) {
        const lp = this.launchPuffs[i];
        const boil = 1 + Math.sin(elapsed * 12.0 + lp.phase) * 0.14;
        lp.mesh.position.set(
          lp.baseX * (1 + p * 0.55),
          lp.baseY + p * 0.65,
          lp.baseZ * (1 + p * 0.55),
        );
        lp.mesh.scale.set(lp.baseScale * boil, lp.baseScale * 0.58 * boil, lp.baseScale * boil);
      }
      if (this.launchCloudAge >= 0.34) {
        this.launchCloudActive = false;
        this.launchCloudGroup.visible = false;
      }
    }

    // 2. Active Phase 1 (Snap Melt & Unfurl) & Phase 2 (Low-Altitude Blazing Wing Skim)
    if (isWingDash) {
      this.activeSkim = true;
      this.bodyGroup.visible = true;
      this.wingShadow.visible = true;

      const t = state.actionTimer;
      const isMelting = t < BEAST_WING_MELT_END;

      if (isMelting) {
        const u = THREE.MathUtils.clamp(t / BEAST_WING_MELT_END, 0, 1);
        const ease = 1 - Math.pow(1 - u, 2.5);
        // Violent rapid wing unfurl from folded puddle to wide razor silhouette!
        this.bodyGroup.position.set(state.x, 0.38 + state.y * 0.85, state.z);
        this.bodyGroup.rotation.set(-0.14 * (1 - ease), state.facing, 0);
        this.bodyGroup.scale.set(0.75 + ease * 0.3, 0.5 + ease * 0.52, 0.72 + ease * 0.36);

        const wingSpread = (0.2 + ease * 0.88) * wMul;
        const dihedral = (1 - ease) * 0.58;
        this.wingPivotL.scale.set(wingSpread, 0.65 + ease * 0.35, 0.65 + ease * 0.35);
        this.wingPivotR.scale.set(wingSpread, 0.65 + ease * 0.35, 0.65 + ease * 0.35);
        this.wingPivotL.rotation.set(0, -0.35 * (1 - ease), dihedral);
        this.wingPivotR.rotation.set(0, 0.35 * (1 - ease), -dihedral);

        this.blazingWingSmoke.uniforms.uHeat.value = 0.62 + ease * 0.2;
        this.coreSmoke.uniforms.uHeat.value = 0.22 - ease * 0.08;
        this.eyeUniforms.uFlare.value = 1.15 + ease * 0.22;
        this.eyeCornerUniforms.uFlare.value = 1.1 + ease * 0.2;

        this.wingShadow.position.set(state.x, 0.025, state.z);
        this.wingShadow.rotation.y = state.facing;
        this.wingShadow.scale.set((0.45 + ease * 0.62) * wMul, 1, 0.55 + ease * 0.48);
        this.shadowMat.opacity = 0.35 + ease * 0.24;
      } else {
        const skimU = THREE.MathUtils.clamp(
          (t - BEAST_WING_MELT_END) / Math.max(0.01, state.actionDuration - BEAST_WING_MELT_END),
          0,
          1,
        );
        // Aggressive low-pass wing-tilt bank + high-speed swept wing flex!
        const bankRoll = Math.sin(elapsed * 20.0) * 0.11;
        const wingBeat = Math.sin(elapsed * 26.0) * 0.14;
        const nosePitch = 0.08 + Math.sin(skimU * Math.PI) * 0.05;

        this.bodyGroup.position.set(state.x, state.y, state.z);
        this.bodyGroup.rotation.set(nosePitch, state.facing, bankRoll);
        this.bodyGroup.scale.set(1.04, 1.0, 1.12);

        this.wingPivotL.scale.set(1.04 * wMul, 1.0, 1.04);
        this.wingPivotR.scale.set(1.04 * wMul, 1.0, 1.04);
        this.wingPivotL.rotation.set(0.04, -0.1 + wingBeat * 0.25, wingBeat);
        this.wingPivotR.rotation.set(0.04, 0.1 - wingBeat * 0.25, -wingBeat);

        const heatPulse = 0.74 + Math.sin(elapsed * 22.0) * 0.08;
        this.blazingWingSmoke.uniforms.uHeat.value = heatPulse;
        this.coreSmoke.uniforms.uHeat.value = 0.14 + Math.sin(elapsed * 16.0) * 0.03;
        this.eyeUniforms.uFlare.value = 1.32;
        this.eyeCornerUniforms.uFlare.value = 1.24;

        this.wingShadow.position.set(state.x, 0.025, state.z);
        this.wingShadow.rotation.y = state.facing;
        const shadowBreath = 1.04 + (1.2 - state.y) * 0.14;
        this.wingShadow.scale.set(shadowBreath * wMul, 1, shadowBreath * 1.05);
        this.shadowMat.opacity = 0.56;
      }

      // Compute exact live world coordinates of wingtips, tail & blazing eyes for ribbons & sparks
      this.bodyGroup.updateMatrixWorld(true);
      this.wingTipAnchorL.getWorldPosition(_vTipL);
      this.wingTipAnchorR.getWorldPosition(_vTipR);
      this.tailAnchor.getWorldPosition(_vTail);
      this.eyeL.getWorldPosition(_vEyeL);
      this.eyeR.getWorldPosition(_vEyeR);
      _vFwd.set(state.dashDirX, 0, state.dashDirZ).normalize();

      this.lastCoreWorldPos.set(state.x, state.y, state.z);
      this.lastTipLWorldPos.copy(_vTipL);
      this.lastTipRWorldPos.copy(_vTipR);

      this.leftWingtipRibbon.uniforms.uErodeFromTail.value = 0;
      this.rightWingtipRibbon.uniforms.uErodeFromTail.value = 0;
      this.tailRibbon.uniforms.uErodeFromTail.value = 0;
      const perpX = -_vFwd.z;
      const perpZ = _vFwd.x;
      // Pinched smoothly at root inside wingtip/tail -> swells organically into 3-tone billowing contrails!
      this.leftWingtipRibbon.recordAndRebuild(_vTipL, perpX, perpZ, dt, elapsed, 0.06, 0.54, 0.05, 0.34);
      this.rightWingtipRibbon.recordAndRebuild(_vTipR, -perpX, -perpZ, dt, elapsed, 0.06, 0.54, 0.05, 0.34);
      this.tailRibbon.recordAndRebuild(_vTail, perpX, perpZ, dt, elapsed, 0.2, 0.88, 0.08, 0.26);

      // Narrow, crisp golden eye-streak trails that accent the dark smoky silhouette without washing it out
      this.eyeTrailL.uniforms.uFade.value = 1.0;
      this.eyeTrailR.uniforms.uFade.value = 1.0;
      this.eyeTrailL.uniforms.uFlare.value = 1.24;
      this.eyeTrailR.uniforms.uFlare.value = 1.24;
      this.eyeTrailL.recordAndRebuild(_vEyeL, _vFwd, dt, elapsed, 0.19);
      this.eyeTrailR.recordAndRebuild(_vEyeR, _vFwd, dt, elapsed, 0.19);
    }

    // 3. Phase 3 Contrail Coast & Tail-to-Head Smoke Erosion
    if (this.trailsDissolving) {
      this.trailsDissolveAge += dt;
      const p = Math.min(1, this.trailsDissolveAge / 0.28);
      const erode = Math.pow(p, 0.85) * 1.32;
      this.leftWingtipRibbon.coastAndErode(dt, elapsed, erode);
      this.rightWingtipRibbon.coastAndErode(dt, elapsed, erode);
      this.tailRibbon.coastAndErode(dt, elapsed, erode);

      const eyeFade = Math.max(0, 1 - p * 1.45);
      this.eyeTrailL.uniforms.uFade.value = eyeFade;
      this.eyeTrailR.uniforms.uFade.value = eyeFade;
      if (eyeFade > 0.02) {
        this.eyeTrailL.coastAndRebuild(dt, elapsed, 0.17);
        this.eyeTrailR.coastAndRebuild(dt, elapsed, 0.17);
      } else {
        this.eyeTrailL.mesh.visible = false;
        this.eyeTrailR.mesh.visible = false;
      }

      if (this.trailsDissolveAge >= 0.28) {
        this.trailsDissolving = false;
        this.leftWingtipRibbon.clear();
        this.rightWingtipRibbon.clear();
        this.tailRibbon.clear();
        this.eyeTrailL.clear();
        this.eyeTrailR.clear();
      }
    }
  }

  public getTelemetry(
    state: BeastState,
    outCore: THREE.Vector3,
    outTipL: THREE.Vector3,
    outTipR: THREE.Vector3,
  ): WingFlightTelemetry {
    outCore.copy(this.lastCoreWorldPos);
    outTipL.copy(this.lastTipLWorldPos);
    outTipR.copy(this.lastTipRWorldPos);
    const isWingDash = state.action === 'wing_dash';
    return {
      active: isWingDash && this.activeSkim,
      melting: isWingDash && state.actionTimer < BEAST_WING_MELT_END,
      skimming: isWingDash && state.actionTimer >= BEAST_WING_MELT_END,
      trailsDissolving: this.trailsDissolving,
    };
  }

  public reset(): void {
    this.smokeWingGroup.visible = false;
    this.bodyGroup.visible = false;
    this.launchCloudGroup.visible = false;
    this.wingShadow.visible = false;
    this.launchCloudActive = false;
    this.launchCloudAge = 0;
    this.trailsDissolving = false;
    this.trailsDissolveAge = 0;
    this.activeSkim = false;
    this.wasWingDash = false;
    this.leftWingtipRibbon.clear();
    this.rightWingtipRibbon.clear();
    this.tailRibbon.clear();
    this.eyeTrailL.clear();
    this.eyeTrailR.clear();
  }

  public dispose(): void {
    this.leftWingtipRibbon.dispose();
    this.rightWingtipRibbon.dispose();
    this.tailRibbon.dispose();
    this.eyeTrailL.dispose();
    this.eyeTrailR.dispose();
    this.shadowTex.dispose();
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    this.ownedGeometries.length = 0;
    this.ownedMaterials.length = 0;
  }
}
