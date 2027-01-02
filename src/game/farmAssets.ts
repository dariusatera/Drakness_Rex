import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export type FarmAssetKey =
  | 'barn'
  | 'silo'
  | 'silo_house'
  | 'windmill'
  | 'water_tower'
  | 'tractor'
  | 'pickup_truck'
  | 'farmhouse'
  | 'open_barn'
  | 'garden_shed'
  | 'farm_stand'
  | 'tree_1'
  | 'tree_2'
  | 'hay'
  | 'crate'
  | 'barrel'
  | 'cart'
  | 'bush'
  | 'crop_rice'
  | 'crop_wheat'
  | 'crop_corn'
  | 'crop_cabbage'
  | 'crop_pumpkin';

export const FARM_ASSET_URLS: Record<FarmAssetKey, string> = {
  barn: '/models/farm/barn.glb',
  silo: '/models/farm/silo.glb',
  silo_house: '/models/farm/silo_house.glb',
  windmill: '/models/farm/windmill.glb',
  water_tower: '/models/farm/water_tower.glb',
  tractor: '/models/farm/tractor.glb',
  pickup_truck: '/models/farm/pickup_truck.glb',
  farmhouse: '/models/farm/farmhouse.glb?v=2',
  open_barn: '/models/farm/open_barn.glb',
  garden_shed: '/models/farm/garden_shed.glb?v=2',
  farm_stand: '/models/farm/farm_stand.glb',
  tree_1: '/models/farm/tree_1.glb',
  tree_2: '/models/farm/tree_2.glb',
  hay: '/models/farm/hay.glb',
  crate: '/models/farm/crate.glb',
  barrel: '/models/farm/barrel.glb',
  cart: '/models/farm/cart.glb',
  bush: '/models/farm/bush.glb',
  crop_rice: '/models/farm/crop_rice.glb',
  crop_wheat: '/models/farm/crop_wheat.glb',
  crop_corn: '/models/farm/crop_corn_nat.glb',
  crop_cabbage: '/models/farm/crop_cabbage.glb',
  crop_pumpkin: '/models/farm/crop_pumpkin.glb',
};

export interface TintableMaterialEntry {
  mat: THREE.MeshLambertMaterial | THREE.MeshPhongMaterial | THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
}

export interface FitAssetOptions {
  targetW: number;
  targetH: number;
  targetD: number;
  /** 'uniform' preserves exact proportions (wheels/silos/trees); 'footprint' fits rectangular pads cleanly */
  fitMode?: 'uniform' | 'footprint';
  yawOffset?: number;
  isMetal?: boolean;
  /** Reuse harmonized materials across clones (trees/props). Leave false for tintable buildings! */
  shareMaterials?: boolean;
  /** Optional subtle color multiply tint (e.g. second tractor or foliage variation) */
  tintHex?: number;
  /** Slight brightness lift so dark linear-sRGB wood/stone blends with our sunlit pastel farm */
  brightnessLift?: number;
  /** Optional per-material-name sRGB hex overrides (e.g. recoloring washed-out Leaves into lush green) */
  materialColorOverrides?: Record<string, number>;
}

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();
const _tintColor = new THREE.Color();
const _bakeMat = new THREE.Matrix4();

/**
 * Multi-primitive `THREE.InstancedMesh` batch built directly from a cached `.glb` template.
 * Keeps hundreds of real 3D rice/wheat/corn/cabbage crops, grass tufts, and flowers locked at 60 FPS!
 */
export class InstancedGlbBatch {
  public readonly group = new THREE.Group();
  public readonly parts: Array<{ mesh: THREE.InstancedMesh; materialName: string }> = [];

  constructor(
    fittedRoot: THREE.Group,
    count: number,
    options?: { castShadow?: boolean; receiveShadow?: boolean },
  ) {
    fittedRoot.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(fittedRoot.matrixWorld).invert();
    const safeCount = Math.max(1, count);

    fittedRoot.traverse((obj) => {
      const src = obj as THREE.Mesh;
      if (!src.isMesh || !src.geometry) return;

      const bakedGeo = src.geometry.clone();
      _bakeMat.multiplyMatrices(invRoot, src.matrixWorld);
      bakedGeo.applyMatrix4(_bakeMat);

      const srcMat = Array.isArray(src.material) ? src.material[0] : src.material;
      const mat = srcMat ? srcMat.clone() : new THREE.MeshLambertMaterial({ color: 0xffffff });
      const im = new THREE.InstancedMesh(bakedGeo, mat, safeCount);
      im.castShadow = options?.castShadow ?? false;
      im.receiveShadow = options?.receiveShadow ?? false;
      im.frustumCulled = false;

      this.group.add(im);
      this.parts.push({ mesh: im, materialName: srcMat?.name ?? '' });
    });
  }

  public setMatrixAt(index: number, matrix: THREE.Matrix4): void {
    for (const part of this.parts) {
      part.mesh.setMatrixAt(index, matrix);
    }
  }

  public setColorAt(index: number, color: THREE.Color, onlyMaterialName?: string): void {
    for (const part of this.parts) {
      if (onlyMaterialName && part.materialName !== onlyMaterialName) continue;
      part.mesh.setColorAt(index, color);
    }
  }

  public markMatrixDirty(): void {
    for (const part of this.parts) {
      part.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  public setBoundingSphere(center: THREE.Vector3, radius: number): void {
    for (const part of this.parts) {
      part.mesh.boundingSphere = new THREE.Sphere(center.clone(), radius);
      part.mesh.frustumCulled = true;
      part.mesh.updateMatrix();
      part.mesh.matrixAutoUpdate = false;
    }
  }

  public markColorDirty(): void {
    for (const part of this.parts) {
      if (part.mesh.instanceColor) {
        part.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public dispose(): void {
    for (const part of this.parts) {
      part.mesh.geometry.dispose();
      const mats = Array.isArray(part.mesh.material) ? part.mesh.material : [part.mesh.material];
      for (const m of mats) m?.dispose();
    }
    this.parts.length = 0;
  }
}

/**
 * Lightweight preload & clone cache for local CC0 low-poly farm `.glb` models.
 * Loads each unique asset at most once via `GLTFLoader` (+ `MeshoptDecoder`),
 * auto-fits clones to existing collision footprints flush at `y = 0`, and
 * harmonizes PBR materials into matte pastel-friendly shading for our 2.5D pixel-art pipeline.
 */
export class FarmAssetLibrary {
  private readonly loader: GLTFLoader;
  private readonly cache = new Map<FarmAssetKey, THREE.Group>();
  private readonly inFlight = new Map<FarmAssetKey, Promise<THREE.Group | null>>();
  private readonly sharedMaterialCache = new Map<string, THREE.Material>();
  private disposed = false;

  public getCachedAsset(key: FarmAssetKey): THREE.Group | null {
    return this.cache.get(key) ?? null;
  }

  constructor() {
    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);
  }

  public loadAsset(key: FarmAssetKey): Promise<THREE.Group | null> {
    if (this.disposed) return Promise.resolve(null);
    const cached = this.cache.get(key);
    if (cached) return Promise.resolve(cached);

    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const url = FARM_ASSET_URLS[key];
    const promise = new Promise<THREE.Group | null>((resolve) => {
      this.loader.load(
        url,
        (gltf) => {
          if (this.disposed) {
            resolve(null);
            return;
          }
          const scene = gltf.scene;
          scene.updateMatrixWorld(true);
          this.cache.set(key, scene);
          this.inFlight.delete(key);
          resolve(scene);
        },
        undefined,
        (err) => {
          console.warn(`[FarmAssetLibrary] Fallback to procedural for ${key} (${url}):`, err);
          this.inFlight.delete(key);
          resolve(null);
        },
      );
    });

    this.inFlight.set(key, promise);
    return promise;
  }

  /**
   * Instantiates a cached `.glb` clone fitted cleanly to the target footprint & height,
   * anchored with its lowest vertex flush at `y = 0` and centered on `(0, 0)` in XZ.
   * Returns both the ready-to-mount `THREE.Group` and cloned `tintableMaterials` for charring.
   */
  public instantiateFitted(
    template: THREE.Group,
    opts: FitAssetOptions,
  ): { group: THREE.Group; tintableMaterials: TintableMaterialEntry[] } {
    const wrapper = new THREE.Group();
    const clone = template.clone(true);

    if (opts.yawOffset) {
      clone.rotation.y += opts.yawOffset;
    }

    const tintableMaterials: TintableMaterialEntry[] = [];
    const clonedMatMap = new Map<THREE.Material, THREE.Material>();

    const brightnessLift = opts.brightnessLift ?? 1.08;
    const targetRoughness = opts.isMetal ? 0.8 : 0.91;
    const maxMetalness = opts.isMetal ? 0.22 : 0.04;

    if (opts.tintHex !== undefined) {
      _tintColor.setHex(opts.tintHex);
    }

    clone.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;

      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const harmonizeOne = (orig: THREE.Material): THREE.Material => {
        const seen = clonedMatMap.get(orig);
        if (seen) return seen;

        const overrideHex = opts.materialColorOverrides?.[orig.name];
        const shareKey = opts.shareMaterials
          ? `${orig.uuid}|${opts.isMetal ? 1 : 0}|${brightnessLift}|${opts.tintHex ?? ''}|${overrideHex ?? ''}`
          : '';
        if (opts.shareMaterials) {
          const shared = this.sharedMaterialCache.get(shareKey);
          if (shared) {
            clonedMatMap.set(orig, shared);
            return shared;
          }
        }

        if (orig instanceof THREE.MeshStandardMaterial && !opts.isMetal) {
          // Convert matte non-metallic PBR materials to lightweight MeshLambertMaterial (~4x faster on mobile/iGPU!)
          const lambert = new THREE.MeshLambertMaterial({
            name: orig.name,
            color: orig.color.clone(),
            map: orig.map,
            transparent: orig.transparent,
            opacity: orig.opacity,
            alphaTest: orig.alphaTest,
            side: orig.side,
            vertexColors: orig.vertexColors,
          });
          if (lambert.map) {
            lambert.map.colorSpace = THREE.SRGBColorSpace;
            lambert.map.magFilter = THREE.NearestFilter;
            lambert.map.minFilter = THREE.LinearMipmapLinearFilter;
            lambert.map.needsUpdate = true;
          }
          if (overrideHex !== undefined) {
            lambert.color.setHex(overrideHex);
          } else {
            if (brightnessLift !== 1.0) {
              lambert.color.multiplyScalar(brightnessLift);
              lambert.color.r = Math.min(1, lambert.color.r);
              lambert.color.g = Math.min(1, lambert.color.g);
              lambert.color.b = Math.min(1, lambert.color.b);
            }
            if (opts.tintHex !== undefined) {
              lambert.color.multiply(_tintColor);
            }
          }
          lambert.needsUpdate = true;
          if (opts.shareMaterials) {
            this.sharedMaterialCache.set(shareKey, lambert);
          } else {
            tintableMaterials.push({ mat: lambert, baseColor: lambert.color.clone() });
          }
          clonedMatMap.set(orig, lambert);
          return lambert;
        }

        if (orig instanceof THREE.MeshStandardMaterial && opts.isMetal) {
          // Convert metallic PBR materials to lightweight MeshPhongMaterial (keeps sheen, removes GGX + IBL cost!)
          const phong = new THREE.MeshPhongMaterial({
            name: orig.name,
            color: orig.color.clone(),
            map: orig.map,
            shininess: 18,
            specular: new THREE.Color(0x363d45),
            transparent: orig.transparent,
            opacity: orig.opacity,
            alphaTest: orig.alphaTest,
            side: orig.side,
            vertexColors: orig.vertexColors,
          });
          if (phong.map) {
            phong.map.colorSpace = THREE.SRGBColorSpace;
            phong.map.magFilter = THREE.NearestFilter;
            phong.map.minFilter = THREE.LinearMipmapLinearFilter;
            phong.map.needsUpdate = true;
          }
          if (overrideHex !== undefined) {
            phong.color.setHex(overrideHex);
          } else {
            if (brightnessLift !== 1.0) {
              phong.color.multiplyScalar(brightnessLift);
              phong.color.r = Math.min(1, phong.color.r);
              phong.color.g = Math.min(1, phong.color.g);
              phong.color.b = Math.min(1, phong.color.b);
            }
            if (opts.tintHex !== undefined) {
              phong.color.multiply(_tintColor);
            }
          }
          phong.needsUpdate = true;
          if (opts.shareMaterials) {
            this.sharedMaterialCache.set(shareKey, phong);
          } else {
            tintableMaterials.push({ mat: phong, baseColor: phong.color.clone() });
          }
          clonedMatMap.set(orig, phong);
          return phong;
        }

        const cloned = orig.clone();
        if (cloned instanceof THREE.MeshStandardMaterial) {
          cloned.roughness = Math.max(targetRoughness, Math.min(0.96, cloned.roughness));
          cloned.metalness = Math.min(maxMetalness, cloned.metalness);
          cloned.envMapIntensity = overrideHex !== undefined ? 0.12 : 0.2;
          if (cloned.map) {
            cloned.map.colorSpace = THREE.SRGBColorSpace;
            cloned.map.magFilter = THREE.NearestFilter;
            cloned.map.minFilter = THREE.LinearMipmapLinearFilter;
            cloned.map.needsUpdate = true;
          }
          if (overrideHex !== undefined) {
            cloned.color.setHex(overrideHex);
          } else {
            if (brightnessLift !== 1.0) {
              cloned.color.multiplyScalar(brightnessLift);
              cloned.color.r = Math.min(1, cloned.color.r);
              cloned.color.g = Math.min(1, cloned.color.g);
              cloned.color.b = Math.min(1, cloned.color.b);
            }
            if (opts.tintHex !== undefined) {
              cloned.color.multiply(_tintColor);
            }
          }
          cloned.needsUpdate = true;
          if (opts.shareMaterials) {
            this.sharedMaterialCache.set(shareKey, cloned);
          } else {
            tintableMaterials.push({ mat: cloned, baseColor: cloned.color.clone() });
          }
        } else if (cloned instanceof THREE.MeshLambertMaterial) {
          if (overrideHex !== undefined) {
            cloned.color.setHex(overrideHex);
          } else {
            if (brightnessLift !== 1.0) {
              cloned.color.multiplyScalar(brightnessLift);
            }
            if (opts.tintHex !== undefined) {
              cloned.color.multiply(_tintColor);
            }
          }
          if (opts.shareMaterials) {
            this.sharedMaterialCache.set(shareKey, cloned);
          } else {
            tintableMaterials.push({ mat: cloned, baseColor: cloned.color.clone() });
          }
        }

        clonedMatMap.set(orig, cloned);
        return cloned;
      };

      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map(harmonizeOne);
      } else if (mesh.material) {
        mesh.material = harmonizeOne(mesh.material);
      }
    });

    wrapper.add(clone);
    wrapper.updateMatrixWorld(true);

    // Measure true world-space bounding box of the loaded model
    _box.setFromObject(clone);
    _box.getSize(_size);

    if (_size.x > 1e-4 && _size.y > 1e-4 && _size.z > 1e-4) {
      const sx = opts.targetW / _size.x;
      const sy = opts.targetH / _size.y;
      const sz = opts.targetD / _size.z;

      if (opts.fitMode === 'footprint') {
        // Fit snugly to rectangular foundation/hitbox while capping aspect distortion so art stays crisp
        const avgXZ = Math.sqrt(sx * sz);
        const clampRatio = (val: number, ref: number) =>
          Math.max(ref * 0.78, Math.min(ref * 1.28, val));
        clone.scale.multiply(
          new THREE.Vector3(
            clampRatio(sx, avgXZ),
            clampRatio(sy, avgXZ),
            clampRatio(sz, avgXZ),
          ),
        );
      } else {
        // Strict uniform scale so circular wheels, silos, windmills, and trees keep natural proportions
        const u = Math.min(sx, sz, sy * 1.12);
        clone.scale.multiplyScalar(u);
      }

      wrapper.updateMatrixWorld(true);
      _box.setFromObject(clone);
      _box.getCenter(_center);

      // Center XZ onto (0, 0) and seat base flush on y = 0 (zero floating or sinking!)
      clone.position.x -= _center.x;
      clone.position.z -= _center.z;
      clone.position.y -= _box.min.y;
    }

    // Freeze static child matrices inside wrapper to skip per-frame scene graph recomputation
    wrapper.updateMatrixWorld(true);
    clone.traverse((obj) => {
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    });

    return { group: wrapper, tintableMaterials };
  }

  public preloadAllAssets(): void {
    if (this.disposed) return;
    for (const key of Object.keys(FARM_ASSET_URLS) as FarmAssetKey[]) {
      void this.loadAsset(key);
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const mat of this.sharedMaterialCache.values()) {
      mat.dispose();
    }
    this.sharedMaterialCache.clear();
    for (const template of this.cache.values()) {
      template.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry?.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) m?.dispose();
      });
    }
    this.cache.clear();
    this.inFlight.clear();
  }
}
