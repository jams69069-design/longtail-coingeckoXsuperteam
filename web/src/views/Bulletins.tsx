import { useApi, type Bulletin, type BulletinsResponse } from '../lib/api.ts'
import { downloadCardPng } from '../lib/exportDesk.ts'
import { CopyButton } from '../ui/deskMotion.tsx'
import { PageHeader } from '../ui/PageHeader.tsx'

const KINDS = [
  { id: 'open', title: 'Apertura NYSE' },
  { id: 'close', title: 'Cierre NYSE' },
  { id: 'weekend', title: 'Fin de semana en Solana' },
  { id: 'live', title: 'Estado actual' },
] as const

function Card({ id, title, bulletin }: { id: string; title: string; bulletin: Bulletin | null }) {
  if (!bulletin) {
    return (
      <section className="panel">
        <div className="panel-title">
          <h2>{title}</h2>
          <p className="sub">Todavía no hay una captura que sirva para este boletín.</p>
        </div>
      </section>
    )
  }
  const [head, ...lines] = bulletin.text.split('\n')
  return (
    <section className="panel">
      <div className="panel-title">
        <h2>{title}</h2>
        <p className="sub">{head}</p>
      </div>
      {lines.map((line) => (
        <p className="lede" key={line}>
          {line}
        </p>
      ))}
      {bulletin.insights?.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Contexto CoinGecko</th>
                <th>Monedas</th>
                <th>Fecha</th>
              </tr>
            </thead>
            <tbody>
              {bulletin.insights.map((insight) => (
                <tr key={`${insight.postedAt}-${insight.title}`}>
                  <td>
                    <b>{insight.title}</b>
                    {insight.description ? <p className="sub">{insight.description}</p> : null}
                  </td>
                  <td>{insight.relatedCoinIds.join(', ')}</td>
                  <td className="num">{insight.postedAt.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="panel-actions">
        <CopyButton text={bulletin.text} />
        <button type="button" className="btn" onClick={() => void downloadCardPng(title, lines, `247-${id}.png`, bulletin.capturedAt)}>
          PNG
        </button>
      </div>
    </section>
  )
}

export function BulletinsView({ session, clock }: { session: string; clock: string }) {
  const state = useApi<BulletinsResponse>('/bulletins')
  return (
    <>
      <PageHeader
        title="Boletines"
        sub={`Armados con las capturas guardadas, sin texto fijo. Ahora: ${session}, ${clock} ET.`}
      />
      {state.status === 'loading' ? <p className="lede">Cargando…</p> : null}
      {state.status === 'error' ? <p className="lede">{state.message}</p> : null}
      {state.status === 'ready' ? (
        <div className="grid">
          {KINDS.map((kind) => (
            <Card key={kind.id} id={kind.id} title={kind.title} bulletin={state.data.bulletins[kind.id]} />
          ))}
        </div>
      ) : null}
    </>
  )
}
