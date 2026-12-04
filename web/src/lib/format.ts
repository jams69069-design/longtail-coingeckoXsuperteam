export function signed(n: number, digits = 2, suffix = '%') {
  if (!Number.isFinite(n)) return '—'
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(digits)}${suffix}`
}

export function plain(n: number, digits = 2) {
  if (!Number.isFinite(n)) return '—'
  return n.toFixed(digits)
}

export function usd(n: number) {
  const abs = Math.abs(n)
  const digits = abs > 0 && abs < 1 ? 4 : 2
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function compactUsd(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return '—'
  const abs = Math.abs(n)
  if (abs >= 1e12) return `$${(n / 1e12).toFixed(2)}T`
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}K`
  return usd(n)
}
