// Pure half of the settings: one record in the store that all sessions share.
import type { ButtonField, Profile, ProfileDraft, Settings, Work } from '../types'
import { cells } from './github'
import { WORK } from './launch'

export const DEFAULTS: Settings = {
  afterMerge: 'keep',
  reviewLabel: '', reviewPrompt: '',
  resolveLabel: '', resolvePrompt: '',
  autopilotLabel: '', autopilotPrompt: '',
  profiles: [], reviewProfile: '', resolveProfile: '',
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

// The levels that both the app and `claude` take.
export const EFFORTS: { value: string; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' },
]

// Every way that providers write a model's name, and nothing that reads as an
// option. Which names exist is not for the panel to know.
const MODEL = /^[a-z\d][\w.:/@[\]-]*$/i
const MODEL_MAX = 200

/** Whether this has the shape of a model's name. */
export const isModel = (text: string) => MODEL.test(text) && text.length <= MODEL_MAX

/** Why a session can't start with this model and thinking level; null when it can. */
export function startProblem({ model, effort }: Pick<Profile, 'model' | 'effort'>): string | null {
  if (model && !isModel(model)) {
    return model.length > MODEL_MAX
      ? `The model's name is too long: ${model.length} characters, and ${MODEL_MAX} fit.`
      : "That can't be a model's name: it starts with a letter or a digit, and has only those and - _ . : / @ [ ]."
  }
  if (effort && !EFFORTS.some(one => one.value === effort)) return "The thinking level isn't one the panel knows."

  return model || effort ? null : 'It needs a model, a thinking level or both.'
}

/** Why a profile can't be saved beside the others; null when it can. */
export function profileProblem(profile: Profile, all: Profile[]): string | null {
  if (!profile.name) return 'It needs a name.'
  const why = labelProblem(profile.name)
  if (why) return `The name can't be used. ${why}`
  const isTaken = all.some(one => one.id !== profile.id && one.name.toLowerCase() === profile.name.toLowerCase())

  return isTaken ? 'Another profile has that name.' : startProblem(profile)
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

const entriesOf = (kept: unknown): unknown[] => {
  const { profiles } = recordOf(kept)

  return Array.isArray(profiles) ? profiles : []
}

/** Like a prompt, one that can't be used is kept, for a start to refuse: it is not the same as none. */
function parseProfiles(kept: unknown): Profile[] {
  const seen = new Set<string>()

  return entriesOf(kept).map(recordOf).flatMap(raw => {
    const id = textOf(raw.id)
    if (!id || seen.has(id)) return []
    seen.add(id)

    return [{ id, name: labelOf(raw.name) || 'Unnamed', model: textOf(raw.model), effort: textOf(raw.effort) }]
  })
}

/**
 * The change that keeps a profile as it was typed, or why it can't be kept. Only what was changed in it is
 * written over what is in the store, where another session may have changed the rest.
 */
export function savingProfile(kept: unknown, { profile, old }: Pick<ProfileDraft, 'profile' | 'old'>): Record<string, unknown> | string {
  const all = parseProfiles(kept)
  const stored = all.find(one => one.id === profile.id)
  if (old && !stored) return "It's been deleted in another session."
  const typed = { ...profile, name: profile.name.trim(), model: profile.model.trim() }
  const next = { ...typed }
  for (const field of ['name', 'model', 'effort'] as const) {
    if (old && stored && typed[field] === old[field]) next[field] = stored[field]
  }
  const why = profileProblem(next, all)
  if (why) return why
  const entries = entriesOf(kept)

  return {
    profiles: stored
      ? entries.map(entry => (recordOf(entry).id === next.id ? { ...recordOf(entry), ...next } : entry))
      : [...entries, next],
  }
}

/** The change that deletes a profile, also from the buttons that start with it. */
export function deletingProfile(kept: unknown, id: string): Record<string, unknown> {
  const raw = recordOf(kept)

  return {
    profiles: entriesOf(kept).filter(entry => recordOf(entry).id !== id),
    ...(raw.reviewProfile === id && { reviewProfile: '' }),
    ...(raw.resolveProfile === id && { resolveProfile: '' }),
  }
}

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
    profiles: parseProfiles(kept),
    reviewProfile: textOf(raw.reviewProfile), resolveProfile: textOf(raw.resolveProfile),
  }
}

/** The record to store. What a newer version of the panel kept in it stays. */
export const withChange = (kept: unknown, change: Record<string, unknown>) => ({ ...recordOf(kept), ...change })
