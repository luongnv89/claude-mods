// A limit's use as a ring, for the surfaces that draw SVG. The drawing is
// isolated from the page, so it can't use theme colors: these read on light and dark.
// As tall as the two short lines of text beside it.
const SIZE = 28
const STROKE = 4
const RADIUS = (SIZE - STROKE) / 2
const LENGTH = 2 * Math.PI * RADIUS
const COLORS = { success: '#2f9e5f', warning: '#d08a1d', error: '#d9483b', inactive: '#8a8a8a' } as const

export type RingTone = keyof typeof COLORS
export const RING_SIZE = SIZE

/** The arc starts at the top and goes clockwise; past 100% it is just full. */
export function ringSvg(percent: number, tone: RingTone): string {
  const share = Math.min(100, Math.max(0, percent)) / 100
  const circle = `cx="${SIZE / 2}" cy="${SIZE / 2}" r="${RADIUS}" fill="none" stroke-width="${STROKE}"`
  const arc = share === 0 ? '' : `<circle ${circle} stroke="${COLORS[tone]}" stroke-linecap="round" `
    + `stroke-dasharray="${(share * LENGTH).toFixed(1)} ${LENGTH.toFixed(1)}" transform="rotate(-90 ${SIZE / 2} ${SIZE / 2})"/>`

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">`
    + `<circle ${circle} stroke="${COLORS.inactive}" stroke-opacity="0.25"/>${arc}</svg>`
}
