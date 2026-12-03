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

export type OracleRef = { signature: string; hash: string; slot: number; anchoredAt: string; explorer: string; snapshotFile: string; snapshotSha256: string }

export type OracleAsset =
  | { id: string; ticker: string; status: 'skipped'; reason: string }
  | {
      id: string
      ticker: string
      status: 'ok'
      prediction: number
      baseline: number
      baselineSource: string
      open: number
      impliedMovePct: number
      actualMovePct: number
      impliedErrorPct: number
      baselineErrorPct: number
      directionHit: boolean | null
      impliedBeatsBaseline: boolean
    }

export type OracleWeek = {
  week: string
  lastTradingDay: string
  commitAt: string
  cutoff: string
  openProxyAt: string
  status: 'pending' | 'committed' | 'resolved' | 'missed' | 'unresolved'
  reason?: string
  commit?: OracleRef
  resolve?: OracleRef
  assets: OracleAsset[]
}

export type OracleResponse = {
  schemaVersion: number
  cluster: string
  simulated: boolean
  updatedAt: string
  payer: string | null
  methodology: Record<string, string>
  next: { week: string; commitAt: string; cutoff: string; resolveAfter: string } | null
  scoreboard: {
    weeks: { total: number; resolved: number; committed: number; missed: number; unresolved: number; pending: number }
    summary: BackfillSummary
    assets: { id: string; ticker: string; summary: BackfillSummary }[]
  }
  weeks: OracleWeek[]
}
