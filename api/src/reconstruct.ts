import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

import { cg, coinGeckoOrigin, mapPool } from './coingecko.ts'
import { gapOf } from './gap.ts'
import { loadEnv } from './env.ts'
import type { LedgerRow } from './open.ts'
import { memoFile, readJson, weekendFile, ledgerFile } from './paths.ts'
import { etDate, etInstant, etParts, lastSessionClose, nextSessionOpen } from './session.ts'
import type { SessionAsset } from './types.ts'

type Print = [number, number]

const HOUR = 60 * 60 * 1000

export function boundedPoint(prices: Print[], target: number, side: 'before' | 'after', earliest: number, latest: number) {
  let best: Print | null = null
  for (const point of prices) {
    const [time, value] = point
    if (!Number.isFinite(time) || !Number.isFinite(value) || !(value > 0)) continue
    if (time < earliest || time > latest) continue
    if (side === 'before' && time <= target && (!best || time > best[0])) best = point
    if (side === 'after' && time >= target && (!best || time < best[0])) best = point
  }
  return best
}

export function reconstructWeek(prices: Print[], closeAt: number, mondayOpen: number) {
  const close = boundedPoint(prices, closeAt, 'before', closeAt - 30 * HOUR, closeAt)
  const weekend = boundedPoint(prices, mondayOpen, 'before', closeAt + 1, mondayOpen - 1)
  const monday = boundedPoint(prices, mondayOpen, 'after', mondayOpen, mondayOpen + 30 * HOUR)
  if (!close || !weekend || !monday) return null
  return {
    sessionClose: close[1],
    weekendImplied: weekend[1],
    mondayOpen: monday[1],
    check: (100 * (monday[1] - weekend[1])) / weekend[1],
  }
}

export function completedFridays(fromMs: number, now: number) {
  const weeks: { day: string; closeAt: number; mondayOpen: number }[] = []
  let cursor = fromMs
  const seen = new Set<string>()
  for (let i = 0; i < 140 && cursor <= now; i += 1) {
    const parts = etParts(cursor)
    if (parts.weekday === 'Sat') {
      const closeAt = lastSessionClose(etInstant(Number(parts.year), Number(parts.month), Number(parts.day), 12, 0))
      const day = etDate(closeAt)
      const mondayOpen = nextSessionOpen(closeAt)
      if (!seen.has(day) && mondayOpen <= now) {
        seen.add(day)
        weeks.push({ day, closeAt, mondayOpen })
      }
    }
    cursor = etInstant(Number(parts.year), Number(parts.month), Number(parts.day), 12, 0) + 26 * HOUR
  }
  return weeks
}

type Market = { id: string; symbol: string; name: string; asset_type: string; image?: string | null }

const kinds: Record<string, SessionAsset['kind']> = {
  stock: 'Stock',
  etf: 'ETF',
  commodity: 'Commodity',
}

function assetOf(market: Market, closeAt: number, sessionClose: number, weekendImplied: number, spark: number[]): SessionAsset {
  const origin = coinGeckoOrigin()
  return {
    id: market.id,
    ticker: market.symbol.toUpperCase(),
    name: market.name,
    kind: kinds[market.asset_type] ?? 'Stock',
    solanaMint: null,
    sessionClose,
    closeAt: new Date(closeAt).toISOString(),
    priceNow: weekendImplied,
    gap: gapOf(weekendImplied, sessionClose),
    pool: { address: null, reserveUsd: null, reserveAtClose: null, liquidityRatio: null },
    trades: { offHours: null, session: null, partial: true },
    issuers: [],
    paritySpan: null,
    spark,
    image: typeof market.image === 'string' && market.image.startsWith('https://') ? market.image : null,
    coinId: null,
    tape: null,
    api: {
      chart: `${origin}/rwas/${market.id}/market_chart?days=90&interval=hourly`,
      pools: null,
      trades: null,
    },
  }
}

function isDirectRun() {
  const entry = process.argv[1]
  return Boolean(entry) && import.meta.url === pathToFileURL(entry).href
}

export async function main() {
  loadEnv()
  const now = Date.now()
  const markets = await cg<Market[]>('/rwas/markets?order=volume_desc&per_page=30&page=1&sparkline=false', 0)
  const charts = await mapPool(markets, 3, async (market) => {
    const chart = await cg<{ tokenized_prices?: Print[] }>(`/rwas/${market.id}/market_chart?days=90&interval=hourly`, 0).catch(() => null)
    return { market, prices: chart?.tokenized_prices ?? [] }
  })
  const byDay = new Map<string, { closeAt: number; mondayOpen: number; assets: SessionAsset[]; rows: LedgerRow[] }>()
  for (const { market, prices } of charts) {
    if (prices.length < 2) continue
    const weeks = completedFridays(prices[0]![0], now)
    for (const week of weeks) {
      if (readJson<{ signature?: string }>(memoFile(week.day))?.signature) continue
      const print = reconstructWeek(prices, week.closeAt, week.mondayOpen)
      if (!print) continue
      const bucket = byDay.get(week.day) ?? { closeAt: week.closeAt, mondayOpen: week.mondayOpen, assets: [], rows: [] }
      const spark = prices
        .filter((point) => point[0] >= week.closeAt - 5 * 24 * HOUR && point[0] <= week.mondayOpen + HOUR)
        .map((point) => point[1])
        .slice(-36)
      bucket.assets.push(assetOf(market, week.closeAt, print.sessionClose, print.weekendImplied, spark))
      bucket.rows.push({
        friday: week.day,
        id: market.id,
        anchored: false,
        weekendImplied: print.weekendImplied,
        mondayOpen: print.mondayOpen,
        check: print.check,
      })
      byDay.set(week.day, bucket)
    }
  }
  const ledger: LedgerRow[] = []
  for (const [day, bucket] of [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (bucket.assets.length < 3) continue
    const path = weekendFile(day)
    const body = {
      reconstructed: true,
      source: 'coingecko' as const,
      frozenAt: null,
      session: 'weekend' as const,
      closeAt: new Date(bucket.closeAt).toISOString(),
      nextOpenAt: new Date(bucket.mondayOpen).toISOString(),
      note: 'Reconstructed from the hourly chart. weekendImplied is the last print before Monday 09:30 ET. No Memo. Reserve and trades stay empty.',
      assets: bucket.assets,
    }
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`)
    ledger.push(...bucket.rows.filter((row) => bucket.assets.some((asset) => asset.id === row.id)))
    console.log(`${day} ${bucket.assets.length}`)
  }
  const kept = (readJson<LedgerRow[]>(ledgerFile) ?? []).filter((row) => row.anchored)
  mkdirSync(dirname(ledgerFile), { recursive: true })
  writeFileSync(ledgerFile, `${JSON.stringify([...kept, ...ledger], null, 2)}\n`)
  console.log(ledgerFile)
}

if (isDirectRun()) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
