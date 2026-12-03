import { useEffect, useState } from 'react'

import type { Desk, SessionAsset } from './data.ts'

export type MemoRef = { cluster: string; signature: string; blockTime: number | null }
export type LedgerRow = {
  friday: string
  id: string
  anchored: boolean
  weekendImplied: number | null
  mondayOpen: number | null
  check: number | null
}

export type BookName = {
  weeks: number
  medianGap: number
  medianCheck: number | null
}

export type Book = {
  weeks: number
  medianCheck: number | null
  names: Record<string, BookName>
}

export type DeskBody = Desk & {
  frozenAt?: string
  hash?: string
  memo?: MemoRef | null
  ledger?: LedgerRow[]
  book?: Book
}

export type DeskState = {
  status: 'loading' | 'ready' | 'error'
  body: DeskBody | null
  message: string
}

async function pull(path: string, signal: AbortSignal) {
  const response = await fetch(path, { signal })
  const body = (await response.json()) as DeskBody & { message?: string }
  return { response, body }
}

const API_COPY: Record<string, string> = {
  'Todavía no hay fin de semana guardado.': 'No weekend is saved yet.',
  'No existe esa ruta.': 'That route does not exist.',
  'CoinGecko no respondió.': 'CoinGecko did not respond.',
}

function shown(message: string | undefined) {
  if (!message) return 'CoinGecko did not respond.'
  return API_COPY[message] ?? message
}

export function priorRow(body: DeskBody, asset: SessionAsset) {
  const rows = (body.ledger ?? []).filter((row) => row.id === asset.id && row.check != null && row.mondayOpen != null)
  rows.sort((a, b) => (a.friday < b.friday ? 1 : a.friday > b.friday ? -1 : 0))
  return rows[0] ?? null
}

export function useLiveDesk(stockIds: string[] | null) {
  const key = stockIds == null ? null : stockIds.join(',')
  const [state, setState] = useState<DeskState>({ status: 'loading', body: null, message: 'Loading…' })
  useEffect(() => {
    if (key == null) return
    const controller = new AbortController()
    const query = key ? `?ids=${encodeURIComponent(key)}` : ''
    pull('/api/weekend', controller.signal)
      .then(async (weekend) => {
        if (controller.signal.aborted) return
        if (weekend.response.ok) {
          setState({ status: 'ready', body: weekend.body, message: '' })
          return
        }
        const desk = await pull(`/api/desk${query}`, controller.signal)
        if (controller.signal.aborted) return
        if (desk.response.ok) {
          setState({ status: 'ready', body: desk.body, message: '' })
          return
        }
        const message = desk.response.status === 503 ? weekend.body.message : desk.body.message
        throw new Error(shown(message))
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({
          status: 'error',
          body: null,
          message: error instanceof Error ? error.message : 'CoinGecko did not respond.',
        })
      })
    return () => controller.abort()
  }, [key])
  return state
}

export function capturedAt(body: DeskBody) {
  return body.frozenAt ?? body.fetchedAt
}

export function ledgerRow(body: DeskBody, asset: SessionAsset) {
  const friday = asset.closeAt?.slice(0, 10)
  return (body.ledger ?? []).find((row) => row.id === asset.id && (friday == null || row.friday === friday)) ?? null
}
