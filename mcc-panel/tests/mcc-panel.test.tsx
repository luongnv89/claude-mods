import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { cpuBetween, parseDf, parseMeminfo, parseProcStat, parseTop, parseVmStat } from '../hooks/machine'
import { parseHere, parseUsage, since, spendOf, until } from '../hooks/mcc'
import { ringSvg } from '../hooks/ring'

const NOW = Date.parse('2026-01-03T12:00:00Z')
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString()

const profile = (name: string, week: number | null, more: Record<string, unknown> = {}, usage: Record<string, unknown> = {}) => ({
  name, is_default: false, provider: 'claude', last_activity: at(-1), login_expires_at: null, login_warning: false,
  usage: {
    status: 'ok', reason: null, five_hour: { percent: 25, resets_at: at(1.5) },
    weekly: week === null ? null : { percent: week, resets_at: at(50) }, updated_at: at(-0.1), extras: null, ...usage,
  },
  ...more,
})
const USAGE = {
  schema: 2,
  refreshed_at: at(-4),
  profiles: [
    profile('api', null, { auth: 'api_key' }, { status: 'unavailable', reason: 'no_data', five_hour: null, est_cost_usd: 48.5, budget_usd: 50 }),
    profile('busy', 96, {}, { extras: { updated_at: at(-5), models: [{ model: 'Fable', percent: 40, resets_at: at(50) }] } }),
    profile('gone', null, {}, { status: 'unavailable', reason: 'token_expired', five_hour: null }),
    profile('calm', 12, { login_warning: true, login_expires_at: at(20) }),
    profile('devin', 54, { provider: 'devin' }, { five_hour: null, daily: { percent: 3, resets_at: at(2) }, overage_usd: 3.5 }),
  ],
}

type World = {
  usage?: unknown
  live?: { exitCode?: number; stdout?: string; stderr?: string }
  hasMcc?: boolean
  service?: string
  store?: Record<string, unknown>
  isOpen?: boolean
}

// No mcc, network or system program is run: each is answered here.
function world(on: On, w: World = {}) {
  const ran: string[][] = []
  const clock = mock.clock(on, { now: NOW })
  mock.env(on, { HOME: '/home/me' })
  mock.store(on, w.store)
  on('command.register', () => ({ value: { command: 'mcc-panel' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({
    value: w.isOpen === false ? [] : [{ id: 'mcc-panel', title: 'mcc usage', isShown: true, isFocused: false, isPlaced: true }],
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/work/app' }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'macos' as const } }))
  on('http.fetch', () => ({
    value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ components: [{ name: 'Claude Code', status: w.service ?? 'operational' }] }) },
  }))
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    const answer = (stdout: string, exitCode = 0, stderr = '') => ({
      value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
    })
    if (argv[0] === '/usr/bin/top') return answer('CPU usage: 90% user, 9% sys, 1.0% idle\nCPU usage: 10% user, 5% sys, 85.0% idle\n')
    if (argv[0] === '/bin/df') return answer('Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1 1000 600 50 93% /\n')
    if (!argv[0]?.endsWith('mcc')) return answer('', 1)
    if (w.hasMcc === false) return { deny: 'ENOENT' }
    ran.push(argv.slice(1))
    if (argv[1] === '--version') return answer('mcc 0.20.0')
    if (argv[1] === 'here') return answer('Here: `calm` (Acme) — inherited from parent folder ~/work\n')
    if (argv.includes('--all') && w.live) return answer(w.live.stdout ?? '', w.live.exitCode ?? 0, w.live.stderr ?? '')

    return answer(JSON.stringify(w.usage ?? USAGE))
  })

  return { clock, ran, usage: () => ran.filter(argv => argv[0] === 'usage') }
}

const PANE = {
  plugin: 'mcc-panel', component: 'Pane', requestId: 'mcc-panel',
  props: { title: 'mcc usage', isFocused: false, bodyColumns: 46, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

async function open($: Parameters<TestBody>[0], w: ReturnType<typeof world>, surface: 'terminal' | 'desktop' | 'vscode' | 'mobile' = 'desktop') {
  await $.session.start({ cwd: '/work/app', surface, isInteractive: true })
  await w.clock.settle()

  return $.ui.mount({ ...PANE, surface })
}

for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
  test(`shows every account's limits and what to do about it on ${surface}`, async ($, on) => {
    const w = world(on)
    const ui = await open($, w, surface)
    const shows = async (text: RegExp) => expect(await ui.find({ type: 'Text', text })).toBeDefined()

    await shows(/► calm/)
    if (surface === 'terminal') {
      await shows(/^12% · 2d2h$/)
      await shows(/^96%!! · 2d2h$/)
      await shows(/^fable$/)
    } else {
      // The ring's bands, then the numbers of each beside it.
      await shows(/^12%$/)
      await shows(/^96%!!$/)
      await shows(/^· 2d2h$/)
      await shows(/^fable$/)
      const { source, alt } = (await ui.find({ type: 'Svg' }))?.props as { source: string; alt: string }
      expect(alt).toBe('week: 12% used, 5h: 25% used')
      expect(source).toBe(ringSvg([{ percent: 12, tone: 'success' }, { percent: 25, tone: 'success' }]))
    }
    await shows(/login expired\. Run: mcc login gone/)
    await shows(/login ends in 20h00\. Run: mcc login calm/)
    await shows(/est\. \$48\.50 this month of \$50\.00 budget/)
    await shows(/Overage balance \$3\.50/)
    await shows(/Claude Code operational/)
    await shows(/cpu 15%/)
    await shows(/disk 95%/)
    await shows(/Looked up live 4h ago/)
    // Only what mcc has cached is read until the person asks for more.
    expect(w.usage()).toEqual([['usage', '--json-v2']])
    await ui.unmount()
  })
}

test('Details adds the last use, the reading and the login end, and Less takes them away', async ($, on) => {
  const w = world(on)
  const ui = await open($, w)
  expect(await ui.find({ type: 'Text', text: /used 1h ago/ })).toBeUndefined()
  await ui.press({ key: 'details' })
  expect(await ui.find({ type: 'Text', text: /this folder · used 1h ago · read 6m ago · login ends in 20h00/ })).toBeDefined()
  await ui.press({ key: 'details' })
  expect(await ui.find({ type: 'Text', text: /used 1h ago/ })).toBeUndefined()
  await ui.unmount()
})

test('Look up live asks mcc once and says what it found wrong', async ($, on) => {
  const live = { ...USAGE, profiles: [profile('calm', 12, {}, { status: 'unavailable', reason: 'rate_limited' })] }
  const w = world(on, { live: { stdout: JSON.stringify(live), stderr: '⚠ risk notice' } })
  const ui = await open($, w)
  await ui.press({ key: 'look-up' })

  expect(w.usage()).toEqual([['usage', '--json-v2'], ['usage', '--all', '--json-v2'], ['usage', '--json-v2']])
  expect(await ui.find({ type: 'Text', text: /rate limited, try again later/ })).toBeDefined()
  // The last good numbers stay.
  expect(await ui.find({ type: 'Text', text: /^12%$/ })).toBeDefined()
  expect((await ui.find({ key: 'look-up' }))?.text).toContain('Look up live')
  await ui.unmount()
})

test('a live lookup that fails says why, past the risk notice, and keeps the accounts', async ($, on) => {
  const w = world(on, { live: { exitCode: 1, stderr: '⚠ risk notice\nkeychain is locked' } })
  const ui = await open($, w)
  await ui.press({ key: 'look-up' })
  expect(await ui.find({ type: 'Text', text: /Live lookup failed: keychain is locked/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /► calm/ })).toBeDefined()
  await ui.unmount()
})

test('a reading another session just made is used instead of a new one', async ($, on) => {
  const shared = parseUsage(JSON.stringify(USAGE), NOW - 20_000)
  const w = world(on, { store: { 'board-1': shared } })
  const ui = await open($, w)
  expect(w.usage()).toEqual([])
  expect(await ui.find({ type: 'Text', text: /► calm/ })).toBeDefined()

  await w.clock.advance(60_000)
  expect(w.usage()).toEqual([['usage', '--json-v2']])
  await ui.unmount()
})

test('a closed panel reads nothing', async ($, on) => {
  const w = world(on, { isOpen: false })
  await $.session.start({ cwd: '/work/app', surface: 'desktop', isInteractive: true })
  await w.clock.advance(120_000)
  expect(w.ran).toEqual([])
})

test('without mcc, or with one too old, the panel says so', async ($, on) => {
  const w = world(on, { hasMcc: false })
  const ui = await open($, w)
  expect(await ui.find({ type: 'Text', text: /mcc not found\. Install it from/ })).toBeDefined()
  await ui.unmount()
})

test('an unknown schema is refused', () => {
  expect(() => parseUsage('{"schema":3,"profiles":[]}', NOW)).toThrow(/schema 3.*Update mcc/)
})

test('accounts go from least to most used this week, then no limit, then API keys', () => {
  expect(parseUsage(JSON.stringify(USAGE), NOW).accounts.map(one => one.name)).toEqual(['calm', 'devin', 'busy', 'gone', 'api'])
})

test("mcc's fallback to the default profile marks nothing", () => {
  expect(parseHere('Here: `default` — no project default here or in a parent folder')).toBeNull()
  expect(parseHere('Here: `work` — the default for ~/app')).toBe('work')
})

test('times and spend read as mcc says them', () => {
  expect([until(at(0.7), NOW), until(at(3.0834), NOW), until(at(123), NOW), until(at(-1), NOW), until(null, NOW)]).toEqual(['42m', '3h06', '5d3h', 'now', ''])
  expect([since(at(0), NOW), since(at(-0.5), NOW), since(at(-5), NOW), since(at(-49), NOW)]).toEqual(['now', '30m', '5h', '2d'])
  const [account] = parseUsage(JSON.stringify({ schema: 2, profiles: [profile('api', null, { auth: 'api_key' }, { budget_usd: 50 })] }), NOW).accounts
  expect(account && spendOf(account).text).toBe('no cost recorded yet, $50.00 budget')
})

test("the machine's figures are read, or left out when they can't be", () => {
  const pages = 'Mach Virtual Memory Statistics: (page size of 10 bytes)\nAnonymous pages: 50.\nPages purgeable: 10.\nPages wired down: 20.\nPages occupied by compressor: 15.\n'
  expect(parseVmStat(pages, 1000)).toBe(75)
  expect(parseVmStat('nothing', 1000)).toBeNull()
  expect(parseMeminfo('MemTotal: 1000 kB\nMemAvailable: 250 kB\n')).toBe(75)
  expect(parseTop('no such line')).toBeNull()
  expect(parseDf('')).toBeNull()
  const before = parseProcStat('cpu  10 0 10 70 10 0 0 0\n')
  expect(cpuBetween(before, parseProcStat('cpu  40 0 30 110 20 0 0 0\n'))).toBe(50)
  expect(cpuBetween(null, before)).toBeNull()
})

test('a band is filled by its share, never past full, and empty at 0 or with no reading', () => {
  const dash = (percent: number | null) =>
    /stroke-dasharray="([\d.]+) ([\d.]+)"/.exec(ringSvg([{ percent, tone: 'success' }]))?.slice(1).map(Number)
  const [half = 0, whole = 0] = dash(50) ?? []
  expect(Math.abs(half * 2 - whole) < 0.2).toBe(true)
  expect(dash(140)).toEqual([whole, whole])
  expect(dash(0)).toBeUndefined()
  expect(dash(null)).toBeUndefined()
  // The second band lies inside the first.
  const radii = [...ringSvg([{ percent: 0, tone: 'success' }, { percent: 0, tone: 'success' }]).matchAll(/ r="([\d.]+)"/g)].map(one => Number(one[1]))
  expect(radii.length).toBe(2)
  expect((radii[0] ?? 0) - (radii[1] ?? 0) > 5).toBe(true)
})

const one = (...profiles: unknown[]) => ({ ...USAGE, profiles })
const model = (percent: number) => ({ extras: { updated_at: at(-0.1), models: [{ model: 'Fable', percent, resets_at: at(50) }] } })

test('a limit with no reading keeps its place, and says so', async ($, on) => {
  const w = world(on, { usage: one(profile('calm', 12, {}, { five_hour: null })) })
  const ui = await open($, w)
  expect((await ui.find({ type: 'Svg' }))?.props).toMatchObject({ alt: 'week: 12% used, 5h: no reading' })
  expect(await ui.find({ type: 'Text', text: /^5h$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^—$/ })).toBeDefined()
  await ui.unmount()
})

test('a model nobody has used waits under Details', async ($, on) => {
  const w = world(on, { usage: one(profile('calm', 12, {}, model(0))) })
  const ui = await open($, w)
  expect(await ui.find({ type: 'Text', text: /^fable$/ })).toBeUndefined()
  await ui.press({ key: 'details' })
  expect(await ui.find({ type: 'Text', text: /^fable$/ })).toBeDefined()
  await ui.unmount()
})

for (const [bodyColumns, width] of [[46, '49%'], [30, '100%']] as const) {
  test(`a panel ${bodyColumns} cells across gives a card ${width} of it`, async ($, on) => {
    const w = world(on, { usage: one(profile('calm', 12)) })
    await $.session.start({ cwd: '/work/app', surface: 'desktop', isInteractive: true })
    await w.clock.settle()
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns }, surface: 'desktop' })
    const cards = (await ui.findAll({ type: 'Box' })).filter(box => (box.props as { borderStyle?: string }).borderStyle)
    expect(cards.map(box => (box.props as { width?: string }).width)).toEqual([width])
    await ui.unmount()
  })
}
