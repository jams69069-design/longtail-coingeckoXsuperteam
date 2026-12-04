import type { SessionAsset } from './data.ts'
import { signed, usd } from './format.ts'
import type { NewsMood } from './mood.ts'
import type { CoinChoice } from './watch.ts'

export type ReadFocus = 'stock' | 'coin'

function money(value: number | null) {
  return value == null ? '—' : usd(value)
}

function printsOf(asset: SessionAsset) {
  return [
    { label: 'New York close', value: money(asset.sessionClose) },
    { label: 'Solana now', value: money(asset.priceNow) },
    { label: 'From the close', value: asset.gap == null ? '—' : signed(asset.gap) },
  ]
}

export function readOf(asset: SessionAsset, coin: CoinChoice | null, focus: ReadFocus) {
  if (focus === 'coin' && coin) {
    return {
      word: 'Wait',
      tone: 'wait',
      kicker: `${coin.ticker} · coin`,
      say: `${coin.ticker} is not a stock. Advanced reads its Solana pool. It is not compared with a New York close.`,
      kill: coin.price == null ? 'No last price on file.' : `Last print ${usd(coin.price)}.`,
      prints: [] as { label: string; value: string }[],
    }
  }
  const tape = asset.tape
  const gap = asset.gap == null ? 'an unknown distance' : signed(asset.gap)
  const place = `The token sits ${gap} from the New York close${asset.sessionClose == null ? '' : ` of ${usd(asset.sessionClose)}`}. The meters use the Solana pool, not the New York tape.`
  return {
    word: 'Neutral',
    tone: 'wait',
    kicker: `${asset.ticker} · 1d`,
    say: place,
    kill: tape?.risk ?? '',
    prints: printsOf(asset),
  }
}

export function easyOf(
  asset: SessionAsset,
  coin: CoinChoice | null,
  focus: ReadFocus,
  mood: NewsMood,
  community: NewsMood,
) {
  const news = mood.verdict === 'fomo' ? 'Hot' : mood.verdict === 'fud' ? 'Cold' : 'Quiet'
  const people = community.verdict === 'fomo' ? 'Bullish' : community.verdict === 'fud' ? 'Bearish' : 'Split'
  if (focus === 'coin' && coin) {
    return { word: 'Wait', say: `${coin.ticker} is a coin. Advanced opens its pool.`, news, people }
  }
  const gap = asset.gap == null ? null : signed(asset.gap)
  const place = gap == null ? 'The distance from the New York close is unknown.' : `It sits ${gap} from the New York close.`
  const side = asset.tape?.side
  if (side === 'long' || side === 'short') {
    return { word: side === 'long' ? 'Long' : 'Short', say: `${place} ${asset.tape?.risk ?? ''}`.trim(), news, people }
  }
  const why = asset.tape ? 'There is no clear side.' : 'There is no pool to read.'
  return { word: 'Wait', say: `${place} ${why}`, news, people }
}
