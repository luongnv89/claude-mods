import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type {
  Ask, Branch, ButtonField, Choice, Draft, Issue, Listing, Narrowing, Notice, Opened, Order, Profile, Profiled, ProfileDraft,
  PullRequest, Repo, Row, Service, Settings, View, Work,
} from '../types'
import { gitReason, parseAtWork, tidyCheckout } from './checkout'
import type { Git } from './checkout'
import {
  CLOSES_ARGS, ISSUE_ARGS, LIMIT, PR_ARGS, REPO_ARGS, STATES,
  age, firstLine, fitLabels, forgeName, hasGitHubRemote, isGitHubUrl, keptBecause,
  parseCloses, parseIssues, parsePrs, parseRepo, parseService, prRef, shorten,
} from './github'
import type { Sent } from './github'
import {
  ANY_SIGN_IN_ARGS, GITLAB_STATES,
  forgeOf, gitLabIssueArgs, glabEnv, glabReason, homeOf, inWordsOf, isNamedGitLab, mrArgs, parseGitLabIssues, parseMrs, parseProject,
  projectArgs, signInArgs, signInFirst,
} from './gitlab'
import type { Place } from './gitlab'
import {
  DISMISS_TOOL, SESSION_TOOL, START_TOOL, WORK,
  afterRefresh, appliedOf, backgroundArgs, backgroundId, checkedIn, desktopId, desktopRequest, inWords as runsOn, isCardAsked,
  parseRunning, proposalId, proposalRequest, refsOf,
} from './launch'
import type { Job } from './launch'
import { ALL, closersOf, isOpened, isOrder, passes, searchAfter, searchOf, sortLabels, visibleRows } from './rows'
import {
  DEFAULTS, EFFORTS, KINDS, deletingProfile, parseSettings, promptProblem, readField, savingProfile,
  startProblem, withChange,
} from './settings'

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
const SETTINGS = 'settings'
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

/** No model, level or profile of the person's own, in a list of choices. */
const USUAL = 'usual'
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
const AFTER_MERGE: { value: Settings['afterMerge']; label: string; means: string }[] = [
  {
    value: 'keep', label: 'Keep the branch',
    means: "The panel leaves the branch on GitHub. The repo's own setting there still applies.",
  },
  {
    value: 'delete', label: 'Delete the branch',
    means: "Once the pull request is merged, the panel deletes its branch on GitHub. It never deletes a fork's branch, "
      + 'the default one, the one merged into or one that another open pull request uses. '
      + 'If your checkout is on that branch, the panel then brings it to the updated default branch and deletes the local one, '
      + 'unless something there could be lost or a session is at work in it.',
  },
]
const GITLAB_STATUSES = { label: 'Status', options: [ANY, ...GITLAB_STATES.map(value => ({ value }))] }
const NO_GH = 'GitHub CLI (gh) not found. Install it from https://cli.github.com'
/** Whether gh says that no remote is on a host it knows, or that it's signed in to none. */
const knowsNoHost = (reason: string) => reason.includes('known GitHub host') || reason.startsWith('To get started with GitHub CLI')
/** Why some of the panel isn't there for a repo on GitLab, and what differs. */
const ON_GITLAB = {
  prs: "Review isn't offered on GitLab: its skill works with GitHub only.",
  issues: "Resolve and Auto-pilot aren't offered on GitLab: their skills work with GitHub only. "
    + "Nor is the PR filter: GitLab's list doesn't say which merge requests close an issue.",
  keep: 'The panel leaves the branch on GitLab. A merge request that is set to delete its branch still does.',
  settings: "The repo shown is on GitLab, where Review, Resolve and Auto-pilot aren't offered: their skills work with GitHub only.",
}
const PROFILED: Profiled[] = ['review', 'resolve']
const NO_PROFILE = 'No profile'
const inWords = new Intl.ListFormat('en')

const EMPTY_VIEW: View = {
  page: 'lists', settings: DEFAULTS, drafts: {}, profileDraft: null,
  tab: 'prs', folder: null, isLoading: false, ask: null, busy: null,
  starting: [], results: {}, occupied: [], notice: null, autopilot: null, search: null,
  order: { prs: 'newest', issues: 'newest' }, isOnGitHub: false, service: null,
}
const listing = atom({ plugin: 'git-panel', key: 'listing' } as const, null, { shape: 'listing-7' })
const view = atom({ plugin: 'git-panel', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-12' })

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

// Read again where it counts, since another session may have changed them. A store
// that can't be read gives the defaults, which delete nothing.
async function loadSettings($: $): Promise<Settings> {
  const settings = parseSettings(await $.store.get(SETTINGS).catch(() => undefined))
  await patch($, { settings })

  return settings
}

/** Answers why a choice couldn't be kept. It is then not taken: the next merge would go by the one in the store. */
async function changeSettings($: $, change: Partial<Settings> | ((kept: unknown) => Record<string, unknown> | string)): Promise<string | null> {
  let settings: Settings
  try {
    const old = await $.store.get(SETTINGS)
    const next = typeof change === 'function' ? change(old) : change
    if (typeof next === 'string') return next
    const kept = withChange(old, next)
    await $.store.set(SETTINGS, kept)
    settings = parseSettings(kept)
  } catch (error) {
    return `Couldn't save the setting: ${reasonOf(error)}`
  }
  await update($, view, now => ({ ...now, settings, notice: null }))

  return null
}

async function choose($: $, change: Partial<Settings>) {
  const why = await changeSettings($, change)
  if (why) await patch($, { notice: { tone: 'bad', text: why } })
}

const setDraft = ($: $, field: ButtonField, draft: Draft | undefined) =>
  update($, view, now => {
    const { [field]: _, ...others } = now.drafts

    return { ...now, drafts: draft ? { ...others, [field]: draft } : others }
  })

/** Saves what a field of the settings holds, or says there why it can't. */
async function saveField($: $, field: ButtonField, typed: string) {
  const { text, why: problem } = readField(field, typed)
  const why = problem ?? (await changeSettings($, { [field]: text }))
  await setDraft($, field, why ? { text: typed, why } : undefined)
}

async function openProfile($: $, profileDraft: ProfileDraft) {
  await patch($, { profileDraft })
  focusOn($, 'profile-name')
}

/** An id of its own from the start, so that saving twice adds one profile. */
const newProfile = async ($: $): Promise<ProfileDraft> => {
  const at = (await $.clock.now()).toString(36)
  const nth = (await read($, view)).settings.profiles.length

  return { profile: { id: `${at}-${nth}`, name: '', model: '', effort: '' }, old: null, why: null }
}

const typeProfile = ($: $, id: string, change: Partial<Profile>) =>
  update($, view, now => (
    now.profileDraft?.profile.id === id
      ? { ...now, profileDraft: { ...now.profileDraft, profile: { ...now.profileDraft.profile, ...change }, why: null } }
      : now
  ))

/** What was pressed goes with it, so the keyboard goes to what comes in its place. */
const focusOn = ($: $, key: string) => void $.ui.focus({ requestId: PANE, key }).catch(() => undefined)

/** Closes the profile that is open, or says there why it couldn't be saved or deleted. */
async function settleProfile($: $, id: string, why: string | null) {
  await update($, view, now => (
    now.profileDraft?.profile.id === id ? { ...now, profileDraft: why ? { ...now.profileDraft, why } : null } : now
  ))
  const { settings, profileDraft } = await read($, view)
  if (profileDraft) return
  focusOn($, settings.profiles.some(one => one.id === id) ? `edit-profile-${id}` : 'add-profile')
}

async function saveProfile($: $, id: string) {
  const draft = (await read($, view)).profileDraft
  if (draft?.profile.id === id) await settleProfile($, id, await changeSettings($, kept => savingProfile(kept, draft)))
}

const deleteProfile = async ($: $, id: string) =>
  settleProfile($, id, await changeSettings($, kept => deletingProfile(kept, id)))

/**
 * The person's own prompt for a button, empty for the skill's, and the profile to start with: the one `picked`
 * for this start, else the button's. Throws when they can't be told or used: another start is not what they chose.
 */
async function ownChoices($: $, kind: Work, picked: string | undefined): Promise<{ prompt: string; profile: Profile | undefined; isGone: boolean }> {
  const kept = await $.store.get(SETTINGS).catch(error => {
    throw new Error(`couldn't read the settings: ${reasonOf(error)}`)
  })
  const settings = parseSettings(kept)
  const prompt = settings[`${kind}Prompt`]
  const why = prompt && promptProblem(kind, prompt)
  if (why) throw new Error(`the prompt in the settings can't be used. ${why}`)

  // One that is deleted is none.
  const id = picked ?? (kind === 'autopilot' ? '' : settings[`${kind}Profile`])
  const profile = settings.profiles.find(one => one.id === id)
  const problem = profile && startProblem(profile)
  if (problem) throw new Error(`the profile "${profile.name}" in the settings can't be used. ${problem}`)

  return { prompt, profile, isGone: !!picked && !profile }
}

async function openSettings($: $) {
  await loadSettings($)
  await patch($, { page: 'settings', ask: null })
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
  throw new Error(NO_GH)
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

let glabPath: string | undefined
async function findGlab($: $, env: Record<string, string>): Promise<string> {
  if (glabPath) return glabPath
  for (const path of ['glab', '/opt/homebrew/bin/glab', '/usr/local/bin/glab']) {
    const found = await $.process.run([path, '--version'], { env }).then(ran => ran.exitCode === 0, () => false)
    if (found) return (glabPath = path)
  }
  throw new Error('GitLab CLI (glab) not found. Install it from https://gitlab.com/gitlab-org/cli')
}

/** Runs glab for one host. Only `glab` below may ask it for more than its own settings. */
async function runGlab($: $, host: string, args: readonly string[], cwd: string): Promise<Ran> {
  try {
    const env = glabEnv(host)
    const ran = await $.process.run([await findGlab($, env), ...args], { cwd, timeoutMs: 60_000, env })
    // A part of a list isn't JSON.
    if (ran.isStdoutTruncated) return { ok: false, stdout: '', reason: `the answer of ${host} is too long to read` }

    return { ok: ran.exitCode === 0, stdout: ran.stdout, reason: glabReason(ran.stderr, host) || `glab exited with ${ran.exitCode}` }
  } catch (error) {
    return { ok: false, stdout: '', reason: reasonOf(error) }
  }
}

/** Whether glab has a sign-in to this very host. No when that can't be told. Sends nothing. */
async function isSignedIn($: $, host: string, cwd: string): Promise<boolean> {
  const [own, any] = await Promise.all([signInArgs(host), ANY_SIGN_IN_ARGS].map(args => runGlab($, host, args, cwd)))

  return !!own?.ok && own.stdout.trim() !== '' && !!any?.ok && any.stdout.trim() === ''
}

/** Asks GitLab something, unless the person isn't signed in to that host any more: it then gets no request at all. */
const glab = async ($: $, { host }: Pick<Place, 'host'>, args: readonly string[], cwd: string): Promise<Ran> =>
  (await isSignedIn($, host, cwd)) ? runGlab($, host, args, cwd) : { ok: false, stdout: '', reason: signInFirst(host) }

/** Asks the place the repo is on, with that place's own tool. */
const askForge = ($: $, repo: Repo, args: readonly string[], cwd: string): Promise<Ran> =>
  repo.gitlab ? glab($, repo.gitlab, args, cwd) : gh($, args, cwd)

/** The repo's top folder; null when git says the folder is in none. Throws when git can't run. */
async function rootOf($: $, folder: string): Promise<string | null> {
  const ran = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { cwd: folder }).catch(error => {
    throw new Error(`Couldn't run git in ${folder}: ${reasonOf(error)}`)
  })

  return ran.exitCode === 0 ? ran.stdout.trim() : null
}

/**
 * Whether a checkout's place is a GitLab: one that glab is signed in to. Throws what is missing when its host can
 * only be a GitLab. Otherwise no, and it's for gh to tell what it is.
 */
async function isOnGitLab($: $, place: Place, root: string): Promise<boolean> {
  try {
    await findGlab($, glabEnv(place.host))
  } catch (error) {
    if (isNamedGitLab(place)) throw error

    return false
  }
  if (await isSignedIn($, place.host, root)) return true
  if (isNamedGitLab(place)) throw new Error(signInFirst(place.host))

  return false
}

/** Whether gh has no part in a checkout: none of its remotes is on a GitHub that gh knows, or there is no gh. */
async function isNoGitHub($: $, root: string): Promise<boolean> {
  const ran = await gh($, REPO_ARGS, root)

  return !ran.ok && (knowsNoHost(ran.reason) || ran.reason === NO_GH)
}

async function fetchGitLab($: $, place: Place, base: Listing): Promise<Listing> {
  // Alone first: it renews a sign-in that has run out, which calls at the same time would each try, and only one can.
  const project = await glab($, place, projectArgs(place), base.root)
  if (!project.ok) return { ...base, error: `Can't read ${place.project} on ${place.host}: ${project.reason}` }
  const [mrs, issues] = await Promise.all([mrArgs(place), gitLabIssueArgs(place)].map(args => glab($, place, args, base.root)))

  return {
    ...base,
    repo: parseProject(project.stdout, place),
    prs: mrs?.ok ? parseMrs(mrs.stdout) : [],
    prsError: mrs?.ok ? null : mrs?.reason ?? '',
    issues: issues?.ok ? parseGitLabIssues(issues.stdout) : [],
    issuesError: issues?.ok ? null : issues?.reason ?? '',
  }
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

  const remotes = await $.process.run(['git', 'remote', '-v'], { cwd: root }).catch(() => null)
  const text = remotes?.exitCode === 0 ? remotes.stdout : ''
  // Glab isn't run for a repo that gh can list.
  const home = hasGitHubRemote(text) ? null : homeOf(text)
  if (home && (!home.isMixed || (await isNoGitHub($, root)))) {
    try {
      if (await isOnGitLab($, home.place, root)) return await fetchGitLab($, home.place, base)
    } catch (error) {
      return { ...base, error: reasonOf(error) }
    }
  }

  const [repo, prs, issues, closes] = await Promise.all([
    gh($, REPO_ARGS, root), gh($, PR_ARGS, root), gh($, ISSUE_ARGS, root), gh($, CLOSES_ARGS, root),
  ])
  if (!repo.ok) {
    // Nothing tells a GitLab from another host by its name alone.
    const hint = home && (knowsNoHost(repo.reason) || repo.reason === NO_GH) && !home.place.host.includes('github')
      ? `${repo.reason.endsWith('.') ? '' : '.'} If ${home.place.host} is a GitLab, sign in to it: glab auth login --hostname ${home.place.host}` : ''

    return { ...base, error: `${repo.reason}${hint}` }
  }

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
  const isThere = !next.repo.gitlab && isGitHubUrl(next.repo.url)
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

const isSame = (ask: View['ask'], kind: Ask['kind'], number: number): ask is Ask =>
  ask?.kind === kind && ask.number === number
/** Another repo, shown since, can have the same number. */
const isChoosing = (ask: View['ask'], kind: Work, number: number, repo: Repo): ask is Choice =>
  ask?.kind === kind && ask.number === number && ask.repo === repo.url

/** The first press of Merge or Close: only asks. */
async function askFor($: $, kind: Ask['kind'], number: number, head: string) {
  const at = await $.clock.now()
  const isDeleting = kind === 'merge' && (await loadSettings($)).afterMerge === 'delete'
  const list = await read($, listing)
  const pr = list?.prs.find(one => one.number === number)
  const isTidying = isDeleting && !!pr && !!list?.repo && keptBecause(list.repo, list.prs, pr) === null
  const isBranchToGo = isTidying && !list?.repo?.deletesBranch
  await update($, view, now => (
    now.busy ? now : { ...now, ask: { kind, number, head, at, isBranchToGo, isTidying }, notice: null }
  ))
}

/** The second press: takes the question, so only one press can ever act on it. */
async function takeAnswer($: $, kind: Ask['kind'], number: number): Promise<Ask | null> {
  const pressedAt = await $.clock.now()
  let taken: Ask | null = null
  await update($, view, now => {
    if (now.busy || !isSame(now.ask, kind, number) || pressedAt - now.ask.at < DOUBLE_CLICK_MS) return now
    taken = now.ask

    return { ...now, ask: null, busy: { kind, number } }
  })

  return taken
}

/** Why a branch must stay for another open pull request, as the place it's on has them now; null when none uses it. */
async function usedBy($: $, root: string, repo: Repo, merged: Branch): Promise<string | null> {
  const forge = forgeOf(repo)
  const answers = await Promise.all(
    (['base', 'head'] as const).map(side => askForge($, repo, forge.users(repo, side, merged.ref), root)),
  )
  const unsure = inWordsOf(repo, "couldn't tell whether another open pull request uses it")
  const refused = answers.find(ran => !ran.ok)
  if (refused) return `${unsure} (${refused.reason})`
  const users = answers.map(ran => forge.parseUsers(ran.stdout))
  const why = keptBecause(repo, users.flatMap(some => some ?? []), merged)
  if (why) return why

  // A full answer may leave out the one that does.
  return users.some(some => !some || some.length >= LIMIT) ? unsure : null
}

/** How the end of a merged pull request's branch on GitHub went. */
type Fate = Notice & { isGone: boolean }

/** Deletes the branch of a pull request that is merged, and says how that went; the merge stands either way. */
async function deleteBranch($: $, { root, prs }: Listing, repo: Repo, merged: Branch, head: string): Promise<Fate> {
  const forge = forgeOf(repo)
  const done = `Merged ${prRef(repo, merged.number)}`
  // GitLab may still delete it by the merge request's own setting, whatever the panel does.
  const isKept = merged.deletesBranch ? 'The panel leaves its branch to GitLab' : 'Its branch is kept'
  const kept = (why: string): Fate => ({ tone: 'good', text: `${done}. ${isKept}: ${why}.`, isGone: false })
  const failed = (why: string): Fate => ({ tone: 'wait', text: `${done}, but couldn't delete its branch: ${why}`, isGone: false })
  const gone: Fate = { tone: 'good', text: `${done}. Its branch was already gone.`, isGone: true }

  // As it is after the merge: the list may be older than a change of its base.
  const why = keptBecause(repo, prs, merged)
  if (why) return kept(why)
  // Its row is gone already, and no other merge can start before this ends.
  await patch($, { notice: { tone: 'wait', text: `${done}. Deleting its branch…` } })
  // The list holds only so many, and may be minutes old.
  const use = await usedBy($, root, repo, merged)
  if (use) return kept(use)
  const tip = await askForge($, repo, forge.tip(repo, merged.ref), root)
  if (!tip.ok) return tip.reason.includes('HTTP 404') ? gone : failed(tip.reason)
  // Something pushed since the merge would be lost with it.
  if (!head || forge.parseTip(tip.stdout) !== head) return kept("it's no longer at the commit that merged")
  const lock = forge.lockOf(tip.stdout)
  if (lock) return kept(lock)
  const ran = await askForge($, repo, forge.deleteBranch(repo, merged.ref), root)
  if (ran.ok) return { tone: 'good', text: `${done} and deleted its branch.`, isGone: true }

  return ran.reason.includes(forge.gone) ? gone : failed(ran.reason)
}

// An app-launched session may not have these on its PATH either.
async function readAtWork($: $): Promise<string[] | null> {
  const home = (await $.env.get('HOME')) ?? ''
  for (const path of ['claude', `${home}/.local/bin/claude`, '/opt/homebrew/bin/claude', '/usr/local/bin/claude']) {
    // Only lists them: the one thing that is asked of `claude` here.
    const ran = await $.process.run([path, 'agents', '--json'], { timeoutMs: 20_000 }).catch(() => null)
    if (ran) return ran.exitCode === 0 ? parseAtWork(ran.stdout) : null
  }

  return null
}

/** Whether a folder is in this checkout, and not in a worktree or a repo of its own; null when that can't be told. */
async function isIn($: $, folder: string, root: string): Promise<boolean | null> {
  const found = await rootOf($, folder).catch(() => undefined)
  if (found) return found === root
  // One that is gone from the checkout says nothing of where its session went on.
  if (folder === root || folder.startsWith(`${root}/`)) return null
  if (found === null) return false

  // Git can't run in a folder that is gone either.
  return (await $.fs.exists(folder).catch(() => true)) ? null : false
}

const UNSURE = "couldn't tell whether a session is at work in it"
// A session that has just begun may not be listed yet.
const LISTED_MS = 60_000
/** When the panel last started a session in a folder itself. */
const startedAt = new Map<string, number>()

/** Why a checkout may be in use, by this chat or any other session on this computer; null when it isn't. */
async function whyInUse($: $, root: string): Promise<string | null> {
  const { project, shell } = await chatFolders($)
  if ((root === project || root === shell) && !(await isChatIdle($))) return 'this chat is at work in it'
  const since = startedAt.get(root)
  if (since !== undefined && (await $.clock.now()) - since < LISTED_MS) return 'the panel has just started a session in it'
  const folders = await readAtWork($)
  if (!folders) return UNSURE
  const places = await Promise.all([...new Set(folders)].map(folder => isIn($, folder, root)))
  if (places.includes(true)) return 'a session is at work in it, or waits for you there'

  return places.includes(null) ? UNSURE : null
}

/** Takes the checkout off a branch that is merged and gone. Answers what became of it; null when it wasn't on that branch. */
async function tidy($: $, root: string, repo: Repo, sent: Sent, notice: Notice): Promise<Notice | null> {
  const git: Git = async (...args) => {
    try {
      const ran = await $.process.run(['git', ...args], {
        // A switch that is cut short would leave the files half changed.
        cwd: root, timeoutMs: args[0] === 'switch' ? 600_000 : 60_000, env: { GIT_TERMINAL_PROMPT: '0' },
      })
      // A part of an answer must not be read as the whole of it.
      if (ran.isStdoutTruncated) return { code: null, stdout: '', reason: "git's answer is too long" }

      return { code: ran.exitCode, stdout: ran.stdout, reason: gitReason(ran.stderr) || `git exited with ${ran.exitCode}` }
    } catch (error) {
      return { code: null, stdout: '', reason: reasonOf(error) }
    }
  }
  let isStarting = false
  let isClaimed = false
  // Until it's done, a session that the panel starts gets a worktree of its own.
  await update($, view, now => {
    isStarting = now.starting.some(key => key.startsWith(`${repo.url} `))
    isClaimed = !now.occupied.includes(root)

    return isClaimed ? { ...now, occupied: [...now.occupied, root] } : now
  })
  try {
    return await tidyCheckout({
      git,
      exists: path => $.fs.exists(path),
      whyInUse: async () => (isStarting ? 'a session is being started' : await whyInUse($, root)),
      onStart: () => patch($, { notice: { tone: 'wait', text: `${notice.text} Tidying your checkout…` } }),
    }, { ...sent, defaultBranch: repo.defaultBranch ?? '', forge: forgeName(repo) })
  } catch (error) {
    return { tone: 'wait', text: `Couldn't tidy your checkout: ${reasonOf(error)}` }
  } finally {
    if (isClaimed) await update($, view, now => ({ ...now, occupied: now.occupied.filter(one => one !== root) }))
  }
}

async function merge($: $, number: number) {
  const ask = await takeAnswer($, 'merge', number)
  const list = await read($, listing)
  if (!ask) return
  const ref = prRef(list?.repo, number)
  const args = list?.repo && forgeOf(list.repo).merge(list.repo, number, ask.head)
  if (!list?.repo || !args) {
    const why = list?.repo?.gitlab ? "GitLab didn't say which commit it's at" : 'the repo allows no merge method'

    return void (await patch($, { busy: null, notice: { tone: 'bad', text: `Can't merge ${ref}: ${why}.` } }))
  }
  const { repo, root } = list
  const ran = await askForge($, repo, args, root)
  // What the place says of it, not the tool's exit code: a queue or auto-merge leaves it open.
  const seen = await askForge($, repo, forgeOf(repo).sent(repo, number), root)
  const sent = forgeOf(repo).parseSent(seen.ok ? seen.stdout : '', number)
  const isMerged = sent.state === 'MERGED'
  const left = ask.isBranchToGo ? " The panel won't delete its branch or change your checkout."
    : ask.isTidying ? " The panel won't change your checkout."
    : ''
  if (isMerged) {
    await update($, listing, now => now && { ...now, prs: now.prs.filter(pr => pr.number !== number) })
  }
  const fate: Fate | null = !isMerged ? null
    : ask.isBranchToGo ? await deleteBranch($, list, repo, sent, ask.head)
    // Where GitHub deletes them itself, by what it says of this one after the merge.
    : { tone: 'good', text: `Merged ${ref}.`, isGone: repo.deletesBranch && keptBecause(repo, list.prs, sent) === null }
  const tidied = fate?.isGone && ask.isTidying ? await tidy($, root, repo, sent, fate) : null
  await patch($, {
    busy: null,
    notice: fate && tidied ? { tone: tidied.tone === 'wait' ? 'wait' : fate.tone, text: `${fate.text} ${tidied.text}` }
      : fate ? { tone: fate.tone, text: fate.text }
      : !ran.ok ? { tone: 'bad', text: `Can't merge ${ref}: ${ran.reason}` }
      : sent.state === 'OPEN'
        ? { tone: 'wait', text: `Merge of ${ref} accepted; it's waiting for its checks or the merge queue.${left}` }
      : { tone: 'wait', text: `Merge sent for ${ref}; refreshing the list to see its state.${left}` },
  })
  await refresh($)
}

async function close($: $, number: number) {
  const ask = await takeAnswer($, 'close', number)
  const list = await read($, listing)
  if (!ask) return
  const ran = list?.repo
    ? await askForge($, list.repo, forgeOf(list.repo).close(list.repo, number), list.root)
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

/** The repos that this chat is in: its project's, and its shell's, which a `cd` moves. */
async function chatFolders($: $) {
  const [project, shell] = await Promise.all([
    $.session.root().then(folder => rootOf($, folder)).catch(() => null),
    $.session.cwd().then(folder => rootOf($, folder)).catch(() => null),
  ])

  return { project, shell }
}

const isChatIdle = async ($: $) => (await $.session.info()).state?.status === 'idle'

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
  if (!isClean || (isChatHere && !(await isChatIdle($)))) return false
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

/** What the app says of a session; empty when it doesn't. */
const readSession = ($: $, id: string) =>
  $.tool.call({ tool: SESSION_TOOL, session_id: id }).then(ran => (ran.deny === undefined && !ran.isError ? ran.text ?? '' : ''), () => '')

/** `isUnsure`: the app was to say what the session runs on, and that isn't known to be the profile's. */
type Launched = { isStarted: boolean; how: string; isUnsure?: boolean }

/**
 * Starts the session and answers how to get to it, or that it waits on a card;
 * throws the reason when neither. `isOwn`: the app starts there when no folder is named.
 */
async function launch($: $, key: string, job: Job, isInPlace: boolean, isOwn: boolean): Promise<Launched> {
  const { profile } = job
  const tools = await $.tool.list()
  if (tools.some(tool => tool.name === START_TOOL)) {
    const request = desktopRequest(job, isInPlace, isOwn ? undefined : job.root)
    const ran = await $.tool.call(request)
    const said = ran.deny ?? ran.text ?? ''
    const session = ran.deny === undefined && !ran.isError ? desktopId(said) : undefined
    if (session) {
      const how = `It's "${request.title}", under this chat in the sidebar.`
      if (!profile) return { isStarted: true, how }
      // The start tool ignores a model above the chat's own, by its description, and may not say so.
      const isTold = tools.some(tool => tool.name === SESSION_TOOL)
      const { isApplied, text } = appliedOf(profile, parseRunning(isTold ? await readSession($, session) : ''))

      return { isStarted: true, how: `${how} ${text}`, isUnsure: !isApplied }
    }
    if (!isCardAsked(said)) throw new Error(firstLine(said) || 'the app gave no reason')
    // A card is always for the chat's own project.
    if (!isOwn) {
      throw new Error("the app doesn't let this chat start one in another folder. Press it in a chat opened in that folder")
    }
    await propose($, key, job, isInPlace)

    return {
      isStarted: false,
      how: `Press Start on the card "${request.title}" in this chat.`
        + (profile ? ` It asks for profile "${profile.name}", ${runsOn(profile)}; the panel can't tell whether the app will apply that.` : ''),
    }
  }
  const ran = await $.process.run(backgroundArgs(job, isInPlace, await $.clock.now()), { cwd: job.root, timeoutMs: 60_000 })
  const id = backgroundId(ran.stdout)
  if (ran.exitCode !== 0 || !id) {
    throw new Error(firstLine(ran.stderr) || firstLine(ran.stdout) || `claude exited with ${ran.exitCode}`)
  }

  return {
    isStarted: true,
    how: `Open it with: claude attach ${id}`
      + (profile ? ` It was asked for profile "${profile.name}", ${runsOn(profile)}; the panel can't tell whether claude applied that.` : ''),
  }
}

/** One item of one repo: another repo, shown later, can have the same number. Auto-pilot is one for all. */
const keyOf = (repo: Repo, kind: Job['kind'], number?: number) =>
  `${repo.url} ${kind === 'autopilot' ? kind : `${kind}-${number}`}`

/** The skill's command, as this machine spells it. */
async function commandOf($: $, skill: string): Promise<string> {
  const commands = await $.command.list()
  const command = commands.find(one => one.name === skill) ?? commands.find(one => one.name.endsWith(`:${skill}`))
  if (!command) throw new Error(`the ${skill} skill isn't installed. Get the IDD skills at ${IDD_URL}`)

  return command.name
}

/**
 * Runs the IDD skill, or the person's own prompt, in a new session, and sends this chat no prompt. The desktop
 * app may itself tell this chat when that session ends: its tool can't turn that off.
 * `picked` is the profile chosen for this start alone, empty for none; left out, it's the button's own.
 */
async function start($: $, kind: Job['kind'], numbers: number[], from: Repo, picked?: string) {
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
    const { prompt: template, profile, isGone } = await ownChoices($, kind, picked)
    const way = template ? { template } : { command: await commandOf($, skill) }

    // A shell `cd` moves the chat's cwd, but not its project, where the app starts a session.
    const { project, shell } = await chatFolders($)
    const isOwn = root === project
    if (await claimFolder($, root, isOwn || root === shell)) claimed = root
    const job: Job = { ...way, kind, numbers, repo, root, ...(profile && { profile }) }
    const { isStarted, how, isUnsure } = await launch($, key, job, claimed !== null, isOwn)
    if (isStarted) {
      if (claimed) startedAt.set(claimed, await $.clock.now())
      claimed = null
    }
    const said = isGone ? `${how} The profile you chose is deleted, so none is used.` : how
    result = isStarted
      ? { tone: isUnsure || isGone ? 'wait' : 'good', text: `${verb} of ${refs} started in a new session. ${said}` }
      : { tone: 'wait', text: `${verb} of ${refs} is ready. ${said}` }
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

/** A press of Review or Resolve: with more than one profile, it first asks which. */
async function pressWork($: $, kind: Profiled, number: number, from: Repo) {
  // Another session may have added one.
  if ((await loadSettings($)).profiles.length < 2) return void (await start($, kind, [number], from))
  const at = await $.clock.now()
  await patch($, { ask: { kind, number, repo: from.url, at }, notice: null })
}

async function pick($: $, kind: Profiled, number: number, from: Repo, profile: string) {
  const pressedAt = await $.clock.now()
  const { ask } = await read($, view)
  if (!isChoosing(ask, kind, number, from) || pressedAt - ask.at < DOUBLE_CLICK_MS) return
  await start($, kind, [number], from, profile)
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
    await loadSettings($)
    // What was running under an earlier copy of this module is gone with it.
    await patch($, {
      tab: await lastTab($), page: 'lists', isLoading: false, ask: null, busy: null, starting: [], results: {}, notice: null,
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
      await patch($, { folder: arg === '.' ? null : arg.replace(/^~(?=\/|$)/, home), page: 'lists', ask: null, notice: null })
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
          {list?.repo ? `${list.prs.length} ${list.repo.gitlab ? 'MRs' : 'PRs'} · ${list.issues.length} issues` : (list?.error ?? 'Loading…')}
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
      const ref = kind === 'merge' ? prRef(list?.repo, number) : `#${number}`
      if (now.busy?.kind === kind && now.busy.number === number) {
        return <Text dimColor>{kind === 'merge' ? 'Merging' : 'Closing'} {ref}…</Text>
      }
      if (isSame(now.ask, kind, number)) {
        return (
          <Box gap="sm">
            <Button key={`cancel-${number}`} label="Cancel" onPress={() => patch($, { ask: null })} />
            <Button
              key={`confirm-${kind}-${number}`}
              label={`Confirm ${kind} ${ref}`}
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

    const work = (kind: Profiled, number: number, isPrimary: boolean) => {
      const repo = list?.repo
      // Its skill works through gh.
      if (!repo || repo.gitlab) return null
      if (isStarting(kind, number)) return <Text dimColor>Starting…</Text>
      if (isChoosing(now.ask, kind, number, repo)) {
        return <Button key={`cancel-${kind}-${number}`} label="Cancel" onPress={() => patch($, { ask: null })} />
      }

      return (
        <Button
          key={`${kind}-${number}`}
          label={now.settings[`${kind}Label`] || WORK[kind].verb}
          variant={isPrimary ? 'primary' : 'secondary'}
          onPress={() => pressWork($, kind, number, repo)}
        />
      )
    }

    /** Which profile this one start takes: the button's own first. */
    const profileChoice = (kind: Profiled, number: number) => {
      const repo = list?.repo
      if (!repo || !isChoosing(now.ask, kind, number, repo)) return null
      const { profiles } = now.settings
      const own = profiles.find(one => one.id === now.settings[`${kind}Profile`])
      const none = { id: '', name: NO_PROFILE }
      const options = own ? [own, ...profiles.filter(one => one !== own), none] : [none, ...profiles]

      return (
        <Box flexDirection="column">
          <Text dimColor>{WORK[kind].verb} #{number} with:</Text>
          <Box gap="sm" flexWrap="wrap">
            {options.map(({ id, name }, i) => (
              <Button
                key={`pick-${kind}-${number}-${id || 'none'}`}
                label={name}
                variant={i ? 'secondary' : 'primary'}
                onPress={() => pick($, kind, number, repo, id)}
              />
            ))}
          </Box>
        </Box>
      )
    }

    const outcome = (kind: Job['kind'], number?: number) => {
      const result = list?.repo && now.results[keyOf(list.repo, kind, number)]

      return result && !isStarting(kind, number) && <Text color={COLOR[result.tone]}>{result.text}</Text>
    }

    // One link, not two: a terminal without links writes the address after each.
    const heading = (item: Row) => (
      <Box flexDirection="column">
        <Text weight="medium" maxLines={2}><Link href={item.url} label={`${'state' in item ? prRef(list?.repo, item.number) : `#${item.number}`} ${item.title}`} /></Text>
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

    /** What becomes of the branch, for the question of a merge. */
    const branchFate = (repo: Repo, pr: PullRequest) => {
      const why = keptBecause(repo, list?.prs ?? [], pr)
      const asking = now.ask?.kind === 'merge' ? now.ask : null
      const checkout = asking?.isTidying && !why && pr.base === repo.defaultBranch ? ` A checkout on it goes back to ${repo.defaultBranch}.` : ''
      // What it's set to, not what it will do: the panel looks after the merge when it's to delete the branch.
      if (pr.deletesBranch) return `GitLab is set to delete the branch then.${checkout}`
      if (repo.deletesBranch && !pr.isFork) return `GitHub then deletes the branch.${checkout}`
      if (asking?.isBranchToGo && !why) return `the panel then deletes its branch on ${forgeName(repo)}.${checkout}`

      return `the branch is kept${now.settings.afterMerge === 'delete' && why ? `: ${why}` : ''}.`
    }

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
          {isAsking && list?.repo && (
            <Text color="warning">
              {isReady ? '' : `${pr.state}. `}Merges into {list.repo.name} {list.repo.gitlab ? 'as the project is set to' : `with ${list.repo.method ?? 'no allowed method'}`}; {branchFate(list.repo, pr)}
            </Text>
          )}
          {profileChoice('review', pr.number)}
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
      if (!repo || repo.gitlab) return null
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
            <Box><Button key="autopilot" label={now.settings.autopilotLabel || WORK.autopilot.verb} hotkey="p" onPress={() => enterAutopilot($, repo)} /></Box>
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
          <Text dimColor>
            {now.settings.autopilotPrompt
              ? 'One new session gets your own prompt with all their numbers.'
              : 'One new session resolves and reviews them all, and can merge without asking.'}
          </Text>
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
          {!piloted && profileChoice('resolve', issue.number)}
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

    const statusesOf = (repo: Repo, tab: View['tab']) => (!repo.gitlab ? STATUSES[tab] : tab === 'prs' ? GITLAB_STATUSES : null)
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
        {[statusesOf(repo, tab)].map(statuses => statuses && (
          <Select
            key={`status-${tab}`}
            label={statuses.label}
            options={statuses.options}
            value={narrowed[tab].status}
            onSelect={status => narrow($, repo, tab, { status })}
          />
        ))}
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

    /** A text of the person's own: Enter or Save keeps it, and without one the panel's own stands. */
    const ownText = (field: ButtonField, label: string, placeholder: string, rows: number) => {
      const saved = now.settings[field]
      const draft = now.drafts[field]
      const text = draft?.text ?? saved
      const why = draft ? draft.why : readField(field, saved).why
      // The buttons go with what they act on; the keyboard, if it was on one, goes to the field.
      const toField = () => void $.ui.focus({ requestId: PANE, key: field }).catch(() => undefined)

      return (
        <Box flexDirection="column">
          <Input
            key={field}
            label={label}
            placeholder={placeholder}
            value={text}
            rows={rows}
            submitLabel="save"
            onInput={typed => setDraft($, field, typed === saved ? undefined : { text: typed, why: null })}
            onSubmit={typed => saveField($, field, typed)}
          />
          {why && <Text color="error">{why}</Text>}
          {draft ? (
            <Box justifyContent="space-between" alignItems="center" gap="sm">
              <Text dimColor>Not saved</Text>
              <Box gap="sm">
                <Button
                  key={`cancel-${field}`}
                  label="Cancel"
                  onPress={() => {
                    toField()

                    return setDraft($, field, undefined)
                  }}
                />
                <Button
                  key={`save-${field}`}
                  label="Save"
                  variant="primary"
                  onPress={() => {
                    toField()

                    return saveField($, field, text)
                  }}
                />
              </Box>
            </Box>
          ) : saved !== '' && (
            <Box justifyContent="flex-end">
              <Button
                key={`clear-${field}`}
                label="Use the default"
                onPress={() => {
                  toField()

                  return saveField($, field, '')
                }}
              />
            </Box>
          )}
        </Box>
      )
    }

    const buttonSettings = (kind: Work) => {
      const { skill, verb, what, slot } = WORK[kind]

      return (
        <Box key={kind} flexDirection="column">
          <Text weight="medium">{verb} button</Text>
          {ownText(`${kind}Label`, `${verb} label`, verb, 1)}
          {ownText(`${kind}Prompt`, `${verb} prompt`, `the ${skill} skill's`, 3)}
          <Text dimColor>
            In a prompt, {slot} stands for {kind === 'autopilot' ? `the numbers of the checked ${what}, as in 12,15` : `the ${what}'s number`}.
          </Text>
        </Box>
      )
    }

    const profileForm = ({ profile: { id, name, model, effort }, old, why }: ProfileDraft) => {
      const type = (change: Partial<Profile>) => typeProfile($, id, change)
      const submit = async (change: Partial<Profile>) => {
        await type(change)
        await saveProfile($, id)
      }

      return (
        <Box key="profile-form" flexDirection="column">
          <Input
            key="profile-name"
            label="Name"
            placeholder="such as Quick"
            value={name}
            submitLabel="save"
            onInput={typed => type({ name: typed })}
            onSubmit={typed => submit({ name: typed })}
          />
          <Input
            key="profile-model"
            label="Model"
            placeholder="the usual one"
            value={model}
            submitLabel="save"
            onInput={typed => type({ model: typed })}
            onSubmit={typed => submit({ model: typed })}
          />
          <Select
            key="profile-effort"
            label="Thinking level"
            options={[
              { value: USUAL, label: 'The usual one' }, ...EFFORTS,
              // One that a newer panel kept.
              ...(effort && !EFFORTS.some(one => one.value === effort) ? [{ value: effort }] : []),
            ]}
            value={effort || USUAL}
            onSelect={value => type({ effort: value === USUAL ? '' : value })}
          />
          {why && <Text color="error">{why}</Text>}
          <Box justifyContent="flex-end" gap="sm">
            {old && <Button key="delete-profile" label="Delete" onPress={() => deleteProfile($, id)} />}
            <Button key="cancel-profile" label="Cancel" onPress={() => settleProfile($, id, null)} />
            <Button key="save-profile" label="Save" variant="primary" onPress={() => saveProfile($, id)} />
          </Box>
        </Box>
      )
    }

    const profileSettings = () => {
      const { settings, profileDraft } = now
      const { profiles } = settings

      return (
        <Box flexDirection="column">
          <Text weight="medium">Profiles</Text>
          <Text dimColor>A model and a thinking level for the sessions that Review and Resolve start.</Text>
          {profiles.map(profile => (
            profileDraft?.profile.id === profile.id ? profileForm(profileDraft) : (
              <Box key={`profile-${profile.id}`} justifyContent="space-between" alignItems="center" gap="sm">
                <Box flexShrink={1} flexDirection="column">
                  <Text wrap="truncate-end">{profile.name}</Text>
                  {startProblem(profile)
                    ? <Text color="error">Can't be used. {startProblem(profile)}</Text>
                    : <Text dimColor wrap="truncate-end">{runsOn(profile)}</Text>}
                </Box>
                {/* One at a time: another would take the place of what is typed. */}
                {!profileDraft && (
                  <Button
                    key={`edit-profile-${profile.id}`}
                    label="Change"
                    onPress={() => openProfile($, { profile, old: profile, why: null })}
                  />
                )}
              </Box>
            )
          ))}
          {profileDraft && !profiles.some(one => one.id === profileDraft.profile.id) && profileForm(profileDraft)}
          {!profileDraft && (
            <Box><Button key="add-profile" label="Add a profile" onPress={async () => openProfile($, await newProfile($))} /></Box>
          )}
          {profiles.length > 0 && PROFILED.map(kind => (
            <Select
              key={`${kind}Profile`}
              label={`${WORK[kind].verb} starts with`}
              options={[{ value: USUAL, label: NO_PROFILE }, ...profiles.map(({ id, name }) => ({ value: `=${id}`, label: name }))]}
              value={profiles.some(one => one.id === settings[`${kind}Profile`]) ? `=${settings[`${kind}Profile`]}` : USUAL}
              onSelect={value => choose($, { [`${kind}Profile`]: value === USUAL ? '' : value.slice(1) })}
            />
          ))}
          {profiles.length > 1 && <Text dimColor>With more than one, each press asks which to use, that one first.</Text>}
        </Box>
      )
    }

    const settingsPage = () => (
      <Box flexDirection="column" gap="md">
        <Box flexDirection="column">
          <Text weight="medium">After a merge</Text>
          <Box flexDirection="column" gap="sm">
            {AFTER_MERGE.map(({ value, label, means }) => {
              const isChosen = now.settings.afterMerge === value

              return (
                <Box key={value} flexDirection="column">
                  <Box>
                    <Button
                      key={`after-merge-${value}`}
                      label={`${isChosen ? '●' : '○'} ${label}`}
                      variant={isChosen ? 'primary' : 'secondary'}
                      onPress={() => choose($, { afterMerge: value })}
                    />
                  </Box>
                  <Text dimColor>{list?.repo?.gitlab && value === 'keep' ? ON_GITLAB.keep : inWordsOf(list?.repo, means)}</Text>
                </Box>
              )
            })}
          </Box>
        </Box>
        {list?.repo?.gitlab && <Text dimColor>{ON_GITLAB.settings}</Text>}
        {profileSettings()}
        {KINDS.map(buttonSettings)}
      </Box>
    )

    const isInSettings = now.page === 'settings'
    // Above the settings, which can be longer than the panel is high.
    const notice = now.notice && <Text color={COLOR[now.notice.tone]}>{now.notice.text}</Text>
    /** The settings take the place of the lists. */
    const shown = isInSettings ? null : list
    const service = now.service && SERVICES[now.service.state]
    const rows = now.tab === 'prs' ? (shown?.prs ?? []) : (shown?.issues ?? [])
    const rowsError = now.tab === 'prs' ? list?.prsError : list?.issuesError
    const noun = now.tab === 'prs' ? inWordsOf(list?.repo, 'pull requests') : 'issues'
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
          <Box justifyContent={now.isOnGitHub || list?.repo?.gitlab ? 'space-between' : 'flex-end'} alignItems="center" gap="sm">
            {!now.isOnGitHub && list?.repo?.gitlab && <Text dimColor>GitLab, no service status</Text>}
            {now.isOnGitHub && (service
              ? <Text color={service.color}>{service.mark} GitHub {service.word}</Text>
              : <Text dimColor>GitHub status…</Text>)}
            {/* One key for both, so that the keyboard stays on it. */}
            <Button
              key="settings"
              label={isInSettings ? 'Close settings' : 'Settings'}
              hotkey=","
              dimColor
              onPress={() => (isInSettings ? patch($, { page: 'lists' }) : openSettings($))}
            />
          </Box>
        </Box>

        {isInSettings && notice}
        {isInSettings && settingsPage()}
        {shown?.error != null && (
          <Box flexDirection="column">
            <Text color="error">{shown.error}</Text>
            <Text dimColor>Open a session in a GitHub or GitLab repo, or run /git-panel with a folder.</Text>
          </Box>
        )}

        {shown?.repo && (
          <Box gap="sm">
            {tabButton('prs', `${inWordsOf(shown.repo, 'Pull requests')} ${shown.prs.length}`, '1')}
            {tabButton('issues', `Issues ${shown.issues.length}`, '2')}
          </Box>
        )}

        {shown?.repo?.gitlab && <Text dimColor>{ON_GITLAB[now.tab]}</Text>}

        {!isInSettings && notice}
        {shown?.repo && rowsError && <Text color="error">{rowsError}</Text>}
        {shown?.repo && !rowsError && rows.length === 0 && <Text dimColor>No open {noun}.</Text>}

        {shown?.repo && searchBar(shown.repo, now.tab, noun)}
        {shown?.repo && now.tab === 'prs' && visible.prs.map(prRow)}
        {shown?.repo && now.tab === 'issues' && autopilotBar(shown)}
        {shown?.repo && now.tab === 'issues' && visible.issues.map(issueRow)}
        {rows.length === LIMIT && (
          <Text dimColor>
            {done ? `Only the ${LIMIT} most recent ${noun} are ${done}` : `The ${LIMIT} most recent ${noun}`};
            the rest are on {forgeName(shown?.repo)}.
          </Text>
        )}
      </Box>
    )
  })
}
