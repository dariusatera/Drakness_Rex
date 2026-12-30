export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra' | 'custom';
export type RenderScaleOption = 50 | 75 | 100;
export type ShadowQualityOption = 'off' | 'low' | 'medium' | 'high' | 'ultra';
export type BloomOption = 'off' | 'low' | 'medium' | 'high';
export type GrassDensityOption = 'low' | 'medium' | 'high';
export type VfxParticlesOption = 'reduced' | 'full';

export interface GraphicsSettings {
  preset: QualityPreset;
  renderScale: RenderScaleOption;
  shadowQuality: ShadowQualityOption;
  softShadows: boolean;
  bloom: BloomOption;
  dynamicLights: boolean;
  grassDensity: GrassDensityOption;
  vfxParticles: VfxParticlesOption;
  showFps: boolean;
}

type PresetCoreSettings = Omit<GraphicsSettings, 'preset' | 'showFps'>;

export const GRAPHICS_STORAGE_KEY = 'dark_smoke_beast_graphics_v1';

export const GRAPHICS_PRESETS: Record<Exclude<QualityPreset, 'custom'>, PresetCoreSettings> = {
  low: {
    renderScale: 50,
    shadowQuality: 'low',
    softShadows: false,
    bloom: 'off',
    dynamicLights: false,
    grassDensity: 'low',
    vfxParticles: 'reduced',
  },
  medium: {
    renderScale: 75,
    shadowQuality: 'medium',
    softShadows: true,
    bloom: 'low',
    dynamicLights: true,
    grassDensity: 'medium',
    vfxParticles: 'full',
  },
  high: {
    renderScale: 75,
    shadowQuality: 'high',
    softShadows: true,
    bloom: 'medium',
    dynamicLights: true,
    grassDensity: 'high',
    vfxParticles: 'full',
  },
  ultra: {
    renderScale: 100,
    shadowQuality: 'ultra',
    softShadows: true,
    bloom: 'high',
    dynamicLights: true,
    grassDensity: 'high',
    vfxParticles: 'full',
  },
};

export const SHADOW_MAP_SIZES: Record<ShadowQualityOption, number> = {
  off: 0,
  low: 512,
  medium: 1024,
  high: 2048,
  ultra: 4096,
};

export const BLOOM_STRENGTHS: Record<BloomOption, number> = {
  off: 0,
  low: 0.34,
  medium: 0.54,
  high: 0.78,
};

export const BLOOM_RADII: Record<BloomOption, number> = {
  off: 0,
  low: 0.45,
  medium: 0.55,
  high: 0.65,
};

export const GRASS_DENSITY_FACTORS: Record<GrassDensityOption, number> = {
  low: 0.4,
  medium: 0.7,
  high: 1.0,
};

export function detectMobileGraphicsDefault(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    (navigator.maxTouchPoints ?? 0) > 0 ||
    window.innerWidth < 820
  );
}

export function getDefaultGraphicsSettings(): GraphicsSettings {
  const defaultPreset: Exclude<QualityPreset, 'custom'> = detectMobileGraphicsDefault()
    ? 'medium'
    : 'high';
  return {
    preset: defaultPreset,
    ...GRAPHICS_PRESETS[defaultPreset],
    showFps: false,
  };
}

export function inferMatchingPreset(settings: PresetCoreSettings): QualityPreset {
  const keys: Array<Exclude<QualityPreset, 'custom'>> = ['low', 'medium', 'high', 'ultra'];
  for (const key of keys) {
    const p = GRAPHICS_PRESETS[key];
    if (
      p.renderScale === settings.renderScale &&
      p.shadowQuality === settings.shadowQuality &&
      p.softShadows === settings.softShadows &&
      p.bloom === settings.bloom &&
      p.dynamicLights === settings.dynamicLights &&
      p.grassDensity === settings.grassDensity &&
      p.vfxParticles === settings.vfxParticles
    ) {
      return key;
    }
  }
  return 'custom';
}

export function applyPresetToSettings(
  current: GraphicsSettings,
  preset: Exclude<QualityPreset, 'custom'>,
): GraphicsSettings {
  return {
    preset,
    ...GRAPHICS_PRESETS[preset],
    showFps: current.showFps,
  };
}

export function patchGraphicsSettings(
  current: GraphicsSettings,
  patch: Partial<Omit<GraphicsSettings, 'preset'>>,
): GraphicsSettings {
  const merged: GraphicsSettings = {
    ...current,
    ...patch,
  };
  return {
    ...merged,
    preset: inferMatchingPreset(merged),
  };
}

export function loadGraphicsSettings(): GraphicsSettings {
  const fallback = getDefaultGraphicsSettings();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(GRAPHICS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<GraphicsSettings>;
    const renderScale: RenderScaleOption =
      parsed.renderScale === 50 || parsed.renderScale === 75 || parsed.renderScale === 100
        ? parsed.renderScale
        : fallback.renderScale;
    const shadowQuality: ShadowQualityOption =
      parsed.shadowQuality === 'off' ||
      parsed.shadowQuality === 'low' ||
      parsed.shadowQuality === 'medium' ||
      parsed.shadowQuality === 'high' ||
      parsed.shadowQuality === 'ultra'
        ? parsed.shadowQuality
        : fallback.shadowQuality;
    const bloom: BloomOption =
      parsed.bloom === 'off' ||
      parsed.bloom === 'low' ||
      parsed.bloom === 'medium' ||
      parsed.bloom === 'high'
        ? parsed.bloom
        : fallback.bloom;
    const grassDensity: GrassDensityOption =
      parsed.grassDensity === 'low' ||
      parsed.grassDensity === 'medium' ||
      parsed.grassDensity === 'high'
        ? parsed.grassDensity
        : fallback.grassDensity;
    const vfxParticles: VfxParticlesOption =
      parsed.vfxParticles === 'reduced' || parsed.vfxParticles === 'full'
        ? parsed.vfxParticles
        : fallback.vfxParticles;

    const core: PresetCoreSettings = {
      renderScale,
      shadowQuality,
      softShadows: typeof parsed.softShadows === 'boolean' ? parsed.softShadows : fallback.softShadows,
      bloom,
      dynamicLights:
        typeof parsed.dynamicLights === 'boolean' ? parsed.dynamicLights : fallback.dynamicLights,
      grassDensity,
      vfxParticles,
    };

    return {
      ...core,
      preset: inferMatchingPreset(core),
      showFps: typeof parsed.showFps === 'boolean' ? parsed.showFps : false,
    };
  } catch {
    return fallback;
  }
}

export function saveGraphicsSettings(settings: GraphicsSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GRAPHICS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / private-mode restrictions cleanly
  }
}
