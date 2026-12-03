import { useEffect, useRef, useState } from 'react'

import type { SessionAsset } from './lib/data.ts'
import { downloadCard, downloadCsv } from './lib/exportDesk.ts'
import { signed, usd } from './lib/format.ts'
import { capturedAt, ledgerRow, priorRow, useLiveDesk, type DeskBody } from './lib/live.ts'
import { gsap, prefersReducedMotion, useGSAP } from './lib/motion.ts'
import { dailyLine, priorLine, sinceLine } from './lib/script.ts'
import { readWatch, writeWatch, type CoinChoice, type StockChoice, type Watch } from './lib/watch.ts'
import { Onboard } from './ui/Onboard.tsx'
import { EMPTY_MOOD, type NewsMood } from './lib/mood.ts'
import { Brand } from './ui/Brand.tsx'
import { Decision, Rail, easyOf, readOf } from './ui/Read.tsx'
import { TapeChart } from './ui/Tape.tsx'
import { Tour } from './ui/Tour.tsx'

type Mode = 'easy' | 'advanced'

function storedMode(): Mode {
  const query = new URLSearchParams(window.location.search).get('mode')
  if (query === 'advanced' || query === 'easy') return query
  return localStorage.getItem('macro-mode') === 'advanced' ? 'advanced' : 'easy'
}

const SESSION = { open: 'Session', closed: 'After hours', weekend: 'Weekend' } as const

function dash(value: number | null, text: string) {
  return value == null ? '—' : text
}

function mondayText(body: DeskBody, asset: SessionAsset) {
  const row = ledgerRow(body, asset)
  if (!row) return '—'
  if (!row.anchored) return 'reconstructed, no anchor'
  return dash(row.check, signed(row.check ?? 0))
}

export default function App() {
  const [watch, setWatch] = useState<Watch | null>(readWatch)
  const [editing, setEditing] = useState(false)
  const [catalog, setCatalog] = useState<{ stocks: StockChoice[]; cryptos: CoinChoice[] } | null>(null)
  const [catalogMessage, setCatalogMessage] = useState('')
  const desk = useLiveDesk(watch && !editing ? watch.stocks : null)
  const root = useRef<HTMLDivElement>(null)
  const body = desk.body
  const assets = body?.assets ?? []
  const [assetId, setAssetId] = useState('')
  const [copied, setCopied] = useState(false)
  const [mode, setMode] = useState<Mode>(storedMode)
  const [tourOpen, setTourOpen] = useState(false)
  const [coinId, setCoinId] = useState('')
  const [focus, setFocus] = useState<'stock' | 'coin'>('stock')
  const [visit, setVisit] = useState<{ at: number; gaps: Record<string, number> } | null>(null)
  const [headlines, setHeadlines] = useState<{ title: string; url: string; source: string }[]>([])
  const [mood, setMood] = useState<NewsMood>(EMPTY_MOOD)
  const [community, setCommunity] = useState<{ mood: NewsMood; detail: string }>({
    mood: EMPTY_MOOD,
    detail: 'Loading the community…',
  })
  const asset = assets.find((item) => item.id === assetId) ?? assets[0]
  const coins = (catalog?.cryptos ?? []).filter((item) => watch?.cryptos.includes(item.id))
  const coin = coins.find((item) => item.id === coinId) ?? null

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/catalog', { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as { stocks?: StockChoice[]; cryptos?: CoinChoice[]; message?: string }
        if (!response.ok || !payload.stocks || !payload.cryptos) {
          setCatalogMessage(payload.message || 'CoinGecko did not respond.')
          return
        }
        setCatalog({ stocks: payload.stocks, cryptos: payload.cryptos })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
        setCatalogMessage('CoinGecko did not respond.')
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (assetId || assets.length === 0) return
    const names = body?.book?.names ?? {}
    const distance = (item: SessionAsset) => {
      if (item.gap == null) return -1
      const medianGap = names[item.id]?.medianGap
      return medianGap == null ? Math.abs(item.gap) : Math.abs(item.gap - medianGap)
    }
    const sided = assets.filter((item) => item.tape?.side)
    const pooled = assets.filter((item) => item.pool.address)
    const universe = sided.length > 0 ? sided : pooled.length > 0 ? pooled : assets
    const lead = universe.reduce((best, item) => {
      if (sided.length > 0) return (item.tape?.score ?? 0) > (best.tape?.score ?? 0) ? item : best
      return distance(item) > distance(best) ? item : best
    })
    setAssetId(lead.id)
  }, [assetId, assets, body?.book])

  const gapKey = assets.map((item) => `${item.id}:${item.gap ?? ''}`).join('|')
  useEffect(() => {
    if (!gapKey) return
    const raw = localStorage.getItem('macro-visit')
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { at?: number; gaps?: Record<string, number> }
        if (parsed.at && parsed.gaps) setVisit({ at: parsed.at, gaps: parsed.gaps })
      } catch {
        setVisit(null)
      }
    }
    const gaps: Record<string, number> = {}
    for (const item of assets) if (item.gap != null) gaps[item.id] = item.gap
    localStorage.setItem('macro-visit', JSON.stringify({ at: Date.now(), gaps }))
  }, [gapKey, assets])

  useEffect(() => {
    if (desk.status !== 'ready') return
    const tour = new URLSearchParams(window.location.search).get('tour')
    if (tour === '0') return
    if (tour === '1' || !localStorage.getItem('macro-tour')) setTourOpen(true)
  }, [desk.status])

  useEffect(() => {
    const coin = focus === 'coin' && coinId ? coinId : asset?.coinId
    if (!coin) {
      setHeadlines([])
      setMood(EMPTY_MOOD)
      return
    }
    const controller = new AbortController()
    fetch(`/api/news?coin=${encodeURIComponent(coin)}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as { headlines?: { title: string; url: string; source: string }[]; mood?: NewsMood }
        if (controller.signal.aborted) return
        if (!response.ok) {
          setHeadlines([])
          setMood(EMPTY_MOOD)
          return
        }
        setHeadlines(payload.headlines ?? [])
        setMood(payload.mood ?? EMPTY_MOOD)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
        setHeadlines([])
        setMood(EMPTY_MOOD)
      })
    return () => controller.abort()
  }, [asset?.coinId, focus, coinId])

  useEffect(() => {
    const symbol = focus === 'coin' && coin ? coin.ticker : asset?.ticker
    const kind = focus === 'coin' && coin ? 'crypto' : 'stock'
    if (!symbol) {
      setCommunity({ mood: EMPTY_MOOD, detail: 'No symbol for this name. The needle stays in the middle.' })
      return
    }
    const controller = new AbortController()
    const query = new URLSearchParams({ symbol, kind })
    fetch(`/api/community?${query}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as { mood?: NewsMood; detail?: string; message?: string }
        if (controller.signal.aborted) return
        if (!response.ok || !payload.mood) {
          setCommunity({ mood: EMPTY_MOOD, detail: payload.message || 'The community stream did not respond.' })
          return
        }
        setCommunity({ mood: payload.mood, detail: payload.detail || 'Stocktwits.' })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
        setCommunity({ mood: EMPTY_MOOD, detail: 'The community stream did not respond.' })
      })
    return () => controller.abort()
  }, [focus, coin, asset?.ticker])

  const prior = asset && body ? priorLine(priorRow(body, asset)) : null
  const nameBook = asset && body?.book ? (body.book.names[asset.id] ?? null) : null
  const daily = asset ? dailyLine(asset, nameBook) : null
  const since = asset ? sinceLine(asset, visit) : null
  const read = asset ? readOf(asset, coin, focus) : null
  const plain = asset ? easyOf(asset, coin, focus, mood, community.mood) : null
  const note = since || daily || prior
  const script = read
    ? [mode === 'easy' && plain ? plain.say : read.say, mode === 'easy' ? null : note, 'Data by Coingecko API'].filter(Boolean).join('\n')
    : ''
  const session = body ? SESSION[body.session] : 'Session book'
  const explorer =
    body?.memo?.signature != null
      ? `https://explorer.solana.com/tx/${body.memo.signature}${body.memo.cluster === 'devnet' ? '?cluster=devnet' : ''}`
      : null

  async function copy() {
    if (!script) return
    await navigator.clipboard.writeText(script)
    setCopied(true)
  }

  function choose(next: Mode) {
    setMode(next)
    localStorage.setItem('macro-mode', next)
  }

  function closeTour() {
    localStorage.setItem('macro-tour', '1')
    setTourOpen(false)
  }

  function saveWatch(next: Watch, guide: boolean) {
    writeWatch(next)
    setWatch(next)
    setEditing(false)
    setAssetId('')
    setCoinId('')
    if (guide) setTourOpen(true)
  }

  useGSAP(
    () => {
      if (!body || prefersReducedMotion()) return
      gsap.from('.pnl', { y: 18, opacity: 0, duration: 0.45, ease: 'power3.out', clearProps: 'transform,opacity' })
      gsap.from('.ledger tbody tr', { y: 12, duration: 0.4, stagger: 0.03, delay: 0.12, ease: 'power2.out', clearProps: 'transform' })
    },
    { scope: root, dependencies: [body?.fetchedAt, body?.frozenAt] },
  )

  useGSAP(
    () => {
      if (mode !== 'advanced' || prefersReducedMotion()) return
      gsap.from('.desk', { y: 16, opacity: 0, duration: 0.45, ease: 'power3.out', clearProps: 'transform,opacity' })
    },
    { scope: root, dependencies: [mode] },
  )

  if (!watch || editing) {
    return (
      <Onboard
        stocks={catalog?.stocks ?? []}
        cryptos={catalog?.cryptos ?? []}
        initial={watch ?? { stocks: [], cryptos: [] }}
        message={catalog ? '' : catalogMessage || 'Loading the names…'}
        canClose={Boolean(watch)}
        onClose={() => setEditing(false)}
        onDone={saveWatch}
      />
    )
  }

  const tape =
    focus === 'coin' && coin
      ? { pool: null, coin: coin.id, label: coin.ticker }
      : { pool: asset?.pool.address ?? null, coin: null, label: asset ? `${asset.ticker} pool` : 'pool' }

  return (
    <div className={`book mode-${mode}`} ref={root}>
      <div className="frame">
      <header className="book-top">
        <div className="book-mark">
          <Brand />
          <span className={`book-session ${body?.session ?? ''}`}>
            <i />
            {session}
          </span>
          <p className="product-line">Daily tape on the pool. Long, short, or wait. Week and month sit beside it.</p>
        </div>
        <div className="book-tools">
          <div className="mode-switch" role="group" aria-label="Mode" data-tour="mode">
            <button type="button" aria-pressed={mode === 'easy'} className={mode === 'easy' ? 'on' : ''} onClick={() => choose('easy')}>
              Easy
            </button>
            <button type="button" aria-pressed={mode === 'advanced'} className={mode === 'advanced' ? 'on' : ''} onClick={() => choose('advanced')}>
              Advanced
            </button>
          </div>
          <button type="button" className="btn" onClick={() => setEditing(true)} disabled={!catalog}>
            Following
          </button>
          <button type="button" className="btn" onClick={() => setTourOpen(true)} disabled={!asset}>
            Guide
          </button>
        </div>
      </header>

      {desk.status !== 'ready' || !asset || !body ? (
        <p className="book-wait">{desk.message || 'Loading the book…'}</p>
      ) : (
        <div className="read">
          <Rail
            assets={assets}
            selectedId={asset.id}
            coins={coins}
            coinId={coin?.id ?? ''}
            focus={focus}
            onPick={(id) => {
              setAssetId(id)
              setFocus('stock')
              setCopied(false)
            }}
            onPickCoin={(id) => {
              setCoinId((current) => (current === id ? '' : id))
              setFocus((current) => (current === 'coin' && coinId === id ? 'stock' : 'coin'))
              setCopied(false)
            }}
          />
          <div className="stage">
            <section className="block">
              {mode === 'advanced' ? <p className="block-kicker">Call</p> : null}
              <Decision asset={asset} coin={coin} focus={focus} mood={mood} community={community} mode={mode} />
            </section>
            {mode === 'advanced' ? (
              <section className="block">
                <p className="block-kicker">Tape</p>
                <TapeChart pool={tape.pool} coin={tape.coin} label={tape.label} />
              </section>
            ) : null}
            {mode === 'advanced' && focus === 'stock' && asset.tape ? (
              <section className="block">
                <p className="block-kicker">Score</p>
                <ul className="score">
                  {(
                    [
                      ['Manipulation', asset.tape.factors.manipulation, 25],
                      ['Structure', asset.tape.factors.structure, 25],
                      ['Zone', asset.tape.factors.zone, 20],
                      ['POI', asset.tape.factors.poi, 15],
                      ['Volume', asset.tape.factors.volume, 15],
                    ] as const
                  ).map(([name, value, cap]) => (
                    <li key={name}>
                      <span>{name}</span>
                      <b>
                        {value}
                        <small>/{cap}</small>
                      </b>
                      <i>
                        <span style={{ width: `${(value / cap) * 100}%` }} />
                      </i>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            {mode === 'advanced' ? (
              <section className="block">
                <p className="block-kicker">Headlines</p>
                <div className="news" aria-label="News">
                  {headlines.length === 0 ? (
                    <p className="fine">None.</p>
                  ) : (
                    headlines.slice(0, 3).map((item) => (
                      <a key={item.url} href={item.url}>
                        <b>{item.title}</b>
                      </a>
                    ))
                  )}
                </div>
              </section>
            ) : null}
            <div className="book-actions" data-tour="actions">
              <button type="button" className="btn" onClick={() => void copy()}>
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button type="button" className="btn" onClick={() => void downloadCard(asset)}>
                PNG
              </button>
            </div>
            {mode === 'advanced' ? (
              <section className="block">
                <details className="fold">
                  <summary>The weekend book</summary>
                  <section className="ledger">
                    <div className="scroll">
                      <table>
                        <thead>
                          <tr>
                            <th>Ticker</th>
                            <th className="n">Close</th>
                            <th className="n">Solana</th>
                            <th className="n">Gap</th>
                            <th className="n">Issuers</th>
                            <th className="n">Reserve</th>
                            <th className="n">Trades</th>
                            <th className="n">Monday</th>
                          </tr>
                        </thead>
                        <tbody>
                          {assets.map((item) => (
                            <tr
                              key={item.id}
                              className={item.id === asset.id ? 'pick selected' : 'pick'}
                              onClick={() => {
                                setAssetId(item.id)
                                setFocus('stock')
                              }}
                            >
                              <td>
                                <b>{item.ticker}</b>
                              </td>
                              <td className="n">
                                <a href={item.api.chart}>{dash(item.sessionClose, usd(item.sessionClose ?? 0))}</a>
                              </td>
                              <td className="n">
                                <a href={item.api.chart}>{dash(item.priceNow, usd(item.priceNow ?? 0))}</a>
                              </td>
                              <td className={item.gap == null ? 'n' : item.gap >= 0 ? 'n up' : 'n down'}>
                                {dash(item.gap, signed(item.gap ?? 0))}
                              </td>
                              <td className="n">{dash(item.paritySpan, signed(item.paritySpan ?? 0))}</td>
                              <td className="n">
                                <a href={item.api.pools ?? undefined}>
                                  {item.pool.reserveUsd == null || !(item.pool.reserveUsd > 0) ? '—' : usd(item.pool.reserveUsd)}
                                </a>
                              </td>
                              <td className="n">
                                <a href={item.api.trades ?? undefined}>
                                  {item.trades.partial ? 'no cross' : `${item.trades.offHours} / ${item.trades.session}`}
                                </a>
                              </td>
                              <td className="n">{mondayText(body, item)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                  <button type="button" className="btn" onClick={() => downloadCsv(assets, capturedAt(body))}>
                    CSV
                  </button>
                </details>
                <details className="fold">
                  <summary>Where the numbers come from</summary>
                  <p>The gap is the Solana print against the saved New York close. An empty close stays empty.</p>
                  <p>A side comes from the pool tape, not the New York tape. The volume is the pool, not the stock.</p>
                  <p>The shadow is a path past the last closed candle. It is an estimate.</p>
                  <p className="attrib">
                    Data by Coingecko API
                    <span>{explorer ? <a href={explorer}>Memo on Solana</a> : 'Each figure links its request, without the key.'}</span>
                  </p>
                </details>
              </section>
            ) : (
              <p className="attrib">
                Data by Coingecko API
                <span>{explorer ? <a href={explorer}>Memo on Solana</a> : 'Each figure links its request, without the key.'}</span>
              </p>
            )}
          </div>
        </div>
      )}
      </div>
      <Tour open={tourOpen} stamp={`${mode}:${asset?.id ?? ''}:${focus}`} onClose={closeTour} />
    </div>
  )
}
