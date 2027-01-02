/**
 * Handcrafted modular countryside set-piece templates for CHUNK_SIZE = 36 chunks.
 * Pure TypeScript (zero DOM/WebGL imports) so layout validation & rotation tests run directly in Node.
 *
 * Coordinate convention (chunk-local):
 * - X in [-18, +18] (W = -18, E = +18)
 * - Z in [-18, +18] (N = -18, S = +18)
 * - Every road reaching a border ends cleanly at the exact midpoint (0, -18), (18, 0), (0, 18), or (-18, 0)
 *   with halfW = 3.1 so rotated neighbors always join seamlessly with zero seam gaps!
 */

export type EdgeSocket = 'road' | 'meadow';

export interface ChunkSockets {
  N: EdgeSocket;
  E: EdgeSocket;
  S: EdgeSocket;
  W: EdgeSocket;
}

export type ChunkArchetype =
  | 'starter_homestead'
  | 'barn_compound'
  | 'greenhouse_row'
  | 'silo_mill_yard'
  | 'crossroads_hamlet'
  | 'harvest_fields'
  | 'orchard_meadow';

export type BuildingKind =
  | 'barn'
  | 'silo'
  | 'silo_house'
  | 'windmill'
  | 'water_tower'
  | 'tractor_red'
  | 'tractor_blue'
  | 'hay_trailer'
  | 'greenhouse'
  | 'garden_shed'
  | 'open_barn'
  | 'farmhouse'
  | 'farm_stand'
  | 'pickup_truck';

export type PropKind =
  | 'hay'
  | 'crate'
  | 'drum'
  | 'potting_table'
  | 'bush'
  | 'mailbox'
  | 'cart'
  | 'pumpkin'
  | 'boulder'
  | 'dock';

export type CropKind = 'rice' | 'wheat' | 'corn' | 'cabbage';

export interface RoadDef {
  pts: Array<[number, number]>;
  halfW: number;
}

export interface PlazaDef {
  x: number;
  z: number;
  rx: number;
  rz: number;
}

export interface BuildingFootprint {
  halfW: number;
  halfD: number;
  tier: 2 | 3;
  height: number;
}

/** Exact footprint & tier table shared across templates, validator, and FarmWorld builders. */
export const BUILDING_FOOTPRINTS: Record<BuildingKind, BuildingFootprint> = {
  barn: { halfW: 6.4, halfD: 4.1, tier: 3, height: 8.6 },
  silo: { halfW: 2.25, halfD: 2.25, tier: 2, height: 9.6 },
  silo_house: { halfW: 2.0, halfD: 2.0, tier: 2, height: 8.2 },
  windmill: { halfW: 2.6, halfD: 2.6, tier: 3, height: 11.2 },
  water_tower: { halfW: 2.3, halfD: 2.3, tier: 2, height: 8.8 },
  tractor_red: { halfW: 1.9, halfD: 2.0, tier: 2, height: 3.3 },
  tractor_blue: { halfW: 1.9, halfD: 2.0, tier: 2, height: 3.3 },
  hay_trailer: { halfW: 2.5, halfD: 1.6, tier: 2, height: 2.8 },
  greenhouse: { halfW: 4.1, halfD: 2.6, tier: 2, height: 4.5 },
  garden_shed: { halfW: 2.4, halfD: 2.0, tier: 2, height: 4.1 },
  open_barn: { halfW: 2.5, halfD: 2.1, tier: 2, height: 3.9 },
  farmhouse: { halfW: 4.6, halfD: 3.6, tier: 3, height: 6.8 },
  farm_stand: { halfW: 2.3, halfD: 1.7, tier: 2, height: 3.3 },
  pickup_truck: { halfW: 2.4, halfD: 1.5, tier: 2, height: 2.5 },
};

export interface TemplateBuilding {
  kind: BuildingKind;
  x: number;
  z: number;
  yaw?: number;
}

export interface TemplateCropBed {
  kind: CropKind;
  x: number;
  z: number;
  w: number;
  d: number;
  cols: number;
  rows: number;
  allowVary?: boolean;
}

export interface TemplatePond {
  x: number;
  z: number;
  rx: number;
  rz: number;
}

export interface TemplateFenceRun {
  kind: 'wood' | 'stone';
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  count: number;
}

export interface TemplatePole {
  localIdx: number;
  x: number;
  z: number;
  yaw: number;
  transformer?: boolean;
}

export interface TemplateTree {
  x: number;
  z: number;
  scale: number;
  fruit?: 'apple' | 'peach';
}

export interface TemplateProp {
  kind: PropKind;
  x: number;
  z: number;
  yaw?: number;
}

export interface TemplateFlowerBed {
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface TemplateAccentZone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  kinds: PropKind[];
}

export interface ChunkTemplateDef {
  id: string;
  archetype: ChunkArchetype;
  sockets: ChunkSockets;
  /** Weight for inner chunks (Manhattan distance <= 1 from origin). 0 = never randomly picked. */
  innerWeight: number;
  /** Weight for outer chunks (Manhattan distance >= 2 from origin). */
  outerWeight: number;
  roads: RoadDef[];
  plazas: PlazaDef[];
  buildings: TemplateBuilding[];
  cropBeds: TemplateCropBed[];
  ponds: TemplatePond[];
  fences: TemplateFenceRun[];
  poles: TemplatePole[];
  spans: Array<[number, number]>;
  trees: TemplateTree[];
  props: TemplateProp[];
  flowerBeds: TemplateFlowerBed[];
  accentZones: TemplateAccentZone[];
}

const ROAD_HALF_W = 3.1;

export const CHUNK_TEMPLATES: ReadonlyArray<ChunkTemplateDef> = [
  // =========================================================================
  // 1. STARTER HOMESTEAD — ALWAYS pinned at (0, 0), clean 4-way exits + fast Lv 1->4 ramp
  // =========================================================================
  {
    id: 'starter_homestead',
    archetype: 'starter_homestead',
    sockets: { N: 'road', E: 'road', S: 'road', W: 'road' },
    innerWeight: 0,
    outerWeight: 0,
    roads: [
      { pts: [[-18, 0], [0, 0], [18, 0]], halfW: ROAD_HALF_W },
      { pts: [[0, -18], [0, 0], [0, 18]], halfW: ROAD_HALF_W },
    ],
    plazas: [{ x: 0, z: 0, rx: 5.4, rz: 5.4 }],
    buildings: [
      { kind: 'garden_shed', x: -11.5, z: -11.2, yaw: 0.1 },
      { kind: 'farm_stand', x: 11.2, z: -10.8, yaw: -0.08 },
    ],
    cropBeds: [
      { kind: 'rice', x: 11.0, z: 10.6, w: 9.2, d: 7.4, cols: 6, rows: 5, allowVary: false },
      { kind: 'wheat', x: -11.0, z: 10.6, w: 9.2, d: 7.4, cols: 6, rows: 5, allowVary: false },
    ],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.8, z1: -5.2, x2: -6.2, z2: -5.2, count: 4 },
      { kind: 'wood', x1: 6.2, z1: -5.2, x2: 15.8, z2: -5.2, count: 4 },
      { kind: 'wood', x1: 6.2, z1: 5.2, x2: 15.8, z2: 5.2, count: 4 },
      { kind: 'wood', x1: -15.8, z1: 5.2, x2: -6.2, z2: 5.2, count: 4 },
      { kind: 'wood', x1: -5.2, z1: -15.2, x2: -5.2, z2: -6.6, count: 3 },
      { kind: 'wood', x1: 5.2, z1: 6.6, x2: 5.2, z2: 15.0, count: 3 },
    ],
    poles: [
      { localIdx: 0, x: -12.6, z: -3.9, yaw: 0.04 },
      { localIdx: 1, x: 4.1, z: -4.1, yaw: 0.04, transformer: true },
      { localIdx: 2, x: 13.0, z: -3.9, yaw: 0.04 },
      { localIdx: 3, x: 4.1, z: 12.6, yaw: 1.54 },
    ],
    spans: [
      [0, 1],
      [1, 2],
      [1, 3],
    ],
    trees: [
      { x: -15.2, z: -15.2, scale: 1.0 },
      { x: 15.2, z: -15.2, scale: 0.96, fruit: 'apple' },
      { x: -15.6, z: 15.6, scale: 0.95 },
      { x: 15.6, z: 15.6, scale: 0.98, fruit: 'peach' },
    ],
    props: [
      { kind: 'crate', x: -7.2, z: -7.6 },
      { kind: 'hay', x: -9.0, z: -7.4 },
      { kind: 'drum', x: -7.0, z: -10.8 },
      { kind: 'hay', x: 7.4, z: -7.4 },
      { kind: 'crate', x: 9.2, z: -7.2 },
      { kind: 'pumpkin', x: 13.2, z: -7.4 },
      { kind: 'pumpkin', x: 14.5, z: -7.6 },
      { kind: 'cart', x: -13.2, z: -7.6, yaw: 0.35 },
      { kind: 'mailbox', x: 5.9, z: -7.2 },
      { kind: 'crate', x: -7.4, z: 15.2 },
      { kind: 'hay', x: -9.4, z: 15.4 },
      { kind: 'bush', x: 8.6, z: 15.5 },
      { kind: 'pumpkin', x: 11.4, z: 15.4 },
    ],
    flowerBeds: [{ x: 11.2, z: -14.8, w: 6.2, d: 2.2 }],
    accentZones: [
      { minX: -15.5, maxX: -7.5, minZ: -15.5, maxZ: -13.6, kinds: ['bush', 'pumpkin', 'crate'] },
    ],
  },

  // =========================================================================
  // 2. BARN COMPOUND (Tier-3 Red Barn + Silo / Tractor / Hay Trailer + Fenced Yard)
  // =========================================================================
  {
    id: 'barn_compound_culdesac',
    archetype: 'barn_compound',
    sockets: { N: 'meadow', E: 'meadow', S: 'road', W: 'meadow' },
    innerWeight: 1.0,
    outerWeight: 2.5,
    roads: [{ pts: [[0, 18], [0, 6], [0, 2]], halfW: ROAD_HALF_W }],
    plazas: [{ x: 0, z: 3.5, rx: 10.5, rz: 6.2 }],
    buildings: [
      { kind: 'barn', x: -3.2, z: -8.6, yaw: 0 },
      { kind: 'silo', x: 7.4, z: -8.8, yaw: 0 },
      { kind: 'hay_trailer', x: 10.2, z: 5.2, yaw: 0.14 },
      { kind: 'tractor_red', x: -10.8, z: 6.2, yaw: 0.6 },
    ],
    cropBeds: [],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.2, z1: -15.2, x2: 14.8, z2: -15.2, count: 8 },
      { kind: 'wood', x1: -15.2, z1: 14.2, x2: -5.4, z2: 14.2, count: 4 },
      { kind: 'wood', x1: 5.4, z1: 14.2, x2: 15.2, z2: 14.2, count: 4 },
    ],
    poles: [
      { localIdx: 0, x: 4.3, z: 12.2, yaw: 1.56, transformer: true },
    ],
    spans: [],
    trees: [
      { x: -14.0, z: -9.8, scale: 1.08 },
      { x: 13.8, z: -9.4, scale: 1.05 },
      { x: -14.2, z: 10.8, scale: 0.94 },
      { x: 14.2, z: 10.6, scale: 0.96 },
    ],
    props: [
      { kind: 'hay', x: -11.4, z: -1.6 },
      { kind: 'hay', x: -9.4, z: -1.8 },
      { kind: 'crate', x: 12.6, z: -2.0 },
      { kind: 'drum', x: 11.2, z: -2.2 },
      { kind: 'cart', x: 12.8, z: 10.8, yaw: 0.4 },
      { kind: 'hay', x: -7.8, z: 11.4 },
    ],
    flowerBeds: [],
    accentZones: [
      { minX: -14.5, maxX: -6.5, minZ: 10.5, maxZ: 13.0, kinds: ['hay', 'crate', 'bush'] },
      { minX: 6.5, maxX: 14.5, minZ: -13.8, maxZ: -11.8, kinds: ['bush', 'drum', 'hay'] },
    ],
  },
  {
    id: 'barn_compound_corner',
    archetype: 'barn_compound',
    sockets: { N: 'meadow', E: 'road', S: 'road', W: 'meadow' },
    innerWeight: 1.2,
    outerWeight: 2.6,
    roads: [
      { pts: [[0, 18], [0, 7], [6, 0], [18, 0]], halfW: ROAD_HALF_W },
    ],
    plazas: [{ x: -1.5, z: 4.0, rx: 6.5, rz: 5.5 }],
    buildings: [
      { kind: 'barn', x: -6.2, z: -8.6, yaw: 0 },
      { kind: 'silo', x: 4.6, z: -9.4, yaw: 0 },
      { kind: 'tractor_red', x: -11.2, z: 5.5, yaw: 0.55 },
      { kind: 'hay_trailer', x: 10.4, z: 9.8, yaw: -0.1 },
    ],
    cropBeds: [],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.4, z1: -15.0, x2: 14.4, z2: -15.0, count: 8 },
      { kind: 'wood', x1: 6.0, z1: -5.2, x2: 15.6, z2: -5.2, count: 4 },
      { kind: 'wood', x1: -15.4, z1: 14.2, x2: -6.0, z2: 14.2, count: 4 },
    ],
    poles: [
      { localIdx: 0, x: 12.0, z: -4.1, yaw: 0.05 },
      { localIdx: 1, x: -4.2, z: 12.2, yaw: 1.54, transformer: true },
    ],
    spans: [],
    trees: [
      { x: -14.8, z: -10.8, scale: 1.08 },
      { x: 12.8, z: -10.4, scale: 1.02 },
      { x: 14.4, z: 14.2, scale: 1.04 },
    ],
    props: [
      { kind: 'hay', x: -12.6, z: -1.4 },
      { kind: 'hay', x: -10.6, z: -1.2 },
      { kind: 'crate', x: -8.4, z: 11.4 },
      { kind: 'drum', x: 5.8, z: 9.6 },
      { kind: 'bush', x: 9.4, z: -8.0 },
    ],
    flowerBeds: [],
    accentZones: [
      { minX: -14.5, maxX: -8.5, minZ: 10.0, maxZ: 12.8, kinds: ['hay', 'crate', 'pumpkin'] },
    ],
  },
  {
    id: 'barn_compound_straight',
    archetype: 'barn_compound',
    sockets: { N: 'meadow', E: 'road', S: 'meadow', W: 'road' },
    innerWeight: 1.0,
    outerWeight: 2.5,
    roads: [{ pts: [[-18, 0], [0, 0], [18, 0]], halfW: ROAD_HALF_W }],
    plazas: [{ x: 0, z: -3.2, rx: 8.4, rz: 3.8 }],
    buildings: [
      { kind: 'barn', x: -4.5, z: -10.6, yaw: 0 },
      { kind: 'silo', x: 6.2, z: -10.8, yaw: 0 },
      { kind: 'hay_trailer', x: 11.2, z: 9.8, yaw: 0.08 },
      { kind: 'tractor_red', x: -10.5, z: 9.6, yaw: -0.75 },
    ],
    cropBeds: [{ kind: 'wheat', x: 0.5, z: 10.8, w: 11.4, d: 6.8, cols: 7, rows: 4, allowVary: true }],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.6, z1: 5.2, x2: -6.2, z2: 5.2, count: 4 },
      { kind: 'wood', x1: 6.2, z1: 5.2, x2: 15.6, z2: 5.2, count: 4 },
      { kind: 'wood', x1: -15.6, z1: -5.2, x2: -10.2, z2: -5.2, count: 2 },
      { kind: 'wood', x1: 10.2, z1: -5.2, x2: 15.6, z2: -5.2, count: 2 },
    ],
    poles: [
      { localIdx: 0, x: -12.8, z: -4.0, yaw: 0.04 },
      { localIdx: 1, x: 12.8, z: -4.0, yaw: 0.04, transformer: true },
    ],
    spans: [[0, 1]],
    trees: [
      { x: -14.2, z: -11.4, scale: 1.06 },
      { x: 13.8, z: -11.4, scale: 1.04 },
      { x: -14.8, z: 14.4, scale: 0.98 },
      { x: 14.8, z: 14.4, scale: 0.96 },
    ],
    props: [
      { kind: 'hay', x: -12.2, z: 14.2 },
      { kind: 'hay', x: 10.2, z: 14.6 },
      { kind: 'crate', x: 12.2, z: -7.2 },
      { kind: 'drum', x: -12.4, z: -7.2 },
    ],
    flowerBeds: [],
    accentZones: [
      { minX: -14.5, maxX: -7.5, minZ: 12.8, maxZ: 15.0, kinds: ['hay', 'crate', 'bush'] },
    ],
  },

  // =========================================================================
  // 3. GREENHOUSE ROW (2-3 Aligned Tier-2 Glass Greenhouses + Irrigated Crop Furrows)
  // =========================================================================
  {
    id: 'greenhouse_row_straight',
    archetype: 'greenhouse_row',
    sockets: { N: 'meadow', E: 'road', S: 'meadow', W: 'road' },
    innerWeight: 1.3,
    outerWeight: 2.3,
    roads: [{ pts: [[-18, 0], [0, 0], [18, 0]], halfW: ROAD_HALF_W }],
    plazas: [],
    buildings: [
      { kind: 'greenhouse', x: -8.8, z: -9.8, yaw: 0 },
      { kind: 'greenhouse', x: 2.4, z: -9.8, yaw: 0 },
      { kind: 'garden_shed', x: 12.2, z: -9.6, yaw: 0 },
    ],
    cropBeds: [
      { kind: 'cabbage', x: -8.5, z: 10.2, w: 11.0, d: 7.4, cols: 6, rows: 5, allowVary: true },
      { kind: 'rice', x: 8.5, z: 10.2, w: 11.0, d: 7.4, cols: 6, rows: 5, allowVary: true },
    ],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.6, z1: -5.0, x2: -6.0, z2: -5.0, count: 4 },
      { kind: 'wood', x1: 6.0, z1: -5.0, x2: 15.6, z2: -5.0, count: 4 },
      { kind: 'wood', x1: -15.6, z1: 5.0, x2: 15.6, z2: 5.0, count: 8 },
    ],
    poles: [
      { localIdx: 0, x: -13.2, z: 4.0, yaw: 0.04 },
      { localIdx: 1, x: 13.2, z: 4.0, yaw: 0.04 },
    ],
    spans: [[0, 1]],
    trees: [
      { x: -14.8, z: -14.2, scale: 0.96 },
      { x: 15.0, z: 14.8, scale: 0.96 },
    ],
    props: [
      { kind: 'potting_table', x: -3.2, z: -5.8 },
      { kind: 'potting_table', x: 2.8, z: -5.8 },
      { kind: 'crate', x: 10.8, z: -6.0 },
      { kind: 'bush', x: -15.2, z: 10.0 },
      { kind: 'bush', x: 15.2, z: 10.0 },
      { kind: 'cart', x: 0.0, z: 10.2, yaw: 0.1 },
    ],
    flowerBeds: [
      { x: -8.6, z: -14.8, w: 8.6, d: 2.4 },
      { x: 3.4, z: -14.8, w: 8.6, d: 2.4 },
    ],
    accentZones: [
      { minX: -14.5, maxX: 14.5, minZ: 14.6, maxZ: 15.8, kinds: ['bush', 'pumpkin', 'crate'] },
    ],
  },
  {
    id: 'greenhouse_row_spur',
    archetype: 'greenhouse_row',
    sockets: { N: 'meadow', E: 'meadow', S: 'road', W: 'meadow' },
    innerWeight: 1.3,
    outerWeight: 2.2,
    roads: [{ pts: [[0, 18], [0, 0], [0, -2]], halfW: ROAD_HALF_W }],
    plazas: [{ x: 0, z: -2.0, rx: 6.2, rz: 4.5 }],
    buildings: [
      { kind: 'greenhouse', x: -7.8, z: -10.8, yaw: 0 },
      { kind: 'greenhouse', x: 7.8, z: -10.8, yaw: 0 },
      { kind: 'greenhouse', x: -8.8, z: 2.2, yaw: 0 },
    ],
    cropBeds: [{ kind: 'rice', x: 9.2, z: 6.5, w: 9.4, d: 9.8, cols: 6, rows: 6, allowVary: true }],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.4, z1: -15.2, x2: 15.4, z2: -15.2, count: 8 },
      { kind: 'wood', x1: -15.2, z1: 14.2, x2: -5.4, z2: 14.2, count: 4 },
    ],
    poles: [],
    spans: [],
    trees: [
      { x: -14.8, z: 9.8, scale: 1.0 },
      { x: 14.8, z: -4.2, scale: 0.96, fruit: 'peach' },
    ],
    props: [
      { kind: 'potting_table', x: -8.6, z: 8.6 },
      { kind: 'potting_table', x: -8.6, z: 11.4 },
      { kind: 'crate', x: 8.2, z: -5.2 },
      { kind: 'crate', x: 9.8, z: -5.0 },
      { kind: 'drum', x: -0.2, z: -10.8 },
    ],
    flowerBeds: [{ x: 9.6, z: -3.0, w: 7.4, d: 2.2 }],
    accentZones: [
      { minX: -14.5, maxX: -6.5, minZ: 11.8, maxZ: 13.4, kinds: ['bush', 'pumpkin', 'crate'] },
    ],
  },

  // =========================================================================
  // 4. SILO & MILL YARD (Twin Silos + Windmill + Water Tower + Red Tractor + Poles)
  // =========================================================================
  {
    id: 'silo_mill_yard_t',
    archetype: 'silo_mill_yard',
    sockets: { N: 'road', E: 'road', S: 'meadow', W: 'road' },
    innerWeight: 1.0,
    outerWeight: 2.6,
    roads: [
      { pts: [[-18, 0], [0, 0], [18, 0]], halfW: ROAD_HALF_W },
      { pts: [[0, -18], [0, 0]], halfW: ROAD_HALF_W },
    ],
    plazas: [{ x: 0, z: 0, rx: 5.2, rz: 5.2 }],
    buildings: [
      { kind: 'windmill', x: -10.4, z: -10.2, yaw: 0.4 },
      { kind: 'water_tower', x: 10.6, z: -10.2, yaw: 0 },
      { kind: 'silo', x: -10.8, z: 9.8, yaw: 0 },
      { kind: 'silo_house', x: -5.4, z: 10.4, yaw: 0 },
      { kind: 'tractor_red', x: 10.2, z: 9.2, yaw: -0.6 },
    ],
    cropBeds: [],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.4, z1: 14.8, x2: 15.4, z2: 14.8, count: 8 },
      { kind: 'wood', x1: -15.6, z1: -5.2, x2: -6.2, z2: -5.2, count: 4 },
      { kind: 'wood', x1: 6.2, z1: -5.2, x2: 15.6, z2: -5.2, count: 4 },
    ],
    poles: [
      { localIdx: 0, x: -13.2, z: 4.0, yaw: 0.04 },
      { localIdx: 1, x: 0.0, z: 4.3, yaw: 0.04, transformer: true },
      { localIdx: 2, x: 13.2, z: 4.0, yaw: 0.04 },
    ],
    spans: [
      [0, 1],
      [1, 2],
    ],
    trees: [
      { x: -14.8, z: -14.2, scale: 1.04 },
      { x: 14.8, z: -14.2, scale: 1.04 },
    ],
    props: [
      { kind: 'hay', x: 2.8, z: 9.4 },
      { kind: 'hay', x: 4.6, z: 10.2 },
      { kind: 'drum', x: -6.6, z: -9.8 },
      { kind: 'crate', x: 6.4, z: -9.8 },
      { kind: 'cart', x: 2.2, z: 12.6, yaw: 0.25 },
    ],
    flowerBeds: [],
    accentZones: [
      { minX: -1.5, maxX: 6.5, minZ: 11.4, maxZ: 13.6, kinds: ['hay', 'crate', 'drum'] },
    ],
  },
  {
    id: 'silo_mill_yard_corner',
    archetype: 'silo_mill_yard',
    sockets: { N: 'meadow', E: 'meadow', S: 'road', W: 'road' },
    innerWeight: 1.1,
    outerWeight: 2.5,
    roads: [
      { pts: [[-18, 0], [-4, 0], [0, 6], [0, 18]], halfW: ROAD_HALF_W },
    ],
    plazas: [],
    buildings: [
      { kind: 'windmill', x: 9.8, z: -9.6, yaw: -0.45 },
      { kind: 'silo', x: -10.8, z: -10.0, yaw: 0 },
      { kind: 'silo_house', x: -5.4, z: -10.4, yaw: 0 },
      { kind: 'water_tower', x: 10.4, z: 9.6, yaw: 0 },
      { kind: 'tractor_red', x: -10.6, z: 9.8, yaw: 0.72 },
    ],
    cropBeds: [],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.4, z1: -15.0, x2: 15.4, z2: -15.0, count: 8 },
      { kind: 'wood', x1: 5.4, z1: 14.4, x2: 15.4, z2: 14.4, count: 4 },
    ],
    poles: [
      { localIdx: 0, x: -12.8, z: 4.1, yaw: 0.04, transformer: true },
      { localIdx: 1, x: -4.2, z: 12.6, yaw: 1.54 },
    ],
    spans: [[0, 1]],
    trees: [
      { x: 14.8, z: -1.8, scale: 1.02 },
      { x: -14.8, z: -14.0, scale: 1.02 },
    ],
    props: [
      { kind: 'hay', x: 2.2, z: -10.6 },
      { kind: 'drum', x: 4.2, z: -9.8 },
      { kind: 'crate', x: 5.4, z: 8.8 },
      { kind: 'cart', x: 7.4, z: 1.8, yaw: 0.1 },
    ],
    flowerBeds: [],
    accentZones: [
      { minX: -14.8, maxX: -6.5, minZ: 12.6, maxZ: 15.0, kinds: ['hay', 'crate', 'bush'] },
    ],
  },

  // =========================================================================
  // 5. CROSSROADS HAMLET (3-way or 4-way Junction + Farmhouse Cottage + Poles + Flowerbeds)
  // =========================================================================
  {
    id: 'crossroads_hamlet_4way',
    archetype: 'crossroads_hamlet',
    sockets: { N: 'road', E: 'road', S: 'road', W: 'road' },
    innerWeight: 1.2,
    outerWeight: 2.1,
    roads: [
      { pts: [[-18, 0], [0, 0], [18, 0]], halfW: ROAD_HALF_W },
      { pts: [[0, -18], [0, 0], [0, 18]], halfW: ROAD_HALF_W },
    ],
    plazas: [{ x: 0, z: 0, rx: 5.2, rz: 5.2 }],
    buildings: [
      { kind: 'farmhouse', x: -10.6, z: -10.4, yaw: 0 },
      { kind: 'farm_stand', x: 10.8, z: -10.0, yaw: -0.1 },
      { kind: 'pickup_truck', x: 10.6, z: 10.2, yaw: 0.18 },
      { kind: 'garden_shed', x: -10.6, z: 10.4, yaw: 0 },
    ],
    cropBeds: [],
    ponds: [],
    fences: [
      { kind: 'stone', x1: -15.4, z1: -5.2, x2: -6.2, z2: -5.2, count: 4 },
      { kind: 'stone', x1: -5.2, z1: -15.2, x2: -5.2, z2: -6.2, count: 4 },
      { kind: 'wood', x1: 6.2, z1: 5.2, x2: 15.4, z2: 5.2, count: 4 },
    ],
    poles: [
      { localIdx: 0, x: -12.6, z: 4.0, yaw: 0.04 },
      { localIdx: 1, x: 4.0, z: 4.0, yaw: 0.04, transformer: true },
      { localIdx: 2, x: 12.6, z: 4.0, yaw: 0.04 },
    ],
    spans: [
      [0, 1],
      [1, 2],
    ],
    trees: [
      { x: 15.2, z: -14.8, scale: 1.0, fruit: 'apple' },
      { x: -15.2, z: 14.8, scale: 0.98 },
      { x: 15.2, z: 14.8, scale: 0.98, fruit: 'peach' },
    ],
    props: [
      { kind: 'mailbox', x: -6.0, z: -6.4 },
      { kind: 'mailbox', x: 6.0, z: -6.4 },
      { kind: 'crate', x: 8.6, z: -6.6 },
      { kind: 'pumpkin', x: 13.0, z: -6.4 },
      { kind: 'bush', x: -10.6, z: -15.6 },
      { kind: 'cart', x: -6.8, z: 14.2, yaw: 0.3 },
    ],
    flowerBeds: [
      { x: 10.6, z: -14.2, w: 7.4, d: 2.2 },
      { x: -10.8, z: 14.6, w: 6.8, d: 2.2 },
    ],
    accentZones: [
      { minX: 6.0, maxX: 14.0, minZ: 13.2, maxZ: 15.2, kinds: ['bush', 'pumpkin', 'crate'] },
    ],
  },
  {
    id: 'crossroads_hamlet_t',
    archetype: 'crossroads_hamlet',
    sockets: { N: 'meadow', E: 'road', S: 'road', W: 'road' },
    innerWeight: 1.3,
    outerWeight: 2.2,
    roads: [
      { pts: [[-18, 0], [0, 0], [18, 0]], halfW: ROAD_HALF_W },
      { pts: [[0, 0], [0, 18]], halfW: ROAD_HALF_W },
    ],
    plazas: [{ x: 0, z: 0, rx: 5.0, rz: 4.8 }],
    buildings: [
      { kind: 'farmhouse', x: -3.2, z: -10.6, yaw: 0 },
      { kind: 'garden_shed', x: 10.6, z: -9.8, yaw: -0.1 },
      { kind: 'farm_stand', x: 10.8, z: 9.8, yaw: 0.08 },
      { kind: 'pickup_truck', x: -10.4, z: 10.2, yaw: -0.22 },
    ],
    cropBeds: [],
    ponds: [],
    fences: [
      { kind: 'stone', x1: -15.4, z1: -5.2, x2: -6.0, z2: -5.2, count: 4 },
      { kind: 'stone', x1: 6.0, z1: -5.2, x2: 15.4, z2: -5.2, count: 4 },
      { kind: 'wood', x1: -15.4, z1: 5.2, x2: -6.2, z2: 5.2, count: 4 },
      { kind: 'wood', x1: 6.2, z1: 5.2, x2: 15.4, z2: 5.2, count: 4 },
    ],
    poles: [
      { localIdx: 0, x: -12.6, z: -4.0, yaw: 0.04 },
      { localIdx: 1, x: 4.2, z: -4.0, yaw: 0.04, transformer: true },
      { localIdx: 2, x: 12.6, z: -4.0, yaw: 0.04 },
      { localIdx: 3, x: 4.2, z: 12.6, yaw: 1.54 },
    ],
    spans: [
      [0, 1],
      [1, 2],
      [1, 3],
    ],
    trees: [
      { x: -13.8, z: -11.4, scale: 1.05, fruit: 'apple' },
      { x: 15.2, z: -14.8, scale: 0.98 },
      { x: -14.8, z: 14.8, scale: 0.98, fruit: 'peach' },
      { x: 15.0, z: 14.8, scale: 0.98 },
    ],
    props: [
      { kind: 'mailbox', x: -5.8, z: -6.4 },
      { kind: 'bush', x: 5.0, z: -10.4 },
      { kind: 'crate', x: 7.4, z: 13.8 },
      { kind: 'pumpkin', x: 9.2, z: 14.0 },
      { kind: 'cart', x: -11.8, z: 14.0, yaw: 0.25 },
    ],
    flowerBeds: [{ x: 4.6, z: -14.2, w: 7.8, d: 2.2 }],
    accentZones: [
      { minX: -14.5, maxX: -8.5, minZ: -15.4, maxZ: -13.8, kinds: ['bush', 'pumpkin'] },
    ],
  },

  // =========================================================================
  // 6. HARVEST FIELDS (Parallel Crop Strips & Wide Sightlines for Shadow-Wing Sweeps)
  // =========================================================================
  {
    id: 'harvest_fields_straight',
    archetype: 'harvest_fields',
    sockets: { N: 'meadow', E: 'road', S: 'meadow', W: 'road' },
    innerWeight: 2.0,
    outerWeight: 1.3,
    roads: [{ pts: [[-18, 0], [0, 0], [18, 0]], halfW: ROAD_HALF_W }],
    plazas: [],
    buildings: [{ kind: 'tractor_blue', x: -13.2, z: 10.6, yaw: -0.9 }],
    cropBeds: [
      { kind: 'wheat', x: -8.0, z: -10.4, w: 13.0, d: 7.8, cols: 8, rows: 5, allowVary: true },
      { kind: 'corn', x: 8.6, z: -10.4, w: 13.0, d: 7.8, cols: 7, rows: 5, allowVary: true },
      { kind: 'rice', x: 5.0, z: 10.4, w: 18.0, d: 7.8, cols: 10, rows: 5, allowVary: true },
    ],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.6, z1: -5.0, x2: -6.0, z2: -5.0, count: 4 },
      { kind: 'wood', x1: 6.0, z1: -5.0, x2: 15.6, z2: -5.0, count: 4 },
      { kind: 'wood', x1: -15.6, z1: 5.0, x2: -6.0, z2: 5.0, count: 4 },
      { kind: 'wood', x1: 6.0, z1: 5.0, x2: 15.6, z2: 5.0, count: 4 },
    ],
    poles: [],
    spans: [],
    trees: [{ x: 15.8, z: -15.6, scale: 0.96 }],
    props: [
      { kind: 'hay', x: -7.4, z: 9.2 },
      { kind: 'hay', x: -7.2, z: 11.4 },
      { kind: 'cart', x: -7.8, z: 13.8, yaw: 0.12 },
    ],
    flowerBeds: [],
    accentZones: [
      { minX: -15.2, maxX: -11.0, minZ: 14.0, maxZ: 15.6, kinds: ['hay', 'pumpkin', 'crate'] },
    ],
  },
  {
    id: 'harvest_fields_corner',
    archetype: 'harvest_fields',
    sockets: { N: 'road', E: 'road', S: 'meadow', W: 'meadow' },
    innerWeight: 1.9,
    outerWeight: 1.3,
    roads: [{ pts: [[0, -18], [0, -6], [6, 0], [18, 0]], halfW: ROAD_HALF_W }],
    plazas: [],
    buildings: [{ kind: 'open_barn', x: -10.8, z: -10.6, yaw: 0.08 }],
    cropBeds: [
      { kind: 'wheat', x: -8.6, z: 8.6, w: 13.2, d: 10.4, cols: 8, rows: 6, allowVary: true },
      { kind: 'cabbage', x: 9.0, z: 9.6, w: 11.8, d: 8.6, cols: 6, rows: 5, allowVary: true },
    ],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.6, z1: -4.8, x2: -5.8, z2: -4.8, count: 4 },
      { kind: 'wood', x1: -15.4, z1: 15.2, x2: 15.4, z2: 15.2, count: 8 },
    ],
    poles: [],
    spans: [],
    trees: [
      { x: 10.8, z: -11.2, scale: 1.08, fruit: 'apple' },
      { x: 14.4, z: -8.6, scale: 0.96, fruit: 'peach' },
    ],
    props: [
      { kind: 'hay', x: -10.8, z: -14.8 },
      { kind: 'cart', x: -10.8, z: -6.8, yaw: 0.1 },
      { kind: 'crate', x: 0.8, z: 10.2 },
      { kind: 'pumpkin', x: 1.2, z: 12.2 },
    ],
    flowerBeds: [],
    accentZones: [
      { minX: 6.5, maxX: 15.0, minZ: -15.2, maxZ: -13.0, kinds: ['bush', 'pumpkin', 'hay'] },
    ],
  },
  {
    id: 'harvest_fields_open',
    archetype: 'harvest_fields',
    sockets: { N: 'meadow', E: 'meadow', S: 'meadow', W: 'meadow' },
    innerWeight: 1.8,
    outerWeight: 1.1,
    roads: [],
    plazas: [],
    buildings: [{ kind: 'tractor_blue', x: 0, z: 0, yaw: 0.35 }],
    cropBeds: [
      { kind: 'wheat', x: -9.8, z: -9.2, w: 11.4, d: 10.4, cols: 7, rows: 6, allowVary: true },
      { kind: 'corn', x: 9.8, z: -9.2, w: 11.4, d: 10.4, cols: 7, rows: 6, allowVary: true },
      { kind: 'rice', x: -9.8, z: 9.4, w: 11.4, d: 10.4, cols: 7, rows: 6, allowVary: true },
      { kind: 'cabbage', x: 9.8, z: 9.4, w: 11.4, d: 10.4, cols: 6, rows: 6, allowVary: true },
    ],
    ponds: [],
    fences: [
      { kind: 'wood', x1: -15.6, z1: -15.6, x2: -4.4, z2: -15.6, count: 4 },
      { kind: 'wood', x1: 4.4, z1: 15.6, x2: 15.6, z2: 15.6, count: 4 },
    ],
    poles: [],
    spans: [],
    trees: [],
    props: [
      { kind: 'hay', x: -0.4, z: -9.4 },
      { kind: 'hay', x: 1.2, z: -10.8 },
      { kind: 'cart', x: 0.0, z: 10.4, yaw: 0.0 },
    ],
    flowerBeds: [],
    accentZones: [
      { minX: -2.2, maxX: 2.2, minZ: -15.0, maxZ: -12.6, kinds: ['hay', 'pumpkin', 'crate'] },
    ],
  },

  // =========================================================================
  // 7. ORCHARD MEADOW (Tree Groves, Wildflower Clearings, Pond + Dock + Boulders)
  // =========================================================================
  {
    id: 'orchard_meadow_wild',
    archetype: 'orchard_meadow',
    sockets: { N: 'meadow', E: 'meadow', S: 'meadow', W: 'meadow' },
    innerWeight: 1.7,
    outerWeight: 1.4,
    roads: [],
    plazas: [],
    buildings: [],
    cropBeds: [],
    ponds: [{ x: 4.0, z: 3.5, rx: 6.4, rz: 4.9 }],
    fences: [],
    poles: [],
    spans: [],
    trees: [
      { x: -11.0, z: -10.2, scale: 1.12, fruit: 'apple' },
      { x: -5.2, z: -11.8, scale: 1.0, fruit: 'peach' },
      { x: 1.8, z: -10.6, scale: 1.06, fruit: 'apple' },
      { x: 10.6, z: -10.2, scale: 1.14, fruit: 'peach' },
      { x: -11.8, z: -1.8, scale: 1.02 },
      { x: -10.4, z: 9.8, scale: 1.1 },
      { x: -4.2, z: 12.2, scale: 0.96, fruit: 'apple' },
      { x: 12.2, z: 11.4, scale: 1.08 },
    ],
    props: [
      { kind: 'dock', x: -3.4, z: 2.8, yaw: -0.25 },
      { kind: 'boulder', x: 12.6, z: -1.2 },
      { kind: 'boulder', x: 13.8, z: 1.0 },
      { kind: 'bush', x: -6.2, z: -3.8 },
      { kind: 'bush', x: 7.4, z: -4.8 },
      { kind: 'bush', x: -6.8, z: 7.6 },
    ],
    flowerBeds: [
      { x: -7.5, z: -6.2, w: 6.4, d: 3.2 },
      { x: 6.5, z: -6.8, w: 6.2, d: 2.8 },
    ],
    accentZones: [
      { minX: -14.8, maxX: -7.5, minZ: 1.5, maxZ: 6.5, kinds: ['bush', 'boulder', 'pumpkin'] },
    ],
  },
  {
    id: 'orchard_meadow_pond_lane',
    archetype: 'orchard_meadow',
    sockets: { N: 'meadow', E: 'meadow', S: 'road', W: 'meadow' },
    innerWeight: 1.6,
    outerWeight: 1.5,
    roads: [{ pts: [[0, 18], [0, 8], [0, 2]], halfW: ROAD_HALF_W }],
    plazas: [{ x: 0, z: 3.8, rx: 4.8, rz: 4.0 }],
    buildings: [{ kind: 'open_barn', x: -10.8, z: 9.8, yaw: 0.12 }],
    cropBeds: [],
    ponds: [{ x: 8.4, z: -6.6, rx: 5.8, rz: 4.6 }],
    fences: [
      { kind: 'wood', x1: -15.4, z1: 14.4, x2: -5.8, z2: 14.4, count: 4 },
      { kind: 'wood', x1: 5.8, z1: 14.4, x2: 15.4, z2: 14.4, count: 4 },
    ],
    poles: [],
    spans: [],
    trees: [
      { x: -11.4, z: -10.6, scale: 1.12, fruit: 'apple' },
      { x: -4.8, z: -10.4, scale: 1.04, fruit: 'peach' },
      { x: -10.8, z: -1.8, scale: 1.0, fruit: 'apple' },
      { x: 11.4, z: 8.6, scale: 1.08, fruit: 'peach' },
    ],
    props: [
      { kind: 'dock', x: 1.8, z: -5.6, yaw: 0.2 },
      { kind: 'boulder', x: 14.2, z: 1.2 },
      { kind: 'bush', x: -4.6, z: -3.2 },
      { kind: 'bush', x: 8.4, z: 1.8 },
      { kind: 'cart', x: 8.4, z: 11.0, yaw: -0.25 },
      { kind: 'pumpkin', x: 6.2, z: 11.4 },
    ],
    flowerBeds: [{ x: -6.2, z: -6.2, w: 6.2, d: 3.0 }],
    accentZones: [
      { minX: 6.0, maxX: 13.8, minZ: 1.8, maxZ: 5.4, kinds: ['bush', 'boulder', 'crate'] },
    ],
  },
];
