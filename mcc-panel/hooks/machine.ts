// This machine's load, from the programs macOS and Linux ship with.

/** `df -kP`: what is not free, of the whole. */
export function parseDf(text: string): number | null {
  const fields = text.trim().split('\n').at(-1)?.split(/\s+/) ?? []
  const total = Number(fields[1])
  const free = Number(fields[3])

  return total > 0 && free >= 0 ? 100 * (1 - free / total) : null
}

/** `vm_stat`: app memory, wired and compressed, as Activity Monitor counts "Memory Used". */
export function parseVmStat(text: string, totalBytes: number): number | null {
  const page = Number(/page size of (\d+) bytes/.exec(text)?.[1])
  const pages = (name: string) => Number(new RegExp(`^"?${name}"?:\\s+(\\d+)`, 'm').exec(text)?.[1])
  const used = pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')
  const percent = (100 * used * page) / totalBytes

  return Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : null
}

/** `top -l 2`: the second sample, since the first is the average since the start. */
export function parseTop(text: string): number | null {
  const idle = [...text.matchAll(/CPU usage:.*?([\d.]+)% idle/g)].at(-1)?.[1]

  return idle === undefined ? null : 100 - Number(idle)
}

export function parseMeminfo(text: string): number | null {
  const kb = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, 'm').exec(text)?.[1])
  const percent = 100 * (1 - kb('MemAvailable') / kb('MemTotal'))

  return Number.isFinite(percent) ? percent : null
}

export type CpuTimes = { idle: number; total: number }

/** /proc/stat's first line: time idle (waiting for a disk included) and in all. */
export function parseProcStat(text: string): CpuTimes | null {
  const times = /^cpu +(.+)$/m.exec(text)?.[1]?.trim().split(/\s+/).slice(0, 8).map(Number)
  if (!times || times.length < 5 || times.some(Number.isNaN)) return null

  return { idle: (times[3] ?? 0) + (times[4] ?? 0), total: times.reduce((sum, one) => sum + one, 0) }
}

export const cpuBetween = (before: CpuTimes | null, after: CpuTimes | null) =>
  before && after && after.total > before.total
    ? 100 * (1 - (after.idle - before.idle) / (after.total - before.total))
    : null
