// Response shapes of api-rs (GET /screener, /tape, /weekend). Mirrors web/src/lib/api.ts, crypto.ts and data.ts.

export type Side = 'long' | 'short'

export type Factors = {
  manipulation: number
  structure: number
  zone: number
  poi: number
  volume: number
}

export type ConvictionSummary = {
  score: number
  side: Side | null
  label: string
  tapeComponent: number
  contextComponent: number
  sentimentComponent: number
}

export type Universe = 'all' | 'rwa' | 'solana' | 'majors'

export type RowSource = 'coingecko-onchain' | 'coingecko-spot' | 'unavailable'

export type ScreenerRow = {
  id: string
  ticker: string
  name: string
  assetType: 'RWA' | 'Solana' | 'Major'
  universe: Exclude<Universe, 'all'>
  kind: 'Stock' | 'ETF' | 'Commodity' | 'Crypto'
  image: string | null
  coinId: string | null
  poolAddress: string | null
  source: RowSource
  price: number | null
  gapOrChangePct: number | null
  gapPct: number | null
  change24h: number | null
  side: Side | null
  verdict: 'Long' | 'Short' | 'Wait'
  convictionLabel: string
  tapeScore: number
  convictionScore: number
  conviction: ConvictionSummary
  factors: Factors
  entry: number | null
  level: number | null
  liquidityUsd: number | null
  volume24h: number | null
  marketCap: number | null
  risk: string
}

export type ScreenerResponse = {
  source: string
  universe: Universe
  fetchedAt: string
  partial: boolean
  summary: {
    topSetup: ScreenerRow | null
    largestRwaDislocation: ScreenerRow | null
    topSolanaMover: ScreenerRow | null
  }
  rows: ScreenerRow[]
}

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
  source: 'coingecko-onchain' | 'coingecko-spot'
  tf: '1d' | '1w' | '1M'
  step: number
  note: string
  candles: { t: number; o: number; h: number; l: number; c: number; v: number }[]
  reading: TapeReading
}

export type SessionAsset = {
  id: string
  ticker: string
  name: string
  kind: 'Stock' | 'ETF' | 'Commodity'
  solanaMint: string | null
  sessionClose: number | null
  closeAt: string | null
  priceNow: number | null
  gap: number | null
  pool?: {
    address: string | null
    reserveUsd: number | null
    reserveAtClose: number | null
    liquidityRatio: number | null
  }
  trades?: {
    offHours: number | null
    session: number | null
    partial: boolean
  }
  issuers?: { name: string; price: number; parity: number }[]
  paritySpan: number | null
  image: string | null
  coinId?: string | null
}

/** `GET /weekend?ids=`: the live session desk (or the signed weekend file, which carries the same assets). */
export type SessionDeskResponse = {
  source: string
  fetchedAt: string
  closeAt?: string | null
  assets?: SessionAsset[]
}
