/** `held` is a draft: nothing is wrong, and nothing is asked yet. */
export type Tone = 'good' | 'wait' | 'bad' | 'held' | 'none'
export type MergeMethod = 'squash' | 'merge' | 'rebase'

export type Repo = {
  name: string
  url: string
  method: MergeMethod | null
  deletesBranch: boolean
}

export type PullRequest = {
  number: number
  title: string
  url: string
  author: string
  branch: string
  head: string
  createdAt: string
  state: string
  tone: Tone
}

/** `color` is GitHub's, as `#d73a4a`; null when it gave none. */
export type Label = { name: string; color: string | null }

export type Issue = {
  number: number
  title: string
  url: string
  author: string
  labels: Label[]
  createdAt: string
}

export type Listing = {
  root: string
  repo: Repo | null
  prs: PullRequest[]
  issues: Issue[]
  /** Why the whole listing, the PRs or the issues could not be read. */
  error: string | null
  prsError: string | null
  issuesError: string | null
  fetchedAt: number
}

export type Ask = { kind: 'merge' | 'close'; number: number; head: string; at: number }

export type View = {
  tab: 'prs' | 'issues'
  /** A folder named with /git-panel <folder>; null follows the session. */
  folder: string | null
  isLoading: boolean
  ask: Ask | null
  busy: { kind: 'merge' | 'close'; number: number } | null
  /** Skill runs asked for and not finished yet, as `resolve-12`. */
  started: string[]
  notice: { tone: Tone; text: string } | null
}

declare module 'claude-code' {
  interface PluginState {
    'git-panel': { listing: Shaped<Listing | null>; view: Shaped<View> }
  }
}
