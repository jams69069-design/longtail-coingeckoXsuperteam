import type { PoolCard } from './crypto.ts'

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
  pool: {
    address: string | null
    reserveUsd: number | null
    reserveAtClose: number | null
    liquidityRatio: number | null
  }
  trades: {
    offHours: number | null
    session: number | null
    partial: boolean
  }
  issuers: { name: string; price: number; parity: number }[]
  paritySpan: number | null
  spark: number[]
  image: string | null
  coinId: string | null
  tape: PoolCard | null
  api: { chart: string; pools: string | null; trades: string | null }
}

export type Desk = {
  source: 'coingecko'
  fetchedAt: string
  session: 'open' | 'closed' | 'weekend'
  closeAt: string | null
  nextOpenAt: string | null
  assets: SessionAsset[]
}
