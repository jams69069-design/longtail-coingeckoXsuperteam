import { useRef } from 'react'

import type { CryptoCard } from '../lib/crypto.ts'
import type { SessionAsset } from '../lib/data.ts'
import { signed, usd } from '../lib/format.ts'
import type { LedgerRow } from '../lib/live.ts'
import { gsap, prefersReducedMotion, useGSAP } from '../lib/motion.ts'
import { stockLine } from '../lib/script.ts'
import type { CoinChoice } from '../lib/watch.ts'

function tone(gap: number | null) {
  if (gap == null) return 'flat'
  return gap >= 0 ? 'up' : 'down'
}

function Mark({ asset }: { asset: SessionAsset }) {
  if (asset.image) return <img src={asset.image} alt="" />
  return <b>{asset.ticker.slice(0, 1)}</b>
}

export function Board({
  assets,
  selected,
  row,
  crypto,
  prior,
  daily,
  since,
  coin,
  coins,
  onPick,
  onPickCoin,
}: {
  assets: SessionAsset[]
  selected: SessionAsset
  row: LedgerRow | null
  crypto: CryptoCard | null
  prior: string | null
  daily: string | null
  since: string | null
  coin: CoinChoice | null
  coins: CoinChoice[]
  onPick: (id: string) => void
  onPickCoin: (id: string) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const figure = useRef<HTMLSpanElement>(null)
  const stock = stockLine(selected, row)
  const lead = crypto && crypto.pools.length > 0 ? (crypto.pools[crypto.lead] ?? null) : null
  const ids = assets.map((item) => item.id).join('|')

  useGSAP(
    () => {
      if (prefersReducedMotion()) return
      gsap.from('.pump', {
        y: 22,
        opacity: 0,
        rotate: -1.4,
        duration: 0.5,
        stagger: 0.04,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      })
    },
    { scope: root, dependencies: [ids] },
  )

  useGSAP(
    () => {
      const node = figure.current
      if (!node) return
      if (selected.gap == null) {
        node.textContent = '—'
        return
      }
      if (prefersReducedMotion()) {
        node.textContent = signed(selected.gap)
        return
      }
      const counter = { value: 0 }
      node.textContent = signed(0)
      gsap.to(counter, {
        value: selected.gap,
        duration: 0.65,
        ease: 'power2.out',
        onUpdate: () => {
          node.textContent = signed(counter.value)
        },
      })
    },
    { scope: root, dependencies: [selected.id, selected.gap] },
  )

  return (
    <div className="board" ref={root}>
      <div className="pnl-row">
        <article className={`pnl ${tone(selected.gap)}`} data-tour="card">
          <header>
            <span className="mark">
              <Mark asset={selected} />
            </span>
            <span>
              <b>{selected.ticker}</b>
              <small>{selected.name}</small>
            </span>
            <em>vs close</em>
          </header>
          {selected.tape ? (
            <div className="tape-read">
              <strong className={`tape-call ${selected.tape.side ?? 'flat'}`}>
                {selected.tape.side === 'long' ? 'Long' : selected.tape.side === 'short' ? 'Short' : 'No side'}
                <span>{selected.tape.score}/100</span>
              </strong>
              <p>{selected.tape.line}</p>
              <p className="fine">{selected.tape.risk}</p>
              <p className="fine">{selected.tape.note ?? 'Solana pool tape. Not the NYSE tape.'}</p>
            </div>
          ) : (
            <p className="fine">No Solana pool, so there is no Wyckoff read.</p>
          )}
          <span className="pnl-num" ref={figure}>
            {selected.gap == null ? '—' : signed(selected.gap)}
          </span>
          <dl>
            <div>
              <dt>Entry</dt>
              <dd>{selected.sessionClose == null ? '—' : usd(selected.sessionClose)}</dd>
            </div>
            <div>
              <dt>Mark</dt>
              <dd>{selected.priceNow == null ? '—' : usd(selected.priceNow)}</dd>
            </div>
            <div>
              <dt>Monday</dt>
              <dd>{row?.anchored && row.check != null ? signed(row.check) : 'open'}</dd>
            </div>
          </dl>
          <p>{stock.say}</p>
          {daily ? <p>{daily}</p> : null}
          {since ? <p className="fine">{since}</p> : null}
          <p className="fine">{stock.risk}</p>
          {prior ? <p className="fine">{prior}</p> : null}
        </article>
        {lead ? (
          <article className={`pnl pool ${lead.side === 'short' ? 'down' : lead.side === 'long' ? 'up' : 'flat'}`}>
            <header>
              <span>
                <b>{lead.label}</b>
                <small>Pool tape</small>
              </span>
              <em>{lead.side ?? 'flat'}</em>
            </header>
            <span className="pnl-num score">{lead.score}</span>
            <p>{lead.line}</p>
            <p className="fine">{lead.risk}</p>
            <p className="fine">{lead.previous}</p>
          </article>
        ) : crypto?.missing ? (
          <article className="pnl flat">
            <header>
              <span>
                <b>Pool tape</b>
                <small>Not on this card</small>
              </span>
            </header>
            <p>{crypto.missing}</p>
          </article>
        ) : null}
        {coin ? (
          <article className={`pnl ${coin.change == null ? 'flat' : coin.change >= 0 ? 'up' : 'down'}`}>
            <header>
              <span className="mark">{coin.image ? <img src={coin.image} alt="" /> : <b>{coin.ticker.slice(0, 1)}</b>}</span>
              <span>
                <b>{coin.ticker}</b>
                <small>{coin.name}</small>
              </span>
              <em>24h</em>
            </header>
            <span className="pnl-num">{coin.change == null ? '—' : signed(coin.change)}</span>
            <p>
              {coin.ticker} last printed at {coin.price == null ? '—' : usd(coin.price)}. This coin is not measured against the NYSE close.
            </p>
          </article>
        ) : null}
      </div>
      <div className="pumps" data-tour="board">
        {assets.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`pump ${tone(item.gap)} ${item.id === selected.id ? 'on' : ''}`}
            aria-pressed={item.id === selected.id}
            onClick={() => onPick(item.id)}
          >
            <span className="mark">
              <Mark asset={item} />
            </span>
            <span className="pump-copy">
              <b>{item.ticker}</b>
              <small>{item.kind}</small>
            </span>
            <strong>{item.gap == null ? '—' : signed(item.gap)}</strong>
          </button>
        ))}
      </div>
      {coins.length > 0 ? (
        <div className="pumps coins">
          {coins.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`pump ${item.change == null ? 'flat' : item.change >= 0 ? 'up' : 'down'} ${item.id === coin?.id ? 'on' : ''}`}
              aria-pressed={item.id === coin?.id}
              onClick={() => onPickCoin(item.id)}
            >
              <span className="mark">{item.image ? <img src={item.image} alt="" /> : <b>{item.ticker.slice(0, 1)}</b>}</span>
              <span className="pump-copy">
                <b>{item.ticker}</b>
                <small>Crypto</small>
              </span>
              <strong>{item.change == null ? '—' : signed(item.change)}</strong>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
