import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

import { cg } from './coingecko.ts'
import { loadEnv } from './env.ts'
import { ledgerFile, memoFile, readJson, signedFriday, weekendFile } from './paths.ts'
import { nearest, nextSessionOpen } from './session.ts'
import type { SessionAsset } from './types.ts'

export type LedgerRow = {
  friday: string
  id: string
  anchored: boolean
  weekendImplied: number | null
  mondayOpen: number | null
  check: number | null
}

type WeekendFile = {
  closeAt: string
  assets: SessionAsset[]
}

function isDirectRun() {
  const entry = process.argv[1]
  return Boolean(entry) && import.meta.url === pathToFileURL(entry).href
}

export function readLedger() {
  const rows = readJson<LedgerRow[]>(ledgerFile)
  return Array.isArray(rows) ? rows : []
}

export async function main() {
  loadEnv()
  const friday = signedFriday()
  if (!friday) {
    console.error('No hay un fin de semana firmado. Un finde reconstruido no se califica con open.')
    process.exit(1)
  }
  const weekend = readJson<WeekendFile>(weekendFile(friday))
  if (!weekend) {
    console.error('No está el fin de semana.')
    process.exit(1)
  }
  const closeAtMs = Date.parse(weekend.closeAt)
  const openAt = nextSessionOpen(closeAtMs)
  const anchored = existsSync(memoFile(friday))
  const rows: LedgerRow[] = []
  for (const asset of weekend.assets) {
    const chart = await cg<{ tokenized_prices?: [number, number][] }>(`/rwas/${asset.id}/market_chart?days=8&interval=hourly`)
    const found = nearest(chart.tokenized_prices ?? [], openAt, 'after')
    const mondayOpen = found != null && Number.isFinite(found) ? found : null
    const weekendImplied = asset.priceNow != null && asset.priceNow > 0 ? asset.priceNow : null
    const check =
      weekendImplied != null && mondayOpen != null && mondayOpen > 0
        ? (100 * (mondayOpen - weekendImplied)) / weekendImplied
        : null
    rows.push({ friday, id: asset.id, anchored, weekendImplied, mondayOpen, check })
  }
  const kept = readLedger().filter((row) => row.friday !== friday)
  mkdirSync(dirname(ledgerFile), { recursive: true })
  writeFileSync(ledgerFile, `${JSON.stringify([...kept, ...rows], null, 2)}\n`)
  console.log(ledgerFile)
}

if (isDirectRun()) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
