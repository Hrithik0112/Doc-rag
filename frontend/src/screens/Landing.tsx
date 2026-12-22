import { useEffect, useState } from 'react'
import { getOverview, type Overview } from '../api'
import { compact } from '../lib/format'
import { Icon } from '../components/Icon'
import { DotMatrix } from '../components/StatusIndicator'

export function Landing() {
  const [stats, setStats] = useState<Overview | null>(null)
  useEffect(() => { getOverview().then(setStats).catch(() => {}) }, [])

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1180px] px-8 max-sm:px-5">
        <section className="grid min-h-[540px] grid-cols-[1fr_.95fr] items-center gap-16 py-20 max-lg:grid-cols-1 max-lg:gap-12 max-sm:py-12">
          <div>
            <p className="mb-7 inline-flex items-center gap-2 rounded-full border border-hair bg-panel px-3 py-1.5 font-mono text-[10px] tracking-wide text-dim">
              <span className="size-1.5 rounded-full bg-glow" /> A little clarity, one page at a time
            </p>
            <h1 className="max-w-xl text-[clamp(2.8rem,5.2vw,4.5rem)] font-medium leading-[1.08] tracking-[-.065em]">
              Your documents.<br /><span className="text-dim">A clearer picture.</span>
            </h1>
            <p className="mt-6 max-w-[400px] text-[15px] leading-7 text-dim">
              Turn a stack of PDFs into a conversation. Ask a question, get a clear answer, and follow every source back to the page.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a href="#ask" className="press inline-flex items-center gap-5 rounded-xl bg-glow px-5 py-3.5 text-[13px] font-medium text-primary-foreground hover:opacity-90">
                Open workspace <Icon name="right" />
              </a>
              <a href="#instrumentation" className="inline-flex items-center gap-2 px-3 py-3 text-[13px] text-dim hover:text-text">Explore activity <Icon name="arrow" className="size-3.5" /></a>
            </div>
            <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-[11px] text-dim">
              {['Cited answers', 'Saved conversations', 'Your local workspace'].map((label) => <span key={label} className="inline-flex items-center gap-1.5"><Icon name="check" className="size-3 text-glow" />{label}</span>)}
            </div>
          </div>
          <div className="relative">
            <div className="pointer-events-none absolute -inset-5 -z-0 rounded-[32px] border border-dashed border-hair/70 max-sm:-inset-2" />
            <div className="surface relative overflow-hidden shadow-[0_16px_60px_-32px_#0004]">
              <div className="flex items-center justify-between border-b border-hair px-5 py-3.5">
                <span className="flex items-center gap-2 text-xs font-medium"><DotMatrix animated={false} /> The workspace, at a glance</span>
                <span className="rounded-md bg-raised px-2 py-1 font-mono text-[9px] uppercase tracking-wider text-dim">Preview</span>
              </div>
              <div className="p-5 sm:p-7">
                <div className="mb-5 flex items-center gap-3 rounded-xl border border-hair bg-void p-3">
                  <span className="grid size-9 place-items-center rounded-lg border border-hair bg-panel text-glow"><Icon name="file" /></span>
                  <span><span className="block text-xs font-medium">attention.pdf</span><span className="mt-0.5 block text-[10px] text-dim">Research paper · Example document</span></span>
                  <span className="ml-auto flex items-center gap-1 text-[10px] text-good"><Icon name="check" className="size-3" />Indexed</span>
                </div>
                <p className="ml-10 rounded-xl rounded-br-sm bg-raised px-4 py-3 text-[13px]">What is the main idea of this paper?</p>
                <div className="mt-6 flex items-center gap-2"><DotMatrix animated={false} /><span className="text-[11px] font-medium">PaperTrail</span></div>
                <p className="mt-3 text-[14px] leading-7 text-text">The paper introduces a model built around attention. It replaces recurrent layers with attention mechanisms to process sequences.<sup className="ml-1 rounded bg-glow/10 px-1 text-[10px] text-glow">1</sup></p>
                <div className="mt-5 flex items-center gap-2.5 rounded-lg border border-hair px-3 py-2.5 text-[11px] text-dim">
                  <span className="rounded bg-glow/10 px-1.5 py-0.5 font-mono text-glow">01</span>attention.pdf <span className="ml-auto">Page 1 ↗</span>
                </div>
              </div>
              <div className="border-t border-hair bg-void px-5 py-3 font-mono text-[9px] uppercase tracking-[.12em] text-faint">Example interface · Your documents appear in Ask</div>
            </div>
          </div>
        </section>

        <section className="border-t border-hair py-12">
          <div className="mb-7 flex items-end justify-between gap-5"><div><p className="eyebrow mb-2">Less searching. More understanding.</p><h2 className="text-2xl font-medium tracking-[-.04em]">From file to clarity.</h2></div><span className="hidden font-mono text-[10px] text-dim sm:block">THREE SIMPLE STEPS</span></div>
          <div className="grid grid-cols-3 gap-4 max-sm:grid-cols-1">
            {[
              { n: '01', icon: 'upload' as const, title: 'Bring your documents', text: 'Drop in a PDF. Indexing saves its progress, so you can resume if interrupted.' },
              { n: '02', icon: 'search' as const, title: 'Follow your curiosity', text: 'Get an overview or ask about a detail. Choose which documents to explore.' },
              { n: '03', icon: 'shield' as const, title: 'See the evidence', text: 'Inspect the passages behind an answer. Your conversations stay saved for later.' },
            ].map((item) => <div key={item.n} className="surface p-6">
              <div className="mb-6 flex items-center justify-between"><span className="grid size-9 place-items-center rounded-lg bg-raised text-dim"><Icon name={item.icon} /></span><span className="font-mono text-[10px] text-faint">{item.n}</span></div>
              <h3 className="text-[14px] font-medium tracking-tight">{item.title}</h3><p className="mt-2 text-[12px] leading-6 text-dim">{item.text}</p>
            </div>)}
          </div>
        </section>
        {stats && <section className="grid grid-cols-4 gap-6 border-t border-hair py-8 max-sm:grid-cols-2">
          {[
            ['Ready documents', compact(stats.documents_ready)], ['Indexed passages', compact(stats.chunks)],
            ['Questions asked', compact(stats.queries)], ['Citations checked', compact(stats.total_citations)],
          ].map(([label, value]) => <div key={label}><p className="eyebrow">{label}</p><p className="mt-2 font-mono text-2xl tracking-tight">{value}</p></div>)}
        </section>}
        <footer className="flex flex-wrap justify-between gap-3 border-t border-hair py-5 text-[10px] text-dim"><span>Made for curious minds and well-read answers.</span><span>Citation checks confirm source pages, not factual accuracy.</span></footer>
      </div>
    </div>
  )
}
