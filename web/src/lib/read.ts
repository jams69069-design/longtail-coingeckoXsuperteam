import type { ScreenerRow } from './api.ts'
import type { PoolCard, TapeBody, TapeReading } from './crypto.ts'
import type { SessionAsset } from './data.ts'
import { compactUsd, signed, usd } from './format.ts'
import type { NewsMood } from './mood.ts'
import type { CoinChoice } from './watch.ts'

export type ReadFocus = 'stock' | 'coin'

function money(value: number | null | undefined) {
  return value == null ? '—' : usd(value)
}

function verdictFromSide(side: 'long' | 'short' | null | undefined): 'Long' | 'Short' | 'Wait' {
  if (side === 'long') return 'Long'
  if (side === 'short') return 'Short'
  return 'Wait'
}

function toneFromWord(word: 'Long' | 'Short' | 'Wait'): 'long' | 'short' | 'wait' {
  if (word === 'Long') return 'long'
  if (word === 'Short') return 'short'
  return 'wait'
}

function rwaContextScore(asset: SessionAsset, side: 'long' | 'short' | null): number {
  const res = asset.pool.reserveUsd
  let liq = 0
  if (res != null && Number.isFinite(res) && res >= 10_000) {
    const lo = Math.log(10_000)
    const hi = Math.log(500_000)
    liq = 15 + Math.max(0, Math.min(1, (Math.log(res) - lo) / (hi - lo))) * 35
  }
  let gapScore = 10
  if (asset.gap != null && Number.isFinite(asset.gap)) {
    const mag = Math.max(0, Math.min(1, Math.abs(asset.gap) / 3)) * 20
    const align =
      (side === 'long' && asset.gap <= -0.5) || (side === 'short' && asset.gap >= 0.5)
        ? 10
        : Math.abs(asset.gap) >= 1
          ? 5
          : 0
    gapScore = mag + align
  }
  const parity =
    asset.paritySpan != null && Number.isFinite(asset.paritySpan)
      ? Math.max(5, Math.min(20, 20 - Math.abs(asset.paritySpan) * 6))
      : 10
  return Math.round(Math.max(0, Math.min(100, liq + gapScore + parity)))
}

function cryptoContextScore(coin: CoinChoice, side: 'long' | 'short' | null): number {
  const vol = coin.volume24h
  const mc = coin.marketCap
  const turnover =
    vol != null && mc != null && Number.isFinite(vol) && Number.isFinite(mc) && vol >= 0 && mc > 0
      ? Math.max(0, Math.min(1, vol / mc / 0.12)) * 50
      : 20
  const liq = Math.min(60, turnover + 10)
  const ch = coin.change24h ?? coin.change
  let momentum = 20
  if (ch != null && Number.isFinite(ch)) {
    if (side === 'long' && ch > 0) momentum = 20 + Math.max(0, Math.min(1, ch / 6)) * 20
    else if (side === 'long' && ch < -8) momentum = 10
    else if (side === 'short' && ch < 0) momentum = 20 + Math.max(0, Math.min(1, -ch / 6)) * 20
    else if (side === 'short' && ch > 8) momentum = 10
  }
  return Math.round(Math.max(0, Math.min(100, liq + momentum)))
}

function sentimentScore(newsIndex: number, insightsCount: number, side: 'long' | 'short' | null): number {
  const idx = Number.isFinite(newsIndex) ? Math.max(0, Math.min(100, newsIndex)) : 50
  const adj =
    side === 'long' ? (idx - 50) * 0.65 : side === 'short' ? (50 - idx) * 0.65 : Math.abs(idx - 50) * 0.2
  const boost = Math.min(3, insightsCount) * (side ? 6 : 3)
  return Math.round(Math.max(0, Math.min(100, 50 + adj + boost)))
}

export function convictionFor(opts: {
  tape: PoolCard | TapeReading | null
  isRwa: boolean
  asset?: SessionAsset | null
  coin?: CoinChoice | null
  newsIndex: number
  insightsCount: number
  screenerRow?: ScreenerRow | null
}): { score: number; label: string } {
  if (opts.screenerRow) {
    return { score: opts.screenerRow.convictionScore, label: opts.screenerRow.convictionLabel }
  }
  const tape = opts.tape
  if (!tape || tape.side == null) {
    return { score: 0, label: 'Neutral / Wait' }
  }
  const ctx = opts.isRwa && opts.asset
    ? rwaContextScore(opts.asset, tape.side)
    : opts.coin
      ? cryptoContextScore(opts.coin, tape.side)
      : 50
  const sent = sentimentScore(opts.newsIndex, opts.insightsCount, tape.side)
  const score = Math.round(
    opts.isRwa ? tape.score * 0.5 + ctx * 0.3 + sent * 0.2 : tape.score * 0.6 + ctx * 0.2 + sent * 0.2,
  )
  if (score < 60) return { score, label: 'Neutral / Wait' }
  if (tape.side === 'long') return { score, label: score >= 75 ? 'High Conviction Long' : 'Constructive Long' }
  return { score, label: score >= 75 ? 'High Conviction Short' : 'Constructive Short' }
}

function printsOfStock(asset: SessionAsset, tape: PoolCard | null) {
  return [
    { label: 'New York close', value: money(asset.sessionClose) },
    { label: 'Solana now', value: money(asset.priceNow) },
    { label: 'From the close', value: asset.gap == null ? '—' : signed(asset.gap) },
    { label: 'Entry ref', value: money(tape?.entry) },
    { label: 'Invalidation', value: money(tape?.level) },
    { label: 'Pool reserve', value: compactUsd(asset.pool.reserveUsd) },
  ]
}

function printsOfCoin(coin: CoinChoice, tape: TapeBody | null) {
  const reading = tape?.reading
  const price = coin.price ?? tape?.candles.at(-1)?.c ?? null
  const ch = coin.change24h ?? coin.change
  return [
    { label: 'Price', value: money(price) },
    { label: '24h change', value: ch == null ? '—' : signed(ch) },
    { label: '24h volume', value: compactUsd(coin.volume24h) },
    { label: 'Entry ref', value: money(reading?.entry) },
    { label: 'Invalidation', value: money(reading?.level) },
    { label: 'Tape source', value: tape?.source === 'coingecko-onchain' ? 'Solana DEX pool' : tape?.source === 'coingecko-spot' ? 'Spot OHLC proxy' : '—' },
  ]
}

export function readOf(
  asset: SessionAsset | null,
  coin: CoinChoice | null,
  focus: ReadFocus,
  opts?: {
    coinTape?: TapeBody | null
    mood?: NewsMood
    insightsCount?: number
    screenerRow?: ScreenerRow | null
  },
) {
  const newsIndex = opts?.mood?.index ?? 50
  const insightsCount = opts?.insightsCount ?? 0

  if (focus === 'coin' && coin) {
    const tape = opts?.coinTape?.reading ?? null
    const word = verdictFromSide(tape?.side)
    const conviction = convictionFor({
      tape,
      isRwa: false,
      coin,
      newsIndex,
      insightsCount,
      screenerRow: opts?.screenerRow,
    })
    const sourceText =
      opts?.coinTape?.source === 'coingecko-onchain'
        ? 'Solana DEX pool (on-chain)'
        : opts?.coinTape?.source === 'coingecko-spot'
          ? 'CoinGecko global spot OHLC (proxy, not a Solana pool)'
          : 'Loading tape'
    const say = tape
      ? `${coin.ticker} (${sourceText}): ${tape.line}`
      : `Loading ${coin.ticker} daily tape from CoinGecko.`
    return {
      word,
      tone: toneFromWord(word),
      kicker: `${coin.ticker} · ${coin.category === 'major' ? 'Global major' : coin.category === 'search' ? 'CoinGecko search' : 'Solana'}`,
      say,
      kill: tape?.risk ?? 'Waiting for closed candles.',
      convictionScore: conviction.score,
      convictionLabel: conviction.label,
      prints: printsOfCoin(coin, opts?.coinTape ?? null),
    }
  }

  if (!asset) {
    return {
      word: 'Wait' as const,
      tone: 'wait' as const,
      kicker: 'Desk',
      say: 'No RWA asset selected.',
      kill: '',
      convictionScore: 0,
      convictionLabel: 'Neutral / Wait',
      prints: [] as { label: string; value: string }[],
    }
  }

  const tape = asset.tape ?? null
  const word = verdictFromSide(tape?.side)
  const conviction = convictionFor({
    tape,
    isRwa: true,
    asset,
    newsIndex,
    insightsCount,
    screenerRow: opts?.screenerRow,
  })
  const gap = asset.gap == null ? 'an unknown distance' : signed(asset.gap)
  const place = `The token sits ${gap} from the New York close${asset.sessionClose == null ? '' : ` of ${usd(asset.sessionClose)}`}.`
  const detail = tape ? `${place} ${tape.line}` : `${place} There is no Solana pool tape yet.`
  return {
    word,
    tone: toneFromWord(word),
    kicker: `${asset.ticker} · ${asset.kind} · 1d`,
    say: detail,
    kill: tape?.risk ?? 'No Solana pool on file.',
    convictionScore: conviction.score,
    convictionLabel: conviction.label,
    prints: printsOfStock(asset, tape),
  }
}

export function easyOf(
  asset: SessionAsset | null,
  coin: CoinChoice | null,
  focus: ReadFocus,
  mood: NewsMood,
  community: NewsMood,
  opts?: {
    coinTape?: TapeBody | null
    insightsCount?: number
    screenerRow?: ScreenerRow | null
  },
) {
  const news = mood.verdict === 'fomo' ? 'Hot' : mood.verdict === 'fud' ? 'Cold' : 'Quiet'
  const people = community.verdict === 'fomo' ? 'Bullish' : community.verdict === 'fud' ? 'Bearish' : 'Split'
  const insightsCount = opts?.insightsCount ?? 0

  if (focus === 'coin' && coin) {
    const reading = opts?.coinTape?.reading ?? null
    const word = verdictFromSide(reading?.side)
    const conviction = convictionFor({
      tape: reading,
      isRwa: false,
      coin,
      newsIndex: mood.index,
      insightsCount,
      screenerRow: opts?.screenerRow,
    })
    const chText = coin.change24h ?? coin.change
    const move = chText == null ? '' : `${coin.ticker} is ${signed(chText)} over 24h. `
    const say = reading
      ? `${move}${reading.risk}`.trim()
      : `${move}Reading daily tape from CoinGecko.`.trim()
    return { word, say, news, people, convictionScore: conviction.score, convictionLabel: conviction.label }
  }

  if (!asset) {
    return { word: 'Wait' as const, say: 'Pick an asset to read.', news, people, convictionScore: 0, convictionLabel: 'Neutral / Wait' }
  }

  const gap = asset.gap == null ? null : signed(asset.gap)
  const place = gap == null ? 'The distance from the New York close is unknown.' : `It sits ${gap} from the New York close.`
  const tape = asset.tape ?? null
  const word = verdictFromSide(tape?.side)
  const conviction = convictionFor({
    tape,
    isRwa: true,
    asset,
    newsIndex: mood.index,
    insightsCount,
    screenerRow: opts?.screenerRow,
  })
  const why = tape ? tape.risk : 'There is no pool to read.'
  return {
    word,
    say: `${place} ${why}`.trim(),
    news,
    people,
    convictionScore: conviction.score,
    convictionLabel: conviction.label,
  }
}
