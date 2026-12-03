import { useEffect, useState } from 'react'

export type Bulletin = {
  v: number
  kind: string
  capturedAt: string
  compareTo: string | null
  text: string
  gaps: { id: string; ticker: string; gap: number }[]
  insights: { title: string; description: string; relatedCoinIds: string[]; postedAt: string }[]
}

export type BulletinsResponse = {
  generatedAt: string
  bulletins: Record<'open' | 'close' | 'weekend' | 'live', Bulletin | null>
}

export type AnchorRow = {
  signature: string
  hash: string
  memo: string
  cluster: string
  kind: string
  snapshotFile: string
  snapshotSha256: string
  capturedAt: string
  anchoredAt: string
  slot: number
  record: import('./verify.ts').Json
  verification: { hashMatches: boolean; snapshotMatches: boolean | null }
}

export type MintRow = { assetId: string; tokenId: string | null; symbol: string | null; issuer: string | null; mint: string }

export type Loaded<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T }

export function useApi<T>(path: string): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' })
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api${path}`, { signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json()) as T & { message?: string }
        if (!response.ok) throw new Error(body.message || `La API respondió ${response.status}.`)
        setState({ status: 'ready', data: body })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({ status: 'error', message: error instanceof Error ? error.message : 'La API no respondió.' })
      })
    return () => controller.abort()
  }, [path])
  return state
}

export type BackfillSummary = {
  weekends: number
  meanAbsErrorImpliedPct: number | null
  meanAbsErrorBaselinePct: number | null
  medianAbsErrorImpliedPct: number | null
  medianAbsErrorBaselinePct: number | null
  impliedBeatsBaseline: number
  directionCounted: number
  directionHits: number
  directionHitRate: number | null
}

export type BackfillPoint = { t: string; price: number }

export type BackfillResult =
  | { assetId: string; status: 'skipped'; reason: string }
  | {
      assetId: string
      status: 'ok'
      fridayClose: BackfillPoint
      sundayImplied: BackfillPoint
      mondayOpenProxy: BackfillPoint
      impliedMovePct: number
      actualMovePct: number
      mondayCheckPct: number
      impliedErrorPct: number
      baselineErrorPct: number
      directionHit: boolean | null
      impliedBeatsBaseline: boolean
    }

export type BackfillResponse = {
  schemaVersion: number
  generatedAt: string
  source: string
  methodology: Record<string, string>
  window: { from: string | null; to: string | null }
  assets: {
    id: string
    ticker: string
    name: string | null
    points: number
    firstPoint: string | null
    lastPoint: string | null
    error: string | null
    summary: BackfillSummary
  }[]
  weekends: {
    lastTradingDay: string
    firstTradingDay: string
    holidayShifted: boolean
    fridayClose: string
    sundayImplied: string
    mondayOpenProxy: string
    results: BackfillResult[]
  }[]
  summary: BackfillSummary
}
