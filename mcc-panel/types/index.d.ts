/** A limit's use, in percent, and when it starts over. */
export type Limit = { percent: number; resetsAt: string | null }

export type Account = {
  name: string
  isDefault: boolean
  isDevin: boolean
  /** Billed by the API: it has a spend and no limits, and never a login to renew. */
  isApiKey: boolean
  /** Why its usage can't be read; null when nothing is wrong. */
  problem: string | null
  /** 5 hours, or a day for Devin. */
  short: Limit | null
  week: Limit | null
  /** Models with a weekly limit of their own, and when those were read. */
  models: (Limit & { name: string })[]
  modelsUpdatedAt: string | null
  updatedAt: string | null
  lastUsedAt: string | null
  loginEndsAt: string | null
  isLoginEnding: boolean
  overageUsd: number | null
  spentUsd: number | null
  budgetUsd: number | null
}

export type Board = {
  accounts: Account[]
  /** When every account was last looked up live. */
  refreshedAt: string | null
  readAt: number
}

export type Service = 'operational' | 'degraded_performance' | 'partial_outage' | 'major_outage' | 'under_maintenance' | 'unknown'

/** Percents; null for what can't be read. */
export type Machine = { cpu: number | null; memory: number | null; disk: number | null }

export type View = {
  now: number
  isDetailed: boolean
  isRefreshing: boolean
  readError: string | null
  liveError: string | null
  /** What the last live lookup found wrong, by account. */
  issues: Record<string, string>
  /** Login ends only a live lookup can read, by account. */
  logins: Record<string, string>
  /** The profile `mcc run` starts in this folder, when one is set for it. */
  here: string | null
  service: { state: Service; at: number } | null
  machine: Machine | null
}

declare module 'claude-code' {
  interface PluginState {
    'mcc-panel': { board: Shaped<Board | null>; view: Shaped<View> }
  }
}
