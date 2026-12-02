import { useApi } from '../lib/api.ts'
import { plain, signed, usdCompact } from '../lib/format.ts'

type Timeline = {
  coin: string
  net30d: number | null
  flow30d: number | null
  transactions: {
    date: string
    type: 'buy' | 'sell'
    change: number
    valueUsd: number
    balance: number
    averageEntryUsd: number
    sourceUrl: string
  }[]
}

const TYPE_ES = { buy: 'Compra', sell: 'Venta' } as const

export function TreasuryTimeline({ id }: { id: string }) {
  const state = useApi<Timeline>(`/treasury/${id}`)
  return (
    <section className="panel">
      <div className="panel-title">
        <h2>Compras y ventas</h2>
        <p className="sub">
          {state.status === 'ready' && state.data.net30d != null && state.data.flow30d != null
            ? `Últimos 30 días: ${state.data.net30d >= 0 ? '+' : ''}${state.data.net30d.toLocaleString('en-US')} ${state.data.coin} (${signed(state.data.flow30d * 100)}). Fuente: CoinGecko y los 8-K de cada compra.`
            : 'Historial de transacciones de CoinGecko.'}
        </p>
      </div>
      {state.status === 'loading' ? <p className="lede">Cargando…</p> : null}
      {state.status === 'error' ? <p className="lede">{state.message}</p> : null}
      {state.status === 'ready' && state.data.transactions.length === 0 ? (
        <p className="lede">CoinGecko no tiene transacciones para esta entidad.</p>
      ) : null}
      {state.status === 'ready' && state.data.transactions.length > 0 ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Tipo</th>
                <th className="n">Cambio</th>
                <th className="n">Valor</th>
                <th className="n">Tenencia</th>
                <th className="n">Costo prom.</th>
                <th>Fuente</th>
              </tr>
            </thead>
            <tbody>
              {state.data.transactions.map((tx) => (
                <tr key={`${tx.date}-${tx.type}-${tx.change}`}>
                  <td className="num">{tx.date.slice(0, 10)}</td>
                  <td>{TYPE_ES[tx.type]}</td>
                  <td className="n">{plain(tx.change, 0)}</td>
                  <td className="n">{usdCompact(tx.valueUsd)}</td>
                  <td className="n">{plain(tx.balance, 0)}</td>
                  <td className="n">{usdCompact(tx.averageEntryUsd)}</td>
                  <td>
                    <a href={tx.sourceUrl} target="_blank" rel="noreferrer">
                      8-K
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}
