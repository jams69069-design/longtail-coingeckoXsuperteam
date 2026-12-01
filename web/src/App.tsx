import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'

import { Icon, type IconName } from './ui/Icon.tsx'
import {
  endpoints,
  scoreWeights,
  type Asset,
  type Company,
  type DriverKey,
  type Kind,
} from './lib/data.ts'
import { useLiveDesk } from './lib/live.ts'
import { assetCsv, companyCsv, downloadCardPng } from './lib/exportDesk.ts'
import { etClock, plain, sessionState, signed, usd, usdCompact } from './lib/format.ts'
import { gsap, prefersReducedMotion, useGSAP } from './lib/motion.ts'
import {
  CopyButton,
  CountFigure,
  ScoreRing,
  ScrollProgress,
  SectionNav,
  Sparkline,
  Tape,
  useDetailEnter,
  useDrawBars,
  useFilterRows,
  useStage,
} from './ui/deskMotion.tsx'

type PageId = 'resumen' | 'gap' | 'tesoreria' | 'boletines' | 'metodo'
type KindFilter = 'Todos' | Kind

const NAV: { id: PageId; label: string; icon: IconName }[] = [
  { id: 'resumen', label: 'Resumen', icon: 'overview' },
  { id: 'gap', label: 'Fuera de horario', icon: 'polls' },
  { id: 'tesoreria', label: 'Tesorería', icon: 'data' },
  { id: 'boletines', label: 'Boletines', icon: 'brief' },
  { id: 'metodo', label: 'Método', icon: 'info' },
]

const WEIGHT_ES: Record<DriverKey, string> = {
  sigma: 'Colchón fino',
  exposure: 'Exposición cripto',
  mnav: 'Presión de mNAV',
  flow: 'Ventas a 30 días',
}

const PARTNERS = [
  { name: 'CoinGecko', src: '/brand/partners/coingecko.svg' },
  { name: 'Superteam', src: '/brand/partners/superteam.svg' },
  { name: 'Solana', src: '/brand/partners/solana.svg' },
]

function pickKeys(event: { key: string; preventDefault: () => void }, run: () => void) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    run()
  }
}

function tone(n: number): 'pos' | 'neg' {
  return n >= 0 ? 'pos' : 'neg'
}

function sessionLabel(state: ReturnType<typeof sessionState>) {
  if (state === 'Weekend') return 'Fin de semana'
  if (state === 'After hours') return 'Fuera de horario'
  return 'Sesión regular'
}

function PartnerFlip() {
  const root = useRef<HTMLSpanElement>(null)
  const reduced = prefersReducedMotion()
  useGSAP(
    () => {
      const slides = gsap.utils.toArray<HTMLElement>('.partner-name', root.current)
      if (reduced || slides.length < 2) return
      gsap.set(slides, { rotateX: 90, autoAlpha: 0, transformOrigin: '50% 50%' })
      gsap.set(slides[0], { rotateX: 0, autoAlpha: 1 })
      let index = 0
      const cycle = () => {
        const current = slides[index]
        index = (index + 1) % slides.length
        const next = slides[index]
        gsap.set(next, { rotateX: -90, autoAlpha: 0 })
        gsap.to(current, { rotateX: 90, autoAlpha: 0, duration: 0.42, ease: 'power2.in' })
        gsap.to(next, { rotateX: 0, autoAlpha: 1, duration: 0.42, ease: 'power2.out', delay: 0.1 })
        gsap.delayedCall(2.3, cycle)
      }
      gsap.delayedCall(2.05, cycle)
    },
    { scope: root },
  )
  if (reduced) {
    return (
      <span className="partner still" aria-label="nudu con CoinGecko, Superteam y Solana">
        {PARTNERS.map((partner) => (
          <img className="partner-name" key={partner.name} src={partner.src} alt={partner.name} />
        ))}
      </span>
    )
  }
  return (
    <span className="partner" ref={root} aria-label="nudu con CoinGecko, Superteam y Solana">
        {PARTNERS.map((partner) => (
          <img className="partner-name" key={partner.name} src={partner.src} alt={partner.name} />
        ))}
    </span>
  )
}

function Kpi({
  title,
  figure,
  delta,
  sub,
}: {
  title: string
  figure: ReactNode
  delta?: { text: string; tone?: 'pos' | 'neg' }
  sub: string
}) {
  return (
    <section className="panel kpi">
      <h2>{title}</h2>
      <div className="figure-row">
        {figure}
        {delta ? <span className={delta.tone ? `delta ${delta.tone}` : 'delta'}>{delta.text}</span> : null}
      </div>
      <p className="sub">{sub}</p>
    </section>
  )
}

function PageHeader({ title, sub, actions }: { title: string; sub: string; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="page-header-row">
        <div className="page-title">
          <div>
            <h1>{title}</h1>
            <p className="sub">{sub}</p>
          </div>
        </div>
        {actions ? <div className="page-actions">{actions}</div> : null}
      </div>
    </header>
  )
}

export default function App() {
  const desk = useLiveDesk()
  const { assets, companies } = desk
  const byGap = useMemo(() => [...assets].sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)), [assets])
  const byScore = useMemo(() => [...companies].sort((a, b) => b.score - a.score), [companies])
  const [page, setPage] = useState<PageId>('resumen')
  const [assetId, setAssetId] = useState('')
  const [companyId, setCompanyId] = useState('')
  const [kind, setKind] = useState<KindFilter>('Todos')
  const [clock, setClock] = useState(() => etClock())
  const stageRef = useRef<HTMLDivElement>(null)
  useStage(page, stageRef)

  useEffect(() => {
    const timer = window.setInterval(() => setClock(etClock()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!assetId && byGap[0]) setAssetId(byGap[0].id)
  }, [assetId, byGap])

  useEffect(() => {
    if (!companyId && byScore[0]) setCompanyId(byScore[0].id)
  }, [companyId, byScore])

  const session = sessionState()
  const asset = assets.find((item) => item.id === assetId) ?? byGap[0]
  const company = companies.find((item) => item.id === companyId) ?? byScore[0]
  const filtered = kind === 'Todos' ? assets : assets.filter((item) => item.kind === kind)
  const asOf = new Intl.DateTimeFormat('es-AR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date())

  function openAsset(id: string) {
    setAssetId(id)
    setPage('gap')
  }

  function openCompany(id: string) {
    setCompanyId(id)
    setPage('tesoreria')
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-lock">
            <img className="logo" src="/brand/nudu-logo.png" alt="nudu" />
            <span className="brand-x" aria-hidden="true">
              ×
            </span>
            <PartnerFlip />
          </div>
        </div>
        <SectionNav items={NAV} page={page} onPick={setPage} />
        <nav className="side-nav side-people" aria-label="Fuera de horario">
          <span className="side-label">Más movidos</span>
          {byGap.slice(0, 6).map((item) => (
            <button
              key={item.id}
              type="button"
              className={page === 'gap' && item.id === asset.id ? 'side-link active' : 'side-link'}
              onClick={() => openAsset(item.id)}
            >
              <span className="side-name">
                {item.ticker} · {item.name}
              </span>
              <span
                className="tone-dot"
                style={{ '--c': item.gap >= 0 ? 'var(--pos)' : 'var(--neg)' } as CSSProperties}
                title={`Gap: ${signed(item.gap)}`}
              />
            </button>
          ))}
        </nav>
        <details className="run">
          <summary>
            <span className="run-icon">
              <Icon name="calendar" size={16} />
            </span>
            <span className="run-text">
              <span className="asof">Al {asOf}</span>
              <span className="run-hint">CoinGecko · {clock} ET</span>
            </span>
          </summary>
          <dl className="run-panel">
            <div>
              <dt>Activos</dt>
              <dd className="num">{assets.length}</dd>
            </div>
            <div>
              <dt>Empresas</dt>
              <dd className="num">{companies.length}</dd>
            </div>
            <div>
              <dt>Sesión</dt>
              <dd>{sessionLabel(session)}</dd>
            </div>
            <div>
              <dt>Fuente</dt>
              <dd>CoinGecko</dd>
            </div>
          </dl>
        </details>
      </aside>
      <main className="content">
        <ScrollProgress />
        <Tape items={byGap} onPick={openAsset} />
        <div className="stage" ref={stageRef}>
        {desk.status !== 'ready' ? (
          <section className="panel">
            <div className="panel-title">
              <h2>{desk.status === 'loading' ? 'CoinGecko' : 'Sin datos'}</h2>
              <p className="sub">{desk.message}</p>
            </div>
          </section>
        ) : null}
        {desk.status === 'ready' && page === 'resumen' ? (
          <Resumen
            clock={clock}
            session={sessionLabel(session)}
            assets={assets}
            byGap={byGap}
            byScore={byScore}
            onAsset={openAsset}
            onCompany={openCompany}
          />
        ) : null}
        {desk.status === 'ready' && page === 'gap' && asset ? (
          <GapPage
            asset={asset}
            kind={kind}
            rows={filtered}
            onKind={setKind}
            onPick={setAssetId}
          />
        ) : null}
        {desk.status === 'ready' && page === 'tesoreria' && company ? (
          <TreasuryPage company={company} companies={byScore} onPick={setCompanyId} />
        ) : null}
        {desk.status === 'ready' && page === 'boletines' && byGap[0] && byScore[0] ? (
          <Bulletins session={sessionLabel(session)} clock={clock} lead={byGap[0]} fragile={byScore[0]} />
        ) : null}
        {page === 'metodo' ? <Method /> : null}
        </div>
        <details className="notes">
          <summary>Cómo leer esto</summary>
          <p>
            El <b>gap</b> es el precio tokenizado ahora contra el cierre de las 16:00 ET. La{' '}
            <b>paridad</b> compara emisores del mismo activo contra la mediana. El{' '}
            <b>score</b> de tesorería va de 0 a 100: más alto, más frágil. Pesos: colchón 40,
            exposición 30, mNAV 20, ventas 10.
          </p>
          <p>
            Las cifras salen de <b>CoinGecko</b> en el servidor. No son consejo financiero. Si faltan
            el lunes o los trades onchain, la fila lo dice en vez de inventar el número.
          </p>
        </details>
      </main>
    </div>
  )
}

function Resumen({
  clock,
  session,
  assets,
  byGap,
  byScore,
  onAsset,
  onCompany,
}: {
  clock: string
  session: string
  assets: Asset[]
  byGap: Asset[]
  byScore: Company[]
  onAsset: (id: string) => void
  onCompany: (id: string) => void
}) {
  const widest = byGap[0]
  const fragile = byScore[0]
  if (!widest || !fragile) return null
  return (
    <>
      <PageHeader
        title="24/7 Macro"
        sub={`Wall Street cierra. Solana no. ${session} · ${clock} ET.`}
      />
      <div className="kpis">
        <Kpi
          title="Activos"
          figure={<CountFigure value={assets.length} format={(n) => String(Math.round(n))} />}
          sub="Acciones, ETFs y commodities tokenizados."
        />
        <Kpi
          title="Mayor gap"
          figure={<CountFigure value={widest.gap} format={(n) => signed(n)} />}
          delta={{ text: widest.ticker, tone: tone(widest.gap) }}
          sub={`${usd(widest.priceNow)} contra el cierre de ${usd(widest.sessionClose)}.`}
        />
        <Kpi
          title="Más frágil"
          figure={<CountFigure value={fragile.score} format={(n) => String(Math.round(n))} />}
          delta={{ text: fragile.coin }}
          sub={`${fragile.name}. 100 es el colchón más fino.`}
        />
        <Kpi
          title="Sesión"
          figure={<span className="figure text">{session}</span>}
          sub="El gap siempre se mide contra las 16:00 ET."
        />
      </div>
      <section className="panel">
        <div className="panel-head">
          <div className="panel-title">
            <h2>Qué cambió</h2>
            <p className="sub">Gaps y scores de CoinGecko, ordenados por magnitud.</p>
          </div>
        </div>
        {byGap.slice(0, 4).map((item) => (
          <details key={item.id} className={item.gap >= 0 ? 'move pos' : 'move neg'}>
            <summary>
              <span className="move-name">{item.ticker}</span>
              <span className="dir">{signed(item.gap)}</span>
              <span className="topic">{item.name}</span>
              <span className="metric">{item.kind}</span>
            </summary>
            <div className="move-body">
              <div className="move-cols">
                <p>
                  Ahora {usd(item.priceNow)}. Cierre {usd(item.sessionClose)}. Liquidez fuera de
                  horario {plain(item.liquidity * 100, 1)}% de la sesión.
                </p>
              </div>
              <div className="move-foot">
                <span className="muted">
                  {item.enough ? `Cheque del lunes ${signed(item.mondayCheck ?? 0)}` : 'No alcanza el dato'}
                </span>
                <button type="button" className="btn" onClick={() => onAsset(item.id)}>
                  Ver activo
                </button>
              </div>
            </div>
          </details>
        ))}
        {byScore.slice(0, 2).map((item) => (
          <details key={item.id} className={item.score >= 60 ? 'move neg' : 'move pos'}>
            <summary>
              <span className="move-name">{item.name}</span>
              <span className="dir">{item.score}</span>
              <span className="topic">Tesorería {item.coin}</span>
              <span className="metric">score</span>
            </summary>
            <div className="move-body">
              <p>
                Colchón {item.cushion == null ? '—' : signed(item.cushion * 100)} · sigma {plain(item.sigma ?? Number.NaN)} · mNAV{' '}
                {item.mnav == null ? '—' : `${plain(item.mnav)}×`}
              </p>
              <div className="move-foot">
                <span className="muted">{item.kind}</span>
                <button type="button" className="btn" onClick={() => onCompany(item.id)}>
                  Ver tesorería
                </button>
              </div>
            </div>
          </details>
        ))}
      </section>
    </>
  )
}

function GapPage({
  asset,
  kind,
  rows,
  onKind,
  onPick,
}: {
  asset: Asset
  kind: KindFilter
  rows: Asset[]
  onKind: (value: KindFilter) => void
  onPick: (id: string) => void
}) {
  const options = ['Todos', 'Stock', 'ETF', 'Commodity'] as const
  const body = useRef<HTMLTableSectionElement>(null)
  const detail = useRef<HTMLElement>(null)
  const parityMax = Math.max(...asset.issuers.map((issuer) => Math.abs(issuer.parity)), 0.01)
  useFilterRows(body, kind)
  useDetailEnter(detail, asset.id)
  useDrawBars(detail, asset.id)
  useEffect(() => {
    if (rows.length > 0 && !rows.some((item) => item.id === asset.id)) onPick(rows[0].id)
  }, [asset.id, onPick, rows])
  return (
    <>
      <PageHeader
        title="Fuera de horario"
        sub="Precio tokenizado contra el cierre de las 16:00 ET, paridad entre emisores y cheque del lunes."
        actions={
          <span className="segmented" role="group" aria-label="Tipo">
            {options.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={kind === option}
                onClick={() => onKind(option)}
              >
                {option === 'Todos' ? 'Todos' : option}
              </button>
            ))}
          </span>
        }
      />
      <section className="panel">
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Activo</th>
                <th>Tipo</th>
                <th className="n">Ahora</th>
                <th className="n">Cierre</th>
                <th className="n">Gap</th>
                <th className="n">Liquidez</th>
              </tr>
            </thead>
            <tbody ref={body}>
              {rows.map((item) => (
                <tr
                  key={item.id}
                  className={item.id === asset.id ? 'pick selected' : 'pick'}
                  tabIndex={0}
                  aria-selected={item.id === asset.id}
                  onClick={() => onPick(item.id)}
                  onKeyDown={(event) => pickKeys(event, () => onPick(item.id))}
                >
                  <td>
                    <b>{item.ticker}</b> <span className="muted">{item.name}</span>
                  </td>
                  <td>{item.kind}</td>
                  <td className="n">{usd(item.priceNow)}</td>
                  <td className="n">{usd(item.sessionClose)}</td>
                  <td className={item.gap >= 0 ? 'n up' : 'n down'}>{signed(item.gap)}</td>
                  <td className="n">{plain(item.liquidity * 100, 1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel" ref={detail}>
        <div className="panel-head">
          <div className="panel-title">
            <h2>
              {asset.ticker} · {asset.name}
            </h2>
            <div className="figure-row">
              <CountFigure value={asset.gap} format={(n) => signed(n)} />
              <span className={`delta ${tone(asset.gap)}`}>{usd(asset.priceNow)}</span>
            </div>
            <Sparkline asset={asset} />
            <p className="sub">
              Cierre {usd(asset.sessionClose)}.{' '}
              {asset.tradesKnown
                ? asset.tradesSession === 0
                  ? `Las últimas ${asset.tradesOff} operaciones onchain son fuera de horario; la muestra no llega a la sesión.`
                  : `Trades fuera de horario ${asset.tradesOff} contra ${asset.tradesSession} en sesión (${plain(asset.tradeRatio, 2)}×).`
                : 'Sin muestra de trades onchain.'}
            </p>
          </div>
          <div className="panel-actions">
            <button type="button" className="btn" onClick={() => assetCsv(asset)}>
              <Icon name="download" size={14} />
              CSV
            </button>
          </div>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Emisor</th>
                <th className="n">Precio</th>
                <th className="n">Paridad</th>
              </tr>
            </thead>
            <tbody>
              {asset.issuers.map((issuer) => (
                <tr key={`${issuer.name}-${issuer.price}`}>
                  <td>{issuer.name}</td>
                  <td className="n">{usd(issuer.price)}</td>
                  <td className="n">
                    <span className="pbar" aria-hidden="true">
                      <span style={{ width: `${Math.round((Math.abs(issuer.parity) / parityMax) * 100)}%` }} />
                    </span>
                    <span className={issuer.parity >= 0 ? 'up' : 'down'}>{signed(issuer.parity)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="sub">
          {asset.issuers.length < 2
            ? 'Un solo emisor: no hay rango de paridad.'
            : `Rango de paridad ${plain(asset.paritySpan)} pp.`}{' '}
          {asset.enough
            ? `Cheque del lunes ${signed(asset.mondayCheck ?? 0)}.`
            : 'No alcanza el dato para el cheque del lunes.'}
        </p>
      </section>
    </>
  )
}

function TreasuryPage({
  company,
  companies,
  onPick,
}: {
  company: Company
  companies: Company[]
  onPick: (id: string) => void
}) {
  const detail = useRef<HTMLElement>(null)
  useDetailEnter(detail, company.id)
  useDrawBars(detail, company.id)
  return (
    <>
      <PageHeader
        title="Tesorería"
        sub="Colchón, sigma, exposición, mNAV y flujo a 30 días. El score más alto es el más frágil."
      />
      <section className="panel">
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Entidad</th>
                <th>Moneda</th>
                <th className="n">Colchón</th>
                <th className="n">mNAV</th>
                <th className="n">Score</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((item) => (
                <tr
                  key={item.id}
                  className={item.id === company.id ? 'pick selected' : 'pick'}
                  tabIndex={0}
                  aria-selected={item.id === company.id}
                  onClick={() => onPick(item.id)}
                  onKeyDown={(event) => pickKeys(event, () => onPick(item.id))}
                >
                  <td>
                    <b>{item.name}</b>
                  </td>
                  <td>{item.coin}</td>
                  <td className="n">{item.cushion == null ? '—' : signed(item.cushion * 100)}</td>
                  <td className="n">{item.mnav == null ? '—' : `${plain(item.mnav)}×`}</td>
                  <td className="n">{item.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel" ref={detail}>
        <div className="panel-head">
          <div className="panel-title">
            <h2>{company.name}</h2>
            <div className="figure-row">
              <CountFigure value={company.score} format={(n) => String(Math.round(n))} />
              <ScoreRing score={company.score} />
              <span className="delta">{company.coin}</span>
            </div>
            <p className="sub">
              Entrada {usd(company.entry)} · ahora {usd(company.price)} · cripto {usdCompact(company.cryptoValue)}
              {company.entityValue == null ? '' : ` de ${usdCompact(company.entityValue)}`}.
            </p>
          </div>
          <div className="panel-actions">
            <button type="button" className="btn" onClick={() => companyCsv(company)}>
              <Icon name="download" size={14} />
              CSV
            </button>
          </div>
        </div>
        <div className="drivers">
          <div className="drv drv-head">
            <span className="lbl">Factor</span>
            <span>Peso</span>
            <span className="v">Aporte</span>
          </div>
          {scoreWeights.map((item) => (
            <div className="drv" key={item.key}>
              <span className="lbl">{WEIGHT_ES[item.key]}</span>
              <span className="pbar" aria-hidden="true">
                <span style={{ width: `${Math.round(company.drivers[item.key] * 100)}%` }} />
              </span>
              <span className="v">
                {Math.round(item.weight * 100)} · {plain(company.drivers[item.key], 2)}
              </span>
            </div>
          ))}
        </div>
        <p className="sub">
          Sigma {company.sigma == null ? '—' : plain(company.sigma)} · exposición{' '}
          {company.exposure == null ? '—' : `${plain(company.exposure * 100, 1)}%`} · mNAV{' '}
          {company.mnav == null ? '—' : `${plain(company.mnav)}×`} · flujo 30 días{' '}
          {company.flow == null ? '—' : signed(company.flow * 100)}. Comprar no baja el score.
          {!company.mnavKnown || !company.flowKnown ? ' Sin mNAV o sin flujo, esos factores quedan en cero.' : ''}
        </p>
      </section>
    </>
  )
}

const CARDS = [
  {
    id: 'open',
    title: 'Apertura 09:30 ET',
    body: 'La sesión de efectivo abre. El desk sigue anclado al cierre de las 16:00 ET para el próximo gap.',
  },
  {
    id: 'close',
    title: 'Cierre 16:00 ET',
    body: 'Sonó la campana. Los prints tokenizados en Solana siguen. El gap arranca desde este cierre.',
  },
  {
    id: 'weekend',
    title: 'Fin de semana',
    body: 'El efectivo está apagado. El precio tokenizado no. El lunes se compara contra el implícito del domingo.',
  },
] as const

function Bulletins({
  session,
  clock,
  lead,
  fragile,
}: {
  session: string
  clock: string
  lead: Asset
  fragile: Company
}) {
  return (
    <>
      <PageHeader
        title="Boletines"
        sub={`Tarjetas de apertura, cierre y fin de semana. Ahora: ${session}, ${clock} ET.`}
      />
      <div className="grid">
        {CARDS.map((card) => (
          <section className="panel" key={card.id}>
            <div className="panel-title">
              <h2>{card.title}</h2>
              <p className="sub">{card.body}</p>
            </div>
            <p className="lede">
              {lead.ticker} {signed(lead.gap)} · {fragile.name} score {fragile.score}. Dato de CoinGecko.
            </p>
            <div className="panel-actions">
              <CopyButton text={`${card.title}\n${card.body}\n${lead.ticker} ${signed(lead.gap)}`} />
              <button
                type="button"
                className="btn"
                onClick={() =>
                  void downloadCardPng(card.title, [card.body, `${lead.ticker} ${signed(lead.gap)}`], `247-${card.id}.png`)
                }
              >
                PNG
              </button>
            </div>
          </section>
        ))}
      </div>
    </>
  )
}

function Method() {
  return (
    <>
      <PageHeader
        title="Método"
        sub="Fórmulas del README sobre las respuestas de CoinGecko. La clave queda en el servidor."
      />
      <section className="panel">
        <div className="panel-title">
          <h2>Fórmulas</h2>
        </div>
        <p className="lede">Gap = (ahora − cierre 16:00 ET) / cierre.</p>
        <p className="lede">Paridad = (precio del emisor − mediana) / mediana. Un solo emisor no tiene rango.</p>
        <p className="lede">Liquidez y trades: fuera de horario / última sesión.</p>
        <p className="lede">Lunes = (apertura − implícito del finde) / implícito.</p>
        <p className="lede">Colchón = 1 − entrada / precio. Sigma = colchón / (vol 30d × √(30/365)).</p>
        <p className="lede">Exposición = valor cripto / valor de la entidad. mNAV = market cap / valor cripto.</p>
        <p className="lede">
          Score = 100 × (0,40 colchón fino + 0,30 exposición + 0,20 presión de mNAV + 0,10 ventas). Comprar
          no resta.
        </p>
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>CoinGecko</h2>
          <p className="sub">La atribución es solo CoinGecko. Esta tabla no se está consultando.</p>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Endpoint</th>
                <th>Uso</th>
              </tr>
            </thead>
            <tbody>
              {endpoints.map((row) => (
                <tr key={row.path}>
                  <td className="num">{row.path}</td>
                  <td>
                    {row.use}
                    {row.analyst ? <span className="muted"> · analyst</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>Solana</h2>
        </div>
        <p className="lede">Pools y trades onchain de cada activo tokenizado.</p>
        <p className="lede">Hash en Memo antes de la apertura del lunes, para dejar el implícito del finde.</p>
        <p className="lede">Wallet de solo lectura. Blinks para abrir el boletín sin salir del feed.</p>
      </section>
    </>
  )
}
