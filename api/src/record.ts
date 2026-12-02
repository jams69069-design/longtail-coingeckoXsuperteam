import { beginCapture, endCapture } from './coingecko.ts'
import { buildDesk } from './desk.ts'
import { loadEnv } from './env.ts'
import { SNAPSHOT_SCHEMA_VERSION, writeSnapshot, type SnapshotDocument } from './snapshots.ts'

loadEnv()

const INTERVAL_MS = Number(process.env.RECORD_INTERVAL_MS || 15 * 60 * 1000)
const once = process.argv.includes('--once')

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

async function captureOnce() {
  const capturedAt = new Date()
  beginCapture()
  let desk: unknown = null
  let error: string | undefined
  try {
    desk = await buildDesk()
  } catch (err) {
    error = err instanceof Error ? err.message : 'snapshot failed'
    console.error(`snapshot failed: ${error}`)
  }
  const endpoints = endCapture()
  const payload: SnapshotDocument = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    capturedAt: capturedAt.toISOString(),
    ok: error == null,
    ...(error ? { error } : {}),
    endpoints: endpoints.map((endpoint) => ({
      path: endpoint.path,
      ok: endpoint.ok,
      cached: endpoint.cached,
      at: endpoint.at,
      ...(endpoint.status != null ? { status: endpoint.status } : {}),
      ...(endpoint.error ? { error: endpoint.error } : {}),
      ...(endpoint.body !== undefined ? { body: endpoint.body } : {}),
    })),
    desk,
  }
  const file = writeSnapshot(payload, capturedAt)
  const failed = endpoints.filter((endpoint) => !endpoint.ok).length
  console.log(`wrote ${file.relative} endpoints=${endpoints.length} failed=${failed} desk=${error == null ? 'ok' : 'error'}`)
  return file
}

async function main() {
  console.log(`recorder interval=${INTERVAL_MS}ms schema=v${SNAPSHOT_SCHEMA_VERSION} data=data/`)
  if (once) {
    await captureOnce()
    return
  }
  for (;;) {
    const started = Date.now()
    try {
      await captureOnce()
    } catch (err) {
      console.error(err instanceof Error ? err.message : err)
    }
    const wait = Math.max(INTERVAL_MS - (Date.now() - started), 5_000)
    await sleep(wait)
  }
}

function shutDown() {
  console.log('recorder stopping')
  process.exit(0)
}

process.on('SIGINT', shutDown)
process.on('SIGTERM', shutDown)

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
