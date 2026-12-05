/**
 * User settings persisted in localStorage.
 */

export interface LudoSettings {
  /** Master volume 0..1. */
  master: number
  sfx: boolean
  piano: boolean
  voice: boolean
  music: boolean
  reduceMotion: boolean
}

const KEY = 'ludo:settings'

const DEFAULTS: LudoSettings = {
  master: 0.8,
  sfx: true,
  piano: true,
  voice: true,
  music: false,
  reduceMotion:
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

export function loadSettings(): LudoSettings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return { ...DEFAULTS }
    const parsed = JSON.parse(raw) as Partial<LudoSettings>
    return {
      master:
        typeof parsed.master === 'number'
          ? Math.min(1, Math.max(0, parsed.master))
          : DEFAULTS.master,
      sfx: parsed.sfx ?? DEFAULTS.sfx,
      piano: parsed.piano ?? DEFAULTS.piano,
      voice: parsed.voice ?? DEFAULTS.voice,
      music: parsed.music ?? DEFAULTS.music,
      reduceMotion: parsed.reduceMotion ?? DEFAULTS.reduceMotion
    }
  } catch {
    return { ...DEFAULTS }
  }
}

export function saveSettings(settings: LudoSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    // Storage unavailable (private mode etc.) — settings stay in-memory.
  }
}
