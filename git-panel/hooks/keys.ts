// Pure half of the keyboard: which key does what, and which row it's for.
import type { Repo, Selected, Settings, View, Work } from '../types'
import { WORK } from './launch'

/**
 * The engine takes one digit, small letter or mark for a key. Two buttons drawn at once must never share
 * one: the later would win, unsaid. The settings are never drawn with the lists.
 */
export const KEYS = {
  keys: '?', settings: ',', refresh: 'r', repo: 'g',
  prs: '1', issues: '2', next: 'j', previous: 'k', clear: 'u',
  open: 'o', work: 'a', merge: 'm', close: 'c',
  // Never the key that asked: held down, it would answer its own question.
  yes: 'y', no: 'n',
  autopilot: 'p', check: 'x', start: 's',
  keepBranch: 'b', deleteBranch: 'd', addProfile: 'a',
} as const

/** The first nine profiles have a key to change them. */
export const profileKey = (index: number) => (index < 9 ? String(index + 1) : undefined)

/** The row a key acts on; undefined when none is chosen, or the choice was made in another repo. */
export const selectedIn = (selected: Selected | null, repo: Repo | null, tab: View['tab']): number | undefined =>
  repo && selected?.repo === repo.url ? selected[tab] ?? undefined : undefined

/** The view with this row selected. A question on another row is taken back: a key must not answer it from here. */
export function selecting(now: View, repo: Repo, tab: View['tab'], number: number): View {
  const others = now.selected?.repo === repo.url ? now.selected : { repo: repo.url, prs: null, issues: null }

  return { ...now, selected: { ...others, [tab]: number }, ask: now.ask?.number === number ? now.ask : null }
}

/** The row to go to from this one. Without one, or once it's gone, the way starts at the end it comes from. */
export function stepFrom(rows: number[], from: number | undefined, by: 1 | -1): number | undefined {
  const at = from === undefined ? -1 : rows.indexOf(from)
  if (at < 0) return by > 0 ? rows[0] : rows.at(-1)

  return rows[at + by] ?? rows[at]
}

/** The row that takes the place of one that is about to leave. */
export function neighborOf(rows: number[], number: number): number | undefined {
  const at = rows.indexOf(number)

  return at < 0 ? undefined : rows[at + 1] ?? rows[at - 1]
}

const ROW_ELEMENT = /^(?:cancel-|confirm-|pick-)?(?:review-|resolve-|merge-|close-|check-|open-)(\d+)(?:-|$)|^cancel-(\d+)$/

/** The number of the row that a button is in, by the button's own key; null when it's in none. */
export function rowOf(element: string): number | null {
  const found = ROW_ELEMENT.exec(element)

  return found ? Number(found[1] ?? found[2]) : null
}

type Group = { title: string; keys: { key: string; does: string }[] }

/** Every key and what it does, whatever the person's own labels say. */
export function keyList(settings: Settings): Group[] {
  const named = (does: string, kind: Work) => {
    const label = settings[`${kind}Label`]

    return label && label !== WORK[kind].verb ? `${does} (your button "${label}")` : does
  }

  return [
    {
      title: 'Anywhere',
      keys: [
        { key: KEYS.keys, does: 'Show or close this list' },
        { key: KEYS.settings, does: 'Open or close the settings' },
        { key: KEYS.refresh, does: 'Refresh' },
        { key: KEYS.repo, does: 'Open the repo on GitHub' },
      ],
    },
    {
      title: 'In the lists',
      keys: [
        { key: KEYS.prs, does: 'Pull requests' },
        { key: KEYS.issues, does: 'Issues' },
        { key: KEYS.next, does: 'Select the next row' },
        { key: KEYS.previous, does: 'Select the row before' },
        { key: KEYS.clear, does: 'Clear the search and the filters' },
      ],
    },
    {
      title: 'On the selected row, marked ▸',
      keys: [
        { key: KEYS.open, does: 'Open its page on GitHub' },
        { key: KEYS.work, does: named('Review the pull request', 'review') },
        { key: KEYS.work, does: named('Resolve the issue', 'resolve') },
        { key: KEYS.merge, does: 'Merge the pull request: asks first' },
        { key: KEYS.close, does: 'Close the issue: asks first' },
        { key: KEYS.yes, does: 'Yes to the question, or start with the first profile offered' },
        { key: KEYS.no, does: 'No: take the question back' },
      ],
    },
    {
      title: 'Auto-pilot, on the issues',
      keys: [
        { key: KEYS.autopilot, does: named('Turn Auto-pilot on or off', 'autopilot') },
        { key: KEYS.check, does: 'Check or uncheck the selected issue' },
        { key: KEYS.start, does: 'Start it on the checked issues' },
      ],
    },
    {
      title: 'In the settings',
      keys: [
        { key: KEYS.keepBranch, does: 'Keep the branch after a merge' },
        { key: KEYS.deleteBranch, does: 'Delete the branch after a merge' },
        { key: KEYS.addProfile, does: 'Add a profile' },
        { key: '1-9', does: 'Change that profile, counted from the top' },
        { key: KEYS.yes, does: 'Save the open profile' },
        { key: KEYS.no, does: 'Close the open profile without saving' },
      ],
    },
  ]
}
