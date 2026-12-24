// Pure half of starting a skill in a session of its own: what is asked, and how.
import type { Repo } from '../types'

export const WORK = {
  review: { skill: 'issue-pr-review', what: 'pull request', verb: 'Review' },
  resolve: { skill: 'issue-resolver', what: 'issue', verb: 'Resolve' },
} as const

export type Job = {
  kind: keyof typeof WORK
  number: number
  /** The skill as this machine spells it, such as `idd:issue-resolver`. */
  command: string
  repo: Repo
  root: string
}

/** The desktop app's own tool. A terminal session has no such tool. */
export const START_TOOL = 'mcp__ccd_session__start_session'

const nameOf = (job: Job) => `${job.kind}-${job.number}`

/** Only the number and the repo: never a title or a body, which are anyone's text. */
const promptOf = (job: Job) =>
  `Use the ${job.command} skill on ${WORK[job.kind].what} #${job.number} of ${job.repo.name}.`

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
  title: `${WORK[job.kind].verb} #${job.number} of ${job.repo.name}`.slice(0, 59),
  name: nameOf(job).slice(0, 24),
  prompt: promptOf(job),
  background:
    `The person pressed ${WORK[job.kind].verb} on #${job.number} in the Git Panel of another session. ` +
    `This session is for that one ${WORK[job.kind].what}: follow the skill's steps and the repo's own settings.`,
  ...(isInPlace && cwd === undefined ? {} : { use_worktree: !isInPlace }),
  ...(cwd === undefined ? {} : { cwd }),
}) as const

// Left to itself a background session moves to a worktree before its first edit.
const STAY = JSON.stringify({ worktree: { bgIsolation: 'none' } })

// `now` keeps a second run on the same number out of the first one's worktree.
export const backgroundArgs = (job: Job, isInPlace: boolean, now: number) => [
  'claude', '--bg', '--name', nameOf(job),
  ...(isInPlace ? ['--settings', STAY] : ['--worktree', `${nameOf(job)}-${now.toString(36)}`]),
  promptOf(job),
]

/** The id each way prints once the session exists; without one, nothing started. */
export const desktopId = (text: string) => /\blocal_[\w-]+/.exec(text)?.[0]
export const backgroundId = (text: string) => /backgrounded\W+([0-9a-f]{6,})/.exec(text)?.[1]
