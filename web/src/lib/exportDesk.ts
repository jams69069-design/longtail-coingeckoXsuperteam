import type { ScreenerRow } from './api.ts'
import { topDriver, type Factors, type TapeBody } from './crypto.ts'
import type { SessionAsset } from './data.ts'
import { signed, usd } from './format.ts'
import type { CoinChoice } from './watch.ts'

function download(filename: string, href: string) {
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.click()
}

function cell(value: number | null | undefined) {
  return value == null || !Number.isFinite(value) ? '' : String(value)
}

export function downloadCsv(assets: SessionAsset[], capturedAt: string) {
  const rows = [
    [
      'captured_at',
      'ticker',
      'session_close',
      'price_now',
      'gap',
      'verdict',
      'tape_score',
      'top_driver',
      'entry',
      'invalidation',
      'issuers',
      'parity_span',
      'pool',
      'reserve_usd',
      'reserve_at_close',
      'liquidity_ratio',
      'trades_off_hours',
      'trades_session',
      'trades_partial',
      'api_url',
    ],
    ...assets.map((asset) => [
      capturedAt,
      asset.ticker,
      cell(asset.sessionClose),
      cell(asset.priceNow),
      cell(asset.gap),
      asset.tape?.side ? (asset.tape.side === 'long' ? 'Long' : 'Short') : 'Wait',
      cell(asset.tape?.score ?? null),
      topDriver(asset.tape?.factors),
      cell(asset.tape?.entry),
      cell(asset.tape?.level),
      asset.issuers.map((issuer) => `${issuer.name}:${issuer.price}`).join(';'),
      cell(asset.paritySpan),
      asset.pool.address ?? '',
      cell(asset.pool.reserveUsd),
      cell(asset.pool.reserveAtClose),
      cell(asset.pool.liquidityRatio),
      cell(asset.trades.offHours),
      cell(asset.trades.session),
      String(asset.trades.partial),
      asset.api.chart,
    ]),
  ]
  const csv = rows
    .map((row) => row.map((item) => `"${item.replaceAll('"', '""')}"`).join(','))
    .join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  download('247-macro.csv', url)
  URL.revokeObjectURL(url)
}

export function downloadCryptoCsv(coin: CoinChoice, tape: TapeBody | null, convictionScore: number, capturedAt: string) {
  const reading = tape?.reading
  const price = coin.price ?? tape?.candles.at(-1)?.c ?? null
  const change = coin.change24h ?? coin.change
  const rows = [
    [
      'captured_at',
      'id',
      'ticker',
      'name',
      'category',
      'price_usd',
      'change_24h',
      'volume_24h',
      'market_cap',
      'verdict',
      'conviction_score',
      'tape_score',
      'top_driver',
      'entry',
      'invalidation',
      'source',
      'risk',
      'api_url',
    ],
    [
      capturedAt,
      coin.id,
      coin.ticker,
      coin.name,
      coin.category ?? 'crypto',
      cell(price),
      cell(change),
      cell(coin.volume24h),
      cell(coin.marketCap),
      reading?.side ? (reading.side === 'long' ? 'Long' : 'Short') : 'Wait',
      cell(convictionScore),
      cell(reading?.score ?? null),
      topDriver(reading?.factors),
      cell(reading?.entry),
      cell(reading?.level),
      tape?.source ?? '',
      reading?.risk ?? '',
      `/api/tape?coin=${encodeURIComponent(coin.id)}&tf=1d`,
    ],
  ]
  const csv = rows
    .map((row) => row.map((item) => `"${item.replaceAll('"', '""')}"`).join(','))
    .join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  download(`247-macro-${coin.ticker.toLowerCase()}.csv`, url)
  URL.revokeObjectURL(url)
}

export function downloadScreenerCsv(items: ScreenerRow[], capturedAt: string) {
  const rows = [
    [
      'captured_at',
      'ticker',
      'name',
      'type',
      'price_usd',
      'gap_or_24h_pct',
      'verdict',
      'conviction_score',
      'tape_score',
      'top_driver',
      'entry',
      'invalidation',
      'liquidity_or_volume_usd',
      'source',
      'risk',
    ],
    ...items.map((item) => [
      capturedAt,
      item.ticker,
      item.name,
      item.assetType,
      cell(item.price),
      cell(item.gapOrChangePct),
      item.verdict,
      cell(item.convictionScore),
      cell(item.tapeScore),
      topDriver(item.factors),
      cell(item.entry),
      cell(item.level),
      cell(item.liquidityUsd),
      item.source,
      item.risk,
    ]),
  ]
  const csv = rows
    .map((row) => row.map((item) => `"${item.replaceAll('"', '""')}"`).join(','))
    .join('\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  download('247-macro-screener.csv', url)
  URL.revokeObjectURL(url)
}

export type CardPayload = {
  ticker: string
  kindLabel: string
  verdict: 'Long' | 'Short' | 'Wait'
  convictionScore: number
  headlineMetric: string
  levelsLine: string
  driverLine: string
  riskLine: string
}

export function buildCardPayload(opts: {
  focus: 'stock' | 'coin'
  asset: SessionAsset | null
  coin: CoinChoice | null
  coinTape: TapeBody | null
  convictionScore: number
}): CardPayload | null {
  if (opts.focus === 'coin' && opts.coin) {
    const reading = opts.coinTape?.reading ?? null
    const verdict = reading?.side === 'long' ? 'Long' : reading?.side === 'short' ? 'Short' : 'Wait'
    const price = opts.coin.price ?? opts.coinTape?.candles.at(-1)?.c ?? null
    const ch = opts.coin.change24h ?? opts.coin.change
    const source = opts.coinTape?.source === 'coingecko-onchain' ? 'Solana pool' : 'Spot OHLC proxy'
    return {
      ticker: opts.coin.ticker,
      kindLabel: opts.coin.category === 'major' ? 'Crypto · Major' : 'Crypto · Solana',
      verdict,
      convictionScore: opts.convictionScore,
      headlineMetric: `Price ${price == null ? '—' : usd(price)} · 24h ${ch == null ? '—' : signed(ch)} · ${source}`,
      levelsLine: `Entry ${reading?.entry == null ? '—' : usd(reading.entry)} · Invalidation ${reading?.level == null ? '—' : usd(reading.level)}`,
      driverLine: `Top driver: ${topDriver(reading?.factors)}`,
      riskLine: reading?.risk ?? 'Daily tape unavailable.',
    }
  }
  if (!opts.asset) return null
  const tape = opts.asset.tape ?? null
  const verdict = tape?.side === 'long' ? 'Long' : tape?.side === 'short' ? 'Short' : 'Wait'
  return {
    ticker: opts.asset.ticker,
    kindLabel: `RWA · ${opts.asset.kind}`,
    verdict,
    convictionScore: opts.convictionScore,
    headlineMetric: `Close ${opts.asset.sessionClose == null ? '—' : usd(opts.asset.sessionClose)} · Solana ${opts.asset.priceNow == null ? '—' : usd(opts.asset.priceNow)} · Gap ${opts.asset.gap == null ? '—' : signed(opts.asset.gap)}`,
    levelsLine: `Entry ${tape?.entry == null ? '—' : usd(tape.entry)} · Invalidation ${tape?.level == null ? '—' : usd(tape.level)}`,
    driverLine: `Top driver: ${topDriver(tape?.factors as Factors | undefined)}`,
    riskLine: tape?.risk ?? 'No Solana pool tape.',
  }
}

export async function downloadCard(payload: CardPayload) {
  await document.fonts.ready
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 675
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.fillStyle = '#f6f6f3'
  ctx.fillRect(0, 0, 1200, 675)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(48, 48, 1104, 579)
  ctx.strokeStyle = '#e4e3dd'
  ctx.strokeRect(48.5, 48.5, 1103, 578)

  ctx.fillStyle = '#5c5b57'
  ctx.font = '600 24px system-ui, sans-serif'
  ctx.fillText(`MacroStrategy · ${payload.kindLabel}`, 88, 118)

  ctx.fillStyle = payload.verdict === 'Long' ? '#1c5cab' : payload.verdict === 'Short' ? '#b3261e' : '#111110'
  ctx.font = '700 66px system-ui, sans-serif'
  ctx.fillText(`${payload.ticker} · ${payload.verdict.toUpperCase()} · ${payload.convictionScore}/100`, 88, 212)

  ctx.fillStyle = '#111110'
  ctx.font = '500 28px system-ui, sans-serif'
  ctx.fillText(payload.headlineMetric, 88, 296)
  ctx.fillText(payload.levelsLine, 88, 356)

  ctx.fillStyle = '#4a4945'
  ctx.font = '500 26px system-ui, sans-serif'
  ctx.fillText(payload.driverLine, 88, 424)
  const riskTrimmed = payload.riskLine.length > 74 ? `${payload.riskLine.slice(0, 71)}…` : payload.riskLine
  ctx.fillText(riskTrimmed, 88, 476)

  ctx.fillStyle = '#111110'
  ctx.font = '600 24px system-ui, sans-serif'
  ctx.fillText('Data by CoinGecko API', 88, 572)

  download(`247-macro-${payload.ticker.toLowerCase()}.png`, canvas.toDataURL('image/png'))
}
