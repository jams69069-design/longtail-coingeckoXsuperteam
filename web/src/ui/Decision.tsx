import type { SessionAsset } from '../lib/data.ts'
import type { CryptoCard } from '../lib/crypto.ts'
import { FACTORS } from '../lib/crypto.ts'
import type { LedgerRow } from '../lib/live.ts'
import { stockLine } from '../lib/script.ts'

export function cardText(
  asset: SessionAsset,
  row: LedgerRow | null,
  crypto: CryptoCard | null,
  prior: string | null = null,
  daily: string | null = null,
  since: string | null = null,
) {
  const stock = stockLine(asset, row)
  const tape = asset.tape
  const lead = crypto && crypto.pools.length > 0 ? crypto.pools[crypto.lead] : null
  return [tape?.line, tape?.risk, tape?.note, stock.say, daily, since, stock.risk, prior, lead?.line, lead?.risk, lead?.previous, crypto?.missing, 'Data by Coingecko API']
    .filter((line): line is string => Boolean(line))
    .join('\n')
}

export function Decision({
  asset,
  row,
  crypto,
}: {
  asset: SessionAsset
  row: LedgerRow | null
  crypto: CryptoCard | null
}) {
  const stock = stockLine(asset, row)
  const lead = crypto && crypto.pools.length > 0 ? crypto.pools[crypto.lead] ?? null : null
  return (
    <section className="decision">
      <p className="eyebrow">Daily card</p>
      <h2>{stock.say}</h2>
      <p className="risk">{stock.risk}</p>
      {lead ? (
        <>
          <h2>{lead.line}</h2>
          <p className="risk">{lead.risk}</p>
          <p className="risk">{lead.previous}</p>
        </>
      ) : null}
      {crypto?.missing ? <p className="risk">{crypto.missing}</p> : null}
    </section>
  )
}

export function CryptoFactors({ crypto }: { crypto: CryptoCard }) {
  if (crypto.pools.length === 0) return null
  return (
    <div className="factors">
      {crypto.pools.map((pool) => (
        <article key={pool.address}>
          <h3>{pool.label}</h3>
          <p>{pool.line}</p>
          <p className="risk">{pool.risk}</p>
          <p className="risk">{pool.previous}</p>
          <ul>
            {FACTORS.map((factor) => (
              <li key={factor.key}>
                <span>{factor.label}</span>
                <b>
                  {pool.factors[factor.key]} / {factor.cap}
                </b>
              </li>
            ))}
          </ul>
          <a href={pool.ohlcv}>Pool OHLCV</a>
        </article>
      ))}
    </div>
  )
}
