import type { ReactNode } from 'react'

export function PageHeader({ title, sub, actions }: { title: string; sub: string; actions?: ReactNode }) {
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
