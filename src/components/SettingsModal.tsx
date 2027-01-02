import { useState } from 'react';
import {
  applyPresetToSettings,
  BloomOption,
  getDefaultGraphicsSettings,
  GraphicsSettings,
  GrassDensityOption,
  patchGraphicsSettings,
  QualityPreset,
  RenderScaleOption,
  ShadowQualityOption,
  VfxParticlesOption,
} from '../game/graphicsSettings';
import { InputConfig } from '../game/inputConfig';
import { EquippedLoadout } from '../game/skillRegistry';
import { ControlsSettingsTab } from './ControlsSettingsTab';

type SettingsTab = 'graphics' | 'controls';

interface SettingsModalProps {
  graphicsSettings: GraphicsSettings;
  inputConfig: InputConfig;
  equippedLoadout: EquippedLoadout;
  gamepadConnected: boolean;
  fps: number;
  gpuLabel?: string;
  initialTab?: SettingsTab;
  onGraphicsChange: (next: GraphicsSettings) => void;
  onInputConfigChange: (next: InputConfig) => void;
  onOpenTouchEditor: () => void;
  onListeningChange: (listening: boolean) => void;
  onClose: () => void;
}

function SegmentedRow<T extends string | number>({
  label,
  hint,
  value,
  options,
  disabled = false,
  onSelect,
}: {
  label: string;
  hint?: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  disabled?: boolean;
  onSelect: (val: T) => void;
}) {
  return (
    <div
      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 py-2 border-b border-[#271f3b] last:border-b-0 ${
        disabled ? 'opacity-45 pointer-events-none' : ''
      }`}
    >
      <div className="leading-tight">
        <div className="font-pixel text-[10px] sm:text-[11px] text-[#f6f1df] tracking-wide">
          {label}
        </div>
        {hint && <div className="text-[10px] text-[#a79bc4] mt-0.5">{hint}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={String(opt.value)}
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                onSelect(opt.value);
              }}
              className={`font-pixel text-[9px] sm:text-[10px] px-2 py-1 border-2 cursor-pointer touch-manipulation transition-colors ${
                active
                  ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b] font-bold'
                  : 'bg-[#1c162c] hover:bg-[#2a2142] border-[#392c58] text-[#dfd7f2]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  disabled = false,
  onToggle,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: (next: boolean) => void;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-3 py-2 border-b border-[#271f3b] last:border-b-0 ${
        disabled ? 'opacity-45 pointer-events-none' : ''
      }`}
    >
      <div className="leading-tight">
        <div className="font-pixel text-[10px] sm:text-[11px] text-[#f6f1df] tracking-wide">
          {label}
        </div>
        {hint && <div className="text-[10px] text-[#a79bc4] mt-0.5">{hint}</div>}
      </div>
      <button
        type="button"
        tabIndex={-1}
        role="switch"
        aria-checked={checked}
        onClick={(e) => {
          e.stopPropagation();
          e.currentTarget.blur();
          onToggle(!checked);
        }}
        className={`font-pixel text-[10px] min-w-[64px] px-2.5 py-1 border-2 cursor-pointer touch-manipulation transition-colors ${
          checked
            ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b] font-bold'
            : 'bg-[#1c162c] hover:bg-[#2a2142] border-[#392c58] text-[#b4a8d1]'
        }`}
      >
        {checked ? 'ON' : 'OFF'}
      </button>
    </div>
  );
}

export function SettingsModal({
  graphicsSettings,
  inputConfig,
  equippedLoadout,
  gamepadConnected,
  fps,
  gpuLabel,
  initialTab = 'graphics',
  onGraphicsChange,
  onInputConfigChange,
  onOpenTouchEditor,
  onListeningChange,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  const presets: Array<{ id: Exclude<QualityPreset, 'custom'>; label: string }> = [
    { id: 'low', label: 'LOW' },
    { id: 'medium', label: 'MEDIUM' },
    { id: 'high', label: 'HIGH' },
    { id: 'ultra', label: 'ULTRA' },
  ];

  const renderScaleOptions: ReadonlyArray<{ value: RenderScaleOption; label: string }> = [
    { value: 50, label: '50% RETRO' },
    { value: 75, label: '75% CRISP' },
    { value: 100, label: '100% NATIVE' },
  ];

  const shadowOptions: ReadonlyArray<{ value: ShadowQualityOption; label: string }> = [
    { value: 'off', label: 'OFF' },
    { value: 'low', label: '512' },
    { value: 'medium', label: '1024' },
    { value: 'high', label: '2048' },
    { value: 'ultra', label: '2048+' },
  ];

  const bloomOptions: ReadonlyArray<{ value: BloomOption; label: string }> = [
    { value: 'off', label: 'OFF' },
    { value: 'low', label: 'LOW' },
    { value: 'medium', label: 'MED' },
    { value: 'high', label: 'HIGH' },
  ];

  const grassOptions: ReadonlyArray<{ value: GrassDensityOption; label: string }> = [
    { value: 'low', label: 'LOW' },
    { value: 'medium', label: 'MED' },
    { value: 'high', label: 'HIGH' },
    { value: 'ultra', label: 'ULTRA' },
  ];

  const vfxOptions: ReadonlyArray<{ value: VfxParticlesOption; label: string }> = [
    { value: 'reduced', label: 'REDUCED' },
    { value: 'full', label: 'FULL' },
  ];

  const stopAll = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <div
      className="fixed inset-0 z-40 bg-[#09080e]/48 flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      data-testid="settings-modal"
      onPointerDown={stopAll}
      onMouseDown={stopAll}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-[#130f1f]/96 border-2 border-[#433368] p-4 sm:p-5 pixel-box text-[#f6f1df]"
        onPointerDown={stopAll}
        onMouseDown={stopAll}
        onClick={stopAll}
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between gap-2 pb-3 border-b-2 border-[#2d2346]">
          <div className="flex items-center gap-2">
            <h2 className="font-pixel text-base sm:text-lg text-[#ffd93b] tracking-wider">
              SETTINGS
            </h2>
            {tab === 'graphics' && (
              <span className="font-pixel text-[9px] px-1.5 py-0.5 bg-[#241b3a] border border-[#544080] text-[#d9cef5] uppercase">
                {graphicsSettings.preset}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="font-pixel tabular-nums text-[10px] text-[#9de88c] bg-[#0e0b17] border border-[#2d2346] px-2 py-0.5">
              {fps} FPS
            </span>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                onClose();
              }}
              aria-label="Close Settings"
              className="font-pixel pixel-btn bg-[#231b37] hover:bg-[#31264c] text-[#f5efdc] text-[10px] px-2 py-1 border-2 border-[#433368] cursor-pointer touch-manipulation"
            >
              X
            </button>
          </div>
        </div>

        {/* Main Tabs: GRAPHICS | CONTROLS */}
        <div className="grid grid-cols-2 gap-1.5 mt-3 mb-3">
          <button
            type="button"
            tabIndex={-1}
            data-testid="settings-tab-graphics"
            onClick={() => {
              onListeningChange(false);
              setTab('graphics');
            }}
            className={`font-pixel pixel-btn text-[10px] sm:text-xs py-2 border-2 cursor-pointer touch-manipulation ${
              tab === 'graphics'
                ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b] font-bold'
                : 'bg-[#1f1831] hover:bg-[#2c2246] border-[#3d2f5e] text-[#f5efdc]'
            }`}
          >
            GRAPHICS
          </button>
          <button
            type="button"
            tabIndex={-1}
            data-testid="settings-tab-controls"
            onClick={() => setTab('controls')}
            className={`font-pixel pixel-btn text-[10px] sm:text-xs py-2 border-2 cursor-pointer touch-manipulation ${
              tab === 'controls'
                ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b] font-bold'
                : 'bg-[#1f1831] hover:bg-[#2c2246] border-[#3d2f5e] text-[#f5efdc]'
            }`}
          >
            CONTROLS
          </button>
        </div>

        {/* === GRAPHICS TAB === */}
        {tab === 'graphics' && (
          <div data-testid="graphics-settings-modal">
            <div className="mb-3">
              <div className="text-[10px] uppercase tracking-wider text-[#b5a9d1] font-semibold mb-1.5">
                Quality Preset (Applies Live)
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {presets.map((p) => {
                  const active = graphicsSettings.preset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      tabIndex={-1}
                      data-testid={`preset-${p.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        e.currentTarget.blur();
                        onGraphicsChange(applyPresetToSettings(graphicsSettings, p.id));
                      }}
                      className={`font-pixel pixel-btn text-[10px] sm:text-xs py-2 border-2 cursor-pointer touch-manipulation ${
                        active
                          ? 'bg-[#ffd93b] border-[#fff3b0] text-[#110d1b] font-bold'
                          : 'bg-[#1f1831] hover:bg-[#2c2246] border-[#3d2f5e] text-[#f5efdc]'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="bg-[#0e0b17]/85 border border-[#2a2142] px-3 py-1">
              <SegmentedRow
                label="Render Scale"
                hint="Pixel-art sharpness vs. native detail"
                value={graphicsSettings.renderScale}
                options={renderScaleOptions}
                onSelect={(renderScale) =>
                  onGraphicsChange(patchGraphicsSettings(graphicsSettings, { renderScale }))
                }
              />
              <SegmentedRow
                label="Shadow Quality"
                hint="Camera-following texel-snapped shadow map"
                value={graphicsSettings.shadowQuality}
                options={shadowOptions}
                onSelect={(shadowQuality) =>
                  onGraphicsChange(patchGraphicsSettings(graphicsSettings, { shadowQuality }))
                }
              />
              <ToggleRow
                label="Soft Shadows"
                hint="Smooth penumbra filtering on terrain & grass"
                checked={graphicsSettings.softShadows}
                disabled={graphicsSettings.shadowQuality === 'off'}
                onToggle={(softShadows) =>
                  onGraphicsChange(patchGraphicsSettings(graphicsSettings, { softShadows }))
                }
              />
              <SegmentedRow
                label="Selective Bloom"
                hint="HDR glow on fire, eyes, sparks & molten craters"
                value={graphicsSettings.bloom}
                options={bloomOptions}
                onSelect={(bloom) =>
                  onGraphicsChange(patchGraphicsSettings(graphicsSettings, { bloom }))
                }
              />
              <ToggleRow
                label="Lighting & Fire Glow"
                hint="Dynamic combat fire point lights & cool back-rim"
                checked={graphicsSettings.dynamicLights}
                onToggle={(dynamicLights) =>
                  onGraphicsChange(patchGraphicsSettings(graphicsSettings, { dynamicLights }))
                }
              />
              <SegmentedRow
                label="Grass Density"
                hint="Chunky pixel-art voxel grass & wildflower density"
                value={graphicsSettings.grassDensity}
                options={grassOptions}
                onSelect={(grassDensity) =>
                  onGraphicsChange(patchGraphicsSettings(graphicsSettings, { grassDensity }))
                }
              />
              <SegmentedRow
                label="VFX Particles"
                hint="Smoke aura, footprints & demolition debris density"
                value={graphicsSettings.vfxParticles}
                options={vfxOptions}
                onSelect={(vfxParticles) =>
                  onGraphicsChange(patchGraphicsSettings(graphicsSettings, { vfxParticles }))
                }
              />
              <ToggleRow
                label="Show FPS Counter"
                hint="Display compact live frame-rate badge on HUD"
                checked={graphicsSettings.showFps}
                onToggle={(showFps) => onGraphicsChange({ ...graphicsSettings, showFps })}
              />
            </div>

            {gpuLabel && (
              <div className="mt-2.5 flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#0e0b17]/90 border border-[#271f3b] text-[10px]">
                <span className="text-[#9f93bf] uppercase tracking-wide shrink-0">Active GPU</span>
                <span className="font-mono text-[#e5dcf8] truncate" title={gpuLabel}>
                  {gpuLabel}
                </span>
              </div>
            )}
          </div>
        )}

        {/* === CONTROLS TAB === */}
        {tab === 'controls' && (
          <ControlsSettingsTab
            inputConfig={inputConfig}
            equippedLoadout={equippedLoadout}
            gamepadConnected={gamepadConnected}
            onChange={onInputConfigChange}
            onOpenTouchEditor={onOpenTouchEditor}
            onListeningChange={onListeningChange}
          />
        )}

        {/* Footer Actions */}
        <div className="mt-4 flex items-center justify-between gap-2">
          {tab === 'graphics' ? (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                onGraphicsChange(getDefaultGraphicsSettings());
              }}
              className="font-pixel pixel-btn bg-[#1c162c] hover:bg-[#2a2142] text-[#cfc5e8] text-[10px] px-3 py-2 border-2 border-[#392c58] cursor-pointer touch-manipulation"
            >
              RESET GRAPHICS
            </button>
          ) : (
            <span className="text-[10px] text-[#9b8fb8]">
              Changes save automatically
            </span>
          )}

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              onClose();
            }}
            className="font-pixel pixel-btn bg-[#ffd93b] hover:bg-[#ffe56e] text-[#110d1b] font-bold text-xs px-4 py-2 border-2 border-[#09080e] cursor-pointer touch-manipulation"
          >
            CLOSE [ESC]
          </button>
        </div>
      </div>
    </div>
  );
}
