import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from '@solana/web3.js'

import { writeCryptoCard } from './crypto.ts'
import { assetsForFreeze, fetchSnapshot, readSnapshot } from './desk.ts'
import { loadEnv, solanaCluster, solanaKeypairPath, solanaRpc } from './env.ts'
import { captureFile, cryptoFile, memoFile, weekendFile } from './paths.ts'
import { deskSession, etDate, etParts, lastSessionClose, nextSessionOpen } from './session.ts'
import type { SessionAsset } from './types.ts'

const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')

export function canonical(value: unknown): string {
  return JSON.stringify(sortValue(value))
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortValue((value as Record<string, unknown>)[key])
    }
    return out
  }
  return value
}

export function hashWeekend(closeAt: string | null, assets: SessionAsset[]) {
  return createHash('sha256').update(canonical({ closeAt, assets })).digest('hex')
}

export function memoFor(hex: string) {
  return `247macro:${hex}`
}

function writeJson(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

async function attachCrypto(friday: string) {
  if (existsSync(cryptoFile(friday))) return
  try {
    await writeCryptoCard(friday)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
  }
}

function isDirectRun() {
  const entry = process.argv[1]
  return Boolean(entry) && import.meta.url === pathToFileURL(entry).href
}

async function blockTimeOf(connection: Connection, signature: string) {
  for (let i = 0; i < 8; i += 1) {
    const info = await connection.getTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
    if (info?.blockTime != null) return info.blockTime
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  return null
}

async function sendMemo(text: string) {
  const secretPath = solanaKeypairPath()
  if (!existsSync(secretPath)) {
    console.error('Falta SOLANA_KEYPAIR_PATH')
    process.exit(1)
  }
  const secret = Uint8Array.from(JSON.parse(readFileSync(secretPath, 'utf8')) as number[])
  const payer = Keypair.fromSecretKey(secret)
  const cluster = solanaCluster()
  const connection = new Connection(solanaRpc(), 'confirmed')
  if (cluster === 'devnet') {
    const balance = await connection.getBalance(payer.publicKey)
    if (balance === 0) {
      const airdrop = await connection.requestAirdrop(payer.publicKey, LAMPORTS_PER_SOL)
      await connection.confirmTransaction(airdrop, 'confirmed')
    }
  }
  const tx = new Transaction().add(
    new TransactionInstruction({
      programId: MEMO_PROGRAM,
      keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: false }],
      data: Buffer.from(text, 'utf8'),
    }),
  )
  const signature = await sendAndConfirmTransaction(connection, tx, [payer])
  const blockTime = await blockTimeOf(connection, signature)
  if (blockTime == null) {
    console.log(signature)
    console.error('El Memo no tiene blockTime todavía. No se escribe el fin de semana.')
    process.exit(1)
  }
  return { cluster, signature, blockTime }
}

async function memoText(signature: string) {
  const connection = new Connection(solanaRpc(), 'confirmed')
  const tx = await connection.getParsedTransaction(signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
  for (const ix of tx?.transaction.message.instructions ?? []) {
    if ('parsed' in ix && typeof ix.parsed === 'string') return ix.parsed
  }
  return null
}

export async function main() {
  loadEnv()
  const now = Date.now()
  const closeAtMs = lastSessionClose(now)
  const friday = etDate(closeAtMs)
  if (etParts(now).weekday !== 'Sun') {
    console.error('freeze corre el domingo.')
    process.exit(1)
  }
  if (now >= nextSessionOpen(closeAtMs)) {
    console.error('No se firma el Memo después de la apertura.')
    process.exit(1)
  }
  const fridayPath = captureFile(friday)
  const fridaySnap = readSnapshot(fridayPath)
  if (!fridaySnap) {
    console.error(`Falta el capture del viernes: ${fridayPath}`)
    process.exit(1)
  }
  const weekendPath = weekendFile(friday)
  const memoPath = memoFile(friday)
  if (existsSync(weekendPath)) {
    const memo = existsSync(memoPath) ? (JSON.parse(readFileSync(memoPath, 'utf8')) as { signature?: string }) : null
    if (memo?.signature) {
      console.log(memo.signature)
      await attachCrypto(friday)
    }
    return
  }
  const sundayDay = etDate(now)
  const sundayPath = captureFile(sundayDay)
  let sunday = readSnapshot(sundayPath)
  if (!existsSync(memoPath)) {
    sunday = await fetchSnapshot(now)
    writeJson(sundayPath, sunday)
  } else if (!sunday) {
    console.error('Hay un Memo y no está el capture del domingo. No se vuelve a firmar.')
    process.exit(1)
  }
  const frozenAt = new Date(now).toISOString()
  const assets = assetsForFreeze(fridaySnap, sunday as NonNullable<typeof sunday>)
  const closeAt = fridaySnap.closeAt
  const hash = hashWeekend(closeAt, assets)
  const line = memoFor(hash)
  let memo: { cluster: string; signature: string; blockTime: number }
  if (existsSync(memoPath)) {
    const saved = JSON.parse(readFileSync(memoPath, 'utf8')) as { cluster: string; signature: string; blockTime: number | null }
    const onChain = await memoText(saved.signature)
    if (onChain !== line) {
      console.error('El Memo en la cadena no coincide. No se publica el archivo.')
      process.exit(1)
    }
    const blockTime = saved.blockTime ?? (await blockTimeOf(new Connection(solanaRpc(), 'confirmed'), saved.signature))
    if (blockTime == null) {
      console.error('El Memo no tiene blockTime. No se escribe el fin de semana.')
      process.exit(1)
    }
    memo = { cluster: saved.cluster, signature: saved.signature, blockTime }
  } else {
    memo = await sendMemo(line)
    writeJson(memoPath, memo)
  }
  writeJson(weekendPath, {
    source: 'coingecko',
    frozenAt,
    session: deskSession(now),
    closeAt,
    nextOpenAt: new Date(nextSessionOpen(closeAtMs)).toISOString(),
    assets,
    hash,
  })
  await attachCrypto(friday)
  console.log(memo.signature)
}

if (isDirectRun()) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
