import { cg, coinGeckoOrigin, mapPool } from './coingecko.ts'
import { realizedVol, treasuryScore } from './score.ts'
import { inRegularSession, lastSessionClose, lastWeekOpen, nearest } from './session.ts'

const ASSET_LIMIT = 8

type Kind = 'Stock' | 'ETF' | 'Commodity'

type RwaMarket = {
  id: string
  symbol: string
  name: string
  asset_type: 'stock' | 'etf' | 'commodity'
  tokenized_market_data?: { current_price?: number | null; total_volume?: number | null } | null
}

type RwaDetail = {
  tokens?: {
    id: string
    name: string
    platforms?: Record<string, string>
    issuer_details?: { name?: string }
  }[]
}

type Chart = {
  tokenized_prices?: [number, number][]
  tokenized_total_volumes?: [number, number][]
}

type CoinMarket = { id: string; current_price?: number | null; market_cap?: number | null }

type TreasuryList = {
  companies?: {
    name: string
    symbol: string
    total_holdings?: number
    total_entry_value_usd?: number
    total_current_value_usd?: number
    market_cap?: number
  }[]
}

type CoinChart = { prices?: [number, number][] }

const kindOf: Record<RwaMarket['asset_type'], Kind> = {
  stock: 'Stock',
  etf: 'ETF',
  commodity: 'Commodity',
}

function sameUnit(price: number, reference: number) {
  if (!(price > 0) || !(reference > 0)) return false
  const ratio = price / reference
  return ratio > 0.4 && ratio < 2.5
}

type TradeRow = {
  block_timestamp?: string
  timestamp?: string
  attributes?: { block_timestamp?: string; timestamp?: string }
}

function tradeTime(row: TradeRow) {
  const raw = row.attributes?.block_timestamp ?? row.block_timestamp ?? row.attributes?.timestamp ?? row.timestamp
  if (!raw) return null
  const time = Date.parse(raw)
  return Number.isFinite(time) ? time : null
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length === 0) return 0
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
}

function volumeSplit(points: [number, number][]) {
  let session = 0
  let sessionCount = 0
  let off = 0
  let offCount = 0
  for (const [time, value] of points) {
    if (!Number.isFinite(value)) continue
    if (inRegularSession(time)) {
      session += value
      sessionCount += 1
    } else {
      off += value
      offCount += 1
    }
  }
  if (sessionCount === 0 || offCount === 0) return { off: 0, session: 0, ratio: 0 }
  const offAvg = off / offCount
  const sessionAvg = session / sessionCount
  return { off: offAvg, session: sessionAvg, ratio: sessionAvg === 0 ? 0 : offAvg / sessionAvg }
}

async function buildAsset(market: RwaMarket) {
  const priceNow = market.tokenized_market_data?.current_price
  if (priceNow == null || !Number.isFinite(priceNow) || priceNow <= 0) return null
  const chartPath = `/rwas/${market.id}/market_chart?days=8&interval=hourly`
  const [detail, chart] = await Promise.all([
    cg<RwaDetail>(`/rwas/${market.id}?tokens=true`, 5 * 60_000).catch(() => ({ tokens: [] }) as RwaDetail),
    cg<Chart>(chartPath, 5 * 60_000).catch(() => ({}) as Chart),
  ])
  const prices = chart.tokenized_prices ?? []
  const closeAt = lastSessionClose()
  const sessionClose = nearest(prices, closeAt, 'before') ?? priceNow
  const weekOpen = lastWeekOpen()
  const weekendImplied = weekOpen == null ? null : nearest(prices, weekOpen, 'before')
  const mondayOpen = weekOpen == null ? null : nearest(prices, weekOpen, 'after')
  const mondayCheck =
    weekendImplied != null && weekendImplied > 0 && mondayOpen != null
      ? (100 * (mondayOpen - weekendImplied)) / weekendImplied
      : null
  const volumes = volumeSplit(chart.tokenized_total_volumes ?? [])
  const solana = (detail.tokens ?? []).find((token) => token.platforms?.solana)
  let tradesOff = 0
  let tradesSession = 0
  let tradesKnown = false
  if (solana?.platforms?.solana) {
    const trades = await cg<{ data?: TradeRow[] }>(
      `/onchain/networks/solana/tokens/${solana.platforms.solana}/trades`,
      5 * 60_000,
    ).catch(() => null)
    const times = (trades?.data ?? []).map(tradeTime).filter((time): time is number => time != null)
    if (times.length > 0) {
      tradesKnown = true
      tradesSession = times.filter((time) => inRegularSession(time)).length
      tradesOff = times.length - tradesSession
    }
  }
  const tokenIds = (detail.tokens ?? []).map((token) => token.id).filter(Boolean)
  const markets = tokenIds.length
    ? await cg<CoinMarket[]>(
        `/coins/markets?vs_currency=usd&ids=${encodeURIComponent(tokenIds.join(','))}&per_page=250&precision=full`,
        90_000,
      ).catch(() => [] as CoinMarket[])
    : []
  const priceById = new Map(markets.map((row) => [row.id, row.current_price ?? null]))
  const issuers = (detail.tokens ?? [])
    .map((token) => {
      const price = priceById.get(token.id)
      if (price == null || !Number.isFinite(price)) return null
      return { name: token.issuer_details?.name || token.name, price }
    })
    .filter((row): row is { name: string; price: number } => row != null)
  const comparable = issuers.filter((issuer) => sameUnit(issuer.price, priceNow))
  const byName = new Map<string, { name: string; price: number }>()
  for (const issuer of comparable) {
    const prev = byName.get(issuer.name)
    if (!prev || Math.abs(issuer.price - priceNow) < Math.abs(prev.price - priceNow)) byName.set(issuer.name, issuer)
  }
  const priced = byName.size > 0 ? [...byName.values()] : [{ name: 'Agregado', price: priceNow }]
  const mid = median(priced.map((issuer) => issuer.price))
  const withParity = priced.map((issuer) => ({
    ...issuer,
    parity: mid === 0 ? 0 : (100 * (issuer.price - mid)) / mid,
  }))
  const gap = (100 * (priceNow - sessionClose)) / sessionClose
  const spark = (prices.length > 0 ? prices.map((point) => point[1]) : [sessionClose, priceNow]).slice(-12)
  const enough = mondayCheck != null && (!tradesKnown || tradesOff >= 20)
  return {
    id: market.id,
    ticker: market.symbol.toUpperCase(),
    name: market.name,
    kind: kindOf[market.asset_type],
    sessionClose,
    priceNow,
    liquidityOff: volumes.off,
    liquiditySession: volumes.session || market.tokenized_market_data?.total_volume || 1,
    tradesOff,
    tradesSession: tradesKnown ? tradesSession : 0,
    tradesKnown,
    weekendImplied,
    mondayOpen,
    issuers: withParity,
    spark,
    gap,
    liquidity: volumes.ratio,
    tradeRatio: tradesSession === 0 ? 0 : tradesOff / tradesSession,
    paritySpan: withParity.reduce((max, issuer) => Math.max(max, Math.abs(issuer.parity)), 0),
    mondayCheck,
    enough,
    apiUrl: `${coinGeckoOrigin()}${chartPath}`,
  }
}

async function coinVol(coinId: string) {
  const chart = await cg<CoinChart>(`/coins/${coinId}/market_chart?vs_currency=usd&days=30&interval=daily`, 10 * 60_000)
  return realizedVol((chart.prices ?? []).map((point) => point[1]))
}

async function buildCompanies() {
  const coins = [
    ['bitcoin', 'BTC'],
    ['ethereum', 'ETH'],
    ['solana', 'SOL'],
  ] as const
  const vols = await mapPool(coins, 3, async ([id]) => [id, await coinVol(id).catch(() => null)] as const)
  const volById = new Map(vols)
  const lists = await mapPool(coins, 3, async ([id, symbol]) => {
    const body = await cg<TreasuryList>(`/companies/public_treasury/${id}?per_page=20`, 5 * 60_000).catch(() => ({ companies: [] }))
    return (body.companies ?? [])
      .filter((company) => (company.total_holdings ?? 0) > 0 && (company.total_current_value_usd ?? 0) > 0 && (company.total_entry_value_usd ?? 0) > 0)
      .slice(0, 2)
      .map((company) => ({ ...company, coin: symbol, coinId: id }))
  })
  return lists.flat().flatMap((company) => {
    const holdings = company.total_holdings ?? 0
    const current = company.total_current_value_usd ?? 0
    const entryValue = company.total_entry_value_usd ?? 0
    if (holdings <= 0 || current <= 0 || entryValue <= 0) return []
    const price = current / holdings
    const entry = entryValue / holdings
    const marketCap = company.market_cap && company.market_cap > 0 ? company.market_cap : null
    const scored = treasuryScore({
      entry,
      price,
      vol30: volById.get(company.coinId) ?? null,
      cryptoValue: current,
      entityValue: marketCap,
      flow: null,
    })
    return [
      {
        id: `${company.symbol}-${company.coin}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name: company.name,
        kind: 'Company' as const,
        coin: company.coin,
        entry,
        price,
        vol30: volById.get(company.coinId) ?? 0,
        cryptoValue: current,
        entityValue: marketCap,
        marketCap,
        holdings30d: 0,
        flowKnown: false,
        mnavKnown: marketCap != null,
        ...scored,
        flow: null as number | null,
      },
    ]
  })
}

let pending: Promise<Awaited<ReturnType<typeof buildDesk>>> | null = null

export function loadDesk() {
  if (!pending) {
    pending = buildDesk()
      .then((desk) => {
        setTimeout(() => {
          pending = null
        }, 60_000)
        return desk
      })
      .catch((error: unknown) => {
        pending = null
        throw error
      })
  }
  return pending
}

export async function buildDesk() {
  const markets = await cg<RwaMarket[]>(
    `/rwas/markets?order=volume_desc&per_page=${ASSET_LIMIT}&page=1&sparkline=false`,
    60_000,
  )
  const built = await mapPool(markets.slice(0, ASSET_LIMIT), 4, (market) => buildAsset(market).catch(() => null))
  const assets = built.filter((asset) => asset != null)
  const companies = await buildCompanies()
  return {
    source: 'coingecko',
    fetchedAt: new Date().toISOString(),
    assets,
    companies,
  }
}
