import { useEffect, useMemo, useState } from 'react'

import { useApi, type ScreenerResponse, type ScreenerRow } from '../lib/api.ts'
import { topDriver } from '../lib/crypto.ts'
import { downloadScreenerCsv } from '../lib/exportDesk.ts'
import { compactUsd, signed, usd } from '../lib/format.ts'
import type { CoinChoice } from '../lib/watch.ts'
import { PageHeader } from '../ui/PageHeader.tsx'

type Universe = 'all' | 'rwa' | 'solana' | 'majors'
type VerdictFilter = 'all' | 'setups' | 'long' | 'short' | 'wait'
type SortKey = 'convictionScore' | 'price' | 'gapOrChangePct' | 'liquidityUsd' | 'ticker'

export function Screener({
  onOpenRow,
  onOpenCoinChoice,
}: {
  onOpenRow: (row: ScreenerRow) => void
  onOpenCoinChoice: (coin: CoinChoice) => void
}) {
  const [universe, setUniverse] = useState<Universe>('all')
  const [verdictFilter, setVerdictFilter] = useState<VerdictFilter>('all')
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('convictionScore')
  const [sortAsc, setSortAsc] = useState(false)
  const [remoteHits, setRemoteHits] = useState<{ query: string; coins: CoinChoice[] }>({ query: '', coins: [] })

  const state = useApi<ScreenerResponse>(`/screener?universe=${universe}`)

  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      fetch(`/api/catalog?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal })
        .then(async (res) => {
          if (!res.ok) return
          const body = (await res.json()) as { cryptos?: CoinChoice[] }
          if (!controller.signal.aborted) {
            setRemoteHits({ query: trimmed, coins: body.cryptos ?? [] })
          }
        })
        .catch(() => {})
    }, 260)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  const filtered = useMemo(() => {
    const rows = state.status === 'ready' ? state.data.rows : []
    const needle = query.trim().toLowerCase()
    const out = rows.filter((row) => {
      if (verdictFilter === 'setups' && row.side == null) return false
      if (verdictFilter === 'long' && row.side !== 'long') return false
      if (verdictFilter === 'short' && row.side !== 'short') return false
      if (verdictFilter === 'wait' && row.side != null) return false
      if (!needle) return true
      return `${row.ticker} ${row.name} ${row.id} ${row.assetType}`.toLowerCase().includes(needle)
    })
    out.sort((a, b) => {
      let cmp = 0
      if (sortKey === 'ticker') {
        cmp = a.ticker.localeCompare(b.ticker)
      } else {
        const av = a[sortKey] ?? (sortAsc ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY)
        const bv = b[sortKey] ?? (sortAsc ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY)
        cmp = av - bv
      }
      return sortAsc ? cmp : -cmp
    })
    return out
  }, [state, verdictFilter, query, sortKey, sortAsc])

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortAsc((prev) => !prev)
    } else {
      setSortKey(key)
      setSortAsc(key === 'ticker')
    }
  }

  const trimmedQuery = query.trim()
  const searchResults = trimmedQuery.length >= 2 && remoteHits.query === trimmedQuery ? remoteHits.coins : []

  return (
    <div className="screener-view">
      <PageHeader
        title="Daily Multi-Asset Screener"
        sub="24/7 analytical radar across Solana RWAs, Solana DEX tokens, and global CoinGecko majors. Click any row to open its full desk."
        actions={
          <div className="actions">
            <a className="btn" href="/api/feed.json" target="_blank" rel="noreferrer">
              Feed JSON
            </a>
            <button
              type="button"
              className="btn"
              disabled={state.status !== 'ready' || filtered.length === 0}
              onClick={() => {
                if (state.status === 'ready') downloadScreenerCsv(filtered, state.data.fetchedAt)
              }}
            >
              Export CSV
            </button>
          </div>
        }
      />

      {state.status === 'ready' ? (
        <section className="panel flush">
          <div className="leaders screener-leaders">
            <SummaryCard
              label="Top High-Conviction Setup"
              row={state.data.summary.topSetup}
              metric={(r) => `${r.verdict} · ${r.convictionScore}/100`}
              detail={(r) => r.risk}
              onOpen={onOpenRow}
            />
            <SummaryCard
              label="Largest RWA Dislocation vs NYSE"
              row={state.data.summary.largestRwaDislocation}
              metric={(r) => (r.gapPct == null ? '—' : signed(r.gapPct))}
              detail={(r) => `${r.price == null ? '—' : usd(r.price)} · ${r.verdict} (${r.convictionScore})`}
              onOpen={onOpenRow}
            />
            <SummaryCard
              label="Top Solana Mover"
              row={state.data.summary.topSolanaMover}
              metric={(r) => (r.change24h == null ? '—' : signed(r.change24h))}
              detail={(r) => `${r.price == null ? '—' : usd(r.price)} · ${r.verdict} (${r.convictionScore})`}
              onOpen={onOpenRow}
            />
          </div>
        </section>
      ) : null}

      <section className="panel filters">
        <div className="filter-row">
          <div className="segmented" role="group" aria-label="Universe">
            {(
              [
                ['all', 'All'],
                ['rwa', 'RWA'],
                ['solana', 'Solana'],
                ['majors', 'Majors'],
              ] as [Universe, string][]
            ).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={universe === key} onClick={() => setUniverse(key)}>
                {label}
              </button>
            ))}
          </div>

          <label className="search">
            <span className="muted">Filter</span>
            <input
              type="search"
              value={query}
              placeholder="Search ticker, RWA, or any CoinGecko coin…"
              aria-label="Search screener or CoinGecko"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>

          <div className="segmented" role="group" aria-label="Verdict filter">
            {(
              [
                ['all', 'All'],
                ['setups', 'Setups'],
                ['long', 'Long'],
                ['short', 'Short'],
                ['wait', 'Wait'],
              ] as [VerdictFilter, string][]
            ).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={verdictFilter === key} onClick={() => setVerdictFilter(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {state.status === 'ready' && state.data.partial ? (
          <p className="hint">Some upstream feeds were rate-limited or missing history and remain gated in Wait.</p>
        ) : null}
      </section>

      {searchResults.length > 0 ? (
        <section className="panel">
          <div className="panel-head">
            <div className="panel-title">
              <h2>CoinGecko Global Search — “{trimmedQuery}”</h2>
              <p className="sub">Click any coin to analyze its tape, news, and conviction in Desk.</p>
            </div>
          </div>
          <div className="search-pills">
            {searchResults.slice(0, 12).map((coin) => (
              <button key={coin.id} type="button" className="btn" onClick={() => onOpenCoinChoice(coin)}>
                <b>{coin.ticker}</b>
                <span className="muted">{coin.name}</span>
                {coin.price != null ? <span className="num">{usd(coin.price)}</span> : null}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="panel flush">
        {state.status === 'loading' ? (
          <p className="empty">Scoring RWA pools, Solana tokens, and global CoinGecko majors…</p>
        ) : state.status === 'error' ? (
          <p className="error">{state.message}</p>
        ) : filtered.length === 0 ? (
          <p className="empty">No assets match the current filters.</p>
        ) : (
          <div className="scroll">
            <table className="screener-table">
              <thead>
                <tr>
                  <th>
                    <button type="button" className="sort-btn" onClick={() => toggleSort('ticker')}>
                      Asset {sortKey === 'ticker' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th>Type</th>
                  <th className="n">
                    <button type="button" className="sort-btn" onClick={() => toggleSort('price')}>
                      Price {sortKey === 'price' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th className="n">
                    <button type="button" className="sort-btn" onClick={() => toggleSort('gapOrChangePct')}>
                      Gap / 24h {sortKey === 'gapOrChangePct' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th>Verdict</th>
                  <th className="n">
                    <button type="button" className="sort-btn" onClick={() => toggleSort('convictionScore')}>
                      Conviction {sortKey === 'convictionScore' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th className="n">
                    <button type="button" className="sort-btn" onClick={() => toggleSort('liquidityUsd')}>
                      Liq / 24h Vol {sortKey === 'liquidityUsd' ? (sortAsc ? '↑' : '↓') : ''}
                    </button>
                  </th>
                  <th>Driver &amp; Risk</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const pct = row.gapOrChangePct
                  return (
                    <tr
                      key={`${row.universe}-${row.id}`}
                      className="pick"
                      tabIndex={0}
                      onClick={() => onOpenRow(row)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          onOpenRow(row)
                        }
                      }}
                    >
                      <td>
                        <div className="scr-asset">
                          <b>{row.ticker}</b>
                          <span className="muted small">{row.name}</span>
                        </div>
                      </td>
                      <td>
                        <span className={`tag type-${row.universe}`}>{row.assetType}</span>
                      </td>
                      <td className="n num">{row.price == null ? '—' : usd(row.price)}</td>
                      <td className={pct == null ? 'n' : pct >= 0 ? 'n num up' : 'n num down'}>
                        {pct == null ? '—' : signed(pct)}
                      </td>
                      <td>
                        <span className={`vpill ${row.side === 'long' ? 'pos' : row.side === 'short' ? 'neg' : ''}`}>
                          {row.verdict}
                        </span>
                      </td>
                      <td className="n num">
                        <span className="scr-conv">
                          <span className="pbar">
                            <span style={{ width: `${row.convictionScore}%` }} />
                          </span>
                          <b>{row.convictionScore}</b>
                        </span>
                      </td>
                      <td className="n num">{compactUsd(row.liquidityUsd)}</td>
                      <td className="scr-risk">
                        <span className="small strong">{row.side ? topDriver(row.factors) : row.convictionLabel}</span>
                        <span className="small muted">{row.risk}</span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="attrib">
        Data by Coingecko API
        <span>{state.status === 'ready' ? `Updated ${state.data.fetchedAt.slice(11, 19)} UTC · 120s cache` : 'Screener'}</span>
      </p>
    </div>
  )
}

function SummaryCard({
  label,
  row,
  metric,
  detail,
  onOpen,
}: {
  label: string
  row: ScreenerRow | null
  metric: (row: ScreenerRow) => string
  detail: (row: ScreenerRow) => string
  onOpen: (row: ScreenerRow) => void
}) {
  if (!row) {
    return (
      <div className="leader">
        <span className="leader-name">{label}</span>
        <strong className="leader-value">—</strong>
        <span className="leader-change">No active signal</span>
        <span className="cbar thin">
          <span style={{ width: '0%' }} />
        </span>
      </div>
    )
  }
  return (
    <button type="button" className="leader leader-btn" onClick={() => onOpen(row)}>
      <span className="leader-name">
        {label} · <b>{row.ticker}</b> ({row.assetType})
      </span>
      <strong className="leader-value">{metric(row)}</strong>
      <span className="leader-change">{detail(row)}</span>
      <span className={`cbar thin ${row.side === 'long' ? 'pos' : row.side === 'short' ? 'neg' : ''}`}>
        <span style={{ width: `${row.convictionScore}%` }} />
      </span>
    </button>
  )
}
