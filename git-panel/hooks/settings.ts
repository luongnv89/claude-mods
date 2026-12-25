// Pure half of the settings: one record in the store that all sessions share.
import type { Settings } from '../types'

export const DEFAULTS: Settings = { afterMerge: 'keep' }

const recordOf = (kept: unknown): Record<string, unknown> =>
  typeof kept === 'object' && kept !== null && !Array.isArray(kept) ? { ...kept } : {}

/** Each setting is read by itself: one that can't be used falls back to its own default. */
export function parseSettings(kept: unknown): Settings {
  const { afterMerge } = recordOf(kept)

  return { afterMerge: afterMerge === 'delete' ? 'delete' : DEFAULTS.afterMerge }
}

/** The record to store. What a newer version of the panel kept in it stays. */
export const withChange = (kept: unknown, change: Partial<Settings>) => ({ ...recordOf(kept), ...change })
