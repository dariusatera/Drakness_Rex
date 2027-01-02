import * as THREE from 'three';
import { CHUNK_SIZE } from './types';

export const BURN_MASK_SIZE = 192;
export const BURN_TEXELS_PER_CHUNK = BURN_MASK_SIZE / 3; // 64 texels per chunk (exact integer shift!)

export interface BurnFuelSample {
  /** Normalized 0..1 grass/meadow fuel density (0 on roads, water, crop beds, building interiors) */
  fuel: number;
  /** True on pond water so meadow ground scorching never darkens water */
  isWater: boolean;
  /** True on paved asphalt roads so heat glow is heavily dampened into subtle dark soot */
  isPaved?: boolean;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
}

function hashTexel(tx: number, ty: number, salt = 0): number {
  let n = Math.imul(tx + 37, 374761393) + Math.imul(ty + 91, 668265263) + Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Chunk-centered sliding-window 192x192 RGBA8 GPU burn mask covering a 3x3 chunk area
 * (`maskSize = 3 * CHUNK_SIZE = 108` by default, 64 texels per chunk):
 * - Channel R (0-255): Persistent scorch/charring amount (stays charred until `reset()` or scrolled out).
 * - Channel G (0-255): Active burning fire/ember heat intensity (cools smoothly over ~2.4s-3.6s).
 * - Channel B (0-255): Baked grass fuel density mask (0 on roads/water/crops/building interiors).
 * - Channel A (0-255): Land mask (255 = burnable ground, 128 = paved asphalt, 0 = pond water).
 */
export class WorldBurnMask {
  public readonly size = BURN_MASK_SIZE;
  public readonly worldHalfExtent: number;
  public readonly maskSize: number;
  public readonly chunkSize: number;
  public readonly texture: THREE.DataTexture;

  public centerCx = 0;
  public centerCz = 0;
  public originX = 0;
  public originZ = 0;

  private readonly data: Uint8Array;
  private readonly shiftScratch: Uint8Array;
  private readonly spreadScratch: Uint8Array;
  private activeHeatCount = 0;
  private tickAccum = 0;
  private tickCounter = 0;

  constructor(worldHalfExtent = (CHUNK_SIZE * 3) / 2) {
    this.worldHalfExtent = worldHalfExtent;
    this.maskSize = worldHalfExtent * 2;
    this.chunkSize = this.maskSize / 3;
    const cellCount = this.size * this.size;
    this.data = new Uint8Array(cellCount * 4);
    this.shiftScratch = new Uint8Array(cellCount * 4);
    this.spreadScratch = new Uint8Array(cellCount);

    // Default all texels to burnable land (A = 255) until `bakeFuel()` / `bakeChunkRegion()` paints water & fuel
    for (let i = 0; i < cellCount; i++) {
      this.data[i * 4 + 3] = 255;
    }

    this.texture = new THREE.DataTexture(
      this.data,
      this.size,
      this.size,
      THREE.RGBAFormat,
      THREE.UnsignedByteType,
    );
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.generateMipmaps = false;
    this.texture.flipY = false;
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.needsUpdate = true;
  }

  public getActiveHeatCount(): number {
    return this.activeHeatCount;
  }

  private worldToTexelRaw(coord: number, origin: number): number {
    return ((coord - origin) / this.maskSize + 0.5) * this.size - 0.5;
  }

  private texelToWorld(t: number, origin: number): number {
    return ((t + 0.5) / this.size - 0.5) * this.maskSize + origin;
  }

  private isInsideWindow(worldX: number, worldZ: number): boolean {
    const half = this.maskSize * 0.5;
    return (
      worldX >= this.originX - half &&
      worldX <= this.originX + half &&
      worldZ >= this.originZ - half &&
      worldZ <= this.originZ + half
    );
  }

  /**
   * Shifts the sliding-window RGBA8 buffer by integer chunk steps so all existing scorched
   * grass and active embers in overlapping chunks remain intact at their exact world coordinates.
   */
  public shiftWindow(newCenterCx: number, newCenterCz: number): boolean {
    const dcx = newCenterCx - this.centerCx;
    const dcz = newCenterCz - this.centerCz;
    if (dcx === 0 && dcz === 0) return false;

    if (Math.abs(dcx) >= 3 || Math.abs(dcz) >= 3) {
      this.recenter(newCenterCx, newCenterCz);
      return true;
    }

    const s = this.size;
    const shiftX = dcx * BURN_TEXELS_PER_CHUNK;
    const shiftY = dcz * BURN_TEXELS_PER_CHUNK;
    this.shiftScratch.set(this.data);

    let nextActive = 0;
    for (let ty = 0; ty < s; ty++) {
      const srcY = ty + shiftY;
      const rowOut = ty * s * 4;
      if (srcY < 0 || srcY >= s) {
        for (let tx = 0; tx < s; tx++) {
          const dst4 = rowOut + tx * 4;
          this.data[dst4] = 0;
          this.data[dst4 + 1] = 0;
          this.data[dst4 + 2] = 0;
          this.data[dst4 + 3] = 255;
        }
        continue;
      }

      const rowSrc = srcY * s * 4;
      for (let tx = 0; tx < s; tx++) {
        const srcX = tx + shiftX;
        const dst4 = rowOut + tx * 4;
        if (srcX >= 0 && srcX < s) {
          const src4 = rowSrc + srcX * 4;
          this.data[dst4] = this.shiftScratch[src4];
          const heat = this.shiftScratch[src4 + 1];
          this.data[dst4 + 1] = heat;
          this.data[dst4 + 2] = this.shiftScratch[src4 + 2];
          this.data[dst4 + 3] = this.shiftScratch[src4 + 3];
          if (heat > 0) nextActive++;
        } else {
          this.data[dst4] = 0;
          this.data[dst4 + 1] = 0;
          this.data[dst4 + 2] = 0;
          this.data[dst4 + 3] = 255;
        }
      }
    }

    this.activeHeatCount = nextActive;
    this.centerCx = newCenterCx;
    this.centerCz = newCenterCz;
    this.originX = newCenterCx * this.chunkSize;
    this.originZ = newCenterCz * this.chunkSize;
    this.texture.needsUpdate = true;
    return true;
  }

  /**
   * Recenters the sliding window cleanly onto `(cx, cz)` and clears all burn/fuel texels.
   */
  public recenter(cx: number, cz: number): void {
    this.centerCx = cx;
    this.centerCz = cz;
    this.originX = cx * this.chunkSize;
    this.originZ = cz * this.chunkSize;
    const data = this.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = 255;
    }
    this.activeHeatCount = 0;
    this.tickAccum = 0;
    this.tickCounter = 0;
    this.texture.needsUpdate = true;
  }

  /**
   * Bakes Channel B (fuel density) & Channel A (surface mask) strictly for the 64x64 texel
   * region belonging to chunk `(cx, cz)`, leaving all R/G burn values untouched.
   */
  public bakeChunkRegion(
    cx: number,
    cz: number,
    sampler: (wx: number, wz: number) => BurnFuelSample,
  ): void {
    const slotX = cx - this.centerCx + 1;
    const slotZ = cz - this.centerCz + 1;
    if (slotX < 0 || slotX > 2 || slotZ < 0 || slotZ > 2) return;

    const s = this.size;
    const xStart = slotX * BURN_TEXELS_PER_CHUNK;
    const xEnd = xStart + BURN_TEXELS_PER_CHUNK;
    const zStart = slotZ * BURN_TEXELS_PER_CHUNK;
    const zEnd = zStart + BURN_TEXELS_PER_CHUNK;

    for (let ty = zStart; ty < zEnd; ty++) {
      const wz = this.texelToWorld(ty, this.originZ);
      for (let tx = xStart; tx < xEnd; tx++) {
        const wx = this.texelToWorld(tx, this.originX);
        const sample = sampler(wx, wz);
        const i4 = (ty * s + tx) * 4;
        const safeFuel = sample.isWater || sample.isPaved ? 0 : sample.fuel;
        this.data[i4 + 2] = clampByte(Math.round(Math.max(0, Math.min(1, safeFuel)) * 255));
        this.data[i4 + 3] = sample.isWater ? 0 : sample.isPaved ? 128 : 255;
      }
    }
    this.texture.needsUpdate = true;
  }

  /**
   * Fast O(1) water check so pond water never spawns ground fire patches or scorching.
   */
  public isWater(worldX: number, worldZ: number): boolean {
    if (!this.isInsideWindow(worldX, worldZ)) return false;
    const tx = Math.max(0, Math.min(this.size - 1, Math.round(this.worldToTexelRaw(worldX, this.originX))));
    const ty = Math.max(0, Math.min(this.size - 1, Math.round(this.worldToTexelRaw(worldZ, this.originZ))));
    return this.data[(ty * this.size + tx) * 4 + 3] === 0;
  }

  /**
   * Fast O(1) check for paved asphalt roads (zero grass fuel, sparser fire patches).
   */
  public isPavedOrWater(worldX: number, worldZ: number): boolean {
    if (!this.isInsideWindow(worldX, worldZ)) return false;
    const tx = Math.max(0, Math.min(this.size - 1, Math.round(this.worldToTexelRaw(worldX, this.originX))));
    const ty = Math.max(0, Math.min(this.size - 1, Math.round(this.worldToTexelRaw(worldZ, this.originZ))));
    const alpha = this.data[(ty * this.size + tx) * 4 + 3];
    return alpha < 192;
  }

  /**
   * Reads the nearest texel's normalized { char, heat, fuel, isWater, isPaved } at world (x, z).
   * Coordinates outside the current 3x3 sliding window return clean unburned land.
   */
  public sampleAt(worldX: number, worldZ: number): {
    char: number;
    heat: number;
    fuel: number;
    isWater: boolean;
    isPaved: boolean;
  } {
    if (!this.isInsideWindow(worldX, worldZ)) {
      return { char: 0, heat: 0, fuel: 0, isWater: false, isPaved: false };
    }
    const tx = Math.max(0, Math.min(this.size - 1, Math.round(this.worldToTexelRaw(worldX, this.originX))));
    const ty = Math.max(0, Math.min(this.size - 1, Math.round(this.worldToTexelRaw(worldZ, this.originZ))));
    const i4 = (ty * this.size + tx) * 4;
    const alpha = this.data[i4 + 3];
    return {
      char: this.data[i4] / 255,
      heat: this.data[i4 + 1] / 255,
      fuel: this.data[i4 + 2] / 255,
      isWater: alpha === 0,
      isPaved: alpha > 0 && alpha < 192,
    };
  }

  /**
   * Bakes Channel B (fuel density) and Channel A (non-water land mask) across the current window.
   */
  public bakeFuel(sampler: (wx: number, wz: number) => BurnFuelSample): void {
    const s = this.size;
    for (let ty = 0; ty < s; ty++) {
      const wz = this.texelToWorld(ty, this.originZ);
      for (let tx = 0; tx < s; tx++) {
        const wx = this.texelToWorld(tx, this.originX);
        const sample = sampler(wx, wz);
        const i4 = (ty * s + tx) * 4;
        const safeFuel = sample.isWater || sample.isPaved ? 0 : sample.fuel;
        this.data[i4 + 2] = clampByte(Math.round(Math.max(0, Math.min(1, safeFuel)) * 255));
        this.data[i4 + 3] = sample.isWater ? 0 : sample.isPaved ? 128 : 255;
      }
    }
    this.texture.needsUpdate = true;
  }

  /**
   * Raises Channel B (fuel) around tall wild grass landmarks (trees, fences, poles)
   * without overriding roads, water, crops, or building interiors (where fuel === 0).
   */
  public boostFuelSpot(worldX: number, worldZ: number, radius: number, minFuel: number): void {
    const s = this.size;
    const minByte = clampByte(Math.round(Math.max(0, Math.min(1, minFuel)) * 255));
    const txMinRaw = Math.floor(this.worldToTexelRaw(worldX - radius, this.originX));
    const txMaxRaw = Math.ceil(this.worldToTexelRaw(worldX + radius, this.originX));
    const tyMinRaw = Math.floor(this.worldToTexelRaw(worldZ - radius, this.originZ));
    const tyMaxRaw = Math.ceil(this.worldToTexelRaw(worldZ + radius, this.originZ));
    if (txMaxRaw < 0 || txMinRaw >= s || tyMaxRaw < 0 || tyMinRaw >= s) return;

    const txMin = Math.max(0, txMinRaw);
    const txMax = Math.min(s - 1, txMaxRaw);
    const tyMin = Math.max(0, tyMinRaw);
    const tyMax = Math.min(s - 1, tyMaxRaw);
    const rSq = radius * radius;
    let modified = false;

    for (let ty = tyMin; ty <= tyMax; ty++) {
      const dz = this.texelToWorld(ty, this.originZ) - worldZ;
      for (let tx = txMin; tx <= txMax; tx++) {
        const i4 = (ty * s + tx) * 4;
        if (this.data[i4 + 2] === 0 || this.data[i4 + 3] === 0) continue;
        const dx = this.texelToWorld(tx, this.originX) - worldX;
        if (dx * dx + dz * dz <= rSq && minByte > this.data[i4 + 2]) {
          this.data[i4 + 2] = minByte;
          modified = true;
        }
      }
    }
    if (modified) {
      this.texture.needsUpdate = true;
    }
  }

  /**
   * Incremental rolling brush stamp (`add` heat & char progressively, clamped to caps).
   */
  public addBurnBrush(
    worldX: number,
    worldZ: number,
    radius: number,
    heatDelta: number,
    charDelta: number,
    maxHeat = 1.0,
    maxChar = 0.96,
  ): void {
    if (radius <= 0.05) return;
    const hDelta = Math.max(0, heatDelta);
    const cDelta = Math.max(0, charDelta);
    if (hDelta <= 0 && cDelta <= 0) return;

    const heatCap = clampByte(Math.round(Math.max(0, Math.min(1, maxHeat)) * 255));
    const charCap = clampByte(Math.round(Math.max(0, Math.min(1, maxChar)) * 255));

    const maxR = radius * 1.24;
    const s = this.size;
    const txMinRaw = Math.floor(this.worldToTexelRaw(worldX - maxR, this.originX));
    const txMaxRaw = Math.ceil(this.worldToTexelRaw(worldX + maxR, this.originX));
    const tyMinRaw = Math.floor(this.worldToTexelRaw(worldZ - maxR, this.originZ));
    const tyMaxRaw = Math.ceil(this.worldToTexelRaw(worldZ + maxR, this.originZ));
    if (txMaxRaw < 0 || txMinRaw >= s || tyMaxRaw < 0 || tyMinRaw >= s) return;

    const txMin = Math.max(0, txMinRaw);
    const txMax = Math.min(s - 1, txMaxRaw);
    const tyMin = Math.max(0, tyMinRaw);
    const tyMax = Math.min(s - 1, tyMaxRaw);

    let modified = false;

    for (let ty = tyMin; ty <= tyMax; ty++) {
      const wz = this.texelToWorld(ty, this.originZ);
      const dz = wz - worldZ;
      for (let tx = txMin; tx <= txMax; tx++) {
        const i4 = (ty * s + tx) * 4;
        if (this.data[i4 + 3] === 0) continue;

        const wx = this.texelToWorld(tx, this.originX);
        const dx = wx - worldX;
        const dist = Math.hypot(dx, dz);

        const jitter = (hashTexel(tx, ty, 43) - 0.5) * 0.42;
        const effectiveR = Math.max(0.25, radius * (1.0 + jitter));
        if (dist >= effectiveR) continue;

        const norm = 1.0 - dist / effectiveR;
        const smooth = norm * norm * (3.0 - 2.0 * norm);

        const addChar = Math.round(cDelta * smooth * 255);
        const addHeat = Math.round(hDelta * smooth * 255);

        if (addChar > 0 && this.data[i4] < charCap) {
          const nextChar = Math.min(charCap, this.data[i4] + addChar);
          if (nextChar > this.data[i4]) {
            this.data[i4] = nextChar;
            modified = true;
          }
        }
        if (addHeat > 0 && this.data[i4 + 1] < heatCap) {
          const prevHeat = this.data[i4 + 1];
          const nextHeat = Math.min(heatCap, prevHeat + addHeat);
          if (nextHeat > prevHeat) {
            if (prevHeat === 0 && nextHeat > 0) {
              this.activeHeatCount++;
            }
            this.data[i4 + 1] = nextHeat;
            modified = true;
          }
        }
      }
    }

    if (modified) {
      this.texture.needsUpdate = true;
    }
  }

  /**
   * Fast localized radial burn stamp with organic jagged edge noise.
   */
  public stampBurn(
    worldX: number,
    worldZ: number,
    radius: number,
    heatAmount: number,
    charAmount: number,
  ): void {
    if (radius <= 0.05) return;
    const clampedHeat = Math.max(0, Math.min(1, heatAmount));
    const clampedChar = Math.max(0, Math.min(1, charAmount));
    if (clampedHeat <= 0 && clampedChar <= 0) return;

    const maxR = radius * 1.24;
    const s = this.size;
    const txMinRaw = Math.floor(this.worldToTexelRaw(worldX - maxR, this.originX));
    const txMaxRaw = Math.ceil(this.worldToTexelRaw(worldX + maxR, this.originX));
    const tyMinRaw = Math.floor(this.worldToTexelRaw(worldZ - maxR, this.originZ));
    const tyMaxRaw = Math.ceil(this.worldToTexelRaw(worldZ + maxR, this.originZ));
    if (txMaxRaw < 0 || txMinRaw >= s || tyMaxRaw < 0 || tyMinRaw >= s) return;

    const txMin = Math.max(0, txMinRaw);
    const txMax = Math.min(s - 1, txMaxRaw);
    const tyMin = Math.max(0, tyMinRaw);
    const tyMax = Math.min(s - 1, tyMaxRaw);

    let modified = false;

    for (let ty = tyMin; ty <= tyMax; ty++) {
      const wz = this.texelToWorld(ty, this.originZ);
      const dz = wz - worldZ;
      for (let tx = txMin; tx <= txMax; tx++) {
        const i4 = (ty * s + tx) * 4;
        if (this.data[i4 + 3] === 0) continue;

        const wx = this.texelToWorld(tx, this.originX);
        const dx = wx - worldX;
        const dist = Math.hypot(dx, dz);

        const jitter = (hashTexel(tx, ty, 11) - 0.5) * 0.42;
        const effectiveR = Math.max(0.25, radius * (1.0 + jitter));
        if (dist >= effectiveR) continue;

        const norm = 1.0 - dist / effectiveR;
        const falloff = norm >= 0.42 ? 1.0 : norm / 0.42;
        const smooth = falloff * falloff * (3.0 - 2.0 * falloff);

        const nextChar = clampByte(Math.round(clampedChar * smooth * 255));
        const nextHeat = clampByte(Math.round(clampedHeat * Math.min(1, smooth * 1.12) * 255));

        if (nextChar > this.data[i4]) {
          this.data[i4] = nextChar;
          modified = true;
        }
        if (nextHeat > this.data[i4 + 1]) {
          if (this.data[i4 + 1] === 0 && nextHeat > 0) {
            this.activeHeatCount++;
          }
          this.data[i4 + 1] = nextHeat;
          modified = true;
        }
      }
    }

    if (modified) {
      this.texture.needsUpdate = true;
    }
  }

  /**
   * Stamps an expanding shockwave burn ring (`innerRadius -> curRadius`, bounded smoothly by `finalRadius`).
   */
  public stampBurnRing(
    worldX: number,
    worldZ: number,
    innerRadius: number,
    curRadius: number,
    finalRadius: number,
    heatAmount: number,
    charAmount: number,
  ): void {
    if (curRadius <= 0.05) return;
    const clampedHeat = Math.max(0, Math.min(1, heatAmount));
    const clampedChar = Math.max(0, Math.min(1, charAmount));
    const effFinalBase = Math.max(curRadius, finalRadius);

    const maxR = curRadius * 1.24;
    const s = this.size;
    const txMinRaw = Math.floor(this.worldToTexelRaw(worldX - maxR, this.originX));
    const txMaxRaw = Math.ceil(this.worldToTexelRaw(worldX + maxR, this.originX));
    const tyMinRaw = Math.floor(this.worldToTexelRaw(worldZ - maxR, this.originZ));
    const tyMaxRaw = Math.ceil(this.worldToTexelRaw(worldZ + maxR, this.originZ));
    if (txMaxRaw < 0 || txMinRaw >= s || tyMaxRaw < 0 || tyMinRaw >= s) return;

    const txMin = Math.max(0, txMinRaw);
    const txMax = Math.min(s - 1, txMaxRaw);
    const tyMin = Math.max(0, tyMinRaw);
    const tyMax = Math.min(s - 1, tyMaxRaw);
    const innerSkipR = innerRadius > 0.2 ? innerRadius * 0.72 : 0;
    const frontBand = Math.max(0.85, Math.min(1.8, curRadius * 0.28));

    let modified = false;

    for (let ty = tyMin; ty <= tyMax; ty++) {
      const wz = this.texelToWorld(ty, this.originZ);
      const dz = wz - worldZ;
      for (let tx = txMin; tx <= txMax; tx++) {
        const i4 = (ty * s + tx) * 4;
        if (this.data[i4 + 3] === 0) continue;

        const wx = this.texelToWorld(tx, this.originX);
        const dx = wx - worldX;
        const dist = Math.hypot(dx, dz);
        if (innerSkipR > 0 && dist < innerSkipR) continue;

        const jitter = (hashTexel(tx, ty, 11) - 0.5) * 0.42;
        const effCurR = Math.max(0.25, curRadius * (1.0 + jitter));
        if (dist >= effCurR) continue;

        const effEndR = Math.max(effCurR, effFinalBase * (1.0 + jitter));
        const endNorm = Math.max(0, 1.0 - dist / effEndR);
        const endFalloff = endNorm >= 0.42 ? 1.0 : endNorm / 0.42;
        const frontNorm =
          curRadius >= effFinalBase * 0.999 ? 1.0 : Math.min(1.0, (effCurR - dist) / frontBand);
        const combined = Math.min(endFalloff, frontNorm);
        const smooth = combined * combined * (3.0 - 2.0 * combined);

        const nextChar = clampByte(Math.round(clampedChar * smooth * 255));
        const nextHeat = clampByte(Math.round(clampedHeat * Math.min(1, smooth * 1.12) * 255));

        if (nextChar > this.data[i4]) {
          this.data[i4] = nextChar;
          modified = true;
        }
        if (nextHeat > this.data[i4 + 1]) {
          if (this.data[i4 + 1] === 0 && nextHeat > 0) {
            this.activeHeatCount++;
          }
          this.data[i4 + 1] = nextHeat;
          modified = true;
        }
      }
    }

    if (modified) {
      this.texture.needsUpdate = true;
    }
  }

  /**
   * Fast sweeping cone burn stamp for Black Flame Breath flamethrower streams.
   */
  public stampBurnCone(
    originX: number,
    originZ: number,
    dirX: number,
    dirZ: number,
    length: number,
    halfAngleRad: number,
    heatAmount: number,
    charAmount: number,
  ): void {
    const dirLen = Math.hypot(dirX, dirZ);
    if (dirLen < 1e-4 || length <= 0.1) return;
    const ndx = dirX / dirLen;
    const ndz = dirZ / dirLen;
    const perpX = -ndz;
    const perpZ = ndx;

    const clampedHeat = Math.max(0, Math.min(1, heatAmount));
    const clampedChar = Math.max(0, Math.min(1, charAmount));
    const tanHalf = Math.tan(Math.min(1.25, Math.max(0.08, halfAngleRad)));
    const tipHalfW = length * tanHalf + 1.4;

    const tipX = originX + ndx * length;
    const tipZ = originZ + ndz * length;
    const minX = Math.min(originX, tipX - perpX * tipHalfW, tipX + perpX * tipHalfW) - 1.4;
    const maxX = Math.max(originX, tipX - perpX * tipHalfW, tipX + perpX * tipHalfW) + 1.4;
    const minZ = Math.min(originZ, tipZ - perpZ * tipHalfW, tipZ + perpZ * tipHalfW) - 1.4;
    const maxZ = Math.max(originZ, tipZ - perpZ * tipHalfW, tipZ + perpZ * tipHalfW) + 1.4;

    const s = this.size;
    const txMinRaw = Math.floor(this.worldToTexelRaw(minX, this.originX));
    const txMaxRaw = Math.ceil(this.worldToTexelRaw(maxX, this.originX));
    const tyMinRaw = Math.floor(this.worldToTexelRaw(minZ, this.originZ));
    const tyMaxRaw = Math.ceil(this.worldToTexelRaw(maxZ, this.originZ));
    if (txMaxRaw < 0 || txMinRaw >= s || tyMaxRaw < 0 || tyMinRaw >= s) return;

    const txMin = Math.max(0, txMinRaw);
    const txMax = Math.min(s - 1, txMaxRaw);
    const tyMin = Math.max(0, tyMinRaw);
    const tyMax = Math.min(s - 1, tyMaxRaw);

    let modified = false;

    for (let ty = tyMin; ty <= tyMax; ty++) {
      const wz = this.texelToWorld(ty, this.originZ);
      const dz = wz - originZ;
      for (let tx = txMin; tx <= txMax; tx++) {
        const i4 = (ty * s + tx) * 4;
        if (this.data[i4 + 3] === 0) continue;

        const wx = this.texelToWorld(tx, this.originX);
        const dx = wx - originX;
        const along = dx * ndx + dz * ndz;
        if (along < -0.35) continue;

        const jitter = (hashTexel(tx, ty, 29) - 0.5) * 0.34;
        const maxLen = length * (1.0 + jitter * 0.55);
        if (along > maxLen) continue;

        const lateral = Math.abs(dx * perpX + dz * perpZ);
        const maxHalfW = (0.72 + Math.max(0, along) * tanHalf) * (1.0 + jitter);
        if (lateral >= maxHalfW) continue;

        const latT = 1.0 - lateral / maxHalfW;
        const tipT = along > maxLen * 0.72 ? 1.0 - (along - maxLen * 0.72) / (maxLen * 0.28) : 1.0;
        const edgeMask = Math.min(1, latT * 1.65) * Math.max(0, Math.min(1, tipT * 1.4));
        const smooth = edgeMask * edgeMask * (3.0 - 2.0 * edgeMask);

        const nextChar = clampByte(Math.round(clampedChar * smooth * 255));
        const nextHeat = clampByte(Math.round(clampedHeat * Math.min(1, smooth * 1.15) * 255));

        if (nextChar > this.data[i4]) {
          this.data[i4] = nextChar;
          modified = true;
        }
        if (nextHeat > this.data[i4 + 1]) {
          if (this.data[i4 + 1] === 0 && nextHeat > 0) {
            this.activeHeatCount++;
          }
          this.data[i4 + 1] = nextHeat;
          modified = true;
        }
      }
    }

    if (modified) {
      this.texture.needsUpdate = true;
    }
  }

  /**
   * Throttled (~14 Hz) heat cooling and strictly dampened organic wildfire creep into thick tall grass.
   * Immediately exits in O(1) when no cells are actively burning.
   */
  public update(dt: number, onGrassIgnite?: (wx: number, wz: number) => void): void {
    if (this.activeHeatCount <= 0) {
      this.tickAccum = 0;
      return;
    }

    const STEP = 1 / 14;
    this.tickAccum = Math.min(this.tickAccum + dt, STEP * 2);
    if (this.tickAccum < STEP) return;

    while (this.tickAccum >= STEP && this.activeHeatCount > 0) {
      this.tickAccum -= STEP;
      this.stepThermalTick(onGrassIgnite);
    }
  }

  private stepThermalTick(onGrassIgnite?: (wx: number, wz: number) => void): void {
    this.tickCounter++;
    const s = this.size;
    const total = s * s;
    const data = this.data;
    const scratch = this.spreadScratch;
    scratch.fill(0);

    for (let idx = 0; idx < total; idx++) {
      const i4 = idx * 4;
      const heat = data[i4 + 1];
      if (heat === 0) continue;

      if (heat > data[i4]) {
        data[i4] = heat;
      }

      if (heat > 140) {
        const tx = idx % s;
        const ty = (idx / s) | 0;

        const trySpread = (nx: number, ny: number) => {
          if (nx < 0 || nx >= s || ny < 0 || ny >= s) return;
          const nIdx = ny * s + nx;
          const n4 = nIdx * 4;
          const nFuel = data[n4 + 2];
          if (nFuel < 150) return;
          if (data[n4] >= 95) return;

          const fuelRatio = (nFuel - 140) / 115;
          const jitter = 0.80 + hashTexel(nx, ny, this.tickCounter) * 0.22;
          const nextHeat = Math.floor(heat * (0.50 + 0.24 * fuelRatio) * jitter);
          if (nextHeat > scratch[nIdx] && nextHeat > data[n4 + 1]) {
            scratch[nIdx] = nextHeat;
          }
        };

        trySpread(tx - 1, ty);
        trySpread(tx + 1, ty);
        trySpread(tx, ty - 1);
        trySpread(tx, ty + 1);
      }

      const decay = 5 + ((idx * 7 + this.tickCounter) & 3);
      data[i4 + 1] = heat > decay ? heat - decay : 0;
    }

    let nextActive = 0;
    let igniteCallbacksEmitted = 0;
    for (let idx = 0; idx < total; idx++) {
      const i4 = idx * 4;
      const spread = scratch[idx];
      if (spread > data[i4 + 1]) {
        const wasCool = data[i4 + 1] < 35;
        data[i4 + 1] = spread;
        const toastChar = Math.round(spread * 0.65);
        if (toastChar > data[i4]) {
          data[i4] = toastChar;
        }
        if (wasCool && spread >= 92 && igniteCallbacksEmitted < 2 && onGrassIgnite) {
          const tx = idx % s;
          const ty = (idx / s) | 0;
          onGrassIgnite(this.texelToWorld(tx, this.originX), this.texelToWorld(ty, this.originZ));
          igniteCallbacksEmitted++;
        }
      }
      if (data[i4 + 1] > 0) {
        nextActive++;
      }
    }

    this.activeHeatCount = nextActive;
    this.texture.needsUpdate = true;
  }

  /**
   * Restores fresh unburned meadow cleanly while preserving baked Channel B fuel & Channel A land mask.
   */
  public reset(): void {
    const data = this.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 0;
      data[i + 1] = 0;
    }
    this.activeHeatCount = 0;
    this.tickAccum = 0;
    this.tickCounter = 0;
    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.texture.dispose();
  }
}
