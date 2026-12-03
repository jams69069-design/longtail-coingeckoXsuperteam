import { cg } from './coingecko.ts'

export type Headline = {
  title: string
  url: string
  source: string
  postedAt: string
}

type NewsItem = {
  title?: string
  url?: string
  source_name?: string
  posted_at?: string
}

const FOMO = ['surge', 'surges', 'surged', 'rally', 'rallies', 'soars', 'soaring', 'breakout', 'upgrade', 'upgraded', 'dividends', 'dividend', 'bullish', 'all-time', 'skyrocket', 'jumps', 'jumped', 'record high']
const FUD = ['crash', 'crashes', 'crashed', 'plunge', 'plunges', 'plunged', 'selloff', 'sell-off', 'lawsuit', 'hacked', 'hack', 'downgrade', 'downgraded', 'bankruptcy', 'fraud', 'bearish', 'investigation', 'collapse', 'collapsed', 'warning']

export type NewsMood = {
  verdict: 'fomo' | 'fud' | 'neutral'
  index: number
  words: string[]
  up: number
  down: number
  total: number
}

function wordsIn(title: string, list: string[]) {
  return list.filter((word) => new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(title))
}

export function judgeHeadlines(titles: string[]): NewsMood {
  let up = 0
  let down = 0
  const words = new Set<string>()
  for (const title of titles) {
    const fomo = wordsIn(title, FOMO)
    const fud = wordsIn(title, FUD)
    if (fomo.length > 0 && fud.length === 0) up += 1
    if (fud.length > 0 && fomo.length === 0) down += 1
    for (const word of [...fomo, ...fud]) words.add(word.toLowerCase())
  }
  const sum = up - down
  const verdict = sum >= 2 ? 'fomo' : sum <= -2 ? 'fud' : 'neutral'
  const index = verdict === 'neutral' ? 50 : Math.max(0, Math.min(100, 50 + sum * 15))
  return { verdict, index, words: [...words], up, down, total: titles.length }
}

export async function loadNews(coinId: string): Promise<{ headlines: Headline[]; mood: NewsMood }> {
  if (!/^[a-z0-9-]{1,80}$/.test(coinId)) return { headlines: [], mood: judgeHeadlines([]) }
  const body = await cg<NewsItem[]>(`/news?coin_id=${encodeURIComponent(coinId)}`, 5 * 60_000).catch(() => [])
  if (!Array.isArray(body)) return { headlines: [], mood: judgeHeadlines([]) }
  const headlines = body
    .filter((item) => typeof item.title === 'string' && typeof item.url === 'string' && item.url.startsWith('https://'))
    .slice(0, 4)
    .map((item) => ({
      title: item.title as string,
      url: item.url as string,
      source: item.source_name || 'CoinGecko',
      postedAt: item.posted_at || '',
    }))
  return { headlines, mood: judgeHeadlines(headlines.map((item) => item.title)) }
}
