import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

export function captureFile(day: string) {
  return join(repoRoot, 'data/captures', `${day}.json`)
}

export function weekendFile(day: string) {
  return join(repoRoot, 'data/weekends', `${day}.json`)
}

export function memoFile(day: string) {
  return join(repoRoot, 'data/weekends', `${day}.memo.json`)
}

export function cryptoFile(day: string) {
  return join(repoRoot, 'data/weekends', `${day}.crypto.json`)
}

export const cryptoLedgerFile = join(repoRoot, 'data/crypto-ledger.json')

export const ledgerFile = join(repoRoot, 'data/ledger.json')
export const distDir = join(repoRoot, 'web/dist')
export const samplesDir = join(repoRoot, 'data/samples')
export const weekendsDir = join(repoRoot, 'data/weekends')

export function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

export function weekendDays() {
  if (!existsSync(weekendsDir)) return []
  return readdirSync(weekendsDir)
    .map((name) => /^(\d{4}-\d{2}-\d{2})\.json$/.exec(name)?.[1] ?? null)
    .filter((day): day is string => day != null)
    .sort()
}

export function latestFriday() {
  return weekendDays().at(-1) ?? null
}

export function signedFriday() {
  const days = weekendDays()
  for (let i = days.length - 1; i >= 0; i -= 1) {
    const day = days[i]
    if (!day) continue
    const memo = readJson<{ signature?: string }>(memoFile(day))
    if (memo?.signature) return day
  }
  return null
}
