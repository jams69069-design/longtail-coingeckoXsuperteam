import { useRef } from 'react'

import { gsap, prefersReducedMotion, useGSAP } from '../lib/motion.ts'

const PARTNERS = [
  { src: '/brand/partners/coingecko.svg', name: 'CoinGecko' },
  { src: '/brand/partners/superteam.svg', name: 'Superteam' },
  { src: '/brand/partners/solana.svg', name: 'Solana' },
]

export function Brand() {
  const root = useRef<HTMLSpanElement>(null)

  useGSAP(
    () => {
      const names = gsap.utils.toArray<HTMLElement>('.partner-name', root.current)
      if (prefersReducedMotion()) {
        gsap.set(names, { opacity: 0 })
        gsap.set(names[0], { opacity: 1 })
        return
      }
      gsap.set(names, { rotationX: 90, opacity: 0 })
      gsap.set(names[0], { rotationX: 0, opacity: 1 })
      const timeline = gsap.timeline({ repeat: -1 })
      names.forEach((item, index) => {
        const next = names[(index + 1) % names.length]
        timeline.to(item, { rotationX: -90, opacity: 0, duration: 0.4, ease: 'power2.in' }, '+=1.7')
        timeline.fromTo(next, { rotationX: 90, opacity: 0 }, { rotationX: 0, opacity: 1, duration: 0.4, ease: 'power2.out' })
      })
    },
    { scope: root },
  )

  return (
    <span className="brand-lock" ref={root}>
      <svg className="ms-mark" viewBox="0 0 64 64" width="36" height="36" role="img" aria-label="MacroStrategy">
        <circle className="ms-disc" cx="32" cy="32" r="32" />
        <path className="ms-m" d="M12 50V15h9.2L32 34.2 42.8 15H52v35h-8.2V29.2L32 43.6 20.2 29.2V50z" />
      </svg>
      <span className="brand-name">
        <strong className="ms-word">
          M
          <span className="ms-a">
            a
            <svg className="ms-star" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 0l1.6 5.2L15 6.2 11 9.6l1.5 5.4L8 12.2 3.5 15 5 9.6 1 6.2l5.4-1z" />
            </svg>
          </span>
          cro<span className="ms-italic">Strategy</span>
        </strong>
      </span>
      <span className="brand-x" aria-hidden="true">
        ×
      </span>
      <span className="partner" aria-label="CoinGecko, Superteam, Solana">
        {PARTNERS.map((item) => (
          <img key={item.name} className="partner-name" src={item.src} alt={item.name} />
        ))}
      </span>
    </span>
  )
}
