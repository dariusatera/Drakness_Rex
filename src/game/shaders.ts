import * as THREE from 'three';
import CustomShaderMaterial from 'three-custom-shader-material/vanilla';

/**
 * 3D Simplex Noise (Ashima Arts / Stefan Gustavson `stegu/webgl-noise`, MIT License)
 * + 3-octave FBM helper used across cel-shaded smoke displacement & hard-edge erosion.
 */
const SIMPLEX_FBM_GLSL = /* glsl */ `
vec3 _snMod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 _snMod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 _snPermute(vec4 x) { return _snMod289(((x * 34.0) + 10.0) * x); }
vec4 _snTaylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = _snMod289(i);
  vec4 p = _snPermute(
    _snPermute(
      _snPermute(i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0)
    )
    + i.x + vec4(0.0, i1.x, i2.x, 1.0)
  );

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = _snTaylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float smokeFbm(vec3 p) {
  float value = 0.0;
  float amp = 0.55;
  value += amp * snoise(p); p *= 2.07; amp *= 0.5;
  value += amp * snoise(p + vec3(3.1, -1.7, 2.3)); p *= 2.03; amp *= 0.5;
  value += amp * snoise(p + vec3(-2.4, 4.2, 1.1));
  return value;
}
`;

export interface SmokeShaderUniforms {
  uTime: { value: number };
  uTurbulence: { value: number };
  uDisplacement: { value: number };
  uSpeed: { value: number };
  uErosion: { value: number };
  uCoreColor: { value: THREE.Color };
  uMidColor: { value: THREE.Color };
  uRimColor: { value: THREE.Color };
  uLightDir: { value: THREE.Vector3 };
}

export type SkinnedSmokeUniforms = SmokeShaderUniforms;

let cachedToonGradient: THREE.DataTexture | null = null;

/**
 * 3-step crisp nearest-neighbor toon ramp for THREE.MeshToonMaterial.
 */
export function getToonGradientMap(): THREE.DataTexture {
  if (cachedToonGradient) return cachedToonGradient;
  const data = new Uint8Array([
    82, 82, 82, 255,
    172, 172, 172, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedToonGradient = tex;
  return tex;
}

/**
 * Reusable cel-shaded eroding smoke material built with `three-custom-shader-material/vanilla`
 * extending `THREE.MeshToonMaterial` + 3D Simplex/FBM noise (`stegu/webgl-noise`).
 * - 3-tone stepped charcoal-violet cel-shading (#140f1d core, #2f2542 midtone, #584a70 sunlit rim)
 * - Time-animated vertex displacement so smoke puffs visibly boil & roll
 * - Hard-edged noise alpha erosion (`discard`) tearing puffs into ragged ink wisps
 */
export function createCelErodingSmokeMaterial(options?: {
  displacement?: number;
  speed?: number;
  erosion?: number;
  coreHex?: string;
  midHex?: string;
  rimHex?: string;
}): { material: THREE.Material; uniforms: SmokeShaderUniforms } {
  const uniforms: SmokeShaderUniforms = {
    uTime: { value: 0 },
    uTurbulence: { value: 1.0 },
    uDisplacement: { value: options?.displacement ?? 0.085 },
    uSpeed: { value: options?.speed ?? 1.4 },
    uErosion: { value: options?.erosion ?? 0.12 },
    uCoreColor: { value: new THREE.Color(options?.coreHex ?? '#110d1b') },
    uMidColor: { value: new THREE.Color(options?.midHex ?? '#251e38') },
    uRimColor: { value: new THREE.Color(options?.rimHex ?? '#42355c') },
    uLightDir: { value: new THREE.Vector3(0.45, 0.88, 0.35).normalize() },
  };

  const material = new CustomShaderMaterial({
    baseMaterial: THREE.MeshToonMaterial,
    gradientMap: getToonGradientMap(),
    color: 0xffffff,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    transparent: false,
    vertexColors: false,
    cacheKey: () => 'csm-cel-eroding-smoke-v2',
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uTurbulence;
      uniform float uDisplacement;
      uniform float uSpeed;

      varying vec3 vSmokeWorldPos;
      varying float vSmokeNoise;
      varying vec2 vSmokeUv;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * uSpeed;
        vec3 baseWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 nPos = baseWorld * 0.95 - vec3(0.0, t * 0.9, 0.0)
          + vec3(sin(t * 0.55) * 0.35, 0.0, cos(t * 0.45) * 0.35);
        float n = smokeFbm(nPos);
        float disp = n * uDisplacement * uTurbulence;
        csm_Position = position + normalize(normal) * disp;

        vSmokeWorldPos = (modelMatrix * vec4(csm_Position, 1.0)).xyz;
        vSmokeNoise = n * 0.5 + 0.5;
        vSmokeUv = uv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      uniform float uErosion;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uRimColor;
      uniform vec3 uLightDir;

      varying vec3 vSmokeWorldPos;
      varying float vSmokeNoise;
      varying vec2 vSmokeUv;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        // Hard-edged FBM noise erosion tearing smoke into ragged pixel-art ink wisps
        float t = uTime * uSpeed;
        float erodeFbm = smokeFbm(vSmokeWorldPos * 1.45 - vec3(0.0, t * 0.65, 0.0)) * 0.5 + 0.5;
        float edgeMask = mix(erodeFbm, vSmokeNoise, 0.35);
        if (edgeMask < uErosion) {
          discard;
        }

        // Crisp 3-tone stepped charcoal-violet cel-shading (NEVER flat pure black)
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 L = normalize((viewMatrix * vec4(uLightDir, 0.0)).xyz);
        vec3 V = normalize(vViewPosition);
        float ndl = dot(N, L);
        float fresnel = 1.0 - max(0.0, dot(N, V));

        float toneVal = ndl * 0.62 + edgeMask * 0.48;
        vec3 col = uCoreColor;
        col = mix(col, uMidColor, step(0.42, toneVal));
        float topRim = step(0.78, toneVal) + step(0.66, fresnel + (edgeMask - 0.5) * 0.24) * step(-0.15, ndl);
        col = mix(col, uRimColor, clamp(topRim, 0.0, 1.0));

        // Edge highlight along dissolving margin for stylized pixel-art smoke clarity
        if (edgeMask < uErosion + 0.075 && uErosion > 0.05) {
          col = uCoreColor;
        }

        csm_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Skinning-safe cel-shaded dark smoke ripple material for rigged `SkinnedMesh` (`T-Rex_Shadow` / `T-Rex_LowPoly`).
 * Built with `three-custom-shader-material/vanilla` extending `THREE.MeshToonMaterial` + 3D Simplex/FBM noise.
 * `csm_Position` modifies local coordinates BEFORE `#include <skinning_vertex>` so skeletal skinning stays 100% intact.
 */
export function createSkinnedSmokeMaterial(options?: {
  displacement?: number;
  speed?: number;
  coreHex?: string;
  midHex?: string;
  rimHex?: string;
}): { material: THREE.Material; uniforms: SmokeShaderUniforms } {
  const uniforms: SmokeShaderUniforms = {
    uTime: { value: 0 },
    uTurbulence: { value: 1.0 },
    uDisplacement: { value: options?.displacement ?? 0.01 },
    uSpeed: { value: options?.speed ?? 1.45 },
    uErosion: { value: 0.0 },
    uCoreColor: { value: new THREE.Color(options?.coreHex ?? '#110d1b') },
    uMidColor: { value: new THREE.Color(options?.midHex ?? '#251e38') },
    uRimColor: { value: new THREE.Color(options?.rimHex ?? '#42355c') },
    uLightDir: { value: new THREE.Vector3(0.45, 0.88, 0.35).normalize() },
  };

  const material = new CustomShaderMaterial({
    baseMaterial: THREE.MeshToonMaterial,
    gradientMap: getToonGradientMap(),
    color: 0xffffff,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    vertexColors: false,
    cacheKey: () => 'csm-skinned-smoke-trex-v4',
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uTurbulence;
      uniform float uDisplacement;
      uniform float uSpeed;

      varying vec3 vSkinnedWorldApprox;
      varying float vRippleNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * uSpeed;
        // Wind-whipped flowing smoke ripple stretched along Z; dampened at snout so yellow eyes stay crisp
        vec3 nNorm = normalize(normal);
        float topBoost = 1.0 + smoothstep(0.1, 0.72, nNorm.y) * 1.15;
        float eyeGuard = 1.0 - smoothstep(0.66, 0.80, position.z) * 0.72;
        vec3 rippleCoord = position * vec3(5.6, 5.0, 2.2) + vec3(0.0, -t * 0.65, t * 2.15);
        float rn = snoise(rippleCoord);
        float rn2 = snoise(rippleCoord * 2.15 + vec3(t * 0.35, -t * 0.55, t * 0.9));
        float combined = rn * 0.62 + rn2 * 0.38;
        csm_Position = position + nNorm * (combined * uDisplacement * uTurbulence * topBoost * eyeGuard);

        vSkinnedWorldApprox = position;
        vRippleNoise = combined * 0.5 + 0.5;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uRimColor;
      uniform vec3 uLightDir;

      varying vec3 vSkinnedWorldApprox;
      varying float vRippleNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        // vNormal & vViewPosition are already transformed by Three.js skeletal skinning
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 L = normalize((viewMatrix * vec4(uLightDir, 0.0)).xyz);
        vec3 V = normalize(vViewPosition);
        float ndl = dot(N, L);
        float fresnel = 1.0 - max(0.0, dot(N, V));

        float t = uTime * uSpeed;
        vec3 flowPos = vSkinnedWorldApprox * vec3(6.8, 6.2, 2.8) + vec3(0.0, -t * 0.75, t * 2.4);
        float fn = smokeFbm(flowPos) * 0.5 + 0.5;
        float ripple = mix(vRippleNoise, fn, 0.62);

        // Rich matte 3-tone charcoal-violet storm smoke (ZERO gloss, readable churning striations)
        float band = ndl * 0.56 + ripple * 0.52;
        vec3 col = uCoreColor;
        col = mix(col, uMidColor, step(0.39, band));
        float rimLit = step(0.74, band) + step(0.62, fresnel + (ripple - 0.5) * 0.28) * step(-0.18, ndl);
        col = mix(col, uRimColor, clamp(rimLit, 0.0, 1.0));

        csm_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Legacy helper alias retained for backwards compatibility with any unmigrated callers.
 */
export function createSmokeMaterial(options?: {
  displacement?: number;
  worldUpBillow?: number;
  speed?: number;
  opacity?: number;
  coreHex?: string;
  midHex?: string;
  rimHex?: string;
}): THREE.Material {
  return createCelErodingSmokeMaterial({
    displacement: options?.displacement,
    speed: options?.speed,
    erosion: options?.opacity !== undefined ? Math.max(0, 1 - options.opacity) : 0.1,
    coreHex: options?.coreHex,
    midHex: options?.midHex,
    rimHex: options?.rimHex,
  }).material;
}

/**
 * Generates a crisp 256x256 (4x4 grid of 16x16 chunky pixels per tile) pixel-art
 * cel-shaded eroding smoke sprite sheet with `THREE.NearestFilter` for `three.quarks`.
 * Frames 0-3: dense boiling cel-shaded smoke puffs (#584a70 top rim, #2f2542 mid, #140f1d core).
 * Frames 4-8: expanding billowing clouds with internal cel-shadow curl.
 * Frames 9-12: hard-edged noise erosion opening holes & jagged ink edges.
 * Frames 13-15: ragged ink wisp fragments before dissolving completely.
 */
export function createPixelSmokeSheetTexture(): THREE.CanvasTexture {
  const cols = 4;
  const rows = 4;
  const cellRes = 16; // crisp pixel-art chunky grid per frame
  const pxScale = 4; // 64x64 per tile -> 256x256 total
  const tileSize = cellRes * pxScale;
  const width = tileSize * cols;
  const height = tileSize * rows;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);

  // Deterministic smooth value noise for billowing cloud lobe shapes & hard erosion
  const hash2 = (x: number, y: number, s: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453123;
    return n - Math.floor(n);
  };
  const noise2 = (x: number, y: number, s: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    return (
      (hash2(ix, iy, s) * (1 - u) + hash2(ix + 1, iy, s) * u) * (1 - v) +
      (hash2(ix, iy + 1, s) * (1 - u) + hash2(ix + 1, iy + 1, s) * u) * v
    );
  };
  const fbm2 = (x: number, y: number, s: number) =>
    noise2(x, y, s) * 0.6 + noise2(x * 2.1, y * 2.1, s + 9.3) * 0.4;

  // 3-tone matte charcoal-violet storm smoke palette matching CSM smoke material
  const CORE = '#110d1b';
  const MID = '#251e38';
  const RIM = '#42355c';

  const totalFrames = cols * rows;
  for (let frame = 0; frame < totalFrames; frame++) {
    const col = frame % cols;
    const row = Math.floor(frame / cols);
    // Note: in Three.js CanvasTexture flipY=true, tile index 0 starts bottom-left!
    const tileX = col * tileSize;
    const tileY = (rows - 1 - row) * tileSize;
    const t = frame / (totalFrames - 1); // 0 -> 1 lifetime

    // Fuller billowing cloud radius that holds volume longer before shredding into trailing ink wisps
    const radius =
      t < 0.32
        ? 0.58 + (t / 0.32) * 0.32
        : 0.9 + ((t - 0.32) / 0.68) * 0.06;
    const erodeThreshold =
      t < 0.34 ? 0.0 : Math.pow((t - 0.34) / 0.66, 1.15) * 1.05;

    // Multi-lobe billowing cloud centers + upper flame-wisp tongue
    const lobes = [
      { cx: 0.0, cy: -0.04, r: 0.96 },
      { cx: -0.32 + Math.sin(frame * 0.7) * 0.07, cy: 0.14, r: 0.68 },
      { cx: 0.3 + Math.cos(frame * 0.8) * 0.07, cy: 0.08, r: 0.66 },
      { cx: -0.12, cy: -0.3 + Math.sin(frame * 0.5) * 0.05, r: 0.64 },
      { cx: 0.22, cy: -0.22, r: 0.56 },
      { cx: -0.06, cy: -0.44 + Math.sin(frame * 0.6) * 0.05, r: 0.58 },
    ];

    for (let py = 0; py < cellRes; py++) {
      for (let px = 0; px < cellRes; px++) {
        // Normalized coords in [-1, 1], with ny=-1 at top
        const nx = ((px + 0.5) / cellRes) * 2 - 1;
        const ny = ((py + 0.5) / cellRes) * 2 - 1;

        let field = 0;
        for (const l of lobes) {
          const d = Math.hypot(nx - l.cx, ny - l.cy) / (radius * l.r);
          field = Math.max(field, 1.0 - d);
        }

        const n = fbm2(nx * 2.5 + frame * 0.43, ny * 2.5 - frame * 0.31, 17);
        const fleckNoise = hash2(px + frame * 13.7, py + frame * 29.1, 7);
        const density = field * 0.82 + n * 0.46 - 0.14;

        // Hard-edged pixel cutout & lifetime erosion (ragged ink wisps + scattered late flecks)
        const cut = 0.05 + erodeThreshold * 0.76;
        const keepLateFleck = t >= 0.7 && t <= 0.96 && field > 0.04 && n > 0.56 && fleckNoise > 0.64;
        if (density <= cut && !keepLateFleck) continue;

        // Rich 3-tone charcoal-violet cel-shading with crisp sunlit top-left crest
        const lightTerm = (-ny * 0.66 - nx * 0.32) + (n - 0.45) * 0.62;
        let fill = CORE;
        if (lightTerm > 0.32 && t < 0.76 && !keepLateFleck) {
          fill = RIM;
        } else if (lightTerm > 0.02 && density > cut + 0.11 && !keepLateFleck) {
          fill = MID;
        }

        ctx.fillStyle = fill;
        ctx.fillRect(tileX + px * pxScale, tileY + py * pxScale, pxScale, pxScale);
      }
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
 * Generates a crisp 64x64 (16x16 chunky pixel grid, NearestFilter) semi-transparent
 * smoky mist/haze puff texture for the low-hanging ground fog around the beast's body,
 * legs, footsteps, and wake (matching the reference storm-smoke haze).
 */
export function createPixelMistTexture(): THREE.CanvasTexture {
  const cellRes = 16;
  const pxScale = 4;
  const size = cellRes * pxScale;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const hash2 = (x: number, y: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + 91.7) * 43758.5453123;
    return n - Math.floor(n);
  };
  const noise2 = (x: number, y: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    return (
      (hash2(ix, iy) * (1 - u) + hash2(ix + 1, iy) * u) * (1 - v) +
      (hash2(ix, iy + 1) * (1 - u) + hash2(ix + 1, iy + 1) * u) * v
    );
  };

  for (let py = 0; py < cellRes; py++) {
    for (let px = 0; px < cellRes; px++) {
      const nx = ((px + 0.5) / cellRes) * 2 - 1;
      const ny = ((py + 0.5) / cellRes) * 2 - 1;
      const d = Math.hypot(nx * 0.96, ny * 1.12);
      const n = noise2(nx * 2.6 + 3.1, ny * 2.6 - 2.4) * 0.65 + noise2(nx * 5.2, ny * 5.2) * 0.35;
      const mask = 1.0 - d + (n - 0.5) * 0.52;

      if (mask < 0.14) continue;
      if (mask > 0.58) {
        ctx.fillStyle = 'rgba(22, 17, 34, 0.50)';
      } else if (mask > 0.34) {
        ctx.fillStyle = 'rgba(42, 33, 62, 0.34)';
      } else {
        ctx.fillStyle = 'rgba(62, 50, 88, 0.16)';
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
 * Generates an organic irregular pixel-art ground scorch mark CanvasTexture (64x64, NearestFilter)
 * with no hard rectangular edges, used for fading Comet Dash trail scorch decals.
 */
export function createPixelScorchTexture(): THREE.CanvasTexture {
  const cellRes = 16;
  const pxScale = 4;
  const size = cellRes * pxScale;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const hash2 = (x: number, y: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + 41.3) * 43758.5453123;
    return n - Math.floor(n);
  };
  const noise2 = (x: number, y: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    return (
      (hash2(ix, iy) * (1 - u) + hash2(ix + 1, iy) * u) * (1 - v) +
      (hash2(ix, iy + 1) * (1 - u) + hash2(ix + 1, iy + 1) * u) * v
    );
  };

  for (let py = 0; py < cellRes; py++) {
    for (let px = 0; px < cellRes; px++) {
      const nx = ((px + 0.5) / cellRes) * 2 - 1;
      const ny = ((py + 0.5) / cellRes) * 2 - 1;
      const d = Math.hypot(nx * 1.15, ny * 0.92);
      const n = noise2(nx * 3.1 + 4.2, ny * 3.1 - 1.7) * 0.65 + noise2(nx * 6.0, ny * 6.0) * 0.35;
      const mask = 1.0 - d + (n - 0.5) * 0.72;

      if (mask < 0.22) continue;

      if (mask > 0.56) {
        ctx.fillStyle = 'rgba(20, 15, 29, 0.92)'; // charred #140f1d center
      } else if (mask > 0.36) {
        ctx.fillStyle = 'rgba(36, 27, 51, 0.68)'; // eroded #241b33 ash
      } else {
        // Scattered outer soot speckles
        if (hash2(px * 3.7, py * 5.3) < 0.42) continue;
        ctx.fillStyle = 'rgba(42, 31, 56, 0.42)';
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
 * Generates a crisp 64x64 chunky pixel-art circular burst/dust texture with NearestFilter
 * for Meteor Slam's pale-yellow impact flash and tan dust ring.
 */
export function createPixelBurstTexture(): THREE.CanvasTexture {
  const cellRes = 16;
  const pxScale = 4;
  const size = cellRes * pxScale;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  for (let py = 0; py < cellRes; py++) {
    for (let px = 0; px < cellRes; px++) {
      const nx = ((px + 0.5) / cellRes) * 2 - 1;
      const ny = ((py + 0.5) / cellRes) * 2 - 1;
      const d = Math.hypot(nx, ny);
      const jitter = Math.sin(Math.atan2(ny, nx) * 5.0) * 0.1;
      if (d + jitter < 0.88) {
        ctx.fillStyle = d < 0.52 ? '#ffffff' : '#e6e0d4';
        ctx.fillRect(px * pxScale, py * pxScale, pxScale, pxScale);
      }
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
 * Generates a crisp 32x32 chunky pixel-art 3-toed T-Rex footprint decal (NearestFilter).
 * Drawn with toes pointing toward canvas top (use `rotation.x = -Math.PI/2` + `group.rotation.y = facing + Math.PI`).
 */
export function createPixelFootprintTexture(): THREE.CanvasTexture {
  const cellRes = 16;
  const pxScale = 2;
  const size = cellRes * pxScale;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const px = (x: number, y: number, col: string) => {
    ctx.fillStyle = col;
    ctx.fillRect(x * pxScale, y * pxScale, pxScale, pxScale);
  };

  const CORE = 'rgba(44, 28, 15, 0.92)'; // #2c1c0f deep stomp imprint
  const RIM = 'rgba(76, 51, 29, 0.72)'; // #4c331d pressed dirt edge

  // Heel pad (bottom center)
  const heel: Array<[number, number, string]> = [
    [6, 12, RIM], [7, 12, CORE], [8, 12, CORE], [9, 12, RIM],
    [6, 13, RIM], [7, 13, CORE], [8, 13, CORE], [9, 13, RIM],
    [7, 14, RIM], [8, 14, RIM],
    [6, 11, CORE], [7, 11, CORE], [8, 11, CORE], [9, 11, CORE],
    [6, 10, RIM], [7, 10, CORE], [8, 10, CORE], [9, 10, RIM],
  ];
  // Center toe (long, straight up)
  const centerToe: Array<[number, number, string]> = [
    [7, 9, CORE], [8, 9, CORE],
    [7, 8, CORE], [8, 8, CORE],
    [7, 7, CORE], [8, 7, CORE],
    [7, 6, CORE], [8, 6, RIM],
    [7, 5, CORE], [8, 5, RIM],
    [7, 4, RIM], [8, 4, RIM],
    [7, 3, RIM],
    [7, 2, RIM],
  ];
  // Left toe (splayed up-left)
  const leftToe: Array<[number, number, string]> = [
    [5, 10, CORE], [5, 9, CORE],
    [4, 9, RIM], [4, 8, CORE],
    [3, 7, CORE], [4, 7, RIM],
    [3, 6, RIM], [2, 5, RIM],
    [2, 4, RIM],
  ];
  // Right toe (splayed up-right)
  const rightToe: Array<[number, number, string]> = [
    [10, 10, CORE], [10, 9, CORE],
    [11, 9, RIM], [11, 8, CORE],
    [12, 7, CORE], [11, 7, RIM],
    [12, 6, RIM], [13, 5, RIM],
    [13, 4, RIM],
  ];

  for (const [x, y, c] of [...heel, ...centerToe, ...leftToe, ...rightToe]) {
    px(x, y, c);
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
 * Full-screen nearest-neighbor pixel-art blit material for displaying the low-res
 * WebGLRenderTarget sharply across the viewport with subtle crispness.
 */
export function createPixelBlitMaterial(texture: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      tDiffuse: { value: texture },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      varying vec2 vUv;
      void main() {
        vec4 tex = texture2D(tDiffuse, vUv);
        gl_FragColor = vec4(tex.rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Generates a rich, painterly pixel-art rural countryside ground CanvasTexture
 * matching the reference palette: warm ochre dirt crossroads, lush sunlit meadow
 * green grass with dappled tufts, curved asphalt road corner, and furrowed crop beds.
 */
export function createFarmGroundTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Deterministic PRNG for repeatable lush farm grass pixels
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // World coordinate [-70, +70] maps to [0, 1024]
  const worldToPx = (w: number) => ((w + 70) / 140) * size;
  const scalePx = (len: number) => (len / 140) * size;

  // 1. Base lush sunlit meadow grass (rich painterly countryside olive/meadow green)
  ctx.fillStyle = '#6f9c3b';
  ctx.fillRect(0, 0, size, size);

  // Broad painterly sunlit/shaded meadow patches
  const grassTones = ['#7aa743', '#628e33', '#84b049', '#58822d', '#6d9839'];
  for (let i = 0; i < 480; i++) {
    ctx.fillStyle = grassTones[Math.floor(rand() * grassTones.length)];
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const w = 12 + Math.floor(rand() * 46);
    const h = 10 + Math.floor(rand() * 36);
    ctx.fillRect(x, y, w, h);
  }

  // Crisp pixel grass blade dither specks across the entire meadow
  const speckColors = ['#91be52', '#4c7324', '#9ec95b', '#446820'];
  for (let i = 0; i < 8200; i++) {
    ctx.fillStyle = speckColors[Math.floor(rand() * speckColors.length)];
    const x = Math.floor(rand() * (size / 2)) * 2;
    const y = Math.floor(rand() * (size / 2)) * 2;
    ctx.fillRect(x, y, 2, 2 + Math.floor(rand() * 3));
  }

  // 2. Warm earthy ochre/tan dirt crossroads & farmyard clearing
  const drawDirtPath = (
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    widthWorld: number,
  ) => {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Grassy-dirt transition border
    ctx.strokeStyle = '#7e7d3c';
    ctx.lineWidth = scalePx(widthWorld + 2.4);
    ctx.beginPath();
    ctx.moveTo(worldToPx(x1), worldToPx(z1));
    ctx.lineTo(worldToPx(x2), worldToPx(z2));
    ctx.stroke();

    // Rich warm ochre main dirt
    ctx.strokeStyle = '#a47746';
    ctx.lineWidth = scalePx(widthWorld);
    ctx.beginPath();
    ctx.moveTo(worldToPx(x1), worldToPx(z1));
    ctx.lineTo(worldToPx(x2), worldToPx(z2));
    ctx.stroke();

    // Sunlit dusty ochre center highlight
    ctx.strokeStyle = '#b68955';
    ctx.lineWidth = scalePx(widthWorld * 0.56);
    ctx.beginPath();
    ctx.moveTo(worldToPx(x1), worldToPx(z1));
    ctx.lineTo(worldToPx(x2), worldToPx(z2));
    ctx.stroke();
    ctx.restore();
  };

  // Main diagonal / cross farm dirt roads matching the video crossroads
  drawDirtPath(-55, 6, 55, 2, 7.6);
  drawDirtPath(-4, -48, 2, 55, 7.4);
  // Spur into the barn/tractor yard (north-west / top area)
  drawDirtPath(-4, -8, -19, -15, 11.0);
  drawDirtPath(-18, -14, 10, -18, 9.5);

  // Broad dirt clearing around the central crossroads & barn yard
  ctx.fillStyle = '#a47746';
  ctx.beginPath();
  ctx.ellipse(worldToPx(-2), worldToPx(3), scalePx(9.5), scalePx(7.5), 0.15, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#b48753';
  ctx.beginPath();
  ctx.ellipse(worldToPx(-14), worldToPx(-14), scalePx(13.5), scalePx(9.0), -0.1, 0, Math.PI * 2);
  ctx.fill();

  // Add dusty dirt speckles & pebbles along the crossroads
  const dirtSpecks = ['#8c6236', '#c49966', '#7d562f', '#af824f'];
  for (let i = 0; i < 2800; i++) {
    const wx = -42 + rand() * 84;
    const wz = -42 + rand() * 84;
    const onRoadX = Math.abs(wz - 4) < 5.5;
    const onRoadZ = Math.abs(wx + 1) < 5.2;
    const inYard = Math.hypot(wx + 13, wz + 14) < 15;
    if (onRoadX || onRoadZ || inYard) {
      ctx.fillStyle = dirtSpecks[Math.floor(rand() * dirtSpecks.length)];
      ctx.fillRect(Math.floor(worldToPx(wx)), Math.floor(worldToPx(wz)), 3, 2);
    }
  }

  // 3. Curved asphalt road corner on the far west/north-west side (like video 00:00 & 00:08)
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#858d88'; // gravel shoulder
  ctx.lineWidth = scalePx(9.6);
  ctx.beginPath();
  ctx.moveTo(worldToPx(-68), worldToPx(-16));
  ctx.quadraticCurveTo(worldToPx(-33), worldToPx(-14), worldToPx(-26), worldToPx(38));
  ctx.lineTo(worldToPx(-24), worldToPx(68));
  ctx.stroke();

  ctx.strokeStyle = '#575d68'; // cool slate asphalt
  ctx.lineWidth = scalePx(7.4);
  ctx.beginPath();
  ctx.moveTo(worldToPx(-68), worldToPx(-16));
  ctx.quadraticCurveTo(worldToPx(-33), worldToPx(-14), worldToPx(-26), worldToPx(38));
  ctx.lineTo(worldToPx(-24), worldToPx(68));
  ctx.stroke();

  // Subtle asphalt edge line
  ctx.strokeStyle = '#bcc2bc';
  ctx.lineWidth = scalePx(0.45);
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(worldToPx(-68), worldToPx(-16));
  ctx.quadraticCurveTo(worldToPx(-33), worldToPx(-14), worldToPx(-26), worldToPx(38));
  ctx.lineTo(worldToPx(-24), worldToPx(68));
  ctx.stroke();
  ctx.restore();

  // 4. Neat tilled dark-brown crop soil beds (south-west, south-east, and north-east plots)
  const drawCropPlot = (
    cx: number,
    cz: number,
    widthW: number,
    depthW: number,
    rows: number,
    horizontal = true,
  ) => {
    const left = worldToPx(cx - widthW / 2);
    const top = worldToPx(cz - depthW / 2);
    const pw = scalePx(widthW);
    const ph = scalePx(depthW);

    // Outer border soil
    ctx.fillStyle = '#533b25';
    ctx.fillRect(left - 2, top - 2, pw + 4, ph + 4);

    // Furrowed soil stripes
    for (let r = 0; r < rows; r++) {
      if (horizontal) {
        const y = top + (r / rows) * ph;
        const rowH = ph / rows;
        ctx.fillStyle = '#48311d';
        ctx.fillRect(left, y, pw, rowH * 0.65);
        ctx.fillStyle = '#694d32';
        ctx.fillRect(left, y + rowH * 0.65, pw, rowH * 0.35);
      } else {
        const x = left + (r / rows) * pw;
        const rowW = pw / rows;
        ctx.fillStyle = '#48311d';
        ctx.fillRect(x, top, rowW * 0.65, ph);
        ctx.fillStyle = '#694d32';
        ctx.fillRect(x + rowW * 0.65, top, rowW * 0.35, ph);
      }
    }
  };

  // Crop Plot A (South-West — prominent in starting camera view, like video 00:00!)
  drawCropPlot(-14, 17, 15, 13, 8, false);
  // Crop Plot B (South-East — right across the crossroads, like video 00:02 & 00:05!)
  drawCropPlot(15, 17, 15, 12, 7, true);
  // Crop Plot C (East meadow)
  drawCropPlot(22, -8, 13, 12, 7, false);

  // Subtle barn concrete foundation pad
  ctx.fillStyle = '#8f948e';
  ctx.fillRect(worldToPx(-26), worldToPx(-27), scalePx(17), scalePx(10.5));
  ctx.fillStyle = '#7b807b';
  ctx.fillRect(worldToPx(-25.5), worldToPx(-26.5), scalePx(16), scalePx(9.5));

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates corrugated metal texture for the weathered blue-grey barn and silver-grey silo.
 */
export function createCorrugatedMetalTexture(
  baseHex: string,
  stripeHex: string,
  rustHex: string,
): THREE.CanvasTexture {
  const w = 128;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);

  for (let x = 0; x < w; x += 6) {
    ctx.fillStyle = stripeHex;
    ctx.fillRect(x, 0, 2, h);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(x + 2, 0, 1, h);
  }

  // Horizontal panel seams & weathered rust specks
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, 62, w, 2);
  ctx.fillStyle = rustHex;
  for (let i = 0; i < 36; i++) {
    const rx = (i * 37) % w;
    const ry = 88 + ((i * 23) % 38);
    ctx.fillRect(rx, ry, 4, 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  return tex;
}

export interface BlackFlameOrbUniforms {
  uTime: { value: number };
  uCharge: { value: number };
}

export interface BlackFlameBeamUniforms {
  uTime: { value: number };
  uPower: { value: number };
  uFade: { value: number };
}

export interface GroundFlameUniforms {
  uTime: { value: number };
}

/**
 * Stylized cel-shaded boiling Black Flame charge orb inside the T-Rex's open jaws.
 * High-contrast palette: pitch-black #0a0710 body, flickering #584a70 violet cracks,
 * and searing golden-amber #ffd93b / #fff3b0 inner core that pulses at full charge.
 */
export function createBlackFlameOrbMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: BlackFlameOrbUniforms;
} {
  const uniforms: BlackFlameOrbUniforms = {
    uTime: { value: 0 },
    uCharge: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    transparent: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uCharge;

      varying vec3 vObjPos;
      varying vec3 vObjNormal;
      varying vec3 vWorldPos;
      varying float vNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * (6.5 + uCharge * 6.0);
        float n = smokeFbm(position * 2.8 - vec3(0.0, t * 0.75, 0.0));
        float disp = n * (0.08 + 0.16 * uCharge);
        vec3 displaced = position + normalize(normal) * disp;

        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vObjPos = displaced;
        vObjNormal = normalize(normalMatrix * normal);
        vWorldPos = worldPos.xyz;
        vNoise = n * 0.5 + 0.5;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uCharge;

      varying vec3 vObjPos;
      varying vec3 vObjNormal;
      varying vec3 vWorldPos;
      varying float vNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * (7.0 + uCharge * 6.5);
        float f = smokeFbm(vObjPos * 3.6 - vec3(0.0, t, 0.0)) * 0.5 + 0.5;
        float cut = mix(f, vNoise, 0.4);
        // Hard-edged cutout for jagged pixel-art flame licks
        if (cut < 0.24) {
          discard;
        }

        vec3 V = normalize(cameraPosition - vWorldPos);
        float viewDot = abs(dot(normalize(vObjNormal), V));
        float fullFlash = step(0.95, uCharge) * (0.5 + 0.5 * sin(uTime * 32.0));

        vec3 abyss = vec3(0.039, 0.027, 0.063);      // #0a0710
        vec3 violetMid = vec3(0.184, 0.145, 0.259);  // #2f2542
        vec3 violetRim = vec3(0.345, 0.290, 0.439);  // #584a70
        vec3 gold = vec3(1.0, 0.851, 0.231);         // #ffd93b
        vec3 whiteHot = vec3(1.0, 0.953, 0.690);     // #fff3b0

        vec3 col = abyss;
        if (cut > 0.42 && cut < 0.56) {
          col = violetMid;
        }
        if (cut > 0.68 || viewDot < 0.34) {
          col = violetRim;
        }
        // Searing golden-amber cracks & bright inner incandescent core
        float crack = smoothstep(0.56, 0.72, viewDot * 0.72 + f * 0.45 + uCharge * 0.18 + fullFlash * 0.22);
        if (crack > 0.55) {
          col = gold;
        }
        if (crack > 0.86 || (fullFlash > 0.65 && cut > 0.52)) {
          col = whiteHot;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Layer 1 — Short high-pressure ignition nozzle jet right out of the jaws (first 30-35% of range).
 * Searing white-gold -> gold -> vivid purple throat flash immediately wrapped in jagged pitch-black flame,
 * tearing aggressively at the tip via hard-edged FBM discard so it hands off into Layer 2 rolling billows.
 */
export function createBlackFlameBeamMaterial(isInnerCore = false): {
  material: THREE.ShaderMaterial;
  uniforms: BlackFlameBeamUniforms;
} {
  const uniforms: BlackFlameBeamUniforms = {
    uTime: { value: 0 },
    uPower: { value: 1.0 },
    uFade: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    transparent: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPower;

      varying float vAlong;
      varying float vNoise;
      varying vec3 vLocalPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        vAlong = clamp(uv.y, 0.0, 1.0);
        vec3 nCoord = vec3(position.xy * 1.9, position.z * 2.2 - uTime * 14.0);
        float flick = snoise(nCoord);
        float flick2 = snoise(nCoord * 2.3 + vec3(3.7, -2.1, -uTime * 8.5));
        float amp = (flick * 0.62 + flick2 * 0.38) * (0.14 + 0.48 * vAlong) * (0.7 + 0.5 * uPower);

        // Flare violently perpendicular to the nozzle axis (+Z)
        vec2 radial = length(position.xy) > 0.001 ? normalize(position.xy) : vec2(1.0, 0.0);
        vec3 displaced = position + vec3(radial * amp, 0.0);

        vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
        vLocalPos = displaced;
        vNoise = flick * 0.5 + 0.5;
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uPower;
      uniform float uFade;

      varying float vAlong;
      varying float vNoise;
      varying vec3 vLocalPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        vec3 p = vLocalPos * vec3(2.8, 2.8, 2.0) - vec3(0.0, 0.0, uTime * 15.5);
        float f = smokeFbm(p) * 0.5 + 0.5;
        float streak = mix(f, vNoise, 0.38);

        // Aggressive hard-edged tear after 45% length so the nozzle shreds cleanly into rolling billows
        float tipErode = smoothstep(0.45, 1.0, vAlong) * 0.86;
        float fadeErode = (1.0 - uFade) * 0.94;
        float cut = 0.22 + tipErode + fadeErode;
        if (streak < cut) {
          discard;
        }

        vec3 N = normalize(vViewNormal);
        if (!gl_FrontFacing) N = -N;
        float rim = 1.0 - abs(dot(N, normalize(vViewDir)));

        vec3 abyss = vec3(0.039, 0.027, 0.063);      // #0a0710
        vec3 violetMid = vec3(0.184, 0.145, 0.259);  // #2f2542
        vec3 purple = vec3(0.659, 0.333, 0.969);     // #a855f7 vivid purple flame
        vec3 deepPurple = vec3(0.486, 0.227, 0.929); // #7c3aed deep electric purple
        vec3 gold = vec3(1.0, 0.851, 0.231);         // #ffd93b
        vec3 whiteHot = vec3(1.0, 0.953, 0.690);     // #fff3b0

        vec3 col = abyss;
        ${
          isInnerCore
            ? /* glsl */ `
          float throat = 1.0 - smoothstep(0.05, 0.78, vAlong);
          col = purple;
          if (throat * 0.75 + streak * 0.38 > 0.54) {
            col = gold;
          }
          if (throat * 0.92 + streak * 0.32 > 0.80 && vAlong < 0.45) {
            col = whiteHot;
          }
        `
            : /* glsl */ `
          // Searing white-gold -> gold -> vivid purple throat flash wrapped in jagged pitch-black flame
          float throatGlow = 1.0 - smoothstep(0.02, 0.42, vAlong);
          if (throatGlow > 0.66) {
            col = whiteHot;
          } else if (throatGlow > 0.36) {
            col = gold;
          } else if (throatGlow > 0.14 && f > 0.45) {
            col = purple;
          } else {
            col = abyss;
            // Crackling vivid purple edge flickers along nozzle rim & dissolving tongues
            if (streak < cut + 0.10) {
              col = f > 0.56 ? purple : deepPurple;
            } else if (rim > 0.52 && vAlong < 0.78) {
              col = f > 0.55 ? gold : purple;
            } else if (f > 0.74 && vAlong < 0.68) {
              col = purple;
            } else if (rim > 0.38) {
              col = violetMid;
            }
          }
        `
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Layer 3 — Shared shader for flickering jagged black-and-purple ground fire tongues
 * licking upward from smoldering scorched ground patches.
 */
export function createGroundFlameTongueMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: GroundFlameUniforms;
} {
  const uniforms: GroundFlameUniforms = {
    uTime: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    transparent: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        vUv = uv;
        vec4 worldBase = modelMatrix * vec4(position, 1.0);
        float sway = snoise(vec3(worldBase.xz * 1.4, uv.y * 2.2 - uTime * 7.0));
        vec3 pos = position;
        pos.x += sway * 0.18 * uv.y;
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        // Taper sharply into a dancing jagged flame tongue toward uv.y = 1.0
        float centerDist = abs(vUv.x - 0.5) * 2.0;
        float taper = mix(0.88, 0.08, pow(vUv.y, 0.85));
        float f = smokeFbm(vec3(vWorldPos.x * 2.4, vUv.y * 2.6 - uTime * 7.5, vWorldPos.z * 2.4)) * 0.5 + 0.5;
        float mask = (taper - centerDist) + (f - 0.45) * 0.65 - vUv.y * 0.25;
        if (mask < 0.04) {
          discard;
        }

        vec3 abyss = vec3(0.039, 0.027, 0.063);      // #0a0710
        vec3 violetRim = vec3(0.345, 0.290, 0.439);  // #584a70
        vec3 purple = vec3(0.659, 0.333, 0.969);     // #a855f7 vivid purple flame
        vec3 deepPurple = vec3(0.486, 0.227, 0.929); // #7c3aed
        vec3 gold = vec3(1.0, 0.851, 0.231);         // #ffd93b

        vec3 col = abyss;
        if (vUv.y < 0.34 && centerDist < 0.42) {
          col = vUv.y < 0.16 ? gold : purple;
        } else if (mask < 0.14) {
          col = vUv.y < 0.52 ? purple : violetRim;
        } else if (vUv.y < 0.5 && f > 0.68) {
          col = deepPurple;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Generates a crisp 256x256 (4x4 grid of 16x16 chunky pixels, NearestFilter)
 * 3-stage Fire-to-Smoke-to-Erosion flamethrower billow sprite sheet for `three.quarks`:
 * - Frames 0-4  (age 0.00-0.28): Blazing dark fire — #09070f core with vivid purple #a855f7 / #7c3aed & #ffd93b rim flickers
 * - Frames 5-11 (age 0.28-0.75): Thick churning 3-tone cel-shaded charcoal-violet smoke (#140f1d / #2f2542 / #584a70)
 * - Frames 12-15 (age 0.75-1.00): Hard-edged pixel-art noise alpha erosion tearing into ragged ink shreds
 */
export function createPixelBlackFlameSheetTexture(): THREE.CanvasTexture {
  const cols = 4;
  const rows = 4;
  const cellRes = 16;
  const pxScale = 4;
  const tileSize = cellRes * pxScale;
  const width = tileSize * cols;
  const height = tileSize * rows;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);

  const hash2 = (x: number, y: number, s: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453123;
    return n - Math.floor(n);
  };
  const noise2 = (x: number, y: number, s: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    return (
      (hash2(ix, iy, s) * (1 - u) + hash2(ix + 1, iy, s) * u) * (1 - v) +
      (hash2(ix, iy + 1, s) * (1 - u) + hash2(ix + 1, iy + 1, s) * u) * v
    );
  };
  const fbm2 = (x: number, y: number, s: number) =>
    noise2(x, y, s) * 0.62 + noise2(x * 2.1, y * 2.1, s + 7.1) * 0.38;

  const FIRE_CORE = '#09070f';
  const FIRE_PURPLE = '#a855f7';
  const FIRE_DEEP_PURPLE = '#7c3aed';
  const FIRE_GOLD = '#ffd93b';
  const WHITE_HOT = '#f3e8ff';
  const SMOKE_CORE = '#140f1d';
  const SMOKE_MID = '#2f2542';
  const SMOKE_RIM = '#584a70';

  const totalFrames = cols * rows;
  for (let frame = 0; frame < totalFrames; frame++) {
    const col = frame % cols;
    const row = Math.floor(frame / cols);
    const tileX = col * tileSize;
    const tileY = (rows - 1 - row) * tileSize;
    const t = frame / (totalFrames - 1);

    // Tight jagged fireball at age 0-0.28 -> lush expanding multi-lobe smoke at 0.28-0.75 -> shreds at 0.75-1.0
    const radius =
      frame <= 4
        ? 0.66 + (frame / 4) * 0.2
        : frame <= 11
          ? 0.88 + ((frame - 5) / 6) * 0.08
          : 0.94;
    const erode = frame < 11 ? 0 : Math.pow((frame - 10) / 5, 1.1) * 0.98;

    const lobes = [
      { cx: 0.0, cy: -0.02, r: 0.94 },
      { cx: -0.3 + Math.sin(frame * 0.75) * 0.07, cy: 0.14, r: 0.66 },
      { cx: 0.3 + Math.cos(frame * 0.85) * 0.07, cy: 0.08, r: 0.64 },
      { cx: -0.1, cy: -0.3 + Math.sin(frame * 0.55) * 0.05, r: 0.64 },
      { cx: 0.22, cy: -0.22, r: 0.55 },
    ];

    for (let py = 0; py < cellRes; py++) {
      for (let px = 0; px < cellRes; px++) {
        const nx = ((px + 0.5) / cellRes) * 2 - 1;
        const ny = ((py + 0.5) / cellRes) * 2 - 1;
        const dist = Math.hypot(nx, ny);
        const angle = Math.atan2(ny, nx);
        const n = fbm2(nx * 2.6 + frame * 0.47, ny * 2.6 - frame * 0.35, 31);

        let field: number;
        if (frame <= 4) {
          // Spiky, fierce flame burst silhouette
          const spike = Math.sin(angle * 5.0 + frame * 1.1) * 0.15;
          field = 1.0 - dist / radius + spike;
        } else {
          // Billowing multi-lobe cel-shaded cloud silhouette
          field = 0;
          for (const l of lobes) {
            field = Math.max(field, 1.0 - Math.hypot(nx - l.cx, ny - l.cy) / (radius * l.r));
          }
        }

        const density = field * 0.82 + (n - 0.46) * 0.54;
        const cut = 0.06 + erode * 0.82;
        const fleckNoise = hash2(px + frame * 13.7, py + frame * 29.1, 9);
        const keepShred = frame >= 12 && frame <= 14 && field > 0.06 && n > 0.58 && fleckNoise > 0.62;
        if (density <= cut && !keepShred) continue;

        let fill = SMOKE_CORE;
        if (frame <= 4) {
          // Stage 1 (age 0.0-0.28): Abyssal black fire with vivid purple & subtle gold rim flickers
          fill = FIRE_CORE;
          if (frame <= 1 && dist < 0.36 && density > 0.52) {
            fill = WHITE_HOT;
          } else if (frame <= 2 && dist < 0.45 && density > 0.5) {
            fill = FIRE_GOLD;
          } else if (density < cut + 0.15) {
            fill = n > 0.48 ? FIRE_PURPLE : FIRE_DEEP_PURPLE;
          } else if (density < cut + 0.25 && n > 0.56) {
            fill = FIRE_DEEP_PURPLE;
          }
        } else if (frame <= 11) {
          // Stage 2 (age 0.28-0.75): Thick churning 3-tone cel-shaded charcoal-violet smoke
          const lightTerm = -ny * 0.66 - nx * 0.32 + (n - 0.45) * 0.62;
          if (frame === 5 && density < cut + 0.11 && n > 0.58) {
            // Brief cooling purple flicker during fire->smoke transition
            fill = FIRE_PURPLE;
          } else if (lightTerm > 0.32) {
            fill = SMOKE_RIM;
          } else if (lightTerm > 0.02 && density > cut + 0.1) {
            fill = SMOKE_MID;
          } else {
            fill = SMOKE_CORE;
          }
        } else {
          // Stage 3 (age 0.75-1.00): Hard-edged noise erosion tearing into ragged ink shreds
          fill = !keepShred && density > cut + 0.16 && -ny > 0.1 ? SMOKE_MID : SMOKE_CORE;
        }

        ctx.fillStyle = fill;
        ctx.fillRect(tileX + px * pxScale, tileY + py * pxScale, pxScale, pxScale);
      }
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
