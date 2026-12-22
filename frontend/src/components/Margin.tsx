import type { Source, Unverified } from '../api'
import { Icon } from './Icon'

const HOW = { vector: 'Meaning', keyword: 'Exact match' } as const

export function Margin({ sources, unverified, done }: { sources: Source[]; unverified: Unverified[]; done: boolean }) {
  if (!sources.length) return null
  return (
    <aside aria-label="Answer sources" className="mt-5">
      <div className="mb-2.5 flex items-center gap-2 text-[10px] font-medium uppercase tracking-[.1em] text-dim">
        <Icon name="library" className="size-3" /> Source passages <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[9px]">{sources.length}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 max-sm:grid-cols-1">
        {sources.map((s, i) => <details key={`${s.document_id}-${s.page}-${i}`} className="group min-w-0 rounded-xl border border-hair bg-panel transition-colors open:border-halo">
          <summary className="flex cursor-pointer list-none items-start gap-2.5 p-3 [&::-webkit-details-marker]:hidden">
            <span className="grid size-6 shrink-0 place-items-center rounded-md bg-glow/10 font-mono text-[10px] text-glow">{String(i + 1).padStart(2, '0')}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-[11px] font-medium" title={s.filename}>{s.filename}</span>
              <span className="mt-1 flex items-center gap-1.5 text-[10px] text-dim">Page {s.page}<span aria-hidden>·</span>{s.matched.map((k) => HOW[k]).join(' + ')}</span></span>
            <Icon name="chevron" className="mt-1 size-3 text-dim transition-transform group-open:rotate-180" />
          </summary>
          <p className="mx-3 mb-3 max-h-64 overflow-y-auto border-t border-hair pt-3 text-[12px] leading-6 text-dim">{s.excerpt}</p>
        </details>)}
      </div>
      {done && unverified.map((u, i) => <div key={i} className="mt-2 rounded-xl border border-critical/25 bg-critical/5 p-3 text-xs leading-5 text-critical">
        <strong className="font-medium">Unmatched citation: {u.filename ? `${u.filename}, page ${u.page}` : `Page ${u.page}`}.</strong> This page was not among the retrieved passages. Treat the associated claim as unsupported.
      </div>)}
    </aside>
  )
}
