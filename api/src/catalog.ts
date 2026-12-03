import { cg } from './coingecko.ts'
import type { Market } from './desk.ts'

const STABLES = new Set([
  'usdt',
  'usdc',
  'usds',
  'usde',
  'usdg',
  'usdy',
  'usd1',
  'pyusd',
  'usyc',
  'fdusd',
  'dai',
  'usdp',
  'tusd',
  'eurc',
  'usdt0',
])

const kinds: Record<string, 'Stock' | 'ETF' | 'Commodity'> = {
  stock: 'Stock',
  etf: 'ETF',
  commodity: 'Commodity',
}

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
}

type CoinMarket = {
  id: string
  symbol: string
  name: string
  image?: string | null
  current_price?: number | null
  price_change_percentage_24h?: number | null
}

function https(value: string | null | undefined) {
  return typeof value === 'string' && value.startsWith('https://') ? value : null
}

let cached: { at: number; body: { stocks: StockChoice[]; cryptos: CoinChoice[] } } | null = null

export async function loadCatalog() {
  if (cached && Date.now() - cached.at < 60_000) return cached.body
  const stocks: StockChoice[] = []
  for (const page of [1, 2]) {
    const batch = await cg<Market[]>(`/rwas/markets?order=volume_desc&per_page=50&page=${page}&sparkline=false`, 60_000)
    for (const market of batch) {
      const kind = kinds[market.asset_type]
      if (!kind) continue
      stocks.push({
        id: market.id,
        ticker: market.symbol.toUpperCase(),
        name: market.name,
        kind,
        image: https(market.image),
      })
    }
    if (batch.length < 50) break
  }
  const coins = await cg<CoinMarket[]>(
    '/coins/markets?vs_currency=usd&category=solana-ecosystem&order=volume_desc&per_page=80&sparkline=false',
    60_000,
  )
  const cryptos = coins
    .filter((coin) => !STABLES.has(coin.symbol.toLowerCase()))
    .slice(0, 30)
    .map((coin) => ({
      id: coin.id,
      ticker: coin.symbol.toUpperCase(),
      name: coin.name,
      image: https(coin.image),
      price: typeof coin.current_price === 'number' ? coin.current_price : null,
      change: typeof coin.price_change_percentage_24h === 'number' ? coin.price_change_percentage_24h : null,
    }))
  const body = { stocks, cryptos }
  cached = { at: Date.now(), body }
  return body
}
