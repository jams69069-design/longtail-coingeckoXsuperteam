import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { cg, coinGeckoOrigin } from './coingecko.ts'
import { cryptoFile, cryptoLedgerFile, readJson } from './paths.ts'
import {
  poolCopy,
  previousLine,
  readTape,
  type Candle,
  type Factors,
  type Reading,
  type Side,
  type StoredCard,
} from './rule.ts'

// Locked 3 Dec 2026 from CoinGecko onchain pools, one tape each. Not retuned after the first Memo.
export const POOLS = [
  { address: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', label: 'SOL / USDC' },
  { address: 'C8Gr6AUuq9hEdSYJzoEpNcdjpojPZwqG5MtQbeouNNwg', label: 'JUP / SOL' },
  { address: '3nMFwZXwY1s1M5s8vYAHqd4wGs4iSxXE4LRoUMMYqEgF', label: 'SOL / USDT' },
] as const

const HOUR = 3600
const ledgerPath = cryptoLedgerFile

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
  note: string
}

export type CryptoCard = { costBps: 30; lead: number; pools: PoolCard[] }

export const DAY_STEP = 86_400

export function ohlcvPath(address: string) {
  return `/onchain/networks/solana/pools/${address}/ohlcv/day?aggregate=1&limit=240&currency=usd&token=base`
}

export function readOhlcvList(body: unknown): Candle[] {
  if (!body || typeof body !== 'object' || !('data' in body)) throw new Error('OHLCV sin data.')
  const data = body.data
  if (!data || typeof data !== 'object' || !('attributes' in data)) throw new Error('OHLCV sin attributes.')
  const attributes = data.attributes
  const list = attributes && typeof attributes === 'object' && 'ohlcv_list' in attributes ? attributes.ohlcv_list : null
  if (!Array.isArray(list)) throw new Error('OHLCV sin ohlcv_list.')
  const candles: Candle[] = []
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 6) continue
    const [t, o, h, l, c, v] = row.map(Number)
    if (![t, o, h, l, c, v].every(Number.isFinite)) continue
    if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) continue
    candles.push({ t, o, h, l, c, v })
  }
  if (candles.length === 0) throw new Error('OHLCV vacío.')
  return candles
}

export function closedCandles(candles: Candle[], nowMs: number, stepSec = HOUR) {
  const nowSec = Math.floor(nowMs / 1000)
  return candles.filter((candle) => candle.t + stepSec <= nowSec).sort((a, b) => a.t - b.t)
}

function emptyFactors(): Factors {
  return { manipulation: 0, structure: 0, zone: 0, poi: 0, volume: 0 }
}

function leadOf(pools: PoolCard[]) {
  let best = 0
  for (let i = 1; i < pools.length; i += 1) {
    const pool = pools[i]
    if (pool.side == null) continue
    const current = pools[best]
    if (current.side == null || pool.score > current.score) best = i
  }
  return best
}

function remember(cards: StoredCard[], pool: string, reading: Reading) {
  if (reading.side == null || reading.entry == null || reading.level == null || reading.candleTime == null) return cards
  if (cards.some((card) => card.pool === pool && card.at === reading.candleTime)) return cards
  return [...cards, { pool, side: reading.side, entry: reading.entry, at: reading.candleTime, level: reading.level }]
}

export async function buildCryptoCard(now = Date.now()): Promise<CryptoCard> {
  const stored = readJson<StoredCard[]>(ledgerPath) ?? []
  let cards = stored
  const pools: PoolCard[] = []
  for (const pool of POOLS) {
    const path = ohlcvPath(pool.address)
    const ohlcv = `${coinGeckoOrigin()}${path}`
    try {
      const body = await cg<unknown>(path, 0)
      const candles = closedCandles(readOhlcvList(body), now, DAY_STEP)
      if (candles.length === 0) throw new Error('OHLCV sin velas cerradas.')
      const reading = readTape(candles)
      const previous = previousLine(cards, candles, Math.floor(now / 1000), pool.address)
      const copy = poolCopy(pool.label, reading, previous)
      cards = remember(cards, pool.address, reading)
      pools.push({ address: pool.address, label: pool.label, ohlcv, note: 'Solana pool tape. Not the NYSE tape.', ...reading, ...copy })
    } catch (error) {
      const reading: Reading = { side: null, score: 0, factors: emptyFactors(), entry: null, level: null, candleTime: null, costBps: 30 }
      const reason = error instanceof Error ? error.message : 'OHLCV no cargó.'
      pools.push({
        address: pool.address,
        label: pool.label,
        ohlcv,
        note: 'Solana pool tape. Not the NYSE tape.',
        ...reading,
        line: `${pool.label}. The pool tape did not load.`,
        risk: reason,
        previous: 'No expired card yet.',
      })
    }
  }
  if (JSON.stringify(cards) !== JSON.stringify(stored)) {
    mkdirSync(dirname(ledgerPath), { recursive: true })
    writeFileSync(ledgerPath, `${JSON.stringify(cards, null, 2)}\n`)
  }
  return { costBps: 30, lead: leadOf(pools), pools }
}

export async function tapeFor(address: string, label: string, now = Date.now()): Promise<PoolCard> {
  const path = ohlcvPath(address)
  const ohlcv = `${coinGeckoOrigin()}${path}`
  const stored = readJson<StoredCard[]>(ledgerPath) ?? []
  const body = await cg<unknown>(path, 60_000)
  const candles = closedCandles(readOhlcvList(body), now, DAY_STEP)
  if (candles.length === 0) throw new Error('OHLCV sin velas cerradas.')
  const reading = readTape(candles)
  const previous = previousLine(stored, candles, Math.floor(now / 1000), address)
  const copy = poolCopy(label, reading, previous)
  const cards = remember(stored, address, reading)
  if (JSON.stringify(cards) !== JSON.stringify(stored)) {
    mkdirSync(dirname(ledgerPath), { recursive: true })
    writeFileSync(ledgerPath, `${JSON.stringify(cards, null, 2)}\n`)
  }
  return { address, label, ohlcv, note: 'Solana pool tape. Not the NYSE tape.', ...reading, ...copy }
}

export async function writeCryptoCard(day: string, now = Date.now()) {
  const card = await buildCryptoCard(now)
  const path = cryptoFile(day)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(card, null, 2)}\n`)
  return card
}
