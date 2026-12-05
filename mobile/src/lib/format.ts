// Ported from web/src/lib/format.ts. A missing or non-finite number renders as EMPTY, never as 0.

export const EMPTY = '—'

type Maybe = number | null | undefined

const finite = (n: Maybe): n is number => typeof n === 'number' && Number.isFinite(n)

export function signed(n: Maybe, digits = 2, suffix = '%') {
  if (!finite(n)) return EMPTY
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(digits)}${suffix}`
}

export function plain(n: Maybe, digits = 2) {
  if (!finite(n)) return EMPTY
  return n.toFixed(digits)
}

export function usd(n: Maybe) {
  if (!finite(n)) return EMPTY
  const abs = Math.abs(n)
  const digits = abs > 0 && abs < 1 ? 4 : 2
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function compactUsd(n: Maybe) {
  if (!finite(n)) return EMPTY
  const abs = Math.abs(n)
  if (abs >= 1e12) return `$${(n / 1e12).toFixed(2)}T`
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}K`
  return usd(n)
}

/** Liquidity and reserves: zero or negative means "no pool data", so it renders as EMPTY. */
export function reserveUsd(n: Maybe) {
  return finite(n) && n > 0 ? compactUsd(n) : EMPTY
}

export function count(n: Maybe) {
  return finite(n) ? String(Math.round(n)) : EMPTY
}

export function shortAddress(address: string | null | undefined, chars = 4) {
  if (!address) return EMPTY
  return address.length <= chars * 2 + 1 ? address : `${address.slice(0, chars)}…${address.slice(-chars)}`
}
