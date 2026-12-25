/** `held` is a draft: nothing is wrong, and nothing is asked yet. */
export type Tone = 'good' | 'wait' | 'bad' | 'held' | 'none'
export type MergeMethod = 'squash' | 'merge' | 'rebase'

export type Repo = {
  name: string
  url: string
  method: MergeMethod | null
  /** GitHub itself deletes a merged branch of the repo. */
  deletesBranch: boolean
  /** Null when GitHub didn't tell. */
  defaultBranch: string | null
}

/** Which branches a pull request is about, by their exact names; empty when GitHub didn't tell. */
export type Branch = {
  number: number
  ref: string
  base: string
  /** Whether `ref` is another repo's branch; null when GitHub didn't tell. */
  isFork: boolean | null
}

export type PullRequest = Branch & {
  title: string
  /** One line of plain text; empty when there is none. */
  description: string
  url: string
  author: string
  labels: Label[]
  /** `ref`, fit to be shown. */
  branch: string
  head: string
  createdAt: string
  updatedAt: string
  state: string
  tone: Tone
  /** The addresses of the issues that merging it closes; null when GitHub didn't tell. */
  closes: string[] | null
}

/** `color` is GitHub's, as `#d73a4a`; null when it gave none. */
export type Label = { name: string; color: string | null }

export type Issue = {
  number: number
  title: string
  /** One line of plain text; empty when there is none. */
  description: string
  url: string
  author: string
  labels: Label[]
  /** The logins of those it's assigned to. */
  assignees: string[]
  createdAt: string
  updatedAt: string
}

export type Row = PullRequest | Issue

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

/** The question of a second press, before something on GitHub changes. */
export type Ask = {
  kind: 'merge' | 'close'
  number: number
  head: string
  at: number
  /** Whether the question said that the panel deletes the branch after the merge. */
  isBranchToGo: boolean
  /** Whether it said that a checkout on that branch then goes back to the default one. */
  isTidying: boolean
}

/** What a button hands to a new session. */
export type Work = 'review' | 'resolve' | 'autopilot'

/** The buttons that can start with a profile. */
export type Profiled = Exclude<Work, 'autopilot'>

/** The question of which profile one start takes, for a row of the repo at this URL. */
export type Choice = { kind: Profiled; number: number; repo: string; at: number }

/** What a new session starts with. */
export type Profile = {
  /** Stays when the name changes, so that a button keeps its profile. */
  id: string
  name: string
  /** As the person wrote it; empty for the usual one. */
  model: string
  /** One of the thinking levels; empty for the usual one. */
  effort: string
}

/** What each of those buttons says, and the prompt it sends; empty for the panel's own. */
export type ButtonField = `${Work}Label` | `${Work}Prompt`

/** What the person chose in the settings view, kept across sessions. */
export type Settings = Record<ButtonField, string> & {
  /** What the panel does with a pull request's branch once it's merged: on GitHub, and in a checkout that is on it. */
  afterMerge: 'keep' | 'delete'
  profiles: Profile[]
  /** The id of the profile that button starts with; empty for none. */
  reviewProfile: string
  resolveProfile: string
}

/** The profile being added or changed, as typed, and why it couldn't be saved. */
export type ProfileDraft = {
  profile: Profile
  /** As it was when it was opened; null for a new one. */
  old: Profile | null
  why: string | null
}

/** What is typed in a field of the settings and not saved, and why it couldn't be. */
export type Draft = { text: string; why: string | null }

export type Notice = { tone: Tone; text: string }

/** GitHub's own status; `unknown` when it can't be read. */
export type Service = 'operational' | 'degraded' | 'outage' | 'maintenance' | 'unknown'

export type Autopilot = { repo: string; checked: number[] }

/** How long ago a row was opened: at most a day, a week or a month, or longer than that. */
export type Opened = 'any' | 'day' | 'week' | 'month' | 'older'

/** Which rows of a list to draw. Each filter is `any` when it's off. */
export type Narrowing = {
  /** What is in the search field, as typed. */
  text: string
  /** `none` for the rows without a label, or a label's name after a `=`. */
  label: string
  opened: Opened
  /** A pull request's state, as its row says it. For issues, whether a listed pull request closes them: `yes` or `no`. */
  status: string
}

/** What narrows each list, for the repo at this URL. */
export type Search = { repo: string; prs: Narrowing; issues: Narrowing }

/** What a list is sorted by; `newest` is the usual order, GitHub's own. */
export type Order = 'newest' | 'oldest' | 'az' | 'za' | 'label' | 'status'

/** The row of each list that the keys act on, for the repo at this URL; null while none is chosen. */
export type Selected = { repo: string; prs: number | null; issues: number | null }

export type View = {
  /** `keys` is the list of the keys. */
  page: 'lists' | 'settings' | 'keys'
  settings: Settings
  drafts: Partial<Record<ButtonField, Draft>>
  /** Null while no profile is open to be changed. */
  profileDraft: ProfileDraft | null
  tab: 'prs' | 'issues'
  /** A folder named with /git-panel <folder>; null follows the session. */
  folder: string | null
  isLoading: boolean
  /** At most one row asks something at a time. */
  ask: Ask | Choice | null
  busy: { kind: 'merge' | 'close'; number: number } | null
  /** Sessions being started, as `https://github.com/acme/app resolve-12`. */
  starting: string[]
  /** How the last start of each item went, by the same key; shown in its row. */
  results: Record<string, Notice>
  /** Folders the panel has started a session in, not in a worktree of its own. */
  occupied: string[]
  notice: Notice | null
  /** Auto-pilot mode and the issues checked in it, for the repo at this URL; null when it's off. */
  autopilot: Autopilot | null
  /** Null until something is typed or filtered, and again once another repo is shown. */
  search: Search | null
  selected: Selected | null
  /** Each list's own, whichever repo is shown. */
  order: { prs: Order; issues: Order }
  /** Whether the folder's repo is on github.com, the only host GitHub's status is for. */
  isOnGitHub: boolean
  /** GitHub's status and when it was asked for; null before the first answer. */
  service: { state: Service; at: number } | null
}

declare module 'claude-code' {
  interface PluginState {
    'git-panel': { listing: Shaped<Listing | null>; view: Shaped<View> }
  }
}
