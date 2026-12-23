/**
 * Chart palette and helpers shared by every report visualisation.
 *
 * Colours are the validated default categorical slots (light surface #fff):
 * the 6-slot set passes the adjacent CVD/normal-vision checks (stacks, bars),
 * and the first 3 slots pass all-pairs (maps, scatter). Slots 2–5 are below
 * 3:1 contrast on white, so every chart using them ships visible labels and a
 * table view. Colour always follows the entity (a fixed name → slot map),
 * never its rank.
 */

export const INK = {
  primary: '#191919',
  secondary: '#666666',
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  surface: '#ffffff',
  muted: '#c9ced6', // de-emphasis grey for context marks
} as const

export const SLOT = {
  blue: '#257de0',
  orange: '#f47230',
  aqua: '#00b894',
  yellow: '#f2a600',
  magenta: '#ee7fac',
  green: '#008a17',
} as const

/** Fixed colour per admixture source, in the validated slot order. */
const SOURCE_ORDER = ['EEF', 'Steppe', 'WHG', 'Iran_N', 'EHG', 'Levant_N'] as const
const SOURCE_SLOTS = [SLOT.blue, SLOT.orange, SLOT.aqua, SLOT.yellow, SLOT.magenta, SLOT.green]

export function sourceColor(source: string): string {
  const i = SOURCE_ORDER.indexOf(source as (typeof SOURCE_ORDER)[number])
  return i >= 0 ? SOURCE_SLOTS[i] : INK.muted
}

/** Ink for a label printed inside a coloured fill (white, except on yellow). */
export function inkOn(fill: string): string {
  return fill === SLOT.yellow ? '#0b0b0b' : '#ffffff'
}

/** Friendly names and era context for the reference populations. */
export const SOURCE_INFO: Record<string, { name: string; era: string; blurb: string }> = {
  EEF: {
    name: 'Early European Farmers',
    era: '~7,000–5,000 BCE',
    blurb:
      'Farmers who spread from Anatolia into Europe, bringing agriculture. They are the largest ancestral component in most Europeans today.',
  },
  Steppe: {
    name: 'Steppe Pastoralists',
    era: '~3,300–2,500 BCE',
    blurb:
      'Bronze Age herders from the Pontic–Caspian steppe (Yamnaya and related peoples) whose expansion reshaped Europe’s gene pool.',
  },
  WHG: {
    name: 'Western Hunter-Gatherers',
    era: 'before ~6,000 BCE',
    blurb:
      'Mesolithic foragers of western and central Europe, descendants of people who resettled the continent after the last Ice Age.',
  },
  EHG: {
    name: 'Eastern Hunter-Gatherers',
    era: 'before ~5,000 BCE',
    blurb:
      'Foragers of eastern Europe and the Volga region, related to both Western Hunter-Gatherers and Ancient North Eurasians.',
  },
  Iran_N: {
    name: 'Iranian Neolithic / Caucasus',
    era: '~8,000–6,000 BCE',
    blurb:
      'Early farmers and hunter-gatherers of the Zagros and Caucasus. This ancestry later flowed into the steppe and South Asia.',
  },
  Levant_N: {
    name: 'Levantine Neolithic',
    era: '~8,500–6,000 BCE',
    blurb:
      'Some of the world’s first farmers, from the Levant. Their ancestry is strongest today in the Middle East and North Africa.',
  },
}

export const sourceName = (s: string) => SOURCE_INFO[s]?.name ?? s

/** Calendar year (negative = BCE) from years before present (1950). */
export const yearFromBp = (bp: number) => 1950 - bp

export function formatYear(year: number): string {
  const y = Math.round(Math.abs(year))
  return `${y.toLocaleString()} ${year < 0 ? 'BCE' : 'CE'}`
}

/** Parse the pipeline's "983 CE" / "2,500 BCE" display strings. */
export function parseDisplayYear(s: string | null | undefined): number | null {
  const m = /^\s*([\d,]+)\s*(BCE|CE)\s*$/i.exec(s ?? '')
  if (!m) return null
  const n = Number(m[1].replace(/,/g, ''))
  return m[2].toUpperCase() === 'BCE' ? -n : n
}

/** Archaeological periods used by the map's era filter (Europe-centric, approximate). */
export const ERAS = [
  { id: 'all', label: 'All periods', from: -Infinity, to: Infinity },
  { id: 'hg', label: 'Hunter-gatherers', from: -Infinity, to: -6000 },
  { id: 'neo', label: 'Neolithic', from: -6000, to: -3000 },
  { id: 'bronze', label: 'Bronze Age', from: -3000, to: -800 },
  { id: 'iron', label: 'Iron Age & Roman', from: -800, to: 500 },
  { id: 'medieval', label: 'Medieval & later', from: 500, to: Infinity },
] as const

export type EraId = (typeof ERAS)[number]['id']

export function inEra(year: number | null, era: EraId): boolean {
  if (era === 'all') return true
  if (year == null) return false
  const e = ERAS.find((x) => x.id === era)!
  return year >= e.from && year < e.to
}

/** Human-readable population name: "England_MBA" → "England MBA". */
export const prettyPopulation = (p: string) => p.replace(/_/g, ' ').replace(/-o/g, ' (outlier) ').trim()

export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`
