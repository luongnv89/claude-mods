import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Account, Board, Limit, Machine, Service, View } from '../types'
import { cpuBetween, parseDf, parseMeminfo, parseProcStat, parseTop, parseVmStat } from './machine'
import type { CpuTimes } from './machine'
import {
  ago, firstError, flag, highest, isStale, parseHere, parseService, parseUsage, problemOf, spendOf, until,
} from './mcc'
import { RING_SIZE, ringSvg } from './ring'
import type { RingTone } from './ring'

const PANE = 'mcc-panel'
const TITLE = 'mcc usage'
const TICK_MS = 30_000
// With other machines set up in mcc, each reading goes to them over SSH, so the
// sessions of this person share one instead of each making its own.
const SHARED_MS = 55_000
const SERVICE_MS = 300_000
const SERVICE_URL = 'https://status.claude.com/api/v2/components.json'
const MCC_URL = 'https://github.com/luongnv89/mcc'
const SHARED = 'board-1'
// Cells across that hold two cards side by side.
const TWO_CARDS = 40

const SERVICES: Record<Service, { mark: string; word: string; color: string }> = {
  operational: { mark: '●', word: 'operational', color: 'success' },
  degraded_performance: { mark: '▲', word: 'degraded', color: 'warning' },
  partial_outage: { mark: '✕', word: 'partial outage', color: 'error' },
  major_outage: { mark: '✕', word: 'outage', color: 'error' },
  under_maintenance: { mark: '◆', word: 'maintenance', color: 'suggestion' },
  unknown: { mark: '?', word: 'status unknown', color: 'inactive' },
}

const EMPTY_VIEW: View = {
  now: 0, isDetailed: false, isRefreshing: false, readError: null, liveError: null,
  issues: {}, logins: {}, here: null, service: null, machine: null,
}
const board = atom({ plugin: 'mcc-panel', key: 'board' } as const, null, { shape: 'board-1' })
const view = atom({ plugin: 'mcc-panel', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-1' })

type $ = EngineInterface

const reasonOf = (error: unknown) => firstError(error instanceof Error ? error.message : String(error))
const patch = ($: $, change: Partial<View>) => update($, view, now => ({ ...now, ...change }))

/** What a program prints; throws its own reason when it fails or can't start. */
async function output($: $, argv: readonly string[], timeoutMs: number, cwd?: string): Promise<string> {
  const ran = await $.process.run(argv, { timeoutMs, env: { NO_COLOR: '1' }, ...(cwd ? { cwd } : {}) })
  if (ran.exitCode !== 0) throw new Error(firstError(ran.stderr) || `${argv[0]} exited with ${ran.exitCode}`)

  return ran.stdout
}

// An app-launched session may have a shorter PATH than the person's shell.
let mccPath: string | undefined
async function findMcc($: $): Promise<string> {
  if (mccPath) return mccPath
  const home = (await $.env.get('HOME')) ?? ''
  const own = await $.env.get('MCC_BIN')
  const places = ['mcc', `${home}/.local/bin/mcc`, `${home}/.cargo/bin/mcc`, '/opt/homebrew/bin/mcc', '/usr/local/bin/mcc']
  for (const path of own ? [own] : places) {
    const found = await output($, [path, '--version'], 5_000).then(() => true, () => false)
    if (found) return (mccPath = path)
  }
  throw new Error(own ? `MCC_BIN names ${own}, which doesn't run.` : `mcc not found. Install it from ${MCC_URL}`)
}

async function readBoard($: $, isForced: boolean): Promise<Board> {
  const now = await $.clock.now()
  const shared = (await $.store.get(SHARED)) as Board | undefined
  if (!isForced && shared && now - shared.readAt < SHARED_MS) return shared
  const fresh = parseUsage(await output($, [await findMcc($), 'usage', '--json-v2'], 45_000), now)
  await $.store.set(SHARED, fresh)

  return fresh
}

let isReading = false
async function load($: $, isForced = false) {
  if (isReading && !isForced) return
  isReading = true
  try {
    const next = await readBoard($, isForced)
    await update($, board, () => next)
    await patch($, { readError: null })
    const here = await output($, [await findMcc($), 'here'], 10_000, await $.session.cwd()).then(parseHere, () => null)
    await patch($, { here })
  } catch (error) {
    await patch($, { readError: reasonOf(error) })
  } finally {
    isReading = false
    await patch($, { now: await $.clock.now() })
  }
}

/** Looks every account up with its own login, only when the person asks for it. */
async function lookUp($: $) {
  let isMine = false
  await update($, view, now => {
    isMine = !now.isRefreshing

    return isMine ? { ...now, isRefreshing: true, liveError: null } : now
  })
  if (!isMine) return
  try {
    const live = parseUsage(await output($, [await findMcc($), 'usage', '--all', '--json-v2'], 180_000), 0).accounts
    const pairs = (pick: (account: Account) => string | null) =>
      Object.fromEntries(live.flatMap(one => { const value = pick(one); return value ? [[one.name, value]] : [] }))
    await patch($, { issues: pairs(one => one.problem), logins: pairs(one => one.loginEndsAt) })
  } catch (error) {
    await patch($, { liveError: reasonOf(error) })
  }
  // mcc saved what it found, and kept the last good numbers of who it couldn't reach.
  await load($, true)
  await patch($, { isRefreshing: false })
}

async function readService($: $) {
  const { service } = await read($, view)
  const at = await $.clock.now()
  if (service && at - service.at < SERVICE_MS) return
  const state = await $.http
    .fetch(SERVICE_URL, { timeoutMs: 10_000 })
    .then((answer): Service => (answer.ok ? parseService(answer.text) : 'unknown'))
    .catch((): Service => 'unknown')
  await patch($, { service: { state, at } })
}

let lastCpu: CpuTimes | null = null
async function readMachine($: $) {
  const quiet = <T,>(value: Promise<T>) => value.catch(() => null)
  const { platform } = await $.session.info()
  const machine: Machine = { cpu: null, memory: null, disk: null }
  if (platform === 'macos') {
    const [top, pages, size, disk] = await Promise.all([
      quiet(output($, ['/usr/bin/top', '-l', '2', '-n', '0', '-s', '1'], 15_000)),
      quiet(output($, ['/usr/bin/vm_stat'], 5_000)),
      quiet(output($, ['/usr/sbin/sysctl', '-n', 'hw.memsize'], 5_000)),
      // The volume that holds the person's files: `/` is the small, sealed system one.
      quiet(output($, ['/bin/df', '-kP', '/System/Volumes/Data'], 5_000)),
    ])
    machine.cpu = top === null ? null : parseTop(top)
    machine.memory = pages === null || size === null ? null : parseVmStat(pages, Number(size))
    machine.disk = disk === null ? null : parseDf(disk)
  } else if (platform === 'linux' || platform === 'wsl') {
    const [stat, memory, disk] = await Promise.all([
      quiet(output($, ['cat', '/proc/stat'], 5_000)),
      quiet(output($, ['cat', '/proc/meminfo'], 5_000)),
      quiet(output($, ['df', '-kP', '/'], 5_000)),
    ])
    const cpu = stat === null ? null : parseProcStat(stat)
    machine.cpu = cpuBetween(lastCpu, cpu)
    lastCpu = cpu
    machine.memory = memory === null ? null : parseMeminfo(memory)
    machine.disk = disk === null ? null : parseDf(disk)
  }
  await patch($, { machine })
}

const isOpen = async ($: $) => (await $.ui.panes()).some(pane => pane.id === PANE)
const readAll = ($: $) => Promise.all([load($), readService($), readMachine($)])

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'mcc-panel',
      description: "Show every mcc account's Claude Code usage in a side panel",
      immediate: true,
    })
    // A lookup under an earlier copy of this module is gone with it.
    await patch($, { isRefreshing: false })
    const tick = async () => {
      if (await isOpen($)) await readAll($)
    }
    // The pane outlives a reload of the mod; it opens only when asked for.
    void tick()
    $.clock.every(TICK_MS, tick)

    return next(e)
  })

  on('command.run', { command: 'mcc-panel' }, async $ => {
    const opened = await $.ui.open({ id: PANE, title: TITLE, columns: 46 })
    void readAll($)

    return { text: opened.isPlaced ? 'mcc usage opened.' : 'mcc usage is open, but there is no room to show it here.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const now = await read($, view)
    const held = await read($, board)
    const accounts = held?.accounts ?? []
    // A terminal draws no SVG: there each limit is a bar.
    const Svg = e.surface === 'terminal' ? null : $.ui.resolve(e).Svg
    const toneOf = (percent: number): RingTone => (percent >= 95 ? 'error' : percent >= 80 ? 'warning' : 'success')
    const percentText = (percent: number) => `${Math.round(percent)}%${flag(Math.round(percent))}`

    if (e.props.placement === 'widget') {
      const glance = (label: string, limits: (Limit | null)[]) => {
        const top = highest(limits)

        return top === null ? [] : [`${label} ${percentText(top)}`]
      }

      return (
        <Text>
          {[...glance('5h', accounts.map(one => one.short)), ...glance('week', accounts.map(one => one.week))].join(' · ')
            || now.readError || 'Reading…'}
        </Text>
      )
    }

    /** `percent` is null for a limit mcc gave no reading of. */
    type Gauge = { label: string; percent: number | null; left: string; isOld: boolean }
    const gaugeOf = (label: string, limit: Limit | null): Gauge => ({
      label, percent: limit?.percent ?? null, left: until(limit?.resetsAt ?? null, now.now), isOld: false,
    })
    const isQuiet = ({ percent, isOld }: Gauge) => percent === null || (isOld && percent < 80)
    const gaugeTone = (gauge: Gauge): RingTone => (gauge.percent === null || isQuiet(gauge) ? 'inactive' : toneOf(gauge.percent))

    const bar = (gauge: Gauge) => gauge.percent !== null && (
      <Box alignItems="center" gap="sm">
        <Box width={6} flexShrink={0}><Text dimColor wrap="truncate-end">{gauge.label}</Text></Box>
        <Box flexGrow={1} height={1} backgroundColor="userMessageBackground">
          <Box
            width={`${Math.min(100, Math.max(0, Math.round(gauge.percent)))}%`}
            height={1}
            backgroundColor={gaugeTone(gauge)}
          />
        </Box>
        <Box width={14} flexShrink={0} justifyContent="flex-end">
          <Text tabular dimColor={isQuiet(gauge)}>{[percentText(gauge.percent), gauge.left].filter(Boolean).join(' · ')}</Text>
        </Box>
      </Box>
    )

    // The numbers of one band. Only a high one is colored, so that it stands out.
    const line = (gauge: Gauge) => (
      <Box gap="xs">
        <Box flexShrink={1}><Text size="caption" dimColor wrap="truncate-end">{gauge.label}</Text></Box>
        <Text
          size="caption"
          weight="semibold"
          tabular
          dimColor={isQuiet(gauge)}
          color={gauge.percent !== null && gauge.percent >= 80 ? toneOf(gauge.percent) : undefined}
        >
          {gauge.percent === null ? '—' : percentText(gauge.percent)}
        </Text>
        {gauge.left !== '' && <Text size="caption" dimColor tabular>· {gauge.left}</Text>}
      </Box>
    )

    const isTwoAcross = Svg !== null && e.props.bodyColumns >= TWO_CARDS

    const accountCard = (account: Account) => {
      const problem = problemOf(account, now.issues[account.name], now.now)
      const loginEndsAt = account.loginEndsAt ?? now.logins[account.name] ?? null
      const spend = account.isApiKey ? spendOf(account) : null
      const isHere = account.name === now.here
      const kind = account.isApiKey ? 'API key' : account.isDevin ? 'Devin' : account.isDefault && account.name !== 'default' ? 'default' : ''
      const facts = [
        isHere && 'this folder',
        account.lastUsedAt && `used ${ago(account.lastUsedAt, now.now)}`,
        account.updatedAt && `read ${ago(account.updatedAt, now.now)}`,
        loginEndsAt && Date.parse(loginEndsAt) > now.now && !account.isApiKey && `login ends in ${until(loginEndsAt, now.now)}`,
      ].filter(Boolean)

      const isLimited = account.short !== null || account.week !== null
      // The ring: the week outside, the 5 hours inside. An API key has its budget alone.
      const bands: Gauge[] = spend
        ? (spend.percent === null ? [] : [{ label: 'spend', percent: spend.percent, left: '', isOld: false }])
        : isLimited ? [gaugeOf('week', account.week), gaugeOf(account.isDevin ? '1d' : '5h', account.short)] : []
      // A model nobody has used yet says nothing: it waits under Details.
      const models: Gauge[] = account.models
        .filter(model => now.isDetailed || Math.round(model.percent) > 0)
        .map(model => ({
          label: model.name.toLowerCase(), percent: model.percent, left: '', isOld: isStale(account.modelsUpdatedAt, now.now),
        }))
      const name = (
        <Box gap="sm">
          <Box flexShrink={1}>
            <Text weight="semibold" color={isHere ? 'success' : undefined} wrap="truncate-end">{isHere ? '► ' : ''}{account.name}</Text>
          </Box>
          {kind && <Text size="caption" dimColor>{kind}</Text>}
        </Box>
      )

      return (
        <Box
          flexDirection="column"
          width={isTwoAcross ? '49%' : '100%'}
          gap="xs"
          paddingX="sm"
          paddingY="xs"
          borderStyle="round"
          borderColor={isHere ? 'success' : 'promptBorder'}
        >
          {!Svg || bands.length + models.length === 0 ? name : (
            <Box alignItems="center" gap="sm">
              {bands.length > 0 && (
                <Box flexShrink={0}>
                  <Svg
                    source={ringSvg(bands.map(band => ({ percent: band.percent, tone: gaugeTone(band) })))}
                    alt={bands.map(band => `${band.label}: ${band.percent === null ? 'no reading' : `${Math.round(band.percent)}% used`}`).join(', ')}
                    width={RING_SIZE}
                    height={RING_SIZE}
                  />
                </Box>
              )}
              <Box flexDirection="column" flexShrink={1}>
                {name}
                {[...bands, ...models].map(line)}
              </Box>
            </Box>
          )}
          {!Svg && [...bands, ...models].map(bar)}
          {spend && <Text size="caption" dimColor>{spend.text}</Text>}
          {!spend && !problem && !isLimited && <Text size="caption" dimColor>No limits reported.</Text>}
          {(account.overageUsd ?? 0) > 0 && <Text size="caption" dimColor>Overage balance ${account.overageUsd?.toFixed(2)}</Text>}
          {problem && <Text size="caption" color="warning">⚠ {problem}</Text>}
          {now.isDetailed && facts.length > 0 && <Text size="caption" dimColor>{facts.join(' · ')}</Text>}
        </Box>
      )
    }

    const service = now.service && SERVICES[now.service.state]
    const machine = now.machine && [['cpu', now.machine.cpu], ['mem', now.machine.memory], ['disk', now.machine.disk]] as const

    return (
      <Box flexDirection="column" gap="md">
        <Box flexWrap="wrap" justifyContent="space-between" columnGap="md">
          {service
            ? <Text color={service.color}>{service.mark} Claude Code {service.word}</Text>
            : <Text dimColor>Claude Code status…</Text>}
          {machine && (
            <Box gap="md">
              {machine.map(([name, percent]) => (
                <Text tabular dimColor={percent === null || percent < 80} color={percent !== null && percent >= 80 ? toneOf(percent) : undefined}>
                  {name} {percent === null ? '—' : `${Math.round(percent)}%`}
                </Text>
              ))}
            </Box>
          )}
        </Box>

        {now.readError && <Text color="error">{now.readError}</Text>}
        {now.liveError && <Text color="error">Live lookup failed: {now.liveError}</Text>}
        {!held && !now.readError && <Text dimColor>Reading mcc's usage…</Text>}
        {held && accounts.length === 0 && <Text dimColor>mcc has no accounts yet. Add one with: mcc add</Text>}
        {accounts.length > 0 && (
          <Box
            flexDirection={isTwoAcross ? 'row' : 'column'}
            flexWrap={isTwoAcross ? 'wrap' : 'nowrap'}
            justifyContent={isTwoAcross ? 'space-between' : 'flex-start'}
            rowGap={Svg ? 'xs' : 0}
          >
            {accounts.map(accountCard)}
          </Box>
        )}

        {held && (
          <Box flexWrap="wrap" justifyContent="space-between" alignItems="center" columnGap="sm">
            <Text dimColor>
              {held.refreshedAt ? `Looked up live ${ago(held.refreshedAt, now.now)}` : 'Not looked up live yet'}
            </Text>
            <Box gap="sm">
              <Button
                key="details"
                label={now.isDetailed ? 'Less' : 'Details'}
                hotkey="d"
                dimColor
                onPress={() => update($, view, one => ({ ...one, isDetailed: !one.isDetailed }))}
              />
              <Button
                key="look-up"
                label={now.isRefreshing ? 'Looking up…' : 'Look up live'}
                hotkey="r"
                onPress={() => lookUp($)}
              />
            </Box>
          </Box>
        )}
      </Box>
    )
  })
}
