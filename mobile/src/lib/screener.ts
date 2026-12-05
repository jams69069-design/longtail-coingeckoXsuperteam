// Pure view logic for the screener (M2) and the asset detail (M3). No React, no network.

import { EMPTY, reserveUsd, signed, usd } from './format.ts'
import type { Factors, RowSource, ScreenerRow, Universe } from './api-types.ts'

export type Badge = 'LONG' | 'SHORT' | 'WAIT'

export function badgeOf(row: Pick<ScreenerRow, 'verdict'>): Badge {
  if (row.verdict === 'Long') return 'LONG'
  if (row.verdict === 'Short') return 'SHORT'
  return 'WAIT'
}

/** No tape means no reading: the score is not a real 0, so it renders as EMPTY. */
export function hasReading(row: Pick<ScreenerRow, 'source'>): boolean {
  return row.source !== 'unavailable'
}

export function convictionText(row: Pick<ScreenerRow, 'source' | 'convictionScore' | 'convictionLabel'>): string {
  if (!hasReading(row) || !Number.isFinite(row.convictionScore)) return EMPTY
  return row.convictionLabel ? `${row.convictionScore} · ${row.convictionLabel}` : String(row.convictionScore)
}

export type Move = { label: string; value: string; direction: 'up' | 'down' | 'flat' | 'none' }

const direction = (n: number | null): Move['direction'] =>
  n == null || !Number.isFinite(n) ? 'none' : n > 0 ? 'up' : n < 0 ? 'down' : 'flat'

/** RWA rows show the gap vs the NYSE close; crypto rows show the 24h change. Missing stays EMPTY. */
export function moveOf(row: Pick<ScreenerRow, 'universe' | 'gapPct' | 'change24h'>): Move {
  if (row.universe === 'rwa') {
    return { label: 'Gap vs NYSE close', value: signed(row.gapPct), direction: direction(row.gapPct) }
  }
  return { label: '24h change', value: signed(row.change24h), direction: direction(row.change24h) }
}

/** RWA prices are the tokenized print on Solana, a proxy for the stock, not the official quote. */
export function priceLabel(row: Pick<ScreenerRow, 'universe'>): string {
  return row.universe === 'rwa' ? 'Tokenized price on Solana (proxy)' : 'Price'
}

export function priceText(row: Pick<ScreenerRow, 'price'>): string {
  return usd(row.price)
}

export function liquidityText(row: Pick<ScreenerRow, 'liquidityUsd'>): string {
  return reserveUsd(row.liquidityUsd)
}

export function sourceLabel(source: RowSource | 'coingecko-onchain' | 'coingecko-spot'): string {
  if (source === 'coingecko-onchain') return 'Solana DEX pool (on-chain)'
  if (source === 'coingecko-spot') return 'CoinGecko global spot OHLC (proxy, not a Solana pool)'
  return 'No tape available'
}

export function filterRows(rows: ScreenerRow[], universe: Universe): ScreenerRow[] {
  return universe === 'all' ? rows : rows.filter((row) => row.universe === universe)
}

export function badgeCounts(rows: ScreenerRow[]): Record<Badge, number> {
  const out: Record<Badge, number> = { LONG: 0, SHORT: 0, WAIT: 0 }
  for (const row of rows) out[badgeOf(row)] += 1
  return out
}

/** `GET /tape` path for the daily read, or null when the row has neither a pool nor a coin id. */
export function tapePath(row: Pick<ScreenerRow, 'poolAddress' | 'coinId' | 'ticker'>): string | null {
  const label = encodeURIComponent(row.ticker)
  if (row.poolAddress) return `/tape?tf=1d&pool=${encodeURIComponent(row.poolAddress)}&label=${label}`
  if (row.coinId) return `/tape?tf=1d&coin=${encodeURIComponent(row.coinId)}&label=${label}`
  return null
}

const FACTOR_MAX: [keyof Factors, string, number][] = [
  ['manipulation', 'Manipulation', 25],
  ['structure', 'Structure', 25],
  ['zone', 'Zone', 20],
  ['poi', 'POI', 15],
  ['volume', 'Volume', 15],
]

export type FactorLine = { key: keyof Factors; label: string; value: number; max: number }

export function factorLines(factors: Factors | null | undefined): FactorLine[] {
  if (!factors) return []
  return FACTOR_MAX.map(([key, label, max]) => ({ key, label, value: factors[key] ?? 0, max }))
}

/** Ported from web/src/lib/crypto.ts. */
export function topDriver(factors: Factors | null | undefined): string {
  if (!factors) return 'None'
  let best = FACTOR_MAX[0]
  let bestRatio = -1
  for (const entry of FACTOR_MAX) {
    const ratio = (factors[entry[0]] ?? 0) / entry[2]
    if (ratio > bestRatio) {
      bestRatio = ratio
      best = entry
    }
  }
  return `${best[1]} (${factors[best[0]] ?? 0}/${best[2]})`
}

export function tradesText(
  trades: { offHours: number | null; session: number | null; partial: boolean } | null | undefined,
): string {
  if (!trades || trades.partial || trades.offHours == null || trades.session == null) return EMPTY
  return `${trades.offHours} off-hours / ${trades.session} in session`
}

/** `liquidityRatio` is reserve now / reserve at the NYSE close; shown as a percent change. */
export function liquidityChangeText(ratio: number | null | undefined): string {
  if (ratio == null || !Number.isFinite(ratio) || ratio <= 0) return EMPTY
  return signed((ratio - 1) * 100)
}
