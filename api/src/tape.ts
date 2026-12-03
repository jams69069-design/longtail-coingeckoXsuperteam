import { cg } from './coingecko.ts'
import { closedCandles, readOhlcvList } from './crypto.ts'
import { paintTape, type Candle } from './rule.ts'

const DAY = 86_400

// Possible later feature. Not on the route.
export const SCALP_TIMEFRAMES = {
  '1m': { frame: 'minute', aggregate: 1, step: 60 },
  '5m': { frame: 'minute', aggregate: 5, step: 300 },
  '15m': { frame: 'minute', aggregate: 15, step: 900 },
} as const

export const TIMEFRAMES = {
  '1d': { step: DAY },
  '1w': { step: 7 * DAY },
  '1M': { step: 30 * DAY },
} as const

export type Timeframe = keyof typeof TIMEFRAMES

type PoolRow = {
  attributes?: { address?: string; name?: string; reserve_in_usd?: string }
  relationships?: { base_token?: { data?: { id?: string } } }
}

const pools = new Map<string, { at: number; address: string; label: string }>()

function bucket(candles: Candle[], keyOf: (t: number) => number) {
  const groups = new Map<number, Candle>()
  for (const candle of candles) {
    const key = keyOf(candle.t)
    const prev = groups.get(key)
    if (!prev) {
      groups.set(key, { t: key, o: candle.o, h: candle.h, l: candle.l, c: candle.c, v: candle.v })
      continue
    }
    prev.h = Math.max(prev.h, candle.h)
    prev.l = Math.min(prev.l, candle.l)
    prev.c = candle.c
    prev.v += candle.v
  }
  return [...groups.values()].sort((a, b) => a.t - b.t)
}

function weekOpen(t: number) {
  const date = new Date(t * 1000)
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  const monday = midnight - ((date.getUTCDay() + 6) % 7) * DAY * 1000
  return Math.floor(monday / 1000)
}

function monthOpen(t: number) {
  const date = new Date(t * 1000)
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000)
}

export function closedWeeks(candles: Candle[], nowMs: number) {
  const now = Math.floor(nowMs / 1000)
  return bucket(candles, weekOpen).filter((candle) => candle.t + 7 * DAY <= now)
}

export function closedMonths(candles: Candle[], nowMs: number) {
  const now = Math.floor(nowMs / 1000)
  return bucket(candles, monthOpen).filter((candle) => {
    const date = new Date(candle.t * 1000)
    const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000
    return next <= now
  })
}

export async function poolForCoin(coinId: string) {
  const hit = pools.get(coinId)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit
  const coin = await cg<{ platforms?: { solana?: string } }>(`/coins/${encodeURIComponent(coinId)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`, 5 * 60_000)
  const listed = coin.platforms?.solana
  const mint = listed || (coinId === 'solana' ? 'So11111111111111111111111111111111111111112' : '')
  if (!mint) throw new Error('This coin has no Solana address.')
  const body = await cg<{ data?: PoolRow[] }>(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools?page=1`, 5 * 60_000)
  const wanted = `solana_${mint}`
  const ranked = (body.data ?? [])
    .map((row) => ({
      address: row.attributes?.address ?? '',
      label: row.attributes?.name || coinId,
      reserve: Number(row.attributes?.reserve_in_usd),
      base: row.relationships?.base_token?.data?.id === wanted,
    }))
    .filter((row) => row.base && row.address && row.reserve > 0)
    .sort((a, b) => b.reserve - a.reserve)
    .slice(0, 4)
  for (const row of ranked) {
    const path = `/onchain/networks/solana/pools/${row.address}/ohlcv/day?aggregate=1&limit=30&currency=usd&token=base`
    const enough = await cg<unknown>(path, 60_000)
      .then((payload) => closedCandles(readOhlcvList(payload), Date.now(), DAY).length >= 20)
      .catch(() => false)
    if (!enough) continue
    const saved = { at: Date.now(), address: row.address, label: row.label }
    pools.set(coinId, saved)
    return saved
  }
  throw new Error('This coin has no Solana pool with a closed tape.')
}

export async function loadTape(input: { pool?: string; coin?: string; tf: Timeframe; label?: string }, now = Date.now()) {
  const spec = TIMEFRAMES[input.tf]
  let address = input.pool ?? ''
  let label = input.label || 'pool'
  if (input.coin) {
    const found = await poolForCoin(input.coin)
    address = found.address
    label = found.label
  }
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) throw new Error('No Solana pool on this name.')
  const limit = input.tf === '1d' ? 240 : 1000
  const path = `/onchain/networks/solana/pools/${address}/ohlcv/day?aggregate=1&limit=${limit}&currency=usd&token=base`
  const daily = closedCandles(readOhlcvList(await cg<unknown>(path, 60_000)), now, DAY)
  const candles = input.tf === '1w' ? closedWeeks(daily, now) : input.tf === '1M' ? closedMonths(daily, now) : daily
  if (candles.length === 0) throw new Error('Not enough closed candles.')
  const painted = paintTape(candles)
  return {
    address,
    label,
    tf: input.tf,
    step: spec.step,
    note: candles.length < 20 ? `${candles.length} closed ${candles.length === 1 ? 'candle' : 'candles'}. A side needs 20.` : 'Solana pool tape. Not the NYSE tape.',
    candles,
    reading: painted.reading,
    paint: painted.paint,
  }
}
