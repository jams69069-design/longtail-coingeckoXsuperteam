import { nearest } from './session.ts'

export type Chart = { tokenized_prices?: [number, number][] }

export type TokenRow = {
  id: string
  name: string
  platforms?: Record<string, string>
  issuer_details?: { name?: string }
}

export type CoinRow = { id: string; current_price?: number | null }

export function readSessionClose(prices: [number, number][], closeAtMs: number) {
  const value = nearest(prices, closeAtMs, 'before')
  if (value == null || !(value > 0)) return null
  return value
}

export function gapOf(priceNow: number | null, sessionClose: number | null) {
  if (sessionClose == null || !(sessionClose > 0) || priceNow == null || !Number.isFinite(priceNow)) return null
  return (100 * (priceNow - sessionClose)) / sessionClose
}

function sameUnit(price: number, reference: number) {
  if (!(price > 0) || !(reference > 0)) return false
  const ratio = price / reference
  return ratio > 0.4 && ratio < 2.5
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length === 0) return 0
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
}

export function readIssuers(tokens: TokenRow[], coins: CoinRow[], priceNow: number | null) {
  if (priceNow == null || !(priceNow > 0)) return { issuers: [], paritySpan: null }
  const priceById = new Map(coins.map((row) => [row.id, row.current_price ?? null]))
  const rows = tokens.flatMap((token) => {
    const price = priceById.get(token.id)
    if (price == null || !Number.isFinite(price) || !sameUnit(price, priceNow)) return []
    return [{ name: token.issuer_details?.name || token.name, price }]
  })
  const byName = new Map<string, { name: string; price: number }>()
  for (const issuer of rows) {
    const prev = byName.get(issuer.name)
    if (!prev || Math.abs(issuer.price - priceNow) < Math.abs(prev.price - priceNow)) byName.set(issuer.name, issuer)
  }
  const priced = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name) || a.price - b.price)
  if (priced.length === 0) return { issuers: [], paritySpan: null }
  const mid = median(priced.map((issuer) => issuer.price))
  const issuers = priced.map((issuer) => ({
    ...issuer,
    parity: mid === 0 ? 0 : (100 * (issuer.price - mid)) / mid,
  }))
  const paritySpan = issuers.reduce((max, issuer) => Math.max(max, Math.abs(issuer.parity)), 0)
  return { issuers, paritySpan }
}

export function solanaMint(tokens: TokenRow[]) {
  for (const token of tokens) {
    const mint = token.platforms?.solana
    if (typeof mint === 'string' && mint) return mint
  }
  return null
}

export function solanaCoin(tokens: TokenRow[]) {
  for (const token of tokens) {
    const mint = token.platforms?.solana
    if (typeof mint === 'string' && mint && token.id) return token.id
  }
  return null
}
