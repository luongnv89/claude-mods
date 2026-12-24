// Pure half of the lists: which rows are drawn of what GitHub answered.
import type { Label, Order, Repo, Row, Search } from '../types'
import { STATES } from './github'

/** The search, when it was typed for this repo: another one starts without. */
export const searchOf = (search: Search | null, repo: Repo | null): Search | null =>
  repo && search?.repo === repo.url ? search : null

/** What a refresh leaves of the search. A repo that can't be read now says nothing of the next one. */
export const searchAfter = (search: Search | null, repo: Repo | null): Search | null =>
  repo ? searchOf(search, repo) : search

// An accented letter can come as one character or as two: both are the same here.
const plain = (text: string) => text.normalize('NFC').toLowerCase()

const byName = new Intl.Collator('en', { numeric: true }).compare

/** Its labels as a list sorted by label shows them: the first is the one that places the row. */
export const sortLabels = (labels: Label[]) => [...labels].sort((a, b) => byName(a.name, b.name))

const openedAt = (row: Row) => Date.parse(row.createdAt) || null
const labelOf = (row: Row) => sortLabels(row.labels)[0]?.name ?? null
// A pull request's is what its row says. An issue's is whether someone has it: the ones free to take come first.
const statusOf = (row: Row) => ('state' in row ? STATES.findIndex(state => state === row.state) : Math.min(row.assignees.length, 1))

/** Compares two rows by a value of theirs. A row without one comes last, whichever way the others go. */
const by = <V>(valueOf: (row: Row) => V | null, compare: (a: V, b: V) => number) => (a: Row, b: Row) => {
  const [x, y] = [valueOf(a), valueOf(b)]

  return x === null || y === null ? Number(x === null) - Number(y === null) : compare(x, y)
}

// Each its own, none another one reversed: rows that tie stay in GitHub's order in all of them.
const ORDERS: Record<Order, (a: Row, b: Row) => number> = {
  newest: by(openedAt, (a, b) => b - a),
  oldest: by(openedAt, (a, b) => a - b),
  az: (a, b) => byName(a.title, b.title),
  za: (a, b) => byName(b.title, a.title),
  label: by(labelOf, byName),
  status: by(statusOf, (a, b) => a - b),
}

export const isOrder = (value: string): value is Order => Object.hasOwn(ORDERS, value)

/** The rows a list draws, in the order it draws them: those whose title has every word of `text`. */
export function visibleRows<R extends Row>(rows: R[], text: string, order: Order = 'newest'): R[] {
  const words = plain(text).split(/\s+/).filter(Boolean)

  return rows.filter(row => {
    const title = plain(row.title)

    return words.every(word => title.includes(word))
  }).sort(ORDERS[order])
}
