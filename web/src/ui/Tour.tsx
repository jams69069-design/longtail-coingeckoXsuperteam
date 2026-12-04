import { useEffect, useRef, useState } from 'react'

import { gsap, prefersReducedMotion, useGSAP } from '../lib/motion.ts'

const STEPS = [
  {
    selector: '[data-tour="card"]',
    title: 'What this is',
    body: 'Easy is one word: long, short, or wait. News is hot, cold, or quiet. People are bullish, bearish, or split.',
  },
  {
    selector: '[data-tour="card"]',
    title: 'The three numbers',
    body: 'New York close, the Solana print now, and how far apart they are. That is the whole stock story. The chart lives in Advanced.',
  },
  {
    selector: '[data-tour="board"]',
    title: 'The list',
    body: 'Tokenized stocks sit on top, crypto sits below, and any asset clicked in the Screener opens directly here.',
  },
  {
    selector: '[data-tour="mode"]',
    title: 'The hinge',
    body: 'Advanced shows the 3 meters, 1d / 1w / 1M tape with OB/FVG and volatility cone, the 5 factors, headlines, and insights.',
  },
  {
    selector: '[data-tour="actions"]',
    title: 'Take the sentence',
    body: 'Copy puts the call on the clipboard. PNG saves a shareable card with Conviction Score, Top Driver, Invalidation, and Data by CoinGecko API.',
  },
] as const

function place(target: Element | null, ring: HTMLElement, card: HTMLElement) {
  const cardW = card.offsetWidth || 340
  const cardH = card.offsetHeight || 220
  const duration = prefersReducedMotion() || ring.dataset.shown !== '1' ? 0 : 0.45
  ring.dataset.shown = '1'
  if (!target) {
    gsap.set(ring, { opacity: 0 })
    gsap.to(card, {
      x: Math.max(12, (window.innerWidth - cardW) / 2),
      y: 72,
      opacity: 1,
      duration,
      ease: 'power3.out',
      overwrite: 'auto',
    })
    return
  }
  const rect = target.getBoundingClientRect()
  const pad = 8
  const box = {
    x: Math.max(8, rect.left - pad),
    y: Math.max(8, rect.top - pad),
    width: Math.min(rect.width + pad * 2, window.innerWidth - 16),
    height: rect.height + pad * 2,
  }
  const gap = 16
  let x = box.x
  let y = box.y + box.height + gap
  const roomRight = window.innerWidth - (box.x + box.width) - gap
  if (box.width < 460 && roomRight >= cardW) {
    x = box.x + box.width + gap
    y = Math.min(Math.max(12, box.y), window.innerHeight - cardH - 12)
  } else if (box.width < 460 && box.x >= cardW + gap) {
    x = box.x - cardW - gap
    y = Math.min(Math.max(12, box.y), window.innerHeight - cardH - 12)
  } else if (y + cardH > window.innerHeight - 12) {
    const above = box.y - cardH - gap
    y = above >= 12 ? above : Math.max(12, window.innerHeight - cardH - 12)
  }
  x = Math.min(Math.max(12, x), window.innerWidth - cardW - 12)
  gsap.to(ring, {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    opacity: 1,
    duration,
    ease: 'power3.out',
    overwrite: 'auto',
  })
  gsap.to(card, { x, y, opacity: 1, duration, ease: 'power3.out', overwrite: 'auto' })
}

export function Tour({ open, stamp, onClose }: { open: boolean; stamp: string; onClose: () => void }) {
  if (!open) return null
  return <TourDialog stamp={stamp} onClose={onClose} />
}

function TourDialog({ stamp, onClose }: { stamp: string; onClose: () => void }) {
  const [step, setStep] = useState(0)
  const ring = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const current = STEPS[step] ?? STEPS[0]

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'ArrowRight') setStep((value) => Math.min(STEPS.length - 1, value + 1))
      if (event.key === 'ArrowLeft') setStep((value) => Math.max(0, value - 1))
    }
    window.addEventListener('keydown', onKey)
    next.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [step, onClose])

  useGSAP(
    () => {
      const ringEl = ring.current
      const cardEl = card.current
      if (!ringEl || !cardEl) return
      const target = document.querySelector(current.selector)
      target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const run = () => place(target, ringEl, cardEl)
      const frame = requestAnimationFrame(run)
      window.addEventListener('resize', run)
      return () => {
        cancelAnimationFrame(frame)
        window.removeEventListener('resize', run)
      }
    },
    { dependencies: [step, stamp] },
  )

  const last = step === STEPS.length - 1

  return (
    <div className="tour-root">
      <div className="tour-shade" />
      <div className="tour-ring" ref={ring} />
      <article className="tour-card" ref={card} role="dialog" aria-modal="true" aria-labelledby="tour-title">
        <p className="tour-kicker">
          {step + 1} / {STEPS.length}
        </p>
        <h2 id="tour-title">{current.title}</h2>
        <p>{current.body}</p>
        <span className="tour-bar" aria-hidden="true">
          <i style={{ transform: `scaleX(${(step + 1) / STEPS.length})` }} />
        </span>
        <div className="tour-actions">
          <button type="button" className="btn" onClick={onClose}>
            Skip
          </button>
          {step > 0 ? (
            <button type="button" className="btn" onClick={() => setStep((value) => value - 1)}>
              Back
            </button>
          ) : null}
          <button
            ref={next}
            type="button"
            className="btn ink"
            onClick={() => {
              if (last) onClose()
              else setStep((value) => value + 1)
            }}
          >
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </article>
    </div>
  )
}
