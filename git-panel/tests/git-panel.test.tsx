import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { fitLabels } from '../hooks/github'

const PANE = {
  plugin: 'git-panel',
  component: 'Pane',
  requestId: 'git-panel',
  props: {
    title: 'Git Panel', isFocused: false, bodyColumns: 48, placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 }, view: {},
  },
} as const

const REPO = {
  nameWithOwner: 'acme/app', url: 'https://github.com/acme/app',
  squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: false, deleteBranchOnMerge: false,
}
const pr = (number: number, more = {}) => ({
  number, title: `PR ${number}`, url: `https://github.com/acme/app/pull/${number}`, author: { login: 'ann' },
  isDraft: false, headRefName: `b${number}`, headRefOid: `sha${number}`, createdAt: '2026-01-01T00:00:00Z',
  reviewDecision: 'APPROVED', statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }],
  mergeable: 'MERGEABLE', ...more,
})
const issue = (number: number) => ({
  number, title: 'Run `rm -rf` $(now)', url: `https://github.com/acme/app/issues/${number}`,
  author: { login: 'bob' }, labels: [{ name: 'bug', color: 'd73a4a' }], createdAt: '2026-01-01T00:00:00Z',
})

type World = {
  cwd?: string
  commands?: string[]
  gh?: (args: string[]) => { exitCode?: number; stdout?: string; stderr?: string } | undefined
  hasGhOnPath?: boolean
}

// Everything beneath the mod is played here: no gh, git or skill is ever run.
function world(on: On, w: World = {}) {
  const ran: string[][] = []
  const prompts: string[] = []
  const clock = mock.clock(on, { now: Date.parse('2026-01-03T00:00:00Z') })
  mock.env(on, { HOME: '/home/me' })
  on('command.register', () => ({ value: { command: 'git-panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [{ id: 'git-panel', title: 'Git Panel', isShown: true, isFocused: false, isPlaced: true }] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: w.cwd ?? '/work/app' }))
  on('session.info', () => ({ value: { transcriptPath: '', state: { status: 'idle' as const } } }))
  on('command.list', () => ({
    value: (w.commands ?? ['issue-resolver', 'issue-pr-review']).map(name => ({ name, description: '', source: 'user' as const })),
  }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)

    return { text: e.text }
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    const answer = (stdout: string, exitCode = 0, stderr = '') => ({
      value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
    })
    if (argv[0] === 'git') {
      const cwd = e.init?.cwd ?? ''
      if (cwd.startsWith('/broken')) return { deny: 'spawn refused' }

      return cwd.startsWith('/none') ? answer('', 128, 'fatal: not a git repository') : answer(`${cwd}\n`)
    }
    if (argv[0] === 'gh' && w.hasGhOnPath === false) return { deny: 'ENOENT' }
    if (argv[1] === '--version') return answer('gh version 2')
    ran.push(argv)
    const own = w.gh?.(argv.slice(1))
    if (own) return answer(own.stdout ?? '', own.exitCode ?? 0, own.stderr ?? '')
    const verb = `${argv[1]} ${argv[2]}`
    if (verb === 'repo view') return answer(JSON.stringify(REPO))
    if (verb === 'pr list') return answer(JSON.stringify([pr(12), pr(13, { isDraft: true })]))
    if (verb === 'issue list') return answer(JSON.stringify([issue(7)]))
    if (verb === 'pr view') return answer('{"state":"MERGED"}')

    return answer('')
  })
  const acts = () => ran.filter(argv => ['merge', 'close'].includes(argv[2] ?? ''))

  return { clock, prompts, ran, acts }
}

const START = { cwd: '/work/app', surface: 'desktop', isInteractive: true } as const

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`lists, merges and closes on ${surface}`, async ($, on) => {
    const w = world(on)
    await $.session.start({ ...START, surface })
    await w.clock.settle()
    const ui = await $.ui.mount({ ...PANE, surface })

    expect(await ui.find({ type: 'Text', text: /PR 12/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Draft/ })).toBeDefined()

    await ui.press({ key: 'merge-12' })
    expect(w.acts()).toEqual([])
    // A double click is not a confirmation.
    await ui.press({ key: 'confirm-merge-12' })
    expect(w.acts()).toEqual([])
    await w.clock.advance(1000)
    await ui.press({ key: 'confirm-merge-12' })
    expect(w.acts()).toEqual([
      ['gh', 'pr', 'merge', '12', '-R', 'github.com/acme/app', '--squash', '--match-head-commit', 'sha12'],
    ])
    expect(await ui.find({ type: 'Text', text: /Merged #12/ })).toBeDefined()

    await ui.press({ key: 'tab-issues' })
    await ui.press({ key: 'close-7' })
    await w.clock.advance(1000)
    await ui.press({ key: 'confirm-close-7' })
    expect(w.acts()[1]).toEqual(['gh', 'issue', 'close', '7', '-R', 'github.com/acme/app'])
    expect(await ui.find({ type: 'Text', text: /Closed #7/ })).toBeDefined()
    await ui.unmount()
  })
}

test('cancel, another row and a tab switch each take the question back', async ($, on) => {
  const w = world(on)
  await $.session.start(START)
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })

  await ui.press({ key: 'merge-12' })
  await ui.press({ key: 'cancel-12' })
  expect(await ui.find({ key: 'confirm-merge-12' })).toBeUndefined()

  await ui.press({ key: 'merge-12' })
  await ui.press({ key: 'merge-13' })
  expect(await ui.find({ key: 'confirm-merge-12' })).toBeUndefined()
  expect(await ui.find({ key: 'confirm-merge-13' })).toBeDefined()

  await ui.press({ key: 'tab-issues' })
  await ui.press({ key: 'tab-prs' })
  expect(await ui.find({ key: 'confirm-merge-13' })).toBeUndefined()
  expect(w.acts()).toEqual([])
  await ui.unmount()
})

test('a refused merge keeps the row and says why', async ($, on) => {
  const w = world(on, {
    gh: args => args[1] === 'merge' ? { exitCode: 1, stderr: 'Head branch was modified' }
      : args[1] === 'view' && args[0] === 'pr' ? { stdout: '{"state":"OPEN"}' } : undefined,
  })
  await $.session.start(START)
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'merge-12' })
  await w.clock.advance(1000)
  await ui.press({ key: 'confirm-merge-12' })

  expect(await ui.find({ type: 'Text', text: /Can't merge #12: Head branch was modified/ })).toBeDefined()
  expect(await ui.find({ key: 'merge-12' })).toBeDefined()
  await ui.unmount()
})

test('Review and Resolve run the IDD skill with the number alone', async ($, on) => {
  const w = world(on, { commands: ['idd:issue-resolver', 'issue-pr-review', 'idd:issue-pr-review'] })
  await $.session.start(START)
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'review-12' })
  await ui.press({ key: 'tab-issues' })
  await ui.press({ key: 'resolve-7' })

  expect(w.prompts).toEqual([
    'Use the issue-pr-review skill on pull request #12 of acme/app, checked out at /work/app.',
    'Use the idd:issue-resolver skill on issue #7 of acme/app, checked out at /work/app.',
  ])
  // No second run of the same one until its turn has ended.
  expect(await ui.find({ key: 'resolve-7' })).toBeUndefined()
  await $.turn.complete({ turnId: 't1', answer: '', isAborted: false, reason: 'answer', durationMs: 1 })
  await w.clock.settle()
  expect(await ui.find({ key: 'resolve-7' })).toBeDefined()
  await ui.unmount()
})

test('without the skill, nothing starts', async ($, on) => {
  const w = world(on, { commands: ['compact'] })
  await $.session.start(START)
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'review-12' })

  expect(w.prompts).toEqual([])
  expect(await ui.find({ key: 'review-12' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /issue-pr-review skill isn't installed/ })).toBeDefined()
  await ui.unmount()
})

test('outside a repo it says so, and /git-panel <folder> points it at one', async ($, on) => {
  const w = world(on, { cwd: '/none' })
  await $.session.start({ ...START, cwd: '/none' })
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Not a git repository/ })).toBeDefined()

  await $.command.run({
    command: 'git-panel', args: '~/code/app',
    origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 },
  })
  await w.clock.settle()
  await ui.press({ key: 'review-12' })
  expect(w.prompts[0]).toContain('issue-pr-review skill on pull request #12')
  expect(w.prompts[0]).toContain('/home/me/code/app')
  await ui.unmount()
})

test('gh off the PATH is found where Homebrew puts it', async ($, on) => {
  const w = world(on, { hasGhOnPath: false })
  await $.session.start(START)
  await w.clock.settle()

  expect(w.ran.every(argv => argv[0] === '/opt/homebrew/bin/gh')).toBe(true)
  expect(w.ran.length).toBe(3)
})

test('issues switched off leave the pull requests listed', async ($, on) => {
  const w = world(on, {
    gh: args => (args[0] === 'issue' ? { exitCode: 1, stderr: 'the repo has disabled issues' } : undefined),
  })
  await $.session.start(START)
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ key: 'merge-12' })).toBeDefined()
  await ui.press({ key: 'tab-issues' })
  expect(await ui.find({ type: 'Text', text: /disabled issues/ })).toBeDefined()
  await ui.unmount()
})

test('git that cannot run is not taken for a folder without a repo', async ($, on) => {
  const w = world(on, { cwd: '/broken' })
  await $.session.start({ ...START, cwd: '/broken' })
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Couldn't run git in \/broken/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Not a git repository/ })).toBeUndefined()
  await ui.unmount()
})

const BAD_CHECK = [{ status: 'COMPLETED', conclusion: 'FAILURE' }]
const STATES = [
  ['✓ Approved', {}],
  ['✓ Checks passed', { reviewDecision: '' }],
  ['◷ Checks running', { statusCheckRollup: [{ status: 'IN_PROGRESS' }] }],
  ['◷ Needs review', { reviewDecision: 'REVIEW_REQUIRED' }],
  ['✗ Conflicts', { mergeable: 'CONFLICTING' }],
  ['✗ Checks failed', { statusCheckRollup: BAD_CHECK }],
  ['✗ Changes requested', { reviewDecision: 'CHANGES_REQUESTED' }],
  ['◌ Draft', { isDraft: true }],
  ['✗ Conflicts', { isDraft: true, mergeable: 'CONFLICTING' }],
  ['✗ Checks failed', { isDraft: true, statusCheckRollup: BAD_CHECK }],
  ['✗ Changes requested', { isDraft: true, reviewDecision: 'CHANGES_REQUESTED' }],
  ['○ No checks', { reviewDecision: '', statusCheckRollup: [] }],
] as const

test('each state has its mark, and a draft does not hide a problem', async ($, on) => {
  const w = world(on, {
    gh: args => args[0] === 'pr' && args[1] === 'list'
      ? { stdout: JSON.stringify(STATES.map(([, more], i) => pr(i + 1, more))) } : undefined,
  })
  await $.session.start(START)
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const states = (await ui.findAll({ type: 'Text', text: /^[✓◷✗◌○] / })).map(one => one.text)

  expect(states).toEqual(STATES.map(([state]) => state))
  await ui.unmount()
})

const label = (name: string, color?: string) => ({ name, color })

test('labels show in their own colors, and the ones that do not fit are counted', async ($, on) => {
  const w = world(on, {
    gh: args => args[0] === 'issue' && args[1] === 'list'
      ? { stdout: JSON.stringify([
        { ...issue(1), labels: [label('bug', 'd73a4a'), label('odd', 'red; x'), label('bare')] },
        { ...issue(2), labels: ['enhancement', 'documentation', 'good first issue', 'help wanted'].map(one => label(one, 'a2eeef')) },
        { ...issue(3), labels: [] },
      ]) } : undefined,
  })
  await $.session.start(START)
  await w.clock.settle()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await ui.press({ key: 'tab-issues' })

  const dots = await ui.findAll({ type: 'Text', text: /^●$/ })
  expect(dots.map(dot => dot.props.color)).toEqual(['#d73a4a', 'inactive', 'inactive', '#a2eeef', '#a2eeef'])
  expect(await ui.find({ type: 'Text', text: /^● bug  ● odd  ● bare$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^● enhancement  ● documentation$/ })).toBeDefined()
  expect((await ui.findAll({ type: 'Text', text: /^\+\d+$/ })).map(one => one.text)).toEqual(['+2'])
  await ui.unmount()
})

const names = (labels: string[], room: number) => {
  const { shown, hidden } = fitLabels(labels.map(name => ({ name, color: null })), room)

  return [...shown.map(one => one.name), hidden]
}

test('a line of labels keeps room for the count', () => {
  // `● aaaa  ● bbbb` is 14 cells; the count after one label takes 4 more.
  expect(names(['aaaa', 'bbbb'], 14)).toEqual(['aaaa', 'bbbb', 0])
  expect(names(['aaaa', 'bbbb'], 13)).toEqual(['aaaa', 1])
  expect(names(['aaaa', 'bbbb', 'cccc'], 17)).toEqual(['aaaa', 2])
  expect(names(['aaaa', 'bbbb', 'cccc'], 18)).toEqual(['aaaa', 'bbbb', 1])
  expect(names(['aaaa', 'bbbb'], 1)).toEqual(['aaaa', 1])
  expect(names(['a label of nineteen', 'b'], 80)).toEqual(['a label of ninete…', 'b', 0])
  expect(names(['漢字漢字', 'b'], 14)).toEqual(['漢字漢字', 1])
  expect(names(['𠀀𠀀𠀀𠀀', 'b'], 14)).toEqual(['𠀀𠀀𠀀𠀀', 1])
})
