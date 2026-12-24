// Pure half of the lists: which rows are drawn of what GitHub answered.
import type { Repo, Row, Search } from '../types'

/** The search, when it was typed for this repo: another one starts without. */
export const searchOf = (search: Search | null, repo: Repo | null): Search | null =>
  repo && search?.repo === repo.url ? search : null

/** What a refresh leaves of the search. A repo that can't be read now says nothing of the next one. */
export const searchAfter = (search: Search | null, repo: Repo | null): Search | null =>
  repo ? searchOf(search, repo) : search

// An accented letter can come as one character or as two: both are the same here.
const plain = (text: string) => text.normalize('NFC').toLowerCase()

/** The rows a list draws, in the order it draws them: those whose title has every word of `text`. */
export function visibleRows<R extends Row>(rows: R[], text: string): R[] {
  const words = plain(text).split(/\s+/).filter(Boolean)

  return rows.filter(row => {
    const title = plain(row.title)

    return words.every(word => title.includes(word))
  })
}
