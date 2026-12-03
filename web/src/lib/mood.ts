import type { PoolCard } from './crypto.ts'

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

export function tapeMood(tape: PoolCard | null | undefined, coin: boolean): TapeMood {
  if (coin) {
    return { verdict: 'neutral', index: 50, detail: 'The daily tape is on the chart.' }
  }
  if (!tape) {
    return { verdict: 'neutral', index: 50, detail: 'No pool.' }
  }
  if (tape.side === 'long' || tape.side === 'short') {
    return {
      verdict: tape.side,
      index: tape.side === 'long' ? tape.score : 100 - tape.score,
      detail: tape.risk,
    }
  }
  return { verdict: 'neutral', index: 50, detail: 'No side on the daily tape.' }
}

export function newsDetail(mood: NewsMood) {
  if (mood.total === 0) return 'No headlines.'
  return `${mood.up} up · ${mood.down} down`
}
