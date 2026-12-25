// GitLab's side of the mod, the pure half: which host and project a remote names, glab's
// arguments, and GitLab's JSON turned into the same rows as gh's.
import type { Branch, Issue, Label, PullRequest, Repo, Tone } from '../types'
import {
  LIMIT, clean, closeArgs, deleteBranchArgs, excerpt, firstLine, mergeArgs, parseSent, parseUsers, prStateArgs, tipArgs,
  usersArgs,
} from './github'
import type { Sent } from './github'

/** Where a remote points: a host, and the path of a project there. */
export type Place = { host: string; project: string }

const HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d+)?$/
const PROJECT = /^[\w.-]+(?:\/[\w.-]+)+$/

/** Of a git remote's address in any of its forms; null when it's on no host, as a folder is. */
export function placeOf(url: string): Place | null {
  const web = /^(https?|ssh|git|git\+ssh):\/\/(?:[^@/\s]+@)?([^@:/\s]+)(:\d+)?\/+(.+)$/i.exec(url)
  const scp = web ? null : /^(?:[^@:/\s]+@)?([^@:/\s]+):(?!\/\/)\/?(.+)$/.exec(url)
  const [scheme = 'ssh', name = '', port = '', path = ''] = web ? web.slice(1) : ['ssh', scp?.[1], '', scp?.[2]]
  // The port of ssh isn't the one GitLab's API is on; a web address's own is.
  const isUsual = !/^http/i.test(scheme) || port === (/^https$/i.test(scheme) ? ':443' : ':80')
  // GitLab.com's other name, for ssh where only the port of https is open.
  const host = `${name.toLowerCase().replace(/^altssh\.gitlab\.com$/, 'gitlab.com')}${isUsual ? '' : port}`
  const project = path.replace(/\/+$/, '').replace(/\.git$/, '')

  return HOST.test(host) && PROJECT.test(project) ? { host, project } : null
}

/**
 * Of `git remote -v`: where the checkout belongs, which is where `origin` points, or its first remote without one.
 * `isMixed` when another remote is on a host that may be a GitHub: gh then has the first say.
 */
export function homeOf(text: string): { place: Place; isMixed: boolean } | null {
  const remotes = text.split('\n').flatMap(line => {
    const [, name, url = ''] = /^(\S+)\t(\S+) \(fetch\)/.exec(line) ?? []

    return name ? [{ name, place: placeOf(url) }] : []
  })
  const place = (remotes.find(({ name }) => name === 'origin') ?? remotes[0])?.place
  if (!place) return null

  return { place, isMixed: remotes.some(one => one.place && one.place.host !== place.host && !isNamedGitLab(one.place)) }
}

export const isNamedGitLab = ({ host }: Place) => host.includes('gitlab')

/**
 * What every run of glab gets. By itself glab also writes to hosts that nobody asked for: it reports each command,
 * with the project's path, to the host of the checkout's first remote, signed in there or not, and looks for updates
 * of its own. Git is hidden from it, so that it knows no host but the one it's given. A token in the environment is
 * for whichever host the person had in mind, but glab sends it to any it knows: only the sign-in that glab keeps for
 * the host itself is used, with the address kept beside it.
 */
export const glabEnv = (host: string) => ({
  GIT_DIR: '/dev/null', GITLAB_HOST: host, GITLAB_REPO: '',
  GLAB_SEND_TELEMETRY: 'false', GLAB_CHECK_UPDATE: 'false', GLAB_SHOW_WHATS_NEW: 'false',
  GITLAB_TOKEN: '', GITLAB_ACCESS_TOKEN: '', OAUTH_TOKEN: '', JOB_TOKEN: '', GLAB_IS_OAUTH2: '', GLAB_ENABLE_CI_AUTOLOGIN: 'false',
  GITLAB_API_HOST: '', GITLAB_SUBFOLDER: '', GLAB_API_PROTOCOL: '', API_PROTOCOL: '', GLAB_USE_KEYRING: '', USE_KEYRING: '',
  // Would put the request's headers in what glab says went wrong.
  GLAB_DEBUG_HTTP: 'false',
  GLAB_NO_PROMPT: 'true', NO_COLOR: '1',
})

/**
 * Where glab keeps its sign-in to a host, which it writes at each sign-in and takes away at a sign-out. Read from
 * glab's own file: neither the host nor the token is touched, as they are by `glab auth status`.
 */
export const signInArgs = (host: string) => ['config', 'get', 'use_keyring', '--host', host]
/** What glab answers to that for a host it doesn't know. When it's anything, nothing can be told of the others. */
export const ANY_SIGN_IN_ARGS = ['config', 'get', 'use_keyring']

export const signInFirst = (host: string) => `glab isn't signed in to ${host}. Run: glab auth login --hostname ${host}`

/** What glab says went wrong, without the box it can put around it. */
export function glabReason(stderr: string, host: string): string {
  const lines = stderr.split('\n').map(line => line.trim())
  const said = lines.find(line => line.startsWith('glab: '))?.slice(6) ?? firstLine(lines.filter(line => line !== 'ERROR').join('\n'))

  return said.includes('HTTP 401') ? `${said}. If the sign-in to ${host} has ended, run: glab auth login --hostname ${host}` : said
}

/** A call to GitLab's API. Its `--hostname` takes no port: such a host is told by `glabEnv` alone. */
const api = ({ host, project }: Place, path: string, ...more: string[]) => [
  'api', ...(host.includes(':') ? [] : ['--hostname', host]), ...more, `projects/${encodeURIComponent(project)}${path}`,
]
const LISTED = `state=opened&per_page=${LIMIT}`
const NEWEST = `${LISTED}&order_by=created_at&sort=desc&with_labels_details=true`

export const projectArgs = (place: Place) => api(place, '')
export const mrArgs = (place: Place) => api(place, `/merge_requests?${NEWEST}`)
export const gitLabIssueArgs = (place: Place) => api(place, `/issues?${NEWEST}`)

type RawProject = { id?: number; path_with_namespace?: string; web_url?: string; default_branch?: string | null }
type RawItem = {
  iid: number
  title?: string
  description?: string | null
  web_url: string
  author?: { username?: string } | null
  labels?: { name?: string; color?: string }[] | null
  created_at?: string
  updated_at?: string
}
type RawMr = RawItem & {
  state?: string
  draft?: boolean
  source_branch?: string
  target_branch?: string
  source_project_id?: number | null
  target_project_id?: number | null
  sha?: string | null
  merge_commit_sha?: string | null
  squash_commit_sha?: string | null
  has_conflicts?: boolean
  detailed_merge_status?: string
  force_remove_source_branch?: boolean | null
}
type RawIssue = RawItem & { assignees?: { username?: string }[] | null }

/** Throws when the answer isn't a project's. */
export function parseProject(json: string, { host }: Place): Repo {
  const raw = JSON.parse(json) as RawProject
  if (!raw.id || !raw.path_with_namespace || !raw.web_url) throw new Error(`${host} didn't answer as GitLab does`)

  return {
    name: raw.path_with_namespace, url: raw.web_url,
    // Each merge request says itself how it merges, and whether its branch then goes.
    method: null, deletesBranch: false,
    defaultBranch: raw.default_branch || null,
    // By its number, so that an action lands on the project that was listed, whatever it's called by then.
    gitlab: { host, project: String(raw.id) },
  }
}

/** Every state a merge request's row can say, in the order a sort puts them. */
export const GITLAB_STATES = [
  'Ready',
  'Checks running', 'Needs review',
  'Conflicts', 'Changes requested', 'Pipeline must pass', 'Open threads', 'Needs rebase', 'Blocked',
  'Draft', 'Not checked',
] as const

type Standing = { state: (typeof GITLAB_STATES)[number]; tone: Tone }
const BLOCKED: Standing = { state: 'Blocked', tone: 'bad' }
const UNKNOWN: Standing = { state: 'Not checked', tone: 'none' }
const STANDINGS = new Map<string | undefined, Standing>([
  ['mergeable', { state: 'Ready', tone: 'good' }],
  ['ci_still_running', { state: 'Checks running', tone: 'wait' }],
  ['not_approved', { state: 'Needs review', tone: 'wait' }],
  ['conflict', { state: 'Conflicts', tone: 'bad' }],
  ['requested_changes', { state: 'Changes requested', tone: 'bad' }],
  ['ci_must_pass', { state: 'Pipeline must pass', tone: 'bad' }],
  ['discussions_not_resolved', { state: 'Open threads', tone: 'bad' }],
  ['need_rebase', { state: 'Needs rebase', tone: 'bad' }],
  ['draft_status', { state: 'Draft', tone: 'held' }],
  ...['unchecked', 'checking', 'preparing', 'approvals_syncing', undefined].map(one => [one, UNKNOWN] as const),
])

/** By the one thing that GitLab says stands in the way of the merge; its list has no result of a pipeline. */
function standingOf(raw: RawMr): Standing {
  if (raw.has_conflicts) return { state: 'Conflicts', tone: 'bad' }
  const own = STANDINGS.get(raw.detailed_merge_status) ?? BLOCKED

  return raw.draft && own.tone !== 'bad' ? { state: 'Draft', tone: 'held' } : own
}

const labelOf = (raw: { name?: string; color?: string }): Label => ({
  name: clean(raw.name),
  color: /^#[0-9a-f]{6}$/i.test(raw.color ?? '') ? raw.color ?? null : null,
})

const itemOf = (raw: RawItem) => ({
  number: raw.iid,
  title: clean(raw.title),
  description: excerpt(raw.description),
  url: raw.web_url,
  author: clean(raw.author?.username) || 'ghost',
  labels: (raw.labels ?? []).map(labelOf).filter(label => label.name),
  createdAt: raw.created_at ?? '',
  updatedAt: raw.updated_at ?? '',
})

const branchOf = (raw: Partial<RawMr>, number = raw.iid ?? 0): Branch => ({
  number, ref: raw.source_branch ?? '', base: raw.target_branch ?? '',
  isFork: raw.source_project_id && raw.target_project_id ? raw.source_project_id !== raw.target_project_id : null,
})

export const parseMrs = (json: string): PullRequest[] =>
  (JSON.parse(json) as RawMr[]).map(raw => ({
    ...itemOf(raw),
    ...branchOf(raw),
    branch: clean(raw.source_branch),
    head: raw.sha ?? '',
    ...standingOf(raw),
    // Asked for one by one only.
    closes: null,
    deletesBranch: raw.force_remove_source_branch === true,
  }))

export const parseGitLabIssues = (json: string): Issue[] =>
  (JSON.parse(json) as RawIssue[]).map(raw => ({
    ...itemOf(raw),
    assignees: (raw.assignees ?? []).map(one => clean(one.username)).filter(Boolean),
  }))

function parseSentMr(json: string, number: number): Sent {
  try {
    const raw = JSON.parse(json) as RawMr
    const isMerged = raw.state === 'merged'

    return {
      ...branchOf(raw, number),
      state: isMerged ? 'MERGED' : raw.state === 'opened' ? 'OPEN' : undefined,
      head: raw.sha ?? '',
      // A fast-forward makes no commit of its own: the last one of the branch is then the one that landed.
      commit: raw.merge_commit_sha ?? raw.squash_commit_sha ?? (isMerged ? raw.sha : null) ?? '',
      deletesBranch: raw.force_remove_source_branch === true,
    }
  } catch {
    return { ...branchOf({}, number), head: '', commit: '' }
  }
}

function parseMrUsers(json: string): Branch[] | null {
  try {
    const users = (JSON.parse(json) as RawMr[]).map(raw => branchOf(raw))

    return users.every(user => user.number && user.ref && user.base) ? users : null
  } catch {
    return null
  }
}

function parseTip(json: string): string {
  try {
    return (JSON.parse(json) as { commit?: { id?: string } }).commit?.id ?? ''
  } catch {
    return ''
  }
}

/** Why GitLab's own word on a branch keeps it: it lets a maintainer delete a protected one through its API. */
function lockOf(json: string): string | null {
  try {
    const { protected: isProtected } = JSON.parse(json) as { protected?: unknown }
    if (isProtected === false) return null
    if (isProtected === true) return "it's protected"
  } catch {
    // It didn't say, then.
  }

  return "GitLab didn't say whether it's protected"
}

/** What the panel asks of the place a repo is on, once it's listed. */
export type Forge = {
  /** Refused there if the branch moved since the list was read; null when it can't be asked for. */
  merge: (repo: Repo, number: number, head: string) => string[] | null
  sent: (repo: Repo, number: number) => string[]
  parseSent: (json: string, number: number) => Sent
  /** The open ones into a branch, or from one of its name, forks' too. */
  users: (repo: Repo, side: 'base' | 'head', ref: string) => string[]
  parseUsers: (json: string) => Branch[] | null
  tip: (repo: Repo, ref: string) => string[]
  parseTip: (text: string) => string
  /** Why the branch must stay, by the same answer; null when nothing there says so. */
  lockOf: (text: string) => string | null
  deleteBranch: (repo: Repo, ref: string) => string[]
  /** In the reason of a refused delete, when there was nothing left to delete. */
  gone: string
  close: (repo: Repo, number: number) => string[]
}

const GITHUB: Forge = {
  merge: (repo, number, head) => repo.method && mergeArgs(repo, repo.method, number, head),
  sent: prStateArgs, parseSent, users: usersArgs, parseUsers,
  tip: tipArgs, parseTip: text => text.trim(),
  // GitHub itself refuses to delete a protected branch.
  lockOf: () => null,
  deleteBranch: deleteBranchArgs, gone: 'Reference does not exist',
  close: closeArgs,
}

const placeIn = (repo: Repo): Place => repo.gitlab ?? { host: '', project: '' }
const branchPath = (ref: string) => `/repository/branches/${encodeURIComponent(ref)}`

const GITLAB: Forge = {
  // A raw field: a commit of digits alone stays text. GitLab takes a merge without a commit too, so the panel must not send one.
  merge: (repo, number, head) => (/^[0-9a-f]{40,64}$/.test(head)
    ? api(placeIn(repo), `/merge_requests/${number}/merge`, '--method', 'PUT', '--raw-field', `sha=${head}`) : null),
  sent: (repo, number) => api(placeIn(repo), `/merge_requests/${number}`),
  parseSent: parseSentMr,
  users: (repo, side, ref) =>
    api(placeIn(repo), `/merge_requests?${LISTED}&${side === 'base' ? 'target' : 'source'}_branch=${encodeURIComponent(ref)}`),
  parseUsers: parseMrUsers,
  tip: (repo, ref) => api(placeIn(repo), branchPath(ref)),
  parseTip, lockOf,
  deleteBranch: (repo, ref) => api(placeIn(repo), branchPath(ref), '--method', 'DELETE'),
  gone: 'HTTP 404',
  close: (repo, number) => api(placeIn(repo), `/issues/${number}`, '--method', 'PUT', '--raw-field', 'state_event=close'),
}

export const forgeOf = (repo: Repo): Forge => (repo.gitlab ? GITLAB : GITHUB)

/** One of the panel's own sentences, never a name or a title, in the words of the place the repo is on. */
export const inWordsOf = (repo: Repo | null | undefined, text: string) =>
  repo?.gitlab ? text.replaceAll('GitHub', 'GitLab').replaceAll('pull request', 'merge request').replaceAll('Pull request', 'Merge request') : text
