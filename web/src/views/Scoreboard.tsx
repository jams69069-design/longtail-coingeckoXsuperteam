import { useApi, type BackfillResponse, type BackfillSummary, type OracleResponse, type OracleWeek } from '../lib/api.ts'
import { plain, signed } from '../lib/format.ts'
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
      </p>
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

export function Scoreboard() {
  const state = useApi<BackfillResponse>('/backfill')
  return (
    <>
      <PageHeader
        title="Monday Check scoreboard"
        sub="Did the weekend tokenized price anticipate Monday? A live devnet oracle first, then the historical backfill from CoinGecko hourly history."
      />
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
