import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const dataDir = resolve(root, 'data')

/** Stable snapshot document version. Bump only if the JSON shape changes. */
export const SNAPSHOT_SCHEMA_VERSION = 1 as const

export type SnapshotEndpoint = {
  path: string
  ok: boolean
  cached: boolean
  at: string
  status?: number
  error?: string
  body?: unknown
}

export type SnapshotDocument = {
  schemaVersion: typeof SNAPSHOT_SCHEMA_VERSION
  capturedAt: string
  ok: boolean
  error?: string
  endpoints: SnapshotEndpoint[]
  desk: unknown | null
}

export function snapshotFileName(capturedAt: Date) {
  return `${capturedAt.toISOString().replace(/:/g, '-')}.json`
}

export function writeSnapshot(payload: SnapshotDocument, capturedAt = new Date()) {
  const day = capturedAt.toISOString().slice(0, 10)
  const dir = join(dataDir, day)
  mkdirSync(dir, { recursive: true })
  const name = snapshotFileName(capturedAt)
  const file = join(dir, name)
  writeFileSync(file, `${JSON.stringify(payload)}\n`, 'utf8')
  return { day, file, relative: `data/${day}/${name}` }
}

function capturedAtFromName(name: string) {
  const stem = name.replace(/\.json$/, '')
  const match = stem.match(/^(\d{4}-\d{2}-\d{2}T)(\d{2})-(\d{2})-(\d{2}\.\d{3}Z)$/)
  if (!match) return stem
  return `${match[1]}${match[2]}:${match[3]}:${match[4]}`
}

export type SnapshotInfo = {
  capturedAt: string
  path: string
  bytes: number
}

export function listSnapshots(): SnapshotInfo[] {
  if (!existsSync(dataDir)) return []
  const out: SnapshotInfo[] = []
  for (const day of readdirSync(dataDir).sort()) {
    const dir = join(dataDir, day)
    if (!statSync(dir).isDirectory()) continue
    if (day !== 'sample' && !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue
    for (const name of readdirSync(dir).sort()) {
      if (!name.endsWith('.json')) continue
      const file = join(dir, name)
      const st = statSync(file)
      if (!st.isFile()) continue
      out.push({
        capturedAt: capturedAtFromName(name),
        path: `data/${day}/${name}`,
        bytes: st.size,
      })
    }
  }
  return out
}
