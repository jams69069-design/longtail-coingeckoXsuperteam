import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'

import { fetchSnapshot, type Snapshot } from './desk.ts'
import { loadEnv } from './env.ts'
import { PoolShapeError, readPool } from './onchain.ts'
import { captureFile, samplesDir } from './paths.ts'
import { etDate, etParts, lastSessionClose } from './session.ts'

function writeJson(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

export function writeSamples(snap: Snapshot) {
  mkdirSync(samplesDir, { recursive: true })
  writeJson(`${samplesDir}/rwa-markets.json`, snap.markets)
  const first = Object.values(snap.assets)[0]
  if (!first) return
  writeJson(`${samplesDir}/rwa-market-chart.json`, first.chart)
  writeJson(`${samplesDir}/token-pools.json`, first.pools)
  writeJson(`${samplesDir}/token-trades.json`, first.tradesSample)
}

function isDirectRun() {
  const entry = process.argv[1]
  return Boolean(entry) && import.meta.url === pathToFileURL(entry).href
}

export async function main() {
  loadEnv()
  const now = Date.now()
  const snap = await fetchSnapshot(now)
  writeSamples(snap)
  for (const raw of Object.values(snap.assets)) {
    if ('stop' in readPool(raw.pools)) throw new PoolShapeError()
  }
  const closeAtMs = lastSessionClose(now)
  const close = etParts(closeAtMs)
  if (close.weekday !== 'Fri' || etDate(now) !== etDate(closeAtMs)) {
    console.error('capture solo escribe el archivo del viernes, después de la campana.')
    process.exit(1)
  }
  const path = captureFile(etDate(closeAtMs))
  const assets = Object.fromEntries(
    Object.entries(snap.assets).map(([id, raw]) => {
      const { tradesSample: _sample, ...rest } = raw
      return [id, rest]
    }),
  )
  writeJson(path, { ...snap, assets })
  console.log(path)
}

if (isDirectRun()) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
