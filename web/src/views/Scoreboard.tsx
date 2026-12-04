import { useState } from 'react'

import {
  useApi,
  type BackfillResponse,
  type BackfillSummary,
  type OracleResponse,
  type OracleWeek,
  type TreasuryCompany,
  type TreasuryDeskResponse,
  type TreasuryTimeline,
} from '../lib/api.ts'
import { compactUsd, plain, signed, usd } from '../lib/format.ts'
import { memoFor, readMemo } from '../lib/verify.ts'
import { PageHeader } from '../ui/PageHeader.tsx'

const METHOD_ORDER = ['series', 'fridayClose', 'sundayImplied', 'mondayOpenProxy', 'impliedError', 'baselineError', 'directionHit', 'points', 'calendar', 'caveat']
const METHOD_LABEL: Record<string, string> = {
  series: 'Prices',
  fridayClose: 'Friday close',
  sundayImplied: 'Weekend implied',
  mondayOpenProxy: 'Monday proxy',
  impliedError: 'Weekend-implied error',
  baselineError: '"No move" baseline error',
  directionHit: 'Direction hit',
  points: 'Missing points',
  calendar: 'Calendar',
  caveat: 'Read with care',
}

const pct = (n: number | null) => (n == null ? '—' : plain(n, 2) + '%')

function SummaryCells({ s }: { s: BackfillSummary }) {
  return (
    <>
      <td className="n">{s.weekends}</td>
      <td className="n">{pct(s.meanAbsErrorImpliedPct)}</td>
      <td className="n">{pct(s.meanAbsErrorBaselinePct)}</td>
      <td className="n">{pct(s.medianAbsErrorImpliedPct)}</td>
      <td className="n">{pct(s.medianAbsErrorBaselinePct)}</td>
      <td className="n">{s.directionCounted ? `${s.directionHits}/${s.directionCounted}` : '—'}</td>
      <td className="n">{s.weekends ? `${s.impliedBeatsBaseline}/${s.weekends}` : '—'}</td>
    </>
  )
}

const ORACLE_LABEL: Record<string, string> = {
  what: 'What',
  prediction: 'Prediction',
  baseline: 'No-move baseline',
  openProxy: 'Open proxy',
  errors: 'Errors',
  cutoff: 'Cutoff',
  verify: 'Verify',
  caveat: 'Read with care',
}

const ET = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) + ' ET'

const short = (sig: string) => `${sig.slice(0, 8)}…${sig.slice(-6)}`

function OracleWeekRow({ w }: { w: OracleWeek }) {
  const [verifyMsg, setVerifyMsg] = useState('')
  const targetSig = w.resolve?.signature ?? w.commit?.signature ?? null
  const targetHash = w.resolve?.hash ?? w.commit?.hash ?? null

  async function verifyOnChain() {
    if (!targetSig || !targetHash) return
    setVerifyMsg('Checking devnet transaction…')
    try {
      const found = await readMemo(targetSig)
      if (!found) {
        setVerifyMsg('No Memo instruction found on devnet.')
      } else if (found === memoFor(targetHash)) {
        setVerifyMsg(`Verified on devnet: ${found}`)
      } else {
        setVerifyMsg(`Memo mismatch: ${found}`)
      }
    } catch {
      setVerifyMsg('Devnet RPC request failed.')
    }
  }

  return (
    <details key={w.week}>
      <summary>
        {w.lastTradingDay} → {w.week} · {w.status}
        {w.commit ? ' · committed' : ''}
        {w.resolve ? ' · resolved' : ''}
      </summary>
      <p className="sub">
        Commit due {ET(w.commitAt)}, cutoff {ET(w.cutoff)}, open proxy {ET(w.openProxyAt)}.
        {w.reason ? ` ${w.reason}` : ''}
      </p>
      <p className="sub">
        {w.commit ? (
          <>
            Commit: <a href={w.commit.explorer} target="_blank" rel="noreferrer">{short(w.commit.signature)}</a> (slot {w.commit.slot}, hash <code>{w.commit.hash.slice(0, 12)}…</code>).{' '}
          </>
        ) : null}
        {w.resolve ? (
          <>
            Resolve: <a href={w.resolve.explorer} target="_blank" rel="noreferrer">{short(w.resolve.signature)}</a> (slot {w.resolve.slot}, hash <code>{w.resolve.hash.slice(0, 12)}…</code>).
          </>
        ) : null}
        {targetSig && targetHash ? (
          <>
            {' '}
            <button type="button" className="link-btn" onClick={() => void verifyOnChain()}>
              Verify memo on devnet
            </button>
          </>
        ) : null}
      </p>
      {verifyMsg ? <p className="sub">{verifyMsg}</p> : null}
      {w.assets.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Asset</th>
                <th className="n">Prediction (09:25 ET)</th>
                <th className="n">No move (Fri close)</th>
                <th className="n">Open proxy (10:00 ET)</th>
                <th className="n">Error prediction</th>
                <th className="n">Error no move</th>
                <th>Direction</th>
              </tr>
            </thead>
            <tbody>
              {w.assets.map((a) =>
                a.status === 'ok' ? (
                  <tr key={a.id}>
                    <td>{a.ticker}</td>
                    <td className="n">{plain(a.prediction)}</td>
                    <td className="n">{plain(a.baseline)}</td>
                    <td className="n">{plain(a.open)}</td>
                    <td className="n">{signed(a.impliedErrorPct)}</td>
                    <td className="n">{signed(a.baselineErrorPct)}</td>
                    <td>{a.directionHit == null ? '—' : a.directionHit ? 'hit' : 'miss'}</td>
                  </tr>
                ) : (
                  <tr key={a.id}>
                    <td>{a.ticker}</td>
                    <td colSpan={6} className="muted">Skipped: {a.reason}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      ) : null}
    </details>
  )
}

function OraclePanel() {
  const state = useApi<OracleResponse>('/oracle')
  if (state.status === 'loading') return null
  if (state.status === 'error') {
    return (
      <section className="panel">
        <div className="panel-title">
          <h2>Live oracle (devnet)</h2>
          <p className="sub">The oracle has not written its state yet. {state.message}</p>
        </div>
      </section>
    )
  }
  const o = state.data
  const c = o.scoreboard.weeks
  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Live oracle (Solana devnet)</h2>
        <p className="sub">
          Before the open, the tokenized prices are committed to devnet; after 10:00 ET the result is anchored and names that commit. A commit not sent by 09:30 ET is
          marked missed and never sent late.{' '}
          {o.next ? `Next commit: ${ET(o.next.commitAt)} (week of ${o.next.week}).` : ''}
        </p>
      </div>
      {Object.entries(o.methodology).map(([k, v]) => (
        <p className="lede" key={k}>
          <b>{ORACLE_LABEL[k] ?? k}.</b> {v}
        </p>
      ))}
      <p className="sub">
        Weeks: {c.resolved} resolved, {c.committed} committed, {c.missed} missed, {c.unresolved} unresolved, {c.pending} pending.
        {o.payer ? <> Payer <a href={`https://explorer.solana.com/address/${o.payer}?cluster=devnet`} target="_blank" rel="noreferrer">{short(o.payer)}</a>.</> : null}
      </p>
      {c.resolved ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Asset</th>
                <th className="n">Resolved</th>
                <th className="n">Mean |error| prediction</th>
                <th className="n">Mean |error| no move</th>
                <th className="n">Median |error| prediction</th>
                <th className="n">Median |error| no move</th>
                <th className="n">Direction hits</th>
                <th className="n">Prediction beats no move</th>
              </tr>
            </thead>
            <tbody>
              {o.scoreboard.assets.map((a) => (
                <tr key={a.id}>
                  <td>{a.ticker}</td>
                  <SummaryCells s={a.summary} />
                </tr>
              ))}
              <tr>
                <td><b>All assets (pooled)</b></td>
                <SummaryCells s={o.scoreboard.summary} />
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="sub">No week has been resolved yet, so there is no score. Nothing here is estimated.</p>
      )}
      {[...o.weeks].reverse().map((w) => (
        <OracleWeekRow key={w.week} w={w} />
      ))}
      <p className="sub">
        Raw state: <a href="/api/oracle">/api/oracle</a>. Recompute everything from the chain with <code>docker compose run --rm --entrypoint oracle anchor verify</code>.
      </p>
    </section>
  )
}

function Content({ data }: { data: BackfillResponse }) {
  const tickers = new Map(data.assets.map((a) => [a.id, a.ticker]))
  return (
    <>
      <section className="panel">
        <div className="panel-title">
          <h2>Historical backfill</h2>
          <p className="sub">Weekends already in the past, rebuilt from CoinGecko hourly history. Not a live commitment: nothing here was anchored before the open.</p>
        </div>
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>Methodology (backfill)</h2>
          <p className="sub">
            Tokenized prices only, and a 10:00 ET Monday proxy instead of the official open. Small sample:{' '}
            {data.summary.weekends} asset-weekends over {data.weekends.length} weekends, from{' '}
            {data.window.from?.slice(0, 10) ?? '—'} to {data.window.to?.slice(0, 10) ?? '—'}. Generated{' '}
            {data.generatedAt.slice(0, 16).replace('T', ' ')} UTC from {data.source}.
          </p>
        </div>
        {METHOD_ORDER.filter((k) => data.methodology[k]).map((k) => (
          <p className="lede" key={k}>
            <b>{METHOD_LABEL[k] ?? k}.</b> {data.methodology[k]}
          </p>
        ))}
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>Backfill scoreboard (historical)</h2>
          <p className="sub">
            Absolute error against the Monday proxy: the weekend-implied price against "no move" (Friday close carried over).
            Lower is better.
          </p>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Asset</th>
                <th className="n">Weekends</th>
                <th className="n">Mean |error| implied</th>
                <th className="n">Mean |error| no move</th>
                <th className="n">Median |error| implied</th>
                <th className="n">Median |error| no move</th>
                <th className="n">Direction hits</th>
                <th className="n">Implied beats no move</th>
              </tr>
            </thead>
            <tbody>
              {data.assets.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.ticker}
                    {a.error ? <span className="muted"> · {a.error}</span> : null}
                  </td>
                  <SummaryCells s={a.summary} />
                </tr>
              ))}
              <tr>
                <td>
                  <b>All assets (pooled)</b>
                </td>
                <SummaryCells s={data.summary} />
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>Weekends</h2>
          <p className="sub">Every weekend in the window, newest first. Open one to see each asset's three prices and any skip reason.</p>
        </div>
        {[...data.weekends].reverse().map((w) => {
          const ok = w.results.filter((r) => r.status === 'ok').length
          return (
            <details key={w.fridayClose}>
              <summary>
                {w.lastTradingDay} → {w.firstTradingDay}
                {w.holidayShifted ? ' (holiday: proxy is Tuesday 10:00 ET)' : ''} · {ok} of {w.results.length} assets
              </summary>
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th className="n">Friday close</th>
                      <th className="n">Weekend implied</th>
                      <th className="n">Monday proxy</th>
                      <th className="n">Error implied</th>
                      <th className="n">Error no move</th>
                      <th>Direction</th>
                    </tr>
                  </thead>
                  <tbody>
                    {w.results.map((r) =>
                      r.status === 'ok' ? (
                        <tr key={r.assetId}>
                          <td>{tickers.get(r.assetId) ?? r.assetId}</td>
                          <td className="n">{plain(r.fridayClose.price)}</td>
                          <td className="n">{plain(r.sundayImplied.price)}</td>
                          <td className="n">{plain(r.mondayOpenProxy.price)}</td>
                          <td className="n">{signed(r.impliedErrorPct)}</td>
                          <td className="n">{signed(r.baselineErrorPct)}</td>
                          <td>{r.directionHit == null ? '—' : r.directionHit ? 'hit' : 'miss'}</td>
                        </tr>
                      ) : (
                        <tr key={r.assetId}>
                          <td>{tickers.get(r.assetId) ?? r.assetId}</td>
                          <td colSpan={6} className="muted">
                            Skipped: {r.reason}
                          </td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </details>
          )
        })}
        <p className="sub">
          Raw data: <a href="/api/backfill">/api/backfill</a>. Regenerate with <code>docker compose run --rm backfill</code>.
        </p>
      </section>
    </>
  )
}

function TreasuryTimelineDrawer({ company }: { company: TreasuryCompany }) {
  const state = useApi<TreasuryTimeline>(`/treasury/${encodeURIComponent(company.id)}`)
  const drivers: [string, string, number][] = [
    ['Sigma cushion (40%)', company.sigma == null ? '—' : `${plain(company.sigma, 2)}σ`, company.drivers.sigma],
    ['Crypto exposure (30%)', company.exposure == null ? '—' : `${plain(company.exposure * 100, 1)}%`, company.drivers.exposure],
    ['mNAV discount (20%)', company.mnav == null ? '—' : `${plain(company.mnav, 2)}×`, company.drivers.mnav],
    ['30d outflow (10%)', company.flowKnown && company.flow != null ? signed(company.flow * 100, 1) : '—', company.drivers.flow],
  ]

  return (
    <div className="treasury-detail">
      <div className="drivers">
        <div className="drv drv-head">
          <span className="lbl">Driver</span>
          <span>Normalized risk</span>
          <span className="v">Raw</span>
        </div>
        {drivers.map(([label, raw, val]) => (
          <div key={label} className="drv">
            <span className="lbl">{label}</span>
            <span className="pbar">
              <span style={{ width: `${Math.round(Math.max(0, Math.min(1, val)) * 100)}%` }} />
            </span>
            <span className="v">{raw}</span>
          </div>
        ))}
      </div>
      {state.status === 'loading' ? (
        <p className="sub">Loading {company.name ?? company.id} transaction timeline…</p>
      ) : state.status === 'error' ? (
        <p className="sub">{state.message}</p>
      ) : state.data.transactions.length === 0 ? (
        <p className="sub">No treasury transactions returned by CoinGecko.</p>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th className="n">Net Change ({state.data.coin})</th>
                <th className="n">Value</th>
                <th className="n">Balance</th>
                <th>Filing</th>
              </tr>
            </thead>
            <tbody>
              {state.data.transactions.slice(0, 8).map((tx, idx) => (
                <tr key={`${tx.date}-${idx}`}>
                  <td>{tx.date.slice(0, 10)}</td>
                  <td>{tx.type ?? '—'}</td>
                  <td className="n num">{tx.change == null ? '—' : signed(tx.change, 0, '')}</td>
                  <td className="n num">{compactUsd(tx.valueUsd)}</td>
                  <td className="n num">{tx.balance == null ? '—' : tx.balance.toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
                  <td>
                    {tx.sourceUrl ? (
                      <a href={tx.sourceUrl} target="_blank" rel="noreferrer">
                        Source
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function TreasuriesPanel() {
  const state = useApi<TreasuryDeskResponse>('/desk')
  const [selectedId, setSelectedId] = useState<string>('')

  if (state.status === 'loading') {
    return (
      <section className="panel">
        <div className="panel-title">
          <h2>Corporate Crypto Treasuries (Treasury Risk Score)</h2>
          <p className="sub">Loading BTC, ETH, and SOL public treasury balance sheets…</p>
        </div>
      </section>
    )
  }
  if (state.status === 'error') {
    return (
      <section className="panel">
        <div className="panel-title">
          <h2>Corporate Crypto Treasuries (Treasury Risk Score)</h2>
          <p className="sub">{state.message}</p>
        </div>
      </section>
    )
  }

  const companies = state.data.companies ?? []
  const picked = companies.find((c) => c.id === selectedId) ?? null

  return (
    <section className="panel">
      <div className="panel-head">
        <div className="panel-title">
          <h2>Corporate Crypto Treasuries (Treasury Risk Score)</h2>
          <p className="sub">
            BTC, ETH, and SOL public companies scored 0–100 across sigma cushion (40%), balance-sheet exposure (30%), mNAV (20%), and 30d flow (10%). Click any company for driver breakdown and filing timeline.
          </p>
        </div>
      </div>
      {companies.length === 0 ? (
        <p className="empty">No corporate treasury holdings loaded.</p>
      ) : (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Company</th>
                <th>Coin</th>
                <th className="n">Entry</th>
                <th className="n">Spot</th>
                <th className="n">Cushion</th>
                <th className="n">Holdings USD</th>
                <th className="n">mNAV</th>
                <th className="n">30d Flow</th>
                <th className="n">Risk Score</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((c) => {
                const score = c.score ?? 0
                const tone = score >= 65 ? 'neg' : score >= 40 ? '' : 'pos'
                const isSelected = picked?.id === c.id
                return (
                  <tr
                    key={c.id}
                    className={isSelected ? 'pick selected' : 'pick'}
                    tabIndex={0}
                    onClick={() => setSelectedId((cur) => (cur === c.id ? '' : c.id))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setSelectedId((cur) => (cur === c.id ? '' : c.id))
                      }
                    }}
                  >
                    <td>
                      <b>{c.name ?? c.id}</b>
                    </td>
                    <td>
                      <span className="tag">{c.coin}</span>
                    </td>
                    <td className="n num">{usd(c.entry)}</td>
                    <td className="n num">{usd(c.price)}</td>
                    <td className={c.cushion == null ? 'n' : c.cushion >= 0 ? 'n num up' : 'n num down'}>
                      {c.cushion == null ? '—' : signed(c.cushion * 100, 1)}
                    </td>
                    <td className="n num">{compactUsd(c.cryptoValue)}</td>
                    <td className="n num">{c.mnav == null ? '—' : `${plain(c.mnav, 2)}×`}</td>
                    <td className="n num">{c.flowKnown && c.flow != null ? signed(c.flow * 100, 1) : '—'}</td>
                    <td className="n num">
                      <span className={`vpill ${tone}`}>{c.score ?? '—'}</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {picked ? <TreasuryTimelineDrawer company={picked} /> : null}
    </section>
  )
}

export function Scoreboard() {
  const state = useApi<BackfillResponse>('/backfill')
  return (
    <>
      <PageHeader
        title="Oracle & Corporate Treasuries"
        sub="Solana devnet Weekend Oracle verification, corporate crypto Treasury Risk Scores (BTC/ETH/SOL), and historical backfill from CoinGecko."
      />
      <TreasuriesPanel />
      <OraclePanel />
      {state.status === 'loading' ? (
        <section className="panel">
          <div className="panel-title">
            <h2>Loading</h2>
          </div>
        </section>
      ) : null}
      {state.status === 'error' ? (
        <section className="panel">
          <div className="panel-title">
            <h2>No backfill yet</h2>
            <p className="sub">{state.message}</p>
          </div>
        </section>
      ) : null}
      {state.status === 'ready' ? <Content data={state.data} /> : null}
    </>
  )
}
