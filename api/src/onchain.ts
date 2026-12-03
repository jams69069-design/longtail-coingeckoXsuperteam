import { cg } from './coingecko.ts'
import { inRegularSession, nextSessionOpen, sessionOpen } from './session.ts'

export class PoolShapeError extends Error {
  constructor() {
    super('La respuesta de pools no trae attributes.reserve_in_usd y attributes.address.')
    this.name = 'PoolShapeError'
  }
}

type PoolHit = { address: string | null; reserveUsd: number | null }

// Trades pages use meta.next_cursor, passed back as the cursor query. Noted in the run notes before use.
const TRADE_PAGE_CAP = 10

export function readPool(body: unknown): PoolHit | { stop: true } {
  if (body == null) return { address: null, reserveUsd: null }
  if (typeof body !== 'object' || !('data' in body) || !Array.isArray(body.data)) return { stop: true }
  if (body.data.length === 0) return { address: null, reserveUsd: null }
  let best: { address: string; reserveUsd: number } | null = null
  let saw = false
  for (const row of body.data) {
    if (!row || typeof row !== 'object' || !('attributes' in row)) continue
    const attributes = row.attributes
    if (!attributes || typeof attributes !== 'object') continue
    if (!('reserve_in_usd' in attributes) || !('address' in attributes)) continue
    saw = true
    const reserve = Number(attributes.reserve_in_usd)
    const address = typeof attributes.address === 'string' ? attributes.address : null
    if (!address || !Number.isFinite(reserve)) continue
    if (!best || reserve > best.reserveUsd) best = { address, reserveUsd: reserve }
  }
  if (!saw) return { stop: true }
  return best ?? { address: null, reserveUsd: null }
}

export function liquidityRatio(reserveUsd: number | null, reserveAtClose: number | null) {
  if (reserveUsd == null || reserveAtClose == null) return null
  if (!(reserveUsd > 0) || !(reserveAtClose > 0)) return null
  return reserveUsd / reserveAtClose
}

function tradeTime(row: unknown) {
  if (!row || typeof row !== 'object') return null
  const attributes = 'attributes' in row && row.attributes && typeof row.attributes === 'object' ? row.attributes : null
  const raw =
    (attributes && 'block_timestamp' in attributes && attributes.block_timestamp) ||
    ('block_timestamp' in row && row.block_timestamp) ||
    (attributes && 'timestamp' in attributes && attributes.timestamp) ||
    ('timestamp' in row && row.timestamp)
  if (typeof raw !== 'string' || !raw) return null
  const time = Date.parse(raw)
  return Number.isFinite(time) ? time : null
}

export function readTrades(body: unknown, closeAtMs: number, complete = true) {
  if (!complete) return { offHours: null, session: null, partial: true }
  const data = body && typeof body === 'object' && 'data' in body && Array.isArray(body.data) ? body.data : []
  const times = data.map(tradeTime).filter((time): time is number => time != null)
  const hasBefore = times.some((time) => time <= closeAtMs)
  const hasAfter = times.some((time) => time > closeAtMs)
  if (!hasBefore || !hasAfter) return { offHours: null, session: null, partial: true }
  const open = sessionOpen(closeAtMs)
  const next = nextSessionOpen(closeAtMs)
  let session = 0
  let offHours = 0
  for (const time of times) {
    if (time >= open && time < closeAtMs && inRegularSession(time)) session += 1
    else if (time >= closeAtMs && time < next) offHours += 1
  }
  return { offHours, session, partial: false }
}

function nextCursor(body: unknown) {
  if (!body || typeof body !== 'object' || !('meta' in body)) return null
  const meta = body.meta
  if (!meta || typeof meta !== 'object' || !('next_cursor' in meta)) return null
  return typeof meta.next_cursor === 'string' && meta.next_cursor ? meta.next_cursor : null
}

export function tradesComplete(body: unknown) {
  return nextCursor(body) == null
}

export async function fetchTrades(mint: string) {
  const rows: unknown[] = []
  let sample: unknown = null
  let cursor: string | null = null
  for (let page = 0; page < TRADE_PAGE_CAP; page += 1) {
    const query = new URLSearchParams({ trading_period: '7d', per_page: '300' })
    if (cursor) query.set('cursor', cursor)
    const body = await cg<unknown>(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/trades?${query}`)
    sample ??= body
    const data = body && typeof body === 'object' && 'data' in body && Array.isArray(body.data) ? body.data : []
    rows.push(...data)
    const next = nextCursor(body)
    if (!next || next === cursor) return { saved: { data: rows }, sample }
    cursor = next
  }
  // ponytail: 10 pages. A longer book stays partial instead of publishing a short count.
  return { saved: sample, sample }
}

export async function fetchPools(mint: string) {
  return cg<unknown>(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools`)
}
