export const scoreWeights = [
  { key: 'sigma', weight: 0.4 },
  { key: 'exposure', weight: 0.3 },
  { key: 'mnav', weight: 0.2 },
  { key: 'flow', weight: 0.1 },
] as const

export type DriverKey = (typeof scoreWeights)[number]['key']

function clamp(n: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, n))
}

export function realizedVol(prices: number[]) {
  const returns: number[] = []
  for (let i = 1; i < prices.length; i += 1) {
    const prev = prices[i - 1]
    const next = prices[i]
    if (prev > 0 && next > 0) returns.push(Math.log(next / prev))
  }
  if (returns.length < 2) return null
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1)
  return Math.sqrt(variance) * Math.sqrt(365)
}

export function treasuryScore(input: {
  entry: number
  price: number
  vol30: number | null
  cryptoValue: number
  entityValue: number | null
  flow: number | null
}) {
  const cushion = input.entry > 0 && input.price > 0 ? 1 - input.entry / input.price : null
  const horizon = 30 / 365
  const sigma = cushion != null && input.vol30 != null && input.vol30 > 0 ? cushion / (input.vol30 * Math.sqrt(horizon)) : null
  const exposure = input.entityValue != null && input.entityValue > 0 ? input.cryptoValue / input.entityValue : null
  const mnav = input.entityValue != null && input.cryptoValue > 0 ? input.entityValue / input.cryptoValue : null
  const drivers: Record<DriverKey, number> = {
    sigma: sigma == null ? 0 : clamp(1 - sigma / 4),
    exposure: exposure == null ? 0 : clamp(exposure),
    mnav: mnav == null ? 0 : clamp((2.2 - mnav) / 1.6),
    flow: input.flow == null ? 0 : clamp(-input.flow / 0.15),
  }
  const raw = 100 * scoreWeights.reduce((sum, item) => sum + item.weight * drivers[item.key], 0)
  return { cushion, sigma, exposure, mnav, drivers, score: Math.round(raw) }
}
