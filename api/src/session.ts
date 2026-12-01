const HOLIDAYS = new Set([
  '2025-01-01',
  '2025-01-20',
  '2025-02-17',
  '2025-04-18',
  '2025-05-26',
  '2025-06-19',
  '2025-07-04',
  '2025-09-01',
  '2025-11-27',
  '2025-12-25',
  '2026-01-01',
  '2026-01-19',
  '2026-02-16',
  '2026-04-03',
  '2026-05-25',
  '2026-06-19',
  '2026-07-03',
  '2026-09-07',
  '2026-11-26',
  '2026-12-25',
])

type Parts = { year: string; month: string; day: string; hour: string; minute: string; weekday: string }

export function etParts(time: number): Parts {
  const bag = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(new Date(time))
  const get = (type: string) => bag.find((part) => part.type === type)?.value ?? ''
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    weekday: get('weekday'),
  }
}

function keyOf(parts: Parts) {
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function etInstant(year: number, month: number, day: number, hour: number, minute: number) {
  let guess = Date.UTC(year, month - 1, day, hour + 5, minute)
  for (let i = 0; i < 4; i += 1) {
    const parts = etParts(guess)
    const got = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute))
    const want = Date.UTC(year, month - 1, day, hour, minute)
    guess += want - got
  }
  return guess
}

function previousDay(year: number, month: number, day: number) {
  return etParts(etInstant(year, month, day, 12, 0) - 20 * 60 * 60 * 1000)
}

function isClosed(parts: Parts) {
  return parts.weekday === 'Sat' || parts.weekday === 'Sun' || HOLIDAYS.has(keyOf(parts))
}

export function lastSessionClose(now = Date.now()) {
  let parts = etParts(now)
  for (let i = 0; i < 12; i += 1) {
    const close = etInstant(Number(parts.year), Number(parts.month), Number(parts.day), 16, 0)
    if (!isClosed(parts) && close <= now) return close
    parts = previousDay(Number(parts.year), Number(parts.month), Number(parts.day))
  }
  return now
}

export function lastWeekOpen(now = Date.now()) {
  let parts = etParts(now)
  for (let i = 0; i < 14; i += 1) {
    const open = etInstant(Number(parts.year), Number(parts.month), Number(parts.day), 9, 30)
    const prev = previousDay(Number(parts.year), Number(parts.month), Number(parts.day))
    if (!isClosed(parts) && isClosed(prev) && open <= now) return open
    parts = prev
  }
  return null
}

export function nextSessionOpen(after: number) {
  let parts = etParts(after + 60 * 60 * 1000)
  for (let i = 0; i < 8; i += 1) {
    const open = etInstant(Number(parts.year), Number(parts.month), Number(parts.day), 9, 30)
    if (!isClosed(parts) && open > after) return open
    const next = etParts(etInstant(Number(parts.year), Number(parts.month), Number(parts.day), 12, 0) + 26 * 60 * 60 * 1000)
    parts = next
  }
  return after
}

export function inRegularSession(time: number) {
  const parts = etParts(time)
  if (isClosed(parts)) return false
  const minutes = Number(parts.hour) * 60 + Number(parts.minute)
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60
}

export function nearest(points: [number, number][], target: number, side: 'before' | 'after') {
  const usable = points.filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]))
  if (side === 'before') {
    let best: [number, number] | null = null
    for (const point of usable) {
      if (point[0] <= target && (!best || point[0] > best[0])) best = point
    }
    return best?.[1] ?? null
  }
  let best: [number, number] | null = null
  for (const point of usable) {
    if (point[0] >= target && (!best || point[0] < best[0])) best = point
  }
  return best?.[1] ?? null
}
