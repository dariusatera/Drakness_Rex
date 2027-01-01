import {
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  formatPcCode,
  formatXboxButton,
  InputConfig,
  XBOX_BUTTON_COLORS,
} from '../game/inputConfig';
import {
  ActiveSkillId,
  EquippedLoadout,
  findSkillSlot,
  getUnlockedActiveSkills,
  SKILL_REGISTRY_MAP,
  SLOT_INDICES,
  SlotIndex,
} from '../game/skillRegistry';
import {
  canAllocateNode,
  canRefundNode,
  computeBeastModifiers,
  getMissingPrerequisites,
  isAdjacentToAllocated,
  ORIGIN_NODE_ID,
  SKILL_NODE_MAP,
  SKILL_TREE_EDGES,
  SKILL_TREE_NODES,
  SkillBranch,
  SkillTreeNode,
} from '../game/skillTree';
import { InputDevice, SkillTreeHudSummary } from '../game/types';
import { LockIcon, SkillGlyph } from './GameHud';

interface SkillTreeModalProps {
  skillTree: SkillTreeHudSummary;
  equippedLoadout: EquippedLoadout;
  inputConfig: InputConfig;
  inputDevice: InputDevice;
  destructionTotal: number;
  onAllocate: (nodeId: string) => void;
  onRefund: (nodeId: string) => void;
  onRespec: () => void;
  onAssignSlot: (skillId: ActiveSkillId, slotIndex: SlotIndex) => void;
  onClearSlot: (slotIndex: SlotIndex) => void;
  onClose: () => void;
}

const BRANCH_COLORS: Record<SkillBranch, { stroke: string; fill: string; glow: string; label: string }> = {
  core: { stroke: '#ffd93b', fill: '#352354', glow: 'rgba(255,217,59,0.75)', label: 'CORE' },
  slam: { stroke: '#ff7b29', fill: '#3d1c10', glow: 'rgba(255,123,41,0.8)', label: 'METEOR SLAM' },
  slash: { stroke: '#b77bff', fill: '#281845', glow: 'rgba(183,123,255,0.8)', label: 'SMOKE SLASH' },
  dash: { stroke: '#ff5c77', fill: '#3d1423', glow: 'rgba(255,92,119,0.8)', label: 'COMET DASH' },
  bite: { stroke: '#ffd93b', fill: '#3b2c10', glow: 'rgba(255,217,59,0.8)', label: 'FEROCIOUS BITE' },
  breath: { stroke: '#c084fc', fill: '#24123d', glow: 'rgba(192,132,252,0.8)', label: 'BLACK FLAME' },
  hybrid: { stroke: '#6ee7b7', fill: '#12332a', glow: 'rgba(110,231,183,0.75)', label: 'HYBRID' },
};

const BRANCH_HEADERS: Array<{ text: string; x: number; y: number; color: string }> = [
  { text: 'METEOR SLAM', x: 0, y: -745, color: '#ff964f' },
  { text: 'WING COMBO (SLAM + DASH)', x: 545, y: -545, color: '#ffcf5c' },
  { text: 'COMET DASH', x: 745, y: 0, color: '#ff8298' },
  { text: 'SMOKE SLASH', x: 0, y: 760, color: '#cfa6ff' },
  { text: 'BITE → BLACK FLAME', x: -750, y: 0, color: '#d8a8ff' },
];

const MIN_ZOOM = 0.42;
const MAX_ZOOM = 1.65;

function getNodeRadius(tier: SkillTreeNode['tier']): number {
  if (tier === 'origin') return 34;
  if (tier === 'keystone') return 30;
  if (tier === 'unlock') return 26;
  if (tier === 'notable') return 22;
  return 15;
}

function formatPct(mult: number, invert = false): string {
  const delta = Math.round((mult - 1) * 100);
  if (delta === 0) return '0%';
  if (invert) {
    return `${delta > 0 ? '+' : ''}${delta}%`;
  }
  return `${delta > 0 ? '+' : ''}${delta}%`;
}

export function SkillTreeModal({
  skillTree,
  equippedLoadout,
  inputConfig,
  inputDevice,
  destructionTotal,
  onAllocate,
  onRefund,
  onRespec,
  onAssignSlot,
  onClearSlot,
  onClose,
}: SkillTreeModalProps) {
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(0.68);
  const [search, setSearch] = useState('');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(ORIGIN_NODE_ID);
  const [showStats, setShowStats] = useState(true);
  const [pendingSkill, setPendingSkill] = useState<ActiveSkillId | null>(null);

  const draggingRef = useRef(false);
  const movedRef = useRef(false);
  const capturedRef = useRef(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const allocatedSet = useMemo(() => new Set(skillTree.allocatedIds), [skillTree.allocatedIds]);
  const modifiers = useMemo(() => computeBeastModifiers(allocatedSet), [allocatedSet]);

  const searchLower = search.trim().toLowerCase();
  const matchedIds = useMemo(() => {
    if (!searchLower) return new Set<string>();
    const set = new Set<string>();
    for (const n of SKILL_TREE_NODES) {
      const hay = [
        n.name,
        n.tier,
        n.branch,
        BRANCH_COLORS[n.branch].label,
        ...n.description,
        n.drawback ?? '',
      ]
        .join(' ')
        .toLowerCase();
      if (hay.includes(searchLower)) {
        set.add(n.id);
      }
    }
    return set;
  }, [searchLower]);

  const inspectedNode = useMemo(() => {
    const id = hoveredId ?? selectedId ?? ORIGIN_NODE_ID;
    return SKILL_NODE_MAP.get(id) ?? SKILL_TREE_NODES[0];
  }, [hoveredId, selectedId]);

  const inspectedAllocated = allocatedSet.has(inspectedNode.id);
  const inspectedAllocatable = canAllocateNode(
    inspectedNode.id,
    allocatedSet,
    skillTree.availablePoints,
  );
  const inspectedRefundable = canRefundNode(inspectedNode.id, allocatedSet);
  const missingPrereqs = useMemo(
    () => getMissingPrerequisites(inspectedNode.id, allocatedSet),
    [inspectedNode.id, allocatedSet],
  );
  const unlockedKit = useMemo(
    () => [
      { label: 'Bite', active: modifiers.unlockedBite },
      { label: 'Slam', active: modifiers.unlockedSlam },
      { label: 'Slam II', active: modifiers.unlockedSlamStage2 },
      { label: 'Dash', active: modifiers.unlockedDash },
      { label: 'Wing Combo', active: modifiers.unlockedWingCombo },
      { label: 'Slash', active: modifiers.unlockedSlash },
      { label: 'Black Flame', active: modifiers.unlockedBreath },
    ],
    [modifiers],
  );

  const activeKeystones = useMemo(
    () =>
      SKILL_TREE_NODES.filter(
        (n) => n.tier === 'keystone' && allocatedSet.has(n.id),
      ),
    [allocatedSet],
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as Element | null)?.closest('button, input, [data-no-pan="true"]')) return;
    draggingRef.current = true;
    movedRef.current = false;
    capturedRef.current = false;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    if (!movedRef.current && Math.hypot(dx, dy) <= 5) {
      return;
    }
    movedRef.current = true;
    if (!capturedRef.current) {
      e.currentTarget.setPointerCapture(e.pointerId);
      capturedRef.current = true;
    }
    setPan({
      x: Math.max(-950, Math.min(950, dragStartRef.current.panX + dx)),
      y: Math.max(-950, Math.min(950, dragStartRef.current.panY + dy)),
    });
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    if (capturedRef.current) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      capturedRef.current = false;
    }
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((z * factor).toFixed(3)))));
  };

  const handleNodeClick = (node: SkillTreeNode) => {
    if (movedRef.current) return;
    setSelectedId(node.id);
    if (canAllocateNode(node.id, allocatedSet, skillTree.availablePoints)) {
      onAllocate(node.id);
    }
  };

  const handleNodeContextMenu = (e: React.MouseEvent, node: SkillTreeNode) => {
    e.preventDefault();
    setSelectedId(node.id);
    if (canRefundNode(node.id, allocatedSet)) {
      onRefund(node.id);
    }
  };

  const xpPct = Math.round(skillTree.xpProgress * 100);

  return (
    <div
      data-testid="skill-tree-modal"
      className="fixed inset-0 z-40 flex flex-col bg-[#090710]/95 backdrop-blur-sm text-[#faf4e1] select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Top Bar: Title, Level/XP, Points, Search, Close */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4 sm:py-2.5 bg-[#120e1c] border-b-2 border-[#3a2d5a] z-20">
        <div className="flex items-center gap-2.5 sm:gap-4">
          <div>
            <h2 className="font-pixel text-xs sm:text-sm text-[#ffd93b] tracking-wider">
              PASSIVE SKILL WEB
            </h2>
            <p className="text-[10px] text-[#b9add4]">
              Drag to pan · Scroll to zoom · Click to allocate · Right-click to refund
            </p>
          </div>

          <div className="hidden md:flex items-center gap-2 bg-[#1a1428] border-2 border-[#3a2d5a] px-2.5 py-1">
            <span className="font-pixel text-[10px] text-[#c084fc]">
              LV {skillTree.level}
            </span>
            <div className="w-24 h-2 bg-[#090710] border border-[#3a2d5a] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#a855f7] to-[#ffd93b]"
                style={{ width: `${xpPct}%` }}
              />
            </div>
            <span className="font-pixel text-[9px] text-[#b9add4] tabular-nums">
              {Math.round(destructionTotal)}/{skillTree.nextLevelScore}
            </span>
          </div>

          <div
            data-testid="skill-points-badge"
            className={`px-2.5 py-1 border-2 font-pixel text-[10px] sm:text-xs tabular-nums ${
              skillTree.availablePoints > 0
                ? 'bg-[#36260d] border-[#ffd93b] text-[#ffd93b] shadow-[0_0_12px_rgba(255,217,59,0.45)]'
                : 'bg-[#181326] border-[#32274d] text-[#9b8fb8]'
            }`}
          >
            POINTS: {skillTree.availablePoints}
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search node (cooldown, flame...)"
            aria-label="Search Skill Tree"
            className="w-36 sm:w-52 px-2.5 py-1 bg-[#0b0814] border-2 border-[#3a2d5a] focus:border-[#ffd93b] outline-none text-xs text-[#faf4e1] placeholder-[#756991]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="px-2 py-1 text-[10px] font-pixel bg-[#241b3c] border-2 border-[#3a2d5a] text-[#ffd93b] cursor-pointer"
            >
              ×
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowStats((s) => !s)}
            className={`pixel-btn px-2.5 py-1.5 border-2 font-pixel text-[9px] sm:text-[10px] cursor-pointer ${
              showStats
                ? 'bg-[#2a1d47] border-[#a855f7] text-[#ffd93b]'
                : 'bg-[#191427] border-[#3a2d5a] text-[#f5efdc]'
            }`}
          >
            STATS
          </button>

          <button
            type="button"
            onClick={onRespec}
            disabled={skillTree.allocatedCount === 0}
            className="pixel-btn px-2.5 py-1.5 border-2 border-[#6e2c3b] bg-[#2a131c] hover:bg-[#3d1a27] disabled:opacity-40 disabled:cursor-not-allowed font-pixel text-[9px] sm:text-[10px] text-[#ffb3c1] cursor-pointer"
          >
            RESPEC
          </button>

          <button
            type="button"
            data-testid="close-skill-tree"
            onClick={onClose}
            className="pixel-btn px-3 py-1.5 border-2 border-[#ffd93b] bg-[#2b2042] hover:bg-[#3b2c5a] font-pixel text-[9px] sm:text-[10px] text-[#ffd93b] cursor-pointer"
          >
            CLOSE [T]
          </button>
        </div>
      </div>

      {/* Main Constellation Canvas Area */}
      <div
        className="relative flex-1 overflow-hidden cursor-grab active:cursor-grabbing"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, #1b1330 0%, #100b1d 55%, #07050d 100%)',
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
      >
        {/* Subtle constellation coordinate rings & SVG Graph */}
        <svg
          className="w-full h-full block"
          viewBox="-860 -860 1720 1720"
          preserveAspectRatio="xMidYMid slice"
        >
          <defs>
            <filter id="poeGlow" x="-50%" y="-50%" width="200%" height="200%">
              <feGaussianBlur stdDeviation="5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {/* Background Astrological Rings */}
            {[125, 225, 320, 460, 575, 675].map((r) => (
              <circle
                key={r}
                cx={0}
                cy={0}
                r={r}
                fill="none"
                stroke="#291f42"
                strokeWidth={r === 125 || r === 675 ? 2 : 1}
                strokeDasharray={r === 460 ? '6 8' : undefined}
                opacity={0.55}
              />
            ))}

            {/* Branch Constellation Labels */}
            {BRANCH_HEADERS.map((lbl) => (
              <text
                key={lbl.text}
                x={lbl.x}
                y={lbl.y}
                textAnchor="middle"
                fill={lbl.color}
                fontSize={16}
                fontWeight="bold"
                letterSpacing="3"
                opacity={0.78}
                className="font-pixel pointer-events-none"
              >
                {lbl.text}
              </text>
            ))}

            {/* Graph Edges */}
            {SKILL_TREE_EDGES.map(([aId, bId]) => {
              const a = SKILL_NODE_MAP.get(aId);
              const b = SKILL_NODE_MAP.get(bId);
              if (!a || !b) return null;
              const aAlloc = allocatedSet.has(aId);
              const bAlloc = allocatedSet.has(bId);
              const bothAlloc = aAlloc && bAlloc;
              const frontier =
                (aAlloc && !bAlloc && skillTree.availablePoints > 0) ||
                (bAlloc && !aAlloc && skillTree.availablePoints > 0);
              const stroke = bothAlloc
                ? '#ffd93b'
                : frontier
                  ? '#9c7fe0'
                  : '#2d2248';
              const width = bothAlloc ? 5 : frontier ? 3 : 2;
              return (
                <line
                  key={`${aId}-${bId}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={stroke}
                  strokeWidth={width}
                  strokeLinecap="round"
                  opacity={bothAlloc ? 0.95 : frontier ? 0.75 : 0.65}
                  filter={bothAlloc ? 'url(#poeGlow)' : undefined}
                />
              );
            })}

            {/* Graph Nodes */}
            {SKILL_TREE_NODES.map((node) => {
              const isAlloc = allocatedSet.has(node.id);
              const isAvail = canAllocateNode(node.id, allocatedSet, skillTree.availablePoints);
              const isAdj = isAdjacentToAllocated(node.id, allocatedSet);
              const nodeMissingReqs = !isAlloc && isAdj ? getMissingPrerequisites(node.id, allocatedSet) : [];
              const blockedByPrereq = nodeMissingReqs.length > 0;
              const isSelected = selectedId === node.id || hoveredId === node.id;
              const isMatched = matchedIds.has(node.id);
              const r = getNodeRadius(node.tier);
              const palette = BRANCH_COLORS[node.branch];

              const strokeColor = isAlloc
                ? '#ffd93b'
                : node.tier === 'unlock'
                  ? isAvail
                    ? '#38bdf8'
                    : blockedByPrereq
                      ? '#f59e0b'
                      : '#2d7aa6'
                  : isAvail
                    ? palette.stroke
                    : blockedByPrereq
                      ? '#f59e0b'
                      : '#463869';
              const fillColor = isAlloc
                ? palette.fill
                : node.tier === 'unlock'
                  ? isAvail
                    ? '#0e283b'
                    : '#13162b'
                  : isAvail
                    ? '#1a142b'
                    : '#100c1c';

              return (
                <g
                  key={node.id}
                  transform={`translate(${node.x}, ${node.y})`}
                  className="cursor-pointer"
                  onPointerEnter={() => {
                    setHoveredId(node.id);
                    setSelectedId(node.id);
                  }}
                  onPointerLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                  onClick={() => handleNodeClick(node)}
                  onContextMenu={(e) => handleNodeContextMenu(e, node)}
                >
                  {/* Search Match Ring */}
                  {isMatched && (
                    <circle
                      r={r + 12}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth={4}
                      strokeDasharray="6 4"
                    />
                  )}

                  {/* Amber dashed ring when adjacent but still missing explicit prerequisites */}
                  {blockedByPrereq && (
                    <circle
                      r={r + 9}
                      fill="none"
                      stroke="#f59e0b"
                      strokeWidth={2.5}
                      strokeDasharray="5 4"
                      opacity={0.85}
                    />
                  )}

                  {/* Selection / Frontier Halo */}
                  {(isSelected || isAvail) && (
                    <circle
                      r={r + 6}
                      fill="none"
                      stroke={isSelected ? '#fff3b0' : node.tier === 'unlock' ? '#38bdf8' : palette.stroke}
                      strokeWidth={isSelected ? 3 : 2}
                      opacity={isSelected ? 0.95 : 0.65}
                    />
                  )}

                  {/* Node Silhouette by Tier */}
                  {node.tier === 'keystone' ? (
                    <>
                      <polygon
                        points={`0,${-r - 4} ${r + 4},0 0,${r + 4} ${-r - 4},0`}
                        fill={fillColor}
                        stroke={strokeColor}
                        strokeWidth={isAlloc ? 4 : 3}
                        filter={isAlloc ? 'url(#poeGlow)' : undefined}
                      />
                      <circle
                        r={r * 0.62}
                        fill={isAlloc ? palette.stroke : '#1d1533'}
                        stroke="#090710"
                        strokeWidth={2}
                      />
                    </>
                  ) : node.tier === 'unlock' ? (
                    <>
                      <polygon
                        points={`0,${-r - 3} ${r * 0.92},${-r * 0.48} ${r * 0.92},${r * 0.48} 0,${r + 3} ${-r * 0.92},${r * 0.48} ${-r * 0.92},${-r * 0.48}`}
                        fill={fillColor}
                        stroke={strokeColor}
                        strokeWidth={isAlloc ? 4 : 3}
                        filter={isAlloc || isAvail ? 'url(#poeGlow)' : undefined}
                      />
                      <polygon
                        points={`0,${-r * 0.62} ${r * 0.56},0 0,${r * 0.62} ${-r * 0.56},0`}
                        fill={isAlloc ? '#ffd93b' : '#38bdf8'}
                        opacity={isAlloc ? 1 : isAvail ? 0.85 : 0.4}
                      />
                    </>
                  ) : node.tier === 'notable' ? (
                    <>
                      <polygon
                        points={`0,${-r} ${r * 0.86},${-r * 0.5} ${r * 0.86},${r * 0.5} 0,${r} ${-r * 0.86},${r * 0.5} ${-r * 0.86},${-r * 0.5}`}
                        fill={fillColor}
                        stroke={strokeColor}
                        strokeWidth={isAlloc ? 3.5 : 2.5}
                        filter={isAlloc ? 'url(#poeGlow)' : undefined}
                      />
                      <circle
                        r={r * 0.45}
                        fill={isAlloc ? '#ffd93b' : palette.stroke}
                        opacity={isAlloc ? 1 : 0.45}
                      />
                    </>
                  ) : node.tier === 'origin' ? (
                    <>
                      <circle
                        r={r}
                        fill="#22163b"
                        stroke="#ffd93b"
                        strokeWidth={4}
                        filter="url(#poeGlow)"
                      />
                      <polygon
                        points="0,-18 6,-6 18,0 6,6 0,18 -6,6 -18,0 -6,-6"
                        fill="#ffd93b"
                      />
                    </>
                  ) : (
                    <>
                      <circle
                        r={r}
                        fill={fillColor}
                        stroke={strokeColor}
                        strokeWidth={isAlloc ? 3 : 2}
                        filter={isAlloc ? 'url(#poeGlow)' : undefined}
                      />
                      <circle
                        r={r * 0.42}
                        fill={isAlloc ? '#ffd93b' : palette.stroke}
                        opacity={isAlloc ? 0.95 : 0.35}
                      />
                    </>
                  )}

                  {/* Always show labels for Keystones, Skill Unlocks, & Origin */}
                  {(node.tier === 'keystone' || node.tier === 'origin' || node.tier === 'unlock') && (
                    <text
                      y={r + 20}
                      textAnchor="middle"
                      fill={isAlloc ? '#ffd93b' : node.tier === 'unlock' ? '#9be0ff' : '#d7cceb'}
                      fontSize={node.tier === 'unlock' ? 11 : 12}
                      fontWeight="bold"
                      className="pointer-events-none"
                      style={{ textShadow: '0 2px 3px #000' }}
                    >
                      {node.name}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {/* Bottom-Left Zoom Controls */}
        <div
          data-no-pan="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-3 z-20 flex items-center gap-1.5 bg-[#120e1c]/92 border-2 border-[#3a2d5a] p-1 pixel-box"
        >
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - 0.14).toFixed(2))))}
            className="w-7 h-7 bg-[#211a34] hover:bg-[#31264f] border border-[#4a3a70] font-pixel text-xs text-[#ffd93b] cursor-pointer"
            aria-label="Zoom Out"
          >
            -
          </button>
          <span className="px-1.5 font-pixel text-[9px] text-[#c5badf] tabular-nums">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + 0.14).toFixed(2))))}
            className="w-7 h-7 bg-[#211a34] hover:bg-[#31264f] border border-[#4a3a70] font-pixel text-xs text-[#ffd93b] cursor-pointer"
            aria-label="Zoom In"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => {
              setPan({ x: 0, y: 0 });
              setZoom(0.68);
            }}
            className="px-2 h-7 bg-[#211a34] hover:bg-[#31264f] border border-[#4a3a70] font-pixel text-[9px] text-[#f5efdc] cursor-pointer"
          >
            CENTER
          </button>
        </div>

        {/* Bottom-Right Inspected Node Tooltip / Action Panel */}
        <div
          data-testid="skill-node-inspector"
          data-no-pan="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-3 right-3 z-20 w-[290px] sm:w-[330px] bg-[#120e1c]/96 border-2 border-[#4d3b75] p-3 pixel-box shadow-[0_8px_28px_rgba(0,0,0,0.75)]"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span
                  className="font-pixel text-[8px] px-1.5 py-0.5 border"
                  style={{
                    borderColor: BRANCH_COLORS[inspectedNode.branch].stroke,
                    color: BRANCH_COLORS[inspectedNode.branch].stroke,
                    backgroundColor: BRANCH_COLORS[inspectedNode.branch].fill,
                  }}
                >
                  {inspectedNode.tier.toUpperCase()}
                </span>
                <span className="font-pixel text-[8px] text-[#a598c4]">
                  {BRANCH_COLORS[inspectedNode.branch].label}
                </span>
              </div>
              <h3 className="mt-1 font-pixel text-xs sm:text-sm text-[#ffd93b]">
                {inspectedNode.name}
              </h3>
            </div>
            {inspectedAllocated && (
              <span className="font-pixel text-[8px] px-1.5 py-0.5 bg-[#1b3624] border border-[#52d96c] text-[#8ef5a1]">
                ACTIVE
              </span>
            )}
          </div>

          <ul className="mt-2 space-y-1 text-xs text-[#efe8d5]">
            {inspectedNode.description.map((line) => (
              <li key={line} className="flex items-start gap-1.5">
                <span className="text-[#ffd93b]">✦</span>
                <span>{line}</span>
              </li>
            ))}
          </ul>

          {inspectedNode.drawback && (
            <p className="mt-2 text-xs text-[#ff8298] border-t border-[#31264a] pt-1.5">
              ▲ Drawback: {inspectedNode.drawback}
            </p>
          )}

          {!inspectedAllocated && missingPrereqs.length > 0 && (
            <div
              data-testid="node-prereq-warning"
              className="mt-2 px-2 py-1.5 bg-[#2d1a14] border border-[#f59e0b]/80 text-[10px] text-[#ffd180]"
            >
              Requires: {missingPrereqs.map((m) => m.name).join(', ')}
            </div>
          )}

          {/* Action buttons (especially useful on mobile/touch or keyboard-only users) */}
          <div className="mt-2.5 flex items-center gap-2">
            {inspectedAllocatable && (
              <button
                type="button"
                data-testid="allocate-node-btn"
                onClick={() => onAllocate(inspectedNode.id)}
                className="flex-1 pixel-btn py-1.5 bg-[#36260d] hover:bg-[#4a3412] border-2 border-[#ffd93b] font-pixel text-[10px] text-[#ffd93b] cursor-pointer"
              >
                ALLOCATE (1 PT)
              </button>
            )}
            {inspectedRefundable && (
              <button
                type="button"
                data-testid="refund-node-btn"
                onClick={() => onRefund(inspectedNode.id)}
                className="flex-1 pixel-btn py-1.5 bg-[#2a131c] hover:bg-[#3d1a27] border-2 border-[#ff6b81] font-pixel text-[10px] text-[#ffb3c1] cursor-pointer"
              >
                REFUND (+1 PT)
              </button>
            )}
            {!inspectedAllocatable && !inspectedRefundable && !inspectedAllocated && (
              <span className="text-[10px] text-[#8d82a8]">
                {missingPrereqs.length > 0
                  ? 'Unlock required prerequisite skill(s) first.'
                  : skillTree.availablePoints <= 0
                    ? 'Need more Destruction score for Skill Points.'
                    : 'Allocate a connected neighbor node first.'}
              </span>
            )}
          </div>
        </div>

        {/* Top-Left Collapsible Active Build Summary */}
        {showStats && (
          <div
            data-no-pan="true"
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute top-3 left-3 z-20 w-[225px] bg-[#120e1c]/92 border-2 border-[#3a2d5a] p-2.5 pixel-box text-[11px] space-y-1.5"
          >
            <div className="flex items-center justify-between border-b border-[#2c2246] pb-1">
              <span className="font-pixel text-[9px] text-[#ffd93b]">BUILD SUMMARY</span>
              <span className="font-pixel text-[8px] text-[#b9add4] tabular-nums">
                {skillTree.allocatedCount}/{skillTree.totalNodes}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] tabular-nums">
              <span className="text-[#b9add4]">Move Speed</span>
              <span className="text-right text-[#6ee7b7]">{formatPct(modifiers.moveSpeedMult)}</span>
              <span className="text-[#b9add4]">Global CD</span>
              <span className="text-right text-[#c084fc]">{formatPct(modifiers.cooldownMult, true)}</span>
              <span className="text-[#b9add4]">Score & XP</span>
              <span className="text-right text-[#ffd93b]">{formatPct(modifiers.scoreMult)}</span>
              <span className="text-[#b9add4]">Slam AoE</span>
              <span className="text-right text-[#ff964f]">{formatPct(modifiers.slamRadiusMult)}</span>
              <span className="text-[#b9add4]">Slam Leap</span>
              <span className="text-right text-[#fbbf24]">{formatPct(modifiers.slamRangeMult)}</span>
              <span className="text-[#b9add4]">Leap Height</span>
              <span className="text-right text-[#fde68a]">{formatPct(modifiers.slamHeightMult)}</span>
              <span className="text-[#b9add4]">Slash AoE</span>
              <span className="text-right text-[#cfa6ff]">{formatPct(modifiers.slashRadiusMult)}</span>
              <span className="text-[#b9add4]">Wing Width</span>
              <span className="text-right text-[#ff8298]">{formatPct(modifiers.wingWidthMult)}</span>
              <span className="text-[#b9add4]">Flame Range</span>
              <span className="text-right text-[#d8a8ff]">{formatPct(modifiers.breathLengthMult)}</span>
              <span className="text-[#b9add4]">Flat Dmg</span>
              <span className="text-right text-[#fff3b0]">+{modifiers.globalDamageBonus}</span>
            </div>
            <div className="border-t border-[#2c2246] pt-1.5">
              <span className="font-pixel text-[8px] text-[#9be0ff] block mb-1">
                UNLOCKED KIT
              </span>
              <div className="flex flex-wrap gap-1">
                {unlockedKit.map((item) => (
                  <span
                    key={item.label}
                    className={`text-[9px] px-1.5 py-0.5 border ${
                      item.active
                        ? 'bg-[#122e3d] border-[#38bdf8] text-[#bfe9ff]'
                        : 'bg-[#141021] border-[#2d2347] text-[#6d628a]'
                    }`}
                  >
                    {item.active ? '✓ ' : '🔒 '}
                    {item.label}
                  </span>
                ))}
              </div>
            </div>
            {activeKeystones.length > 0 && (
              <div className="border-t border-[#2c2246] pt-1.5">
                <span className="font-pixel text-[8px] text-[#ff964f] block mb-1">
                  ACTIVE KEYSTONES
                </span>
                <div className="flex flex-wrap gap-1">
                  {activeKeystones.map((ks) => (
                    <span
                      key={ks.id}
                      className="text-[9px] px-1.5 py-0.5 bg-[#2a1a3d] border border-[#ffd93b]/70 text-[#ffd93b]"
                    >
                      {ks.name}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Bottom-Center 5-Slot Active Loadout Swap Bar */}
        <div
          data-no-pan="true"
          data-testid="loadout-swap-bar"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 hidden lg:flex flex-col items-center gap-1.5 bg-[#120e1c]/95 border-2 border-[#4d3b75] px-3 py-2 pixel-box"
        >
          {/* Unlocked Active Skills Picker */}
          <div className="flex items-center gap-1.5">
            <span className="font-pixel text-[8px] text-[#9be0ff] mr-1">
              {pendingSkill ? 'CLICK A SLOT (1-5) →' : 'LOADOUT:'}
            </span>
            {getUnlockedActiveSkills(modifiers).map((def) => {
              const eqSlot = findSkillSlot(equippedLoadout, def.id);
              const isPicking = pendingSkill === def.id;
              return (
                <button
                  key={def.id}
                  type="button"
                  onClick={() => setPendingSkill(isPicking ? null : def.id)}
                  className={`flex items-center gap-1 px-1.5 py-0.5 border text-[9px] cursor-pointer ${
                    isPicking
                      ? 'bg-[#36260d] border-[#ffd93b] text-[#ffd93b]'
                      : eqSlot !== -1
                        ? 'bg-[#1a2938] border-[#38bdf8]/75 text-[#d7f0ff]'
                        : 'bg-[#191426] border-[#3c2f5c] text-[#d6cee8] hover:border-[#ffd93b]'
                  }`}
                >
                  <SkillGlyph kind={def.icon} className="w-3 h-3" />
                  <span className="font-pixel text-[7px]">{def.shortLabel}</span>
                  {eqSlot !== -1 && (
                    <span className="text-[7px] text-[#ffd93b]">S{eqSlot + 1}</span>
                  )}
                </button>
              );
            })}
          </div>

          {/* 5 Equip Slots */}
          <div className="flex items-center gap-1.5">
            {SLOT_INDICES.map((slot) => {
              const skillId = equippedLoadout[slot];
              const def = skillId ? SKILL_REGISTRY_MAP.get(skillId) : undefined;
              const equippedCount = equippedLoadout.filter((x) => x !== null).length;
              const keyText =
                inputDevice === 'xbox'
                  ? formatXboxButton(inputConfig.xbox.slots[slot].primary)
                  : formatPcCode(inputConfig.pc.slots[slot].primary);
              const keyColor =
                inputDevice === 'xbox'
                  ? XBOX_BUTTON_COLORS[inputConfig.xbox.slots[slot].primary]
                  : '#ffd93b';

              return (
                <div
                  key={slot}
                  className={`relative flex items-center gap-1.5 px-2 py-1 border-2 min-w-[92px] ${
                    pendingSkill
                      ? 'bg-[#2a1f3d] border-[#ffd93b] cursor-pointer'
                      : def
                        ? 'bg-[#1e1730] border-[#433368]'
                        : 'bg-[#0e0b16] border-[#261d3b]'
                  }`}
                  onClick={() => {
                    if (pendingSkill) {
                      onAssignSlot(pendingSkill, slot);
                      setPendingSkill(null);
                    }
                  }}
                >
                  <span className="w-5 h-5 flex items-center justify-center bg-[#090710] border border-[#32274d] shrink-0">
                    {def ? (
                      <SkillGlyph kind={def.icon} className="w-3.5 h-3.5" />
                    ) : (
                      <LockIcon className="w-3 h-3 text-[#5f547a]" />
                    )}
                  </span>
                  <div className="leading-tight">
                    <div className="font-pixel text-[7px] text-[#faf4e1]">
                      {def ? def.shortLabel : `SLOT ${slot + 1}`}
                    </div>
                    <div
                      className="font-pixel text-[7px]"
                      style={{ color: def ? keyColor : '#6d628a' }}
                    >
                      {keyText}
                    </div>
                  </div>
                  {def && equippedCount > 1 && !pendingSkill && (
                    <button
                      type="button"
                      title={`Unequip Slot ${slot + 1}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onClearSlot(slot);
                      }}
                      className="ml-auto text-[10px] leading-none text-[#ff8298] hover:text-[#ffb3c1] cursor-pointer px-0.5"
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
