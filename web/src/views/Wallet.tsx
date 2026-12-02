import { getWallets } from '@wallet-standard/app'
import type { Wallet } from '@wallet-standard/base'
import { useEffect, useMemo, useState } from 'react'

import type { Asset } from '../lib/data.ts'
import { useApi, type MintRow } from '../lib/api.ts'
import { plain, signed } from '../lib/format.ts'
import { PageHeader } from '../ui/PageHeader.tsx'

// Read-only: balances over JSON-RPC. This view never asks a wallet to sign anything.
export const SOLANA_RPC = import.meta.env?.VITE_SOLANA_RPC || 'https://api.mainnet-beta.solana.com'
const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

type Holding = { mint: string; amount: string; decimals: number }

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const response = await fetch(SOLANA_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const body = (await response.json()) as { result?: T; error?: { message: string } }
  if (body.error || body.result === undefined) throw new Error(body.error?.message ?? 'El RPC no respondió.')
  return body.result
}

export async function tokenBalances(owner: string): Promise<Holding[]> {
  type Res = { value: { account: { data: { parsed: { info: { mint: string; tokenAmount: { uiAmountString: string; decimals: number } } } } } }[] }
  const parts = await Promise.all(
    TOKEN_PROGRAMS.map((programId) => rpc<Res>('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed' }])),
  )
  const merged = new Map<string, Holding>()
  for (const part of parts) {
    for (const row of part.value) {
      const info = row.account.data.parsed.info
      const amount = Number(info.tokenAmount.uiAmountString)
      if (!(amount > 0)) continue
      const before = Number(merged.get(info.mint)?.amount ?? 0)
      merged.set(info.mint, { mint: info.mint, amount: String(before + amount), decimals: info.tokenAmount.decimals })
    }
  }
  return [...merged.values()]
}

function useWallets(): Wallet[] {
  const [list, setList] = useState<Wallet[]>(() => filterWallets(getWallets().get()))
  useEffect(() => {
    const api = getWallets()
    setList(filterWallets(api.get()))
    const off = [api.on('register', () => setList(filterWallets(api.get()))), api.on('unregister', () => setList(filterWallets(api.get())))]
    return () => off.forEach((fn) => fn())
  }, [])
  return list
}

const filterWallets = (all: readonly Wallet[]) =>
  all.filter((wallet) => 'standard:connect' in wallet.features && wallet.chains.some((chain) => chain.startsWith('solana:')))

type Connect = { connect: () => Promise<{ accounts: readonly { address: string }[] }> }
type Disconnect = { disconnect: () => Promise<void> }

export function WalletView({ assets }: { assets: Asset[] }) {
  const wallets = useWallets()
  const mints = useApi<{ mints: MintRow[] }>('/mints')
  const [connected, setConnected] = useState<Wallet | null>(null)
  const [address, setAddress] = useState('')
  const [typed, setTyped] = useState('')
  const [holdings, setHoldings] = useState<Holding[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!address) return
    let live = true
    setHoldings(null)
    setError('')
    tokenBalances(address)
      .then((rows) => live && setHoldings(rows))
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : 'No se pudieron leer los saldos.'))
    return () => {
      live = false
    }
  }, [address])

  const rows = useMemo(() => {
    if (!holdings || mints.status !== 'ready') return []
    const byMint = new Map(mints.data.mints.map((m) => [m.mint, m]))
    return holdings.flatMap((holding) => {
      const mint = byMint.get(holding.mint)
      if (!mint) return []
      const asset = assets.find((a) => a.id === mint.assetId)
      return [{ holding, mint, asset }]
    })
  }, [holdings, mints, assets])

  async function connect(wallet: Wallet) {
    setError('')
    try {
      const feature = wallet.features['standard:connect'] as Connect
      const { accounts } = await feature.connect()
      const first = accounts[0]?.address
      if (!first) throw new Error('La wallet no compartió ninguna cuenta.')
      setConnected(wallet)
      setAddress(first)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo conectar.')
    }
  }

  async function disconnect() {
    const feature = connected?.features['standard:disconnect'] as Disconnect | undefined
    try {
      await feature?.disconnect()
    } catch {
      // nothing to undo: no session was written anywhere
    }
    setConnected(null)
    setAddress('')
    setHoldings(null)
  }

  return (
    <>
      <PageHeader
        title="Wallet"
        sub="Solo lectura. Lee los saldos de tu wallet por RPC y los cruza con el gap de cada RWA. No firma nada."
      />
      <section className="panel">
        <div className="panel-title">
          <h2>Conectar</h2>
          <p className="sub">Wallet Standard. Solo se pide la dirección pública.</p>
        </div>
        {wallets.length === 0 ? <p className="lede">No hay wallets de Solana en este navegador.</p> : null}
        <div className="panel-actions">
          {wallets.map((wallet) => (
            <button key={wallet.name} type="button" className="btn" onClick={() => void connect(wallet)}>
              {wallet.name}
            </button>
          ))}
          {connected ? (
            <button type="button" className="btn" onClick={() => void disconnect()}>
              Desconectar
            </button>
          ) : null}
        </div>
        <form
          className="panel-actions"
          onSubmit={(event) => {
            event.preventDefault()
            if (!ADDRESS.test(typed.trim())) return setError('Esa dirección no parece de Solana.')
            setConnected(null)
            setAddress(typed.trim())
          }}
        >
          <input
            aria-label="Dirección pública de Solana"
            placeholder="o pegá una dirección pública"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            size={46}
          />
          <button type="submit" className="btn">
            Ver
          </button>
        </form>
        {address ? <p className="sub num">{address}</p> : null}
        {error ? <p className="lede">{error}</p> : null}
      </section>
      {address ? (
        <section className="panel">
          <div className="panel-title">
            <h2>RWA tokenizados en esta dirección</h2>
            <p className="sub">Gap = precio tokenizado ahora contra el cierre de las 16:00 ET. Dato de CoinGecko.</p>
          </div>
          {!holdings && !error ? <p className="lede">Leyendo saldos…</p> : null}
          {mints.status === 'error' ? <p className="lede">{mints.message}</p> : null}
          {holdings && mints.status === 'ready' && rows.length === 0 ? (
            <p className="lede">
              Esta dirección no tiene ninguno de los {mints.data.mints.length} tokens RWA del escritorio. Tokens totales con saldo:{' '}
              {holdings.length}.
            </p>
          ) : null}
          {rows.length > 0 ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Activo</th>
                    <th>Emisor</th>
                    <th className="n">Saldo</th>
                    <th className="n">Gap</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ holding, mint, asset }) => (
                    <tr key={holding.mint}>
                      <td>{asset ? `${asset.ticker} · ${asset.name}` : mint.symbol}</td>
                      <td>{mint.issuer ?? '—'}</td>
                      <td className="n">{plain(Number(holding.amount), Math.min(holding.decimals, 6))}</td>
                      <td className="n">{asset ? signed(asset.gap) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
    </>
  )
}
