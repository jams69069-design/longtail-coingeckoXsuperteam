import { useEffect, useMemo, useRef, useState } from 'react'

import type { SessionAsset } from './lib/data.ts'
import { downloadCard, downloadCsv } from './lib/exportDesk.ts'
import { signed, usd } from './lib/format.ts'
import { introPending, introSeen } from './lib/intro.ts'
import { apiMessage, capturedAt, ledgerRow, priorRow, useLiveDesk, type DeskBody } from './lib/live.ts'
import { gsap, prefersReducedMotion, useGSAP } from './lib/motion.ts'
import { easyOf, readOf } from './lib/read.ts'
import { dailyLine, priorLine, sinceLine } from './lib/script.ts'
import { readWatch, writeWatch, type CoinChoice, type StockChoice, type Watch } from './lib/watch.ts'
import { Intro } from './ui/Intro.tsx'
import { Onboard } from './ui/Onboard.tsx'
import { EMPTY_MOOD, type NewsMood } from './lib/mood.ts'
import { Brand } from './ui/Brand.tsx'
import { Decision, Rail } from './ui/Read.tsx'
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

function readVisit() {
  const raw = localStorage.getItem('macro-visit')
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { at?: number; gaps?: Record<string, number> }
    return parsed.at && parsed.gaps ? { at: parsed.at, gaps: parsed.gaps } : null
  } catch {
    return null
  }
}

function initialTourDismissed() {
  const tour = new URLSearchParams(window.location.search).get('tour')
  if (tour === '0') return true
  if (tour === '1') return false
  return Boolean(localStorage.getItem('macro-tour'))
}

export default function App() {
  const [watch, setWatch] = useState<Watch | null>(readWatch)
  const [entered, setEntered] = useState(() => !introPending())
  const [editing, setEditing] = useState(false)
  const [catalog, setCatalog] = useState<{ stocks: StockChoice[]; cryptos: CoinChoice[] } | null>(null)
  const [catalogMessage, setCatalogMessage] = useState('')
  const desk = useLiveDesk(watch && !editing ? watch.stocks : null)
  const root = useRef<HTMLDivElement>(null)
  const body = desk.body
  const assets = useMemo(() => body?.assets ?? [], [body])
  const [assetId, setAssetId] = useState('')
  const [copied, setCopied] = useState(false)
  const [mode, setMode] = useState<Mode>(storedMode)
  const [tourDismissed, setTourDismissed] = useState(initialTourDismissed)
  const [tourManual, setTourManual] = useState(false)
  const [coinId, setCoinId] = useState('')
  const [focus, setFocus] = useState<'stock' | 'coin'>('stock')
  const [visit] = useState<{ at: number; gaps: Record<string, number> } | null>(readVisit)
  const [newsState, setNewsState] = useState<{
    coin: string
    headlines: { title: string; url: string; source: string }[]
    mood: NewsMood
  }>({ coin: '', headlines: [], mood: EMPTY_MOOD })
  const [communityState, setCommunityState] = useState<{ key: string; mood: NewsMood; detail: string }>({
    key: '',
    mood: EMPTY_MOOD,
    detail: 'Loading the community…',
  })

  const asset = useMemo(() => {
    if (assets.length === 0) return null
    const picked = assets.find((item) => item.id === assetId)
    if (picked) return picked
    const names = body?.book?.names ?? {}
    const distance = (item: SessionAsset) => {
      if (item.gap == null) return -1
      const medianGap = names[item.id]?.medianGap
      return medianGap == null ? Math.abs(item.gap) : Math.abs(item.gap - medianGap)
    }
    const sided = assets.filter((item) => item.tape?.side)
    const pooled = assets.filter((item) => item.pool.address)
    const universe = sided.length > 0 ? sided : pooled.length > 0 ? pooled : assets
    return universe.reduce((best, item) => {
      if (sided.length > 0) return (item.tape?.score ?? 0) > (best.tape?.score ?? 0) ? item : best
      return distance(item) > distance(best) ? item : best
    })
  }, [assets, assetId, body?.book])

  const coins = (catalog?.cryptos ?? []).filter((item) => watch?.cryptos.includes(item.id))
  const coin = coins.find((item) => item.id === coinId) ?? null
  const tourOpen = tourManual || (desk.status === 'ready' && Boolean(asset) && !tourDismissed)

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/catalog', { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as { stocks?: StockChoice[]; cryptos?: CoinChoice[]; message?: string }
        if (!response.ok || !payload.stocks || !payload.cryptos) {
          setCatalogMessage(apiMessage(payload.message))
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
    if (assets.length === 0) return
    const gaps: Record<string, number> = {}
    for (const item of assets) if (item.gap != null) gaps[item.id] = item.gap
    localStorage.setItem('macro-visit', JSON.stringify({ at: Date.now(), gaps }))
  }, [assets])

  const newsCoin = focus === 'coin' && coinId ? coinId : (asset?.coinId ?? '')
  useEffect(() => {
    if (!newsCoin) return
    const controller = new AbortController()
    fetch(`/api/news?coin=${encodeURIComponent(newsCoin)}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as { headlines?: { title: string; url: string; source: string }[]; mood?: NewsMood }
        if (controller.signal.aborted) return
        if (!response.ok) {
          setNewsState({ coin: newsCoin, headlines: [], mood: EMPTY_MOOD })
          return
        }
        setNewsState({ coin: newsCoin, headlines: payload.headlines ?? [], mood: payload.mood ?? EMPTY_MOOD })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
        setNewsState({ coin: newsCoin, headlines: [], mood: EMPTY_MOOD })
      })
    return () => controller.abort()
  }, [newsCoin])

  const headlines = newsCoin && newsState.coin === newsCoin ? newsState.headlines : []
  const mood = newsCoin && newsState.coin === newsCoin ? newsState.mood : EMPTY_MOOD

  const communitySymbol = focus === 'coin' && coin ? coin.ticker : (asset?.ticker ?? '')
  const communityKind = focus === 'coin' && coin ? 'crypto' : 'stock'
  const communityKey = communitySymbol ? `${communityKind}:${communitySymbol}` : ''
  useEffect(() => {
    if (!communitySymbol) return
    const controller = new AbortController()
    const query = new URLSearchParams({ symbol: communitySymbol, kind: communityKind })
    fetch(`/api/community?${query}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as { mood?: NewsMood; detail?: string; message?: string }
        if (controller.signal.aborted) return
        if (!response.ok || !payload.mood) {
          setCommunityState({
            key: communityKey,
            mood: EMPTY_MOOD,
            detail: payload.message || 'The community stream did not respond.',
          })
          return
        }
        setCommunityState({
          key: communityKey,
          mood: payload.mood,
          detail: payload.detail || 'Stocktwits.',
        })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
        setCommunityState({
          key: communityKey,
          mood: EMPTY_MOOD,
          detail: 'The community stream did not respond.',
        })
      })
    return () => controller.abort()
  }, [communityKey, communitySymbol, communityKind])

  const community = !communitySymbol
    ? { mood: EMPTY_MOOD, detail: 'No symbol for this name. The needle stays in the middle.' }
    : communityState.key === communityKey
      ? { mood: communityState.mood, detail: communityState.detail }
      : { mood: EMPTY_MOOD, detail: 'Loading the community…' }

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
    setTourDismissed(true)
    setTourManual(false)
  }

  function saveWatch(next: Watch, guide: boolean) {
    writeWatch(next)
    setWatch(next)
    setEditing(false)
    setAssetId('')
    setCoinId('')
    if (guide) {
      setTourDismissed(false)
      setTourManual(true)
    }
  }

  useGSAP(
    () => {
      if (!body || !asset || prefersReducedMotion()) return
      gsap.from('.stage .block', { y: 14, opacity: 0, duration: 0.35, stagger: 0.04, ease: 'power3.out', clearProps: 'transform,opacity' })
    },
    { scope: root, dependencies: [body?.fetchedAt, body?.frozenAt, mode] },
  )

  const intro = entered ? null : (
    <Intro
      onDone={() => {
        introSeen()
        setEntered(true)
      }}
    />
  )

  if (!watch || editing) {
    return (
      <>
      <Onboard
        stocks={catalog?.stocks ?? []}
        cryptos={catalog?.cryptos ?? []}
        initial={watch ?? { stocks: [], cryptos: [] }}
        message={catalog ? '' : catalogMessage || 'Loading the names…'}
        canClose={Boolean(watch)}
        onClose={() => setEditing(false)}
        onDone={saveWatch}
      />
      {intro}
      </>
    )
  }

  const tape =
    focus === 'coin' && coin
      ? { pool: null, coin: coin.id, label: coin.ticker }
      : { pool: asset?.pool.address ?? null, coin: null, label: asset ? `${asset.ticker} pool` : 'pool' }

  return (
    <>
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
          <button type="button" className="btn" onClick={() => setTourManual(true)} disabled={!asset}>
            Guide
          </button>
        </div>
      </header>

      {desk.status !== 'ready' || !body ? (
        <p className="book-wait">{desk.message || 'Loading the book…'}</p>
      ) : !asset ? (
        <div className="book-wait">
          <p>None of the followed names have a Solana mint yet.</p>
          <div className="book-actions">
            <button type="button" className="btn" onClick={() => setEditing(true)} disabled={!catalog}>
              Following
            </button>
            <button type="button" className="btn ink" onClick={() => saveWatch({ stocks: [], cryptos: watch.cryptos }, false)}>
              Use the leading names
            </button>
          </div>
        </div>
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
                      <a key={item.url} href={item.url} target="_blank" rel="noreferrer">
                        <b>{item.title}</b>
                        <small>{item.source}</small>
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
                                <a href={item.api.chart} target="_blank" rel="noreferrer">
                                  {dash(item.sessionClose, usd(item.sessionClose ?? 0))}
                                </a>
                              </td>
                              <td className="n">
                                <a href={item.api.chart} target="_blank" rel="noreferrer">
                                  {dash(item.priceNow, usd(item.priceNow ?? 0))}
                                </a>
                              </td>
                              <td className={item.gap == null ? 'n' : item.gap >= 0 ? 'n up' : 'n down'}>
                                {dash(item.gap, signed(item.gap ?? 0))}
                              </td>
                              <td className="n">{dash(item.paritySpan, signed(item.paritySpan ?? 0))}</td>
                              <td className="n">
                                {item.api.pools ? (
                                  <a href={item.api.pools} target="_blank" rel="noreferrer">
                                    {item.pool.reserveUsd == null || !(item.pool.reserveUsd > 0) ? '—' : usd(item.pool.reserveUsd)}
                                  </a>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="n">
                                {item.api.trades ? (
                                  <a href={item.api.trades} target="_blank" rel="noreferrer">
                                    {item.trades.partial ? 'no cross' : `${item.trades.offHours} / ${item.trades.session}`}
                                  </a>
                                ) : (
                                  '—'
                                )}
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
                    <span>
                      {explorer ? (
                        <a href={explorer} target="_blank" rel="noreferrer">
                          Memo on Solana
                        </a>
                      ) : (
                        'Each figure links its request, without the key.'
                      )}
                    </span>
                  </p>
                </details>
              </section>
            ) : (
              <p className="attrib">
                Data by Coingecko API
                <span>
                  {explorer ? (
                    <a href={explorer} target="_blank" rel="noreferrer">
                      Memo on Solana
                    </a>
                  ) : (
                    'Each figure links its request, without the key.'
                  )}
                </span>
              </p>
            )}
          </div>
        </div>
      )}
      </div>
      <Tour open={tourOpen} stamp={`${mode}:${asset?.id ?? ''}:${focus}`} onClose={closeTour} />
    </div>
    {intro}
    </>
  )
}
