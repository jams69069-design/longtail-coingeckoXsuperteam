import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { tapeFor } from './crypto.ts'
import { cg, coinGeckoOrigin, mapPool } from './coingecko.ts'
import { gapOf, readIssuers, readSessionClose, solanaCoin, solanaMint, type Chart, type CoinRow, type TokenRow } from './gap.ts'
import { fetchPools, fetchTrades, liquidityRatio, readPool, readTrades, tradesComplete, PoolShapeError } from './onchain.ts'
import { captureFile, samplesDir } from './paths.ts'
import { deskSession, etDate, lastSessionClose, nextSessionOpen } from './session.ts'
import type { Desk, SessionAsset } from './types.ts'

const TABLE_LIMIT = 8

export type Market = {
  id: string
  symbol: string
  name: string
  asset_type: string
  image?: string | null
  tokenized_market_data?: { current_price?: number | null } | null
}

export type RawAsset = {
  chart: Chart
  detail: { tokens?: TokenRow[] }
  pools: unknown
  trades: unknown
  tradesSample: unknown
  coins: CoinRow[]
}

export type Snapshot = {
  capturedAt: string
  closeAt: string
  markets: Market[]
  assets: Record<string, RawAsset>
}

const kindOf: Record<string, SessionAsset['kind']> = {
  stock: 'Stock',
  etf: 'ETF',
  commodity: 'Commodity',
}

function priceOf(market: Market) {
  const price = market.tokenized_market_data?.current_price
  return typeof price === 'number' && Number.isFinite(price) ? price : null
}

export function assembleAsset(
  market: Market,
  raw: RawAsset,
  closeAtMs: number,
  reserveAtClose: number | null,
  chartForClose: Chart,
): SessionAsset | null {
  const kind = kindOf[market.asset_type]
  const mint = solanaMint(raw.detail.tokens ?? [])
  if (!kind || !mint) return null
  const pool = readPool(raw.pools)
  if ('stop' in pool) {
    mkdirSync(samplesDir, { recursive: true })
    writeFileSync(join(samplesDir, 'token-pools.json'), `${JSON.stringify(raw.pools, null, 2)}\n`)
    throw new PoolShapeError()
  }
  const priceNow = priceOf(market)
  const sessionClose = readSessionClose(chartForClose.tokenized_prices ?? [], closeAtMs)
  const { issuers, paritySpan } = readIssuers(raw.detail.tokens ?? [], raw.coins, priceNow)
  const origin = coinGeckoOrigin()
  const chartPath = `/rwas/${market.id}/market_chart?days=8&interval=hourly`
  return {
    id: market.id,
    ticker: market.symbol.toUpperCase(),
    name: market.name,
    kind,
    solanaMint: mint,
    sessionClose,
    closeAt: new Date(closeAtMs).toISOString(),
    priceNow,
    gap: gapOf(priceNow, sessionClose),
    pool: {
      address: pool.address,
      reserveUsd: pool.reserveUsd,
      reserveAtClose,
      liquidityRatio: liquidityRatio(pool.reserveUsd, reserveAtClose),
    },
    trades: readTrades(raw.trades, closeAtMs, tradesComplete(raw.trades)),
    issuers,
    paritySpan,
    spark: (raw.chart.tokenized_prices ?? [])
      .map((point) => point[1])
      .filter((value) => Number.isFinite(value))
      .slice(-36),
    image: typeof market.image === 'string' && market.image.startsWith('https://') ? market.image : null,
    coinId: solanaCoin(raw.detail.tokens ?? []),
    tape: null,
    api: {
      chart: `${origin}${chartPath}`,
      pools: `${origin}/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools`,
      trades: `${origin}/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/trades?trading_period=7d&per_page=300`,
    },
  }
}

export function reserveFrom(raw: RawAsset | undefined) {
  if (!raw) return null
  const pool = readPool(raw.pools)
  if ('stop' in pool) throw new PoolShapeError()
  return pool.reserveUsd
}

async function coinsFor(tokens: TokenRow[]) {
  const ids = tokens.map((token) => token.id).filter(Boolean)
  if (ids.length === 0) return []
  return cg<CoinRow[]>(
    `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(ids.join(','))}&per_page=250&precision=full`,
    90_000,
  ).catch(() => [] as CoinRow[])
}

export async function fetchSnapshot(now = Date.now(), ids?: string[]): Promise<Snapshot> {
  const closeAtMs = lastSessionClose(now)
  const wanted = ids?.filter(Boolean).slice(0, 16) ?? []
  const perPage = wanted.length > 0 ? 50 : 20
  const pages = wanted.length > 0 ? [1, 2] : [1]
  const markets: Market[] = []
  for (const page of pages) {
    const batch = await cg<Market[]>(`/rwas/markets?order=volume_desc&per_page=${perPage}&page=${page}&sparkline=false`, 60_000)
    markets.push(...batch)
    if (batch.length < perPage) break
  }
  const queue = wanted.length > 0 ? markets.filter((market) => wanted.includes(market.id)) : markets
  const picked: { market: Market; detail: { tokens?: TokenRow[] } }[] = []
  for (const market of queue) {
    if (wanted.length === 0 && picked.length >= TABLE_LIMIT) break
    const detail = await cg<{ tokens?: TokenRow[] }>(`/rwas/${market.id}?tokens=true`, 5 * 60_000).catch(() => ({ tokens: [] }))
    if (!solanaMint(detail.tokens ?? [])) continue
    picked.push({ market, detail })
  }
  const rows = await mapPool(picked, 4, async ({ market, detail }) => {
    const mint = solanaMint(detail.tokens ?? []) as string
    const chartPath = `/rwas/${market.id}/market_chart?days=8&interval=hourly`
    const [chart, pools, trades, coins] = await Promise.all([
      cg<Chart>(chartPath, 5 * 60_000).catch(() => ({}) as Chart),
      fetchPools(mint).catch(() => null),
      fetchTrades(mint).catch(() => ({ saved: { data: [] }, sample: { data: [], meta: { next_cursor: null } } })),
      coinsFor(detail.tokens ?? []),
    ])
    const raw: RawAsset = { chart, detail, pools, trades: trades.saved, tradesSample: trades.sample, coins }
    return [market.id, raw] as const
  })
  return {
    capturedAt: new Date(now).toISOString(),
    closeAt: new Date(closeAtMs).toISOString(),
    markets: wanted.length > 0 ? queue : markets,
    assets: Object.fromEntries(rows),
  }
}

export function readSnapshot(path: string): Snapshot | null {
  if (!existsSync(path)) return null
  return JSON.parse(readFileSync(path, 'utf8')) as Snapshot
}

export function fridayCapturePath(now = Date.now()) {
  return captureFile(etDate(lastSessionClose(now)))
}

function assetsFrom(snap: Snapshot, closeAtMs: number, reserveAt: (id: string) => number | null, chartOf: (id: string, raw: RawAsset) => Chart) {
  const assets: SessionAsset[] = []
  for (const market of snap.markets) {
    const raw = snap.assets[market.id]
    if (!raw) continue
    const asset = assembleAsset(market, raw, closeAtMs, reserveAt(market.id), chartOf(market.id, raw))
    if (asset) assets.push(asset)
  }
  assets.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return assets
}

export async function buildDesk(now = Date.now(), ids?: string[]): Promise<Desk> {
  const closeAtMs = lastSessionClose(now)
  const snap = await fetchSnapshot(now, ids)
  const friday = readSnapshot(fridayCapturePath(now))
  const priced = assetsFrom(
    snap,
    closeAtMs,
    (id) => reserveFrom(friday?.assets[id]),
    (_id, raw) => raw.chart,
  )
  const assets = await mapPool(priced, 3, async (asset) => {
    if (!asset.pool.address) return asset
    try {
      const tape = await tapeFor(asset.pool.address, `${asset.ticker} pool`, now)
      return { ...asset, tape }
    } catch {
      return asset
    }
  })
  return {
    source: 'coingecko',
    fetchedAt: new Date(now).toISOString(),
    session: deskSession(now),
    closeAt: new Date(closeAtMs).toISOString(),
    nextOpenAt: new Date(nextSessionOpen(now)).toISOString(),
    assets,
  }
}

export function assetsForFreeze(friday: Snapshot, sunday: Snapshot) {
  const closeAtMs = Date.parse(friday.closeAt)
  return assetsFrom(
    sunday,
    closeAtMs,
    (id) => reserveFrom(friday.assets[id]),
    (id) => friday.assets[id]?.chart ?? {},
  )
}

const deskCache = new Map<string, { until: number; desk: Desk | null; pending: Promise<Desk> | null }>()

export function loadDesk(ids: string[] = []) {
  const key = [...ids].sort().join(',')
  const slot = deskCache.get(key) ?? { until: 0, desk: null as Desk | null, pending: null }
  deskCache.set(key, slot)
  if (slot.desk && Date.now() < slot.until) return Promise.resolve(slot.desk)
  if (!slot.pending) {
    slot.pending = buildDesk(Date.now(), ids)
      .then((desk) => {
        slot.desk = desk
        slot.until = Date.now() + 60_000
        slot.pending = null
        return desk
      })
      .catch((error: unknown) => {
        slot.pending = null
        throw error
      })
  }
  return slot.pending ?? Promise.reject(new Error('desk'))
}
