import type { OrcaWorkerApi } from 'orca/worker'
import { clamp } from './frames'

export function settings(values: Record<string, unknown> = {}) {
  const start = values.startPage
  const theme = values.pageTheme
  return {
    start: start === 'explore' || start === 'bookmarks' || start === 'resume' ? start : 'home' as const,
    theme: theme === 'auto' || theme === 'light' ? theme : 'dark' as const,
    zoom: clamp(values.zoom, 70, 140, 100),
    browser: typeof values.browserPath === 'string' ? values.browserPath.trim() : '',
    quality: clamp(values.frameQuality, 40, 95, 88),
    fps: clamp(values.maxFps, 2, 15, 12),
    idle: clamp(values.idleMinutes, 1, 120, 15) * 60_000
  } as const
}

export const readSettings = async (orca: OrcaWorkerApi) => settings(await orca.settings.get())
