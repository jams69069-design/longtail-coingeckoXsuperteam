import { describe, expect, it } from 'vitest'

import {
  etInstant,
  etParts,
  inRegularSession,
  lastSessionClose,
  lastWeekOpen,
  nearest,
  nextSessionOpen,
} from './session.ts'

describe('etInstant and DST', () => {
  it('maps 09:30 ET to 14:30 UTC during EST', () => {
    expect(etInstant(2026, 3, 7, 9, 30)).toBe(Date.UTC(2026, 2, 7, 14, 30))
  })

  it('maps 09:30 ET to 13:30 UTC after the spring-forward', () => {
    expect(etInstant(2026, 3, 8, 9, 30)).toBe(Date.UTC(2026, 2, 8, 13, 30))
  })

  it('maps 09:30 ET to 13:30 UTC the Saturday before the fall-back', () => {
    expect(etInstant(2025, 11, 1, 9, 30)).toBe(Date.UTC(2025, 10, 1, 13, 30))
  })

  it('maps 09:30 ET to 14:30 UTC after the fall-back', () => {
    expect(etInstant(2025, 11, 2, 9, 30)).toBe(Date.UTC(2025, 10, 2, 14, 30))
  })

  it('round-trips through etParts on both sides of the spring-forward', () => {
    for (const stamp of [etInstant(2026, 3, 7, 16, 0), etInstant(2026, 3, 9, 9, 30)]) {
      const parts = etParts(stamp)
      expect(Number(parts.hour)).toBe(stamp === etInstant(2026, 3, 7, 16, 0) ? 16 : 9)
    }
  })
})

describe('lastSessionClose', () => {
  const fridayClose = etInstant(2026, 12, 4, 16, 0)
  const thursdayClose = etInstant(2026, 12, 3, 16, 0)

  it('returns Friday 16:00 ET at the close itself', () => {
    expect(lastSessionClose(fridayClose)).toBe(fridayClose)
  })

  it('returns Friday 16:00 ET just after the close', () => {
    expect(lastSessionClose(fridayClose + 1000)).toBe(fridayClose)
  })

  it('returns Thursday 16:00 ET just before Friday close', () => {
    expect(lastSessionClose(fridayClose - 1000)).toBe(thursdayClose)
  })

  it('returns Friday 16:00 ET through the weekend', () => {
    expect(lastSessionClose(etInstant(2026, 12, 5, 12, 0))).toBe(fridayClose)
    expect(lastSessionClose(etInstant(2026, 12, 6, 20, 0))).toBe(fridayClose)
  })

  it('returns Friday 16:00 ET on Monday before that session closes', () => {
    expect(lastSessionClose(etInstant(2026, 12, 7, 9, 29))).toBe(fridayClose)
    expect(lastSessionClose(etInstant(2026, 12, 7, 15, 59))).toBe(fridayClose)
  })

  it('skips Thanksgiving 2025 and returns Wednesday close', () => {
    expect(lastSessionClose(etInstant(2025, 11, 27, 17, 0))).toBe(etInstant(2025, 11, 26, 16, 0))
  })

  it('skips observed Independence Day on Friday 3 July 2026', () => {
    expect(lastSessionClose(etInstant(2026, 7, 3, 17, 0))).toBe(etInstant(2026, 7, 2, 16, 0))
  })

  it('skips Christmas 2025 and returns the 24 December close', () => {
    expect(lastSessionClose(etInstant(2025, 12, 25, 17, 0))).toBe(etInstant(2025, 12, 24, 16, 0))
  })
})

describe('lastWeekOpen', () => {
  // 7 Dec 2026 is a Monday after a normal weekend, with no mid-week holiday.
  const mondayOpen = etInstant(2026, 12, 7, 9, 30)
  const priorMonday = etInstant(2026, 11, 30, 9, 30)

  it('returns the previous Monday before this week opens', () => {
    expect(lastWeekOpen(mondayOpen - 1000)).toBe(priorMonday)
    expect(lastWeekOpen(etInstant(2026, 12, 6, 18, 0))).toBe(priorMonday)
  })

  it('returns this Monday from 09:30 ET onward', () => {
    expect(lastWeekOpen(mondayOpen)).toBe(mondayOpen)
    expect(lastWeekOpen(etInstant(2026, 12, 9, 12, 0))).toBe(mondayOpen)
  })

  it('treats the Friday after Thanksgiving 2026 as a week open', () => {
    const fridayOpen = etInstant(2026, 11, 27, 9, 30)
    expect(lastWeekOpen(fridayOpen)).toBe(fridayOpen)
    expect(lastWeekOpen(etInstant(2026, 11, 29, 18, 0))).toBe(fridayOpen)
  })
})

describe('inRegularSession', () => {
  it('is true from 09:30 ET inclusive until 16:00 ET exclusive', () => {
    expect(inRegularSession(etInstant(2026, 12, 4, 9, 29))).toBe(false)
    expect(inRegularSession(etInstant(2026, 12, 4, 9, 30))).toBe(true)
    expect(inRegularSession(etInstant(2026, 12, 4, 15, 59))).toBe(true)
    expect(inRegularSession(etInstant(2026, 12, 4, 16, 0))).toBe(false)
  })

  it('is false on weekends and holidays', () => {
    expect(inRegularSession(etInstant(2026, 12, 5, 12, 0))).toBe(false)
    expect(inRegularSession(etInstant(2025, 11, 27, 12, 0))).toBe(false)
  })
})

describe('nextSessionOpen', () => {
  it('jumps from Friday close to Monday 09:30 ET', () => {
    expect(nextSessionOpen(etInstant(2026, 12, 4, 16, 0))).toBe(etInstant(2026, 12, 7, 9, 30))
  })

  it('skips Thanksgiving 2025 to Friday open', () => {
    expect(nextSessionOpen(etInstant(2025, 11, 26, 16, 0))).toBe(etInstant(2025, 11, 28, 9, 30))
  })
})

describe('nearest', () => {
  const points: [number, number][] = [
    [10, 1],
    [20, 2],
    [30, 3],
  ]

  it('picks the last point at or before the target', () => {
    expect(nearest(points, 20, 'before')).toBe(2)
    expect(nearest(points, 25, 'before')).toBe(2)
    expect(nearest(points, 9, 'before')).toBeNull()
  })

  it('picks the first point at or after the target', () => {
    expect(nearest(points, 20, 'after')).toBe(2)
    expect(nearest(points, 21, 'after')).toBe(3)
    expect(nearest(points, 31, 'after')).toBeNull()
  })
})
