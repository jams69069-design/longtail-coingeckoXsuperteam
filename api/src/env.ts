import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

function applyFile(path: string) {
  if (!existsSync(path)) return
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq < 1) continue
    const key = trimmed.slice(0, eq).trim()
    if (process.env[key]) continue
    const raw = trimmed.slice(eq + 1).trim()
    process.env[key] = raw.replace(/^['"]|['"]$/g, '')
  }
}

export function loadEnv() {
  const root = resolve(here, '../..')
  applyFile(resolve(root, '.env'))
  applyFile(resolve(root, '.env.local'))
  applyFile(resolve(here, '../.env'))
}

export function coinGeckoPlan(): 'demo' | 'pro' {
  return process.env.COINGECKO_API_PLAN === 'demo' ? 'demo' : 'pro'
}

export function coinGeckoKey() {
  const key = process.env.COINGECKO_API_KEY?.trim()
  if (!key) {
    const error = new Error('Falta COINGECKO_API_KEY. Copiá .env.example a .env.local en la raíz del repo.')
    error.name = 'MissingKey'
    throw error
  }
  return key
}
