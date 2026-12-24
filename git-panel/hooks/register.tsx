import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Ask, Issue, Listing, Narrowing, Notice, Opened, Order, PullRequest, Repo, Row, Service, View } from '../types'
import {
  CLOSES_ARGS, ISSUE_ARGS, LIMIT, PR_ARGS, REPO_ARGS, STATES,
  age, closeArgs, firstLine, fitLabels, hasGitHubRemote, isGitHubUrl, mergeArgs, parseCloses, parseIssues, parsePrs,
  parseRepo, parseService, prStateArgs, shorten,
} from './github'
import {
  DISMISS_TOOL, START_TOOL, WORK,
  afterRefresh, backgroundArgs, backgroundId, checkedIn, desktopId, desktopRequest, isCardAsked, proposalId,
  proposalRequest, refsOf,
} from './launch'
import type { Job } from './launch'
import { ALL, closersOf, isOpened, isOrder, passes, searchAfter, searchOf, sortLabels, visibleRows } from './rows'

const PANE = 'git-panel'
const TITLE = 'Git Panel'
const REFRESH_MS = 120_000
const SERVICE_URL = 'https://www.githubstatus.com/api/v2/status.json'
// A refresh also follows every turn: GitHub's status is asked for at most this often.
const SERVICE_MS = 60_000
// A second press sooner than this is a double click, not an answer.
const DOUBLE_CLICK_MS = 400
// Long enough to read where the new session is.
const TOAST_MS = 10_000
const IDD_URL = 'https://luongnv.com/idd'
// The list chosen last, in the store that all sessions share.
const TAB = 'tab'
const COLOR = { good: 'success', wait: 'warning', bad: 'error', held: 'inactive', none: 'inactive' } as const
// One shape for each state, so that it reads without color too.
const MARK = { good: '✓', wait: '◷', bad: '✗', held: '◌', none: '○' } as const

const SERVICES: Record<Service, { mark: string; word: string; color: string }> = {
  operational: { mark: '●', word: 'operational', color: 'success' },
  degraded: { mark: '▲', word: 'degraded', color: 'warning' },
  outage: { mark: '✕', word: 'outage', color: 'error' },
  maintenance: { mark: '◆', word: 'maintenance', color: 'suggestion' },
  unknown: { mark: '?', word: 'status unknown', color: 'inactive' },
}

const ORDERS: { value: Order; label: string }[] = [
  { value: 'newest', label: 'Newest (usual)' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'az', label: 'Title A to Z' },
  { value: 'za', label: 'Title Z to A' },
  { value: 'label', label: 'Label' },
  { value: 'status', label: 'Status' },
]

const ANY = { value: 'any', label: 'Any' }
const OPENED: { value: Opened; label: string }[] = [
  { value: 'any', label: 'Any' },
  { value: 'day', label: 'Last 24 hours' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
  { value: 'older', label: 'Over 30 days ago' },
]
const STATUSES = {
  prs: { label: 'Status', options: [ANY, ...STATES.map(value => ({ value }))] },
  // Not called a status: sorted by that, issues go by whether they're assigned.
  issues: { label: 'PR', options: [ANY, { value: 'yes', label: 'Has one' }, { value: 'no', label: 'None listed' }] },
}
const inWords = new Intl.ListFormat('en')

const EMPTY_VIEW: View = {
  tab: 'prs', folder: null, isLoading: false, ask: null, busy: null,
  starting: [], results: {}, occupied: [], notice: null, autopilot: null, search: null,
  order: { prs: 'newest', issues: 'newest' }, isOnGitHub: false, service: null,
}
const listing = atom({ plugin: 'git-panel', key: 'listing' } as const, null, { shape: 'listing-5' })
const view = atom({ plugin: 'git-panel', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-8' })

type $ = EngineInterface
type Ran = { ok: boolean; stdout: string; reason: string }

const reasonOf = (error: unknown) => firstLine(error instanceof Error ? error.message : String(error))
const patch = ($: $, change: Partial<View>) => update($, view, now => ({ ...now, ...change }))

// A store that can't be read or written costs only the choice: the panel works without it.
async function lastTab($: $): Promise<View['tab']> {
  const kept = await $.store.get(TAB).catch(() => undefined)

  return kept === 'prs' || kept === 'issues' ? kept : (await read($, view)).tab
}

async function chooseTab($: $, tab: View['tab']) {
  await patch($, { tab, ask: null })
  await $.store.set(TAB, tab).catch(() => undefined)
}

// An app-launched session may not have Homebrew on its PATH. Found once, by a
// harmless call, so that no merge is ever tried twice under two names.
let ghPath: string | undefined
async function findGh($: $): Promise<string> {
  if (ghPath) return ghPath
  for (const path of ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh']) {
    const found = await $.process.run([path, '--version']).then(ran => ran.exitCode === 0, () => false)
    if (found) return (ghPath = path)
  }
  throw new Error('GitHub CLI (gh) not found. Install it from https://cli.github.com')
}

async function gh($: $, args: readonly string[], cwd: string): Promise<Ran> {
  try {
    const ran = await $.process.run([await findGh($), ...args], {
      cwd, timeoutMs: 60_000, env: { GH_PROMPT_DISABLED: '1', NO_COLOR: '1' },
    })

    return {
      ok: ran.exitCode === 0,
      stdout: ran.stdout,
      reason: firstLine(ran.stderr) || `gh exited with ${ran.exitCode}`,
    }
  } catch (error) {
    return { ok: false, stdout: '', reason: reasonOf(error) }
  }
}

/** The repo's top folder; null when git says the folder is in none. Throws when git can't run. */
async function rootOf($: $, folder: string): Promise<string | null> {
  const ran = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { cwd: folder }).catch(error => {
    throw new Error(`Couldn't run git in ${folder}: ${reasonOf(error)}`)
  })

  return ran.exitCode === 0 ? ran.stdout.trim() : null
}

async function fetchListing($: $, folder: string | null): Promise<Listing> {
  const cwd = await $.session.cwd()
  const root = await rootOf($, folder ?? cwd)
  const base: Listing = {
    root: root ?? folder ?? cwd,
    repo: null, prs: [], issues: [],
    error: null, prsError: null, issuesError: null,
    fetchedAt: await $.clock.now(),
  }
  if (root === null) return { ...base, error: 'Not a git repository.' }

  const [repo, prs, issues, closes] = await Promise.all([
    gh($, REPO_ARGS, root), gh($, PR_ARGS, root), gh($, ISSUE_ARGS, root), gh($, CLOSES_ARGS, root),
  ])
  if (!repo.ok) return { ...base, error: repo.reason }

  return {
    ...base,
    repo: parseRepo(repo.stdout),
    prs: prs.ok ? parsePrs(prs.stdout, parseCloses(closes.stdout)) : [],
    prsError: prs.ok ? null : prs.reason,
    // A repo can have its issues switched off and still have pull requests.
    issues: issues.ok ? parseIssues(issues.stdout) : [],
    issuesError: issues.ok ? null : issues.reason,
  }
}

// What gh said of each folder's repo. A remote can hide github.com behind an ssh
// alias, and gh can't tell once GitHub is down.
const onGitHub = new Map<string, boolean>()

async function isOnGitHub($: $, folder: string | null): Promise<boolean> {
  const root = await rootOf($, folder ?? (await $.session.cwd()))
  if (root === null) return false
  const known = onGitHub.get(root)
  if (known !== undefined) return known
  const ran = await $.process.run(['git', 'remote', '-v'], { cwd: root })

  return ran.exitCode === 0 && hasGitHubRemote(ran.stdout)
}

let isReadingService = false
/** Reads GitHub's own status for refresh number `mine`, apart from the lists: gh can hang for long in an outage. */
async function readService($: $, folder: string | null, mine: number) {
  const isShown = await isOnGitHub($, folder).catch(() => false)
  if (mine !== newest) return
  await patch($, { isOnGitHub: isShown })
  if (!isShown || !(await isOpen($))) return
  const { service } = await read($, view)
  const at = await $.clock.now()
  if (isReadingService || (service && at - service.at < SERVICE_MS)) return
  isReadingService = true
  try {
    const state = await $.http
      .fetch(SERVICE_URL, { timeoutMs: 10_000 })
      .then((answer): Service => (answer.ok ? parseService(answer.text) : 'unknown'))
      .catch((): Service => 'unknown')
    await patch($, { service: { state, at } })
  } finally {
    isReadingService = false
  }
}

// The newest refresh wins: one that began before a merge can't bring its row back.
let newest = 0
async function refresh($: $) {
  const mine = ++newest
  await patch($, { isLoading: true })
  const { folder } = await read($, view)
  void readService($, folder, mine)
  const next = await fetchListing($, folder).catch(async (error): Promise<Listing> => ({
    root: folder ?? '', repo: null, prs: [], issues: [],
    error: reasonOf(error), prsError: null, issuesError: null, fetchedAt: await $.clock.now(),
  }))
  if (mine !== newest) return
  await update($, listing, () => next)
  await update($, view, now => ({
    ...now,
    isLoading: false,
    autopilot: afterRefresh(now.autopilot, next),
    search: searchAfter(now.search, next.repo),
  }))
  if (!next.repo) return
  const isThere = isGitHubUrl(next.repo.url)
  if (onGitHub.get(next.root) === isThere) return
  onGitHub.set(next.root, isThere)
  void readService($, folder, mine)
}

/** The text is kept as typed, so that a redraw never changes what the field holds. */
const narrow = ($: $, repo: Repo, tab: View['tab'], change: Partial<Narrowing>) =>
  update($, view, now => {
    const search = searchOf(now.search, repo) ?? { repo: repo.url, prs: ALL, issues: ALL }
    const next = { ...search[tab], ...change }
    const isSame = next.text === search[tab].text && next.label === search[tab].label
      && next.opened === search[tab].opened && next.status === search[tab].status

    // The row that asks may be about to leave the list, and its question with it.
    return isSame ? now : { ...now, ask: null, search: { ...search, [tab]: next } }
  })

const sortBy = ($: $, tab: View['tab'], order: Order) =>
  update($, view, now => (
    // The button under the pointer may be another row's once they move.
    now.order[tab] === order ? now : { ...now, ask: null, order: { ...now.order, [tab]: order } }
  ))

const isOpen = async ($: $) => (await $.ui.panes()).some(pane => pane.id === PANE)
const openPane = ($: $) => $.ui.open({ id: PANE, title: TITLE, columns: 48 })

const isSame = (ask: Ask | null, kind: Ask['kind'], number: number) =>
  ask?.kind === kind && ask.number === number

/** The first press of Merge or Close: only asks. */
async function askFor($: $, kind: Ask['kind'], number: number, head: string) {
  const at = await $.clock.now()
  await update($, view, now => (now.busy ? now : { ...now, ask: { kind, number, head, at }, notice: null }))
}

/** The second press: takes the question, so only one press can ever act on it. */
async function takeAnswer($: $, kind: Ask['kind'], number: number): Promise<Ask | null> {
  const pressedAt = await $.clock.now()
  let taken: Ask | null = null
  await update($, view, now => {
    const isAnswer = !now.busy && isSame(now.ask, kind, number) && pressedAt - (now.ask?.at ?? 0) >= DOUBLE_CLICK_MS
    taken = isAnswer ? now.ask : null

    return isAnswer ? { ...now, ask: null, busy: { kind, number } } : now
  })

  return taken
}

async function merge($: $, number: number) {
  const ask = await takeAnswer($, 'merge', number)
  const list = await read($, listing)
  if (!ask) return
  if (!list?.repo?.method) {
    return void (await patch($, {
      busy: null, notice: { tone: 'bad', text: `Can't merge #${number}: the repo allows no merge method.` },
    }))
  }
  const { repo, root } = list
  const ran = await gh($, mergeArgs(repo, list.repo.method, number, ask.head), root)
  // What GitHub says of it, not gh's exit code: a queue or auto-merge leaves it open.
  const seen = await gh($, prStateArgs(repo, number), root)
  const state = seen.ok ? /"state"\s*:\s*"(\w+)"/.exec(seen.stdout)?.[1] : undefined
  const isMerged = state === 'MERGED'
  if (isMerged) {
    await update($, listing, now => now && { ...now, prs: now.prs.filter(pr => pr.number !== number) })
  }
  await patch($, {
    busy: null,
    notice: isMerged ? { tone: 'good', text: `Merged #${number}.` }
      : !ran.ok ? { tone: 'bad', text: `Can't merge #${number}: ${ran.reason}` }
      : state === 'OPEN'
        ? { tone: 'wait', text: `Merge of #${number} accepted; it's waiting for its checks or the merge queue.` }
      : { tone: 'wait', text: `Merge sent for #${number}; refreshing the list to see its state.` },
  })
  await refresh($)
}

async function close($: $, number: number) {
  const ask = await takeAnswer($, 'close', number)
  const list = await read($, listing)
  if (!ask) return
  const ran = list?.repo
    ? await gh($, closeArgs(list.repo, number), list.root)
    : { ok: false, reason: 'the repo is no longer listed' }
  if (ran.ok) {
    await update($, listing, now => now && { ...now, issues: now.issues.filter(one => one.number !== number) })
  }
  await patch($, {
    busy: null,
    notice: ran.ok
      ? { tone: 'good', text: `Closed #${number}.` }
      : { tone: 'bad', text: `Can't close #${number}: ${ran.reason}` },
  })
  await refresh($)
}

/**
 * Whether a new session may work in the folder itself: it holds no uncommitted
 * change and nobody is at work in it. The skills switch branches, so a second
 * session there would pull the files from under the first.
 */
async function claimFolder($: $, root: string, isChatHere: boolean): Promise<boolean> {
  // The IDD skills keep a log in .idd, untracked: it alone must not make every folder busy.
  const status = await $.process
    .run(['git', 'status', '--porcelain', '--', '.', ':(exclude).idd'], { cwd: root })
    .catch(() => null)
  const isClean = status?.exitCode === 0 && status.stdout.trim() === ''
  if (!isClean || (isChatHere && (await $.session.info()).state?.status !== 'idle')) return false
  let isFree = false
  await update($, view, now => {
    isFree = !now.occupied.includes(root)

    return isFree ? { ...now, occupied: [...now.occupied, root] } : now
  })

  return isFree
}

// The card each item has waiting, so that a second press replaces it and doesn't add one.
const cards = new Map<string, string>()

/** Puts the job on a card in the chat. Nothing runs until the person presses it there. */
async function propose($: $, key: string, job: Job, isInPlace: boolean) {
  const ran = await $.tool.call(proposalRequest(job, isInPlace))
  if (ran.deny !== undefined) throw new Error(ran.deny)
  const id = ran.isError ? undefined : proposalId(ran.text ?? '')
  if (!id) throw new Error(firstLine(ran.text ?? '') || 'the app gave no reason')
  const old = cards.get(key)
  cards.set(key, id)
  if (old) await $.tool.call({ tool: DISMISS_TOOL, task_id: old, reason: 'Replaced by a newer card' }).catch(() => undefined)
}

/**
 * Starts the session and answers how to get to it, or that it waits on a card;
 * throws the reason when neither. `isOwn`: the app starts there when no folder is named.
 */
async function launch($: $, key: string, job: Job, isInPlace: boolean, isOwn: boolean): Promise<{ isStarted: boolean; how: string }> {
  if ((await $.tool.list()).some(tool => tool.name === START_TOOL)) {
    const request = desktopRequest(job, isInPlace, isOwn ? undefined : job.root)
    const ran = await $.tool.call(request)
    const said = ran.deny ?? ran.text ?? ''
    if (ran.deny === undefined && !ran.isError && desktopId(said)) {
      return { isStarted: true, how: `It's "${request.title}", under this chat in the sidebar.` }
    }
    if (!isCardAsked(said)) throw new Error(firstLine(said) || 'the app gave no reason')
    // A card is always for the chat's own project.
    if (!isOwn) {
      throw new Error("the app doesn't let this chat start one in another folder. Press it in a chat opened in that folder")
    }
    await propose($, key, job, isInPlace)

    return { isStarted: false, how: `Press Start on the card "${request.title}" in this chat.` }
  }
  const ran = await $.process.run(backgroundArgs(job, isInPlace, await $.clock.now()), { cwd: job.root, timeoutMs: 60_000 })
  const id = backgroundId(ran.stdout)
  if (ran.exitCode !== 0 || !id) {
    throw new Error(firstLine(ran.stderr) || firstLine(ran.stdout) || `claude exited with ${ran.exitCode}`)
  }

  return { isStarted: true, how: `Open it with: claude attach ${id}` }
}

/** One item of one repo: another repo, shown later, can have the same number. Auto-pilot is one for all. */
const keyOf = (repo: Repo, kind: Job['kind'], number?: number) =>
  `${repo.url} ${kind === 'autopilot' ? kind : `${kind}-${number}`}`

/**
 * Runs the IDD skill in a new session, and sends this chat no prompt. The desktop
 * app may itself tell this chat when that session ends: its tool can't turn that off.
 */
async function start($: $, kind: Job['kind'], numbers: number[], from: Repo) {
  const { skill, verb } = WORK[kind]
  const refs = refsOf(numbers)
  const list = await read($, listing)
  // The numbers are `from`'s: in a repo listed since the press they'd be other items.
  if (list?.repo?.url !== from.url) {
    const text = `No session started for ${refs}: ${from.name} is no longer listed`
    $.ui.toast(text, { timeoutMs: TOAST_MS })

    // No row is left to say it in.
    return void (await patch($, { ask: null, notice: { tone: 'bad', text } }))
  }
  const { repo, root } = list
  const key = keyOf(repo, kind, numbers[0])
  let isMine = false
  await update($, view, now => {
    isMine = !now.starting.includes(key)

    return isMine ? { ...now, ask: null, notice: null, starting: [...now.starting, key] } : now
  })
  if (!isMine) return

  let claimed: string | null = null
  let result: Notice
  try {
    const commands = await $.command.list()
    const command = commands.find(one => one.name === skill) ?? commands.find(one => one.name.endsWith(`:${skill}`))
    if (!command) throw new Error(`the ${skill} skill isn't installed. Get the IDD skills at ${IDD_URL}`)

    // A shell `cd` moves the chat's cwd, but not its project, where the app starts a session.
    const [project, shell] = await Promise.all([
      $.session.root().then(folder => rootOf($, folder)).catch(() => null),
      $.session.cwd().then(folder => rootOf($, folder)).catch(() => null),
    ])
    const isOwn = root === project
    if (await claimFolder($, root, isOwn || root === shell)) claimed = root
    const job = { kind, numbers, command: command.name, repo, root }
    const { isStarted, how } = await launch($, key, job, claimed !== null, isOwn)
    if (isStarted) claimed = null
    result = isStarted
      ? { tone: 'good', text: `${verb} of ${refs} started in a new session. ${how}` }
      : { tone: 'wait', text: `${verb} of ${refs} is ready. ${how}` }
  } catch (error) {
    result = { tone: 'bad', text: `No session started for ${refs}: ${reasonOf(error)}` }
  }
  // The app stays on this chat, and the panel's own line may be scrolled out of view.
  $.ui.toast(result.text, { timeoutMs: TOAST_MS })
  await update($, view, now => ({
    ...now,
    starting: now.starting.filter(one => one !== key),
    results: { ...now.results, [key]: result },
    // Its work is handed over, so the mode ends. Until a session starts the checks stay, to try again.
    autopilot: kind === 'autopilot' && result.tone === 'good' && now.autopilot?.repo === repo.url ? null : now.autopilot,
    // Claimed for a session that never came to be.
    occupied: now.occupied.filter(one => one !== claimed),
  }))
}

/** Turns auto-pilot mode on, with nothing checked and without what the last start said. */
const enterAutopilot = ($: $, repo: Repo) =>
  update($, view, now => {
    const { [keyOf(repo, 'autopilot')]: _, ...results } = now.results

    return { ...now, ask: null, notice: null, results, autopilot: { repo: repo.url, checked: [] } }
  })

const toggleCheck = ($: $, repo: Repo, number: number) =>
  update($, view, now => {
    if (now.autopilot?.repo !== repo.url) return now
    const { checked } = now.autopilot

    return {
      ...now,
      autopilot: {
        ...now.autopilot,
        checked: checked.includes(number) ? checked.filter(one => one !== number) : [...checked, number],
      },
    }
  })

/** On what is checked and listed at the press, which may be less than what was drawn. */
async function startAutopilot($: $, from: Repo) {
  const numbers = checkedIn(await read($, listing), (await read($, view)).autopilot)
  if (numbers.length) await start($, 'autopilot', numbers, from)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'git-panel',
      description: "Show the repo's open pull requests and issues in a side panel",
      argumentHint: '[folder, or . for this session\'s]',
      immediate: true,
    })
    // What was running under an earlier copy of this module is gone with it.
    await patch($, {
      tab: await lastTab($), isLoading: false, ask: null, busy: null, starting: [], results: {}, notice: null,
    })
    // Once it's open: GitHub's status isn't asked for while the panel is closed.
    void openPane($).catch(() => undefined).then(() => refresh($))
    $.clock.every(REFRESH_MS, async () => {
      if (await isOpen($)) await refresh($)
    })

    return next(e)
  })

  on('command.run', { command: 'git-panel' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg) {
      const home = (await $.env.get('HOME')) ?? ''
      await patch($, { folder: arg === '.' ? null : arg.replace(/^~(?=\/|$)/, home), ask: null, notice: null })
    }
    const opened = await openPane($)
    void refresh($)

    return { text: opened.isPlaced ? 'Git Panel opened.' : 'Git Panel is open, but there is no room to show it here.' }
  })

  // A finished turn may have opened, merged or closed something.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined && (await isOpen($))) void refresh($)

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Link, Select, Text } = $.ui.resolve(e)
    const list = await read($, listing)
    const now = await read($, view)
    const search = searchOf(now.search, list?.repo ?? null)
    const narrowed = { prs: search?.prs ?? ALL, issues: search?.issues ?? ALL }
    const visible = {
      prs: list ? visibleRows(list.prs, narrowed.prs.text, now.order.prs, passes(list, narrowed.prs)) : [],
      issues: list ? visibleRows(list.issues, narrowed.issues.text, now.order.issues, passes(list, narrowed.issues)) : [],
    }
    /** Issues are filtered by their pull requests, and the panel can't tell which have one. */
    const isPrUnknown = narrowed.issues.status !== 'any' && !!list?.issues.some(issue => !closersOf(list, issue))
    const isFiltered = (tab: View['tab']) => {
      const { label, opened, status } = narrowed[tab]

      return label !== 'any' || opened !== 'any' || (status !== 'any' && !(tab === 'issues' && isPrUnknown))
    }

    if (e.props.placement === 'widget') {
      return (
        <Text>
          {list?.repo ? `${list.prs.length} PRs · ${list.issues.length} issues` : (list?.error ?? 'Loading…')}
        </Text>
      )
    }

    const tabButton = (tab: View['tab'], label: string, hotkey: string) => (
      <Button
        key={`tab-${tab}`}
        label={label}
        hotkey={hotkey}
        variant={now.tab === tab ? 'primary' : 'secondary'}
        onPress={() => chooseTab($, tab)}
      />
    )

    // Merge or Close: a button, then Cancel and Confirm, then what is running.
    const guarded = (kind: Ask['kind'], number: number, head: string, isPrimary: boolean) => {
      const verb = kind === 'merge' ? 'Merge' : 'Close'
      if (now.busy?.kind === kind && now.busy.number === number) {
        return <Text dimColor>{kind === 'merge' ? 'Merging' : 'Closing'} #{number}…</Text>
      }
      if (isSame(now.ask, kind, number)) {
        return (
          <Box gap="sm">
            <Button key={`cancel-${number}`} label="Cancel" onPress={() => patch($, { ask: null })} />
            <Button
              key={`confirm-${kind}-${number}`}
              label={`Confirm ${kind} #${number}`}
              variant="primary"
              onPress={() => (kind === 'merge' ? merge($, number) : close($, number))}
            />
          </Box>
        )
      }

      return (
        <Button
          key={`${kind}-${number}`}
          label={verb}
          variant={isPrimary ? 'primary' : 'secondary'}
          onPress={() => askFor($, kind, number, head)}
        />
      )
    }

    const isStarting = (kind: Job['kind'], number?: number) =>
      list?.repo != null && now.starting.includes(keyOf(list.repo, kind, number))

    const work = (kind: Job['kind'], number: number, isPrimary: boolean) => {
      const repo = list?.repo
      if (!repo) return null
      if (isStarting(kind, number)) return <Text dimColor>Starting…</Text>

      return (
        <Button
          key={`${kind}-${number}`}
          label={WORK[kind].verb}
          variant={isPrimary ? 'primary' : 'secondary'}
          onPress={() => start($, kind, [number], repo)}
        />
      )
    }

    const outcome = (kind: Job['kind'], number?: number) => {
      const result = list?.repo && now.results[keyOf(list.repo, kind, number)]

      return result && !isStarting(kind, number) && <Text color={COLOR[result.tone]}>{result.text}</Text>
    }

    // One link, not two: a terminal without links writes the address after each.
    const heading = (item: Row) => (
      <Box flexDirection="column">
        <Text weight="medium" maxLines={2}><Link href={item.url} label={`#${item.number} ${item.title}`} /></Text>
        <Text dimColor={!item.description} wrap="truncate-end" maxLines={1}>
          {item.description || 'No description'}
        </Text>
      </Box>
    )

    /** Whether the list goes by when its rows were opened. */
    const isByOpened = (tab: View['tab']) => now.order[tab] === 'oldest' || narrowed[tab].opened !== 'any'
    /** Since its last update, or since it was opened where the list goes by that. */
    const ageOf = (item: Row, tab: View['tab']) =>
      isByOpened(tab) ? `opened ${age(item.createdAt, list?.fetchedAt ?? 0)} ago` : age(item.updatedAt, list?.fetchedAt ?? 0)

    const prRow = (pr: PullRequest) => {
      const isAsking = isSame(now.ask, 'merge', pr.number)
      const isReady = pr.tone === 'good'

      return (
        <Box flexDirection="column">
          {heading(pr)}
          <Text dimColor wrap="truncate-end">
            {/* A long branch is what gets cut, never the age the list goes by. */}
            {pr.author} · {(isByOpened('prs') ? [ageOf(pr, 'prs'), pr.branch] : [pr.branch, ageOf(pr, 'prs')]).join(' · ')}
          </Text>
          {now.order.prs === 'label' && pr.labels.length > 0 && labelLine(sortLabels(pr.labels))}
          <Box justifyContent="space-between" alignItems="center" gap="sm" flexWrap="wrap">
            <Text color={COLOR[pr.tone]}>{MARK[pr.tone]} {pr.state}</Text>
            <Box gap="sm">
              {!isAsking && work('review', pr.number, !isReady)}
              {guarded('merge', pr.number, pr.head, isReady)}
            </Box>
          </Box>
          {isAsking && (
            <Text color="warning">
              {isReady ? '' : `${pr.state}. `}Merges into {list?.repo?.name} with {list?.repo?.method ?? 'no allowed method'};
              {list?.repo?.deletesBranch ? ' GitHub then deletes the branch.' : ' the branch is kept.'}
            </Text>
          )}
          {outcome('review', pr.number)}
        </Box>
      )
    }

    // A dot in the label's own color; the name keeps the text's, to stay readable.
    const labelLine = (labels: Issue['labels']) => {
      const { shown, hidden } = fitLabels(labels, e.props.bodyColumns)

      return (
        <Box gap="sm">
          <Box flexShrink={1}>
            <Text wrap="truncate-end" maxLines={1}>
              {shown.map((label, i) => (
                <Text>
                  {i ? '  ' : ''}<Text color={label.color ?? COLOR.none}>●</Text> {label.name}
                </Text>
              ))}
            </Text>
          </Box>
          {hidden > 0 && <Box flexShrink={0}><Text dimColor>+{hidden}</Text></Box>}
        </Box>
      )
    }

    /** The repo auto-pilot mode is on for, when that is the one shown. */
    const piloted = list?.repo && now.autopilot?.repo === list.repo.url ? list.repo : null
    const checked = checkedIn(list, now.autopilot)

    // The way into auto-pilot mode; in it, Start and the way out.
    const autopilotBar = ({ repo, issues }: Listing) => {
      if (!repo) return null
      if (isStarting('autopilot')) return <Text dimColor>Starting auto-pilot…</Text>
      const said = outcome('autopilot')
      // They start all the same, so that Start's count never changes with the search.
      const unseen = checked.filter(number => !visible.issues.some(issue => issue.number === number)).length
      const hiddenBy = inWords.format([
        ...(narrowed.issues.text ? ['search'] : []), ...(isFiltered('issues') ? ['filters'] : []),
      ])
      if (!piloted) {
        if (!issues.length) return said || null

        return (
          <Box flexDirection="column">
            <Box><Button key="autopilot" label="Auto-pilot" hotkey="p" onPress={() => enterAutopilot($, repo)} /></Box>
            {said}
          </Box>
        )
      }

      return (
        <Box flexDirection="column">
          <Box justifyContent="space-between" alignItems="center" gap="sm" flexWrap="wrap">
            <Text>
              {checked.length ? `${checked.length} checked` : 'Check the issues to work on.'}
              {unseen > 0 && `, ${unseen} hidden by the ${hiddenBy}`}
            </Text>
            <Box gap="sm">
              <Button key="autopilot-cancel" label="Cancel" hotkey="p" onPress={() => patch($, { autopilot: null })} />
              {checked.length > 0 && (
                <Button
                  key="autopilot-start"
                  label={`Start ${checked.length}`}
                  hotkey="s"
                  variant="primary"
                  onPress={() => startAutopilot($, repo)}
                />
              )}
            </Box>
          </Box>
          <Text dimColor>One new session resolves and reviews them all, and can merge without asking.</Text>
          {said}
        </Box>
      )
    }

    const checkbox = (repo: Repo, number: number) => {
      const isChecked = checked.includes(number)
      const label = isChecked ? '☑ Checked' : '☐ Check'

      return isStarting('autopilot') ? <Text dimColor>{label}</Text> : (
        <Button
          key={`check-${number}`}
          label={label}
          variant={isChecked ? 'primary' : 'secondary'}
          onPress={() => toggleCheck($, repo, number)}
        />
      )
    }

    const issueRow = (issue: Issue) => {
      const isAsking = isSame(now.ask, 'close', issue.number)
      const closers = (narrowed.issues.status === 'yes' && list && closersOf(list, issue)) || []
      const said = ageOf(issue, 'issues')
      // The assignees, who can be many, come last of these: the end of the line is what gets cut.
      const why = [
        ...(closers.length ? [`PR ${closers.map(number => `#${number}`).join(', ')}`] : []),
        ...(now.order.issues === 'status' ? [issue.assignees.length ? `assigned to ${issue.assignees.join(', ')}` : 'unassigned'] : []),
      ]

      return (
        <Box flexDirection="column">
          {heading(issue)}
          <Text dimColor wrap="truncate-end">
            {[issue.author, ...(isByOpened('issues') ? [said, ...why] : [...why, said])].join(' · ')}
          </Text>
          {issue.labels.length > 0 && labelLine(now.order.issues === 'label' ? sortLabels(issue.labels) : issue.labels)}
          {piloted ? (
            <Box justifyContent="flex-end">{checkbox(piloted, issue.number)}</Box>
          ) : (
            <Box justifyContent="flex-end" gap="sm">
              {guarded('close', issue.number, '', false)}
              {!isAsking && work('resolve', issue.number, true)}
            </Box>
          )}
          {isAsking && <Text color="warning">Closes it for everyone, without resolving it.</Text>}
          {outcome('resolve', issue.number)}
        </Box>
      )
    }

    /** The labels its rows have, and the chosen one, which may have left the list since. */
    const labelOptions = (tab: View['tab']) => {
      const { label } = narrowed[tab]
      const names = sortLabels((list?.[tab] ?? []).flatMap((row: Row) => row.labels)).map(one => one.name)
      if (label.startsWith('=')) names.push(label.slice(1))
      // Room for the word before it. In brackets, since a label can be named "none".
      const room = e.props.bodyColumns - 8

      return [
        ANY, { value: 'none', label: '(none)' },
        ...[...new Set(names)].map(name => ({ value: `=${name}`, label: shorten(name, room) })),
      ]
    }

    const controls = (repo: Repo, tab: View['tab']) => (
      <Box columnGap="sm" flexWrap="wrap">
        <Select
          key={`order-${tab}`}
          label="Sort"
          options={ORDERS}
          value={now.order[tab]}
          onSelect={value => (isOrder(value) ? sortBy($, tab, value) : undefined)}
        />
        <Select
          key={`label-${tab}`}
          label="Label"
          options={labelOptions(tab)}
          value={narrowed[tab].label}
          onSelect={label => narrow($, repo, tab, { label })}
        />
        <Select
          key={`opened-${tab}`}
          label="Opened"
          options={OPENED}
          value={narrowed[tab].opened}
          onSelect={opened => (isOpened(opened) ? narrow($, repo, tab, { opened }) : undefined)}
        />
        <Select
          key={`status-${tab}`}
          label={STATUSES[tab].label}
          options={STATUSES[tab].options}
          value={narrowed[tab].status}
          onSelect={status => narrow($, repo, tab, { status })}
        />
      </Box>
    )

    const searchBar = (repo: Repo, tab: View['tab'], noun: string) => {
      const { text } = narrowed[tab]
      const isNarrowed = text !== '' || isFiltered(tab)
      const isUntold = tab === 'issues' && isPrUnknown
      const total = list?.[tab].length ?? 0
      const found = visible[tab].length
      const type = (typed: string) => narrow($, repo, tab, { text: typed })
      if (!total && !isNarrowed) return null

      return (
        <Box flexDirection="column">
          <Input
            key={`search-${tab}`}
            label="Search"
            placeholder="words of a title"
            value={text}
            submitLabel="search"
            onInput={type}
            onSubmit={type}
          />
          {total > 0 && controls(repo, tab)}
          {isUntold && <Text color="warning">Can't tell which issues have a pull request: that filter hides none.</Text>}
          {(isNarrowed || isUntold) && (
            <Box justifyContent="space-between" alignItems="center" gap="sm">
              <Text dimColor>
                {total > 0 && isNarrowed && `${found || 'None'} of ${total} ${noun} match`}
              </Text>
              <Button
                key="clear-search"
                label="Clear"
                onPress={() => {
                  // The button goes with what it clears; the keyboard, if it was on it, goes to the field.
                  void $.ui.focus({ requestId: PANE, key: `search-${tab}` }).catch(() => undefined)

                  return narrow($, repo, tab, ALL)
                }}
              />
            </Box>
          )}
        </Box>
      )
    }

    const service = now.service && SERVICES[now.service.state]
    const rows = now.tab === 'prs' ? (list?.prs ?? []) : (list?.issues ?? [])
    const rowsError = now.tab === 'prs' ? list?.prsError : list?.issuesError
    const noun = now.tab === 'prs' ? 'pull requests' : 'issues'
    const done = inWords.format([
      ...(narrowed[now.tab].text ? ['searched'] : []),
      ...(isFiltered(now.tab) ? ['filtered'] : []),
      ...(now.order[now.tab] !== 'newest' ? ['sorted'] : []),
    ])

    return (
      <Box flexDirection="column" gap="md">
        <Box flexDirection="column">
          <Box justifyContent="space-between" alignItems="center" gap="sm">
            {list?.repo
              ? <Link href={list.repo.url} label={list.repo.name} />
              : <Text dimColor wrap="truncate-start">{list?.root ?? 'Reading the repo…'}</Text>}
            <Button
              key="refresh"
              label={now.isLoading ? 'Refreshing…' : 'Refresh'}
              hotkey="r"
              dimColor
              onPress={async () => {
                await patch($, { ask: null, notice: null })
                await refresh($)
              }}
            />
          </Box>
          {now.isOnGitHub && (service
            ? <Text color={service.color}>{service.mark} GitHub {service.word}</Text>
            : <Text dimColor>GitHub status…</Text>)}
        </Box>

        {list?.error != null && (
          <Box flexDirection="column">
            <Text color="error">{list.error}</Text>
            <Text dimColor>Open a session in a GitHub repo, or run /git-panel with a folder.</Text>
          </Box>
        )}

        {list?.repo && (
          <Box gap="sm">
            {tabButton('prs', `Pull requests ${list.prs.length}`, '1')}
            {tabButton('issues', `Issues ${list.issues.length}`, '2')}
          </Box>
        )}

        {now.notice && <Text color={COLOR[now.notice.tone]}>{now.notice.text}</Text>}
        {list?.repo && rowsError && <Text color="error">{rowsError}</Text>}
        {list?.repo && !rowsError && rows.length === 0 && <Text dimColor>No open {noun}.</Text>}

        {list?.repo && searchBar(list.repo, now.tab, noun)}
        {list?.repo && now.tab === 'prs' && visible.prs.map(prRow)}
        {list?.repo && now.tab === 'issues' && autopilotBar(list)}
        {list?.repo && now.tab === 'issues' && visible.issues.map(issueRow)}
        {rows.length === LIMIT && (
          <Text dimColor>
            {done ? `Only the ${LIMIT} most recent ${noun} are ${done}` : `The ${LIMIT} most recent ${noun}`};
            the rest are on GitHub.
          </Text>
        )}
      </Box>
    )
  })
}
