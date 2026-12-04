import type { PoolCard, TapeReading } from './crypto.ts'

export type NewsMood = {
  verdict: 'fomo' | 'fud' | 'neutral'
  index: number
  words: string[]
  up: number
  down: number
  total: number
}

export const EMPTY_MOOD: NewsMood = { verdict: 'neutral', index: 50, words: [], up: 0, down: 0, total: 0 }

export type TapeMood = {
  verdict: 'long' | 'short' | 'neutral'
  index: number
  detail: string
}

export function tapeMood(tape: PoolCard | TapeReading | null | undefined): TapeMood {
  if (!tape) {
    return { verdict: 'neutral', index: 50, detail: 'No closed tape available.' }
  }
  if (tape.side === 'long' || tape.side === 'short') {
    return {
      verdict: tape.side,
      index: tape.side === 'long' ? tape.score : Math.max(0, 100 - tape.score),
      detail: tape.risk,
    }
  }
  return { verdict: 'neutral', index: 50, detail: tape.risk || 'No side on the daily tape.' }
}

export function newsDetail(mood: NewsMood, insightsCount = 0) {
  const headlineText = mood.total === 0 ? 'No headlines' : `${mood.up} up · ${mood.down} down`
  if (insightsCount <= 0) return `${headlineText}.`
  return `${headlineText} · ${insightsCount} ${insightsCount === 1 ? 'insight' : 'insights'}`
}
