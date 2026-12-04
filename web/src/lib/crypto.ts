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
