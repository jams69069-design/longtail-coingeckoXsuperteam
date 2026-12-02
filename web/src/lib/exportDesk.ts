import type { Asset, Company } from './data.ts'
import { plain, signed, usd } from './format.ts'

export function deskToast(message: string) {
  window.dispatchEvent(new CustomEvent('desk-toast', { detail: message }))
}

function download(filename: string, href: string) {
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.click()
}

export function downloadCsv(filename: string, rows: string[][]) {
  const csv = rows
    .map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(','))
    .join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  download(filename, url)
  URL.revokeObjectURL(url)
}

export function assetCsv(asset: Asset) {
  const captured = new Date().toISOString()
  const url = asset.apiUrl
  const rows: string[][] = [
    ['captured_at', 'asset', 'observation', 'value', 'api_url', 'note'],
    [captured, asset.ticker, 'session_close', String(asset.sessionClose), url, 'coingecko'],
    [captured, asset.ticker, 'price_now', String(asset.priceNow), url, 'coingecko'],
    [captured, asset.ticker, 'gap_pct', plain(asset.gap), url, 'coingecko'],
    [captured, asset.ticker, 'liquidity_ratio', plain(asset.liquidity, 4), url, 'coingecko'],
    [captured, asset.ticker, 'trade_ratio', plain(asset.tradeRatio, 4), url, 'coingecko'],
  ]
  for (const issuer of asset.issuers) {
    rows.push([captured, asset.ticker, `issuer_${issuer.name}`, String(issuer.price), url, 'coingecko'])
  }
  if (asset.mondayCheck != null) {
    rows.push([captured, asset.ticker, 'monday_check_pct', plain(asset.mondayCheck), url, 'coingecko'])
  }
  downloadCsv(`247-macro-${asset.ticker}.csv`, rows)
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (line && ctx.measureText(next).width > width) {
      out.push(line)
      line = word
    } else line = next
  }
  if (line) out.push(line)
  return out
}

export async function downloadCardPng(title: string, lines: string[], filename: string, capturedAt?: string) {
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
  ctx.fillStyle = '#111110'
  ctx.font = '600 22px system-ui, sans-serif'
  ctx.fillText('nudu  ×  24/7 Macro', 88, 120)
  ctx.fillStyle = '#5c5b57'
  ctx.font = '400 16px system-ui, sans-serif'
  ctx.fillText(`Dato de CoinGecko${capturedAt ? ` · captura ${capturedAt}` : ''}`, 88, 156)
  ctx.fillStyle = '#111110'
  ctx.font = '600 52px system-ui, sans-serif'
  ctx.fillText(title, 88, 250)
  ctx.font = '400 24px system-ui, sans-serif'
  ctx.fillStyle = '#4a4945'
  const rows = lines.flatMap((line) => wrap(ctx, line, 1000)).slice(0, 8)
  rows.forEach((row, index) => {
    ctx.fillText(row, 88, 320 + index * 38)
  })
  ctx.fillStyle = '#5c5b57'
  ctx.font = '400 16px system-ui, sans-serif'
  ctx.fillText('Solo información. No es consejo financiero.', 88, 596)
  download(filename, canvas.toDataURL('image/png'))
}

export async function copyText(text: string) {
  await navigator.clipboard.writeText(text)
  deskToast('Copiado')
}

export function companyCsv(company: Company) {
  downloadCsv(`247-macro-${company.id}.csv`, [
    ['captured_at', 'entity', 'coin', 'observation', 'value', 'note'],
    ['coingecko', company.name, company.coin, 'score', String(company.score), 'coingecko'],
    ['coingecko', company.name, company.coin, 'cushion', plain(company.cushion ?? Number.NaN, 4), 'coingecko'],
    ['coingecko', company.name, company.coin, 'sigma_cushion', plain(company.sigma ?? Number.NaN), 'coingecko'],
    ['coingecko', company.name, company.coin, 'exposure', plain(company.exposure ?? Number.NaN, 4), 'coingecko'],
    ['coingecko', company.name, company.coin, 'mnav', plain(company.mnav ?? Number.NaN), 'coingecko'],
    ['coingecko', company.name, company.coin, 'flow_30d', plain(company.flow ?? Number.NaN, 4), 'coingecko'],
    ['coingecko', company.name, company.coin, 'entry', String(company.entry), 'coingecko'],
    ['coingecko', company.name, company.coin, 'price', String(company.price), 'coingecko'],
  ])
}

export function assetSummary(asset: Asset) {
  const monday = asset.enough && asset.mondayCheck != null ? signed(asset.mondayCheck) : 'not enough data'
  return [
    `24/7 Macro · ${asset.ticker}`,
    `Gap vs 16:00 ET close: ${signed(asset.gap)} (${usd(asset.priceNow)} vs ${usd(asset.sessionClose)})`,
    `Off-hours liquidity ratio: ${plain(asset.liquidity * 100, 1)}% of the last session`,
    `Monday check: ${monday}`,
    'Dato de CoinGecko. No es consejo financiero.',
  ].join('\n')
}

export function companySummary(company: Company) {
  return [
    `24/7 Macro · ${company.name}`,
    `Treasury risk score: ${company.score} / 100 (higher = more fragile)`,
    `Cushion: ${company.cushion == null ? '—' : signed(company.cushion * 100)} · sigma ${plain(company.sigma ?? Number.NaN)} · mNAV ${plain(company.mnav ?? Number.NaN)}×`,
    'Dato de CoinGecko. No es consejo financiero.',
  ].join('\n')
}
