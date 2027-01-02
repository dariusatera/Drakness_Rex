import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { PauseModal } from './components/PauseModal';
import { SettingsModal } from './components/SettingsModal';
import { SkillTreeModal } from './components/SkillTreeModal';
import { TitleOverlay } from './components/TitleOverlay';
import { TouchControls } from './components/TouchControls';
import { TouchLayoutEditor } from './components/TouchLayoutEditor';
import { useFullscreen } from './hooks/useFullscreen';
import {
  GraphicsSettings,
  loadGraphicsSettings,
  saveGraphicsSettings,
} from './game/graphicsSettings';
import {
  InputConfig,
  loadInputConfig,
  saveInputConfig,
  TouchLayoutConfig,
} from './game/inputConfig';
import { createInitialDestructionStats } from './game/rules';
import {
  ActiveSkillId,
  createInitialLoadout,
  SlotIndex,
} from './game/skillRegistry';
import {
  ORIGIN_NODE_ID,
  SKILL_TREE_NODES,
  STARTING_SKILL_POINTS,
  destructionForLevel,
} from './game/skillTree';
import { SmokeBeastEngine } from './game/SmokeBeastEngine';
import { GamePhase, HudSnapshot, SKILL_COOLDOWNS } from './game/types';

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    (navigator.maxTouchPoints ?? 0) > 0
  );
}

function getInitialPhase(): GamePhase {
  if (typeof window === 'undefined') return 'title';
  const params = new URLSearchParams(window.location.search);
  return params.get('autostart') === '1' ? 'playing' : 'title';
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SmokeBeastEngine | null>(null);
  const initialPhase = useRef<GamePhase>(getInitialPhase());
  const settingsReturnPhaseRef = useRef<GamePhase>('playing');
  const skillTreeReturnPhaseRef = useRef<GamePhase>('playing');

  const [graphicsSettings, setGraphicsSettings] = useState<GraphicsSettings>(() =>
    loadGraphicsSettings(),
  );
  const [inputConfig, setInputConfig] = useState<InputConfig>(() => loadInputConfig());
  const initialGraphicsRef = useRef<GraphicsSettings>(graphicsSettings);
  const initialInputConfigRef = useRef<InputConfig>(inputConfig);

  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [skillTreeOpen, setSkillTreeOpen] = useState<boolean>(false);
  const [touchEditorOpen, setTouchEditorOpen] = useState<boolean>(false);
  const [rebindListening, setRebindListening] = useState<boolean>(false);
  const [gpuLabel, setGpuLabel] = useState<string>('');

  const [touchAutoDetected, setTouchAutoDetected] = useState<boolean>(() =>
    detectTouchDevice(),
  );

  const [hud, setHud] = useState<HudSnapshot>(() => ({
    phase: initialPhase.current,
    action: 'idle',
    cooldowns: { slam: 0, slash: 0, dash: 0, bite: 0, breath: 0 },
    maxCooldowns: SKILL_COOLDOWNS,
    destruction: createInitialDestructionStats(),
    muted: false,
    combo: 0,
    inputDevice: 'keyboard',
    gamepadConnected: false,
    breathCharge: 0,
    breathCharging: false,
    breathFiring: false,
    slamCharge: 0,
    slamCharging: false,
    slamStage: 1,
    wingComboReady: false,
    dashStage: 1,
    fps: 60,
    skillTree: {
      level: 1,
      availablePoints: STARTING_SKILL_POINTS,
      allocatedCount: 0,
      totalNodes: SKILL_TREE_NODES.length - 1,
      xpProgress: 0,
      nextLevelScore: destructionForLevel(2),
      allocatedIds: [ORIGIN_NODE_ID],
    },
    unlockedSkills: {
      bite: true,
      slash: false,
      dash: false,
      slam: false,
      slamStage2: false,
      wingCombo: false,
      breath: false,
    },
    equippedLoadout: createInitialLoadout(),
    cameraMode: 'iso',
    pointerLocked: false,
    cataclysmCinematic: 0,
  }));

  const touchControlsEnabled =
    inputConfig.touchMode === 'on'
      ? true
      : inputConfig.touchMode === 'off'
        ? false
        : touchAutoDetected;

  const touchControlsEnabledRef = useRef<boolean>(touchControlsEnabled);
  touchControlsEnabledRef.current = touchControlsEnabled;

  const {
    isFullscreen,
    isSupported: fullscreenSupported,
    toggleFullscreen,
  } = useFullscreen();

  const toggleSkillTreeRef = useRef<() => void>(() => {});
  const rebindListeningRef = useRef<boolean>(false);
  const settingsOpenRef = useRef<boolean>(false);
  const skillTreeOpenRef = useRef<boolean>(false);
  const touchEditorOpenRef = useRef<boolean>(false);
  const phaseRef = useRef<GamePhase>(hud.phase);

  rebindListeningRef.current = rebindListening;
  settingsOpenRef.current = settingsOpen;
  skillTreeOpenRef.current = skillTreeOpen;
  touchEditorOpenRef.current = touchEditorOpen;
  phaseRef.current = hud.phase;

  const handleCloseSkillTree = useCallback(() => {
    setSkillTreeOpen(false);
    engineRef.current?.setPhase(skillTreeReturnPhaseRef.current);
  }, []);

  const handleOpenSkillTree = useCallback(() => {
    if (phaseRef.current === 'title' || settingsOpenRef.current || touchEditorOpenRef.current) {
      return;
    }
    skillTreeReturnPhaseRef.current = phaseRef.current === 'paused' ? 'paused' : 'playing';
    setSkillTreeOpen(true);
    engineRef.current?.setPhase('paused');
  }, []);

  toggleSkillTreeRef.current = () => {
    if (rebindListeningRef.current || settingsOpenRef.current || touchEditorOpenRef.current) return;
    if (phaseRef.current === 'title') return;
    if (skillTreeOpenRef.current) {
      handleCloseSkillTree();
    } else {
      handleOpenSkillTree();
    }
  };

  // PC shortcut: configured fullscreen key (default F) — suppressed while rebinding or editing touch layout
  useEffect(() => {
    if (!fullscreenSupported) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (rebindListeningRef.current || touchEditorOpenRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (
        e.code === inputConfig.pc.fullscreen &&
        !e.repeat &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey
      ) {
        void toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreenSupported, toggleFullscreen, inputConfig.pc.fullscreen]);

  // Auto-enable touch controls on first real touch interaction (when touchMode is 'auto')
  useEffect(() => {
    const onFirstTouch = () => setTouchAutoDetected(true);
    window.addEventListener('touchstart', onFirstTouch, { passive: true, once: true });
    return () => window.removeEventListener('touchstart', onFirstTouch);
  }, []);

  // Mirror game state machine onto document.body.dataset.state
  useEffect(() => {
    document.body.dataset.state = hud.phase;
  }, [hud.phase]);

  // Mount Three.js WebGL engine once in isolated container
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    const engine = new SmokeBeastEngine(
      el,
      (snapshot) => {
        setHud(snapshot);
      },
      initialPhase.current,
      initialGraphicsRef.current,
      initialInputConfigRef.current,
      () => toggleSkillTreeRef.current(),
    );
    engineRef.current = engine;
    engine.setTouchControlsEnabled(touchControlsEnabledRef.current);
    setGpuLabel(engine.getGpuRendererName());

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Keep engine informed when touch controls are toggled so canvas never grabs desktop pointer lock
  useEffect(() => {
    engineRef.current?.setTouchControlsEnabled(touchControlsEnabled);
  }, [touchControlsEnabled]);

  const handleCloseSettings = useCallback(() => {
    setRebindListening(false);
    setSettingsOpen(false);
    engineRef.current?.setPhase(settingsReturnPhaseRef.current);
  }, []);

  // Capture ESC while Settings, Skill Tree, or Touch Editor is open (suppressed during live rebind capture!)
  useEffect(() => {
    if (!settingsOpen && !skillTreeOpen && !touchEditorOpen) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || e.repeat) return;
      if (rebindListeningRef.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (touchEditorOpen) {
        setTouchEditorOpen(false);
      } else if (settingsOpen) {
        handleCloseSettings();
      } else if (skillTreeOpen) {
        handleCloseSkillTree();
      }
    };
    window.addEventListener('keydown', onEscape, { capture: true });
    return () => window.removeEventListener('keydown', onEscape, { capture: true });
  }, [settingsOpen, skillTreeOpen, touchEditorOpen, handleCloseSettings, handleCloseSkillTree]);

  const handleOpenSettings = () => {
    settingsReturnPhaseRef.current = hud.phase === 'paused' ? 'paused' : 'playing';
    setSettingsOpen(true);
    engineRef.current?.setPhase('paused');
  };

  const handleGraphicsSettingsChange = (next: GraphicsSettings) => {
    setGraphicsSettings(next);
    saveGraphicsSettings(next);
    engineRef.current?.applyGraphicsSettings(next);
  };

  const handleInputConfigChange = useCallback((next: InputConfig) => {
    setInputConfig(next);
    saveInputConfig(next);
    engineRef.current?.applyInputConfig(next);
  }, []);

  const handleSaveTouchLayout = (touchLayout: TouchLayoutConfig) => {
    const next: InputConfig = { ...inputConfig, touchLayout };
    handleInputConfigChange(next);
    setTouchEditorOpen(false);
  };

  const handleStart = () => {
    document.body.dataset.state = 'playing';
    engineRef.current?.startGame();
  };

  const handleTriggerSlot = (slotIndex: SlotIndex) => {
    engineRef.current?.triggerSlot(slotIndex);
  };

  const handleResetFarm = () => {
    engineRef.current?.resetFarm();
  };

  const handleToggleMute = () => {
    engineRef.current?.toggleMute();
  };

  const handleTogglePause = () => {
    const next = hud.phase === 'playing' ? 'paused' : 'playing';
    engineRef.current?.setPhase(next);
  };

  const handleResume = () => {
    engineRef.current?.setPhase('playing');
  };

  const handleResetFromPause = () => {
    engineRef.current?.resetFarm();
    engineRef.current?.setPhase('playing');
  };

  const handleReturnTitle = () => {
    engineRef.current?.resetFarm();
    engineRef.current?.setPhase('title');
  };

  const handleToggleTouchControls = () => {
    const nextMode = touchControlsEnabled ? 'off' : 'on';
    if (nextMode === 'off') {
      engineRef.current?.setTouchMove(0, 0, false);
      engineRef.current?.clearHeldInputs();
    }
    handleInputConfigChange({ ...inputConfig, touchMode: nextMode });
  };

  const handleAssignSlot = (skillId: ActiveSkillId, slotIndex: SlotIndex) => {
    engineRef.current?.assignSkillToSlot(skillId, slotIndex);
  };

  const handleClearSlot = (slotIndex: SlotIndex) => {
    engineRef.current?.clearLoadoutSlot(slotIndex);
  };

  return (
    <main className="fixed inset-0 overflow-hidden bg-[#7aa647]">
      {/* Isolated Three.js WebGL Canvas Container */}
      <div ref={mountRef} className="fixed inset-0 w-full h-full" />

      {/* Subtle golden-pastel atmospheric depth vignette */}
      <div
        className="fixed inset-0 z-[5] pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(255,244,214,0) 64%, rgba(20,14,32,0.22) 100%)',
        }}
        aria-hidden="true"
      />

      {hud.phase === 'title' && (
        <TitleOverlay
          onStart={handleStart}
          inputDevice={hud.inputDevice}
          isFullscreen={isFullscreen}
          fullscreenSupported={fullscreenSupported}
          onToggleFullscreen={toggleFullscreen}
        />
      )}

      {hud.phase === 'playing' && (
        <>
          <GameHud
            hud={hud}
            inputConfig={inputConfig}
            touchControlsEnabled={touchControlsEnabled}
            isFullscreen={isFullscreen}
            fullscreenSupported={fullscreenSupported}
            showFps={graphicsSettings.showFps}
            onTriggerSlot={handleTriggerSlot}
            onResetFarm={handleResetFarm}
            onToggleMute={handleToggleMute}
            onTogglePause={handleTogglePause}
            onOpenSettings={handleOpenSettings}
            onOpenSkillTree={handleOpenSkillTree}
            onToggleTouchControls={handleToggleTouchControls}
            onToggleFullscreen={toggleFullscreen}
            onToggleCameraMode={() =>
              engineRef.current?.toggleCameraMode(!touchControlsEnabled)
            }
          />
          {touchControlsEnabled && (
            <TouchControls
              hud={hud}
              inputConfig={inputConfig}
              onMove={(x, y, s) => engineRef.current?.setTouchMove(x, y, s)}
              onSlotHold={(slot, held) => engineRef.current?.setTouchSlotHold(slot, held)}
              onSlotAim={(slot, x, y) => engineRef.current?.setTouchSlotAim(slot, x, y)}
              onTriggerAimedSlot={(slot, x, y) =>
                engineRef.current?.triggerTouchAimedSlot(slot, x, y)
              }
              onOpenSkillTree={handleOpenSkillTree}
              onCameraOrbit={(dy, dp) => engineRef.current?.orbitCameraBy(dy, dp)}
              onCameraZoom={(f) => engineRef.current?.zoomCameraBy(f)}
            />
          )}
        </>
      )}

      {hud.phase === 'paused' && !settingsOpen && !skillTreeOpen && !touchEditorOpen && (
        <PauseModal
          destruction={hud.destruction}
          inputDevice={hud.inputDevice}
          isFullscreen={isFullscreen}
          fullscreenSupported={fullscreenSupported}
          onResume={handleResume}
          onOpenSettings={handleOpenSettings}
          onReset={handleResetFromPause}
          onTitle={handleReturnTitle}
          onToggleFullscreen={toggleFullscreen}
        />
      )}

      {settingsOpen && !touchEditorOpen && (
        <SettingsModal
          graphicsSettings={graphicsSettings}
          inputConfig={inputConfig}
          equippedLoadout={hud.equippedLoadout}
          gamepadConnected={hud.gamepadConnected}
          fps={hud.fps}
          gpuLabel={gpuLabel}
          onGraphicsChange={handleGraphicsSettingsChange}
          onInputConfigChange={handleInputConfigChange}
          onOpenTouchEditor={() => setTouchEditorOpen(true)}
          onListeningChange={setRebindListening}
          onClose={handleCloseSettings}
        />
      )}

      {skillTreeOpen && (
        <SkillTreeModal
          skillTree={hud.skillTree}
          equippedLoadout={hud.equippedLoadout}
          inputConfig={inputConfig}
          inputDevice={hud.inputDevice}
          destructionTotal={hud.destruction.total}
          onAllocate={(id) => engineRef.current?.allocateSkillNode(id)}
          onRefund={(id) => engineRef.current?.refundSkillNode(id)}
          onRespec={() => engineRef.current?.respecSkillTree()}
          onAssignSlot={handleAssignSlot}
          onClearSlot={handleClearSlot}
          onClose={handleCloseSkillTree}
        />
      )}

      {touchEditorOpen && (
        <TouchLayoutEditor
          initialLayout={inputConfig.touchLayout}
          equippedLoadout={hud.equippedLoadout}
          onSave={handleSaveTouchLayout}
          onCancel={() => setTouchEditorOpen(false)}
        />
      )}
    </main>
  );
}
