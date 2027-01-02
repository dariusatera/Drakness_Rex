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
  // 2-octave FBM: visually identical at pixel-art resolution while cutting ~33% fragment ALU cost
  float value = 0.64 * snoise(p);
  value += 0.36 * snoise(p * 2.07 + vec3(3.1, -1.7, 2.3));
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
        float fn = snoise(flowPos) * 0.5 + 0.5;
        float ripple = mix(vRippleNoise, fn, 0.56);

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
  const size = 1280;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Deterministic PRNG for repeatable lush cozy-pastel countryside pixels
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // World coordinate [-80, +80] maps to [0, 1280] (160x160 expanded map plane)
  const worldToPx = (w: number) => ((w + 80) / 160) * size;
  const scalePx = (len: number) => (len / 160) * size;

  // 1. Base lush sunlit pastel meadow grass
  ctx.fillStyle = '#74a341';
  ctx.fillRect(0, 0, size, size);

  // Broad painterly sunlit/shaded pastel meadow patches
  const grassTones = ['#82b24a', '#699738', '#8ebe54', '#5f8b32', '#78a844', '#94c45a'];
  for (let i = 0; i < 640; i++) {
    ctx.fillStyle = grassTones[Math.floor(rand() * grassTones.length)];
    const x = Math.floor(rand() * size);
    const y = Math.floor(rand() * size);
    const w = 14 + Math.floor(rand() * 54);
    const h = 12 + Math.floor(rand() * 44);
    ctx.fillRect(x, y, w, h);
  }

  // Soft sunlit meadow clearings & darker forest perimeter shading outside playable extent
  ctx.save();
  const edgeGrad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    scalePx(46),
    size * 0.5,
    size * 0.5,
    scalePx(76),
  );
  edgeGrad.addColorStop(0, 'rgba(0,0,0,0)');
  edgeGrad.addColorStop(1, 'rgba(34, 62, 22, 0.36)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(0, 0, size, size);
  ctx.restore();

  // Crisp pixel grass blade dither specks across the entire meadow
  const speckColors = ['#9cc95e', '#527c28', '#a8d367', '#4a7223', '#8cb950'];
  for (let i = 0; i < 12500; i++) {
    ctx.fillStyle = speckColors[Math.floor(rand() * speckColors.length)];
    const x = Math.floor(rand() * (size / 2)) * 2;
    const y = Math.floor(rand() * (size / 2)) * 2;
    ctx.fillRect(x, y, 2, 2 + Math.floor(rand() * 3));
  }

  // 2. Winding warm ochre/tan dirt road loop with worn wheel ruts
  const drawWindingDirtRoad = (pts: ReadonlyArray<[number, number]>, widthWorld: number) => {
    if (pts.length < 2) return;
    const tracePath = (offsetX = 0, offsetZ = 0) => {
      ctx.beginPath();
      ctx.moveTo(worldToPx(pts[0][0] + offsetX), worldToPx(pts[0][1] + offsetZ));
      for (let i = 1; i < pts.length - 1; i++) {
        const xc = (pts[i][0] + pts[i + 1][0]) * 0.5 + offsetX;
        const zc = (pts[i][1] + pts[i + 1][1]) * 0.5 + offsetZ;
        ctx.quadraticCurveTo(
          worldToPx(pts[i][0] + offsetX),
          worldToPx(pts[i][1] + offsetZ),
          worldToPx(xc),
          worldToPx(zc),
        );
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(worldToPx(last[0] + offsetX), worldToPx(last[1] + offsetZ));
    };

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Grassy-ochre soft transition verge
    ctx.strokeStyle = '#84863f';
    ctx.lineWidth = scalePx(widthWorld + 2.5);
    tracePath();
    ctx.stroke();

    // Rich warm ochre main dirt
    ctx.strokeStyle = '#ad7f4b';
    ctx.lineWidth = scalePx(widthWorld);
    tracePath();
    ctx.stroke();

    // Sunlit dusty tan center highlight
    ctx.strokeStyle = '#c1955e';
    ctx.lineWidth = scalePx(widthWorld * 0.54);
    tracePath();
    ctx.stroke();

    // Worn twin wagon/tractor wheel ruts
    if (widthWorld >= 4.4) {
      const rutOff = widthWorld * 0.2;
      ctx.strokeStyle = 'rgba(126, 86, 44, 0.58)';
      ctx.lineWidth = scalePx(0.68);
      tracePath(-rutOff * 0.65, -rutOff * 0.65);
      ctx.stroke();
      tracePath(rutOff * 0.65, rutOff * 0.65);
      ctx.stroke();
    }

    ctx.restore();
  };

  // Main East-West countryside lane linking Village -> Crossroads -> Greenhouses/Orchard
  drawWindingDirtRoad(
    [
      [-58, 5],
      [-26, 5.5],
      [-3, 3.2],
      [20, 2.0],
      [46, 4.0],
      [62, 5.5],
    ],
    7.2,
  );
  // Central North-South Farm Spine
  drawWindingDirtRoad(
    [
      [-2, -52],
      [-2.5, -24],
      [-2.2, 3.2],
      [0.5, 25],
      [2.5, 52],
    ],
    6.8,
  );
  // Zone 1 Barnyard Loop (Barn, Silos, Tractor, Windmill, Water Tower)
  drawWindingDirtRoad(
    [
      [-2.5, -12],
      [-15, -13],
      [-28, -16],
      [-28, -32],
      [-12, -33],
      [-2.5, -28],
    ],
    6.2,
  );
  // Zone 2 Greenhouse Nursery Loop (NE)
  drawWindingDirtRoad(
    [
      [-2.5, -28],
      [15, -33],
      [38, -28],
      [39, -11],
      [22, 2.0],
    ],
    5.4,
  );
  // Zone 3 Orchard & Pond Lane (SE)
  drawWindingDirtRoad(
    [
      [0.5, 24],
      [17, 25],
      [28, 29],
    ],
    4.8,
  );
  // Zone 4 Roadside Village Lane (SW)
  drawWindingDirtRoad(
    [
      [-16, 5.2],
      [-20, 15],
      [-20, 28],
      [-38, 28],
    ],
    5.2,
  );

  // Broad warm ochre clearings at crossroads and barnyard plaza
  ctx.fillStyle = '#ad7f4b';
  ctx.beginPath();
  ctx.ellipse(worldToPx(-2.5), worldToPx(3.0), scalePx(9.2), scalePx(7.4), 0.12, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#bc905a';
  ctx.beginPath();
  ctx.ellipse(worldToPx(-16.5), worldToPx(-16.5), scalePx(14.5), scalePx(9.6), -0.08, 0, Math.PI * 2);
  ctx.fill();

  // Dusty ochre speckles & tiny pebbles across roads and yards
  const dirtSpecks = ['#906639', '#cea36e', '#7f5830', '#b78a56'];
  for (let i = 0; i < 4200; i++) {
    const wx = -54 + rand() * 108;
    const wz = -50 + rand() * 100;
    const onMainX = Math.abs(wz - 3.6) < 4.5;
    const onMainZ = Math.abs(wx + 1.0) < 4.2;
    const inYard = Math.hypot(wx + 16, wz + 17) < 16;
    if (onMainX || onMainZ || inYard) {
      ctx.fillStyle = dirtSpecks[Math.floor(rand() * dirtSpecks.length)];
      ctx.fillRect(Math.floor(worldToPx(wx)), Math.floor(worldToPx(wz)), 3, 2);
    }
  }

  // 3. Curved slate asphalt countryside road on the far western Village Corridor
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#929992'; // gravel shoulder
  ctx.lineWidth = scalePx(9.4);
  ctx.beginPath();
  ctx.moveTo(worldToPx(-76), worldToPx(-24));
  ctx.quadraticCurveTo(worldToPx(-47), worldToPx(-14), worldToPx(-45), worldToPx(34));
  ctx.lineTo(worldToPx(-43), worldToPx(76));
  ctx.stroke();

  ctx.strokeStyle = '#5c6470'; // pastel slate asphalt
  ctx.lineWidth = scalePx(7.2);
  ctx.beginPath();
  ctx.moveTo(worldToPx(-76), worldToPx(-24));
  ctx.quadraticCurveTo(worldToPx(-47), worldToPx(-14), worldToPx(-45), worldToPx(34));
  ctx.lineTo(worldToPx(-43), worldToPx(76));
  ctx.stroke();

  ctx.strokeStyle = '#cfd5ce';
  ctx.lineWidth = scalePx(0.45);
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.moveTo(worldToPx(-76), worldToPx(-24));
  ctx.quadraticCurveTo(worldToPx(-47), worldToPx(-14), worldToPx(-45), worldToPx(34));
  ctx.lineTo(worldToPx(-43), worldToPx(76));
  ctx.stroke();
  ctx.restore();

  // 4. Cozy stepping stone paths (Farmhouse Cottage porch -> lane, Greenhouse walkway)
  const drawSteppingStones = (stones: ReadonlyArray<[number, number, number]>) => {
    for (const [sx, sz, r] of stones) {
      ctx.fillStyle = '#7e7d75';
      ctx.beginPath();
      ctx.ellipse(worldToPx(sx) + 1.5, worldToPx(sz) + 1.5, scalePx(r), scalePx(r * 0.78), 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d3cdc0';
      ctx.beginPath();
      ctx.ellipse(worldToPx(sx), worldToPx(sz), scalePx(r), scalePx(r * 0.78), 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  drawSteppingStones([
    [-25.5, 21.5, 0.75],
    [-23.6, 21.2, 0.68],
    [-21.8, 20.8, 0.72],
    [15.5, -18.5, 0.7],
    [18.0, -18.5, 0.72],
    [20.6, -18.2, 0.68],
    [23.2, -18.0, 0.74],
    [26.0, -18.2, 0.7],
    [28.8, -18.6, 0.72],
    [25.5, 31.2, 0.72],
    [27.4, 32.8, 0.68],
  ]);

  // 5. Neat tilled crop soil plots (Zone 3 Golden Crop Fields) & flower nursery beds (Zone 2)
  const drawCropPlot = (
    cx: number,
    cz: number,
    widthW: number,
    depthW: number,
    rows: number,
    horizontal = true,
    soilDark = '#4a331f',
    soilLight = '#6c5035',
  ) => {
    const left = worldToPx(cx - widthW / 2);
    const top = worldToPx(cz - depthW / 2);
    const pw = scalePx(widthW);
    const ph = scalePx(depthW);

    ctx.fillStyle = '#573d26';
    ctx.fillRect(left - 2, top - 2, pw + 4, ph + 4);

    for (let r = 0; r < rows; r++) {
      if (horizontal) {
        const y = top + (r / rows) * ph;
        const rowH = ph / rows;
        ctx.fillStyle = soilDark;
        ctx.fillRect(left, y, pw, rowH * 0.64);
        ctx.fillStyle = soilLight;
        ctx.fillRect(left, y + rowH * 0.64, pw, rowH * 0.36);
      } else {
        const x = left + (r / rows) * pw;
        const rowW = pw / rows;
        ctx.fillStyle = soilDark;
        ctx.fillRect(x, top, rowW * 0.64, ph);
        ctx.fillStyle = soilLight;
        ctx.fillRect(x + rowW * 0.64, top, rowW * 0.36, ph);
      }
    }
  };

  // Zone 3 Crop Beds: Golden Wheat (SE), Corn (Far SE), Cabbages (South-West of spine), South Wheat
  drawCropPlot(15, 13.5, 16, 11, 8, true, '#5c4223', '#7f5e34');
  drawCropPlot(34, 13.5, 13, 11, 7, false, '#4d3520', '#6d4e31');
  drawCropPlot(-10.5, 22, 13, 12, 7, false, '#47311d', '#674b30');
  drawCropPlot(14.5, 36, 15, 11, 7, true, '#5c4223', '#7f5e34');

  // Zone 2 Flower Nursery Soil Strips
  drawCropPlot(12.5, -7.2, 8.5, 4.2, 4, true, '#4e3723', '#6b4d33');
  drawCropPlot(24.0, -5.8, 10.0, 4.0, 4, true, '#4e3723', '#6b4d33');

  // 6. Sunlit Countryside Pond (Zone 3 South-East corner)
  ctx.save();
  const pondX = worldToPx(36);
  const pondZ = worldToPx(36);
  // Sandy pebble bank
  ctx.fillStyle = '#c8aa74';
  ctx.beginPath();
  ctx.ellipse(pondX, pondZ, scalePx(8.6), scalePx(6.8), -0.18, 0, Math.PI * 2);
  ctx.fill();
  // Shallow aqua rim
  ctx.fillStyle = '#8ad1cf';
  ctx.beginPath();
  ctx.ellipse(pondX, pondZ, scalePx(7.4), scalePx(5.7), -0.18, 0, Math.PI * 2);
  ctx.fill();
  // Deep sunlit teal-blue pond center
  ctx.fillStyle = '#5da8b3';
  ctx.beginPath();
  ctx.ellipse(pondX + 4, pondZ + 3, scalePx(5.8), scalePx(4.3), -0.18, 0, Math.PI * 2);
  ctx.fill();
  // Crisp pixel water shimmer highlights
  ctx.fillStyle = '#b9ede8';
  ctx.fillRect(pondX - scalePx(2.8), pondZ - scalePx(1.5), scalePx(2.4), scalePx(0.45));
  ctx.fillRect(pondX + scalePx(0.8), pondZ + scalePx(0.9), scalePx(3.0), scalePx(0.45));
  ctx.fillRect(pondX - scalePx(1.2), pondZ + scalePx(2.0), scalePx(1.8), scalePx(0.38));
  ctx.restore();

  // 7. Subtle foundation pads underneath major landmarks (Barn, Silos, Greenhouses, Farmhouse)
  const drawPad = (cx: number, cz: number, w: number, d: number, fill = '#94988f', inner = '#80857c') => {
    ctx.fillStyle = fill;
    ctx.fillRect(worldToPx(cx - w / 2), worldToPx(cz - d / 2), scalePx(w), scalePx(d));
    ctx.fillStyle = inner;
    ctx.fillRect(
      worldToPx(cx - w / 2 + 0.4),
      worldToPx(cz - d / 2 + 0.4),
      scalePx(w - 0.8),
      scalePx(d - 0.8),
    );
  };
  drawPad(-22, -24, 15.6, 10.2); // Main Barn
  drawPad(-11.8, -24.5, 5.0, 5.0); // Silo 1
  drawPad(-7.4, -22.2, 4.6, 4.6); // Silo 2
  drawPad(18, -24, 9.6, 6.6, '#8f9b96', '#7d8a85'); // Greenhouse 1
  drawPad(31, -24, 9.6, 6.6, '#8f9b96', '#7d8a85'); // Greenhouse 2
  drawPad(26, -12.5, 10.4, 6.6, '#8f9b96', '#7d8a85'); // Greenhouse 3
  drawPad(-31, 21, 11.4, 8.8, '#9f9686', '#8d8475'); // Farmhouse Cottage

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

        vec3 abyss = vec3(0.035, 0.027, 0.059);       // #09070f pitch black smoke
        vec3 deepViolet = vec3(0.298, 0.114, 0.584);  // #4c1d95 dark violet edge
        vec3 violetRim = vec3(0.427, 0.157, 0.851);   // #6d28d9 deep dark-violet flame
        vec3 emberOrange = vec3(1.25, 0.42, 0.08);    // HDR molten deep orange
        vec3 blazeOrange = vec3(1.68, 0.78, 0.14);    // HDR bright molten orange
        vec3 gold = vec3(2.05, 1.72, 0.46);           // HDR hot golden core (selective bloom)

        vec3 col = abyss;
        if (cut > 0.44 && cut < 0.58) {
          col = deepViolet;
        }
        if (cut > 0.68 || viewDot < 0.34) {
          col = violetRim;
        }
        // Fierce molten orange-gold inner fire (zero washed-out pure white)
        float crack = smoothstep(0.52, 0.78, viewDot * 0.68 + f * 0.44 + uCharge * 0.20 + fullFlash * 0.22);
        if (crack > 0.35) {
          col = emberOrange;
        }
        if (crack > 0.60) {
          col = blazeOrange;
        }
        if (crack > 0.82 || (fullFlash > 0.68 && cut > 0.54)) {
          col = gold;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Layer 1 — Tight high-pressure molten ignition nozzle strictly anchored at the jaws (first 20-25% of range).
 * Fiercely boiling molten orange-gold core (#ffd93b -> #ff7a18 -> #d9480f) laced with deep dark-violet
 * flame rim (#6d28d9 / #4c1d95), immediately swallowed by pitch-black oil smoke (#09070f / #140f1d).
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
        vec3 nCoord = vec3(position.xy * 2.1, position.z * 2.5 - uTime * 15.0);
        float flick = snoise(nCoord);
        float flick2 = snoise(nCoord * 2.4 + vec3(3.7, -2.1, -uTime * 9.5));
        float amp = (flick * 0.62 + flick2 * 0.38) * (0.12 + 0.42 * vAlong) * (0.7 + 0.45 * uPower);

        // Flare turbulently perpendicular to the nozzle axis (+Z)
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
        vec3 p = vLocalPos * vec3(3.0, 3.0, 2.2) - vec3(0.0, 0.0, uTime * 16.5);
        float f = smokeFbm(p) * 0.5 + 0.5;
        float streak = mix(f, vNoise, 0.38);

        // Shred cleanly past 42% nozzle length so tight mouth fire hands straight off into dark billowing smoke
        float tipErode = smoothstep(0.42, 1.0, vAlong) * 0.88;
        float fadeErode = (1.0 - uFade) * 0.94;
        float cut = 0.20 + tipErode + fadeErode;
        if (streak < cut) {
          discard;
        }

        vec3 N = normalize(vViewNormal);
        if (!gl_FrontFacing) N = -N;
        float rim = 1.0 - abs(dot(N, normalize(vViewDir)));

        vec3 pitchBlack  = vec3(0.035, 0.027, 0.059); // #09070f pitch-black oil smoke
        vec3 smokeCore   = vec3(0.078, 0.059, 0.114); // #140f1d deep smoke core
        vec3 smokeMid    = vec3(0.157, 0.125, 0.239); // #28203d smoky midtone
        vec3 darkViolet  = vec3(0.298, 0.114, 0.584); // #4c1d95 deep dark-violet rim
        vec3 violetFlame = vec3(0.427, 0.157, 0.851); // #6d28d9 dark-violet flame edge
        vec3 deepOrange  = vec3(1.25,  0.42,  0.08);  // HDR molten ember orange
        vec3 hotOrange   = vec3(1.72,  0.80,  0.14);  // HDR blazing orange fire
        vec3 moltenGold  = vec3(2.05,  1.72,  0.46);  // HDR intense jaw-core gold (selective bloom)

        vec3 col = pitchBlack;
        ${
          isInnerCore
            ? /* glsl */ `
          // Intense directional molten fire tongue anchored right inside/outside the open jaws
          float heat = clamp((1.0 - smoothstep(0.0, 0.86, vAlong)) * 0.85 + streak * 0.35, 0.0, 1.0);
          col = darkViolet;
          if (heat > 0.32) col = deepOrange;
          if (heat > 0.54) col = hotOrange;
          if (heat > 0.78 && vAlong < 0.52) col = moltenGold;
        `
            : /* glsl */ `
          // Molten orange-gold mouth ignition laced with dark-violet rim, rapidly swallowed by pitch-black smoke
          float throatHeat = 1.0 - smoothstep(0.04, 0.56, vAlong);
          float fireMix = throatHeat * 0.82 + f * 0.32;
          if (throatHeat > 0.62 && f > 0.35) {
            col = moltenGold;
          } else if (fireMix > 0.58 && vAlong < 0.48) {
            col = hotOrange;
          } else if (fireMix > 0.42 && vAlong < 0.62) {
            col = deepOrange;
          } else if (rim > 0.48 && vAlong < 0.66 && f > 0.44) {
            col = f > 0.62 ? violetFlame : darkViolet;
          } else {
            // Pitch-black smoke swallowing the jet forward
            col = pitchBlack;
            if (streak < cut + 0.08 && vAlong < 0.58) {
              col = darkViolet;
            } else if (rim > 0.52) {
              col = smokeMid;
            } else if (f > 0.56) {
              col = smokeCore;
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
 * Layer 3 — Shared shader for flickering jagged black-and-amber ground fire tongues
 * licking upward from smoldering scorched ground patches (cohesive with burnt grass & dark smoke).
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

        vec3 abyss      = vec3(0.035, 0.027, 0.059); // #09070f pitch smoke flame body
        vec3 smokeMid   = vec3(0.157, 0.125, 0.239); // #28203d dark smoke crest
        vec3 darkViolet = vec3(0.298, 0.114, 0.584); // #4c1d95 restrained dark-violet rim
        vec3 deepOrange = vec3(1.42, 0.46, 0.09);     // HDR molten ember base
        vec3 warmAmber  = vec3(1.92, 1.38, 0.34);     // HDR hot base core (selective bloom)

        vec3 col = abyss;
        if (vUv.y < 0.34 && centerDist < 0.44) {
          col = vUv.y < 0.16 ? warmAmber : deepOrange;
        } else if (mask < 0.13) {
          col = vUv.y < 0.45 ? deepOrange : (vUv.y < 0.72 ? darkViolet : smokeMid);
        } else if (vUv.y < 0.45 && f > 0.66) {
          col = darkViolet;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Generates a crisp 384x384 (6x6 = 36-frame grid of 16x16 chunky pixel cells, NearestFilter)
 * billowing dark-smoke flamethrower sprite sheet for `three.quarks`:
 * - IMPORTANT: `three.quarks` maps `uvTile = 0` to TOP-LEFT (`canvas y = 0`) and `uvTile = 35` to BOTTOM-RIGHT (`canvas y = 320`),
 *   so `tileY = row * tileSize` plays strictly in forward chronological order (ZERO backwards star artifacts at the far tip!).
 * - Frames 0-6   (age 0.00-0.19): Tight boiling molten oil-smoke right out of jaws (#ffd93b -> #ff7a18 -> #d9480f core, subtle #4c1d95 rim, immediately wrapped in #09070f)
 * - Frames 7-24  (age 0.20-0.69): Lush, rounded cumulonimbus 3-tone cel-shaded dark smoke (#09070f / #140f1d / #28203d / #4e406b sunlit top rim) with animated FBM curl boil
 * - Frames 25-35 (age 0.70-1.00): Hard-edged pixel-art noise alpha erosion tearing cleanly into tiny floating dark charcoal ink flecks (#140f1d / #28203d) — ZERO pure-white or neon-purple pixels!
 */
export function createPixelBlackFlameSheetTexture(): THREE.CanvasTexture {
  const cols = 6;
  const rows = 6;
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
    noise2(x, y, s) * 0.60 + noise2(x * 2.15, y * 2.15, s + 7.1) * 0.40;

  // Cohesive palette matching T-Rex body, Meteor Slam, and molten mouth ignition (ZERO pure-white, ZERO neon-purple!)
  const ABYSS_SHADOW = '#09070f';
  const SMOKE_CORE = '#140f1d';
  const SMOKE_MID = '#28203d';
  const SMOKE_HIGHLIGHT = '#4e406b';
  const DARK_VIOLET_RIM = '#4c1d95';
  const DEEP_VIOLET_FLAME = '#6d28d9';
  const MOLTEN_DEEP = '#d9480f';
  const MOLTEN_ORANGE = '#ff7a18';
  const MOLTEN_GOLD = '#ffd93b';

  const totalFrames = cols * rows;
  for (let frame = 0; frame < totalFrames; frame++) {
    const col = frame % cols;
    const row = Math.floor(frame / cols);
    // three.quarks billboard shader reads row 0 from top of CanvasTexture (flipY = true)
    const tileX = col * tileSize;
    const tileY = row * tileSize;
    const t = frame / (totalFrames - 1); // 0.0 -> 1.0 chronological particle age

    // Smoothly expanding rounded cumulonimbus volume from mouth puff -> lush towering plume
    const radius =
      t < 0.22
        ? 0.64 + (t / 0.22) * 0.24
        : t < 0.72
          ? 0.88 + ((t - 0.22) / 0.50) * 0.10
          : 0.98;
    // Clean erosion starts strictly in the tail lifecycle (age 0.70 -> 1.0)
    const erode = t < 0.68 ? 0.0 : Math.pow((t - 0.68) / 0.32, 1.15) * 1.04;

    // 7 soft, rounded, tumbling cumulonimbus smoke lobes animated smoothly with curling boil motion
    const phase = frame * 0.24;
    const lobes = [
      { cx: Math.sin(phase * 0.7) * 0.05, cy: -0.02 + Math.cos(phase * 0.5) * 0.04, r: 0.84 },
      { cx: -0.34 + Math.sin(phase * 0.9) * 0.08, cy: 0.12 + Math.cos(phase * 0.7) * 0.06, r: 0.62 },
      { cx: 0.33 + Math.cos(phase * 0.85) * 0.08, cy: 0.10 + Math.sin(phase * 0.65) * 0.06, r: 0.60 },
      { cx: -0.18 + Math.cos(phase * 0.6) * 0.07, cy: -0.30 + Math.sin(phase * 0.8) * 0.05, r: 0.58 },
      { cx: 0.22 + Math.sin(phase * 0.75) * 0.07, cy: -0.26 + Math.cos(phase * 0.6) * 0.05, r: 0.54 },
      { cx: 0.02 + Math.sin(phase * 0.5) * 0.06, cy: -0.42 + Math.cos(phase * 0.7) * 0.04, r: 0.48 },
      { cx: -0.04 + Math.cos(phase * 0.8) * 0.07, cy: 0.32 + Math.sin(phase * 0.5) * 0.04, r: 0.52 },
    ];

    for (let py = 0; py < cellRes; py++) {
      for (let px = 0; px < cellRes; px++) {
        const nx = ((px + 0.5) / cellRes) * 2 - 1;
        const ny = ((py + 0.5) / cellRes) * 2 - 1;

        // Animated FBM curl-boil warp so every cloud visibly rolls and churns as it travels downrange
        const curlX = (fbm2(nx * 2.2 + phase * 0.45, ny * 2.2 - phase * 0.55, 19) - 0.5) * 0.26;
        const curlY = (fbm2(nx * 2.2 - phase * 0.35, ny * 2.2 - phase * 0.65, 43) - 0.5) * 0.26;
        const wx = nx + curlX;
        const wy = ny + curlY;

        // Smooth union of rounded cumulonimbus lobes (tracks best lobe + secondary lobe for 3D puff crevices)
        let bestField = -1;
        let secondField = -1;
        let bestLobeTop = 0;
        for (const l of lobes) {
          const dx = wx - l.cx;
          const dy = wy - l.cy;
          const d = Math.hypot(dx, dy) / (radius * l.r);
          const fVal = 1.0 - d;
          if (fVal > bestField) {
            secondField = bestField;
            bestField = fVal;
            // Local top-left sunlit shading per individual smoke lobe for crisp 3D cumulonimbus depth!
            bestLobeTop = (-dy * 0.72 - dx * 0.38) / Math.max(0.25, radius * l.r);
          } else if (fVal > secondField) {
            secondField = fVal;
          }
        }

        const n = fbm2(nx * 2.5 + phase * 0.32, ny * 2.5 - phase * 0.48, 31);
        const density = bestField * 0.84 + (n - 0.46) * 0.44;
        const cut = 0.06 + erode * 0.78;
        const fleckNoise = hash2(px + frame * 13.7, py + frame * 29.1, 9);
        const keepInkFleck =
          t >= 0.72 && t <= 0.96 && bestField > -0.04 && n > 0.55 && fleckNoise > 0.66;
        if (density <= cut && !keepInkFleck) continue;

        let fill = SMOKE_CORE;
        if (frame <= 6) {
          // Stage 1 (age 0.00-0.19): Tight boiling mouth fire immediately swallowed by pitch-black oil smoke
          const dist = Math.hypot(nx, ny);
          const fireFade = 1.0 - frame / 6.5; // rapidly cools into smoke before leaving mouth zone
          const heatVal = (1.0 - dist / (0.68 * radius)) * fireFade + (n - 0.45) * 0.32;
          if (frame <= 2 && heatVal > 0.68) {
            fill = MOLTEN_GOLD;
          } else if (frame <= 4 && heatVal > 0.48) {
            fill = MOLTEN_ORANGE;
          } else if (heatVal > 0.30) {
            fill = MOLTEN_DEEP;
          } else if (heatVal > 0.16 && density < cut + 0.24) {
            fill = n > 0.56 ? DEEP_VIOLET_FLAME : DARK_VIOLET_RIM;
          } else {
            // Pitch-black outer oil smoke wrapping the fire
            fill = -ny * 0.6 + n * 0.4 > 0.52 ? SMOKE_MID : ABYSS_SHADOW;
          }
        } else if (t < 0.70) {
          // Stage 2 (age 0.20-0.69): Lush 3-tone cel-shaded cumulonimbus dark smoke (ZERO pure white, ZERO neon purple!)
          const crevice = Math.max(0, 1.0 - Math.abs(bestField - secondField) * 4.5);
          const globalSun = -ny * 0.58 - nx * 0.30;
          const lightBand = globalSun * 0.62 + bestLobeTop * 0.42 + (n - 0.48) * 0.44 - crevice * 0.24;

          if (lightBand > 0.40 && density > cut + 0.04) {
            fill = SMOKE_HIGHLIGHT; // #4e406b crisp sunlit top contour
          } else if (lightBand > 0.04 && density > cut + 0.08) {
            fill = SMOKE_MID;       // #28203d smoky midtone
          } else if (lightBand < -0.28 || crevice > 0.58) {
            fill = ABYSS_SHADOW;    // #09070f deep shadow crevice
          } else {
            fill = SMOKE_CORE;      // #140f1d deep charcoal core
          }
        } else {
          // Stage 3 (age 0.70-1.00): Clean hard-edged ink-shred erosion into dark charcoal flecks (zero bright borders!)
          if (keepInkFleck) {
            fill = fleckNoise > 0.84 ? SMOKE_MID : SMOKE_CORE;
          } else {
            fill = density > cut + 0.16 && -ny > 0.12 ? SMOKE_MID : SMOKE_CORE;
          }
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
 * Generates a crisp 8x8 pixel-art ember/ash speck texture (NearestFilter) with ZERO star points
 * or white rings, used for understated warm ember specks & floating charcoal flecks in Black Flame Breath.
 */
export function createPixelEmberDotTexture(): THREE.CanvasTexture {
  const size = 8;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  // Crisp rounded pixel-art speck (6x6 with trimmed corners)
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(2, 1, 4, 6);
  ctx.fillRect(1, 2, 6, 4);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export interface BlazingSmokeCloudUniforms extends SmokeShaderUniforms {
  uHeat: { value: number };
  uSilhouetteErode: { value: number };
}

export interface MeteorRibbonUniforms extends SmokeShaderUniforms {
  uErodeFromTail: { value: number };
  uTailFade: { value: number };
  uFlowSpeed: { value: number };
  uHeat: { value: number };
  uSilhouetteErode: { value: number };
  uRootPin: { value: number };
}

export interface BlazingFireUniforms {
  uTime: { value: number };
  uIntensity: { value: number };
  uErosion: { value: number };
}

export interface SmolderingCraterUniforms {
  uTime: { value: number };
  uHeat: { value: number };
  uFade: { value: number };
  uSeed: { value: number };
  uStage2: { value: number };
}

export interface TargetReticleUniforms {
  uTime: { value: number };
  uCharge: { value: number };
  uReady: { value: number };
}

/**
 * Smooth-shaded turbulent burning smoke cloud shader for Meteor Slam (`SPACE`).
 * - Smooth normals (`flatShading: false`) — ZERO hard polygonal rock facets.
 * - Animated 3D Simplex/FBM vertex boiling + Fresnel + 3D FBM silhouette `discard`
 *   so outer cloud silhouettes ALWAYS read ragged, wispy, and turbulent like ink-smoke.
 * - Blends a blazing inner-fire gradient (`#ff5a00 -> #ffb82e -> #fff3b0`) controlled
 *   by `uHeat (0..1)` into our 3-tone charcoal-violet cel-shaded smoke (`#140f1d`, `#2f2542`, `#584a70`).
 */
export function createBlazingSmokeCloudMaterial(options?: {
  displacement?: number;
  speed?: number;
  erosion?: number;
  heat?: number;
  silhouetteErode?: number;
  coreHex?: string;
  midHex?: string;
  rimHex?: string;
}): { material: THREE.Material; uniforms: BlazingSmokeCloudUniforms } {
  const uniforms: BlazingSmokeCloudUniforms = {
    uTime: { value: 0 },
    uTurbulence: { value: 1.0 },
    uDisplacement: { value: options?.displacement ?? 0.2 },
    uSpeed: { value: options?.speed ?? 2.3 },
    uErosion: { value: options?.erosion ?? 0.05 },
    uHeat: { value: options?.heat ?? 0.0 },
    uSilhouetteErode: { value: options?.silhouetteErode ?? 0.3 },
    uCoreColor: { value: new THREE.Color(options?.coreHex ?? '#120e1c') },
    uMidColor: { value: new THREE.Color(options?.midHex ?? '#28203d') },
    uRimColor: { value: new THREE.Color(options?.rimHex ?? '#4e406b') },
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
    cacheKey: () => 'csm-blazing-smoke-cloud-v1',
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uTurbulence;
      uniform float uDisplacement;
      uniform float uSpeed;

      varying vec3 vSmokeWorldPos;
      varying float vSmokeNoise;
      varying float vLocalNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * uSpeed;
        vec3 baseWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 nPos = baseWorld * 0.88 - vec3(0.0, t * 1.05, 0.0)
          + vec3(sin(t * 0.7) * 0.45, 0.0, cos(t * 0.6) * 0.45);
        float n = smokeFbm(nPos);
        float n2 = snoise(position * 2.2 - vec3(0.0, t * 1.3, 0.0));
        float combined = n * 0.72 + n2 * 0.28;
        float disp = combined * uDisplacement * uTurbulence;
        csm_Position = position + normalize(normal) * disp;

        vSmokeWorldPos = (modelMatrix * vec4(csm_Position, 1.0)).xyz;
        vSmokeNoise = combined * 0.5 + 0.5;
        vLocalNoise = n2 * 0.5 + 0.5;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      uniform float uErosion;
      uniform float uHeat;
      uniform float uSilhouetteErode;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uRimColor;
      uniform vec3 uLightDir;

      varying vec3 vSmokeWorldPos;
      varying float vSmokeNoise;
      varying float vLocalNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * uSpeed;
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(vViewPosition);
        float ndv = abs(dot(N, V));
        float fresnel = 1.0 - clamp(ndv, 0.0, 1.0);

        // Multi-scale turbulent 3D FBM for ragged, wispy pixel-art smoke borders
        float fbmA = smokeFbm(vSmokeWorldPos * 1.38 - vec3(0.0, t * 0.85, 0.0)) * 0.5 + 0.5;
        float fbmB = snoise(vSmokeWorldPos * 2.75 - vec3(t * 0.45, t * 1.35, -t * 0.35)) * 0.5 + 0.5;
        float edgeMask = fbmA * 0.56 + vSmokeNoise * 0.26 + fbmB * 0.18;

        // Fresnel + 3D FBM silhouette tear so cloud edges are ALWAYS wispy & ragged, never hard spheres/rocks
        float silhouetteCut = pow(fresnel, 1.55) * uSilhouetteErode;
        float cut = uErosion + silhouetteCut;
        if (edgeMask < cut) {
          discard;
        }

        // Crisp 3-tone charcoal-violet cel-shaded smoke base (#140f1d / #2f2542 / #584a70)
        vec3 L = normalize((viewMatrix * vec4(uLightDir, 0.0)).xyz);
        float ndl = dot(N, L);
        float toneVal = ndl * 0.58 + edgeMask * 0.50;
        vec3 col = uCoreColor;
        col = mix(col, uMidColor, step(0.41, toneVal));
        float topRim = step(0.76, toneVal) + step(0.68, fresnel + (edgeMask - 0.5) * 0.24) * step(-0.1, ndl);
        col = mix(col, uRimColor, clamp(topRim, 0.0, 1.0));

        // Blazing inner-fire gradient (#ff5a00 -> #ffb82e -> #fff3b0) peeking through hot crevices & fiery rims
        if (uHeat > 0.02) {
          vec3 fireOrange = vec3(1.55, 0.54, 0.06);    // HDR #ff5a00
          vec3 fireAmber = vec3(1.82, 1.28, 0.30);     // HDR #ffb82e
          vec3 fireWhite = vec3(2.10, 1.96, 1.38);     // HDR #fff3b0

          // Hot crevices where boiling noise dips deep OR along burning inner margin near discard tears
          float crevice = smoothstep(0.32, 0.78, 1.0 - fbmA * 0.65 + (fbmB - 0.5) * 0.45);
          float burnMargin = 1.0 - smoothstep(cut, cut + 0.18, edgeMask);
          float coreFacing = (1.0 - fresnel) * 0.45 + vLocalNoise * 0.55;
          float heatField = uHeat * (crevice * 0.62 + burnMargin * 0.48 + coreFacing * 0.34);

          if (heatField > 0.88) {
            col = fireWhite;
          } else if (heatField > 0.66) {
            col = fireAmber;
          } else if (heatField > 0.46) {
            col = fireOrange;
          }
        } else if (edgeMask < cut + 0.065 && uErosion > 0.08) {
          // Crisp dark-ink outline along dissolving cool smoke margin
          col = uCoreColor;
        }

        csm_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Dedicated dark-smoke razor-wing material for Comet Dash Stage 2 ("Blazing Shadow-Wing Skim").
 * Keeps ~75-80% of the sweeping wing silhouette deep, crisp 3-tone dark charcoal-violet smoke
 * (#09070f / #140f1d / #28203d / #4e406b, strictly < 0.85 luminance) while restricting HDR molten
 * orange-gold bloom strictly to the razor-thin leading/trailing wing edges & outer wingtip!
 */
export function createShadowWingEdgeMaterial(options?: {
  displacement?: number;
  speed?: number;
  heat?: number;
  silhouetteErode?: number;
}): { material: THREE.Material; uniforms: BlazingSmokeCloudUniforms } {
  const uniforms: BlazingSmokeCloudUniforms = {
    uTime: { value: 0 },
    uTurbulence: { value: 1.0 },
    uDisplacement: { value: options?.displacement ?? 0.16 },
    uSpeed: { value: options?.speed ?? 3.4 },
    uErosion: { value: 0.05 },
    uHeat: { value: options?.heat ?? 0.65 },
    uSilhouetteErode: { value: options?.silhouetteErode ?? 0.3 },
    uCoreColor: { value: new THREE.Color('#09070f') },
    uMidColor: { value: new THREE.Color('#140f1d') },
    uRimColor: { value: new THREE.Color('#4e406b') },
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
    cacheKey: () => 'csm-shadow-wing-edge-v1',
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uTurbulence;
      uniform float uDisplacement;
      uniform float uSpeed;

      varying vec3 vSmokeWorldPos;
      varying float vSmokeNoise;
      varying vec2 vWingUv;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * uSpeed;
        vec3 baseWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec3 nPos = baseWorld * 0.92 - vec3(0.0, t * 0.95, 0.0);
        float n = smokeFbm(nPos);
        float disp = n * uDisplacement * uTurbulence;
        csm_Position = position + normalize(normal) * disp;

        vSmokeWorldPos = (modelMatrix * vec4(csm_Position, 1.0)).xyz;
        vSmokeNoise = n * 0.5 + 0.5;
        vWingUv = uv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      uniform float uErosion;
      uniform float uHeat;
      uniform float uSilhouetteErode;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uRimColor;
      uniform vec3 uLightDir;

      varying vec3 vSmokeWorldPos;
      varying float vSmokeNoise;
      varying vec2 vWingUv;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * uSpeed;
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(vViewPosition);
        float ndv = abs(dot(N, V));
        float fresnel = 1.0 - clamp(ndv, 0.0, 1.0);

        float fbmA = smokeFbm(vSmokeWorldPos * 1.45 - vec3(0.0, t * 0.9, 0.0)) * 0.5 + 0.5;
        float fbmB = snoise(vSmokeWorldPos * 2.9 - vec3(t * 0.5, t * 1.4, -t * 0.4)) * 0.5 + 0.5;
        float edgeMask = fbmA * 0.56 + vSmokeNoise * 0.24 + fbmB * 0.20;

        float silhouetteCut = pow(fresnel, 1.55) * uSilhouetteErode;
        float cut = uErosion + silhouetteCut;
        if (edgeMask < cut) {
          discard;
        }

        // Deep 3-tone charcoal-violet cel-shaded smoke (~75-80% of wing silhouette stays strictly < 0.85 luminance!)
        vec3 L = normalize((viewMatrix * vec4(uLightDir, 0.0)).xyz);
        float ndl = dot(N, L);
        float toneVal = ndl * 0.56 + edgeMask * 0.48;
        vec3 midBand = vec3(0.157, 0.125, 0.239); // #28203d
        vec3 col = uCoreColor;
        col = mix(col, uMidColor, step(0.24, toneVal));
        col = mix(col, midBand, step(0.46, toneVal));
        float topRim = step(0.78, toneVal) + step(0.72, fresnel + (edgeMask - 0.5) * 0.2) * step(-0.1, ndl);
        col = mix(col, uRimColor, clamp(topRim, 0.0, 1.0));

        // Restrict HDR molten orange-gold bloom strictly to razor-thin leading/trailing rims & outer wingtips!
        if (uHeat > 0.02) {
          float leadEdge = 1.0 - smoothstep(0.0, 0.13, vWingUv.y);
          float trailEdge = smoothstep(0.86, 1.0, vWingUv.y) * 0.85;
          float outerTip = smoothstep(0.72, 0.98, vWingUv.x);
          float rimZone = max(max(leadEdge, trailEdge), outerTip);

          float emberLick = rimZone * uHeat * (0.68 + fbmB * 0.52);
          // Tiny occasional dark-red/orange seam only along ragged discard edge
          float shredRim = (1.0 - smoothstep(cut, cut + 0.09, edgeMask)) * outerTip * uHeat * 0.8;
          float fireVal = max(emberLick, shredRim);

          vec3 emberDeep = vec3(0.95, 0.24, 0.02);    // deep smoldering ember (non-blinding)
          vec3 moltenOrg = vec3(1.42, 0.46, 0.04);    // HDR #ff6a00 crisp fiery rim
          vec3 moltenGld = vec3(1.66, 1.18, 0.22);    // HDR #ffd93b glowing tip highlight (zero whiteout!)

          if (fireVal > 0.86) {
            col = moltenGld;
          } else if (fireVal > 0.56) {
            col = moltenOrg;
          } else if (fireVal > 0.36) {
            col = emberDeep;
          }
        }

        csm_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Soft-edged, rapidly eroding fiery dark-smoke ribbon shader for `SmokeMeteorForm`.
 * - Smooth normals (`flatShading: false`) + strong Fresnel-FBM silhouette `discard`
 *   so the trail NEVER looks like a stiff geometric tube or smooth cylinder.
 * - High-amplitude boiling turbulence + blazing fiery core gradient (`uHeat`) near the
 *   meteor nose, cooling into ragged 3-tone charcoal-violet smoke wisps toward the tail.
 * - Ramping `uErodeFromTail` from `0 -> 1.3` shreds the lingering dive stream from top to bottom.
 */
export function createMeteorSmokeRibbonMaterial(options?: {
  displacement?: number;
  speed?: number;
  erosion?: number;
  tailFade?: number;
  flowSpeed?: number;
  heat?: number;
  silhouetteErode?: number;
  rootPin?: boolean;
  coreHex?: string;
  midHex?: string;
  rimHex?: string;
}): { material: THREE.Material; uniforms: MeteorRibbonUniforms } {
  const uniforms: MeteorRibbonUniforms = {
    uTime: { value: 0 },
    uTurbulence: { value: 1.0 },
    uDisplacement: { value: options?.displacement ?? 0.28 },
    uSpeed: { value: options?.speed ?? 2.6 },
    uErosion: { value: options?.erosion ?? 0.09 },
    uErodeFromTail: { value: 0.0 },
    uTailFade: { value: options?.tailFade ?? 0.34 },
    uFlowSpeed: { value: options?.flowSpeed ?? 7.5 },
    uHeat: { value: options?.heat ?? 0.0 },
    uSilhouetteErode: { value: options?.silhouetteErode ?? 0.4 },
    uRootPin: { value: options?.rootPin ? 1.0 : 0.0 },
    uCoreColor: { value: new THREE.Color(options?.coreHex ?? '#120e1c') },
    uMidColor: { value: new THREE.Color(options?.midHex ?? '#28203d') },
    uRimColor: { value: new THREE.Color(options?.rimHex ?? '#4e406b') },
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
    cacheKey: () => 'csm-meteor-smoke-ribbon-v3',
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uTurbulence;
      uniform float uDisplacement;
      uniform float uSpeed;
      uniform float uFlowSpeed;
      uniform float uRootPin;

      varying vec3 vSmokeWorldPos;
      varying float vSmokeNoise;
      varying vec2 vSmokeUv;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * uSpeed;
        vec3 baseWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        // High-amplitude directional roaring FBM turbulence billowing along the flight stream
        vec3 nPos = baseWorld * 0.68 + vec3(0.0, -t * 0.85, 0.0)
          + vec3(uv.x * 2.4, uv.y * 5.2 - uTime * uFlowSpeed * 0.55, 0.0);
        float n = smokeFbm(nPos);
        float nFine = snoise(baseWorld * 1.65 - vec3(0.0, uTime * uFlowSpeed * 0.4, 0.0));
        float combined = n * 0.72 + nFine * 0.28;
        float defaultAmp = mix(0.55, 1.55, smoothstep(0.0, 0.35, uv.y));
        float pinnedAmp = mix(0.06, 1.48, smoothstep(0.02, 0.28, uv.y));
        float alongAmp = mix(defaultAmp, pinnedAmp, uRootPin);
        float disp = combined * uDisplacement * uTurbulence * alongAmp;
        csm_Position = position + normalize(normal) * disp;

        vSmokeWorldPos = (modelMatrix * vec4(csm_Position, 1.0)).xyz;
        vSmokeNoise = combined * 0.5 + 0.5;
        vSmokeUv = uv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      uniform float uErosion;
      uniform float uErodeFromTail;
      uniform float uTailFade;
      uniform float uFlowSpeed;
      uniform float uHeat;
      uniform float uSilhouetteErode;
      uniform vec3 uCoreColor;
      uniform vec3 uMidColor;
      uniform vec3 uRimColor;
      uniform vec3 uLightDir;

      varying vec3 vSmokeWorldPos;
      varying float vSmokeNoise;
      varying vec2 vSmokeUv;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * uSpeed;
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(vViewPosition);
        float ndv = abs(dot(N, V));
        float fresnel = 1.0 - clamp(ndv, 0.0, 1.0);

        vec3 samplePos = vSmokeWorldPos * 1.24 + vec3(0.0, -t * 0.75, 0.0)
          + vec3(0.0, vSmokeUv.y * 3.8 - uTime * uFlowSpeed * 0.48, 0.0);
        float erodeFbm = smokeFbm(samplePos) * 0.5 + 0.5;
        float fineStreak = snoise(vSmokeWorldPos * 2.5 - vec3(0.0, uTime * uFlowSpeed * 0.5, 0.0)) * 0.5 + 0.5;
        float edgeMask = erodeFbm * 0.55 + vSmokeNoise * 0.25 + fineStreak * 0.20;

        // Strong Fresnel + FBM silhouette erosion completely dissolves straight tube borders into ragged smoke!
        float borderTear = pow(fresnel, 1.28) * uSilhouetteErode;

        // Natural ragged wispy shred toward the far tail (uv.y -> 1.0)
        float tailTaper = smoothstep(1.0 - uTailFade, 1.0, vSmokeUv.y) * 0.68;

        // Top-to-bottom impact column erosion: sweeps from uv.y = 1.0 down toward uv.y = 0.0
        float sweepFront = 1.0 - uErodeFromTail;
        float topDownCut = smoothstep(sweepFront - 0.22, sweepFront + 0.14, vSmokeUv.y) * 1.22;

        float cut = uErosion + borderTear + tailTaper + topDownCut;
        if (edgeMask < cut) {
          discard;
        }

        // Crisp 3-tone charcoal-violet cel-shading (#140f1d / #2f2542 / #584a70)
        vec3 L = normalize((viewMatrix * vec4(uLightDir, 0.0)).xyz);
        float ndl = dot(N, L);
        float toneVal = ndl * 0.58 + edgeMask * 0.50;
        vec3 col = uCoreColor;
        col = mix(col, uMidColor, step(0.42, toneVal));
        float topRim = step(0.76, toneVal) + step(0.68, fresnel + (edgeMask - 0.5) * 0.24) * step(-0.15, ndl);
        col = mix(col, uRimColor, clamp(topRim, 0.0, 1.0));

        // Blazing fiery streaks burning inside the smoky wake near the meteor head (uv.y < 0.65)
        if (uHeat > 0.02) {
          vec3 fireOrange = vec3(1.52, 0.52, 0.06);    // HDR #ff5a00
          vec3 fireAmber = vec3(1.80, 1.26, 0.28);     // HDR #ffb82e
          vec3 fireWhite = vec3(2.08, 1.94, 1.35);     // HDR #fff3b0

          float headBias = 1.0 - smoothstep(0.05, 0.72, vSmokeUv.y);
          float centerCore = 1.0 - fresnel;
          float hotStreak = uHeat * (headBias * 0.72 + 0.28) * (centerCore * 0.56 + fineStreak * 0.52 + (1.0 - erodeFbm) * 0.32);

          if (hotStreak > 0.92) {
            col = fireWhite;
          } else if (hotStreak > 0.70) {
            col = fireAmber;
          } else if (hotStreak > 0.50) {
            col = fireOrange;
          }
        } else if (edgeMask < cut + 0.07 && cut > 0.16) {
          col = uCoreColor;
        }

        csm_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Searing incandescent inner-fire & blazing impact ignition ring shader
 * (`#ff4d00 -> #ffb82e -> #fff3b0`) with turbulent 3D FBM boiling and ragged pixel-art `discard`.
 */
export function createBlazingCoreFireMaterial(isRing = false): {
  material: THREE.ShaderMaterial;
  uniforms: BlazingFireUniforms;
} {
  const uniforms: BlazingFireUniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1.0 },
    uErosion: { value: 0.12 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    transparent: false,
    depthWrite: !isRing,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;

      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying float vNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        vUv = uv;
        vec3 baseWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        float t = uTime * 9.5;
        float n = smokeFbm(position * 2.4 - vec3(0.0, t * 0.85, 0.0));
        vec3 displaced = position + normalize(normal) * (n * ${isRing ? '0.26' : '0.18'} * uIntensity);
        vec4 wp = modelMatrix * vec4(displaced, 1.0);
        vWorldPos = wp.xyz;
        vNoise = n * 0.5 + 0.5;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uErosion;

      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying float vNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * 11.0;
        float f = smokeFbm(vWorldPos * 1.9 - vec3(0.0, t * 0.7, 0.0)) * 0.5 + 0.5;
        float mask = mix(f, vNoise, 0.4);

        ${
          isRing
            ? /* glsl */ `
          // Jagged fiery expanding ignition shockwave ring on the ground
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float ang = atan(p.y, p.x);
          float jag = sin(ang * 11.0 + uTime * 14.0) * 0.09 + cos(ang * 7.0 - uTime * 10.0) * 0.07;
          float ringDist = abs(r - (0.68 + jag));
          float ringMask = 1.0 - smoothstep(0.04, 0.34, ringDist);
          float density = ringMask * 0.85 + (mask - 0.35) * 0.7;
          if (density < 0.28 + uErosion * 0.85 || r > 0.99) {
            discard;
          }
          float hot = clamp(density * uIntensity, 0.0, 1.4);
        `
            : /* glsl */ `
          if (mask < uErosion) {
            discard;
          }
          float hot = clamp((mask + 0.18) * uIntensity, 0.0, 1.4);
        `
        }

        vec3 fireRed = vec3(1.62, 0.48, 0.05);       // HDR #ff4d00
        vec3 fireAmber = vec3(1.92, 1.34, 0.30);     // HDR #ffb82e
        vec3 fireWhite = vec3(2.22, 2.08, 1.48);     // HDR #fff3b0

        vec3 col = fireRed;
        if (hot > 0.78) {
          col = fireWhite;
        } else if (hot > 0.54) {
          col = fireAmber;
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Pixel-art quantized smoldering molten crater decal for Meteor Slam (`SPACE`).
 * Replaces permanent black spiderwebs with an irregular jagged charred scorch crater
 * laced with pulsing molten orange-amber cracks (`#ff6a00 / #ffd93b / #fff3b0`) that
 * cool smoothly into dark ash and erode/fade cleanly off the ground over 3.5s–5.0s.
 */
export function createSmolderingCraterMaterial(seed = 0, isStage2 = false): {
  material: THREE.ShaderMaterial;
  uniforms: SmolderingCraterUniforms;
} {
  const uniforms: SmolderingCraterUniforms = {
    uTime: { value: 0 },
    uHeat: { value: 1.0 },
    uFade: { value: 1.0 },
    uSeed: { value: seed },
    uStage2: { value: isStage2 ? 1.0 : 0.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uHeat;
      uniform float uFade;
      uniform float uSeed;
      uniform float uStage2;

      varying vec2 vUv;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        // Chunky pixel-art quantization so scorch & molten fissures match the 384p pixel aesthetic
        vec2 qUv = (floor(vUv * 44.0) + 0.5) / 44.0;
        vec2 p = qUv * 2.0 - 1.0;
        float r = length(p);
        float ang = atan(p.y, p.x);

        // Irregular jagged charred scorch footprint (NO hard box or boring circle)
        float nShape = smokeFbm(vec3(p * 2.6 + vec2(uSeed, -uSeed * 0.7), uSeed * 0.35));
        float jag = sin(ang * 7.0 + uSeed) * 0.08 + cos(ang * 13.0 - uSeed * 1.4) * 0.05;
        float scorchField = 1.0 - r + nShape * 0.34 + jag;

        // Hard-edged FBM erosion as the cooled crater fades away at end of life
        float fadeCut = (1.0 - uFade) * 0.95;
        if (scorchField < 0.14 + fadeCut || r > 0.97) {
          discard;
        }

        // Branching radial molten fissures using ridged Simplex noise + radial spoke bias
        float nCrackA = abs(snoise(vec3(p * 4.4 + vec2(uSeed * 1.3, uSeed * 0.4), 1.2)));
        float nCrackB = abs(snoise(vec3(p * 8.2 - vec2(uSeed * 0.6, uSeed * 1.7), 3.7)));
        float spokes = abs(sin(ang * 4.5 + nShape * 2.4 + uSeed));
        float veinA = 1.0 - smoothstep(0.02, 0.15, nCrackA + spokes * 0.11);
        float veinB = 1.0 - smoothstep(0.02, 0.12, nCrackB);
        float radialMask = 1.0 - smoothstep(0.18, 0.74, r);
        float corePool = 1.0 - smoothstep(0.05, 0.28, r + nShape * 0.12);
        float crackMask = clamp((veinA * 0.92 + veinB * 0.42 + corePool * 0.85) * radialMask, 0.0, 1.0);

        // Charcoal-ash scorch base palette
        vec3 ashOuter = vec3(0.20, 0.15, 0.26);     // eroded ash rim
        vec3 charMid = vec3(0.11, 0.08, 0.16);      // dark soot
        vec3 charCore = vec3(0.055, 0.04, 0.085);   // deep charred crater heart

        vec3 col = ashOuter;
        float alpha = 0.62;
        if (scorchField > 0.34) {
          col = charMid;
          alpha = 0.84;
        }
        if (scorchField > 0.56) {
          col = charCore;
          alpha = 0.94;
        }

        // Stage 2: glowing molten orange-amber fissures cooling smoothly to dark ash
        // Stage 1: brief subtle pale-gold crater center glint cooling to dark charcoal ash
        float pulse = 0.86 + 0.14 * sin(uTime * 7.5 + r * 8.0 + uSeed);
        float glow = crackMask * uHeat * pulse;
        if (uStage2 > 0.5) {
          if (glow > 0.16) {
            vec3 emberDeep = vec3(0.95, 0.24, 0.04);
            vec3 moltenOrange = vec3(1.68, 0.68, 0.06); // HDR #ff6a00
            vec3 moltenGold = vec3(1.95, 1.62, 0.42);   // HDR #ffd93b
            vec3 moltenHot = vec3(2.22, 2.08, 1.45);    // HDR #fff3b0

            if (glow > 0.72) {
              col = moltenHot;
            } else if (glow > 0.48) {
              col = moltenGold;
            } else if (glow > 0.28) {
              col = moltenOrange;
            } else {
              col = emberDeep;
            }
            alpha = max(alpha, 0.97);
          }
        } else if (glow > 0.36) {
          vec3 dimAshViolet = vec3(0.31, 0.25, 0.43); // #4e406b
          vec3 paleGold = vec3(1.55, 1.30, 0.34);     // HDR #ffd93b
          vec3 hotCream = vec3(1.88, 1.78, 1.25);     // HDR #fff3b0

          if (glow > 0.78) {
            col = hotCream;
          } else if (glow > 0.56) {
            col = paleGold;
          } else {
            col = dimAshViolet;
          }
          alpha = max(alpha, 0.94);
        }

        gl_FragColor = vec4(col, alpha * smoothstep(0.0, 0.35, uFade));
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Generates a crisp 64x64 (16x16 chunky pixel grid, NearestFilter) soft-stepped
 * dark charcoal-violet ground shadow blob decal for the airborne Smoke Meteor.
 */
export function createPixelShadowBlobTexture(): THREE.CanvasTexture {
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
      if (d > 0.94) continue;
      if (d < 0.58) {
        ctx.fillStyle = 'rgba(18, 13, 28, 0.72)';
      } else if (d < 0.78) {
        ctx.fillStyle = 'rgba(26, 20, 40, 0.46)';
      } else {
        ctx.fillStyle = 'rgba(38, 30, 56, 0.22)';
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

export interface BlazingEyeUniforms {
  uTime: { value: number };
  uFlare: { value: number };
}

export interface BlazingEyeTrailUniforms {
  uTime: { value: number };
  uFade: { value: number };
  uFlare: { value: number };
}

/**
 * Animated blazing golden predator eye shader for `SmokeMeteorForm`.
 * Flickers dynamically with searing white-cream core (`#fff9d1`), blazing golden-yellow
 * iris (`#ffd93b`), and crackling amber-orange flame rim (`#ff7a0f`) so the eyes feel alive
 * and fiercely burning instead of static flat polygons.
 */
export function createBlazingEyeMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: BlazingEyeUniforms;
} {
  const uniforms: BlazingEyeUniforms = {
    uTime: { value: 0 },
    uFlare: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    transparent: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlare;

      varying vec3 vLocalPos;
      varying float vNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * 14.0;
        float n = snoise(position * 6.5 - vec3(t * 0.4, t * 0.9, 0.0));
        // Subtle living energy pulse along outer eye rim
        vec3 displaced = position + normalize(normal) * (n * 0.026 * uFlare);
        vLocalPos = position;
        vNoise = n * 0.5 + 0.5;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlare;

      varying vec3 vLocalPos;
      varying float vNoise;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * 16.0;
        float f = snoise(vec3(vLocalPos.xy * 7.5, -t * 0.45)) * 0.5 + 0.5;
        float flicker = mix(f, vNoise, 0.45);
        float dist = length(vLocalPos.xy * vec2(1.9, 3.4));
        float energy = (1.0 - smoothstep(0.12, 0.92, dist)) * 0.72 + flicker * 0.42 + (uFlare - 1.0) * 0.25;

        vec3 emberRim = vec3(1.48, 0.70, 0.09);      // HDR #ff7a0f fiery amber-orange edge lick
        vec3 blazeGold = vec3(1.72, 1.44, 0.36);     // HDR #ffd93b blazing golden-yellow
        vec3 whiteHot = vec3(2.05, 1.98, 1.58);      // HDR #fff9d1 incandescent white-gold core

        vec3 col = emberRim;
        if (energy > 0.72) {
          col = whiteHot;
        } else if (energy > 0.40) {
          col = blazeGold;
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Dynamic blazing golden-flame eye streak trail shader (`uv.y = 0` at the burning eye,
 * `uv.y = 1` at the trailing wispy tip, `uv.x` across ribbon width).
 * Uses noisy hard-edged pixel-art flame erosion (`discard`) so both eyes leave expressive,
 * fluid, crackling golden energy streaks during launch, apex turnaround, and meteor plunge.
 */
export function createBlazingEyeTrailMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: BlazingEyeTrailUniforms;
} {
  const uniforms: BlazingEyeTrailUniforms = {
    uTime: { value: 0 },
    uFade: { value: 1.0 },
    uFlare: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.DoubleSide,
    toneMapped: false,
    fog: false,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFade;
      uniform float uFlare;

      varying vec2 vUv;
      varying vec3 vWorldPos;

      ${SIMPLEX_FBM_GLSL}

      void main() {
        float t = uTime * 15.0;
        float centerDist = abs(vUv.x - 0.5) * 2.0;

        // Fast turbulent flame-lick noise streaming backward along the eye trail
        float f1 = smokeFbm(vec3(vWorldPos.xz * 1.4, vUv.y * 5.2 - t * 0.55)) * 0.5 + 0.5;
        float f2 = snoise(vec3(vUv.x * 4.5, vUv.y * 9.0 - t * 0.9, vWorldPos.y * 0.8)) * 0.5 + 0.5;
        float noise = f1 * 0.62 + f2 * 0.38;

        // Taper smoothly from eye corner to wispy crackling flame tip
        float widthEnv = mix(0.96, 0.08, pow(vUv.y, 0.78));
        float shape = (widthEnv - centerDist) + (noise - 0.44) * 0.78 - pow(vUv.y, 1.35) * 0.32;

        float fadeCut = (1.0 - uFade) * 0.95;
        if (shape < 0.04 + fadeCut) {
          discard;
        }

        // Blazing plasma-gold gradient: white-hot core near eye -> golden-yellow streak -> fiery amber wisp tail
        float heat = (1.0 - vUv.y * 0.76) * 0.62 + (1.0 - centerDist) * 0.36 + noise * 0.24 + (uFlare - 1.0) * 0.18;
        vec3 emberTip = vec3(1.45, 0.66, 0.08);      // HDR #ff750d fiery amber wisp edge/tail
        vec3 blazeGold = vec3(1.70, 1.42, 0.36);     // HDR #ffd93b bright golden streak
        vec3 whiteHot = vec3(2.02, 1.94, 1.54);      // HDR #fff9d1 searing hot head core

        vec3 col = emberTip;
        if (heat > 0.86 && vUv.y < 0.58) {
          col = whiteHot;
        } else if (heat > 0.54) {
          col = blazeGold;
        }

        float alpha = smoothstep(0.04 + fadeCut, 0.24 + fadeCut, shape) * (1.0 - vUv.y * 0.22) * uFade;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Stylized pixel-art ground targeting ring / crater reticle for Meteor Charge (`Hold SPACE`).
 * Expands smoothly with `uCharge` and flashes bright molten orange-gold (`#ff6a00` / `#ffd93b`)
 * when reaching 100% Stage 2 Ready (`uReady >= 1.0`).
 */
export function createTargetReticleMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: TargetReticleUniforms;
} {
  const uniforms: TargetReticleUniforms = {
    uTime: { value: 0 },
    uCharge: { value: 0 },
    uReady: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uCharge;
      uniform float uReady;

      varying vec2 vUv;

      void main() {
        // Chunky pixel-art grid quantization
        vec2 qUv = (floor(vUv * 40.0) + 0.5) / 40.0;
        vec2 p = qUv * 2.0 - 1.0;
        float r = length(p);
        float ang = atan(p.y, p.x);

        if (r > 0.98) discard;

        // Rotating dashed outer perimeter ring + solid inner Stage-1 core ring + cardinal ticks
        float rotAng = ang + uTime * (1.8 + uReady * 2.4);
        float dash = step(-0.25, sin(rotAng * 8.0));
        float outerRing = (1.0 - step(0.056, abs(r - 0.89))) * max(dash, uReady);
        float innerRing = 1.0 - step(0.038, abs(r - 0.52));

        // 4 chunky cardinal crosshair ticks pointing inward
        float axisMask = max(1.0 - step(0.042, abs(p.x)), 1.0 - step(0.042, abs(p.y)));
        float ticks = axisMask * step(0.24, r) * (1.0 - step(0.76, r));
        float centerDot = 1.0 - step(0.095, r);

        // Subtle readable danger-zone interior tint (never obscures terrain or blows out bloom)
        float innerFill = (1.0 - smoothstep(0.0, 0.89, r)) * (0.12 + uCharge * 0.08 + uReady * 0.07);
        float lineMask = clamp(outerRing + innerRing * 0.85 + ticks * 0.85 + centerDot, 0.0, 1.0);
        float accentMask = clamp(outerRing + centerDot, 0.0, 1.0);

        if (lineMask < 0.05 && innerFill < 0.04) discard;

        float flash = 0.5 + 0.5 * sin(uTime * 14.0);
        vec3 darkViolet   = vec3(0.10, 0.07, 0.20);   // charging interior tint
        vec3 readyFill    = vec3(0.46, 0.12, 0.015);  // warm ember interior tint (non-blooming)
        vec3 chargeRim    = vec3(0.42, 0.32, 0.72);   // crisp violet charging ring
        vec3 chargeAmber  = vec3(0.95, 0.56, 0.07);   // warm gold-amber approaching full charge
        vec3 moltenOrange = vec3(1.12, 0.36, 0.02);   // vivid fiery orange (non-blinding)
        vec3 moltenGold   = vec3(1.34, 0.84, 0.10);   // crisp golden accent (under bloom blowout)
        vec3 pulseRim     = vec3(1.46, 1.04, 0.18);   // gentle bloom kiss strictly on outer rim & center dot

        vec3 fillCol = mix(darkViolet, readyFill, uReady);
        vec3 chargingLine = mix(chargeRim, chargeAmber, uCharge);
        vec3 readyInnerLine = mix(moltenOrange, moltenGold, flash * 0.45);
        vec3 readyAccentLine = mix(moltenOrange, pulseRim, 0.35 + flash * 0.65);
        vec3 readyLine = mix(readyInnerLine, readyAccentLine, accentMask);
        vec3 lineCol = mix(chargingLine, readyLine, uReady);

        vec3 col = mix(fillCol, lineCol, step(0.2, lineMask));
        float alpha = max(innerFill, lineMask * (0.76 + uReady * 0.14));
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.90));
      }
    `,
  });

  return { material, uniforms };
}

export interface LushGrassUniforms {
  uTime: { value: number };
  uBeastPos: { value: THREE.Vector3 };
  uBeastRadius: { value: number };
  uBurnMask: { value: THREE.DataTexture };
  uBurnMaskOrigin: { value: THREE.Vector2 };
  uBurnMaskSize: { value: number };
}

export interface FarmGroundBurnUniforms {
  uTime: { value: number };
  uBurnMask: { value: THREE.DataTexture };
  uBurnMaskOrigin: { value: THREE.Vector2 };
  uBurnMaskSize: { value: number };
}

const SHARED_GRASS_VERT_HELPERS = /* glsl */ `
vec3 computeGrassWorldOffset(vec3 instOrigin, float normH, float worldH, float windScale) {
  // Single lightweight un-nested sine wave for zero-cost GPU wind swaying
  float windWave = sin(uTime * 2.0 + instOrigin.x * 0.24 + instOrigin.z * 0.19) * windScale;
  vec3 worldOffset = vec3(windWave * 0.15 * normH, 0.0, windWave * 0.11 * normH);

  // Interactive T-Rex parting & trampling when grounded (attenuates cleanly while airborne in Meteor Slam!)
  float groundFactor = 1.0 - smoothstep(0.65, 2.55, uBeastPos.y);
  vec2 deltaXZ = instOrigin.xz - uBeastPos.xz;
  float dist = length(deltaXZ);
  float bend = (1.0 - smoothstep(0.32, uBeastRadius, dist)) * groundFactor;
  if (bend > 0.001) {
    vec2 pushDir = dist > 0.04 ? (deltaXZ / dist) : vec2(0.7071, 0.7071);
    float partH = clamp(worldH, 0.0, 1.85);
    worldOffset.xz += pushDir * (bend * 0.92 * partH);
    worldOffset.y -= bend * 0.48 * normH * min(worldH, 1.65);
  }
  return worldOffset;
}
`;

/**
 * Synchronized pastel farm terrain material extending `THREE.MeshLambertMaterial`.
 * Blends charred dark-ash earth (#1f1924 / #2f262c) + faint cooling ember edge wherever
 * `uBurnMask` has scorched/burning land (Channel A masks out pond water so water never chars!).
 */
export function createFarmGroundMaterial(
  groundTex: THREE.Texture,
  burnMaskTex: THREE.DataTexture,
  burnMaskSize: number,
  sharedUniforms?: FarmGroundBurnUniforms,
): {
  material: THREE.MeshLambertMaterial;
  uniforms: FarmGroundBurnUniforms;
} {
  const uniforms: FarmGroundBurnUniforms = sharedUniforms ?? {
    uTime: { value: 0 },
    uBurnMask: { value: burnMaskTex },
    uBurnMaskOrigin: { value: new THREE.Vector2(0, 0) },
    uBurnMaskSize: { value: burnMaskSize },
  };

  const material = new THREE.MeshLambertMaterial({
    map: groundTex,
    color: 0xffffff,
  });

  material.customProgramCacheKey = () => 'farm-ground-burn-v6';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uBurnMask = uniforms.uBurnMask;
    shader.uniforms.uBurnMaskOrigin = uniforms.uBurnMaskOrigin;
    shader.uniforms.uBurnMaskSize = uniforms.uBurnMaskSize;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGroundWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGroundWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform sampler2D uBurnMask;
        uniform vec2 uBurnMaskOrigin;
        uniform float uBurnMaskSize;
        varying vec3 vGroundWorldPos;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        // Quantize ground burn lookup to crisp indie pixel-art texel steps (~0.22u) so edges never look like blurry fog
        vec2 qWorldXZ = (floor(vGroundWorldPos.xz * 4.5) + 0.5) / 4.5;
        vec2 gBurnUv = clamp((qWorldXZ - uBurnMaskOrigin) / uBurnMaskSize + 0.5, 0.0, 1.0);
        vec2 gLocalFromOrigin = abs(vGroundWorldPos.xz - uBurnMaskOrigin);
        float gHalfMask = uBurnMaskSize * 0.5;
        float gEdgeFade = (1.0 - smoothstep(gHalfMask - 2.0, gHalfMask, gLocalFromOrigin.x))
          * (1.0 - smoothstep(gHalfMask - 2.0, gHalfMask, gLocalFromOrigin.y));
        vec4 gBurn = texture2D(uBurnMask, gBurnUv);
        // Channel A: 0 = pond water, ~0.5 = paved asphalt road, 1.0 = meadow/dirt/gravel land
        float gLandMask = smoothstep(0.08, 0.25, gBurn.a);
        float gAsphaltMask = gLandMask * (1.0 - smoothstep(0.60, 0.82, gBurn.a));
        float gChar = gBurn.r * gLandMask * gEdgeFade;
        float gHeat = gBurn.g * gLandMask * gEdgeFade;
        // Soft natural dampening on asphalt (0.48 instead of hard 0.0 cutoff!) so fire sits ON TOP of asphalt smoothly
        float gRoadFuelMask = mix(1.0, 0.48, gAsphaltMask);

        if (gChar > 0.04) {
          // Crisp pixelated ground grain wrapped with mod() for razor-sharp hashing at arbitrary world coords
          vec2 qCell = mod(floor(vGroundWorldPos.xz * 4.5), 1024.0);
          float grain = fract(sin(dot(qCell, vec2(127.1, 311.7))) * 43758.5453);
          float ditherChar = clamp(gChar + (grain - 0.5) * 0.26, 0.0, 1.0);

          vec3 toastSoil = vec3(0.082, 0.048, 0.022);     // toasted dry earth rim
          vec3 charDark  = vec3(0.0115, 0.0082, 0.0160);  // #1b1521 deep charred ash
          vec3 charMid   = vec3(0.0240, 0.0172, 0.0235);  // #2a212a smoky soot
          vec3 ashSoil   = mix(charDark, charMid, step(0.55, grain));

          // Seamless deep charred soot across meadow, gravel, AND asphalt (no bright cutoff line along the curb!)
          float grassSoilMask = smoothstep(0.02, 0.22, gBurn.b) * (1.0 - gAsphaltMask);
          float toastMix = smoothstep(0.14, 0.36, ditherChar) * 0.72 * grassSoilMask;
          float ashMix   = smoothstep(0.26, 0.62, ditherChar) * mix(0.92, 0.88, gAsphaltMask);
          diffuseColor.rgb = mix(diffuseColor.rgb, toastSoil, toastMix);
          diffuseColor.rgb = mix(diffuseColor.rgb, ashSoil, ashMix);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (gHeat > 0.10) {
          // Sparse crisp glowing ember cracks/specks in dark charcoal wrapped with mod() for far coordinates
          vec2 qE = mod(floor(vGroundWorldPos.xz * 4.5), 1024.0);
          float speckA = fract(sin(dot(qE, vec2(41.3, 289.1))) * 43758.5453);
          float speckB = fract(sin(dot(floor(qE * 0.5), vec2(93.7, 157.3))) * 43758.5453);
          float pulse = 0.50 + 0.50 * sin(uTime * 10.5 + qE.x * 0.62 + qE.y * 0.51 + speckA * 6.28);
          float crackPattern = speckA * 0.72 + speckB * 0.28;
          // Only sparse hot crevices/sparks (~25-35% of pixels) glow so charred soil stays dark & grass blades steal the show!
          float emberThreshold = mix(0.76, 0.54, gHeat * gRoadFuelMask);
          float emberMask = smoothstep(emberThreshold, emberThreshold + 0.14, crackPattern)
            * smoothstep(0.10, 0.65, gHeat);
          vec3 violetCore = vec3(0.28, 0.06, 0.85);     // dark black-flame violet ember
          vec3 orangeGlow = vec3(1.42, 0.26, 0.02);     // HDR #f25a00 warm ember crevice
          vec3 goldSpark  = vec3(1.88, 1.26, 0.16);     // HDR #ffd93b hot spark speck
          vec3 emberCol = mix(violetCore, orangeGlow, smoothstep(0.20, 0.62, crackPattern));
          emberCol = mix(emberCol, goldSpark, smoothstep(0.82, 0.96, crackPattern) * pulse);
          totalEmissiveRadiance += emberCol * emberMask * (0.48 + 0.42 * pulse) * gRoadFuelMask;
        }`,
      );
  };

  return { material, uniforms };
}

/**
 * Patches any `MeshLambertMaterial` or `MeshStandardMaterial` (used by instanced 3D crops:
 * rice, wheat, corn, cabbage — both standing and trampled/flattened!) to sample `WorldBurnMask`
 * 100% on the GPU: wilts/shrivels burned stalks, scorches bright green/yellow leaves into toasted
 * brown -> deep charcoal ash (#16111c/#241c2c), and flickers molten orange-gold embers while burning!
 */
export function applyWorldBurnToMaterial(
  material: THREE.Material,
  sharedUniforms: FarmGroundBurnUniforms,
): void {
  if (
    !(material instanceof THREE.MeshLambertMaterial) &&
    !(material instanceof THREE.MeshStandardMaterial)
  ) {
    return;
  }

  const prevCacheKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () =>
    `${prevCacheKey ? prevCacheKey() : material.type}-world-burn-crop-v3`;

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prevCompile?.call(material, shader, renderer);
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uBurnMask = sharedUniforms.uBurnMask;
    shader.uniforms.uBurnMaskOrigin = sharedUniforms.uBurnMaskOrigin;
    shader.uniforms.uBurnMaskSize = sharedUniforms.uBurnMaskSize;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform sampler2D uBurnMask;
        uniform vec2 uBurnMaskOrigin;
        uniform float uBurnMaskSize;
        varying float vCropChar;
        varying float vCropHeat;
        varying float vCropLocalY;
        varying vec3 vCropWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec4 cropInstOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float cropStanding = smoothstep(0.28, 0.55, length(vec3(instanceMatrix[1].xyz)));
        #else
          vec4 cropInstOrigin = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float cropStanding = 1.0;
        #endif
        vCropWorldPos = cropInstOrigin.xyz;
        vCropLocalY = max(0.0, position.y);

        vec2 cBurnUv = clamp((cropInstOrigin.xz - uBurnMaskOrigin) / uBurnMaskSize + 0.5, 0.0, 1.0);
        vec4 cBurnSample = texture2D(uBurnMask, cBurnUv);
        float cLand = smoothstep(0.08, 0.25, cBurnSample.a);
        vCropChar = cBurnSample.r * cLand;
        vCropHeat = cBurnSample.g * cLand;

        // Zero-CPU GPU wind sway for standing crops (completely stops when trampled flat or charred!)
        float swayH = clamp(vCropLocalY, 0.0, 2.2) * cropStanding;
        if (swayH > 0.12) {
          float cropWind = sin(uTime * 2.15 + cropInstOrigin.x * 0.37 + cropInstOrigin.z * 0.31) * 0.075 * swayH * (1.0 - vCropChar * 0.85);
          transformed.x += cropWind;
          transformed.z += cropWind * 0.65;
        }

        // Wilt & shrivel burned stalks/leaves while letting actively blazing crops stay briefly visible
        if (vCropChar > 0.04) {
          float cooled = vCropChar * (1.0 - vCropHeat * 0.45);
          float wiltT = smoothstep(0.06, 0.88, cooled);
          transformed.y *= mix(1.0, 0.36, wiltT);
          transformed.xz *= mix(1.0, 0.74, wiltT);
        }
        if (vCropHeat > 0.06) {
          float shim = sin(uTime * 30.0 + cropInstOrigin.x * 5.7 + cropInstOrigin.z * 6.3 + position.y * 4.0);
          float amp = smoothstep(0.06, 0.75, vCropHeat) * min(1.0, vCropLocalY) * 0.055;
          transformed.x += shim * amp;
          transformed.z -= shim * amp * 0.75;
        }`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying float vCropChar;
        varying float vCropHeat;
        varying float vCropLocalY;
        varying vec3 vCropWorldPos;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vCropChar > 0.03) {
          float tipMask = clamp(vCropLocalY * 0.75, 0.0, 1.0);
          vec3 toastCrop = mix(vec3(0.058, 0.034, 0.012), vec3(0.118, 0.072, 0.020), tipMask);
          vec3 ashDark   = vec3(0.0082, 0.0056, 0.0112); // #16111c charred ash
          vec3 ashMid    = vec3(0.0176, 0.0116, 0.0252); // #241c2c smoky charcoal tip
          vec3 ashCrop   = mix(ashDark, ashMid, tipMask);

          float toastMix = smoothstep(0.05, 0.38, vCropChar);
          float ashMix   = smoothstep(0.32, 0.80, vCropChar);
          diffuseColor.rgb = mix(diffuseColor.rgb, toastCrop, toastMix);
          diffuseColor.rgb = mix(diffuseColor.rgb, ashCrop, ashMix);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (vCropHeat > 0.06) {
          float flick = 0.5 + 0.5 * sin(uTime * 15.0 + vCropWorldPos.x * 3.9 + vCropWorldPos.z * 4.1 + vCropLocalY * 5.0);
          float tipBoost = 0.45 + 0.55 * clamp(vCropLocalY * 0.9, 0.0, 1.0);
          float glowStr = smoothstep(0.06, 0.68, vCropHeat) * tipBoost * (0.55 + 0.45 * flick);
          vec3 darkViolet = vec3(0.28, 0.06, 0.88);
          vec3 emberOrg   = vec3(1.48, 0.28, 0.02);
          vec3 emberGold  = vec3(1.88, 1.28, 0.16);
          vec3 fireCol = mix(darkViolet, emberOrg, smoothstep(0.15, 0.55, vCropHeat + flick * 0.25));
          fireCol = mix(fireCol, emberGold, smoothstep(0.60, 0.92, vCropHeat * tipBoost + flick * 0.25));
          totalEmissiveRadiance += fireCol * glowStr * 0.98;
        }`,
      );
  };
  material.needsUpdate = true;
}

/**
 * GPU-driven charring & burning shader for farm/orchard trees (`tree_1`, `tree_2`, procedural fallbacks, and stumps).
 * Samples `WorldBurnMask` at BOTH trunk origin and world vertex XZ so trees scorched at the base stay charred
 * while toppling, AND fire licking one side of a canopy chars that side naturally — with zero per-tree cloning!
 */
export function applyWorldBurnToTreeMaterial(
  material: THREE.Material,
  sharedUniforms: FarmGroundBurnUniforms,
): void {
  if (
    !(material instanceof THREE.MeshLambertMaterial) &&
    !(material instanceof THREE.MeshStandardMaterial)
  ) {
    return;
  }
  if (material.userData.__treeBurnPatched) return;
  material.userData.__treeBurnPatched = true;

  const prevCacheKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () =>
    `${prevCacheKey ? prevCacheKey() : material.type}-world-burn-tree-v2`;

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prevCompile?.call(material, shader, renderer);
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uBurnMask = sharedUniforms.uBurnMask;
    shader.uniforms.uBurnMaskOrigin = sharedUniforms.uBurnMaskOrigin;
    shader.uniforms.uBurnMaskSize = sharedUniforms.uBurnMaskSize;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform sampler2D uBurnMask;
        uniform vec2 uBurnMaskOrigin;
        uniform float uBurnMaskSize;
        varying float vTreeChar;
        varying float vTreeHeat;
        varying float vTreeWorldY;
        varying vec3 vTreeWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 treeOrigin = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec4 treeWorld = modelMatrix * vec4(transformed, 1.0);
        vec2 tUvO = clamp((treeOrigin.xz - uBurnMaskOrigin) / uBurnMaskSize + 0.5, 0.0, 1.0);
        vec2 tUvV = clamp((treeWorld.xz - uBurnMaskOrigin) / uBurnMaskSize + 0.5, 0.0, 1.0);
        vec4 tSampO = texture2D(uBurnMask, tUvO);
        vec4 tSampV = texture2D(uBurnMask, tUvV);
        float tLandO = smoothstep(0.08, 0.25, tSampO.a);
        float tLandV = smoothstep(0.08, 0.25, tSampV.a);
        vTreeChar = max(tSampO.r * tLandO, tSampV.r * tLandV);
        vTreeHeat = max(tSampO.g * tLandO, tSampV.g * tLandV);
        vTreeWorldPos = treeWorld.xyz;
        vTreeWorldY = max(0.0, treeWorld.y);`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        varying float vTreeChar;
        varying float vTreeHeat;
        varying float vTreeWorldY;
        varying vec3 vTreeWorldPos;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vTreeChar > 0.03) {
          float canopyBand = clamp(vTreeWorldY * 0.22, 0.0, 1.0);
          vec3 toastTree = mix(vec3(0.068, 0.032, 0.008), vec3(0.185, 0.082, 0.016), canopyBand);
          vec3 ashBase   = vec3(0.011, 0.008, 0.015);
          vec3 ashCanopy = vec3(0.026, 0.019, 0.038);
          vec3 ashTree   = mix(ashBase, ashCanopy, canopyBand);

          float toastMix = smoothstep(0.05, 0.36, vTreeChar);
          float ashMix   = smoothstep(0.30, 0.78, vTreeChar);
          diffuseColor.rgb = mix(diffuseColor.rgb, toastTree, toastMix);
          diffuseColor.rgb = mix(diffuseColor.rgb, ashTree, ashMix);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (vTreeHeat > 0.08) {
          vec3 wp = vTreeWorldPos;
          float n1 = sin(wp.x * 5.3 + wp.z * 3.7 - uTime * 3.5) * cos(wp.y * 4.1 - uTime * 6.0 + wp.z * 4.9);
          float n2 = sin(wp.x * 11.7 - wp.y * 7.3 + uTime * 9.0) * cos(wp.z * 10.9 + wp.y * 5.2 - uTime * 4.5);
          float emberField = n1 * 0.55 + n2 * 0.45;
          float lowerBias = 1.0 - smoothstep(0.6, 5.2, vTreeWorldY) * 0.55;
          float heatMask = smoothstep(0.08, 0.72, vTreeHeat) * lowerBias;
          float vein = smoothstep(0.32, 0.78, emberField * 0.5 + 0.5 + (heatMask - 0.55) * 0.55);
          float hotCore = smoothstep(0.66, 0.92, emberField * 0.5 + 0.5 + (heatMask - 0.50) * 0.45);
          float flicker = 0.72 + 0.28 * sin(uTime * 14.0 + wp.x * 6.1 + wp.z * 5.7);

          vec3 deepEmber = vec3(0.55, 0.10, 0.01);
          vec3 hotEmber  = vec3(1.18, 0.34, 0.03);
          vec3 sparkGold = vec3(1.42, 0.88, 0.14);
          vec3 emberCol = mix(deepEmber, hotEmber, smoothstep(0.25, 0.75, vein));
          emberCol = mix(emberCol, sparkGold, hotCore * 0.75);
          totalEmissiveRadiance += emberCol * vein * heatMask * flicker * 0.72;
        }`,
      );
  };
  material.needsUpdate = true;
}

/**
 * Ultra-lightweight GPU-animated chunky pixel-art voxel grass material extending `THREE.MeshLambertMaterial`.
 * - Solid FrontSide opaque geometry (hardware backface culling, zero overdraw, `receiveShadow = true`)
 * - Harmonized baked vertex colors (`aTuftColor`) + single un-nested sine wind wave
 * - Sliding-window GPU burn mask (`uBurnMask`): shrivels into burnt voxel stubble & glows molten orange-gold/violet while burning!
 */
export function createLushGrassMaterial(
  burnMaskTex: THREE.DataTexture,
  burnMaskSize: number,
): {
  material: THREE.Material;
  uniforms: LushGrassUniforms;
} {
  const uniforms: LushGrassUniforms = {
    uTime: { value: 0 },
    uBeastPos: { value: new THREE.Vector3(0, 0, 0) },
    uBeastRadius: { value: 2.45 },
    uBurnMask: { value: burnMaskTex },
    uBurnMaskOrigin: { value: new THREE.Vector2(0, 0) },
    uBurnMaskSize: { value: burnMaskSize },
  };

  const material = new CustomShaderMaterial({
    baseMaterial: THREE.MeshLambertMaterial,
    color: 0xffffff,
    side: THREE.FrontSide,
    transparent: false,
    cacheKey: () => 'csm-chunky-voxel-grass-burn-v8',
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBeastPos;
      uniform float uBeastRadius;
      uniform sampler2D uBurnMask;
      uniform vec2 uBurnMaskOrigin;
      uniform float uBurnMaskSize;

      // Harmonized linear RGB baked across voxel steps + normalized 0..1 height
      attribute vec3 aTuftColor;
      attribute float aVertHeight;

      varying vec3 vGrassCol;
      varying float vBladeH;
      varying float vBurnHeat;
      varying float vHeatPhaseA;
      varying float vHeatPhaseB;

      ${SHARED_GRASS_VERT_HELPERS}

      void main() {
        float normH = clamp(aVertHeight, 0.0, 1.0);
        vBladeH = normH;

        #ifdef USE_INSTANCING
          vec4 instOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float worldScaleY = length(vec3(instanceMatrix[1].xyz));
        #else
          vec4 instOrigin = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float worldScaleY = 1.0;
        #endif

        #ifdef USE_INSTANCING_COLOR
          vec3 instTint = instanceColor;
        #else
          vec3 instTint = vec3(1.0);
        #endif

        // Sample sliding-window world-space GPU burn mask (R = persistent char, G = active heat, A = land mask)
        vec2 burnUv = clamp((instOrigin.xz - uBurnMaskOrigin) / uBurnMaskSize + 0.5, 0.0, 1.0);
        vec4 burnSample = texture2D(uBurnMask, burnUv);
        float landMask = smoothstep(0.08, 0.25, burnSample.a);
        float charAmt = burnSample.r * landMask;
        float heatAmt = burnSample.g * landMask;
        vBurnHeat = heatAmt;
        vHeatPhaseA = instOrigin.x * 2.7 + instOrigin.z * 2.3;
        vHeatPhaseB = -instOrigin.x * 1.9 + instOrigin.z * 3.1;

        // Clean harmonized volumetric vertex color with subtle per-clump pastel variation
        vec3 col = aTuftColor * mix(vec3(1.0), instTint, 0.38);
        vec3 deformedPos = position;
        float windAmp = 1.0;

        // Fast-path: healthy unburned grass skips all char color mixing, shrinking, and curling math
        if (charAmt > 0.01 || heatAmt > 0.01) {
          if (charAmt > 0.03) {
            vec3 toastedCol = mix(vec3(0.078, 0.034, 0.009), vec3(0.254, 0.119, 0.021), normH);
            vec3 ashCol = mix(vec3(0.0082, 0.0056, 0.0112), vec3(0.0176, 0.0116, 0.0252), normH);
            col = mix(col, toastedCol, smoothstep(0.08, 0.44, charAmt));
            col = mix(col, ashCol, smoothstep(0.42, 0.88, charAmt));
          }
          // Shrivel cooled charred tufts into low burnt voxel stubble (0.28x height)
          float cooledChar = charAmt * (1.0 - heatAmt * 0.55);
          float burnShrink = mix(1.0, 0.28, smoothstep(0.08, 0.90, cooledChar));
          deformedPos.y *= burnShrink;
          float curl = smoothstep(0.08, 0.85, max(charAmt, heatAmt * 0.72)) * normH * normH;
          deformedPos.xz *= (1.0 - curl * 0.28);
          windAmp = 1.0 - charAmt * 0.88;
        }
        vGrassCol = col;

        float worldH = max(0.0, deformedPos.y) * worldScaleY;
        vec3 worldOffset = computeGrassWorldOffset(instOrigin.xyz, normH, worldH, windAmp);

        #ifdef USE_INSTANCING
          mat3 im3 = mat3(instanceMatrix);
          vec3 ax = im3[0];
          vec3 ay = im3[1];
          vec3 az = im3[2];
          float invSqXZ = 1.0 / max(0.0001, dot(ax, ax));
          float invSqY = 1.0 / max(0.0001, dot(ay, ay));
          vec3 localOffset = vec3(
            dot(worldOffset, ax) * invSqXZ,
            dot(worldOffset, ay) * invSqY,
            dot(worldOffset, az) * invSqXZ
          );
        #else
          vec3 localOffset = worldOffset;
        #endif

        csm_Position = deformedPos + localOffset;
        // Blend voxel face normals toward +Y so clumps read softly & volumetrically under Golden-Afternoon sun
        csm_Normal = normalize(mix(vec3(0.0, 1.0, 0.0), normal, 0.42));
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;

      varying vec3 vGrassCol;
      varying float vBladeH;
      varying float vBurnHeat;
      varying float vHeatPhaseA;
      varying float vHeatPhaseB;

      void main() {
        csm_DiffuseColor = vec4(vGrassCol, 1.0);

        // Active burning glow along the flame front (blazing orange-gold #ff5a00->#ffd93b edged with dark violet-black #7c3aed/#0a0710)
        // Explicit csm_UnlitFac = 0.0 keeps healthy & dead charred grass 100% lit/shadowed by Three.js Lambert pipeline!
        csm_UnlitFac = 0.0;
        csm_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        if (vBurnHeat > 0.05) {
          float flick = 0.5 + 0.5 * sin(uTime * 16.5 + vHeatPhaseA) * cos(uTime * 11.8 + vHeatPhaseB);
          float burnFront = smoothstep(0.05, 0.65, vBurnHeat);
          float fireBand = clamp(burnFront * (0.48 + 0.82 * vBladeH) + flick * 0.30 * burnFront, 0.0, 1.0);

          vec3 blackFlame = vec3(0.005, 0.003, 0.009);   // #0a0710 abyss core
          vec3 violetRim  = vec3(0.32,  0.08,  1.05);    // #8b5cf6 vivid violet flame edge
          vec3 moltenOrg  = vec3(1.62,  0.30,  0.02);    // HDR #ff6200 blazing orange blade
          vec3 blazingGld = vec3(1.98,  1.38,  0.18);    // HDR #ffd93b incandescent gold tip (selective bloom!)

          vec3 fireCol = mix(blackFlame, violetRim, smoothstep(0.10, 0.32, fireBand));
          fireCol = mix(fireCol, moltenOrg, smoothstep(0.28, 0.56, fireBand));
          fireCol = mix(fireCol, blazingGld, smoothstep(0.56, 0.86, fireBand));

          csm_FragColor = vec4(fireCol, 1.0);
          csm_UnlitFac = smoothstep(0.05, 0.28, vBurnHeat) * smoothstep(0.14, 0.56, fireBand) * 0.96;
        }
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Ultra-lightweight GPU-animated clustered wildflower accent material sharing wind, T-Rex parting & GPU burn mask.
 * Rapidly shrivels into dark ash (#1c1622, scaleY -> 0.15) with a brief orange ember flash when burned!
 */
export function createLushWildflowerMaterial(sharedUniforms: LushGrassUniforms): THREE.Material {
  return new CustomShaderMaterial({
    baseMaterial: THREE.MeshLambertMaterial,
    color: 0xffffff,
    side: THREE.DoubleSide,
    transparent: false,
    cacheKey: () => 'csm-lush-instanced-wildflower-burn-v4',
    uniforms: sharedUniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uBeastPos;
      uniform float uBeastRadius;
      uniform sampler2D uBurnMask;
      uniform vec2 uBurnMaskOrigin;
      uniform float uBurnMaskSize;

      attribute float aPetal;

      varying float vBladeH;
      varying float vIsPetal;
      varying float vBurnChar;
      varying float vBurnHeat;
      varying vec3 vFlowerWorld;
      varying vec3 vInstTint;

      ${SHARED_GRASS_VERT_HELPERS}

      void main() {
        float h = clamp(position.y / 0.72, 0.0, 1.0);
        vBladeH = h;
        vIsPetal = aPetal;

        #ifdef USE_INSTANCING
          vec4 instOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float worldScaleY = length(vec3(instanceMatrix[1].xyz));
        #else
          vec4 instOrigin = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float worldScaleY = 1.0;
        #endif
        vFlowerWorld = instOrigin.xyz;

        #ifdef USE_INSTANCING_COLOR
          vInstTint = instanceColor;
        #else
          vInstTint = vec3(1.0);
        #endif

        vec2 burnUv = clamp((instOrigin.xz - uBurnMaskOrigin) / uBurnMaskSize + 0.5, 0.0, 1.0);
        vec4 burnSample = texture2D(uBurnMask, burnUv);
        float landMask = smoothstep(0.08, 0.25, burnSample.a);
        float charAmt = burnSample.r * landMask;
        float heatAmt = burnSample.g * landMask;
        vBurnChar = charAmt;
        vBurnHeat = heatAmt;

        // Rapidly shrivel burned wildflowers into crisp tiny dark ash (scaleY -> 0.15)
        vec3 deformedPos = position;
        deformedPos.y *= mix(1.0, 0.15, smoothstep(0.04, 0.56, charAmt));
        deformedPos.xz *= mix(1.0, 0.45, smoothstep(0.04, 0.65, charAmt));

        float worldH = max(0.0, deformedPos.y) * worldScaleY;
        vec3 worldOffset = computeGrassWorldOffset(instOrigin.xyz, h, worldH, 0.78 * (1.0 - charAmt * 0.90));

        if (heatAmt > 0.05) {
          float shim = sin(uTime * 34.0 + instOrigin.x * 6.5 + instOrigin.z * 7.1) * smoothstep(0.05, 0.7, heatAmt) * h * 0.05;
          worldOffset.x += shim;
          worldOffset.z -= shim * 0.8;
        }

        #ifdef USE_INSTANCING
          mat3 im3 = mat3(instanceMatrix);
          vec3 ax = im3[0];
          vec3 ay = im3[1];
          vec3 az = im3[2];
          vec3 localOffset = vec3(
            dot(worldOffset, ax) / max(0.0001, dot(ax, ax)),
            dot(worldOffset, ay) / max(0.0001, dot(ay, ay)),
            dot(worldOffset, az) / max(0.0001, dot(az, az))
          );
        #else
          vec3 localOffset = worldOffset;
        #endif

        csm_Position = deformedPos + localOffset;
        csm_Normal = normalize(mix(vec3(0.0, 1.0, 0.0), normal, 0.25));
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;

      varying float vBladeH;
      varying float vIsPetal;
      varying float vBurnChar;
      varying float vBurnHeat;
      varying vec3 vFlowerWorld;
      varying vec3 vInstTint;

      void main() {
        // Linear-RGB stem gradient + linear instanceColor blossom petals
        vec3 stemCol = mix(vec3(0.074, 0.195, 0.021), vec3(0.156, 0.342, 0.037), vBladeH);
        vec3 petalCol = vInstTint * (0.94 + 0.14 * vBladeH);
        vec3 col = mix(stemCol, petalCol, step(0.5, vIsPetal));

        // Rapidly turn burned blossoms into dark ash (#1c1622)
        if (vBurnChar > 0.04) {
          vec3 darkAsh = vec3(0.0116, 0.0080, 0.0168); // #1c1622
          col = mix(col, darkAsh, smoothstep(0.05, 0.55, vBurnChar));
        }
        csm_DiffuseColor = vec4(col, 1.0);

        // Brief blazing orange-gold ember flash when petals catch fire
        csm_UnlitFac = 0.0;
        csm_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        if (vBurnHeat > 0.08) {
          float flick = 0.55 + 0.45 * sin(uTime * 19.0 + vFlowerWorld.x * 5.2 + vFlowerWorld.z * 4.7);
          vec3 emberFlash = mix(vec3(1.45, 0.24, 0.02), vec3(1.85, 1.24, 0.14), flick * step(0.5, vIsPetal));
          csm_FragColor = vec4(emberFlash, 1.0);
          csm_UnlitFac = smoothstep(0.08, 0.55, vBurnHeat) * (0.45 + 0.45 * vBladeH) * 0.9;
        }
      }
    `,
  });
}
