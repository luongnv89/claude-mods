// Pure half of the mod: gh's arguments, and gh's JSON turned into rows.
import type { Issue, MergeMethod, PullRequest, Repo, Tone } from '../types'

export const LIMIT = 50

export const REPO_ARGS = [
  'repo', 'view', '--json',
  'nameWithOwner,url,squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,deleteBranchOnMerge',
]
export const PR_ARGS = [
  'pr', 'list', '--limit', String(LIMIT), '--json',
  'number,title,url,author,isDraft,headRefName,headRefOid,createdAt,reviewDecision,statusCheckRollup,mergeable',
]
export const ISSUE_ARGS = [
  'issue', 'list', '--limit', String(LIMIT), '--json',
  'number,title,url,author,labels,createdAt',
]

/** `host/owner/name`, so an action lands on the repo that was listed. */
const repoFlag = (repo: Repo) => ['-R', repo.url.replace(/^https?:\/\//, '')]

/** Refused by GitHub if the branch moved since the list was read. */
export const mergeArgs = (repo: Repo, method: MergeMethod, number: number, head: string) => [
  'pr', 'merge', String(number), ...repoFlag(repo), `--${method}`, '--match-head-commit', head,
]
export const prStateArgs = (repo: Repo, number: number) => [
  'pr', 'view', String(number), ...repoFlag(repo), '--json', 'state',
]
export const closeArgs = (repo: Repo, number: number) => [
  'issue', 'close', String(number), ...repoFlag(repo),
]

type Check = { status?: string; conclusion?: string; state?: string }
type RawRepo = {
  nameWithOwner: string
  url: string
  squashMergeAllowed?: boolean
  mergeCommitAllowed?: boolean
  rebaseMergeAllowed?: boolean
  deleteBranchOnMerge?: boolean
}
type RawItem = {
  number: number
  title?: string
  url: string
  author?: { login?: string } | null
  createdAt?: string
}
type RawPr = RawItem & {
  isDraft?: boolean
  headRefName?: string
  headRefOid?: string
  reviewDecision?: string
  statusCheckRollup?: Check[] | null
  mergeable?: string
}
type RawIssue = RawItem & { labels?: { name?: string }[] | null }

// A title is anyone's text: control and invisible characters are dropped.
const clean = (text: string | undefined) =>
  (text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, ' ').trim()

const FAILED = ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']

function checksOf(rollup: Check[] | null | undefined): 'none' | 'fail' | 'pending' | 'pass' {
  if (!rollup?.length) return 'none'
  if (rollup.some(c => FAILED.includes(c.conclusion ?? '') || FAILED.includes(c.state ?? ''))) return 'fail'
  const isPending = (c: Check) =>
    (!!c.status && c.status !== 'COMPLETED') || c.state === 'PENDING' || c.state === 'EXPECTED'

  return rollup.some(isPending) ? 'pending' : 'pass'
}

function stateOf(pr: RawPr): { state: string; tone: Tone } {
  const checks = checksOf(pr.statusCheckRollup)
  if (pr.isDraft) return { state: 'Draft', tone: 'wait' }
  if (pr.mergeable === 'CONFLICTING') return { state: 'Conflicts', tone: 'bad' }
  if (checks === 'fail') return { state: 'Checks failed', tone: 'bad' }
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return { state: 'Changes requested', tone: 'bad' }
  if (checks === 'pending') return { state: 'Checks running', tone: 'wait' }
  if (pr.reviewDecision === 'REVIEW_REQUIRED') return { state: 'Needs review', tone: 'wait' }
  if (pr.reviewDecision === 'APPROVED') return { state: 'Approved', tone: 'good' }
  if (checks === 'pass') return { state: 'Checks passed', tone: 'good' }

  return { state: 'No checks', tone: 'none' }
}

export function parseRepo(json: string): Repo {
  const raw = JSON.parse(json) as RawRepo
  const method = raw.squashMergeAllowed ? 'squash'
    : raw.mergeCommitAllowed ? 'merge'
    : raw.rebaseMergeAllowed ? 'rebase'
    : null

  return { name: raw.nameWithOwner, url: raw.url, method, deletesBranch: raw.deleteBranchOnMerge === true }
}

const itemOf = (raw: RawItem) => ({
  number: raw.number,
  title: clean(raw.title),
  url: raw.url,
  author: clean(raw.author?.login) || 'ghost',
  createdAt: raw.createdAt ?? '',
})

export const parsePrs = (json: string): PullRequest[] =>
  (JSON.parse(json) as RawPr[]).map(raw => ({
    ...itemOf(raw),
    branch: clean(raw.headRefName),
    head: raw.headRefOid ?? '',
    ...stateOf(raw),
  }))

export const parseIssues = (json: string): Issue[] =>
  (JSON.parse(json) as RawIssue[]).map(raw => ({
    ...itemOf(raw),
    labels: (raw.labels ?? []).map(label => clean(label.name)).filter(Boolean),
  }))

export function age(createdAt: string, now: number): string {
  const seconds = Math.max(0, (now - Date.parse(createdAt)) / 1000)
  if (Number.isNaN(seconds)) return ''
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d`
  if (seconds < 86400 * 365) return `${Math.floor(seconds / (86400 * 30))}mo`

  return `${Math.floor(seconds / (86400 * 365))}y`
}

export const firstLine = (text: string) =>
  text.split('\n').map(line => line.trim()).find(Boolean) ?? ''
