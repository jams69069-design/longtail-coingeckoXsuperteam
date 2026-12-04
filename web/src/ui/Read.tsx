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
      <p className="rail-label">Stocks</p>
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
          <p className="rail-label">Coins</p>
          {coins.map((item) => (
            <button
              key={item.id}
              type="button"
              className={focus === 'coin' && item.id === coinId ? 'on' : ''}
              aria-pressed={focus === 'coin' && item.id === coinId}
              onClick={() => onPickCoin(item.id)}
            >
              <b>{item.ticker}</b>
              <span>{item.change == null ? '—' : signed(item.change)}</span>
            </button>
          ))}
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
  mood,
  community,
  mode,
}: {
  asset: SessionAsset
  coin: CoinChoice | null
  focus: ReadFocus
  mood: NewsMood
  community: { mood: NewsMood; detail: string }
  mode: 'easy' | 'advanced'
}) {
  const read = readOf(asset, coin, focus)
  if (mode === 'easy') {
    const plain = easyOf(asset, coin, focus, mood, community.mood)
    return (
      <article className="decision" data-tour="card">
        <p className="kicker">{read.kicker}</p>
        <h1 className={plain.word.toLowerCase()}>{plain.word}</h1>
        <p className="say">{plain.say}</p>
        <div className="easy-bits">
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
  const tape = tapeMood(asset.tape, focus === 'coin')
  const word = (verdict: NewsMood['verdict']) => (verdict === 'fomo' ? 'Fomo' : verdict === 'fud' ? 'Fud' : 'Neutral')
  const newsWord = word(mood.verdict)
  const tapeWord = tape.verdict === 'long' ? 'Long' : tape.verdict === 'short' ? 'Short' : 'Neutral'
  return (
    <article className="decision" data-tour="card">
      <p className="kicker">{read.kicker}</p>
      <div className="gauges">
        <Meter name="Daily tape" verdict={tapeWord} index={tape.index} left="Short" mid="Neutral" right="Long" detail={tape.detail} />
        <Meter name="Headlines" verdict={newsWord} index={mood.index} left="Fud" mid="Neutral" right="Fomo" detail={newsDetail(mood)} />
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
