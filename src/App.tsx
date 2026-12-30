import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { GraphicsSettingsModal } from './components/GraphicsSettingsModal';
import { PauseModal } from './components/PauseModal';
import { TitleOverlay } from './components/TitleOverlay';
import { TouchControls } from './components/TouchControls';
import { useFullscreen } from './hooks/useFullscreen';
import {
  GraphicsSettings,
  loadGraphicsSettings,
  saveGraphicsSettings,
} from './game/graphicsSettings';
import { createInitialDestructionStats } from './game/rules';
import { SmokeBeastEngine } from './game/SmokeBeastEngine';
import { GamePhase, HudSnapshot, SKILL_COOLDOWNS, SkillId } from './game/types';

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

  const [graphicsSettings, setGraphicsSettings] = useState<GraphicsSettings>(() =>
    loadGraphicsSettings(),
  );
  const initialGraphicsRef = useRef<GraphicsSettings>(graphicsSettings);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [gpuLabel, setGpuLabel] = useState<string>('');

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
  }));

  const [touchControlsEnabled, setTouchControlsEnabled] = useState<boolean>(() =>
    detectTouchDevice(),
  );
  const {
    isFullscreen,
    isSupported: fullscreenSupported,
    toggleFullscreen,
  } = useFullscreen();

  // PC shortcut: press F to toggle fullscreen from any screen
  useEffect(() => {
    if (!fullscreenSupported) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === 'KeyF' &&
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
  }, [fullscreenSupported, toggleFullscreen]);

  // Auto-enable Android touch controls on first real touch interaction
  useEffect(() => {
    const onFirstTouch = () => setTouchControlsEnabled(true);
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
    );
    engineRef.current = engine;
    setGpuLabel(engine.getGpuRendererName());

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
    engineRef.current?.setPhase(settingsReturnPhaseRef.current);
  }, []);

  // Capture ESC while Graphics Settings modal is open so it closes settings cleanly without toggling pause twice
  useEffect(() => {
    if (!settingsOpen) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && !e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        handleCloseSettings();
      }
    };
    window.addEventListener('keydown', onEscape, { capture: true });
    return () => window.removeEventListener('keydown', onEscape, { capture: true });
  }, [settingsOpen, handleCloseSettings]);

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

  const handleStart = () => {
    document.body.dataset.state = 'playing';
    engineRef.current?.startGame();
  };

  const handleTriggerSkill = (skill: SkillId) => {
    engineRef.current?.triggerSkill(skill);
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

  const handleTouchMove = (axisX: number, axisY: number, sprint: boolean) => {
    engineRef.current?.setTouchMove(axisX, axisY, sprint);
  };

  const handleTouchBreathHold = (held: boolean) => {
    engineRef.current?.setTouchBreathHold(held);
  };

  const handleTouchBreathAim = (axisX: number, axisY: number) => {
    engineRef.current?.setTouchBreathAim(axisX, axisY);
  };

  const handleTouchAimedSkill = (skill: 'slash' | 'dash', axisX: number, axisY: number) => {
    engineRef.current?.triggerTouchAimedSkill(skill, axisX, axisY);
  };

  const handleTouchSlamHold = (held: boolean) => {
    engineRef.current?.setTouchSlamHold(held);
  };

  const handleTouchSlamAim = (axisX: number, axisY: number) => {
    engineRef.current?.setTouchSlamAim(axisX, axisY);
  };

  const handleToggleTouchControls = () => {
    setTouchControlsEnabled((prev) => {
      if (prev) {
        engineRef.current?.setTouchMove(0, 0, false);
        engineRef.current?.setTouchBreathHold(false);
        engineRef.current?.setTouchSlamHold(false);
      }
      return !prev;
    });
  };

  return (
    <main className="fixed inset-0 overflow-hidden bg-[#7aa647]">
      {/* Isolated Three.js WebGL Canvas Container */}
      <div ref={mountRef} className="fixed inset-0 w-full h-full" />

      {/* Subtle golden-pastel atmospheric depth vignette (zero WebGL pass overhead, never blocks input) */}
      <div
        className="fixed inset-0 z-[5] pointer-events-none"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(255,244,214,0) 64%, rgba(20,14,32,0.22) 100%)',
        }}
        aria-hidden="true"
      />

      {/* Sibling Game Shell Overlays */}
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
            touchControlsEnabled={touchControlsEnabled}
            isFullscreen={isFullscreen}
            fullscreenSupported={fullscreenSupported}
            showFps={graphicsSettings.showFps}
            onTriggerSkill={handleTriggerSkill}
            onResetFarm={handleResetFarm}
            onToggleMute={handleToggleMute}
            onTogglePause={handleTogglePause}
            onOpenSettings={handleOpenSettings}
            onToggleTouchControls={handleToggleTouchControls}
            onToggleFullscreen={toggleFullscreen}
          />
          {touchControlsEnabled && (
            <TouchControls
              hud={hud}
              onMove={handleTouchMove}
              onAimedSkill={handleTouchAimedSkill}
              onBreathHold={handleTouchBreathHold}
              onBreathAim={handleTouchBreathAim}
              onSlamHold={handleTouchSlamHold}
              onSlamAim={handleTouchSlamAim}
            />
          )}
        </>
      )}

      {hud.phase === 'paused' && !settingsOpen && (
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

      {settingsOpen && (
        <GraphicsSettingsModal
          settings={graphicsSettings}
          fps={hud.fps}
          gpuLabel={gpuLabel}
          onChange={handleGraphicsSettingsChange}
          onClose={handleCloseSettings}
        />
      )}
    </main>
  );
}
