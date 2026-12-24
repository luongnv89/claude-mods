// An account's use as one ring, for the surfaces that draw SVG: a band per limit,
// the first outermost. The drawing is isolated from the page, so it can't use theme
// colors: these keep 3:1 against both light and dark panels.
const STROKE = 5
const GAP = 2
const COLORS = { success: '#268a50', warning: '#b87410', error: '#d9483b', inactive: '#8a8a8a' } as const

export type RingTone = keyof typeof COLORS
/** `percent` is null for a limit with no reading: its band is drawn empty. */
export type Band = { percent: number | null; tone: RingTone }
/** As tall as the three short lines of text beside it. */
export const RING_SIZE = 44

/** Each band starts at the top and goes clockwise; past 100% it is just full. */
export function ringSvg(bands: readonly Band[]): string {
  const middle = RING_SIZE / 2
  const drawn = bands.map(({ percent, tone }, index) => {
    const radius = middle - STROKE / 2 - index * (STROKE + GAP)
    const length = 2 * Math.PI * radius
    const share = Math.min(100, Math.max(0, percent ?? 0)) / 100
    const circle = `cx="${middle}" cy="${middle}" r="${radius}" fill="none" stroke-width="${STROKE}"`
    const arc = share === 0 ? '' : `<circle ${circle} stroke="${COLORS[tone]}" stroke-linecap="round" `
      + `stroke-dasharray="${(share * length).toFixed(1)} ${length.toFixed(1)}" transform="rotate(-90 ${middle} ${middle})"/>`

    return `<circle ${circle} stroke="${COLORS.inactive}" stroke-opacity="0.25"/>${arc}`
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${RING_SIZE}" height="${RING_SIZE}" viewBox="0 0 ${RING_SIZE} ${RING_SIZE}">${drawn.join('')}</svg>`
}
