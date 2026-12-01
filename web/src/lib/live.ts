import { useEffect, useState } from 'react'

import type { Asset, Company } from './data.ts'

export type DeskState = {
  status: 'loading' | 'ready' | 'error'
  assets: Asset[]
  companies: Company[]
  message: string
  fetchedAt: string | null
}

const initial: DeskState = {
  status: 'loading',
  assets: [],
  companies: [],
  message: 'Consultando CoinGecko…',
  fetchedAt: null,
}

export function useLiveDesk() {
  const [state, setState] = useState<DeskState>(initial)
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/desk', { signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json()) as { message?: string; assets?: Asset[]; companies?: Company[]; fetchedAt?: string }
        if (!response.ok) throw new Error(body.message || 'CoinGecko no respondió.')
        setState({
          status: 'ready',
          assets: body.assets ?? [],
          companies: body.companies ?? [],
          message: '',
          fetchedAt: body.fetchedAt ?? null,
        })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({
          status: 'error',
          assets: [],
          companies: [],
          message: error instanceof Error ? error.message : 'CoinGecko no respondió.',
          fetchedAt: null,
        })
      })
    return () => controller.abort()
  }, [])
  return state
}
