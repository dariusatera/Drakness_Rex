import * as THREE from 'three';

export interface FastSelectiveBloomOptions {
  strength: number;
  radius: number;
  threshold: number;
  isSoftwareGl: boolean;
}

export function computeBloomMipSizes(
  bloomW: number,
  bloomH: number,
  levels = 4,
): Array<{ w: number; h: number }> {
  const sizes: Array<{ w: number; h: number }> = [];
  let w = Math.max(8, Math.round(bloomW / 2));
  let h = Math.max(8, Math.round(bloomH / 2));
  for (let i = 0; i < levels; i++) {
    sizes.push({ w, h });
    w = Math.max(4, Math.round(w / 2));
    h = Math.max(4, Math.round(h / 2));
  }
  return sizes;
}

/**
 * Fused Dual-Kawase Selective HDR Bloom pipeline replacing EffectComposer + RenderPass +
 * UnrealBloomPass + OutputPass:
 * - Single full-res HalfFloat scene render target (cuts full-res VRAM by 50%)
 * - 4 tiny linear-filtered bloom mip targets (cuts bloom targets from 11 -> 4)
 * - Fused composite + ACESFilmic tone mapping + sRGB conversion directly to screen
 * - Zero FBO overhead when bloom is disabled or strength <= 0.001
 */
export class FastSelectiveBloom {
  public enabled = true;
  public strength: number;
  public radius: number;
  public threshold: number;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly rtType: THREE.TextureDataType;
  private readonly sceneRT: THREE.WebGLRenderTarget;
  private readonly mipTargets: THREE.WebGLRenderTarget[] = [];
  private readonly mipSizes: Array<{ w: number; h: number }> = [];

  private readonly fsGeo: THREE.BufferGeometry;
  private readonly fsCam: THREE.OrthographicCamera;
  private readonly fsScene: THREE.Scene;
  private readonly fsMesh: THREE.Mesh;

  private readonly highPassMat: THREE.ShaderMaterial;
  private readonly downsampleMat: THREE.ShaderMaterial;
  private readonly upsampleMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;

  constructor(
    renderer: THREE.WebGLRenderer,
    renderW: number,
    renderH: number,
    bloomW: number,
    bloomH: number,
    options: FastSelectiveBloomOptions,
  ) {
    this.renderer = renderer;
    this.strength = options.strength;
    this.radius = options.radius;
    this.threshold = options.threshold;

    const supportsHalfFloat =
      !options.isSoftwareGl &&
      (renderer.extensions.has('EXT_color_buffer_float') ||
        renderer.extensions.has('EXT_color_buffer_half_float'));
    this.rtType = supportsHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;

    this.sceneRT = new THREE.WebGLRenderTarget(renderW, renderH, {
      type: this.rtType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.sceneRT.texture.name = 'FastSelectiveBloom.sceneRT';

    const sizes = computeBloomMipSizes(bloomW, bloomH, 4);
    this.mipSizes = sizes;
    for (let i = 0; i < sizes.length; i++) {
      const rt = new THREE.WebGLRenderTarget(sizes[i].w, sizes[i].h, {
        type: this.rtType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        generateMipmaps: false,
        depthBuffer: false,
        stencilBuffer: false,
      });
      rt.texture.name = `FastSelectiveBloom.mip${i}`;
      this.mipTargets.push(rt);
    }

    // Fullscreen triangle avoids the diagonal quad seam and halves primitive setup
    this.fsGeo = new THREE.BufferGeometry();
    this.fsGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    );
    this.fsGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));

    this.fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.fsScene = new THREE.Scene();

    const commonVert = /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `;

    this.highPassMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        tDiffuse: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / Math.max(1, renderW), 1 / Math.max(1, renderH)) },
        uThreshold: { value: this.threshold },
      },
      vertexShader: commonVert,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexelSize;
        uniform float uThreshold;
        varying vec2 vUv;

        void main() {
          vec2 h = uTexelSize * 0.5;
          vec3 c = (
            texture2D(tDiffuse, vUv + vec2(-h.x, -h.y)).rgb +
            texture2D(tDiffuse, vUv + vec2( h.x, -h.y)).rgb +
            texture2D(tDiffuse, vUv + vec2(-h.x,  h.y)).rgb +
            texture2D(tDiffuse, vUv + vec2( h.x,  h.y)).rgb
          ) * 0.25;
          float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float contrib = smoothstep(uThreshold, uThreshold + 0.02, luma);
          gl_FragColor = vec4(min(c * contrib, vec3(6.0)), 1.0);
        }
      `,
    });

    this.downsampleMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        tDiffuse: { value: null },
        uTexelSize: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: commonVert,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexelSize;
        varying vec2 vUv;

        void main() {
          vec3 sum = texture2D(tDiffuse, vUv).rgb * 4.0;
          sum += texture2D(tDiffuse, vUv + vec2(-uTexelSize.x, -uTexelSize.y)).rgb;
          sum += texture2D(tDiffuse, vUv + vec2( uTexelSize.x, -uTexelSize.y)).rgb;
          sum += texture2D(tDiffuse, vUv + vec2(-uTexelSize.x,  uTexelSize.y)).rgb;
          sum += texture2D(tDiffuse, vUv + vec2( uTexelSize.x,  uTexelSize.y)).rgb;
          gl_FragColor = vec4(sum * 0.125, 1.0);
        }
      `,
    });

    this.upsampleMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      transparent: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        tDiffuse: { value: null },
        uTexelSize: { value: new THREE.Vector2(1, 1) },
        uSpread: { value: 1.0 },
        uWeight: { value: 0.68 },
      },
      vertexShader: commonVert,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexelSize;
        uniform float uSpread;
        uniform float uWeight;
        varying vec2 vUv;

        void main() {
          vec2 d = uTexelSize * uSpread;
          vec3 sum = vec3(0.0);
          sum += texture2D(tDiffuse, vUv + vec2(-d.x * 2.0, 0.0)).rgb;
          sum += texture2D(tDiffuse, vUv + vec2( d.x * 2.0, 0.0)).rgb;
          sum += texture2D(tDiffuse, vUv + vec2(0.0, -d.y * 2.0)).rgb;
          sum += texture2D(tDiffuse, vUv + vec2(0.0,  d.y * 2.0)).rgb;
          sum += texture2D(tDiffuse, vUv + vec2(-d.x, -d.y)).rgb * 2.0;
          sum += texture2D(tDiffuse, vUv + vec2( d.x, -d.y)).rgb * 2.0;
          sum += texture2D(tDiffuse, vUv + vec2(-d.x,  d.y)).rgb * 2.0;
          sum += texture2D(tDiffuse, vUv + vec2( d.x,  d.y)).rgb * 2.0;
          gl_FragColor = vec4(sum * (uWeight / 12.0), 1.0);
        }
      `,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
      uniforms: {
        tScene: { value: this.sceneRT.texture },
        tBloom: { value: this.mipTargets[0].texture },
        uStrength: { value: this.strength },
      },
      vertexShader: commonVert,
      fragmentShader: /* glsl */ `
        uniform sampler2D tScene;
        uniform sampler2D tBloom;
        uniform float uStrength;
        varying vec2 vUv;

        void main() {
          vec3 baseCol = texture2D(tScene, vUv).rgb;
          vec3 bloomCol = texture2D(tBloom, vUv).rgb * (uStrength * 0.70);
          gl_FragColor = vec4(baseCol + bloomCol, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    this.fsMesh = new THREE.Mesh(this.fsGeo, this.compositeMat);
    this.fsMesh.frustumCulled = false;
    this.fsScene.add(this.fsMesh);
  }

  public setSize(renderW: number, renderH: number, bloomW: number, bloomH: number): void {
    this.sceneRT.setSize(renderW, renderH);
    this.highPassMat.uniforms.uTexelSize.value.set(
      1 / Math.max(1, renderW),
      1 / Math.max(1, renderH),
    );
    const sizes = computeBloomMipSizes(bloomW, bloomH, this.mipTargets.length);
    this.mipSizes.length = 0;
    for (let i = 0; i < this.mipTargets.length; i++) {
      this.mipSizes.push(sizes[i]);
      this.mipTargets[i].setSize(sizes[i].w, sizes[i].h);
    }
  }

  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    const renderer = this.renderer;
    if (!this.enabled || this.strength <= 0.001) {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      return;
    }

    // 1. Render main scene into single HalfFloat sceneRT (NearestFilter pixel-crisp!)
    renderer.setRenderTarget(this.sceneRT);
    renderer.clear();
    renderer.render(scene, camera);

    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // 2. High-pass extract strictly above threshold (> 1.05) into mip[0]
    this.fsMesh.material = this.highPassMat;
    this.highPassMat.uniforms.tDiffuse.value = this.sceneRT.texture;
    this.highPassMat.uniforms.uThreshold.value = this.threshold;
    renderer.setRenderTarget(this.mipTargets[0]);
    renderer.clear();
    renderer.render(this.fsScene, this.fsCam);

    // 3. Dual-Kawase downsample chain mip[0] -> [1] -> [2] -> [3]
    this.fsMesh.material = this.downsampleMat;
    for (let i = 0; i < this.mipTargets.length - 1; i++) {
      const src = this.mipTargets[i];
      const dst = this.mipTargets[i + 1];
      this.downsampleMat.uniforms.tDiffuse.value = src.texture;
      this.downsampleMat.uniforms.uTexelSize.value.set(
        1 / this.mipSizes[i].w,
        1 / this.mipSizes[i].h,
      );
      renderer.setRenderTarget(dst);
      renderer.clear();
      renderer.render(this.fsScene, this.fsCam);
    }

    // 4. Dual-Kawase additive tent upsample chain mip[3] -> [2] -> [1] -> [0]
    this.fsMesh.material = this.upsampleMat;
    this.upsampleMat.uniforms.uSpread.value = 0.65 + this.radius * 0.75;
    this.upsampleMat.uniforms.uWeight.value = 0.54 + this.radius * 0.22;
    for (let i = this.mipTargets.length - 1; i > 0; i--) {
      const src = this.mipTargets[i];
      const dst = this.mipTargets[i - 1];
      this.upsampleMat.uniforms.tDiffuse.value = src.texture;
      this.upsampleMat.uniforms.uTexelSize.value.set(
        1 / this.mipSizes[i].w,
        1 / this.mipSizes[i].h,
      );
      renderer.setRenderTarget(dst);
      renderer.render(this.fsScene, this.fsCam);
    }

    // 5. Fused composite + ACESFilmic tone mapping + sRGB transfer directly to screen
    this.fsMesh.material = this.compositeMat;
    this.compositeMat.uniforms.tScene.value = this.sceneRT.texture;
    this.compositeMat.uniforms.tBloom.value = this.mipTargets[0].texture;
    this.compositeMat.uniforms.uStrength.value = this.strength;
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(this.fsScene, this.fsCam);

    renderer.autoClear = prevAutoClear;
  }

  public dispose(): void {
    this.sceneRT.dispose();
    for (const rt of this.mipTargets) {
      rt.dispose();
    }
    this.mipTargets.length = 0;
    this.highPassMat.dispose();
    this.downsampleMat.dispose();
    this.upsampleMat.dispose();
    this.compositeMat.dispose();
    this.fsGeo.dispose();
  }
}
