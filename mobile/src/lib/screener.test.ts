import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ScreenerRow } from './api-types.ts'
import { EMPTY } from './format.ts'
import {
  badgeCounts,
  badgeOf,
  convictionText,
  factorLines,
  filterRows,
  liquidityChangeText,
  liquidityText,
  moveOf,
  priceLabel,
  sourceLabel,
  tapePath,
  topDriver,
  tradesText,
} from './screener.ts'

const factors = { manipulation: 10, structure: 20, zone: 5, poi: 3, volume: 15 }

function row(over: Partial<ScreenerRow>): ScreenerRow {
  return {
    id: 'x',
    ticker: 'X',
    name: 'X',
    assetType: 'Solana',
    universe: 'solana',
    kind: 'Crypto',
    image: null,
    coinId: null,
    poolAddress: null,
    source: 'coingecko-onchain',
    price: null,
    gapOrChangePct: null,
    gapPct: null,
    change24h: null,
    side: null,
    verdict: 'Wait',
    convictionLabel: '',
    tapeScore: 0,
    convictionScore: 0,
    conviction: { score: 0, side: null, label: '', tapeComponent: 0, contextComponent: 0, sentimentComponent: 0 },
    factors,
    entry: null,
    level: null,
    liquidityUsd: null,
    volume24h: null,
    marketCap: null,
    risk: '',
    ...over,
  }
}

test('badges map verdicts to LONG / SHORT / WAIT', () => {
  assert.equal(badgeOf(row({ verdict: 'Long' })), 'LONG')
  assert.equal(badgeOf(row({ verdict: 'Short' })), 'SHORT')
  assert.equal(badgeOf(row({ verdict: 'Wait' })), 'WAIT')
  assert.deepEqual(badgeCounts([row({ verdict: 'Long' }), row({ verdict: 'Wait' }), row({ verdict: 'Wait' })]), {
    LONG: 1,
    SHORT: 0,
    WAIT: 2,
  })
})

test('RWA rows show the gap vs the NYSE close, empty when missing', () => {
  assert.deepEqual(moveOf(row({ universe: 'rwa', gapPct: -1.5, change24h: 9 })), {
    label: 'Gap vs NYSE close',
    value: '-1.50%',
    direction: 'down',
  })
  assert.deepEqual(moveOf(row({ universe: 'rwa', gapPct: null })), {
    label: 'Gap vs NYSE close',
    value: EMPTY,
    direction: 'none',
  })
})

test('crypto rows show the 24h change, empty when missing', () => {
  assert.equal(moveOf(row({ change24h: 2 })).value, '+2.00%')
  assert.equal(moveOf(row({ change24h: null })).value, EMPTY)
})

test('conviction is empty without a tape, not 0', () => {
  assert.equal(convictionText(row({ source: 'unavailable', convictionScore: 0 })), EMPTY)
  assert.equal(convictionText(row({ convictionScore: 0, convictionLabel: 'Guardrail' })), '0 · Guardrail')
  assert.equal(convictionText(row({ convictionScore: 72, convictionLabel: 'High' })), '72 · High')
})

test('liquidity of zero is empty', () => {
  assert.equal(liquidityText(row({ liquidityUsd: 0 })), EMPTY)
  assert.equal(liquidityText(row({ liquidityUsd: null })), EMPTY)
})

test('proxies are labeled', () => {
  assert.match(priceLabel(row({ universe: 'rwa' })), /proxy/)
  assert.equal(priceLabel(row({ universe: 'majors' })), 'Price')
  assert.match(sourceLabel('coingecko-spot'), /proxy/)
  assert.equal(sourceLabel('coingecko-onchain'), 'Solana DEX pool (on-chain)')
})

test('filterRows by universe', () => {
  const rows = [
    row({ id: 'a', universe: 'rwa' }),
    row({ id: 'b', universe: 'solana' }),
    row({ id: 'c', universe: 'majors' }),
  ]
  assert.equal(filterRows(rows, 'all').length, 3)
  assert.deepEqual(
    filterRows(rows, 'rwa').map((r) => r.id),
    ['a'],
  )
})

test('tapePath prefers the pool, falls back to the coin, and encodes', () => {
  assert.equal(
    tapePath(row({ poolAddress: 'Pool1', coinId: 'c', ticker: 'A&B' })),
    '/tape?tf=1d&pool=Pool1&label=A%26B',
  )
  assert.equal(tapePath(row({ coinId: 'bitcoin', ticker: 'BTC' })), '/tape?tf=1d&coin=bitcoin&label=BTC')
  assert.equal(tapePath(row({})), null)
})

test('factor lines and top driver', () => {
  assert.equal(topDriver(factors), 'Volume (15/15)')
  assert.equal(topDriver(null), 'None')
  assert.deepEqual(
    factorLines(factors).map((f) => `${f.label} ${f.value}/${f.max}`),
    ['Manipulation 10/25', 'Structure 20/25', 'Zone 5/20', 'POI 3/15', 'Volume 15/15'],
  )
})

test('trades are empty when the count is partial or missing', () => {
  assert.equal(tradesText({ offHours: 3, session: 10, partial: false }), '3 off-hours / 10 in session')
  assert.equal(tradesText({ offHours: null, session: null, partial: true }), EMPTY)
  assert.equal(tradesText({ offHours: 0, session: 0, partial: false }), '0 off-hours / 0 in session')
  assert.equal(tradesText(null), EMPTY)
})

test('reserve change since the close is empty without both reserves', () => {
  assert.equal(liquidityChangeText(2), '+100.00%')
  assert.equal(liquidityChangeText(0.75), '-25.00%')
  assert.equal(liquidityChangeText(null), EMPTY)
  assert.equal(liquidityChangeText(0), EMPTY)
})
