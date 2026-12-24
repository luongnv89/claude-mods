import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Ask, Issue, Listing, PullRequest, Tone, View } from '../types'
import {
  ISSUE_ARGS, LIMIT, PR_ARGS, REPO_ARGS,
  age, closeArgs, firstLine, fitLabels, mergeArgs, parseIssues, parsePrs, parseRepo, prStateArgs,
} from './github'

const PANE = 'git-panel'
const TITLE = 'Git Panel'
const REFRESH_MS = 120_000
// A second press sooner than this is a double click, not an answer.
const DOUBLE_CLICK_MS = 400
const IDD_URL = 'https://luongnv.com/idd'
const COLOR = { good: 'success', wait: 'warning', bad: 'error', held: 'inactive', none: 'inactive' } as const
// One shape for each state, so that it reads without color too.
const MARK = { good: '✓', wait: '◷', bad: '✗', held: '◌', none: '○' } as const

const EMPTY_VIEW: View = {
  tab: 'prs', folder: null, isLoading: false, ask: null, busy: null, started: [], notice: null,
}
const listing = atom({ plugin: 'git-panel', key: 'listing' } as const, null, { shape: 'listing-2' })
const view = atom({ plugin: 'git-panel', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-1' })

type $ = EngineInterface
type Ran = { ok: boolean; stdout: string; reason: string }

const reasonOf = (error: unknown) => firstLine(error instanceof Error ? error.message : String(error))
const patch = ($: $, change: Partial<View>) => update($, view, now => ({ ...now, ...change }))
const say = ($: $, tone: Tone, text: string) => patch($, { notice: { tone, text } })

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

  const [repo, prs, issues] = await Promise.all([
    gh($, REPO_ARGS, root), gh($, PR_ARGS, root), gh($, ISSUE_ARGS, root),
  ])
  if (!repo.ok) return { ...base, error: repo.reason }

  return {
    ...base,
    repo: parseRepo(repo.stdout),
    prs: prs.ok ? parsePrs(prs.stdout) : [],
    prsError: prs.ok ? null : prs.reason,
    // A repo can have its issues switched off and still have pull requests.
    issues: issues.ok ? parseIssues(issues.stdout) : [],
    issuesError: issues.ok ? null : issues.reason,
  }
}

// The newest refresh wins: one that began before a merge can't bring its row back.
let newest = 0
async function refresh($: $) {
  const mine = ++newest
  await patch($, { isLoading: true })
  const { folder } = await read($, view)
  const next = await fetchListing($, folder).catch(async (error): Promise<Listing> => ({
    root: folder ?? '', repo: null, prs: [], issues: [],
    error: reasonOf(error), prsError: null, issuesError: null, fetchedAt: await $.clock.now(),
  }))
  if (mine !== newest) return
  await update($, listing, () => next)
  await patch($, { isLoading: false })
}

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
  const isMerged = seen.ok && /"state"\s*:\s*"MERGED"/.test(seen.stdout)
  if (isMerged) {
    await update($, listing, now => now && { ...now, prs: now.prs.filter(pr => pr.number !== number) })
  }
  await patch($, {
    busy: null,
    notice: isMerged ? { tone: 'good', text: `Merged #${number}.` }
      : !ran.ok ? { tone: 'bad', text: `Can't merge #${number}: ${ran.reason}` }
      : { tone: 'wait', text: `Merge of #${number} accepted; it's waiting for its checks or the merge queue.` },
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

const WORK = {
  review: { skill: 'issue-pr-review', what: 'pull request' },
  resolve: { skill: 'issue-resolver', what: 'issue' },
} as const

// Skill runs whose turn has begun: the end of that turn frees their buttons.
let running: string[] = []
const free = ($: $, keys: readonly string[]) =>
  update($, view, now => ({ ...now, started: now.started.filter(one => !keys.includes(one)) }))

/** Hands the number, and nothing anyone wrote in it, to the IDD skill. */
async function start($: $, kind: keyof typeof WORK, number: number) {
  const { skill, what } = WORK[kind]
  const key = `${kind}-${number}`
  let isMine = false
  await update($, view, now => {
    isMine = !now.started.includes(key)

    return isMine ? { ...now, ask: null, started: [...now.started, key] } : now
  })
  if (!isMine) return

  try {
    const commands = await $.command.list()
    const command = commands.find(one => one.name === skill) ?? commands.find(one => one.name.endsWith(`:${skill}`))
    const list = await read($, listing)
    if (!command || !list?.repo) {
      await free($, [key])

      return void (await say($, 'bad', command
        ? `Can't start on #${number}: the repo is no longer listed.`
        : `The ${skill} skill isn't installed. Get the IDD skills at ${IDD_URL}`))
    }
    const isBusy = (await $.session.info()).state?.status === 'busy'
    await say($, 'good', isBusy
      ? `Queued ${command.name} on #${number}: it starts when the current turn ends.`
      : `Started ${command.name} on #${number} in this chat.`)
    // Not $.command.run: only a prompt with `consent` counts as the person's own
    // request, which the skill's commits and pushes are judged by.
    await $.prompt.submit({
      text: `Use the ${command.name} skill on ${what} #${number} of ${list.repo.name}, checked out at ${list.root}.`,
      consent: `Pressed ${kind === 'review' ? 'Review' : 'Resolve'} on #${number} in the Git Panel`,
    })
    running.push(key)
  } catch (error) {
    await free($, [key])
    await say($, 'bad', `Couldn't start ${skill} on #${number}: ${reasonOf(error)}`)
  }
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
    await patch($, { isLoading: false, ask: null, busy: null, started: [], notice: null })
    void openPane($)
    void refresh($)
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
    if (e.agentId === undefined) {
      const done = running
      running = []
      if (done.length > 0) await free($, done)
      if (await isOpen($)) void refresh($)
    }

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Link, Text } = $.ui.resolve(e)
    const list = await read($, listing)
    const now = await read($, view)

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
        onPress={() => patch($, { tab, ask: null })}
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

    const work = (kind: keyof typeof WORK, number: number, isPrimary: boolean) =>
      now.started.includes(`${kind}-${number}`) ? (
        <Text dimColor>{kind === 'review' ? 'Reviewing' : 'Resolving'}…</Text>
      ) : (
        <Button
          key={`${kind}-${number}`}
          label={kind === 'review' ? 'Review' : 'Resolve'}
          variant={isPrimary ? 'primary' : 'secondary'}
          onPress={() => start($, kind, number)}
        />
      )

    const heading = (item: PullRequest | Issue) => (
      <Box gap="sm">
        <Box flexShrink={0}><Link href={item.url} label={`#${item.number}`} /></Box>
        <Box flexShrink={1}><Text weight="medium" maxLines={2}>{item.title}</Text></Box>
      </Box>
    )

    const prRow = (pr: PullRequest) => {
      const isAsking = isSame(now.ask, 'merge', pr.number)
      const isReady = pr.tone === 'good'

      return (
        <Box flexDirection="column">
          {heading(pr)}
          <Text dimColor wrap="truncate-end">
            {pr.author} · {pr.branch} · {age(pr.createdAt, list?.fetchedAt ?? 0)}
          </Text>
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

    const issueRow = (issue: Issue) => {
      const isAsking = isSame(now.ask, 'close', issue.number)

      return (
        <Box flexDirection="column">
          {heading(issue)}
          <Text dimColor wrap="truncate-end">
            {issue.author} · {age(issue.createdAt, list?.fetchedAt ?? 0)}
          </Text>
          {issue.labels.length > 0 && labelLine(issue.labels)}
          <Box justifyContent="flex-end" gap="sm">
            {guarded('close', issue.number, '', false)}
            {!isAsking && work('resolve', issue.number, true)}
          </Box>
          {isAsking && <Text color="warning">Closes it for everyone, without resolving it.</Text>}
        </Box>
      )
    }

    const rows = now.tab === 'prs' ? (list?.prs ?? []) : (list?.issues ?? [])
    const rowsError = now.tab === 'prs' ? list?.prsError : list?.issuesError
    const noun = now.tab === 'prs' ? 'pull requests' : 'issues'

    return (
      <Box flexDirection="column" gap="md">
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

        {list?.repo && now.tab === 'prs' && list.prs.map(prRow)}
        {list?.repo && now.tab === 'issues' && list.issues.map(issueRow)}
        {rows.length === LIMIT && <Text dimColor>The {LIMIT} most recent {noun}; the rest are on GitHub.</Text>}
      </Box>
    )
  })
}
