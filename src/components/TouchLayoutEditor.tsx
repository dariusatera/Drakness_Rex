import { PointerEvent as ReactPointerEvent, useRef, useState } from 'react';
import {
  clampTouchOpacity,
  clampTouchPct,
  clampTouchScale,
  getDefaultTouchLayout,
  TouchLayoutConfig,
} from '../game/inputConfig';
import {
  EquippedLoadout,
  SKILL_REGISTRY_MAP,
  SLOT_INDICES,
  SlotIndex,
} from '../game/skillRegistry';

interface TouchLayoutEditorProps {
  initialLayout: TouchLayoutConfig;
  equippedLoadout: EquippedLoadout;
  onSave: (layout: TouchLayoutConfig) => void;
  onCancel: () => void;
}

type DragTarget = 'joystick' | SlotIndex;

export function TouchLayoutEditor({
  initialLayout,
  equippedLoadout,
  onSave,
  onCancel,
}: TouchLayoutEditorProps) {
  const [layout, setLayout] = useState<TouchLayoutConfig>(() => ({
    scale: initialLayout.scale,
    opacity: initialLayout.opacity,
    joystick: { ...initialLayout.joystick },
    slots: initialLayout.slots.map((s) => ({ ...s })) as TouchLayoutConfig['slots'],
  }));
  const [dragging, setDragging] = useState<DragTarget | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const updatePosFromPointer = (target: DragTarget, clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xPct = clampTouchPct(((clientX - rect.left) / rect.width) * 100);
    const yPct = clampTouchPct(((clientY - rect.top) / rect.height) * 100);

    setLayout((prev) => {
      if (target === 'joystick') {
        return { ...prev, joystick: { xPct, yPct } };
      }
      const slots = prev.slots.map((p, i) =>
        i === target ? { xPct, yPct } : p,
      ) as TouchLayoutConfig['slots'];
      return { ...prev, slots };
    });
  };

  const handleDragStart = (target: DragTarget) => (e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(target);
    e.currentTarget.setPointerCapture(e.pointerId);
    updatePosFromPointer(target, e.clientX, e.clientY);
  };

  const handleDragMove = (target: DragTarget) => (e: ReactPointerEvent<HTMLElement>) => {
    if (dragging !== target) return;
    e.preventDefault();
    e.stopPropagation();
    updatePosFromPointer(target, e.clientX, e.clientY);
  };

  const handleDragEnd = (e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(null);
  };

  return (
    <div
      ref={stageRef}
      data-testid="touch-layout-editor"
      className="fixed inset-0 z-50 bg-[#090710]/78 backdrop-blur-[2px] select-none touch-none overflow-hidden"
    >
      {/* Top Toolbar */}
      <div className="absolute top-3 inset-x-3 flex flex-wrap items-center justify-between gap-2 bg-[#120e1c]/95 border-2 border-[#38bdf8] px-3 py-2 pixel-box z-30">
        <div>
          <h3 className="font-pixel text-xs text-[#ffd93b]">CUSTOMIZE TOUCH BUTTONS</h3>
          <p className="text-[10px] text-[#b9add4]">
            Drag the joystick or any of the 5 skill buttons anywhere on screen
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-[10px]">
            <span className="font-pixel text-[9px] text-[#f5efdc]">SCALE</span>
            <input
              type="range"
              min={75}
              max={135}
              value={Math.round(layout.scale * 100)}
              onChange={(e) =>
                setLayout((prev) => ({
                  ...prev,
                  scale: clampTouchScale(Number(e.target.value) / 100),
                }))
              }
              className="w-20 accent-[#ffd93b]"
            />
            <span className="font-pixel text-[9px] text-[#ffd93b] tabular-nums w-8">
              {Math.round(layout.scale * 100)}%
            </span>
          </label>

          <label className="flex items-center gap-1.5 text-[10px]">
            <span className="font-pixel text-[9px] text-[#f5efdc]">OPACITY</span>
            <input
              type="range"
              min={40}
              max={100}
              value={Math.round(layout.opacity * 100)}
              onChange={(e) =>
                setLayout((prev) => ({
                  ...prev,
                  opacity: clampTouchOpacity(Number(e.target.value) / 100),
                }))
              }
              className="w-20 accent-[#c084fc]"
            />
            <span className="font-pixel text-[9px] text-[#c084fc] tabular-nums w-8">
              {Math.round(layout.opacity * 100)}%
            </span>
          </label>

          <button
            type="button"
            onClick={() => setLayout(getDefaultTouchLayout())}
            className="font-pixel pixel-btn px-2.5 py-1.5 bg-[#231b37] border-2 border-[#433368] text-[9px] text-[#f5efdc] cursor-pointer"
          >
            RESET DEFAULT
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="font-pixel pixel-btn px-2.5 py-1.5 bg-[#2a131c] border-2 border-[#6e2c3b] text-[9px] text-[#ffb3c1] cursor-pointer"
          >
            CANCEL
          </button>
          <button
            type="button"
            data-testid="save-touch-layout-btn"
            onClick={() => onSave(layout)}
            className="font-pixel pixel-btn px-3 py-1.5 bg-[#ffd93b] border-2 border-[#09080e] text-[9px] text-[#110d1b] font-bold cursor-pointer"
          >
            SAVE LAYOUT
          </button>
        </div>
      </div>

      {/* Subtle grid guide */}
      <div
        className="absolute inset-0 pointer-events-none opacity-15"
        style={{
          backgroundImage:
            'linear-gradient(to right, #c084fc 1px, transparent 1px), linear-gradient(to bottom, #c084fc 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
        aria-hidden="true"
      />

      {/* Draggable Virtual Joystick */}
      <div
        role="button"
        aria-label="Drag Virtual Joystick"
        onPointerDown={handleDragStart('joystick')}
        onPointerMove={handleDragMove('joystick')}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        style={{
          left: `${layout.joystick.xPct}%`,
          top: `${layout.joystick.yPct}%`,
          opacity: layout.opacity,
          transform: `translate(-50%, -50%) scale(${layout.scale})`,
        }}
        className={`absolute w-[108px] h-[108px] rounded-full border-2 flex flex-col items-center justify-center cursor-move touch-none ${
          dragging === 'joystick'
            ? 'bg-[#2a1d47]/85 border-[#ffd93b]'
            : 'bg-[#171226]/75 border-[#38bdf8]'
        }`}
      >
        <span className="w-10 h-10 rounded-full border-2 border-[#c084fc] bg-[#2a2042]/90" />
        <span className="mt-1 font-pixel text-[8px] text-[#bfe9ff]">JOYSTICK</span>
      </div>

      {/* Draggable 5 Skill Buttons */}
      {SLOT_INDICES.map((slot) => {
        const pos = layout.slots[slot];
        const skillId = equippedLoadout[slot];
        const def = skillId ? SKILL_REGISTRY_MAP.get(skillId) : undefined;
        const size = slot === 0 ? 70 : 54;
        return (
          <div
            key={slot}
            role="button"
            aria-label={`Drag Skill Slot ${slot + 1}`}
            onPointerDown={handleDragStart(slot)}
            onPointerMove={handleDragMove(slot)}
            onPointerUp={handleDragEnd}
            onPointerCancel={handleDragEnd}
            style={{
              left: `${pos.xPct}%`,
              top: `${pos.yPct}%`,
              width: size,
              height: size,
              opacity: layout.opacity,
              transform: `translate(-50%, -50%) scale(${layout.scale})`,
            }}
            className={`absolute rounded-full border-2 flex flex-col items-center justify-center cursor-move touch-none text-center ${
              dragging === slot
                ? 'bg-[#36260d]/92 border-[#ffd93b]'
                : def
                  ? 'bg-[#211a34]/88 border-[#ffd93b]/85'
                  : 'bg-[#141022]/85 border-[#6d628a]'
            }`}
          >
            <span className="font-pixel text-[7px] text-[#c084fc]">S{slot + 1}</span>
            <span className="font-pixel text-[7px] text-[#faf4e1] leading-tight mt-0.5">
              {def ? def.shortLabel : 'EMPTY'}
            </span>
          </div>
        );
      })}
    </div>
  );
}
