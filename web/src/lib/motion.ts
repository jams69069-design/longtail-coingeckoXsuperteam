import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'

gsap.registerPlugin(ScrollTrigger, useGSAP)
gsap.ticker.lagSmoothing(0)

export { gsap, ScrollTrigger, useGSAP }

export function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function prefersFinePointer() {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches
}
