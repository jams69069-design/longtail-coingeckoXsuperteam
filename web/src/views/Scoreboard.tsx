import { useApi, type BackfillResponse, type BackfillSummary } from '../lib/api.ts'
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

function Content({ data }: { data: BackfillResponse }) {
  const tickers = new Map(data.assets.map((a) => [a.id, a.ticker]))
  return (
    <>
      <section className="panel">
        <div className="panel-title">
          <h2>Methodology</h2>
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
          <h2>Scoreboard</h2>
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
        sub="Did the weekend tokenized price anticipate Monday? Backfilled from CoinGecko hourly history."
      />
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
