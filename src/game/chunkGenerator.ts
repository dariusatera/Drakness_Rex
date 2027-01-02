import { CHUNK_HALF, CHUNK_SIZE } from './types';
import { BurnFuelSample } from './burnMask';
import {
  BUILDING_FOOTPRINTS,
  BuildingKind,
  CHUNK_TEMPLATES,
  ChunkArchetype,
  ChunkSockets,
  ChunkTemplateDef,
  CropKind,
  EdgeSocket,
  PropKind,
} from './chunkTemplates';

export type RotationSteps = 0 | 1 | 2 | 3;

export interface ResolvedRoad {
  pts: Array<[number, number]>;
  halfW: number;
}

export interface ResolvedPlaza {
  x: number;
  z: number;
  rx: number;
  rz: number;
}

export interface ResolvedBuilding {
  localId: string;
  id: string;
  kind: BuildingKind;
  tier: 2 | 3;
  height: number;
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  yaw: number;
}

export interface ResolvedCropBed {
  kind: CropKind;
  x: number;
  z: number;
  w: number;
  d: number;
  cols: number;
  rows: number;
}

export interface ResolvedPond {
  x: number;
  z: number;
  rx: number;
  rz: number;
}

export interface ResolvedFenceRun {
  kind: 'wood' | 'stone';
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  count: number;
}

export interface ResolvedPole {
  localIdx: number;
  localId: string;
  id: string;
  x: number;
  z: number;
  yaw: number;
  transformer?: boolean;
}

export interface ResolvedTree {
  localId: string;
  id: string;
  x: number;
  z: number;
  scale: number;
  fruit?: 'apple' | 'peach';
}

export interface ResolvedProp {
  localId: string;
  id: string;
  kind: PropKind;
  x: number;
  z: number;
  yaw: number;
}

export interface ResolvedFlowerBed {
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface ResolvedChunkBlueprint {
  worldSeed: number;
  cx: number;
  cz: number;
  key: string;
  centerX: number;
  centerZ: number;
  templateId: string;
  archetype: ChunkArchetype;
  rotSteps: RotationSteps;
  sockets: ChunkSockets;
  roads: ResolvedRoad[];
  plazas: ResolvedPlaza[];
  buildings: ResolvedBuilding[];
  cropBeds: ResolvedCropBed[];
  ponds: ResolvedPond[];
  fences: ResolvedFenceRun[];
  poles: ResolvedPole[];
  spans: Array<[number, number]>;
  trees: ResolvedTree[];
  props: ResolvedProp[];
  flowerBeds: ResolvedFlowerBed[];
}

export function worldToChunkCoord(v: number): number {
  return Math.floor((v + CHUNK_HALF) / CHUNK_SIZE);
}

export function worldToChunk(x: number, z: number): { cx: number; cz: number } {
  return {
    cx: worldToChunkCoord(x),
    cz: worldToChunkCoord(z),
  };
}

export function chunkCenter(cx: number, cz: number): { x: number; z: number } {
  return {
    x: cx * CHUNK_SIZE,
    z: cz * CHUNK_SIZE,
  };
}

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

function hashInt(seed: number, a: number, b: number, c: number): number {
  let h = seed | 0;
  h = Math.imul(h ^ (a | 0), 0x27d4eb2d);
  h = Math.imul(h ^ (b | 0), 0x165667b1);
  h = Math.imul(h ^ (c | 0), 0x85ebca6b);
  h ^= h >>> 15;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic shared-edge socket resolver.
 * Horizontal edges ('H', ex, ez) sit along the NORTH border of chunk (ex, ez) (shared with S of (ex, ez-1)).
 * Vertical edges ('V', ex, ez) sit along the WEST border of chunk (ex, ez) (shared with E of (ex-1, ez)).
 */
export function getEdgeSocket(
  worldSeed: number,
  orientation: 'H' | 'V',
  ex: number,
  ez: number,
): EdgeSocket {
  // Always guarantee crisp 4-way starter exits around chunk (0, 0)
  if (
    (orientation === 'H' && ex === 0 && (ez === 0 || ez === 1)) ||
    (orientation === 'V' && ez === 0 && (ex === 0 || ex === 1))
  ) {
    return 'road';
  }
  const r = hashInt(worldSeed, orientation === 'H' ? 1 : 2, ex, ez);
  return r < 0.56 ? 'road' : 'meadow';
}

export function getChunkSockets(worldSeed: number, cx: number, cz: number): ChunkSockets {
  return {
    N: getEdgeSocket(worldSeed, 'H', cx, cz),
    S: getEdgeSocket(worldSeed, 'H', cx, cz + 1),
    W: getEdgeSocket(worldSeed, 'V', cx, cz),
    E: getEdgeSocket(worldSeed, 'V', cx + 1, cz),
  };
}

/**
 * Clockwise 90° rotation in top-down XZ plane (N -> E -> S -> W).
 * - rotSteps 0: (x, z)
 * - rotSteps 1: (-z, x)
 * - rotSteps 2: (-x, -z)
 * - rotSteps 3: (z, -x)
 */
export function rotateLocalPoint(
  lx: number,
  lz: number,
  rotSteps: RotationSteps,
): { x: number; z: number } {
  switch (rotSteps) {
    case 1:
      return { x: -lz, z: lx };
    case 2:
      return { x: -lx, z: -lz };
    case 3:
      return { x: lz, z: -lx };
    default:
      return { x: lx, z: lz };
  }
}

export function rotateSockets(s: ChunkSockets, rotSteps: RotationSteps): ChunkSockets {
  switch (rotSteps) {
    case 1:
      return { N: s.W, E: s.N, S: s.E, W: s.S };
    case 2:
      return { N: s.S, E: s.W, S: s.N, W: s.E };
    case 3:
      return { N: s.E, E: s.S, S: s.W, W: s.N };
    default:
      return { N: s.N, E: s.E, S: s.S, W: s.W };
  }
}

function socketsEqual(a: ChunkSockets, b: ChunkSockets): boolean {
  return a.N === b.N && a.E === b.E && a.S === b.S && a.W === b.W;
}

function distToSegSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq)) : 0;
  const cx = ax + dx * t;
  const cz = az + dz * t;
  return (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
}

export function distToPolyline(
  px: number,
  pz: number,
  pts: ReadonlyArray<[number, number]>,
): number {
  let minSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const dSq = distToSegSq(px, pz, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

/**
 * Instantiates a specific template + rotation directly at chunk `(cx, cz)`.
 * Exported so unit tests can exhaustively verify every template across all 4 rotations!
 */
export function instantiateTemplateAtChunk(
  template: ChunkTemplateDef,
  rotSteps: RotationSteps,
  worldSeed: number,
  cx: number,
  cz: number,
  applyOrganicVariation = true,
): ResolvedChunkBlueprint {
  const { x: centerX, z: centerZ } = chunkCenter(cx, cz);
  const key = chunkKey(cx, cz);
  const swapXZ = rotSteps % 2 === 1;
  const yawDelta = -rotSteps * (Math.PI / 2);

  const chunkSeed =
    (Math.imul(worldSeed ^ 0x9e3779b9, 0x85ebca6b) +
      Math.imul(cx | 0, 374761393) +
      Math.imul(cz | 0, 668265263)) >>>
    0;
  const rand = mulberry32(chunkSeed);

  const xform = (lx: number, lz: number): { x: number; z: number } => {
    const r = rotateLocalPoint(lx, lz, rotSteps);
    return { x: centerX + r.x, z: centerZ + r.z };
  };

  const roads: ResolvedRoad[] = template.roads.map((road) => ({
    halfW: road.halfW,
    pts: road.pts.map(([lx, lz]) => {
      const p = xform(lx, lz);
      return [p.x, p.z] as [number, number];
    }),
  }));

  const plazas: ResolvedPlaza[] = template.plazas.map((pl) => {
    const p = xform(pl.x, pl.z);
    return {
      x: p.x,
      z: p.z,
      rx: swapXZ ? pl.rz : pl.rx,
      rz: swapXZ ? pl.rx : pl.rz,
    };
  });

  const buildings: ResolvedBuilding[] = template.buildings.map((b, idx) => {
    const fp = BUILDING_FOOTPRINTS[b.kind];
    const p = xform(b.x, b.z);
    const localId = `b_${idx}`;
    return {
      localId,
      id: `c:${key}:${localId}`,
      kind: b.kind,
      tier: fp.tier,
      height: fp.height,
      x: p.x,
      z: p.z,
      halfW: swapXZ ? fp.halfD : fp.halfW,
      halfD: swapXZ ? fp.halfW : fp.halfD,
      yaw: (b.yaw ?? 0) + yawDelta,
    };
  });

  const cropPool: CropKind[] = ['rice', 'wheat', 'corn', 'cabbage'];
  const cropBeds: ResolvedCropBed[] = template.cropBeds.map((bed) => {
    const p = xform(bed.x, bed.z);
    const kind =
      applyOrganicVariation && bed.allowVary && rand() < 0.45
        ? cropPool[Math.floor(rand() * cropPool.length)]
        : bed.kind;
    return {
      kind,
      x: p.x,
      z: p.z,
      w: swapXZ ? bed.d : bed.w,
      d: swapXZ ? bed.w : bed.d,
      cols: swapXZ ? bed.rows : bed.cols,
      rows: swapXZ ? bed.cols : bed.rows,
    };
  });

  const ponds: ResolvedPond[] = template.ponds.map((pond) => {
    const p = xform(pond.x, pond.z);
    return {
      x: p.x,
      z: p.z,
      rx: swapXZ ? pond.rz : pond.rx,
      rz: swapXZ ? pond.rx : pond.rz,
    };
  });

  const fences: ResolvedFenceRun[] = template.fences.map((f) => {
    const a = xform(f.x1, f.z1);
    const b = xform(f.x2, f.z2);
    return {
      kind: f.kind,
      x1: a.x,
      z1: a.z,
      x2: b.x,
      z2: b.z,
      count: f.count,
    };
  });

  const poles: ResolvedPole[] = template.poles.map((pole) => {
    const p = xform(pole.x, pole.z);
    const localId = `p_${pole.localIdx}`;
    return {
      localIdx: pole.localIdx,
      localId,
      id: `c:${key}:${localId}`,
      x: p.x,
      z: p.z,
      yaw: pole.yaw + yawDelta,
      transformer: pole.transformer,
    };
  });

  const trees: ResolvedTree[] = template.trees.map((t, idx) => {
    const p = xform(t.x, t.z);
    const localId = `t_${idx}`;
    const fruit =
      applyOrganicVariation && rand() < 0.25
        ? rand() < 0.5
          ? 'apple'
          : 'peach'
        : t.fruit;
    const scaleJitter = applyOrganicVariation ? 0.94 + rand() * 0.14 : 1.0;
    return {
      localId,
      id: `c:${key}:${localId}`,
      x: p.x,
      z: p.z,
      scale: t.scale * scaleJitter,
      fruit,
    };
  });

  const props: ResolvedProp[] = template.props.map((pr, idx) => {
    const p = xform(pr.x, pr.z);
    const localId = `pr_${idx}`;
    return {
      localId,
      id: `c:${key}:${localId}`,
      kind: pr.kind,
      x: p.x,
      z: p.z,
      yaw: (pr.yaw ?? (idx * 0.65) % (Math.PI * 2)) + yawDelta,
    };
  });

  const flowerBeds: ResolvedFlowerBed[] = template.flowerBeds.map((fb) => {
    const p = xform(fb.x, fb.z);
    return {
      x: p.x,
      z: p.z,
      w: swapXZ ? fb.d : fb.w,
      d: swapXZ ? fb.w : fb.d,
    };
  });

  const bp: ResolvedChunkBlueprint = {
    worldSeed,
    cx,
    cz,
    key,
    centerX,
    centerZ,
    templateId: template.id,
    archetype: template.archetype,
    rotSteps,
    sockets: rotateSockets(template.sockets, rotSteps),
    roads,
    plazas,
    buildings,
    cropBeds,
    ponds,
    fences,
    poles,
    spans: template.spans.map(([a, b]) => [a, b]),
    trees,
    props,
    flowerBeds,
  };

  // Subtle seeded organic prop accents inside safe non-overlapping zones
  if (applyOrganicVariation && template.accentZones.length > 0) {
    const targetAccents = 2 + Math.floor(rand() * 3);
    for (let attempt = 0; attempt < targetAccents * 4 && props.length < template.props.length + targetAccents; attempt++) {
      const zone = template.accentZones[Math.floor(rand() * template.accentZones.length)];
      const lx = zone.minX + rand() * (zone.maxX - zone.minX);
      const lz = zone.minZ + rand() * (zone.maxZ - zone.minZ);
      const p = xform(lx, lz);
      if (!isSpotClearForProp(bp, p.x, p.z, 1.35)) continue;
      const kind = zone.kinds[Math.floor(rand() * zone.kinds.length)];
      const localId = `pr_${props.length}`;
      props.push({
        localId,
        id: `c:${key}:${localId}`,
        kind,
        x: p.x,
        z: p.z,
        yaw: rand() * Math.PI * 2,
      });
    }
  }

  return bp;
}

function isSpotClearForProp(
  bp: ResolvedChunkBlueprint,
  wx: number,
  wz: number,
  clearance: number,
): boolean {
  if (Math.abs(wx - bp.centerX) > CHUNK_HALF - 1.6 || Math.abs(wz - bp.centerZ) > CHUNK_HALF - 1.6) {
    return false;
  }
  for (const road of bp.roads) {
    if (distToPolyline(wx, wz, road.pts) < road.halfW + clearance) return false;
  }
  for (const pl of bp.plazas) {
    if (Math.hypot((wx - pl.x) / (pl.rx + clearance * 0.5), (wz - pl.z) / (pl.rz + clearance * 0.5)) < 1.0) {
      return false;
    }
  }
  for (const b of bp.buildings) {
    if (Math.abs(wx - b.x) < b.halfW + clearance + 0.4 && Math.abs(wz - b.z) < b.halfD + clearance + 0.4) {
      return false;
    }
  }
  for (const bed of bp.cropBeds) {
    if (Math.abs(wx - bed.x) < bed.w * 0.5 + clearance && Math.abs(wz - bed.z) < bed.d * 0.5 + clearance) {
      return false;
    }
  }
  for (const pond of bp.ponds) {
    if (Math.hypot((wx - pond.x) / (pond.rx + clearance), (wz - pond.z) / (pond.rz + clearance)) < 1.0) {
      return false;
    }
  }
  for (const t of bp.trees) {
    if (Math.hypot(wx - t.x, wz - t.z) < 2.2) return false;
  }
  for (const pr of bp.props) {
    if (Math.hypot(wx - pr.x, wz - pr.z) < 1.9) return false;
  }
  for (const pole of bp.poles) {
    if (Math.hypot(wx - pole.x, wz - pole.z) < 1.6) return false;
  }
  return true;
}

/**
 * Generates the deterministic set-piece blueprint for chunk `(cx, cz)` using `worldSeed`.
 * Guarantees exact road socket alignment across all neighboring chunks and smooth distance progression.
 */
export function generateChunkBlueprint(
  worldSeed: number,
  cx: number,
  cz: number,
): ResolvedChunkBlueprint {
  if (cx === 0 && cz === 0) {
    const starter = CHUNK_TEMPLATES[0]; // starter_homestead
    return instantiateTemplateAtChunk(starter, 0, worldSeed, 0, 0, true);
  }

  const targetSockets = getChunkSockets(worldSeed, cx, cz);
  const manhattanDist = Math.abs(cx) + Math.abs(cz);
  const useOuter = manhattanDist >= 2;

  const candidates: Array<{ template: ChunkTemplateDef; rotSteps: RotationSteps; weight: number }> = [];
  let totalWeight = 0;

  for (const template of CHUNK_TEMPLATES) {
    const weight = useOuter ? template.outerWeight : template.innerWeight;
    if (weight <= 0) continue;
    for (let r = 0; r < 4; r++) {
      const rotSteps = r as RotationSteps;
      const rotated = rotateSockets(template.sockets, rotSteps);
      if (socketsEqual(rotated, targetSockets)) {
        candidates.push({ template, rotSteps, weight });
        totalWeight += weight;
      }
    }
  }

  // Fallback safeguard (unreachable when all 6 equivalence classes are authored)
  if (candidates.length === 0) {
    return instantiateTemplateAtChunk(CHUNK_TEMPLATES[0], 0, worldSeed, cx, cz, true);
  }

  const pickRoll = hashInt(worldSeed ^ 0x517cc1b7, cx, cz, 99) * totalWeight;
  let accum = 0;
  let chosen = candidates[candidates.length - 1];
  for (const c of candidates) {
    accum += c.weight;
    if (pickRoll <= accum) {
      chosen = c;
      break;
    }
  }

  return instantiateTemplateAtChunk(chosen.template, chosen.rotSteps, worldSeed, cx, cz, true);
}

/**
 * Deterministic world-space 2D FBM helpers used by chunk grass placement & fuel baking
 * so meadow patches flow organically across chunk boundaries!
 */
function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function noise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function worldDensityFbm(x: number, z: number): number {
  return (
    noise2D(x * 0.078, z * 0.078) * 0.62 +
    noise2D(x * 0.19 + 19.4, z * 0.19 - 11.2) * 0.28 +
    noise2D(x * 0.42 - 7.7, z * 0.42 + 23.1) * 0.1
  );
}

export function worldHeightFbm(x: number, z: number): number {
  return (
    noise2D(x * 0.095 + 73.1, z * 0.095 - 41.7) * 0.65 +
    noise2D(x * 0.24 - 31.8, z * 0.24 + 58.3) * 0.35
  );
}

export interface TerrainMaskSample {
  blocked: boolean;
  isPond: boolean;
  isRoad: boolean;
  isCrop: boolean;
  cropKind?: CropKind;
  roadTransition: number;
  wildEdge: number;
}

export function sampleChunkTerrainMask(
  bp: ResolvedChunkBlueprint,
  wx: number,
  wz: number,
): TerrainMaskSample {
  let wildEdge = 0;

  // 1. Ponds & sandy shores
  for (const pond of bp.ponds) {
    const pondNorm = Math.hypot((wx - pond.x) / (pond.rx + 1.1), (wz - pond.z) / (pond.rz + 1.1));
    if (pondNorm < 1.0) {
      return {
        blocked: true,
        isPond: pondNorm < 0.9,
        isRoad: false,
        isCrop: false,
        roadTransition: 0,
        wildEdge: 0,
      };
    }
    if (pondNorm < 1.42) {
      wildEdge = Math.max(wildEdge, (1.42 - pondNorm) / 0.42);
    }
  }

  // 2. Plazas & roads
  let minRoadMargin = 99;
  for (const pl of bp.plazas) {
    const norm = Math.hypot((wx - pl.x) / pl.rx, (wz - pl.z) / pl.rz);
    if (norm < 1.0) {
      return {
        blocked: true,
        isPond: false,
        isRoad: true,
        isCrop: false,
        roadTransition: 0,
        wildEdge: 0,
      };
    }
    if (norm < 1.32) {
      minRoadMargin = Math.min(minRoadMargin, (norm - 1.0) * 6.0);
    }
  }

  for (const road of bp.roads) {
    const d = distToPolyline(wx, wz, road.pts) - (road.halfW + 0.35);
    if (d < 0) {
      return {
        blocked: true,
        isPond: false,
        isRoad: true,
        isCrop: false,
        roadTransition: 0,
        wildEdge: 0,
      };
    }
    if (d < minRoadMargin) minRoadMargin = d;
  }

  // 3. Crop beds & flower beds
  for (const bed of bp.cropBeds) {
    const dx = Math.abs(wx - bed.x) - (bed.w * 0.5 + 0.45);
    const dz = Math.abs(wz - bed.z) - (bed.d * 0.5 + 0.45);
    if (dx < 0 && dz < 0) {
      return {
        blocked: true,
        isPond: false,
        isRoad: false,
        isCrop: true,
        cropKind: bed.kind,
        roadTransition: 0,
        wildEdge: 0,
      };
    }
    if (dx < 2.0 && dz < 2.0) {
      const edgeD = Math.max(0, Math.max(dx, dz));
      wildEdge = Math.max(wildEdge, (1.0 - edgeD / 2.0) * 0.85);
    }
  }

  for (const fb of bp.flowerBeds) {
    if (Math.abs(wx - fb.x) < fb.w * 0.5 + 0.25 && Math.abs(wz - fb.z) < fb.d * 0.5 + 0.25) {
      return {
        blocked: true,
        isPond: false,
        isRoad: false,
        isCrop: false,
        roadTransition: 0,
        wildEdge: 0,
      };
    }
  }

  // 4. Intact building foundation pads
  for (const b of bp.buildings) {
    const dx = Math.abs(wx - b.x) - (b.halfW + 0.55);
    const dz = Math.abs(wz - b.z) - (b.halfD + 0.55);
    if (dx < 0 && dz < 0) {
      return {
        blocked: true,
        isPond: false,
        isRoad: false,
        isCrop: false,
        roadTransition: 0,
        wildEdge: 0,
      };
    }
    if (dx < 1.8 && dz < 1.8) {
      const edgeD = Math.max(0, Math.max(dx, dz));
      wildEdge = Math.max(wildEdge, (1.0 - edgeD / 1.8) * 0.92);
    }
  }

  const roadTransition = minRoadMargin < 2.2 ? Math.max(0, 1.0 - minRoadMargin / 2.2) : 0;
  return {
    blocked: false,
    isPond: false,
    isRoad: false,
    isCrop: false,
    roadTransition,
    wildEdge,
  };
}

export function sampleChunkFuel(
  bp: ResolvedChunkBlueprint,
  wx: number,
  wz: number,
): BurnFuelSample {
  const mask = sampleChunkTerrainMask(bp, wx, wz);
  if (mask.isPond) {
    return { fuel: 0, isWater: true, isPaved: false };
  }
  if (mask.isCrop) {
    return {
      fuel: mask.cropKind === 'cabbage' ? 0.48 : 0.78,
      isWater: false,
      isPaved: false,
    };
  }
  if (mask.blocked) {
    return { fuel: 0, isWater: false, isPaved: false };
  }
  const dField = worldDensityFbm(wx, wz);
  const hField = worldHeightFbm(wx, wz);
  const wildScore = Math.max(
    0,
    Math.min(1, dField * 0.52 + hField * 0.34 + mask.wildEdge * 0.5 - mask.roadTransition * 0.44),
  );
  const fuel = Math.max(0.18, Math.min(1.0, 0.2 + wildScore * 0.84));
  return { fuel, isWater: false, isPaved: false };
}

/**
 * Automated strict neatness validator used by unit tests to guarantee:
 * - Zero overlapping buildings
 * - Zero buildings/trees/poles/props spawning on roads or ponds
 * - All entities safely contained inside CHUNK_SIZE = 36
 */
export function validateChunkBlueprint(bp: ResolvedChunkBlueprint): string[] {
  const issues: string[] = [];
  const prefix = `[${bp.templateId} rot=${bp.rotSteps} (${bp.cx},${bp.cz})]`;
  const minX = bp.centerX - CHUNK_HALF;
  const maxX = bp.centerX + CHUNK_HALF;
  const minZ = bp.centerZ - CHUNK_HALF;
  const maxZ = bp.centerZ + CHUNK_HALF;

  // 1. Building bounds & pairwise overlaps & road/pond clearances
  for (let i = 0; i < bp.buildings.length; i++) {
    const a = bp.buildings[i];
    if (a.x - a.halfW < minX + 0.1 || a.x + a.halfW > maxX - 0.1 || a.z - a.halfD < minZ + 0.1 || a.z + a.halfD > maxZ - 0.1) {
      issues.push(`${prefix} building ${a.kind} (${a.localId}) exceeds chunk bounds`);
    }
    for (let j = i + 1; j < bp.buildings.length; j++) {
      const b = bp.buildings[j];
      const ox = Math.abs(a.x - b.x) < a.halfW + b.halfW + 0.2;
      const oz = Math.abs(a.z - b.z) < a.halfD + b.halfD + 0.2;
      if (ox && oz) {
        issues.push(`${prefix} buildings overlap: ${a.kind}(${a.localId}) <-> ${b.kind}(${b.localId})`);
      }
    }
    for (const road of bp.roads) {
      const rEff = Math.min(a.halfW, a.halfD) * 0.7;
      if (distToPolyline(a.x, a.z, road.pts) < road.halfW + rEff - 0.2) {
        issues.push(`${prefix} building ${a.kind}(${a.localId}) overlaps road`);
      }
    }
    for (const pond of bp.ponds) {
      const norm = Math.hypot((a.x - pond.x) / (pond.rx + Math.min(a.halfW, a.halfD)), (a.z - pond.z) / (pond.rz + Math.min(a.halfW, a.halfD)));
      if (norm < 1.0) {
        issues.push(`${prefix} building ${a.kind}(${a.localId}) overlaps pond`);
      }
    }
  }

  // 2. Trees stay inside chunk, off roads, off buildings, off ponds & crop beds
  for (const t of bp.trees) {
    if (t.x < minX + 0.5 || t.x > maxX - 0.5 || t.z < minZ + 0.5 || t.z > maxZ - 0.5) {
      issues.push(`${prefix} tree ${t.localId} exceeds chunk bounds`);
    }
    for (const road of bp.roads) {
      if (distToPolyline(t.x, t.z, road.pts) < road.halfW + 0.8) {
        issues.push(`${prefix} tree ${t.localId} overlaps road`);
      }
    }
    for (const b of bp.buildings) {
      if (Math.abs(t.x - b.x) < b.halfW + 0.7 && Math.abs(t.z - b.z) < b.halfD + 0.7) {
        issues.push(`${prefix} tree ${t.localId} overlaps building ${b.kind}`);
      }
    }
    for (const pond of bp.ponds) {
      if (Math.hypot((t.x - pond.x) / (pond.rx + 0.4), (t.z - pond.z) / (pond.rz + 0.4)) < 1.0) {
        issues.push(`${prefix} tree ${t.localId} overlaps pond`);
      }
    }
  }

  // 3. Props stay inside chunk & off roads (dock is allowed right on pond edge)
  for (const pr of bp.props) {
    if (pr.x < minX + 0.4 || pr.x > maxX - 0.4 || pr.z < minZ + 0.4 || pr.z > maxZ - 0.4) {
      issues.push(`${prefix} prop ${pr.kind}(${pr.localId}) exceeds chunk bounds`);
    }
    for (const road of bp.roads) {
      if (distToPolyline(pr.x, pr.z, road.pts) < road.halfW + 0.2) {
        issues.push(`${prefix} prop ${pr.kind}(${pr.localId}) overlaps road`);
      }
    }
    for (const b of bp.buildings) {
      if (Math.abs(pr.x - b.x) < b.halfW + 0.1 && Math.abs(pr.z - b.z) < b.halfD + 0.1) {
        issues.push(`${prefix} prop ${pr.kind}(${pr.localId}) inside building ${b.kind}`);
      }
    }
  }

  // 4. Utility poles stay off roads & inside chunk
  for (const pole of bp.poles) {
    if (pole.x < minX + 0.4 || pole.x > maxX - 0.4 || pole.z < minZ + 0.4 || pole.z > maxZ - 0.4) {
      issues.push(`${prefix} pole ${pole.localId} exceeds chunk bounds`);
    }
    for (const road of bp.roads) {
      if (distToPolyline(pole.x, pole.z, road.pts) < road.halfW + 0.35) {
        issues.push(`${prefix} pole ${pole.localId} overlaps road`);
      }
    }
  }

  // 5. Road border sockets match exact edge midpoints
  const hasEdgePoint = (ex: number, ez: number): boolean => {
    for (const road of bp.roads) {
      for (const [px, pz] of road.pts) {
        if (Math.hypot(px - ex, pz - ez) < 0.15) return true;
      }
    }
    return false;
  };
  if (bp.sockets.N === 'road' && !hasEdgePoint(bp.centerX, minZ)) {
    issues.push(`${prefix} missing North road exit at (${bp.centerX}, ${minZ})`);
  }
  if (bp.sockets.S === 'road' && !hasEdgePoint(bp.centerX, maxZ)) {
    issues.push(`${prefix} missing South road exit at (${bp.centerX}, ${maxZ})`);
  }
  if (bp.sockets.W === 'road' && !hasEdgePoint(minX, bp.centerZ)) {
    issues.push(`${prefix} missing West road exit at (${minX}, ${bp.centerZ})`);
  }
  if (bp.sockets.E === 'road' && !hasEdgePoint(maxX, bp.centerZ)) {
    issues.push(`${prefix} missing East road exit at (${maxX}, ${bp.centerZ})`);
  }

  return issues;
}
