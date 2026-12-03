import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { repoRoot } from './paths.ts'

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
  applyFile(resolve(repoRoot, '.env'))
  applyFile(resolve(repoRoot, '.env.local'))
  applyFile(resolve(repoRoot, 'api/.env'))
}

export function coinGeckoPlan(): 'demo' | 'pro' {
  return process.env.COINGECKO_API_PLAN === 'demo' ? 'demo' : 'pro'
}

export function coinGeckoKey() {
  const key = process.env.COINGECKO_API_KEY?.trim()
  if (!key) {
    const error = new Error('Falta COINGECKO_API_KEY.')
    error.name = 'MissingKey'
    throw error
  }
  return key
}

export function solanaCluster() {
  return process.env.SOLANA_CLUSTER?.trim() || 'devnet'
}

export function solanaRpc() {
  return process.env.SOLANA_RPC_URL?.trim() || 'https://api.devnet.solana.com'
}

export function solanaKeypairPath() {
  const raw = process.env.SOLANA_KEYPAIR_PATH?.trim() || './solana-keypair.json'
  return resolve(repoRoot, raw)
}
