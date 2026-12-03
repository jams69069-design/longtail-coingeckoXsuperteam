import type { SessionAsset } from './data.ts'
import { signed, usd } from './format.ts'

function download(filename: string, href: string) {
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.click()
}

function cell(value: number | null) {
  return value == null ? '' : String(value)
}

export function downloadCsv(assets: SessionAsset[], capturedAt: string) {
  const rows = [
    [
      'captured_at',
      'ticker',
      'session_close',
      'price_now',
      'gap',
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

export async function downloadCard(asset: SessionAsset) {
  await document.fonts.ready
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 675
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const lines = [
    'MacroStrategy',
    asset.gap == null ? `${asset.ticker} no gap` : `${asset.ticker} ${signed(asset.gap)}`,
    `Close ${asset.sessionClose == null ? '—' : usd(asset.sessionClose)} · Solana ${asset.priceNow == null ? '—' : usd(asset.priceNow)}`,
    'Data by Coingecko API',
  ]
  ctx.fillStyle = '#f6f6f3'
  ctx.fillRect(0, 0, 1200, 675)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(48, 48, 1104, 579)
  ctx.strokeStyle = '#e4e3dd'
  ctx.strokeRect(48.5, 48.5, 1103, 578)
  ctx.fillStyle = '#111110'
  lines.forEach((line, index) => {
    ctx.font = index === 0 ? '600 28px system-ui, sans-serif' : index === 1 ? '600 64px system-ui, sans-serif' : '400 32px system-ui, sans-serif'
    ctx.fillText(line, 88, 180 + index * 110)
  })
  download(`247-macro-${asset.ticker}.png`, canvas.toDataURL('image/png'))
}
