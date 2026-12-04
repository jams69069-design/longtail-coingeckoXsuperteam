import type { SessionAsset } from './data.ts'
import { signed, usd } from './format.ts'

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
