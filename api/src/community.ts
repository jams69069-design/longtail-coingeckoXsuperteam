import { spawn } from 'node:child_process'

import type { NewsMood } from './news.ts'

type TwitMessage = {
  entities?: { sentiment?: { basic?: string } | null }
}

const cache = new Map<string, { at: number; body: Community }>()

export type Community = {
  symbol: string
  source: 'stocktwits'
  mood: NewsMood
  detail: string
}

export function judgeTags(bull: number, bear: number, plain: number): { mood: NewsMood; detail: string } {
  const tagged = bull + bear
  const lean = bull - bear
  const verdict = tagged < 8 || Math.abs(lean) < 6 ? 'neutral' : lean > 0 ? 'fomo' : 'fud'
  const index = verdict === 'neutral' ? 50 : Math.max(0, Math.min(100, Math.round(50 + (lean / tagged) * 50)))
  const mood: NewsMood = { verdict, index, words: [], up: bull, down: bear, total: tagged + plain }
  const detail = `${bull} bullish · ${bear} bearish`
  return { mood, detail }
}

function readStream(stream: string): Promise<{ messages?: TwitMessage[] } | null> {
  const url = `https://api.stocktwits.com/api/2/streams/symbol/${stream}.json`
  return new Promise((resolve) => {
    const child = spawn(
      'python3',
      [
        '-c',
        'import sys,urllib.request\nurl=sys.argv[1]\nreq=urllib.request.Request(url,headers={"User-Agent":"247macro","Accept":"application/json"})\n\ntry:\n    with urllib.request.urlopen(req, timeout=20) as res:\n        sys.stdout.buffer.write(res.read())\nexcept Exception:\n    sys.exit(1)\n',
        url,
      ],
      { timeout: 25_000 },
    )
    const chunks: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', () => resolve(null))
    child.on('close', (code) => {
      if (code !== 0) {
        resolve(null)
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as { messages?: TwitMessage[] })
      } catch {
        resolve(null)
      }
    })
  })
}

function streamSymbol(symbol: string, kind: 'stock' | 'crypto') {
  const clean = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!clean || clean.length > 12) return ''
  return kind === 'crypto' ? `${clean}.X` : clean
}

export async function loadCommunity(symbol: string, kind: 'stock' | 'crypto'): Promise<Community> {
  const stream = streamSymbol(symbol, kind)
  const empty = (detail: string): Community => ({
    symbol: stream || symbol,
    source: 'stocktwits',
    mood: { verdict: 'neutral', index: 50, words: [], up: 0, down: 0, total: 0 },
    detail,
  })
  if (!stream) return empty('No symbol for this name. The needle stays in the middle.')
  const hit = cache.get(stream)
  if (hit && Date.now() - hit.at < 60_000) return hit.body
  const body = await readStream(stream)
  if (!body) return empty('No Stocktwits stream for this name. The needle stays in the middle.')
  let bull = 0
  let bear = 0
  let plain = 0
  for (const message of body.messages ?? []) {
    const tag = message.entities?.sentiment?.basic
    if (tag === 'Bullish') bull += 1
    else if (tag === 'Bearish') bear += 1
    else plain += 1
  }
  const judged = judgeTags(bull, bear, plain)
  const saved: Community = { symbol: stream, source: 'stocktwits', ...judged }
  cache.set(stream, { at: Date.now(), body: saved })
  return saved
}
