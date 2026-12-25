// Pure half of the mod: gh's arguments, and gh's JSON turned into rows.
import type { Branch, Issue, Label, MergeMethod, PullRequest, Repo, Service, Tone } from '../types'

export const LIMIT = 50
// A body can be 64 kB, and $.process.run keeps 4 MiB of what gh writes: enough of
// each is left for a line of it, past a long template.
const CUT_BODIES = 'map(.body = (.body // "")[0:8000])'

export const REPO_ARGS = [
  'repo', 'view', '--json',
  'nameWithOwner,url,squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed,deleteBranchOnMerge,defaultBranchRef',
]
export const PR_ARGS = [
  'pr', 'list', '--limit', String(LIMIT), '--json',
  'number,title,body,url,author,labels,isDraft,headRefName,headRefOid,baseRefName,isCrossRepository,createdAt,updatedAt,reviewDecision,statusCheckRollup,mergeable',
  '--jq', CUT_BODIES,
]
// Asked for apart from the rest: a gh that doesn't know the field refuses the whole call.
export const CLOSES_ARGS = ['pr', 'list', '--limit', String(LIMIT), '--json', 'number,closingIssuesReferences']
export const ISSUE_ARGS = [
  'issue', 'list', '--limit', String(LIMIT), '--json',
  'number,title,body,url,author,labels,assignees,createdAt,updatedAt',
  '--jq', CUT_BODIES,
]

export const forgeName = (repo: Repo | null | undefined) => (repo?.gitlab ? 'GitLab' : 'GitHub')
/** A pull request's number as the place it's on writes it. An issue's is `#12` on both. */
export const prRef = (repo: Repo | null | undefined, number: number) => `${repo?.gitlab ? '!' : '#'}${number}`

/** `host/owner/name`, so an action lands on the repo that was listed. */
const repoFlag = (repo: Repo) => ['-R', repo.url.replace(/^https?:\/\//, '')]

/** Refused by GitHub if the branch moved since the list was read. */
export const mergeArgs = (repo: Repo, method: MergeMethod, number: number, head: string) => [
  'pr', 'merge', String(number), ...repoFlag(repo), `--${method}`, '--match-head-commit', head,
]
export const prStateArgs = (repo: Repo, number: number) => [
  'pr', 'view', String(number), ...repoFlag(repo), '--json', 'state,headRefName,headRefOid,baseRefName,isCrossRepository,mergeCommit',
]
/** The open pull requests into a branch, or from one of its name, forks' too. The name is anyone's text: `=` keeps it a value. */
export const usersArgs = (repo: Repo, side: 'base' | 'head', ref: string) => [
  'pr', 'list', ...repoFlag(repo), '--state', 'open', '--limit', String(LIMIT), `--${side}=${ref}`,
  '--json', 'number,headRefName,baseRefName,isCrossRepository',
]
export const closeArgs = (repo: Repo, number: number) => [
  'issue', 'close', String(number), ...repoFlag(repo),
]

/** A branch of the repo itself, by GitHub's API. Its name is anyone's text, so each part is encoded. */
const refArgs = (repo: Repo, collection: 'ref' | 'refs', ref: string) => [
  '--hostname', repo.url.replace(/^https?:\/\//, '').split('/')[0] ?? '',
  `repos/${repo.name}/git/${collection}/heads/${ref.split('/').map(encodeURIComponent).join('/')}`,
]
export const tipArgs = (repo: Repo, ref: string) => ['api', ...refArgs(repo, 'ref', ref), '--jq', '.object.sha']
// Not `gh pr merge --delete-branch`: that changes the local checkout too, and doesn't wait to know of the merge.
export const deleteBranchArgs = (repo: Repo, ref: string) => ['api', '-X', 'DELETE', ...refArgs(repo, 'refs', ref)]

// Git's own rules, as far as they matter in an address: no `..`, no part that is empty or starts with a dot.
export const isBranchName = (ref: string) =>
  !/[\x00-\x20\x7f~^:?*[\\\p{Cs}]|\.\.|@\{/u.test(ref) && ref.split('/').every(part => part && !part.startsWith('.'))

/** Why the panel must not delete a pull request's branch; null when it may. What GitHub didn't tell keeps it. */
export function keptBecause(repo: Repo, prs: Branch[], { number, ref, base, isFork }: Branch): string | null {
  if (isFork !== false) return isFork ? "it's in a fork" : `${forgeName(repo)} didn't say whether it's in a fork`
  if (!ref || !base || !repo.defaultBranch) return `${forgeName(repo)} didn't say which branch is which`
  if (ref === repo.defaultBranch) return "it's the default branch"
  if (ref === base) return "it's the branch merged into"
  if (!isBranchName(ref)) return "its name isn't one git takes"
  const user = prs.find(pr => pr.number !== number && (pr.base === ref || (pr.ref === ref && !pr.isFork)))

  return user ? `${prRef(repo, user.number)} uses it too` : null
}

type Check = { status?: string; conclusion?: string; state?: string }
type RawRepo = {
  nameWithOwner: string
  url: string
  squashMergeAllowed?: boolean
  mergeCommitAllowed?: boolean
  rebaseMergeAllowed?: boolean
  deleteBranchOnMerge?: boolean
  defaultBranchRef?: { name?: string } | null
}
type RawItem = {
  number: number
  title?: string
  body?: string | null
  url: string
  author?: { login?: string } | null
  labels?: { name?: string; color?: string }[] | null
  createdAt?: string
  updatedAt?: string
}
type RawBranch = { headRefName?: string; baseRefName?: string; isCrossRepository?: boolean }
type RawPr = RawItem & RawBranch & {
  isDraft?: boolean
  headRefOid?: string
  reviewDecision?: string
  statusCheckRollup?: Check[] | null
  mergeable?: string
}
type RawIssue = RawItem & { assignees?: { login?: string }[] | null }

// A title is anyone's text: control and invisible characters are dropped.
export const clean = (text: string | undefined) =>
  (text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, ' ').trim()

// What a row can show of a description, and how much of its prose is read for that.
const EXCERPT = 300
const EXCERPT_SOURCE = 2000

// Found in one pass, so that a mark inside one of them is not taken for another's:
// a comment, a block of code, in a list or a quote too (left open, either runs to
// the end, as on GitHub), a code span, and an escaped character.
const LITERAL = new RegExp([
  /<!--[\s\S]*?(?:-->|$(?![\s\S]))/,
  /^(?:[ \t]*(?:>|[-*+]|\d+[.)]))*[ \t]*(`{3,}(?!`)(?=[^`\n]*$)|~{3,}(?!~)).*$[\s\S]*?(?:^[ \t>]*\1[`~]*[ \t]*$|$(?![\s\S]))/,
  /(?<!`)(`+)(?!`)((?:.|\n(?!\n))+?)(?<!`)\2(?!`)/,
  /\\([!-/:-@[-`{-~])/,
].map(one => one.source).join('|'), 'gm')
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }

/**
 * A Markdown body as one line of prose. Its headings, template comments, code
 * blocks and images are left out: they say little without the rest.
 */
export function excerpt(body: string | null | undefined): string {
  // Code spans and escaped characters are put back at the end, as they are.
  const kept: string[] = []
  const text = (body ?? '')
    .replace(/[\x01\x02]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(LITERAL, (_, _fence, _ticks, code?: string, escaped?: string) => {
      const literal = code ?? escaped

      return literal === undefined ? ' ' : `\x01${kept.push(literal) - 1}\x02`
    })
    .replace(/!\[[^[\]]*\](?:\([^()]*(?:\([^()]*\)[^()]*)*\)|\[[^[\]]*\])/g, ' ')
    .replace(/<(https?:[^\s<>]+)>/gi, '$1')
    // A tag within a word or before a full stop leaves no gap; any other does.
    .replace(/<\/?(?:a|b|code|em|i|kbd|span|strong|sub|sup)\b[^<>]*>/gi, '')
    .replace(/<\/?[a-z][^<>]*>/gi, ' ')
    .slice(0, EXCERPT_SOURCE)
    .replace(/\x01\d*$/, '')
    .replace(/^ {0,3}\[[^\]]+\]:.*$/gm, '')
    .replace(/\[([^\]]*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])/g, '$1')
    .replace(/^(?:[ \t]*>)+/gm, '')
    .replace(/^[ \t]*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gim, '')
    .replace(/^ {0,3}#{1,6}(?:[ \t].*)?$/gm, '')
    .replace(/^[-=*_|:+ \t]{3,}$/gm, '')
    .replace(/^[ \t]*\|.*$/gm, row => row.replace(/\|/g, ' '))
    .replace(/^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]+|$)(?:\[[ x]\](?=\s|$))?/gim, '')
    .replace(/(\*\*|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(?<!\w)__(?=\S)([\s\S]*?\S)__(?!\w)/g, '$1')
    .replace(/\*(?=\S)([^*]*?\S)\*/g, '$1')
    .replace(/(?<!\w)_(?=\S)([^_]*?\S)_(?!\w)/g, '$1')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ENTITY[name] ?? '')
    .replace(/\x01(\d+)\x02/g, (_, i: string) => kept[Number(i)] ?? '')

  return [...clean(text).replace(/\s+/g, ' ')].slice(0, EXCERPT).join('')
}

const FAILED = ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']

function checksOf(rollup: Check[] | null | undefined): 'none' | 'fail' | 'pending' | 'pass' {
  if (!rollup?.length) return 'none'
  if (rollup.some(c => FAILED.includes(c.conclusion ?? '') || FAILED.includes(c.state ?? ''))) return 'fail'
  const isPending = (c: Check) =>
    (!!c.status && c.status !== 'COMPLETED') || c.state === 'PENDING' || c.state === 'EXPECTED'

  return rollup.some(isPending) ? 'pending' : 'pass'
}

/** Every state a pull request's row can say, in the order a sort puts them: ready, waiting, blocked, the rest. */
export const STATES = [
  'Approved', 'Checks passed',
  'Checks running', 'Needs review',
  'Conflicts', 'Checks failed', 'Changes requested',
  'Draft', 'No checks',
] as const

function stateOf(pr: RawPr): { state: (typeof STATES)[number]; tone: Tone } {
  const checks = checksOf(pr.statusCheckRollup)
  if (pr.mergeable === 'CONFLICTING') return { state: 'Conflicts', tone: 'bad' }
  if (checks === 'fail') return { state: 'Checks failed', tone: 'bad' }
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return { state: 'Changes requested', tone: 'bad' }
  // After what is wrong with it: being a draft doesn't hide a problem.
  if (pr.isDraft) return { state: 'Draft', tone: 'held' }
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

  return {
    name: raw.nameWithOwner, url: raw.url, method,
    deletesBranch: raw.deleteBranchOnMerge === true, defaultBranch: raw.defaultBranchRef?.name || null,
  }
}

const branchOf = (number: number, raw: RawBranch): Branch => ({
  number, ref: raw.headRefName ?? '', base: raw.baseRefName ?? '', isFork: raw.isCrossRepository ?? null,
})

/** A pull request after its merge was sent; no state when gh's answer can't be read. */
export type Sent = Branch & {
  state?: string
  /** Its last commit, and the one its merge made; empty when GitHub didn't tell. */
  head: string
  commit: string
}
export function parseSent(json: string, number: number): Sent {
  try {
    const raw = JSON.parse(json) as RawBranch & { state?: string; headRefOid?: string; mergeCommit?: { oid?: string } | null }

    return { ...branchOf(number, raw), state: raw.state, head: raw.headRefOid ?? '', commit: raw.mergeCommit?.oid ?? '' }
  } catch {
    return { ...branchOf(number, {}), head: '', commit: '' }
  }
}

/** What `usersArgs` asked for; null when gh's answer can't be read. */
export function parseUsers(json: string): Branch[] | null {
  try {
    const users = (JSON.parse(json) as (RawBranch & { number: number })[]).map(raw => branchOf(raw.number, raw))

    return users.every(user => user.number && user.ref && user.base) ? users : null
  } catch {
    return null
  }
}

const labelOf = (raw: { name?: string; color?: string }): Label => ({
  name: clean(raw.name),
  color: /^[0-9a-f]{6}$/i.test(raw.color ?? '') ? `#${raw.color}` : null,
})

const itemOf = (raw: RawItem) => ({
  number: raw.number,
  title: clean(raw.title),
  description: excerpt(raw.body),
  url: raw.url,
  author: clean(raw.author?.login) || 'ghost',
  labels: (raw.labels ?? []).map(labelOf).filter(label => label.name),
  createdAt: raw.createdAt ?? '',
  updatedAt: raw.updatedAt ?? '',
})

/** Which issues each pull request closes, by its number. Empty when gh's answer can't be read. */
export function parseCloses(json: string): Map<number, string[]> {
  try {
    const raws = JSON.parse(json) as { number: number; closingIssuesReferences?: { url: string }[] }[]

    return new Map(raws.flatMap(raw =>
      raw.closingIssuesReferences ? [[raw.number, raw.closingIssuesReferences.map(issue => issue.url)] as const] : []))
  } catch {
    return new Map()
  }
}

export const parsePrs = (json: string, closes: Map<number, string[]>): PullRequest[] =>
  (JSON.parse(json) as RawPr[]).map(raw => ({
    ...itemOf(raw),
    ...branchOf(raw.number, raw),
    branch: clean(raw.headRefName),
    head: raw.headRefOid ?? '',
    ...stateOf(raw),
    closes: closes.get(raw.number) ?? null,
  }))

export const parseIssues = (json: string): Issue[] =>
  (JSON.parse(json) as RawIssue[]).map(raw => ({
    ...itemOf(raw),
    assignees: (raw.assignees ?? []).map(one => clean(one.login)).filter(Boolean),
  }))

export function age(since: string, now: number): string {
  const seconds = Math.max(0, (now - Date.parse(since)) / 1000)
  if (Number.isNaN(seconds)) return ''
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d`
  if (seconds < 86400 * 365) return `${Math.floor(seconds / (86400 * 30))}mo`

  return `${Math.floor(seconds / (86400 * 365))}y`
}

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\u{20000}-\u{3fffd}\p{Emoji_Presentation}]/u
export const cells = (text: string) => [...text].reduce((sum, char) => sum + (WIDE.test(char) ? 2 : 1), 0)

const LABEL_CELLS = 18
export function shorten(name: string, room: number): string {
  if (cells(name) <= room) return name
  let short = ''
  for (const char of name) {
    if (cells(short + char) >= room) break
    short += char
  }

  return `${short.trimEnd()}…`
}

/**
 * The labels that fit on one line of `room` cells, and how many don't. Each is
 * drawn as a dot, a space and its name, two spaces apart. The first always
 * shows, however little room there is.
 */
export function fitLabels(labels: Label[], room: number): { shown: Label[]; hidden: number } {
  const shown: Label[] = []
  let used = 0
  for (const [i, label] of labels.entries()) {
    const name = shorten(label.name, LABEL_CELLS)
    const width = (i ? 2 : 0) + 2 + cells(name)
    const hidden = labels.length - i - 1
    // Room for the count, should this be the last one shown.
    const count = hidden ? 2 + `+${hidden}`.length : 0
    if (i && used + width + count > room) break
    shown.push({ ...label, name })
    used += width
  }

  return { shown, hidden: labels.length - shown.length }
}

/** Whether an address, a web page's or a git remote's in any of its forms, is on github.com. */
export const isGitHubUrl = (url: string) =>
  /^(?:(?:https?|ssh|git):\/\/)?(?:[^@/\s]+@)?(?:(?:www|ssh)\.)?github\.com(?::|\/)/i.test(url)

/** Of `git remote -v`: any remote will do, as gh too looks past the ones that aren't on GitHub. */
export const hasGitHubRemote = (text: string) =>
  text.split('\n').some(line => isGitHubUrl(line.split('\t')[1] ?? ''))

const SERVICES = new Map<unknown, Service>([
  ['none', 'operational'],
  ['minor', 'degraded'],
  ['major', 'outage'],
  ['critical', 'outage'],
  ['maintenance', 'maintenance'],
])

/** Of githubstatus.com's status.json. Throws when the text isn't JSON. */
export function parseService(json: string): Service {
  const raw = JSON.parse(json) as { status?: { indicator?: unknown } | null } | null

  return SERVICES.get(raw?.status?.indicator) ?? 'unknown'
}

export const firstLine = (text: string) =>
  text.split('\n').map(line => line.trim()).find(Boolean) ?? ''
