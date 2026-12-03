import { readLedger } from './open.ts'
import { readJson, weekendDays, weekendFile } from './paths.ts'

export type NameBook = {
  weeks: number
  medianGap: number
  medianCheck: number | null
}

export type Book = {
  weeks: number
  medianCheck: number | null
  names: Record<string, NameBook>
}

export function median(values: number[]) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const right = sorted[mid]
  if (right == null) return null
  if (sorted.length % 2 === 1) return right
  const left = sorted[mid - 1]
  if (left == null) return right
  return (left + right) / 2
}

export function readBook(): Book {
  const gaps = new Map<string, number[]>()
  const days = new Set<string>()
  for (const day of weekendDays()) {
    const file = readJson<{ assets?: { id?: string; gap?: number | null }[] }>(weekendFile(day))
    const assets = file?.assets ?? []
    let counted = false
    for (const asset of assets) {
      if (!asset.id || typeof asset.gap !== 'number' || !Number.isFinite(asset.gap)) continue
      const list = gaps.get(asset.id) ?? []
      list.push(asset.gap)
      gaps.set(asset.id, list)
      counted = true
    }
    if (counted) days.add(day)
  }
  const checks = new Map<string, number[]>()
  const allChecks: number[] = []
  for (const row of readLedger()) {
    if (typeof row.check !== 'number' || !Number.isFinite(row.check)) continue
    const list = checks.get(row.id) ?? []
    list.push(row.check)
    checks.set(row.id, list)
    allChecks.push(row.check)
  }
  const names: Record<string, NameBook> = {}
  for (const [id, list] of gaps) {
    const medianGap = median(list)
    if (medianGap == null) continue
    names[id] = {
      weeks: list.length,
      medianGap,
      medianCheck: median(checks.get(id) ?? []),
    }
  }
  return { weeks: days.size, medianCheck: median(allChecks), names }
}
