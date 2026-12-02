import { useEffect, useState } from 'react'

import { useApi, type AnchorRow } from '../lib/api.ts'
import { canonical, explorerTx, memoFor, readMemo, sha256Hex } from '../lib/verify.ts'
import { PageHeader } from '../ui/PageHeader.tsx'

type Check = { hash: boolean | null; snapshot: boolean | null; chain: boolean | null; note: string }

/** Everything is recomputed here, in the browser: the server's own verdict is not trusted. */
async function check(anchor: AnchorRow): Promise<Check> {
  const hash = await sha256Hex(canonical(anchor.record))
  const hashOk = hash === anchor.hash && memoFor(hash) === anchor.memo
  let snapshot: boolean | null = null
  const rel = anchor.snapshotFile.replace(/^data\//, '')
  try {
    const response = await fetch(`/api/snapshot/${rel}`)
    if (response.ok) snapshot = (await sha256Hex(new Uint8Array(await response.arrayBuffer()))) === anchor.snapshotSha256
  } catch {
    snapshot = null
  }
  let chain: boolean | null = null
  let note = ''
  try {
    const memo = await readMemo(anchor.signature)
    chain = memo === null ? null : memo === anchor.memo
    if (memo === null) note = 'Devnet no devolvió la transacción (puede tardar o el RPC la descartó).'
  } catch {
    note = 'No se pudo consultar el RPC de devnet.'
  }
  return { hash: hashOk, snapshot, chain, note }
}

function Mark({ ok }: { ok: boolean | null }) {
  if (ok === null) return <span className="muted">sin dato</span>
  return <b style={{ color: ok ? 'var(--pos)' : 'var(--neg)' }}>{ok ? 'coincide' : 'NO coincide'}</b>
}

function AnchorCard({ anchor }: { anchor: AnchorRow }) {
  const [result, setResult] = useState<Check | null>(null)
  useEffect(() => {
    let live = true
    void check(anchor).then((value) => live && setResult(value))
    return () => {
      live = false
    }
  }, [anchor])
  return (
    <section className="panel">
      <div className="panel-title">
        <h2>
          {anchor.kind} · {anchor.capturedAt}
        </h2>
        <p className="sub">Devnet · slot {anchor.slot} · anclado {anchor.anchoredAt}</p>
      </div>
      <div className="scroll">
        <table>
          <tbody>
            <tr>
              <td>Hash del registro</td>
              <td className="num">{anchor.hash}</td>
              <td>{result ? <Mark ok={result.hash} /> : '…'}</td>
            </tr>
            <tr>
              <td>Snapshot {anchor.snapshotFile}</td>
              <td className="num">{anchor.snapshotSha256}</td>
              <td>{result ? <Mark ok={result.snapshot} /> : '…'}</td>
            </tr>
            <tr>
              <td>Memo en devnet</td>
              <td className="num">{anchor.memo}</td>
              <td>{result ? <Mark ok={result.chain} /> : '…'}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {result?.note ? <p className="sub">{result.note}</p> : null}
      <p className="lede">
        <a href={explorerTx(anchor.signature)} target="_blank" rel="noreferrer">
          Ver la transacción en Solana Explorer (devnet)
        </a>
      </p>
    </section>
  )
}

export function Verify() {
  const anchors = useApi<{ cluster: string; anchors: AnchorRow[] }>('/anchors')
  return (
    <>
      <PageHeader
        title="Verificar"
        sub="El hash de cada boletín queda en un Memo de Solana devnet. Acá se recalcula en tu navegador."
      />
      {anchors.status === 'loading' ? <p className="lede">Cargando anclas…</p> : null}
      {anchors.status === 'error' ? <p className="lede">{anchors.message}</p> : null}
      {anchors.status === 'ready' && anchors.data.anchors.length === 0 ? (
        <section className="panel">
          <p className="lede">Todavía no hay anclas. Se crean con el comando anchor, solo en devnet.</p>
        </section>
      ) : null}
      {anchors.status === 'ready'
        ? [...anchors.data.anchors].reverse().map((anchor) => <AnchorCard key={anchor.signature} anchor={anchor} />)
        : null}
      <section className="panel">
        <div className="panel-title">
          <h2>Cómo se calcula</h2>
        </div>
        <p className="lede">
          Registro = {'{'}v, tag, kind, capturedAt, snapshot {'{'}file, sha256{'}'}, bulletin{'}'} en JSON canónico
          (claves ordenadas, sin espacios). Hash = sha256 del texto. Memo = <span className="num">247macro:v1:&lt;hash&gt;</span>.
        </p>
        <p className="lede">Solo devnet. Mainnet no se usa.</p>
      </section>
    </>
  )
}
