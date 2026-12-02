import { describe, expect, it } from 'vitest'

import { realizedVol, scoreWeights, treasuryScore } from './score.ts'

describe('scoreWeights', () => {
  it('uses the documented mix and sums to 1', () => {
    expect(scoreWeights).toEqual([
      { key: 'sigma', weight: 0.4 },
      { key: 'exposure', weight: 0.3 },
      { key: 'mnav', weight: 0.2 },
      { key: 'flow', weight: 0.1 },
    ])
    expect(scoreWeights.reduce((sum, item) => sum + item.weight, 0)).toBeCloseTo(1)
  })
})

describe('treasuryScore', () => {
  it('treats missing flow as a 0 driver and rounds the weighted score', () => {
    const result = treasuryScore({
      entry: 80,
      price: 100,
      vol30: 0.5,
      cryptoValue: 1_000_000_000,
      entityValue: 2_000_000_000,
      flow: null,
    })
    expect(result.cushion).toBeCloseTo(0.2)
    expect(result.exposure).toBeCloseTo(0.5)
    expect(result.mnav).toBeCloseTo(2)
    expect(result.drivers.flow).toBe(0)
    expect(result.drivers.exposure).toBeCloseTo(0.5)
    expect(result.drivers.mnav).toBeCloseTo((2.2 - 2) / 1.6)
    const horizon = 30 / 365
    const sigma = 0.2 / (0.5 * Math.sqrt(horizon))
    expect(result.sigma).toBeCloseTo(sigma)
    expect(result.drivers.sigma).toBeCloseTo(1 - sigma / 4)
    const raw =
      100 *
      (0.4 * result.drivers.sigma + 0.3 * result.drivers.exposure + 0.2 * result.drivers.mnav + 0.1 * result.drivers.flow)
    expect(result.score).toBe(Math.round(raw))
    expect(Number.isInteger(result.score)).toBe(true)
  })

  it('clamps drivers to the 0–1 range', () => {
    const high = treasuryScore({
      entry: 10,
      price: 100,
      vol30: 0.01,
      cryptoValue: 5_000_000_000,
      entityValue: 1_000_000_000,
      flow: -1,
    })
    expect(high.drivers.sigma).toBe(0)
    expect(high.drivers.exposure).toBe(1)
    expect(high.drivers.mnav).toBe(1)
    expect(high.drivers.flow).toBe(1)
    expect(high.score).toBe(60)

    const low = treasuryScore({
      entry: 100,
      price: 80,
      vol30: 0.5,
      cryptoValue: 1_000_000_000,
      entityValue: 5_000_000_000,
      flow: 1,
    })
    expect(low.cushion).toBeLessThan(0)
    expect(low.drivers.mnav).toBe(0)
    expect(low.drivers.flow).toBe(0)
    expect(low.drivers.exposure).toBeCloseTo(0.2)
  })

  it('returns 0 drivers when inputs are missing', () => {
    const result = treasuryScore({
      entry: 0,
      price: 0,
      vol30: null,
      cryptoValue: 0,
      entityValue: null,
      flow: null,
    })
    expect(result.cushion).toBeNull()
    expect(result.sigma).toBeNull()
    expect(result.exposure).toBeNull()
    expect(result.mnav).toBeNull()
    expect(result.drivers).toEqual({ sigma: 0, exposure: 0, mnav: 0, flow: 0 })
    expect(result.score).toBe(0)
  })
})

describe('realizedVol', () => {
  it('needs at least three prices', () => {
    expect(realizedVol([])).toBeNull()
    expect(realizedVol([100])).toBeNull()
    expect(realizedVol([100, 110])).toBeNull()
  })

  it('is 0 for a flat series and positive when prices move', () => {
    expect(realizedVol([100, 100, 100])).toBe(0)
    expect(realizedVol([100, 110, 100, 110])).toBeGreaterThan(0)
  })
})
