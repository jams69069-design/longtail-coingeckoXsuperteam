import { useEffect, useRef, useState } from 'react'

import type { SessionAsset } from '../lib/data.ts'
import { plain, signed, usd } from '../lib/format.ts'
import { gsap, prefersReducedMotion, useGSAP } from '../lib/motion.ts'
import { TapeChart } from './Tape.tsx'

type Point = { title: string; body: string; href: string | null }

function sides(asset: SessionAsset) {
  const favor: Point[] = []
  const contra: Point[] = []
  if (asset.sessionClose != null && asset.priceNow != null && asset.gap != null) {
    const point = {
      title: asset.gap >= 0 ? 'Above the close' : 'Below the close',
      body: `${usd(asset.priceNow)} against the close of ${usd(asset.sessionClose)}.`,
      href: asset.api.chart,
    }
    if (asset.gap >= 0) favor.push(point)
    else contra.push(point)
  } else {
    contra.push({ title: 'No saved close', body: 'There is no print before the bell, so there is no gap.', href: asset.api.chart })
  }
  if (asset.paritySpan != null && asset.issuers.length > 1 && Math.abs(asset.paritySpan) < 2.5) {
    favor.push({
      title: 'Issuers in the same unit',
      body: `${asset.issuers.length} prices, range ${signed(asset.paritySpan)}.`,
      href: asset.api.chart,
    })
  } else if (asset.paritySpan != null && Math.abs(asset.paritySpan) >= 2.5) {
    contra.push({
      title: 'Issuers do not agree',
      body: `The range is ${signed(asset.paritySpan)}.`,
      href: asset.api.chart,
    })
  }
  if (asset.pool.reserveUsd != null && asset.pool.reserveUsd > 0) {
    favor.push({ title: 'The pool has a reserve', body: usd(asset.pool.reserveUsd), href: asset.api.pools })
  }
  if (asset.pool.reserveAtClose == null) {
    contra.push({ title: 'No reserve at the close', body: "Friday's capture is not saved yet.", href: asset.api.pools })
  } else if (asset.pool.liquidityRatio != null) {
    const point = {
      title: 'Reserve against the close',
      body: plain(asset.pool.liquidityRatio, 2),
      href: asset.api.pools,
    }
    if (asset.pool.liquidityRatio >= 1) favor.push(point)
    else contra.push(point)
  }
  if (asset.trades.partial || asset.trades.offHours == null) {
    contra.push({ title: 'The sample does not cross the close', body: 'There is no trade count.', href: asset.api.trades })
  } else {
    favor.push({
      title: 'Sample trades',
      body: `${asset.trades.offHours} after hours, ${asset.trades.session} in the session.`,
      href: asset.api.trades,
    })
  }
  return { favor, contra }
}

export function sparkD(values: number[] | undefined) {
  if (!values || values.length < 2) return ''
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 48
      const y = 2 + (1 - (value - min) / span) * 14
      return `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

function cardSpark(values: number[]) {
  if (values.length < 2) return ''
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || 1
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 160
      const y = 2 + (1 - (value - min) / span) * 22
      return `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

function shortMint(mint: string | null) {
  if (!mint) return ''
  if (mint.length <= 12) return mint
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`
}

export function Sheet({ asset, tape }: { asset: SessionAsset; tape: { pool: string | null; coin: string | null; label: string } }) {
  const root = useRef<HTMLDivElement>(null)
  const spark = Array.isArray(asset.spark) ? asset.spark : []
  const { favor, contra } = sides(asset)
  const tone = asset.gap == null ? 'tone-flat' : asset.gap >= 0 ? 'tone-up' : 'tone-down'

  useGSAP(
    () => {
      const reduced = prefersReducedMotion()
      const figure = root.current?.querySelector('.gap-figure')
      if (reduced) {
        gsap.set('.card-spark path', { strokeDashoffset: 0 })
        gsap.set('.foil', { opacity: 0 })
        if (figure && asset.gap != null) figure.textContent = signed(asset.gap)
        return
      }
      const timeline = gsap.timeline()
      timeline.from('.gap-figure', { y: 20, duration: 0.55, ease: 'power3.out', clearProps: 'transform' }, 0.08)
      timeline.from('.point', { y: 16, duration: 0.45, stagger: 0.055, ease: 'power2.out', clearProps: 'transform' }, 0.22)
      timeline.fromTo('.stock-card', { rotateY: 78 }, { rotateY: 0, duration: 0.8, ease: 'power3.out', clearProps: 'transform' }, 0.05)
      timeline.from('.stock-logo-wrap', { scale: 0.15, rotation: -18, duration: 0.65, ease: 'back.out(1.9)' }, 0.28)
      timeline.from('.seal', { scale: 1.7, rotation: -40, opacity: 0, duration: 0.55, ease: 'back.out(1.8)' }, 0.48)
      timeline.fromTo('.card-spark path', { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: 0.9, ease: 'power2.inOut' }, 0.4)
      gsap.fromTo('.foil', { xPercent: -130 }, { xPercent: 160, duration: 1.35, ease: 'power2.inOut', repeat: -1, repeatDelay: 2.4, delay: 0.7 })
      gsap.to('.logo-ring', { rotation: 360, svgOrigin: '40 40', duration: 9, repeat: -1, ease: 'none' })
      const seal = root.current?.querySelector('.seal')
      if (seal && asset.gap != null) {
        const stamp = { value: 0 }
        timeline.to(
          stamp,
          {
            value: asset.gap,
            duration: 0.7,
            ease: 'power2.out',
            onUpdate: () => {
              seal.textContent = signed(stamp.value)
            },
          },
          0.5,
        )
      }
      if (figure && asset.gap != null) {
        const counter = { value: 0 }
        timeline.to(
          counter,
          {
            value: asset.gap,
            duration: 0.85,
            ease: 'power2.out',
            onUpdate: () => {
              figure.textContent = signed(counter.value)
            },
          },
          0.12,
        )
      }
    },
    { scope: root, dependencies: [asset.id, asset.gap] },
  )

  return (
    <div className="sheet" ref={root}>
      <section className="hero">
      <article className={`chart-card ${tone}`}>
        <TapeChart pool={tape.pool} coin={tape.coin} label={tape.label} />
      </article>
      <article className={`gap-poster ${tone}`}>
        <div>
          <div className="eyebrow">{asset.ticker} gap</div>
          <div className={asset.gap == null ? 'gap-figure' : asset.gap >= 0 ? 'gap-figure up' : 'gap-figure down'}>
            {asset.gap == null ? 'no gap' : signed(asset.gap)}
          </div>
          <p className="meta-line">{asset.kind}. The ring marks the last print in the series.</p>
        </div>
        <p className="meta-line">Data by Coingecko API</p>
      </article>
      </section>
      <section className="cases">
        <Cases favor={favor} contra={contra} />
        <StockCard asset={asset} trace={cardSpark(spark)} />
      </section>
    </div>
  )
}

function StockCard({ asset, trace }: { asset: SessionAsset; trace: string }) {
  const mint = shortMint(asset.solanaMint)
  const [logoOn, setLogoOn] = useState(true)
  useEffect(() => setLogoOn(true), [asset.image])
  return (
    <div className="card-stage">
      <article className="stock-card">
        <div className="foil" aria-hidden="true" />
        <header>
          <span>Solana</span>
          <span>{asset.kind}</span>
        </header>
        <div className="stock-face">
          <div className="stock-logo-wrap">
            {asset.image && logoOn ? (
              <img src={asset.image} alt="" referrerPolicy="no-referrer" onError={() => setLogoOn(false)} />
            ) : (
              <span className="stock-initials">{asset.ticker.slice(0, 2)}</span>
            )}
            <svg className="logo-orbit" viewBox="0 0 80 80" aria-hidden="true">
              <circle className="logo-ring" cx="40" cy="40" r="36" />
            </svg>
          </div>
          <div>
            <strong className="stock-ticker">{asset.ticker}</strong>
            <p>{asset.name}</p>
          </div>
        </div>
        {trace ? (
          <svg className="card-spark" viewBox="0 0 160 28" aria-hidden="true">
            <path pathLength={100} d={trace} />
          </svg>
        ) : null}
        <div className="stock-row">
          <b>{asset.priceNow == null ? '—' : usd(asset.priceNow)}</b>
          <span className="seal">{asset.gap == null ? 'no gap' : signed(asset.gap)}</span>
        </div>
        {mint && asset.solanaMint ? (
          <a className="stock-mint" href={`https://explorer.solana.com/address/${asset.solanaMint}`} target="_blank" rel="noreferrer">
            {mint}
          </a>
        ) : (
          <span className="stock-mint">No Solana mint</span>
        )}
      </article>
    </div>
  )
}

function Cases({ favor, contra }: { favor: Point[]; contra: Point[] }) {
  return (
    <>
      <article className="case favor">
        <h3>For</h3>
        <Points points={favor} empty="Nothing in the fields supports the number." />
      </article>
      <article className="case contra">
        <h3>Against</h3>
        <Points points={contra} empty="Nothing saved contradicts the print." />
      </article>
    </>
  )
}

function Points({ points, empty }: { points: Point[]; empty: string }) {
  if (points.length === 0) return <p className="meta-line">{empty}</p>
  return points.map((point) => (
    <div className="point" key={point.title}>
      <strong>{point.title}</strong>
      <p>{point.body}</p>
      {point.href ? (
        <a href={point.href} target="_blank" rel="noreferrer">
          src
        </a>
      ) : null}
    </div>
  ))
}
