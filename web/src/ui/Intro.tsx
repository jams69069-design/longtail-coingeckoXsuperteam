import { useEffect, useRef } from 'react'

import { gsap, prefersReducedMotion, useGSAP } from '../lib/motion.ts'

const WORD = [
  { ch: 'M', tail: false, star: false },
  { ch: 'a', tail: false, star: true },
  { ch: 'c', tail: false, star: false },
  { ch: 'r', tail: false, star: false },
  { ch: 'o', tail: false, star: false },
  { ch: 'S', tail: true, star: false },
  { ch: 't', tail: true, star: false },
  { ch: 'r', tail: true, star: false },
  { ch: 'a', tail: true, star: false },
  { ch: 't', tail: true, star: false },
  { ch: 'e', tail: true, star: false },
  { ch: 'g', tail: true, star: false },
  { ch: 'y', tail: true, star: false },
]

const ORBIT = [
  { id: 'ms', name: 'MacroStrategy' },
  { id: 'solana', name: 'Solana', src: '/brand/partners/solana.svg' },
  { id: 'superteam', name: 'Superteam', src: '/brand/partners/superteam.svg' },
  { id: 'coingecko', name: 'CoinGecko', src: '/brand/partners/coingecko.svg' },
]

const MARK = 'M12 50V15h9.2L32 34.2 42.8 15H52v35h-8.2V29.2L32 43.6 20.2 29.2V50z'

export function Intro({ onDone }: { onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  const starRef = useRef<SVGSVGElement>(null)
  const skipRef = useRef<(() => void) | null>(null)
  const done = useRef(false)

  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [])

  useGSAP(
    () => {
      const rootEl = root.current
      const star = starRef.current
      if (!rootEl || !star) return

      const finish = () => {
        if (done.current || !rootEl.isConnected) return
        done.current = true
        onDone()
      }

      const timeline = gsap.timeline({ onComplete: finish })

      const skip = () => {
        if (done.current) return
        timeline.kill()
        gsap.killTweensOf(rootEl)
        gsap.to(rootEl, { opacity: 0, duration: 0.32, ease: 'power2.in', onComplete: finish })
      }
      skipRef.current = skip

      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape') skip()
      }
      window.addEventListener('keydown', onKey)
      const cleanup = () => window.removeEventListener('keydown', onKey)

      if (prefersReducedMotion()) {
        gsap.set('.intro-lock', { opacity: 1, scale: 1 })
        gsap.set('.intro-orbit', { autoAlpha: 0 })
        timeline.to('.intro-veil', { opacity: 0, duration: 0.35 }, 0.55)
        timeline.to(rootEl, { opacity: 0, duration: 0.3 }, 0.7)
        return cleanup
      }

      const pieces = gsap.utils.toArray<HTMLElement>('.orbit-piece')
      const orbit = rootEl.querySelector('.intro-orbit')
      const reach = Math.min(window.innerWidth, window.innerHeight)
      const motion = { angle: -32, radius: Math.max(120, reach * 0.3), tilt: 18, zoom: 0.46 }

      const layout = () => {
        if (!orbit) return
        gsap.set(orbit, { rotation: motion.angle, scale: motion.zoom, transformOrigin: '0px 0px' })
        pieces.forEach((piece, index) => {
          const theta = (index * 90 * Math.PI) / 180
          gsap.set(piece, {
            x: Math.cos(theta) * motion.radius,
            y: Math.sin(theta) * motion.radius,
            xPercent: -50,
            yPercent: -50,
            rotation: -motion.angle + motion.tilt,
          })
        })
      }
      layout()

      gsap.set('.intro-lock', { opacity: 0, scale: 1.08, transformOrigin: '50% 50%' })
      gsap.set(star, { transformOrigin: '50% 50%' })
      gsap.set('.intro-bloom', { opacity: 0, scale: 0.15, transformOrigin: '50% 50%' })

      timeline.to(pieces, { opacity: 1, duration: 0.45, stagger: 0.07, ease: 'power1.out' }, 0)
      timeline.to(motion, { angle: 58, duration: 2.8, ease: 'none', onUpdate: layout }, 0.12)
      timeline.to(motion, { radius: 0, duration: 2.8, ease: 'power2.in', onUpdate: layout }, 0.12)
      timeline.to(motion, { tilt: 0, duration: 2.8, ease: 'power1.inOut', onUpdate: layout }, 0.12)
      timeline.to(motion, { zoom: 1.16, duration: 2.8, ease: 'power1.inOut', onUpdate: layout }, 0.12)
      timeline.to(pieces, { opacity: 0, duration: 0.42, ease: 'power2.in' }, 2.45)
      timeline.to('.intro-lock', { opacity: 1, scale: 1, duration: 0.6, ease: 'power2.out' }, 2.35)

      const exit = 4.05
      timeline.to('.intro-letter, .intro-mark, .intro-skip, .intro-orbit', { opacity: 0, duration: 0.4, ease: 'power2.in' }, exit)
      timeline.to(
        star,
        {
          x: () => {
            const rect = star.getBoundingClientRect()
            return window.innerWidth / 2 - (rect.left + rect.width / 2)
          },
          y: () => {
            const rect = star.getBoundingClientRect()
            return window.innerHeight / 2 - (rect.top + rect.height / 2)
          },
          scale: 48,
          rotation: 150,
          fill: '#fff6ee',
          duration: 1.05,
          ease: 'power3.in',
        },
        exit + 0.12,
      )
      timeline.to('.intro-veil', { opacity: 0, duration: 0.75, ease: 'power2.in' }, exit + 0.65)
      timeline.to('.intro-bloom', { opacity: 1, scale: 1, duration: 0.28, ease: 'power2.out' }, exit + 0.75)
      timeline.to([star, '.intro-bloom'], { opacity: 0, duration: 0.5, ease: 'power1.out' }, exit + 1.15)

      return cleanup
    },
    { scope: root },
  )

  return (
    <div
      className="intro"
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label="MacroStrategy, with Solana, Superteam, and CoinGecko"
    >
      <div className="intro-veil" />
      <div className="intro-orbit" aria-hidden="true">
        {ORBIT.map((item) => (
          <span className={`orbit-piece ${item.id}`} key={item.id}>
            {item.src ? (
              <img src={item.src} alt="" />
            ) : (
              <>
                <svg className="orbit-mark" viewBox="0 0 64 64" aria-hidden="true">
                  <circle className="ms-disc" cx="32" cy="32" r="32" />
                  <path className="ms-m" d={MARK} />
                </svg>
                <span className="orbit-name">MacroStrategy</span>
              </>
            )}
          </span>
        ))}
      </div>
      <div className="intro-lock">
        <svg className="intro-mark" viewBox="0 0 64 64" aria-hidden="true">
          <circle className="ms-disc" cx="32" cy="32" r="32" />
          <path className="ms-m" d={MARK} />
        </svg>
        <p className="intro-word">
          {WORD.map((letter, index) =>
            letter.star ? (
              <span className="intro-a" key={index}>
                <span className="intro-letter">a</span>
                <svg className="intro-star" viewBox="0 0 16 16" aria-hidden="true" ref={starRef}>
                  <path d="M8 0l1.6 5.2L15 6.2 11 9.6l1.5 5.4L8 12.2 3.5 15 5 9.6 1 6.2l5.4-1z" />
                </svg>
              </span>
            ) : (
              <span className={letter.tail ? 'intro-letter is-tail' : 'intro-letter'} key={index}>
                {letter.ch}
              </span>
            ),
          )}
        </p>
      </div>
      <div className="intro-bloom" aria-hidden="true" />
      <button type="button" className="intro-skip" onClick={() => skipRef.current?.()}>
        Skip
      </button>
    </div>
  )
}
