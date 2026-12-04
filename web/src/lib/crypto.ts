export type Factors = {
  manipulation: number
  structure: number
  zone: number
  poi: number
  volume: number
}

export type Side = 'long' | 'short'

export type PoolCard = {
  address: string
  label: string
  side: Side | null
  score: number
  factors: Factors
  line: string
  risk: string
  previous: string
  ohlcv: string
  entry: number | null
  level: number | null
  candleTime: number | null
  note?: string
}

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number }
export type Mark = { t: number; kind: string; side: Side; price: number; score: number | null }
export type PaintBox = { t: number; kind: 'ob' | 'fvg'; side: Side; top: number; bottom: number }
export type ShadowPoint = { bars: number; price: number; up: number; down: number }

export type TapeReading = {
  side: Side | null
  score: number
  factors: Factors
  line: string
  risk: string
  entry: number | null
  level: number | null
  candleTime: number | null
}

export type TapeBody = {
  address: string
  label: string
  source?: 'coingecko-onchain' | 'coingecko-spot'
  tf: '1d' | '1w' | '1M'
  step: number
  note: string
  candles: Candle[]
  reading: TapeReading
  paint: {
    marks: Mark[]
    boxes: PaintBox[]
    band: { high: number; low: number; eq: number } | null
    shadow: { label: string; points: ShadowPoint[]; note: string }
  }
}

const FACTOR_MAX: [keyof Factors, string, number][] = [
  ['manipulation', 'Manipulation', 25],
  ['structure', 'Structure', 25],
  ['zone', 'Zone', 20],
  ['poi', 'POI', 15],
  ['volume', 'Volume', 15],
]

export function topDriver(factors: Factors | null | undefined): string {
  if (!factors) return 'None'
  let bestLabel = 'Manipulation'
  let bestRatio = -1
  let bestScore = 0
  let bestCap = 25
  for (const [key, label, cap] of FACTOR_MAX) {
    const val = factors[key] ?? 0
    const ratio = val / cap
    if (ratio > bestRatio) {
      bestRatio = ratio
      bestLabel = label
      bestScore = val
      bestCap = cap
    }
  }
  return `${bestLabel} (${bestScore}/${bestCap})`
}
