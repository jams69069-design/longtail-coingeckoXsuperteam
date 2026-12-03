import type { SessionAsset } from './data.ts'
import { signed, usd } from './format.ts'

export function formatClose(iso: string) {
  const text = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso))
  return `${text} ET`
}

function num(value: number) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value)
}

export function readAloud(asset: SessionAsset) {
  const parts: string[] = []
  if (asset.gap == null || asset.sessionClose == null || asset.priceNow == null || asset.closeAt == null) {
    parts.push(`${asset.ticker}. No saved close, so there is no gap.`)
  } else {
    parts.push(
      `${asset.ticker}. Close ${formatClose(asset.closeAt)} at ${num(asset.sessionClose)}. Solana now ${num(asset.priceNow)}, gap ${num(asset.gap)}.`,
    )
    if (asset.issuers.length > 0 && asset.paritySpan != null) {
      const prices = asset.issuers.map((issuer) => issuer.price)
      parts.push(`Issuers, from ${num(Math.min(...prices))} to ${num(Math.max(...prices))}, ${num(asset.paritySpan)} against the median.`)
    }
  }
  if (asset.pool.reserveAtClose == null) parts.push('No reserve is saved at the close yet.')
  else if (asset.pool.reserveUsd != null && asset.pool.liquidityRatio != null && asset.pool.address) {
    parts.push(
      `Pool ${asset.pool.address}, reserve ${num(asset.pool.reserveUsd)}. Against the saved close, ${num(asset.pool.liquidityRatio)}.`,
    )
  }
  if (asset.trades.partial || asset.trades.offHours == null || asset.trades.session == null) {
    parts.push('The trade sample does not cross the close.')
  } else {
    parts.push(`Sample trades: ${asset.trades.offHours} after hours, ${asset.trades.session} in the session.`)
  }
  return parts.join(' ')
}

export function stockLine(
  asset: SessionAsset,
  row: { anchored: boolean; weekendImplied: number | null; mondayOpen: number | null; check: number | null } | null,
) {
  if (asset.sessionClose == null || asset.priceNow == null) {
    return {
      say: `${asset.ticker}. No saved close, so Monday cannot measure it.`,
      risk: 'The line stays empty until a close print exists.',
    }
  }
  if (row?.anchored && row.weekendImplied != null && row.mondayOpen != null && row.check != null) {
    return {
      say: `${asset.ticker} tokenized was anchored at ${usd(row.weekendImplied)}. Monday opened at ${usd(row.mondayOpen)}. Check ${signed(row.check)}.`,
      risk: "The check is Monday's open against the anchored Solana price. Pool volume is not the stock's volume.",
    }
  }
  return {
    say: `${asset.ticker} tokenized sat at ${usd(asset.priceNow)} against the NYSE close of ${usd(asset.sessionClose)}. Monday measures it.`,
    risk: "The risk is Monday's open against this price. Pool volume is not the stock's volume, so this is not a Wyckoff side.",
  }
}

export function priorLine(
  row: { friday: string; anchored: boolean; weekendImplied: number | null; mondayOpen: number | null; check: number | null } | null,
) {
  if (!row || row.weekendImplied == null || row.mondayOpen == null || row.check == null) return null
  const source = row.anchored ? 'Anchored on Solana.' : 'Reconstructed from the chart, no anchor.'
  return `${source} ${row.friday}: weekend print ${usd(row.weekendImplied)}. Monday opened at ${usd(row.mondayOpen)}. Check ${signed(row.check)}.`
}

export function dailyLine(
  asset: SessionAsset,
  book: { weeks: number; medianGap: number; medianCheck: number | null } | null,
) {
  if (asset.gap == null || !book || book.weeks < 2) return null
  const fromMedian = asset.gap - book.medianGap
  const monday =
    book.medianCheck == null ? '' : ` Its Mondays moved a median of ${signed(book.medianCheck)}.`
  return `${asset.ticker} is ${signed(asset.gap)} from the close. Across ${book.weeks} weekends the median gap was ${signed(book.medianGap)}. Today is ${signed(fromMedian)} from that median.${monday}`
}

export function sinceLine(asset: SessionAsset, visit: { at: number; gaps: Record<string, number> } | null) {
  if (!visit || asset.gap == null) return null
  const previous = visit.gaps[asset.id]
  if (previous == null) return null
  const elapsed = Date.now() - visit.at
  if (elapsed < 15 * 60 * 1000) return null
  const hours = Math.max(1, Math.round(elapsed / (60 * 60 * 1000)))
  const when = hours < 36 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`
  return `Opened ${when}, ${asset.ticker} was ${signed(previous)}. It is ${signed(asset.gap)} now.`
}
