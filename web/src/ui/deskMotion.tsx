import { useRef, useState, type RefObject } from 'react'

import type { Asset } from '../lib/data.ts'
import { signed } from '../lib/format.ts'
import { gsap, prefersFinePointer, prefersReducedMotion, ScrollTrigger, useGSAP } from '../lib/motion.ts'
import { Icon, type IconName } from './Icon.tsx'

const EASE = 'power3.out'

export function ScrollProgress() {
  const bar = useRef<HTMLDivElement>(null)
  useGSAP(() => {
    const el = bar.current
    if (!el) return
    if (prefersReducedMotion()) {
      gsap.set(el, { autoAlpha: 0 })
      return
    }
    gsap.set(el, { scaleX: 0, transformOrigin: '0% 50%' })
    gsap.to(el, {
      scaleX: 1,
      ease: 'none',
      scrollTrigger: {
        trigger: document.documentElement,
        start: 'top top',
        end: 'bottom bottom',
        scrub: true,
        onRefresh: (self) => {
          const room = document.documentElement.scrollHeight > window.innerHeight + 48
          gsap.set(el, { autoAlpha: room && self.end > self.start ? 1 : 0 })
        },
      },
    })
  })
  return <div className="scroll-progress" ref={bar} aria-hidden="true" />
}

export function Tape({ items, onPick }: { items: Asset[]; onPick: (id: string) => void }) {
  const track = useRef<HTMLDivElement>(null)
  const ordered = [...items].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))
  useGSAP(() => {
    const el = track.current
    if (!el || prefersReducedMotion()) return
    const tween = gsap.to(el, { xPercent: -50, duration: 32, ease: 'none', repeat: -1 })
    const trigger = ScrollTrigger.create({
      trigger: el,
      start: 'top bottom',
      end: 'bottom top',
      onToggle: (self) => {
        if (self.isActive) tween.play()
        else tween.pause()
      },
    })
    const pause = () => tween.pause()
    const play = () => tween.play()
    if (prefersFinePointer()) {
      el.addEventListener('mouseenter', pause)
      el.addEventListener('mouseleave', play)
    }
    return () => {
      trigger.kill()
      el.removeEventListener('mouseenter', pause)
      el.removeEventListener('mouseleave', play)
    }
  }, { scope: track, dependencies: [ordered.map((item) => item.id).join()] })

  const row = (hidden: boolean) =>
    ordered.map((item) => (
      <button
        key={hidden ? `${item.id}-copy` : item.id}
        type="button"
        className={item.gap >= 0 ? 'tape-item pos' : 'tape-item neg'}
        tabIndex={hidden ? -1 : 0}
        aria-hidden={hidden || undefined}
        onClick={() => onPick(item.id)}
      >
        <b>{item.ticker}</b>
        <b className="gap">{signed(item.gap)}</b>
      </button>
    ))

  return (
    <div className="tape">
      <div className="tape-track" ref={track}>
      <div className="tape-row">{row(false)}</div>
      <div className="tape-row" aria-hidden="true">{row(true)}</div>
      </div>
    </div>
  )
}

export function SectionNav<T extends string>({
  items,
  page,
  onPick,
}: {
  items: readonly { id: T; label: string; icon: IconName }[]
  page: T
  onPick: (id: T) => void
}) {
  const nav = useRef<HTMLElement>(null)
  const glide = useRef<HTMLSpanElement>(null)
  useGSAP(() => {
    const root = nav.current
    const marker = glide.current
    if (!root || !marker) return
    const place = () => {
      const active = root.querySelector<HTMLElement>('.side-link.active')
      if (!active) return
      const mobile = window.matchMedia('(max-width: 900px)').matches
      if (mobile) return
      const parent = root.getBoundingClientRect()
      const box = active.getBoundingClientRect()
      gsap.to(marker, {
        x: box.left - parent.left,
        y: box.top - parent.top,
        width: box.width,
        height: box.height,
        duration: prefersReducedMotion() ? 0 : 0.32,
        ease: EASE,
        overwrite: 'auto',
      })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, { dependencies: [page], scope: nav })

  return (
    <nav className="side-nav sections" ref={nav} aria-label="Secciones">
      <span className="nav-glide" ref={glide} aria-hidden="true" />
      <span className="side-label">Secciones</span>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={page === item.id ? 'side-link active' : 'side-link'}
          aria-current={page === item.id ? 'page' : undefined}
          onClick={() => onPick(item.id)}
        >
          <Icon name={item.icon} />
          <span>{item.label}</span>
          <span className="side-chev">
            <Icon name="chevronRight" size={14} />
          </span>
        </button>
      ))}
    </nav>
  )
}

export function useStage(page: string, stage: RefObject<HTMLDivElement | null>) {
  const index = useRef(0)
  useGSAP(() => {
    const el = stage.current
    if (!el) return
    const order = ['resumen', 'gap', 'tesoreria', 'boletines', 'metodo']
    const next = Math.max(order.indexOf(page), 0)
    const dir = next >= index.current ? 1 : -1
    index.current = next
    if (prefersReducedMotion()) return
    gsap.fromTo(
      el,
      { autoAlpha: 0, y: 12 * dir },
      { autoAlpha: 1, y: 0, duration: 0.28, ease: EASE, clearProps: 'opacity,visibility,transform' },
    )
  }, { dependencies: [page] })
}

export function CountFigure({
  value,
  format,
  className = 'figure',
}: {
  value: number
  format: (n: number) => string
  className?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  useGSAP(() => {
    const el = ref.current
    if (!el) return
    if (prefersReducedMotion()) {
      el.textContent = format(value)
      return
    }
    const proxy = { n: 0 }
    el.textContent = format(0)
    gsap.to(proxy, {
      n: value,
      duration: 0.7,
      ease: 'power2.out',
      onUpdate: () => {
        el.textContent = format(proxy.n)
      },
    })
  }, { dependencies: [value] })
  return (
    <span ref={ref} className={className}>
      {format(value)}
    </span>
  )
}

export function Sparkline({ asset }: { asset: Asset }) {
  const line = useRef<SVGPathElement>(null)
  const width = 240
  const height = 46
  const min = Math.min(...asset.spark)
  const max = Math.max(...asset.spark)
  const span = max - min || 1
  const d = asset.spark
    .map((value, i) => {
      const x = (i / Math.max(asset.spark.length - 1, 1)) * width
      const y = height - 4 - ((value - min) / span) * (height - 8)
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(' ')
  useGSAP(() => {
    const path = line.current
    if (!path) return
    const length = path.getTotalLength()
    gsap.set(path, { strokeDasharray: length, strokeDashoffset: prefersReducedMotion() ? 0 : length })
    if (prefersReducedMotion()) return
    gsap.to(path, { strokeDashoffset: 0, duration: 0.85, ease: 'power2.out' })
  }, { dependencies: [asset.id, d] })
  return (
    <svg
      className={asset.gap >= 0 ? 'spark pos' : 'spark neg'}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Recorrido de ${asset.ticker}`}
    >
      <path ref={line} d={d} />
    </svg>
  )
}

export function ScoreRing({ score }: { score: number }) {
  const ring = useRef<SVGCircleElement>(null)
  const radius = 16
  const length = 2 * Math.PI * radius
  useGSAP(() => {
    const circle = ring.current
    if (!circle) return
    const target = length * (1 - score / 100)
    if (prefersReducedMotion()) {
      gsap.set(circle, { strokeDashoffset: target })
      return
    }
    gsap.fromTo(circle, { strokeDashoffset: length }, { strokeDashoffset: target, duration: 0.8, ease: EASE })
  }, { dependencies: [score] })
  return (
    <svg className="score-ring" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="20" cy="20" r={radius} />
      <circle
        ref={ring}
        className="score-ring-value"
        cx="20"
        cy="20"
        r={radius}
        strokeDasharray={length}
      />
    </svg>
  )
}

export function useDrawBars(scope: RefObject<HTMLElement | null>, token: string) {
  useGSAP(() => {
    const root = scope.current
    if (!root) return
    const bars = gsap.utils.toArray<HTMLElement>('.pbar > span', root)
    if (prefersReducedMotion()) {
      gsap.set(bars, { scaleX: 1, transformOrigin: '0% 50%' })
      return
    }
    gsap.fromTo(
      bars,
      { scaleX: 0, transformOrigin: '0% 50%' },
      { scaleX: 1, duration: 0.55, stagger: 0.05, ease: EASE },
    )
  }, { dependencies: [token], scope })
}

export function useDetailEnter(scope: RefObject<HTMLElement | null>, token: string) {
  const first = useRef(true)
  useGSAP(() => {
    const root = scope.current
    if (!root) return
    if (first.current || prefersReducedMotion()) {
      first.current = false
      return
    }
    gsap.fromTo(
      root,
      { autoAlpha: 0, y: 8 },
      { autoAlpha: 1, y: 0, duration: 0.32, ease: EASE, clearProps: 'opacity,visibility,transform' },
    )
    root.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, { dependencies: [token], scope })
}

export function useFilterRows(body: RefObject<HTMLTableSectionElement | null>, token: string) {
  const first = useRef(true)
  useGSAP(() => {
    const rows = body.current?.querySelectorAll('tr')
    if (!rows?.length) return
    if (first.current || prefersReducedMotion()) {
      first.current = false
      return
    }
    gsap.fromTo(
      rows,
      { autoAlpha: 0, y: 6 },
      { autoAlpha: 1, y: 0, duration: 0.28, stagger: 0.035, ease: 'power2.out', clearProps: 'opacity,visibility,transform' },
    )
  }, { dependencies: [token], scope: body })
}

export function CopyButton({ text }: { text: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [label, setLabel] = useState('Copiar')
  return (
    <button
      ref={ref}
      type="button"
      className="btn"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setLabel('Copiado')
            if (ref.current && !prefersReducedMotion()) {
              gsap.fromTo(ref.current, { scale: 0.96 }, { scale: 1, duration: 0.2, ease: EASE, clearProps: 'transform' })
            }
            window.setTimeout(() => setLabel('Copiar'), 1200)
          },
          () => setLabel('No se pudo copiar'),
        )
      }}
    >
      <Icon name="copy" size={14} />
      {label}
    </button>
  )
}
