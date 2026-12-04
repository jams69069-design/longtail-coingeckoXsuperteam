import type { ScreenerRow } from '../lib/api.ts'
import type { TapeBody } from '../lib/crypto.ts'
import type { SessionAsset } from '../lib/data.ts'
import { signed } from '../lib/format.ts'
import { newsDetail, tapeMood, type NewsMood } from '../lib/mood.ts'
import { easyOf, readOf, type ReadFocus } from '../lib/read.ts'
import type { CoinChoice } from '../lib/watch.ts'

export function Rail({
  assets,
  selectedId,
  coins,
  coinId,
  focus,
  onPick,
  onPickCoin,
}: {
  assets: SessionAsset[]
  selectedId: string
  coins: CoinChoice[]
  coinId: string
  focus: ReadFocus
  onPick: (id: string) => void
  onPickCoin: (id: string) => void
}) {
  return (
    <nav className="rail" aria-label="Names" data-tour="board">
      <p className="rail-label">Stocks (RWA)</p>
      {assets.map((item) => (
        <button
          key={item.id}
          type="button"
          className={focus === 'stock' && item.id === selectedId ? 'on' : ''}
          aria-pressed={focus === 'stock' && item.id === selectedId}
          onClick={() => onPick(item.id)}
        >
          <b>{item.ticker}</b>
          <span>{item.gap == null ? '—' : signed(item.gap)}</span>
        </button>
      ))}
      {coins.length > 0 ? (
        <>
          <p className="rail-label">Crypto</p>
          {coins.map((item) => {
            const pct = item.change24h ?? item.change
            return (
              <button
                key={item.id}
                type="button"
                className={focus === 'coin' && item.id === coinId ? 'on' : ''}
                aria-pressed={focus === 'coin' && item.id === coinId}
                onClick={() => onPickCoin(item.id)}
              >
                <b>{item.ticker}</b>
                <span>{pct == null ? '—' : signed(pct)}</span>
              </button>
            )
          })}
        </>
      ) : null}
    </nav>
  )
}

function Meter({
  name,
  verdict,
  index,
  left,
  mid,
  right,
  detail,
}: {
  name: string
  verdict: string
  index: number
  left: string
  mid: string
  right: string
  detail: string
}) {
  return (
    <article className="gauge">
      <header>
        <span>{name}</span>
        <em>
          <strong>{verdict}</strong>
          <b>{index}</b>
        </em>
      </header>
      <div className="gauge-track" role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={index} aria-valuetext={verdict}>
        <i style={{ left: `${index}%` }} />
      </div>
      <p className="gauge-scale">
        <span>{left}</span>
        <span>{mid}</span>
        <span>{right}</span>
      </p>
      <p className="fine">{detail}</p>
    </article>
  )
}

export function Decision({
  asset,
  coin,
  focus,
  coinTape,
  mood,
  insightsCount,
  screenerRow,
  community,
  mode,
}: {
  asset: SessionAsset | null
  coin: CoinChoice | null
  focus: ReadFocus
  coinTape: TapeBody | null
  mood: NewsMood
  insightsCount: number
  screenerRow: ScreenerRow | null
  community: { mood: NewsMood; detail: string }
  mode: 'easy' | 'advanced'
}) {
  const read = readOf(asset, coin, focus, { coinTape, mood, insightsCount, screenerRow })
  if (mode === 'easy') {
    const plain = easyOf(asset, coin, focus, mood, community.mood, { coinTape, insightsCount, screenerRow })
    return (
      <article className="decision" data-tour="card">
        <p className="kicker">
          {read.kicker} · Conviction {plain.convictionScore}/100 ({plain.convictionLabel})
        </p>
        <h1 className={plain.word.toLowerCase()}>{plain.word}</h1>
        <p className="say">{plain.say}</p>
        <div className="easy-bits">
          <p>
            <span>Conviction</span>
            <b>{plain.convictionScore}/100</b>
          </p>
          <p>
            <span>News</span>
            <b>{plain.news}</b>
          </p>
          <p>
            <span>People</span>
            <b>{plain.people}</b>
          </p>
        </div>
        {read.prints.length > 0 ? (
          <dl className="prints">
            {read.prints.map((item) => (
              <div key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </article>
    )
  }

  const activeTape = focus === 'coin' ? (coinTape?.reading ?? null) : (asset?.tape ?? null)
  const tape = tapeMood(activeTape)
  const word = (verdict: NewsMood['verdict']) => (verdict === 'fomo' ? 'Fomo' : verdict === 'fud' ? 'Fud' : 'Neutral')
  const newsWord = word(mood.verdict)
  const tapeWord = tape.verdict === 'long' ? 'Long' : tape.verdict === 'short' ? 'Short' : 'Neutral'
  return (
    <article className="decision" data-tour="card">
      <div className="decision-head">
        <div>
          <p className="kicker">{read.kicker}</p>
          <p className="decision-say">{read.say}</p>
        </div>
        <div className={`conviction-badge ${read.tone}`}>
          <span>Conviction</span>
          <strong>{read.convictionScore}</strong>
          <small>{read.convictionLabel}</small>
        </div>
      </div>
      <div className="gauges">
        <Meter name="Daily tape" verdict={tapeWord} index={tape.index} left="Short" mid="Neutral" right="Long" detail={tape.detail} />
        <Meter
          name="Headlines & Insights"
          verdict={newsWord}
          index={mood.index}
          left="Fud"
          mid="Neutral"
          right="Fomo"
          detail={newsDetail(mood, insightsCount)}
        />
        <Meter name="Community" verdict={word(community.mood.verdict)} index={community.mood.index} left="Fud" mid="Neutral" right="Fomo" detail={community.detail} />
      </div>
      {read.prints.length > 0 ? (
        <dl className="prints">
          {read.prints.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </article>
  )
}
