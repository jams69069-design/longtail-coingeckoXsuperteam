export type StockChoice = {
  id: string
  ticker: string
  name: string
  kind: 'Stock' | 'ETF' | 'Commodity'
  image: string | null
}

export type CoinChoice = {
  id: string
  ticker: string
  name: string
  image: string | null
  price: number | null
  change: number | null
  category?: 'solana' | 'major' | 'search'
  marketCap?: number | null
  volume24h?: number | null
  change24h?: number | null
}

export type Watch = {
  stocks: string[]
  cryptos: string[]
}

const KEY = 'macro-watch'
const LIMIT = 16

function ids(value: unknown) {
  if (!Array.isArray(value)) return null
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length < 80).slice(0, LIMIT)
}

export function readWatch(): Watch | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const body = JSON.parse(raw) as { stocks?: unknown; cryptos?: unknown }
    const stocks = ids(body.stocks)
    const cryptos = ids(body.cryptos)
    if (!stocks || !cryptos) return null
    return { stocks, cryptos }
  } catch {
    return null
  }
}

export function writeWatch(watch: Watch) {
  localStorage.setItem(
    KEY,
    JSON.stringify({ stocks: watch.stocks.slice(0, LIMIT), cryptos: watch.cryptos.slice(0, LIMIT) }),
  )
}
