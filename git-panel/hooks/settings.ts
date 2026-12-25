// Pure half of the settings: one record in the store that all sessions share.
import type { ButtonField, Settings, Work } from '../types'
import { cells } from './github'
import { WORK } from './launch'

export const DEFAULTS: Settings = {
  afterMerge: 'keep',
  reviewLabel: '', reviewPrompt: '',
  resolveLabel: '', resolvePrompt: '',
  autopilotLabel: '', autopilotPrompt: '',
}

// Two buttons of a row fit side by side in a panel of 48 columns.
const LABEL_CELLS = 20
const PROMPT_MAX = 4000

const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\u115f\u1160\u2800\u3164\uffa0]/u
// Something other than spaces and the marks that go on a letter.
const SEEN = /[^\p{M}\p{Z}]/u

/** Why a button can't have this label; null when it can. */
export function labelProblem(label: string): string | null {
  if (HIDDEN.test(label)) return 'It has a character that can\'t be shown.'
  if (!SEEN.test(label)) return 'It has nothing that shows.'
  const width = cells(label)

  return width > LABEL_CELLS ? `It's too long: ${width} characters wide, and ${LABEL_CELLS} fit.` : null
}

/** Why a button can't send this prompt; null when it can. */
export function promptProblem(kind: Work, prompt: string): string | null {
  const { slot, what } = WORK[kind]
  const other = (prompt.match(/\{[ \t]*[\w.-]+[ \t]*\}/g) ?? []).find(one => one !== slot)
  if (other) return `${other} can't be filled in: only ${slot} can.`
  if (!prompt.includes(slot)) return `It has to say where the ${kind === 'autopilot' ? `numbers of the ${what} go` : `${what}'s number goes`}, with ${slot}.`
  // In a terminal it would be read as an option of `claude`.
  if (prompt.startsWith('-')) return "It can't start with a dash."
  if (/[\x00-\x08\x0b-\x1f\x7f]/.test(prompt)) return 'It has a control character.'

  return prompt.length > PROMPT_MAX ? `It's too long: ${prompt.length} characters, and ${PROMPT_MAX} fit.` : null
}

export const KINDS: Work[] = ['review', 'resolve', 'autopilot']

const problemOf = (field: ButtonField, text: string): string | null => {
  const kind = KINDS.find(one => field.startsWith(one))

  return field.endsWith('Label') || !kind ? labelProblem(text) : promptProblem(kind, text)
}

/** What was typed as it is to be kept, or why it can't be. Nothing typed is the default. */
export function readField(field: ButtonField, typed: string): { text: string; why: string | null } {
  const text = typed.replace(/\r\n?/g, '\n').trim()

  return { text, why: text ? problemOf(field, text) : null }
}

const recordOf = (kept: unknown): Record<string, unknown> =>
  typeof kept === 'object' && kept !== null && !Array.isArray(kept) ? { ...kept } : {}

const textOf = (kept: unknown) => (typeof kept === 'string' ? kept : '')
const labelOf = (kept: unknown) => (textOf(kept) && !labelProblem(textOf(kept)) ? textOf(kept) : '')

/**
 * Each setting is read by itself: one that can't be used falls back to its own
 * default. But a prompt is kept as it is, for a start to refuse: the skill it
 * stands in for may do what the person wrote it to avoid.
 */
export function parseSettings(kept: unknown): Settings {
  const raw = recordOf(kept)

  return {
    afterMerge: raw.afterMerge === 'delete' ? 'delete' : DEFAULTS.afterMerge,
    reviewLabel: labelOf(raw.reviewLabel), reviewPrompt: textOf(raw.reviewPrompt),
    resolveLabel: labelOf(raw.resolveLabel), resolvePrompt: textOf(raw.resolvePrompt),
    autopilotLabel: labelOf(raw.autopilotLabel), autopilotPrompt: textOf(raw.autopilotPrompt),
  }
}

/** The record to store. What a newer version of the panel kept in it stays. */
export const withChange = (kept: unknown, change: Partial<Settings>) => ({ ...recordOf(kept), ...change })
