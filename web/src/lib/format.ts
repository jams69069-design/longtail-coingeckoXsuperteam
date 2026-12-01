export function signed(n: number, digits = 2, suffix = '%') {
  if (!Number.isFinite(n)) return '—'
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(digits)}${suffix}`
}

export function plain(n: number, digits = 2) {
  if (!Number.isFinite(n)) return '—'
  return n.toFixed(digits)
}

export function usd(n: number) {
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

export function usdCompact(n: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 2,
  }).format(n)
}

export function etClock(date = new Date()) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/New_York',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(date)
}

export type SessionState = 'Regular session' | 'After hours' | 'Weekend'

export function sessionState(date = new Date()): SessionState {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  const day = get('weekday')
  const minutes = Number(get('hour')) * 60 + Number(get('minute'))
  if (day === 'Sat' || day === 'Sun') return 'Weekend'
  if (minutes >= 9 * 60 + 30 && minutes < 16 * 60) return 'Regular session'
  return 'After hours'
}

export function sessionLine(state: SessionState) {
  if (state === 'Weekend') return 'Cash equities are dark. Tokenized prints are not.'
  if (state === 'After hours') return 'The closing bell already rang. Solana is still matching.'
  return 'The cash session is open. The desk still keeps the 16:00 ET close for the next gap.'
}
