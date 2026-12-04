import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { TapeBody } from './crypto.ts'
import type { SessionAsset } from './data.ts'
import { buildCardPayload } from './exportDesk.ts'
import { EMPTY_MOOD, tapeMood } from './mood.ts'
import { easyOf, readOf } from './read.ts'
import type { CoinChoice } from './watch.ts'

const SAMPLE_BTC: CoinChoice = {
  id: 'bitcoin',
  ticker: 'BTC',
  name: 'Bitcoin',
  image: null,
  price: 96500,
  change: 3.4,
  category: 'major',
  marketCap: 1.9e12,
  volume24h: 45e9,
  change24h: 3.4,
}

const SAMPLE_COIN_TAPE: TapeBody = {
  address: '',
  label: 'BTC',
  source: 'coingecko-spot',
  tf: '1d',
  step: 86400,
  note: 'CoinGecko global spot OHLC (proxy, not a Solana pool)',
  candles: [{ t: 1796000000, o: 94000, h: 97000, l: 93500, c: 96500, v: 45e9 }],
  reading: {
    side: 'long',
    score: 82,
    factors: { manipulation: 22, structure: 21, zone: 16, poi: 13, volume: 10 },
    line: 'Long A+ Setup (82/100) · entry $96500.00 · invalidation $92400.00',
    risk: 'A+ Setup (82/100): invalidation below $92400.00 (5d swing ± 0.5 ATR).',
    entry: 96500,
    level: 92400,
    candleTime: 1796000000,
  },
  paint: {
    marks: [],
    boxes: [],
    band: null,
    shadow: { label: '±1σ (20-bar vol)', points: [], note: 'Historical ±1σ volatility cone, not a forecast.' },
  },
}

const SAMPLE_RWA: SessionAsset = {
  id: 'nvidia',
  ticker: 'NVDA',
  name: 'Nvidia',
  kind: 'Stock',
  solanaMint: 'So11111111111111111111111111111111111111112',
  sessionClose: 150,
  closeAt: '2026-12-04T21:00:00.000Z',
  priceNow: 153,
  gap: 2.0,
  pool: { address: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE', reserveUsd: 250000, reserveAtClose: 240000, liquidityRatio: 1.04 },
  trades: { offHours: 40, session: 120, partial: false },
  issuers: [],
  paritySpan: 0.2,
  spark: [150, 152, 153],
  image: null,
  coinId: 'nvidia-xstock',
  tape: {
    address: 'Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE',
    label: 'NVDA pool',
    side: 'short',
    score: 76,
    factors: { manipulation: 20, structure: 20, zone: 15, poi: 11, volume: 10 },
    line: 'Short A+ Setup (76/100) · entry $153.00 · invalidation $157.50',
    risk: 'A+ Setup (76/100): invalidation above $157.50 (5d swing ± 0.5 ATR).',
    previous: 'Prev close $151.00',
    ohlcv: 'https://pro-api.coingecko.com/api/v3/onchain/networks/solana/pools/Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE/ohlcv/day',
    entry: 153,
    level: 157.5,
    candleTime: 1796000000,
  },
  api: { chart: 'https://pro-api.coingecko.com/api/v3/rwas/nvidia/market_chart', pools: null, trades: null },
}

test('crypto coins receive real verdicts and conviction scores instead of forced Wait', () => {
  const adv = readOf(SAMPLE_RWA, SAMPLE_BTC, 'coin', { coinTape: SAMPLE_COIN_TAPE, mood: EMPTY_MOOD, insightsCount: 2 })
  assert.equal(adv.word, 'Long')
  assert.equal(adv.tone, 'long')
  assert.ok(adv.convictionScore >= 70)
  assert.equal(adv.prints.find((p) => p.label === 'Entry ref')?.value, '$96,500.00')
  assert.equal(adv.prints.find((p) => p.label === 'Invalidation')?.value, '$92,400.00')
  assert.equal(adv.prints.find((p) => p.label === 'Tape source')?.value, 'Spot OHLC proxy')

  const easy = easyOf(SAMPLE_RWA, SAMPLE_BTC, 'coin', EMPTY_MOOD, EMPTY_MOOD, { coinTape: SAMPLE_COIN_TAPE, insightsCount: 2 })
  assert.equal(easy.word, 'Long')
  assert.ok(easy.convictionScore >= 70)
  assert.equal(tapeMood(SAMPLE_COIN_TAPE.reading).verdict, 'long')
})

test('RWA stocks surface Short verdict and card export payload works for both RWA and Crypto', () => {
  const rwaRead = readOf(SAMPLE_RWA, null, 'stock', { mood: EMPTY_MOOD, insightsCount: 1 })
  assert.equal(rwaRead.word, 'Short')
  assert.equal(rwaRead.tone, 'short')
  assert.ok(rwaRead.convictionScore >= 60)

  const cryptoCard = buildCardPayload({
    focus: 'coin',
    asset: SAMPLE_RWA,
    coin: SAMPLE_BTC,
    coinTape: SAMPLE_COIN_TAPE,
    convictionScore: 76,
  })
  assert.ok(cryptoCard)
  assert.equal(cryptoCard.ticker, 'BTC')
  assert.equal(cryptoCard.verdict, 'Long')
  assert.equal(cryptoCard.convictionScore, 76)
  assert.ok(cryptoCard.driverLine.includes('Manipulation (22/25)'))
  assert.ok(cryptoCard.levelsLine.includes('$92,400.00'))

  const rwaCard = buildCardPayload({
    focus: 'stock',
    asset: SAMPLE_RWA,
    coin: null,
    coinTape: null,
    convictionScore: rwaRead.convictionScore,
  })
  assert.ok(rwaCard)
  assert.equal(rwaCard.ticker, 'NVDA')
  assert.equal(rwaCard.verdict, 'Short')
  assert.ok(rwaCard.levelsLine.includes('$157.50'))
})
