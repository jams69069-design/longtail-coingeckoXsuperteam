export const scoreWeights = [
  { key: 'sigma', label: 'Thin cushion', weight: 0.4 },
  { key: 'exposure', label: 'Crypto exposure', weight: 0.3 },
  { key: 'mnav', label: 'mNAV pressure', weight: 0.2 },
  { key: 'flow', label: '30-day selling', weight: 0.1 },
] as const

export type DriverKey = (typeof scoreWeights)[number]['key']
export type Kind = 'Stock' | 'ETF' | 'Commodity'

export type Asset = {
  id: string
  ticker: string
  name: string
  kind: Kind
  sessionClose: number
  priceNow: number
  liquidityOff: number
  liquiditySession: number
  tradesOff: number
  tradesSession: number
  tradesKnown: boolean
  weekendImplied: number | null
  mondayOpen: number | null
  issuers: { name: string; price: number; parity: number }[]
  spark: number[]
  gap: number
  liquidity: number
  tradeRatio: number
  paritySpan: number
  mondayCheck: number | null
  enough: boolean
  apiUrl: string
}

export type Company = {
  id: string
  name: string
  kind: 'Company' | 'Government'
  coin: 'BTC' | 'ETH' | 'SOL'
  entry: number
  price: number
  vol30: number
  cryptoValue: number
  entityValue: number | null
  marketCap: number | null
  holdings30d: number
  flowKnown: boolean
  mnavKnown: boolean
  cushion: number | null
  sigma: number | null
  exposure: number | null
  mnav: number | null
  flow: number | null
  drivers: Record<DriverKey, number>
  score: number
}

export const endpoints: { path: string; use: string; analyst?: boolean }[] = [
  { path: 'GET /rwas/markets', use: 'Precio tokenizado de acciones, ETFs y commodities' },
  { path: 'GET /rwas/markets?ids=', use: 'MSTR y COIN tokenizados, siempre en el escritorio' },
  { path: 'GET /rwas/{id}', use: 'Emisores y tokens del mismo activo' },
  { path: 'GET /rwas/{id}/market_chart', use: 'Historia para el cierre de las 16:00 ET y el lunes' },
  { path: 'GET /coins/markets', use: 'Precio de cada token emisor' },
  { path: 'GET /onchain/networks/solana/tokens/{address}/trades', use: 'Trades fuera de horario', analyst: true },
  { path: 'GET /companies/public_treasury/{coin_id}', use: 'Tesoros de BTC, ETH y SOL' },
  { path: 'GET /public_treasury/{entity_id}', use: 'm_nav y valor total de la tesorería (mNAV, exposición)' },
  { path: 'GET /entities/list', use: 'Id de entidad para el historial de tesorería' },
  { path: 'GET /public_treasury/{entity_id}/transaction_history', use: 'Compras y ventas a 30 días (flujo) y la línea de tiempo' },
  { path: 'GET /coins/{id}/market_chart', use: 'Volatilidad a 30 días de BTC, ETH y SOL' },
  { path: 'GET /insights', use: 'Contexto en los boletines, solo si mencionan BTC, ETH, SOL o un RWA tokenizado', analyst: true },
]
