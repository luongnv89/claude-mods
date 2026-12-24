// Pure half of the mod: mcc's JSON turned into accounts, and accounts into words.
// The rules are rex-mcc's: https://github.com/luongnv89/rex-extensions/tree/main/mcc
import type { Account, Board, Limit, Service } from '../types'

const HOUR = 3_600_000
const DAY = 24 * HOUR

type RawLimit = { percent?: unknown; resets_at?: string | null } | null | undefined
type RawProfile = {
  name?: string
  is_default?: boolean
  provider?: string
  auth?: string
  last_activity?: string | null
  login_expires_at?: string | null
  login_warning?: boolean
  usage?: {
    status?: string
    reason?: string | null
    five_hour?: RawLimit
    weekly?: RawLimit
    daily?: RawLimit
    updated_at?: string | null
    overage_usd?: unknown
    est_cost_usd?: unknown
    budget_usd?: unknown
    extras?: { updated_at?: string | null; models?: ({ model?: string; percent?: unknown; resets_at?: string | null } | null)[] | null } | null
  } | null
}

const clean = (text: string | undefined) => (text ?? '').replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\ufeff]+/g, ' ').trim()
const numberOf = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function limitOf(raw: RawLimit): Limit | null {
  const percent = numberOf(raw?.percent)

  return percent === null ? null : { percent, resetsAt: raw?.resets_at ?? null }
}

function accountOf(raw: RawProfile): Account {
  const { usage } = raw
  const isDevin = raw.provider === 'devin'
  const isApiKey = raw.auth === 'api_key'
  const isRead = usage?.status === 'ok'

  return {
    name: clean(raw.name),
    isDefault: raw.is_default === true,
    isDevin,
    isApiKey,
    problem: isApiKey || isRead ? null : (usage?.reason ?? 'unavailable'),
    short: limitOf(isDevin ? usage?.daily : usage?.five_hour),
    week: limitOf(usage?.weekly),
    models: (usage?.extras?.models ?? []).flatMap(model => {
      const limit = limitOf(model)
      const name = clean(model?.model)

      return limit && name ? [{ ...limit, name }] : []
    }),
    modelsUpdatedAt: usage?.extras?.updated_at ?? null,
    updatedAt: usage?.updated_at ?? null,
    lastUsedAt: raw.last_activity ?? null,
    loginEndsAt: raw.login_expires_at ?? null,
    isLoginEnding: raw.login_warning === true,
    overageUsd: numberOf(usage?.overage_usd),
    spentUsd: numberOf(usage?.est_cost_usd),
    budgetUsd: numberOf(usage?.budget_usd),
  }
}

/** Least used this week first, then those without a weekly limit, then API keys. */
function byWeek(a: Account, b: Account): number {
  const rank = (one: Account) => (one.isApiKey ? 2 : one.week ? 0 : 1)

  return rank(a) - rank(b) || (rank(a) === 0 ? (a.week?.percent ?? 0) - (b.week?.percent ?? 0) : 0)
}

export function parseUsage(json: string, readAt: number): Board {
  const raw = JSON.parse(json) as { schema?: number; refreshed_at?: string | null; profiles?: RawProfile[] } | null
  if (raw?.schema !== 2 || !Array.isArray(raw.profiles)) {
    throw new Error(`Unexpected mcc output (schema ${raw?.schema ?? '?'}). Update mcc.`)
  }

  return { accounts: raw.profiles.map(accountOf).sort(byWeek), refreshedAt: raw.refreshed_at ?? null, readAt }
}

/** The profile set for this folder or a parent; mcc's own fallback to the default is none. */
export const parseHere = (text: string) =>
  /^Here: `([^`]+)`(?: \(.*\))? — (?:the default for |inherited from parent folder )/.exec(text)?.[1] ?? null

const SERVICES = ['operational', 'degraded_performance', 'partial_outage', 'major_outage', 'under_maintenance'] as const

export function parseService(json: string): Service {
  const { components } = JSON.parse(json) as { components?: { name?: string; status?: string }[] }
  const status = components?.find(one => one.name?.trim().toLowerCase() === 'claude code')?.status

  return SERVICES.find(one => one === status) ?? 'unknown'
}

const REASONS: Record<string, string> = {
  not_logged_in: 'not logged in',
  token_expired: 'login expired',
  unauthorized: 'login rejected',
  rate_limited: 'rate limited, try again later',
  network: 'network error',
  http_error: 'server error',
  parse_error: 'bad response',
  disabled: 'usage off (MCC_NO_USAGE)',
  no_data: 'no usage read yet',
}
const NEEDS_LOGIN = ['not_logged_in', 'token_expired', 'unauthorized']

const loginCommand = (account: Account) =>
  account.isDevin ? 'devin auth login' : `mcc login ${account.isDefault ? 'default' : account.name}`

/** What is wrong with an account and what to run about it; null when nothing is. */
export function problemOf(account: Account, liveIssue: string | undefined, now: number): string | null {
  const reason = account.isApiKey ? null : (liveIssue ?? account.problem)
  if (reason) {
    const text = REASONS[reason] ?? reason.replace(/_/g, ' ')

    return NEEDS_LOGIN.includes(reason) ? `${text}. Run: ${loginCommand(account)}` : text
  }
  if (!account.isLoginEnding || account.isApiKey) return null
  const left = until(account.loginEndsAt, now)

  return `login ends ${left && left !== 'now' ? `in ${left}` : 'now'}. Run: ${loginCommand(account)}`
}

/** Time to go: 42m, 3h05, 5d3h. */
export function until(iso: string | null, now: number): string {
  const minutes = Math.ceil((Date.parse(iso ?? '') - now) / 60_000)
  if (Number.isNaN(minutes)) return ''
  if (minutes <= 0) return 'now'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)

  return hours < 24 ? `${hours}h${String(minutes % 60).padStart(2, '0')}` : `${Math.floor(hours / 24)}d${hours % 24}h`
}

/** Time gone by: 7m, 3h, 2d. */
export function since(iso: string | null, now: number): string {
  const gone = now - Date.parse(iso ?? '')
  if (Number.isNaN(gone)) return ''
  if (gone < 60_000) return 'now'
  if (gone < HOUR) return `${Math.floor(gone / 60_000)}m`

  return gone < DAY ? `${Math.floor(gone / HOUR)}h` : `${Math.floor(gone / DAY)}d`
}

export const ago = (iso: string | null, now: number) => {
  const gone = since(iso, now)

  return gone === 'now' ? 'just now' : gone && `${gone} ago`
}

export const isStale = (iso: string | null, now: number) => now - Date.parse(iso ?? '') > HOUR

/** mcc's own marks: `!` from 80%, `!!` from 95%. */
export const flag = (percent: number) => (percent >= 95 ? '!!' : percent >= 80 ? '!' : '')

export function spendOf(account: Account): { text: string; percent: number | null } {
  const { spentUsd, budgetUsd } = account
  const budget = budgetUsd !== null && budgetUsd > 0 ? ` of $${budgetUsd.toFixed(2)} budget` : ''
  if (spentUsd === null) return { text: `no cost recorded yet${budget && `,${budget.replace(' of', '')}`}`, percent: null }

  return {
    text: `est. $${spentUsd.toFixed(2)} this month${budget}`,
    percent: budget ? (spentUsd / (budgetUsd ?? 1)) * 100 : null,
  }
}

export const highest = (limits: (Limit | null)[]) =>
  limits.reduce<number | null>((top, one) => (one ? Math.max(top ?? 0, one.percent) : top), null)

/** mcc's first line of error, past the risk notice of a live lookup. */
export const firstError = (text: string) =>
  text.split('\n').map(line => line.trim()).find(line => line && !line.startsWith('⚠')) ?? ''
