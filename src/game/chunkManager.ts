import { CameraMode, CHUNK_HALF, CHUNK_SIZE } from './types';
import { chunkKey, ResolvedChunkBlueprint, worldToChunkCoord } from './chunkGenerator';

export const STREAM_HYSTERESIS_MARGIN = 2.5;
export const STREAM_ACTIVE_RADIUS = 1; // legacy alias for 3x3 ISO radius
export const ISO_STREAM_RADIUS_CHUNKS = 1.45; // exact 3x3 = 9 chunks (dx² + dz² <= 2.1025)
export const LOD_NEAR_CHUNKS = 1.25;
export const LOD_MID_CHUNKS = 2.1;
export const GRASS_LOD_NEAR_CHUNKS = 1.0;
export const GRASS_LOD_MID_CHUNKS = 1.8;
export const CHUNK_GROUND_TEX_RES = 256;

export function computeGrassLodFactor(distWorld: number): number {
  if (distWorld < GRASS_LOD_NEAR_CHUNKS * CHUNK_SIZE) {
    return 1.0;
  }
  if (distWorld <= GRASS_LOD_MID_CHUNKS * CHUNK_SIZE) {
    return 0.4; // 60% instance reduction in Mid ring without reallocation
  }
  return 0.0; // Completely hidden in Far ring
}

export type ChunkLodBand = 0 | 1 | 2;

export interface ChunkCoord {
  cx: number;
  cz: number;
  key: string;
}

export interface ChunkDestructionState {
  /** Maps localId (e.g. 'b_0') -> remaining HP (0 = collapsed charred rubble). */
  buildingHp: Map<string, number>;
  destroyedPoles: Set<string>;
  destroyedFences: Set<string>;
  destroyedProps: Set<string>;
  trampledCrops: Set<number>;
  hitTrees: Set<string>;
  destroyedTrees: Set<string>;
}

export interface StreamUpdateResult {
  centerChanged: boolean;
  prevCenterCx: number;
  prevCenterCz: number;
  centerCx: number;
  centerCz: number;
  toUnload: string[];
  toLoadOne: ChunkCoord | null;
  toLoadBatch: ChunkCoord[];
}

export function isWithinChunkRadius(dx: number, dz: number, radiusChunks: number): boolean {
  return dx * dx + dz * dz <= radiusChunks * radiusChunks + 1e-6;
}

export function getCircularChunkCoords(
  centerCx: number,
  centerCz: number,
  radiusChunks: number,
): ChunkCoord[] {
  const maxStep = Math.ceil(radiusChunks);
  const result: ChunkCoord[] = [];
  for (let dz = -maxStep; dz <= maxStep; dz++) {
    for (let dx = -maxStep; dx <= maxStep; dx++) {
      if (!isWithinChunkRadius(dx, dz, radiusChunks)) continue;
      const ncx = centerCx + dx;
      const ncz = centerCz + dz;
      result.push({ cx: ncx, cz: ncz, key: chunkKey(ncx, ncz) });
    }
  }
  result.sort(
    (a, b) =>
      Math.hypot(a.cx - centerCx, a.cz - centerCz) - Math.hypot(b.cx - centerCx, b.cz - centerCz),
  );
  return result;
}

export function computeChunkLodBand(distWorld: number, cameraMode: CameraMode): ChunkLodBand {
  if (cameraMode === 'iso' || distWorld <= LOD_NEAR_CHUNKS * CHUNK_SIZE) {
    return 0;
  }
  if (distWorld <= LOD_MID_CHUNKS * CHUNK_SIZE) {
    return 1;
  }
  return 2;
}

export function computeTppFogBounds(chunkRadius: number): {
  activeWorldRadius: number;
  near: number;
  far: number;
  cameraFar: number;
} {
  const activeWorldRadius = chunkRadius * CHUNK_SIZE;
  const near = activeWorldRadius * 0.52;
  const far = activeWorldRadius * 0.9;
  const cameraFar = far + 18;
  return { activeWorldRadius, near, far, cameraFar };
}

function createEmptyDestructionState(): ChunkDestructionState {
  return {
    buildingHp: new Map(),
    destroyedPoles: new Set(),
    destroyedFences: new Set(),
    destroyedProps: new Set(),
    trampledCrops: new Set(),
    hitTrees: new Set(),
    destroyedTrees: new Set(),
  };
}

/**
 * Pure TypeScript circular streaming controller with hysteresis buffer, camera-forward
 * prioritized time-sliced loading queue, and lightweight destruction persistence keyed by `"cx,cz"`.
 *
 * Kept DOM/WebGL-free so Node unit tests exercise circular radii, hysteresis, and prioritization directly.
 */
export class ChunkStreamController {
  public worldSeed: number;
  public centerCx = 0;
  public centerCz = 0;

  private radiusChunks = ISO_STREAM_RADIUS_CHUNKS;
  private radiusDirty = false;
  private readonly loadedKeys = new Set<string>();
  private readonly pendingQueue: ChunkCoord[] = [];
  private readonly destructionMap = new Map<string, ChunkDestructionState>();

  constructor(worldSeed = 1337) {
    this.worldSeed = worldSeed >>> 0;
  }

  public getStreamingRadiusChunks(): number {
    return this.radiusChunks;
  }

  public setStreamingRadius(radiusChunks: number): void {
    const safe = Math.max(1.0, radiusChunks);
    if (Math.abs(safe - this.radiusChunks) > 1e-4) {
      this.radiusChunks = safe;
      this.radiusDirty = true;
    }
  }

  public getLoadedKeys(): ReadonlySet<string> {
    return this.loadedKeys;
  }

  public getPendingCount(): number {
    return this.pendingQueue.length;
  }

  public getDestructionState(key: string): ChunkDestructionState | undefined {
    return this.destructionMap.get(key);
  }

  private getOrCreateDestructionState(key: string): ChunkDestructionState {
    let state = this.destructionMap.get(key);
    if (!state) {
      state = createEmptyDestructionState();
      this.destructionMap.set(key, state);
    }
    return state;
  }

  public recordBuildingHp(key: string, localId: string, hp: number): void {
    this.getOrCreateDestructionState(key).buildingHp.set(localId, Math.max(0, hp));
  }

  public recordDestroyedPole(key: string, localId: string): void {
    this.getOrCreateDestructionState(key).destroyedPoles.add(localId);
  }

  public recordDestroyedFence(key: string, localId: string): void {
    this.getOrCreateDestructionState(key).destroyedFences.add(localId);
  }

  public recordDestroyedProp(key: string, localId: string): void {
    this.getOrCreateDestructionState(key).destroyedProps.add(localId);
  }

  public recordTrampledCrop(key: string, cropIdx: number): void {
    this.getOrCreateDestructionState(key).trampledCrops.add(cropIdx);
  }

  public recordHitTree(key: string, localId: string): void {
    this.getOrCreateDestructionState(key).hitTrees.add(localId);
  }

  public recordDestroyedTree(key: string, localId: string): void {
    this.getOrCreateDestructionState(key).destroyedTrees.add(localId);
  }

  /**
   * Returns all chunk coordinates inside the active circular streaming radius centered at `(cx, cz)`,
   * sorted nearest-first so the player's spawn chunk is always ready immediately.
   */
  public initImmediate(cx = 0, cz = 0): ChunkCoord[] {
    this.centerCx = cx;
    this.centerCz = cz;
    this.radiusDirty = false;
    this.loadedKeys.clear();
    this.pendingQueue.length = 0;

    const result = getCircularChunkCoords(cx, cz, this.radiusChunks);
    for (const c of result) {
      this.loadedKeys.add(c.key);
    }
    return result;
  }

  /**
   * Evaluates player focus against the hysteresis buffer, reconciles the circular streaming radius,
   * prioritizes frontier chunks in front of the camera look direction, and pops up to
   * `maxLoadsPerFrame` chunks per frame.
   */
  public updateFocus(
    playerX: number,
    playerZ: number,
    lookDirX = 0,
    lookDirZ = 0,
    maxLoadsPerFrame = 1,
  ): StreamUpdateResult {
    const prevCenterCx = this.centerCx;
    const prevCenterCz = this.centerCz;

    const curCenterX = this.centerCx * CHUNK_SIZE;
    const curCenterZ = this.centerCz * CHUNK_SIZE;
    let nextCx = this.centerCx;
    let nextCz = this.centerCz;

    const threshold = CHUNK_HALF + STREAM_HYSTERESIS_MARGIN;
    if (Math.abs(playerX - curCenterX) > CHUNK_SIZE) {
      nextCx = worldToChunkCoord(playerX);
    } else if (playerX > curCenterX + threshold) {
      nextCx = this.centerCx + 1;
    } else if (playerX < curCenterX - threshold) {
      nextCx = this.centerCx - 1;
    }

    if (Math.abs(playerZ - curCenterZ) > CHUNK_SIZE) {
      nextCz = worldToChunkCoord(playerZ);
    } else if (playerZ > curCenterZ + threshold) {
      nextCz = this.centerCz + 1;
    } else if (playerZ < curCenterZ - threshold) {
      nextCz = this.centerCz - 1;
    }

    const centerChanged = nextCx !== prevCenterCx || nextCz !== prevCenterCz;
    const toUnload: string[] = [];

    if (centerChanged || this.radiusDirty) {
      this.centerCx = nextCx;
      this.centerCz = nextCz;
      this.radiusDirty = false;

      // Unload chunks outside the circular streaming radius
      for (const key of this.loadedKeys) {
        const comma = key.indexOf(',');
        const kx = parseInt(key.slice(0, comma), 10);
        const kz = parseInt(key.slice(comma + 1), 10);
        if (!isWithinChunkRadius(kx - nextCx, kz - nextCz, this.radiusChunks)) {
          toUnload.push(key);
        }
      }
      for (const key of toUnload) {
        this.loadedKeys.delete(key);
      }

      // Drop stale pending queue entries outside the circular radius
      for (let i = this.pendingQueue.length - 1; i >= 0; i--) {
        const item = this.pendingQueue[i];
        if (!isWithinChunkRadius(item.cx - nextCx, item.cz - nextCz, this.radiusChunks)) {
          this.pendingQueue.splice(i, 1);
        }
      }

      // Enqueue any missing chunk inside the circular radius
      const desired = getCircularChunkCoords(nextCx, nextCz, this.radiusChunks);
      for (const coord of desired) {
        if (this.loadedKeys.has(coord.key)) continue;
        if (this.pendingQueue.some((q) => q.key === coord.key)) continue;
        this.pendingQueue.push(coord);
      }
    }

    // Prioritize chunks directly in front of the camera/look direction so forward travel stays populated
    if (this.pendingQueue.length > 1) {
      const lookLen = Math.hypot(lookDirX, lookDirZ);
      const hasLook = lookLen > 0.01;
      const ndx = hasLook ? lookDirX / lookLen : 0;
      const ndz = hasLook ? lookDirZ / lookLen : 0;
      this.pendingQueue.sort((a, b) => {
        const adx = a.cx * CHUNK_SIZE - playerX;
        const adz = a.cz * CHUNK_SIZE - playerZ;
        const aDist = Math.hypot(adx, adz);
        const aDot = hasLook ? (adx * ndx + adz * ndz) / Math.max(1, aDist) : 0;
        const aScore = aDist - aDot * CHUNK_SIZE * 1.45;

        const bdx = b.cx * CHUNK_SIZE - playerX;
        const bdz = b.cz * CHUNK_SIZE - playerZ;
        const bDist = Math.hypot(bdx, bdz);
        const bDot = hasLook ? (bdx * ndx + bdz * ndz) / Math.max(1, bDist) : 0;
        const bScore = bDist - bDot * CHUNK_SIZE * 1.45;
        return aScore - bScore;
      });
    }

    // Time-sliced streaming: instantiate up to `maxLoadsPerFrame` chunks per frame
    const loadLimit = Math.max(1, maxLoadsPerFrame | 0);
    const toLoadBatch: ChunkCoord[] = [];
    while (this.pendingQueue.length > 0 && toLoadBatch.length < loadLimit) {
      const next = this.pendingQueue.shift()!;
      this.loadedKeys.add(next.key);
      toLoadBatch.push(next);
    }

    return {
      centerChanged,
      prevCenterCx,
      prevCenterCz,
      centerCx: this.centerCx,
      centerCz: this.centerCz,
      toUnload,
      toLoadOne: toLoadBatch[0] ?? null,
      toLoadBatch,
    };
  }

  public reset(newSeed?: number): void {
    this.loadedKeys.clear();
    this.pendingQueue.length = 0;
    this.destructionMap.clear();
    this.centerCx = 0;
    this.centerCz = 0;
    this.radiusDirty = false;
    if (newSeed !== undefined) {
      this.worldSeed = newSeed >>> 0;
    } else {
      this.worldSeed = (Math.imul(this.worldSeed + 1, 1664525) + 1013904223) >>> 0;
    }
  }
}

function worldHash(ix: number, iz: number, salt: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Paints a crisp 256x256 cozy golden-afternoon pixel-art ground texture directly into a
 * reused chunk `HTMLCanvasElement` (zero allocation per streamed chunk!).
 * Uses world-coordinate integer hashing so grass patches flow seamlessly across chunk borders.
 */
export function paintChunkGroundCanvas(
  canvas: HTMLCanvasElement,
  bp: ResolvedChunkBlueprint,
): void {
  const size = canvas.width;
  const ctx = canvas.getContext('2d')!;

  const minX = bp.centerX - CHUNK_HALF;
  const minZ = bp.centerZ - CHUNK_HALF;
  const toPxX = (wx: number) => ((wx - minX) / CHUNK_SIZE) * size;
  const toPxZ = (wz: number) => ((wz - minZ) / CHUNK_SIZE) * size;
  const scalePx = (len: number) => (len / CHUNK_SIZE) * size;

  // 1. Base sunlit pastel meadow grass
  ctx.fillStyle = '#74a341';
  ctx.fillRect(0, 0, size, size);

  // Seamless world-space coarse meadow dapple tiles (4x4 world units, deterministic across borders)
  const grassTones = ['#82b24a', '#699738', '#8ebe54', '#5f8b32', '#78a844', '#94c45a'];
  const tileWorld = 4;
  const wx0 = Math.floor(minX / tileWorld) * tileWorld;
  const wz0 = Math.floor(minZ / tileWorld) * tileWorld;
  for (let wz = wz0; wz <= minZ + CHUNK_SIZE + tileWorld; wz += tileWorld) {
    for (let wx = wx0; wx <= minX + CHUNK_SIZE + tileWorld; wx += tileWorld) {
      const ix = Math.round(wx / tileWorld);
      const iz = Math.round(wz / tileWorld);
      const h = worldHash(ix, iz, 3);
      if (h > 0.35) {
        ctx.fillStyle = grassTones[Math.floor(worldHash(ix, iz, 7) * grassTones.length)];
        const ox = (worldHash(ix, iz, 11) - 0.5) * 1.4;
        const oz = (worldHash(ix, iz, 13) - 0.5) * 1.4;
        const tw = 2.6 + worldHash(ix, iz, 17) * 2.8;
        const th = 2.4 + worldHash(ix, iz, 19) * 2.6;
        ctx.fillRect(Math.floor(toPxX(wx + ox)), Math.floor(toPxZ(wz + oz)), Math.ceil(scalePx(tw)), Math.ceil(scalePx(th)));
      }
    }
  }

  // Crisp pixel grass blade dither specks (chunk-deterministic)
  const speckColors = ['#9cc95e', '#527c28', '#a8d367', '#4a7223', '#8cb950'];
  const seedBase = (Math.imul(bp.cx, 73856093) ^ Math.imul(bp.cz, 19349663) ^ bp.worldSeed) >>> 0;
  let prng = seedBase;
  const rand = () => {
    prng = (Math.imul(prng, 1664525) + 1013904223) >>> 0;
    return prng / 4294967296;
  };
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = speckColors[Math.floor(rand() * speckColors.length)];
    const px = Math.floor(rand() * (size / 2)) * 2;
    const py = Math.floor(rand() * (size / 2)) * 2;
    ctx.fillRect(px, py, 2, 2);
  }

  // 2. Ponds (sandy outer rim + deep aqua basin)
  for (const pond of bp.ponds) {
    ctx.save();
    ctx.translate(toPxX(pond.x), toPxZ(pond.z));
    ctx.fillStyle = '#d4bc88';
    ctx.beginPath();
    ctx.ellipse(0, 0, scalePx(pond.rx + 1.05), scalePx(pond.rz + 1.05), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#62b3ba';
    ctx.beginPath();
    ctx.ellipse(0, 0, scalePx(pond.rx * 0.96), scalePx(pond.rz * 0.96), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 3. Dirt roads & crossroads plazas (layered verge -> bed -> subtle twin wheel ruts)
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  const strokeRoadLayer = (widthAdd: number, color: string) => {
    ctx.strokeStyle = color;
    for (const road of bp.roads) {
      if (road.pts.length < 2) continue;
      ctx.lineWidth = scalePx(road.halfW * 2 + widthAdd);
      ctx.beginPath();
      ctx.moveTo(toPxX(road.pts[0][0]), toPxZ(road.pts[0][1]));
      for (let i = 1; i < road.pts.length; i++) {
        ctx.lineTo(toPxX(road.pts[i][0]), toPxZ(road.pts[i][1]));
      }
      ctx.stroke();
    }
  };
  strokeRoadLayer(0.9, '#b8945e');
  strokeRoadLayer(0.0, '#d5af75');
  strokeRoadLayer(-2.2, '#c89f63');

  for (const pl of bp.plazas) {
    ctx.save();
    ctx.translate(toPxX(pl.x), toPxZ(pl.z));
    ctx.fillStyle = '#b8945e';
    ctx.beginPath();
    ctx.ellipse(0, 0, scalePx(pl.rx + 0.5), scalePx(pl.rz + 0.5), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d5af75';
    ctx.beginPath();
    ctx.ellipse(0, 0, scalePx(pl.rx), scalePx(pl.rz), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Subtle dirt wheel-rut highlights along straight road centers
  strokeRoadLayer(-3.6, '#d9b882');

  // 4. Subtle worn dirt/gravel pads under buildings
  for (const b of bp.buildings) {
    ctx.fillStyle = '#a89066';
    const px = toPxX(b.x - b.halfW - 0.35);
    const pz = toPxZ(b.z - b.halfD - 0.35);
    ctx.fillRect(px, pz, scalePx(b.halfW * 2 + 0.7), scalePx(b.halfD * 2 + 0.7));
    ctx.fillStyle = '#bca276';
    ctx.fillRect(
      toPxX(b.x - b.halfW),
      toPxZ(b.z - b.halfD),
      scalePx(b.halfW * 2),
      scalePx(b.halfD * 2),
    );
  }

  // 5. Neat tilled crop furrow strips
  for (const bed of bp.cropBeds) {
    const px = toPxX(bed.x - bed.w * 0.5 - 0.35);
    const pz = toPxZ(bed.z - bed.d * 0.5 - 0.35);
    const pw = scalePx(bed.w + 0.7);
    const ph = scalePx(bed.d + 0.7);
    ctx.fillStyle = '#5f4326';
    ctx.fillRect(px, pz, pw, ph);
    ctx.fillStyle = '#7e5a36';
    const furrowCount = Math.max(4, bed.rows);
    const step = ph / furrowCount;
    for (let r = 0; r < furrowCount; r++) {
      ctx.fillRect(px + 2, pz + r * step + 1, pw - 4, Math.max(2, step * 0.58));
    }
  }

  // 6. Flowerbed soil strips
  for (const fb of bp.flowerBeds) {
    ctx.fillStyle = '#5c4128';
    ctx.fillRect(
      toPxX(fb.x - fb.w * 0.5 - 0.15),
      toPxZ(fb.z - fb.d * 0.5 - 0.15),
      scalePx(fb.w + 0.3),
      scalePx(fb.d + 0.3),
    );
    ctx.fillStyle = '#6f8e3d';
    ctx.fillRect(
      toPxX(fb.x - fb.w * 0.5),
      toPxZ(fb.z - fb.d * 0.5),
      scalePx(fb.w),
      scalePx(fb.d),
    );
  }
}
