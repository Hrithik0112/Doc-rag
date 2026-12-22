import { useState } from 'react'
import { deleteDocument, resumeDocument, type Doc } from '../api'
import { Icon } from './Icon'
import { StatusIndicator } from './StatusIndicator'

export function DocumentRail({ docs, selected, onToggle, onRefresh }: {
  docs: Doc[]; selected: Set<string>; onToggle: (id: string) => void; onRefresh: () => void
}) {
  const [action, setAction] = useState<{ id: string; name: 'resume' | 'remove' } | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function act(id: string, name: 'resume' | 'remove') {
    if (action) return
    setAction({ id, name })
    setError(null)
    try {
      await (name === 'resume' ? resumeDocument(id) : deleteDocument(id))
      onRefresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Document action failed')
    } finally { setAction(null) }
  }

  if (!docs.length) return (
    <div className="rounded-xl border border-dashed border-hair px-5 py-8 text-center">
      <Icon name="file" className="mx-auto mb-3 size-6 text-dim" />
      <p className="text-[13px] font-medium">A little empty here</p>
      <p className="mt-2 text-xs leading-5 text-dim">Add your first PDF to start exploring.</p>
    </div>
  )

  return <div className="space-y-2.5">
    {error && <p role="alert" className="px-1 text-xs text-critical">{error}</p>}
    {docs.map((d) => {
      const working = d.status === 'pending' || d.status === 'processing'
      const on = selected.has(d.id)
      const pct = d.n_chunks ? Math.round(d.n_embedded / d.n_chunks * 100) : 0
      return <div key={d.id} className={`rounded-xl border p-3.5 transition-colors ${on ? 'border-glow/40 bg-glow/[.06]' : 'border-hair bg-panel'}`}>
        <button type="button" disabled={d.status !== 'ready'} aria-pressed={on} onClick={() => onToggle(d.id)}
          className="flex w-full items-start gap-3 text-left disabled:cursor-default" title={d.filename}>
          <span className={`grid h-10 w-9 shrink-0 place-items-center rounded-lg border ${on ? 'border-glow/20 bg-glow/10 text-glow' : 'border-hair bg-void text-dim'}`}><Icon name="file" className="size-4" /></span>
          <span className="min-w-0 flex-1"><span className="block truncate text-[12px] font-medium leading-5">{d.filename}</span>
            <span className="mt-0.5 block text-[10px] text-dim">PDF · {d.n_pages} {d.n_pages === 1 ? 'page' : 'pages'}</span></span>
          {on && <Icon name="check" className="mt-0.5 size-3.5 text-glow" />}
        </button>
        <div className="mt-3">
          {action?.id === d.id ? <StatusIndicator label={action.name === 'resume' ? 'Resuming indexing' : 'Removing document'} />
            : working ? <StatusIndicator label={d.status === 'pending' ? 'Waiting to index' : 'Indexing document'} detail={`${d.n_embedded} of ${d.n_chunks} passages indexed`} />
            : <span className={`inline-flex items-center gap-1.5 text-[11px] ${d.status === 'failed' ? 'text-critical' : 'text-good'}`}>
              <Icon name={d.status === 'failed' ? 'close' : 'check'} className="size-3" />
              {d.status === 'failed' ? 'Indexing stopped' : 'Ready to explore'}
            </span>}
        </div>
        {working && <div role="progressbar" aria-label={`Indexing ${d.filename}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
          className="mt-3 h-1 overflow-hidden rounded-full bg-raised"><div className="h-full w-full origin-left rounded-full bg-glow transition-transform duration-300" style={{ transform: `scaleX(${pct / 100})` }} /></div>}
        {d.status === 'failed' && <p className="mt-2 text-[11px] leading-5 text-critical">{d.error}</p>}
        <div className="mt-3 flex items-center justify-between border-t border-hair/70 pt-2.5">
          <span className="font-mono text-[9px] uppercase tracking-wider text-faint">{d.n_chunks} passages</span>
          <div className="flex gap-3">
            {d.status === 'failed' && <button type="button" disabled={!!action} onClick={() => void act(d.id, 'resume')} className="text-[11px] font-medium text-glow hover:underline">Resume</button>}
            <button type="button" disabled={!!action} onClick={() => void act(d.id, 'remove')} aria-label={`Remove ${d.filename}`} className="text-[11px] text-dim hover:text-critical">Remove</button>
          </div>
        </div>
      </div>
    })}
  </div>
}
