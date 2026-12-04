import { useEffect, useMemo, useState } from 'react'

import type { CoinChoice, StockChoice, Watch } from '../lib/watch.ts'

const LIMIT = 16

type Kind = 'stocks' | 'cryptos'

export function Onboard({
  stocks,
  cryptos,
  initial,
  message,
  canClose,
  onDone,
  onClose,
}: {
  stocks: StockChoice[]
  cryptos: CoinChoice[]
  initial: Watch
  message: string
  canClose: boolean
  onDone: (watch: Watch, guide: boolean) => void
  onClose: () => void
}) {
  const [kind, setKind] = useState<Kind>('stocks')
  const [pickedStocks, setPickedStocks] = useState(initial.stocks)
  const [pickedCryptos, setPickedCryptos] = useState(initial.cryptos)
  const [query, setQuery] = useState('')
  const [remoteCoins, setRemoteCoins] = useState<CoinChoice[]>([])

  useEffect(() => {
    const trimmed = query.trim()
    if (kind !== 'cryptos' || trimmed.length < 2) {
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      fetch(`/api/catalog?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal })
        .then(async (res) => {
          if (!res.ok) return
          const body = (await res.json()) as { cryptos?: CoinChoice[] }
          if (!controller.signal.aborted) {
            setRemoteCoins(body.cryptos ?? [])
          }
        })
        .catch(() => {})
    }, 250)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [kind, query])

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (kind === 'stocks') {
      return stocks.filter((item) => `${item.ticker} ${item.name}`.toLowerCase().includes(needle)).slice(0, 40)
    }
    const local = cryptos.filter((item) => `${item.ticker} ${item.name}`.toLowerCase().includes(needle))
    if (needle.length < 2) return local.slice(0, 40)
    const seen = new Set(local.map((c) => c.id))
    const merged = [...local]
    for (const item of remoteCoins) {
      if (!seen.has(item.id)) {
        seen.add(item.id)
        merged.push(item)
      }
    }
    return merged.slice(0, 40)
  }, [kind, stocks, cryptos, remoteCoins, query])

  const picked = kind === 'stocks' ? pickedStocks : pickedCryptos

  function toggle(id: string) {
    const update = kind === 'stocks' ? setPickedStocks : setPickedCryptos
    update((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id)
      if (current.length >= LIMIT) return current
      return [...current, id]
    })
  }

  const allCoins = useMemo(() => {
    const map = new Map<string, CoinChoice>()
    for (const c of cryptos) map.set(c.id, c)
    for (const c of remoteCoins) if (!map.has(c.id)) map.set(c.id, c)
    return map
  }, [cryptos, remoteCoins])

  const chips = [
    ...pickedStocks.map((id) => ({ id, ticker: stocks.find((item) => item.id === id)?.ticker ?? id, kind: 'stocks' as const })),
    ...pickedCryptos.map((id) => ({ id, ticker: allCoins.get(id)?.ticker ?? id, kind: 'cryptos' as const })),
  ]

  return (
    <div className="onboard">
      <section className="onboard-copy">
        <p className="kicker">MacroStrategy</p>
        <h1>One asset. One side. Every day.</h1>
        <p className="onboard-lead">
          Tokenized stocks keep trading on Solana after New York closes, and any CoinGecko crypto gets the same 5-factor tape and conviction read.
        </p>
        <p className="onboard-lead">Pick up to 16 names per list. Search any CoinGecko coin under Cryptos.</p>
        {chips.length > 0 ? (
          <div className="chips" aria-label="Following">
            {chips.map((chip) => (
              <button key={`${chip.kind}-${chip.id}`} type="button" className="chip" onClick={() => {
                const update = chip.kind === 'stocks' ? setPickedStocks : setPickedCryptos
                update((current) => current.filter((item) => item !== chip.id))
              }}>
                {chip.ticker}
                <span aria-hidden="true">×</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="onboard-lead">Nothing picked yet.</p>
        )}
      </section>
      <section className="picker">
        <div className="picker-bar">
          <div className="mode-switch" role="group" aria-label="List">
            <button type="button" className={kind === 'stocks' ? 'on' : ''} onClick={() => { setKind('stocks'); setQuery('') }}>
              Stocks
            </button>
            <button type="button" className={kind === 'cryptos' ? 'on' : ''} onClick={() => { setKind('cryptos'); setQuery('') }}>
              Cryptos
            </button>
          </div>
          <p className="onboard-count">
            {pickedStocks.length} stocks · {pickedCryptos.length} coins
          </p>
        </div>
        <input
          className="onboard-search"
          value={query}
          placeholder={kind === 'stocks' ? 'Search a stock' : 'Search any coin on CoinGecko'}
          aria-label="Search"
          onChange={(event) => setQuery(event.target.value)}
        />
        {message ? <p className="book-wait">{message}</p> : null}
        <div className="picker-list">
          {shown.length === 0 ? <p className="onboard-lead">No name matches.</p> : null}
          {shown.map((item) => {
            const on = picked.includes(item.id)
            return (
              <button key={item.id} type="button" className={on ? 'picker-row on' : 'picker-row'} aria-pressed={on} onClick={() => toggle(item.id)}>
                <b>{item.ticker}</b>
                <span>{item.name}</span>
                <i>{on ? 'In' : 'Add'}</i>
              </button>
            )
          })}
        </div>
        <footer className="onboard-bar">
          {canClose ? (
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => onDone({ stocks: [], cryptos: ['bitcoin', 'ethereum', 'solana'] }, false)}>
              Use the leading names
            </button>
          )}
          <button
            type="button"
            className="btn ink"
            onClick={() => onDone({ stocks: pickedStocks, cryptos: pickedCryptos }, !canClose)}
          >
            {canClose ? 'Save' : 'Open the book'}
          </button>
        </footer>
      </section>
    </div>
  )
}
