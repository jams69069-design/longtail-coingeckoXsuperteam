export type Factors = {
  manipulation: number
  structure: number
  zone: number
  poi: number
  volume: number
}

export type PoolCard = {
  address: string
  label: string
  side: 'long' | 'short' | null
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

export type CryptoCard = {
  costBps: 30
  lead: number
  pools: PoolCard[]
  missing?: string
}

export const FACTORS: { key: keyof Factors; label: string; cap: number }[] = [
  { key: 'manipulation', label: 'Manipulation', cap: 25 },
  { key: 'structure', label: 'Structure', cap: 25 },
  { key: 'zone', label: 'Zone', cap: 20 },
  { key: 'poi', label: 'POI', cap: 15 },
  { key: 'volume', label: 'Volume', cap: 15 },
]
