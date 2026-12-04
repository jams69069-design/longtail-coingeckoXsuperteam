import { useEffect, useState } from 'react'

import type { Candle, Mark, TapeBody } from '../lib/crypto.ts'
import { gsap, prefersReducedMotion, useGSAP } from '../lib/motion.ts'

type Tf = '1d' | '1w' | '1M'
type Style = 'line' | 'candles'

const W = 760
const H = 420
const PAD = { l: 8, r: 74, t: 16, b: 72 }

function money(value: number) {
  return value >= 1 ? value.toFixed(2) : value.toFixed(4)
}

function stamp(tf: Tf, t: number) {
  const date = new Date(t * 1000)
  const month = date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
  if (tf === '1M') return `${month} ${date.getUTCFullYear()}`
  return `${month} ${date.getUTCDate()}`
}

function tag(mark: Mark) {
  if (mark.kind === 'signal') return `${(mark.score ?? 0) >= 75 ? 'A+ ' : ''}${mark.side === 'long' ? 'LONG' : 'SHORT'} ${mark.score ?? ''}`
  if (mark.kind === 'spring') return mark.side === 'long' ? 'SPRING' : 'UTAD'
  if (mark.kind === 'sos') return mark.side === 'long' ? 'SOS' : 'SOW'
  if (mark.kind === 'lps') return mark.side === 'long' ? 'LPS' : 'LPSY'
  if (mark.kind === 'mss') return 'MSS'
  if (mark.kind === 'vsa') return 'VSA'
  if (mark.kind === 'st') return 'ST'
  return '×'
}

export function TapeChart({
  pool,
  coin,
  label,
  prefetchedDaily,
}: {
  pool: string | null
  coin: string | null
  label: string
  prefetchedDaily?: { coin: string; body: TapeBody | null; error: string } | null
}) {
  const [tf, setTf] = useState<Tf>('1d')
  const [style, setStyle] = useState<Style>('candles')
  const [shadowOn, setShadowOn] = useState(true)
  const usePrefetched = Boolean(tf === '1d' && coin && prefetchedDaily && prefetchedDaily.coin === coin)
  const hasTarget = Boolean(pool || coin)
  const requestKey = hasTarget ? `${tf}:${coin ?? ''}:${pool ?? ''}:${label}` : ''
  const [result, setResult] = useState<{ key: string; body: TapeBody | null; error: string }>({
    key: '',
    body: null,
    error: '',
  })

  useEffect(() => {
    if (!hasTarget || usePrefetched) return
    const controller = new AbortController()
    const query = new URLSearchParams({ tf, label })
    if (coin) query.set('coin', coin)
    else if (pool) query.set('pool', pool)
    fetch(`/api/tape?${query}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response.json()) as TapeBody & { message?: string }
        if (controller.signal.aborted) return
        if (!response.ok) {
          setResult({ key: requestKey, body: null, error: payload.message || 'The tape did not load.' })
          return
        }
        setResult({ key: requestKey, body: payload, error: '' })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
        setResult({ key: requestKey, body: null, error: 'The tape did not load.' })
      })
    return () => controller.abort()
  }, [hasTarget, usePrefetched, requestKey, tf, pool, coin, label])

  const body = usePrefetched
    ? (prefetchedDaily?.body ?? null)
    : hasTarget && result.key === requestKey
      ? result.body
      : null
  const message = usePrefetched
    ? (prefetchedDaily?.error || 'Reading the pool tape…')
    : !hasTarget
      ? 'No Solana pool, so there is no candle tape.'
      : result.key === requestKey
        ? result.error
        : 'Reading the pool tape…'

  useGSAP(
    () => {
      if (prefersReducedMotion()) return
      gsap.fromTo('.tape-plot', { opacity: 0 }, { opacity: 1, duration: 0.35, ease: 'power1.out', clearProps: 'opacity' })
    },
    { dependencies: [body?.candles[0]?.t, body?.candles.length, tf, style] },
  )

  const sourceTag =
    body?.source === 'coingecko-onchain'
      ? ' · Solana DEX'
      : body?.source === 'coingecko-spot'
        ? ' · Spot proxy'
        : ''

  return (
    <div className="tape-chart">
      <header>
        <div>
          <h2>{label}</h2>
          <p>
            {body
              ? `${tf} · ${body.reading.side === 'long' ? 'Long' : body.reading.side === 'short' ? 'Short' : 'Wait'} ${body.reading.score}${sourceTag}`
              : 'Daily tape'}
          </p>
        </div>
        <div className="tape-tools">
          <div className="mode-switch" role="group" aria-label="Timeframe">
            {(['1d', '1w', '1M'] as Tf[]).map((item) => (
              <button key={item} type="button" className={item === tf ? 'on' : ''} aria-label={item === '1M' ? '1 month' : item} onClick={() => setTf(item)}>
                {item === '1M' ? '1M' : item.toUpperCase()}
              </button>
            ))}
          </div>
          <div className="mode-switch" role="group" aria-label="Chart style">
            <button type="button" className={style === 'line' ? 'on' : ''} onClick={() => setStyle('line')}>
              Line
            </button>
            <button type="button" className={style === 'candles' ? 'on' : ''} onClick={() => setStyle('candles')}>
              Candles
            </button>
          </div>
          <button type="button" className={shadowOn ? 'btn on' : 'btn'} aria-pressed={shadowOn} onClick={() => setShadowOn((on) => !on)}>
            Shadow
          </button>
        </div>
      </header>
      {body ? <Plot body={body} tf={tf} style={style} shadowOn={shadowOn} /> : <p className="book-wait">{message}</p>}
      <p className="fine">
        {body ? (body.candles.length < 20 ? body.note : `${body.note} · ${body.paint.shadow.note}`) : 'Pool candles.'}
      </p>
    </div>
  )
}

function Plot({ body, tf, style, shadowOn }: { body: TapeBody; tf: Tf; style: Style; shadowOn: boolean }) {
  const candles = body.candles
  if (candles.length === 0) return null
  const future = shadowOn ? (body.paint.shadow.points.at(-1)?.bars ?? 0) : 0
  const slot = (W - PAD.l - PAD.r) / (candles.length + future)
  const xOf = (index: number) => PAD.l + (index + 0.5) * slot
  const indexOf = new Map(candles.map((candle, index) => [candle.t, index]))
  const prices = candles.flatMap((candle) => [candle.h, candle.l])
  for (const box of body.paint.boxes) prices.push(box.top, box.bottom)
  if (body.paint.band) prices.push(body.paint.band.high, body.paint.band.low)
  if (shadowOn) {
    for (const point of body.paint.shadow.points) prices.push(point.price + point.up, point.price - point.down)
  }
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const span = max - min || 1
  const plotH = H - PAD.t - PAD.b
  const yOf = (price: number) => PAD.t + (1 - (price - min) / span) * plotH
  const volMax = Math.max(...candles.map((candle) => candle.v), 1)
  const line = candles
    .map((candle, index) => `${index ? 'L' : 'M'}${xOf(index).toFixed(2)},${yOf(candle.c).toFixed(2)}`)
    .join(' ')
  const shadow = body.paint.shadow.points
  const shadowLine = shadow
    .map((point, index) => `${index ? 'L' : 'M'}${xOf(candles.length - 1 + point.bars).toFixed(2)},${yOf(point.price).toFixed(2)}`)
    .join(' ')
  const cone = shadowOn
    ? [
        ...shadow.map((point) => `${xOf(candles.length - 1 + point.bars).toFixed(2)},${yOf(point.price + point.up).toFixed(2)}`),
        ...[...shadow].reverse().map((point) => `${xOf(candles.length - 1 + point.bars).toFixed(2)},${yOf(point.price - point.down).toFixed(2)}`),
      ].join(' ')
    : ''
  const ticks = [0, 1, 2, 3].map((row) => min + (span * (3 - row)) / 3)
  const times = [...new Set([0, Math.floor(candles.length / 2), candles.length - 1])]
    .map((index) => candles[index])
    .filter((candle): candle is Candle => Boolean(candle))

  return (
    <svg className="tape-plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${body.label} ${tf} ${style}`}>
      {ticks.map((price) => (
        <g key={price}>
          <line className="tape-grid" x1={PAD.l} x2={W - PAD.r} y1={yOf(price)} y2={yOf(price)} />
          <text className="tape-scale" x={W - PAD.r + 8} y={yOf(price) + 4}>
            {money(price)}
          </text>
        </g>
      ))}
      {body.paint.band ? (
        <g>
          <rect className="band premium" x={PAD.l} y={yOf(body.paint.band.high)} width={xOf(candles.length - 1) - PAD.l} height={Math.max(1, yOf(body.paint.band.eq) - yOf(body.paint.band.high))} />
          <rect className="band discount" x={PAD.l} y={yOf(body.paint.band.eq)} width={xOf(candles.length - 1) - PAD.l} height={Math.max(1, yOf(body.paint.band.low) - yOf(body.paint.band.eq))} />
          <line className="eq" x1={PAD.l} x2={xOf(candles.length - 1)} y1={yOf(body.paint.band.eq)} y2={yOf(body.paint.band.eq)} />
        </g>
      ) : null}
      {body.paint.boxes.map((box) => {
        const index = indexOf.get(box.t)
        if (index == null) return null
        const y = yOf(Math.max(box.top, box.bottom))
        const height = Math.max(2, Math.abs(yOf(box.top) - yOf(box.bottom)))
        return <rect key={`${box.kind}-${box.t}-${box.side}`} className={`zone ${box.kind} ${box.side}`} x={xOf(index)} y={y} width={Math.max(8, (candles.length - index) * slot)} height={height} />
      })}
      {style === 'candles'
        ? candles.map((candle, index) => {
            const up = candle.c >= candle.o
            const top = yOf(Math.max(candle.o, candle.c))
            const bodyH = Math.max(1.5, Math.abs(yOf(candle.o) - yOf(candle.c)))
            return (
              <g key={candle.t} className={up ? 'up' : 'down'}>
                <line x1={xOf(index)} x2={xOf(index)} y1={yOf(candle.h)} y2={yOf(candle.l)} />
                <rect x={xOf(index) - slot * 0.28} y={top} width={slot * 0.56} height={bodyH} />
              </g>
            )
          })
        : <path className="tape-line" d={line} />}
      {candles.map((candle, index) => (
        <rect
          key={`v-${candle.t}`}
          className={candle.c >= candle.o ? 'vol up' : 'vol down'}
          x={xOf(index) - slot * 0.28}
          y={H - 18 - (candle.v / volMax) * 42}
          width={slot * 0.56}
          height={(candle.v / volMax) * 42}
        />
      ))}
      {shadowOn ? (
        <g className="shadow">
          <polygon points={cone} />
          <path d={shadowLine} />
          <text textAnchor="end" x={xOf(candles.length - 1 + (shadow.at(-1)?.bars ?? 0))} y={yOf(shadow.at(-1)?.price ?? candles[candles.length - 1].c) - 8}>
            {body.paint.shadow.label.replace('Scalp · ', '')}
          </text>
        </g>
      ) : null}
      {body.paint.marks.map((mark) => {
        const index = indexOf.get(mark.t)
        if (index == null) return null
        const y = yOf(mark.price)
        const text = tag(mark)
        return (
          <g key={`${mark.kind}-${mark.t}-${mark.side}`} className={`mark ${mark.side} ${mark.kind}`}>
            <title>{`${text} ${money(mark.price)}`}</title>
            {mark.kind === 'signal' ? (
              <>
                <rect x={xOf(index) - 46} y={mark.side === 'long' ? y - 22 : y + 6} width={92} height={16} rx={8} />
                <text x={xOf(index)} y={mark.side === 'long' ? y - 11 : y + 17} textAnchor="middle">
                  {text}
                </text>
              </>
            ) : (
              <text x={xOf(index)} y={mark.side === 'long' ? y - 8 : y + 14} textAnchor="middle">
                {text}
              </text>
            )}
          </g>
        )
      })}
      {times.map((candle) =>
        candle ? (
          <text key={candle.t} className="tape-time" x={xOf(indexOf.get(candle.t) ?? 0)} y={H - 2} textAnchor="middle">
            {stamp(tf, candle.t)}
          </text>
        ) : null,
      )}
    </svg>
  )
}
