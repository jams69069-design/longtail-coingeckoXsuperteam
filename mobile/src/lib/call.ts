// Paper call: hash of {asset, side, CoinGecko price, time, expiry}. The same canonical JSON as api-rs.

import { EMPTY, usd } from './format.ts'
import { apiUrl } from './config.ts'
import { canonical, memoFor, sha256Hex, type Json } from './verify.ts'

export type CallSide = 'long' | 'short' | 'wait'
export type CallKind = 'crypto' | 'rwa'
export type CallResult = 'win' | 'loss' | 'flat'

export const CALL_TTL_MS = 60 * 60 * 1000
export const AUTH_TTL_SEC = 10 * 60

export type CallTerms = {
  asset: string
  side: CallSide
  price: number
  at: string
  expiresAt: string
}

export type StoredCall = {
  id: string
  address: string
  asset: string
  side: CallSide
  price: number | null
  at: string
  expiresAt: string
  tx: string
  memo: string
  kind: CallKind
  result: CallResult | null
  resolvePrice: number | null
  resolveProxy: boolean
  cluster: 'devnet'
  paper: true
}

export class SocialError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'SocialError'
    this.status = status
  }
}

/** A missing, non-finite, or non-positive price cannot be sealed and never becomes 0. */
export function hasSealablePrice(price: number | null | undefined): price is number {
  return typeof price === 'number' && Number.isFinite(price) && price > 0
}

export function nowMs(): number {
  return Date.now()
}

export function draftCall(input: {
  asset: string
  side: CallSide
  price: number | null | undefined
  nowMs: number
}): CallTerms | null {
  if (!input.asset || input.asset.length > 80) return null
  if (!hasSealablePrice(input.price)) return null
  return {
    asset: input.asset,
    side: input.side,
    price: input.price,
    at: new Date(input.nowMs).toISOString(),
    expiresAt: new Date(input.nowMs + CALL_TTL_MS).toISOString(),
  }
}

export function termsJson(terms: CallTerms): Json {
  return {
    asset: terms.asset,
    at: terms.at,
    expiresAt: terms.expiresAt,
    price: terms.price,
    side: terms.side,
  }
}

export function signedPayload(
  terms: CallTerms,
  extra: { nonce: string; exp: number; tx: string; kind?: CallKind },
): Json {
  const payload: Json = {
    asset: terms.asset,
    at: terms.at,
    exp: extra.exp,
    expiresAt: terms.expiresAt,
    nonce: extra.nonce,
    price: terms.price,
    side: terms.side,
    tx: extra.tx,
    v: 1,
  }
  if (extra.kind) payload.kind = extra.kind
  return payload
}

export async function memoForTerms(terms: CallTerms): Promise<string> {
  return memoFor(await sha256Hex(canonical(termsJson(terms))))
}

export function randomNonce(): string {
  const bytes = new Uint8Array(16)
  const cryptoObj = globalThis.crypto
  if (!cryptoObj?.getRandomValues) throw new Error('No random source.')
  cryptoObj.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function shownPrice(price: number | null | undefined): string {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return EMPTY
  return usd(price)
}

export function sideLabel(side: string | null | undefined): string {
  if (side === 'long') return 'Long'
  if (side === 'short') return 'Short'
  if (side === 'wait') return 'Wait'
  return EMPTY
}

export function resultLabel(result: string | null | undefined): string {
  if (result === 'win') return 'Win'
  if (result === 'loss') return 'Loss'
  if (result === 'flat') return 'Flat'
  return EMPTY
}

export function whenText(iso: string | null | undefined): string {
  if (!iso) return EMPTY
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return EMPTY
  return `${new Date(time).toLocaleString('en-US', { timeZone: 'UTC', hour12: false })} UTC`
}

export function isDevnetRpc(url: string | null | undefined): boolean {
  const lower = url?.trim().toLowerCase() ?? ''
  return lower.startsWith('https://') && lower.includes('devnet') && !lower.includes('mainnet')
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export async function waitForConfirmation(args: {
  rpcUrl: string
  signature: string
  fetchImpl?: FetchLike
  sleep?: (ms: number) => Promise<void>
  tries?: number
}): Promise<void> {
  const fetchImpl = args.fetchImpl ?? fetch
  const sleep = args.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
  const tries = args.tries ?? 15
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const response = await fetchImpl(args.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getSignatureStatuses',
        params: [[args.signature], { searchTransactionHistory: true }],
      }),
    })
    const body = (await response.json().catch(() => null)) as {
      result?: { value?: ({ confirmationStatus?: string; err?: unknown } | null)[] }
    } | null
    const status = body?.result?.value?.[0]
    if (status?.err) throw new Error('The memo transaction failed on devnet.')
    if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) return
    await sleep(1000)
  }
  throw new Error('The memo transaction was not confirmed yet. Try again in a moment.')
}

function messageFrom(body: unknown, status: number): string {
  if (body && typeof body === 'object' && 'message' in body && typeof body.message === 'string' && body.message) {
    return body.message
  }
  return `The call service answered ${status}.`
}

export function readStoredCall(value: unknown): StoredCall {
  if (!value || typeof value !== 'object') throw new Error('The call could not be read.')
  const record = value as Record<string, unknown>
  const side = record.side
  if (side !== 'long' && side !== 'short' && side !== 'wait') throw new Error('The call could not be read.')
  if (record.cluster !== 'devnet' || record.paper !== true) throw new Error('The call could not be read.')
  for (const key of ['id', 'address', 'asset', 'at', 'expiresAt', 'tx', 'memo'] as const) {
    if (typeof record[key] !== 'string' || record[key] === '') throw new Error('The call could not be read.')
  }
  const result = record.result
  if (result != null && result !== 'win' && result !== 'loss' && result !== 'flat') {
    throw new Error('The call could not be read.')
  }
  return {
    id: record.id as string,
    address: record.address as string,
    asset: record.asset as string,
    side,
    price: readPrice(record.price),
    at: record.at as string,
    expiresAt: record.expiresAt as string,
    tx: record.tx as string,
    memo: record.memo as string,
    kind: record.kind === 'rwa' ? 'rwa' : 'crypto',
    result: result === 'win' || result === 'loss' || result === 'flat' ? result : null,
    resolvePrice: readPrice(record.resolvePrice),
    resolveProxy: record.resolveProxy === true,
    cluster: 'devnet',
    paper: true,
  }
}

function readPrice(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

export function readCallResponse(body: unknown): StoredCall {
  if (body && typeof body === 'object' && 'call' in body) {
    return readStoredCall((body as { call: unknown }).call)
  }
  return readStoredCall(body)
}

export async function submitCall(base: string, request: unknown, fetchImpl: FetchLike = fetch): Promise<StoredCall> {
  const response = await fetchImpl(apiUrl(base, '/calls'), {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(request),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new SocialError(messageFrom(body, response.status), response.status)
  return readCallResponse(body)
}

export async function fetchCall(base: string, id: string, fetchImpl: FetchLike = fetch): Promise<StoredCall> {
  const response = await fetchImpl(apiUrl(base, `/calls/${encodeURIComponent(id)}`), {
    headers: { accept: 'application/json' },
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new SocialError(messageFrom(body, response.status), response.status)
  return readStoredCall(body)
}
