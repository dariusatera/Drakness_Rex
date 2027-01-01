import { useEffect, useState } from 'react';
import { detectPressedXboxButton } from '../game/gamepad';
import {
  clampTouchOpacity,
  clampTouchScale,
  formatPcCode,
  formatXboxButton,
  getDefaultInputConfig,
  InputConfig,
  mouseButtonToCode,
  PcUtilityOrMoveTarget,
  rebindPcSlot,
  rebindPcUtilityOrMove,
  rebindXboxSlot,
  rebindXboxUtility,
  TouchVisibilityMode,
  XBOX_BUTTON_COLORS,
  XboxButtonId,
  XboxUtilityTarget,
} from '../game/inputConfig';
import {
  EquippedLoadout,
  SKILL_REGISTRY_MAP,
  SLOT_INDICES,
  SlotIndex,
} from '../game/skillRegistry';

interface ControlsSettingsTabProps {
  inputConfig: InputConfig;
  equippedLoadout: EquippedLoadout;
  gamepadConnected: boolean;
  onChange: (next: InputConfig) => void;
  onOpenTouchEditor: () => void;
  onListeningChange: (listening: boolean) => void;
}

type ControlsSubTab = 'pc' | 'xbox' | 'touch';

type ListeningTarget =
  | { kind: 'pc_slot'; slot: SlotIndex; which: 'primary' | 'secondary' }
  | { kind: 'pc_util'; target: PcUtilityOrMoveTarget }
  | { kind: 'xbox_slot'; slot: SlotIndex; which: 'primary' | 'secondary' }
  | { kind: 'xbox_util'; target: XboxUtilityTarget };

function XboxGlyph({ btn }: { btn: XboxButtonId | null }) {
  if (!btn) return <span className="text-[#786d94]">—</span>;
  const color = XBOX_BUTTON_COLORS[btn];
  return (
    <span className="font-bold tracking-wider" style={{ color }}>
      {formatXboxButton(btn)}
    </span>
  );
}

export function ControlsSettingsTab({
  inputConfig,
  equippedLoadout,
  gamepadConnected,
  onChange,
  onOpenTouchEditor,
  onListeningChange,
}: ControlsSettingsTabProps) {
  const [subTab, setSubTab] = useState<ControlsSubTab>('pc');
  const [listening, setListening] = useState<ListeningTarget | null>(null);

  useEffect(() => {
    onListeningChange(listening !== null);
    return () => {
      onListeningChange(false);
    };
  }, [listening, onListeningChange]);

  // PC Keyboard + Mouse button capture listener
  useEffect(() => {
    if (!listening || (listening.kind !== 'pc_slot' && listening.kind !== 'pc_util')) {
      return;
    }

    const commit = (code: string) => {
      if (listening.kind === 'pc_slot') {
        onChange(rebindPcSlot(inputConfig, listening.slot, listening.which, code));
      } else {
        onChange(rebindPcUtilityOrMove(inputConfig, listening.target, code));
      }
      setListening(null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.code === 'Escape') {
        setListening(null);
        return;
      }
      commit(e.code);
    };

    const onMouseDown = (e: MouseEvent) => {
      // Allow clicking outside button on same element? Wait a tick after opening capture
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const code = mouseButtonToCode(e.button);
      if (!code) return;
      commit(code);
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    // Defer listener registration by one macrotask so the opening click itself is not captured
    const timer = window.setTimeout(() => {
      window.addEventListener('keydown', onKeyDown, { capture: true });
      window.addEventListener('mousedown', onMouseDown, { capture: true });
      window.addEventListener('contextmenu', onContextMenu, { capture: true });
    }, 60);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('mousedown', onMouseDown, { capture: true });
      window.removeEventListener('contextmenu', onContextMenu, { capture: true });
    };
  }, [listening, inputConfig, onChange]);

  // Xbox Controller live button polling capture
  useEffect(() => {
    if (!listening || (listening.kind !== 'xbox_slot' && listening.kind !== 'xbox_util')) {
      return;
    }

    let active = true;
    let rafId = 0;
    let armed = false;

    const onEsc = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setListening(null);
      }
    };
    window.addEventListener('keydown', onEsc, { capture: true });

    const pollLoop = () => {
      if (!active) return;
      const pressed = detectPressedXboxButton();
      // Wait until all buttons are released first so the button that opened the modal isn't captured immediately
      if (!armed) {
        if (!pressed) armed = true;
      } else if (pressed) {
        if (listening.kind === 'xbox_slot') {
          onChange(rebindXboxSlot(inputConfig, listening.slot, listening.which, pressed));
        } else {
          onChange(rebindXboxUtility(inputConfig, listening.target, pressed));
        }
        setListening(null);
        return;
      }
      rafId = requestAnimationFrame(pollLoop);
    };

    rafId = requestAnimationFrame(pollLoop);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onEsc, { capture: true });
    };
  }, [listening, inputConfig, onChange]);

  const isListening = (check: ListeningTarget): boolean => {
    if (!listening || listening.kind !== check.kind) return false;
    if (check.kind === 'pc_slot' && listening.kind === 'pc_slot') {
      return listening.slot === check.slot && listening.which === check.which;
    }
    if (check.kind === 'pc_util' && listening.kind === 'pc_util') {
      return listening.target === check.target;
    }
    if (check.kind === 'xbox_slot' && listening.kind === 'xbox_slot') {
      return listening.slot === check.slot && listening.which === check.which;
    }
    if (check.kind === 'xbox_util' && listening.kind === 'xbox_util') {
      return listening.target === check.target;
    }
    return false;
  };

  const renderSlotLabel = (slot: SlotIndex): string => {
    const id = equippedLoadout[slot];
    const def = id ? SKILL_REGISTRY_MAP.get(id) : undefined;
    return def ? `Slot ${slot + 1} · ${def.shortLabel}` : `Slot ${slot + 1} · EMPTY`;
  };

  const pcMoveRows: Array<{ label: string; target: PcUtilityOrMoveTarget; value: string }> = [
    { label: 'Move Up', target: 'moveUp', value: inputConfig.pc.moveUp },
    { label: 'Move Down', target: 'moveDown', value: inputConfig.pc.moveDown },
    { label: 'Move Left', target: 'moveLeft', value: inputConfig.pc.moveLeft },
    { label: 'Move Right', target: 'moveRight', value: inputConfig.pc.moveRight },
    { label: 'Run / Sprint', target: 'sprint', value: inputConfig.pc.sprint },
  ];

  const pcUtilRows: Array<{ label: string; target: PcUtilityOrMoveTarget; value: string | null }> = [
    { label: 'Skill Tree', target: 'skillTreePrimary', value: inputConfig.pc.skillTree.primary },
    { label: 'Skill Tree (Alt)', target: 'skillTreeSecondary', value: inputConfig.pc.skillTree.secondary },
    { label: 'Pause', target: 'pausePrimary', value: inputConfig.pc.pause.primary },
    { label: 'Reset Farm', target: 'resetFarm', value: inputConfig.pc.resetFarm },
    { label: 'Mute Audio', target: 'mute', value: inputConfig.pc.mute },
    { label: 'Fullscreen', target: 'fullscreen', value: inputConfig.pc.fullscreen },
    { label: 'Camera (ISO/TPP)', target: 'cameraToggle', value: inputConfig.pc.cameraToggle },
  ];

  const touchModes: Array<{ id: TouchVisibilityMode; label: string }> = [
    { id: 'auto', label: 'AUTO' },
    { id: 'on', label: 'ALWAYS ON' },
    { id: 'off', label: 'OFF' },
  ];

  return (
    <div className="space-y-3" data-testid="controls-settings-tab">
      {/* Input Mode Sub-Tabs */}
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            { id: 'pc', label: 'PC KEYBINDS' },
            { id: 'xbox', label: 'XBOX PAD' },
            { id: 'touch', label: 'TOUCH LAYOUT' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            tabIndex={-1}
            data-testid={`controls-subtab-${t.id}`}
            onClick={(e) => {
              e.stopPropagation();
              setListening(null);
              setSubTab(t.id);
            }}
            className={`font-pixel pixel-btn text-[9px] sm:text-[10px] py-1.5 border-2 cursor-pointer touch-manipulation ${
              subTab === t.id
                ? 'bg-[#2e2048] border-[#ffd93b] text-[#ffd93b]'
                : 'bg-[#1a1428] hover:bg-[#261d3b] border-[#362954] text-[#cfc5e8]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Live Rebind Prompt Banner */}
      {listening && (
        <div
          data-testid="rebind-listening-banner"
          className="px-3 py-2 bg-[#36260d] border-2 border-[#ffd93b] text-[#fff3b0] text-[11px] font-semibold flex items-center justify-between gap-2 animate-pulse"
        >
          <span>
            {listening.kind.startsWith('pc')
              ? 'LISTENING... Press any key or mouse button (ESC to cancel)'
              : 'LISTENING... Press any Xbox button / trigger / D-Pad (ESC to cancel)'}
          </span>
          <button
            type="button"
            onClick={() => setListening(null)}
            className="font-pixel text-[9px] px-2 py-0.5 bg-[#1b1207] border border-[#ffd93b] text-[#ffd93b] cursor-pointer"
          >
            CANCEL
          </button>
        </div>
      )}

      {/* === SUB-TAB: PC KEYBOARD & MOUSE === */}
      {subTab === 'pc' && (
        <div className="space-y-2.5">
          {/* 5 Skill Slots */}
          <div className="bg-[#0e0b17]/85 border border-[#2a2142] px-3 py-2">
            <div className="font-pixel text-[9px] text-[#ffd93b] mb-1.5">
              5 ACTIVE SKILL SLOTS (CONFLICTS AUTO-SWAP)
            </div>
            <div className="space-y-1.5">
              {SLOT_INDICES.map((slot) => {
                const bind = inputConfig.pc.slots[slot];
                const pActive = isListening({ kind: 'pc_slot', slot, which: 'primary' });
                const sActive = isListening({ kind: 'pc_slot', slot, which: 'secondary' });
                return (
                  <div
                    key={slot}
                    className="flex items-center justify-between gap-2 text-[10px] border-b border-[#201833] pb-1 last:border-b-0 last:pb-0"
                  >
                    <span className="font-pixel text-[9px] text-[#f5efdc]">
                      {renderSlotLabel(slot)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        tabIndex={-1}
                        data-testid={`pc-bind-slot-${slot}-primary`}
                        onClick={() =>
                          setListening({ kind: 'pc_slot', slot, which: 'primary' })
                        }
                        className={`font-pixel text-[9px] min-w-[66px] px-2 py-1 border-2 cursor-pointer ${
                          pActive
                            ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b]'
                            : 'bg-[#1c162c] hover:bg-[#2a2142] border-[#433368] text-[#ffd93b]'
                        }`}
                      >
                        {pActive ? '...' : formatPcCode(bind.primary)}
                      </button>
                      <button
                        type="button"
                        tabIndex={-1}
                        data-testid={`pc-bind-slot-${slot}-secondary`}
                        onClick={() =>
                          setListening({ kind: 'pc_slot', slot, which: 'secondary' })
                        }
                        className={`font-pixel text-[9px] min-w-[54px] px-2 py-1 border-2 cursor-pointer ${
                          sActive
                            ? 'bg-[#c084fc] border-[#fff3b0] text-[#110d1b]'
                            : 'bg-[#161124] hover:bg-[#241b3a] border-[#32274d] text-[#b9add4]'
                        }`}
                      >
                        {sActive ? '...' : formatPcCode(bind.secondary)}
                      </button>
                      {bind.secondary && (
                        <button
                          type="button"
                          tabIndex={-1}
                          title="Clear secondary bind"
                          onClick={() =>
                            onChange(rebindPcSlot(inputConfig, slot, 'secondary', null))
                          }
                          className="font-pixel text-[9px] px-1.5 py-1 bg-[#24131c] border border-[#5c2635] text-[#ff9bb0] cursor-pointer"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Movement & Utility */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="bg-[#0e0b17]/85 border border-[#2a2142] px-3 py-2 space-y-1.5">
              <div className="font-pixel text-[9px] text-[#6ee7b7] mb-1">
                MOVEMENT (+ ARROWS FALLBACK)
              </div>
              {pcMoveRows.map((row) => {
                const active = isListening({ kind: 'pc_util', target: row.target });
                return (
                  <div key={row.target} className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[#d6cee8]">{row.label}</span>
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() =>
                        setListening({ kind: 'pc_util', target: row.target })
                      }
                      className={`font-pixel text-[9px] min-w-[60px] px-2 py-0.5 border-2 cursor-pointer ${
                        active
                          ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b]'
                          : 'bg-[#1c162c] hover:bg-[#2a2142] border-[#392c58] text-[#f5efdc]'
                      }`}
                    >
                      {active ? '...' : formatPcCode(row.value)}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="bg-[#0e0b17]/85 border border-[#2a2142] px-3 py-2 space-y-1.5">
              <div className="font-pixel text-[9px] text-[#c084fc] mb-1">UTILITY</div>
              {pcUtilRows.map((row) => {
                const active = isListening({ kind: 'pc_util', target: row.target });
                return (
                  <div key={row.target} className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[#d6cee8]">{row.label}</span>
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() =>
                        setListening({ kind: 'pc_util', target: row.target })
                      }
                      className={`font-pixel text-[9px] min-w-[60px] px-2 py-0.5 border-2 cursor-pointer ${
                        active
                          ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b]'
                          : 'bg-[#1c162c] hover:bg-[#2a2142] border-[#392c58] text-[#f5efdc]'
                      }`}
                    >
                      {active ? '...' : formatPcCode(row.value)}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* === SUB-TAB: XBOX CONTROLLER === */}
      {subTab === 'xbox' && (
        <div className="space-y-2.5">
          <div
            className={`flex items-center gap-2 px-3 py-1.5 border text-[10px] ${
              gamepadConnected
                ? 'bg-[#122618] border-[#52d96c]/75 text-[#b8f7c4]'
                : 'bg-[#191426] border-[#392c58] text-[#b4a8d1]'
            }`}
          >
            <span
              className={`w-2 h-2 inline-block ${
                gamepadConnected ? 'bg-[#52d96c]' : 'bg-[#756991]'
              }`}
            />
            <span>
              {gamepadConnected
                ? 'Xbox Controller Connected — Click any bind and press a controller button or trigger.'
                : 'No controller detected yet. Connect an Xbox pad (USB/Bluetooth) and press any button.'}
            </span>
          </div>

          <div className="bg-[#0e0b17]/85 border border-[#2a2142] px-3 py-2 space-y-1.5">
            <div className="font-pixel text-[9px] text-[#ffd93b] mb-1">
              5 ACTIVE SKILL SLOTS (LEFT STICK MOVE · RIGHT STICK AIM)
            </div>
            {SLOT_INDICES.map((slot) => {
              const bind = inputConfig.xbox.slots[slot];
              const pActive = isListening({ kind: 'xbox_slot', slot, which: 'primary' });
              const sActive = isListening({ kind: 'xbox_slot', slot, which: 'secondary' });
              return (
                <div
                  key={slot}
                  className="flex items-center justify-between gap-2 text-[10px] border-b border-[#201833] pb-1 last:border-b-0 last:pb-0"
                >
                  <span className="font-pixel text-[9px] text-[#f5efdc]">
                    {renderSlotLabel(slot)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      tabIndex={-1}
                      data-testid={`xbox-bind-slot-${slot}-primary`}
                      onClick={() =>
                        setListening({ kind: 'xbox_slot', slot, which: 'primary' })
                      }
                      className={`font-pixel text-[9px] min-w-[62px] px-2 py-1 border-2 cursor-pointer ${
                        pActive
                          ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b]'
                          : 'bg-[#1c162c] hover:bg-[#2a2142] border-[#433368]'
                      }`}
                    >
                      {pActive ? '...' : <XboxGlyph btn={bind.primary} />}
                    </button>
                    <button
                      type="button"
                      tabIndex={-1}
                      data-testid={`xbox-bind-slot-${slot}-secondary`}
                      onClick={() =>
                        setListening({ kind: 'xbox_slot', slot, which: 'secondary' })
                      }
                      className={`font-pixel text-[9px] min-w-[56px] px-2 py-1 border-2 cursor-pointer ${
                        sActive
                          ? 'bg-[#c084fc] border-[#fff3b0] text-[#110d1b]'
                          : 'bg-[#161124] hover:bg-[#241b3a] border-[#32274d]'
                      }`}
                    >
                      {sActive ? '...' : <XboxGlyph btn={bind.secondary} />}
                    </button>
                    {bind.secondary && (
                      <button
                        type="button"
                        tabIndex={-1}
                        title="Clear secondary bind"
                        onClick={() =>
                          onChange(rebindXboxSlot(inputConfig, slot, 'secondary', null))
                        }
                        className="font-pixel text-[9px] px-1.5 py-1 bg-[#24131c] border border-[#5c2635] text-[#ff9bb0] cursor-pointer"
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-[#0e0b17]/85 border border-[#2a2142] px-3 py-2 grid grid-cols-2 gap-x-4 gap-y-1.5">
            {(
              [
                { label: 'Skill Tree', target: 'skillTreePrimary', value: inputConfig.xbox.skillTree.primary },
                { label: 'Skill Tree (Alt)', target: 'skillTreeSecondary', value: inputConfig.xbox.skillTree.secondary },
                { label: 'Pause', target: 'pausePrimary', value: inputConfig.xbox.pause.primary },
                { label: 'Sprint Toggle', target: 'sprint', value: inputConfig.xbox.sprint },
              ] as const
            ).map((row) => {
              const active = isListening({ kind: 'xbox_util', target: row.target });
              return (
                <div key={row.target} className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-[#d6cee8]">{row.label}</span>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() =>
                      setListening({ kind: 'xbox_util', target: row.target })
                    }
                    className={`font-pixel text-[9px] min-w-[58px] px-2 py-0.5 border-2 cursor-pointer ${
                      active
                        ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b]'
                        : 'bg-[#1c162c] hover:bg-[#2a2142] border-[#392c58]'
                    }`}
                  >
                    {active ? '...' : <XboxGlyph btn={row.value} />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* === SUB-TAB: TOUCH / ON-SCREEN BUTTONS === */}
      {subTab === 'touch' && (
        <div className="bg-[#0e0b17]/85 border border-[#2a2142] px-3 py-3 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <div className="font-pixel text-[10px] text-[#f5efdc]">
                On-Screen Touch Controls
              </div>
              <div className="text-[10px] text-[#a79bc4]">
                Show virtual joystick & 5 skill buttons (works on Android & PC test)
              </div>
            </div>
            <div className="flex items-center gap-1">
              {touchModes.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  tabIndex={-1}
                  data-testid={`touch-mode-${m.id}`}
                  onClick={() => onChange({ ...inputConfig, touchMode: m.id })}
                  className={`font-pixel text-[9px] px-2 py-1 border-2 cursor-pointer ${
                    inputConfig.touchMode === m.id
                      ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b] font-bold'
                      : 'bg-[#1c162c] hover:bg-[#2a2142] border-[#392c58] text-[#dfd7f2]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 border-t border-[#271f3b] pt-2.5">
            <label className="block">
              <div className="flex justify-between text-[10px] mb-1">
                <span className="font-pixel text-[9px] text-[#f5efdc]">Button Scale</span>
                <span className="font-pixel text-[9px] text-[#ffd93b] tabular-nums">
                  {Math.round(inputConfig.touchLayout.scale * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={75}
                max={135}
                value={Math.round(inputConfig.touchLayout.scale * 100)}
                onChange={(e) =>
                  onChange({
                    ...inputConfig,
                    touchLayout: {
                      ...inputConfig.touchLayout,
                      scale: clampTouchScale(Number(e.target.value) / 100),
                    },
                  })
                }
                className="w-full accent-[#ffd93b] cursor-pointer"
              />
            </label>

            <label className="block">
              <div className="flex justify-between text-[10px] mb-1">
                <span className="font-pixel text-[9px] text-[#f5efdc]">Button Opacity</span>
                <span className="font-pixel text-[9px] text-[#ffd93b] tabular-nums">
                  {Math.round(inputConfig.touchLayout.opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={40}
                max={100}
                value={Math.round(inputConfig.touchLayout.opacity * 100)}
                onChange={(e) =>
                  onChange({
                    ...inputConfig,
                    touchLayout: {
                      ...inputConfig.touchLayout,
                      opacity: clampTouchOpacity(Number(e.target.value) / 100),
                    },
                  })
                }
                className="w-full accent-[#c084fc] cursor-pointer"
              />
            </label>
          </div>

          <button
            type="button"
            tabIndex={-1}
            data-testid="open-touch-editor-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTouchEditor();
            }}
            className="w-full font-pixel pixel-btn py-2.5 bg-[#2a1d47] hover:bg-[#3a2863] border-2 border-[#38bdf8] text-[#bfe9ff] text-[10px] sm:text-xs cursor-pointer"
          >
            CUSTOMIZE BUTTONS (DRAG & DROP)
          </button>
        </div>
      )}

      {/* Reset Controls Action */}
      <div className="flex justify-end pt-1">
        <button
          type="button"
          tabIndex={-1}
          data-testid="reset-controls-btn"
          onClick={() => {
            setListening(null);
            onChange(getDefaultInputConfig());
          }}
          className="font-pixel pixel-btn bg-[#24131c] hover:bg-[#361b29] text-[#ffb3c1] text-[9px] px-3 py-1.5 border-2 border-[#6e2c3b] cursor-pointer"
        >
          RESET CONTROLS TO DEFAULT
        </button>
      </div>
    </div>
  );
}
