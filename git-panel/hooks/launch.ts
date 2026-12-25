// Pure half of starting a skill in a session of its own: what is asked, and how.
import type { Autopilot, Listing, Profile, Repo, Work } from '../types'

/** `slot` is where a prompt of the person's own takes the number, or the numbers. */
export const WORK = {
  review: { skill: 'issue-pr-review', what: 'pull request', verb: 'Review', slot: '{number}' },
  resolve: { skill: 'issue-resolver', what: 'issue', verb: 'Resolve', slot: '{number}' },
  autopilot: { skill: 'auto-pilot', what: 'issues', verb: 'Auto-pilot', slot: '{numbers}' },
} as const satisfies Record<Work, object>

/** What the session is told to go by. */
type Way =
  /** The skill as this machine spells it, such as `idd:issue-resolver`. */
  | { command: string }
  /** The person's own prompt, before the numbers are put in. */
  | { template: string }

export type Job = Way & {
  kind: Work
  /** One, or for auto-pilot every issue it is to work on, in order. */
  numbers: number[]
  repo: Repo
  root: string
  /** What the session starts with; left out, it's as if the panel had no profiles. */
  profile?: Profile
}

/** The desktop app's own tool. A terminal session has no such tool. */
export const START_TOOL = 'mcp__ccd_session__start_session'
export const DISMISS_TOOL = 'mcp__ccd_session__dismiss_task'
/** Only reads: it says which model and thinking level a session has. */
export const SESSION_TOOL = 'mcp__ccd_session_mgmt__get_session'

/** The app takes no longer name; a number is never cut to fit. */
const NAME_MAX = 24
function nameOf({ kind, numbers }: Job): string {
  const name = `${kind}-${numbers.join('-')}`

  return name.length <= NAME_MAX ? name : `${kind}-${numbers[0]}-and-${numbers.length - 1}`
}

export const refsOf = (numbers: number[]) =>
  numbers.length <= 4 ? numbers.map(number => `#${number}`).join(', ') : `${numbers.length} issues`

/**
 * Only the numbers and the repo: never a title or a body, which are anyone's text.
 * The person's own prompt gets the numbers alone.
 */
function promptOf(job: Job): string {
  const { kind, numbers, repo } = job
  if ('template' in job) return job.template.replaceAll(WORK[kind].slot, () => numbers.join(','))

  return kind === 'autopilot'
    ? `Use the ${job.command} skill with --issues ${numbers.join(',')} on ${repo.name}: those issues and no others.`
    : `Use the ${job.command} skill on ${WORK[kind].what} #${numbers[0]} of ${repo.name}.`
}

/** The checked issues that are still listed, in the list's order. */
export const checkedIn = (list: Listing | null, autopilot: Autopilot | null): number[] =>
  list?.repo && autopilot?.repo === list.repo.url
    ? list.issues.map(issue => issue.number).filter(number => autopilot.checked.includes(number))
    : []

/** What a refresh leaves of the mode: an issue gone from the list is no longer checked. */
export function afterRefresh(autopilot: Autopilot | null, list: Listing): Autopilot | null {
  // A repo or a list that can't be read now says nothing of its issues.
  if (!autopilot || !list.repo) return autopilot
  if (autopilot.repo !== list.repo.url) return null

  return list.issuesError === null ? { ...autopilot, checked: checkedIn(list, autopilot) } : autopilot
}

/** A model and a thinking level in words, such as `model-a with high thinking`. */
export const inWords = ({ model, effort }: Pick<Profile, 'model' | 'effort'>) => {
  const level = EFFORT_WORDS[effort] ?? effort

  return [model, level && `${level} thinking`].filter(Boolean).join(' with ')
}
const EFFORT_WORDS: Record<string, string> = { xhigh: 'extra high' }

/** What the app says a session runs on; each is empty when it doesn't tell. */
export function parseRunning(text: string): Pick<Profile, 'model' | 'effort'> {
  try {
    const { model, effort } = JSON.parse(text)

    return {
      model: typeof model === 'string' && /^[\w.:/@[\]-]{1,200}$/.test(model) ? model : '',
      effort: typeof effort === 'string' && /^[a-z]{1,20}$/.test(effort) ? effort : '',
    }
  } catch {
    return { model: '', effort: '' }
  }
}

/** A model's name in its parts, and what it has in brackets at the end. */
const partsOf = (model: string) => {
  const [, base = '', extra = ''] = /^(.*?)(\[[^\]]*\])?$/.exec(model.toLowerCase()) ?? []

  return { parts: base.split(/[-_.:/@]+/).filter(Boolean), extra }
}

/** Whether one name is in the other, which may then only add to it: a maker, a date, but not a further version. */
function isWithin(short: string[], long: string[]): boolean {
  const at = long.findIndex((_, i) => short.length > 0 && short.every((part, j) => long[i + j] === part))
  const isVersion = (part = '') => /^\d{1,3}$/.test(part)

  return at >= 0 && !(isVersion(short.at(-1)) && isVersion(long[at + short.length]))
}

/** Whether two names are the same model's, a short one such as `model-a` for `acme-model-a-2` included. */
export function isSameModel(asked: string, running: string): 'yes' | 'no' | 'unsure' {
  const [a, b] = [partsOf(asked), partsOf(running)]
  if (!isWithin(a.parts, b.parts) && !isWithin(b.parts, a.parts)) return 'no'

  return a.extra === b.extra ? 'yes' : 'unsure'
}

/** What became of a profile, by what the app says the session runs on. */
export function appliedOf(profile: Profile, running: Pick<Profile, 'model' | 'effort'>): { isApplied: boolean; text: string } {
  const model = !profile.model ? 'yes' : running.model ? isSameModel(profile.model, running.model) : 'unsure'
  const effort = !profile.effort || running.effort === profile.effort ? 'yes' : running.effort ? 'no' : 'unsure'
  // Always by its full name, since a short one can stand for several.
  const runs = inWords(running)
  const has = runs && `the app says the session has ${runs}`
  if (model === 'yes' && effort === 'yes') return { isApplied: true, text: `Profile "${profile.name}"${runs && `: ${runs}`}.` }
  if (model === 'no' || effort === 'no') {
    // No more than that: a name can also stand for a model that it shares no word with.
    return { isApplied: false, text: `Profile "${profile.name}" asks for ${inWords(profile)}, but ${has}.` }
  }

  return {
    isApplied: false,
    text: `Profile "${profile.name}" asks for ${inWords(profile)}, ${has ? `and ${has}: the panel can't tell whether that's all of it` : "but the panel can't tell whether the app applied that"}.`,
  }
}

/**
 * `cwd` is named only for a folder that isn't the session's own. In its own, a
 * request to share the folder is refused to a session set up to move to a
 * worktree, so there the choice is left to the app: the folder if it's a plain
 * one, else a new worktree.
 */
export const desktopRequest = (job: Job, isInPlace: boolean, cwd: string | undefined) => ({
  tool: START_TOOL,
  initiation: 'user_asked',
  context: 'fresh',
  title: `${WORK[job.kind].verb} ${refsOf(job.numbers)} of ${job.repo.name}`.slice(0, 59),
  name: nameOf(job).slice(0, NAME_MAX),
  prompt: promptOf(job),
  background:
    `The person pressed ${WORK[job.kind].verb} on ${refsOf(job.numbers)} in the Git Panel of another session. ` +
    `This session is for ${job.kind === 'autopilot' ? 'those' : 'that one'} ${WORK[job.kind].what}: follow ${'template' in job ? 'the prompt, which is their own,' : "the skill's steps"} and the repo's own settings.`,
  ...(job.profile?.model ? { model: job.profile.model } : {}),
  ...(job.profile?.effort ? { effort: job.profile.effort } : {}),
  ...(isInPlace && cwd === undefined ? {} : { use_worktree: !isInPlace }),
  ...(cwd === undefined ? {} : { cwd }),
}) as const

/**
 * The same job as a card that starts nothing until the person presses it. It may
 * be pressed much later, when the folder is no longer free, so it asks for a
 * worktree; only auto-pilot, which can't work in one, keeps a folder it could have.
 */
export const proposalRequest = (job: Job, isInPlace: boolean) => {
  const { use_worktree: _, ...request } = desktopRequest(job, isInPlace, undefined)

  return {
    ...request,
    initiation: 'own_initiative',
    ...(job.kind === 'autopilot' && isInPlace ? {} : { use_worktree: true }),
  } as const
}

/** The app refuses to start one from this chat, and names the card as the way to ask. */
export const isCardAsked = (refusal: string) => refusal.includes('own_initiative')

// Left to itself a background session moves to a worktree before its first edit.
const STAY = JSON.stringify({ worktree: { bgIsolation: 'none' } })

// `now` keeps a second run on the same number out of the first one's worktree.
export const backgroundArgs = (job: Job, isInPlace: boolean, now: number) => [
  'claude', '--bg', '--name', nameOf(job),
  ...(job.profile?.model ? ['--model', job.profile.model] : []),
  ...(job.profile?.effort ? ['--effort', job.profile.effort] : []),
  ...(isInPlace ? ['--settings', STAY] : ['--worktree', `${nameOf(job)}-${now.toString(36)}`]),
  promptOf(job),
]

/** The id each way prints once the session exists; without one, nothing started. */
export const desktopId = (text: string) => /\blocal_[\w-]+/.exec(text)?.[0]
export const proposalId = (text: string) => /\btask_[\da-f]{8}\b/.exec(text)?.[0]
export const backgroundId = (text: string) => /backgrounded\W+([0-9a-f]{6,})/.exec(text)?.[1]
