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
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}
