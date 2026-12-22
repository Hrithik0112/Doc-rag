import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { askQuestion, listChatHistory, listDocuments, type AnswerStage, type Doc, type Source, type Unverified } from '../api'
import { Answer } from '../components/Answer'
import { DocumentRail } from '../components/DocumentRail'
import { Margin } from '../components/Margin'
import { UploadZone } from '../components/UploadZone'
import { DotMatrix, StatusIndicator } from '../components/StatusIndicator'
import { Icon } from '../components/Icon'

type Turn = {
  id: string
  question: string
  answer: string
  sources: Source[]
  unverified: Unverified[]
  streaming: boolean
  stage?: AnswerStage
  created_at?: string
  error?: string
}

const STAGES: Record<AnswerStage, { label: string; detail: string }> = {
  searching: { label: 'Searching your documents', detail: 'Finding passages relevant to your question' },
  writing: { label: 'Writing your answer', detail: 'Using the passages found in your documents' },
  verifying: { label: 'Checking page citations', detail: 'Matching the cited pages to source passages' },
  saving: { label: 'Saving your conversation', detail: 'Keeping your answer and its sources for later' },
}

export function Chat({ active = true }: { active?: boolean }) {
  const [docs, setDocs] = useState<Doc[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [turns, setTurns] = useState<Turn[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [documentsError, setDocumentsError] = useState<string | null>(null)
  const [historyReady, setHistoryReady] = useState(false)
  const [historyBusy, setHistoryBusy] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [historyBefore, setHistoryBefore] = useState<string | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const thread = useRef<HTMLDivElement>(null)
  const prependScroll = useRef<{ height: number; top: number } | null>(null)

  const loadHistory = useCallback(async (before?: string, signal?: AbortSignal) => {
    setHistoryBusy(true)
    setHistoryError(null)
    try {
      const page = await listChatHistory(before, signal)
      if (signal?.aborted) return
      const restored: Turn[] = page.turns.map((t) => ({ ...t, error: t.error ?? undefined, streaming: false }))
      if (before && thread.current) {
        prependScroll.current = { height: thread.current.scrollHeight, top: thread.current.scrollTop }
      }
      setTurns((current) => {
        const ids = new Set(current.map((t) => t.id))
        return [...restored.filter((t) => !ids.has(t.id)), ...current]
      })
      setHistoryBefore(page.next_before)
      setHistoryReady(true)
    } catch (e) {
      if (!signal?.aborted) setHistoryError(e instanceof Error ? e.message : 'Could not load chat history')
    } finally {
      if (!signal?.aborted) setHistoryBusy(false)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadHistory(undefined, controller.signal)
    return () => controller.abort()
  }, [loadHistory])

  const refresh = useCallback(async () => {
    try {
      setDocs(await listDocuments())
      setDocumentsError(null)
    } catch (e) {
      setDocumentsError(e instanceof Error ? e.message : 'Could not load documents')
    }
  }, [])
  useEffect(() => { refresh() }, [refresh])

  // poll only while something is indexing
  const working = docs.some((d) => d.status === 'pending' || d.status === 'processing')
  useEffect(() => {
    if (!working) return
    const t = setInterval(refresh, 1500)
    return () => clearInterval(t)
  }, [working, refresh])

  useLayoutEffect(() => {
    if (!active || !thread.current) return
    const previous = prependScroll.current
    thread.current.scrollTo({ top: previous
      ? previous.top + thread.current.scrollHeight - previous.height
      : thread.current.scrollHeight })
    prependScroll.current = null
  }, [turns, active])

  const ready = docs.filter((d) => d.status === 'ready')
  const scoped = [...selected].filter((id) => ready.some((d) => d.id === id))
  const canAsk = historyReady && ready.length > 0 && draft.trim().length > 0 && !busy

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function ask() {
    if (!canAsk) return
    const question = draft.trim()
    const turnId = crypto.randomUUID()
    setDraft('')
    setBusy(true)
    setTurns((t) => [...t, { id: turnId, question, answer: '', sources: [], unverified: [], streaming: true, stage: 'searching', created_at: new Date().toISOString() }])

    const patch = (fn: (t: Turn) => Turn) =>
      setTurns((all) => all.map((t) => (t.id === turnId ? fn(t) : t)))

    try {
      await askQuestion(question, scoped.length ? scoped : null, {
        onStatus: (stage) => patch((t) => ({ ...t, stage })),
        onSources: (s) => patch((t) => ({ ...t, sources: s, stage: 'writing' })),
        onToken: (tok) => patch((t) => ({ ...t, answer: t.answer + tok, stage: 'writing' })),
        onDone: (u) => patch((t) => ({ ...t, unverified: u, streaming: false })),
        onError: (m) => patch((t) => ({ ...t, error: m, streaming: false })),
      })
    } catch (e) {
      patch((t) => ({ ...t, error: e instanceof Error ? e.message : 'Could not get an answer', streaming: false }))
    } finally {
      setBusy(false)
    }
  }

  const scopeLabel = scoped.length
    ? `${scoped.length} selected ${scoped.length === 1 ? 'document' : 'documents'}`
    : ready.length ? `All ${ready.length} ${ready.length === 1 ? 'document' : 'documents'}` : 'No documents ready'

  function suggest(question: string) {
    setDraft(question)
    composer.current?.focus()
  }

  return (
    <div className="grid h-full min-h-0 w-full grid-cols-[270px_minmax(0,1fr)] max-md:grid-cols-1 max-md:grid-rows-[auto_minmax(0,1fr)]">
      <aside aria-label="Document library" className="flex min-h-0 flex-col border-r border-hair bg-void max-md:max-h-[30vh] max-md:border-b max-md:border-r-0">
        <div className="flex items-center justify-between px-5 pb-3 pt-6 max-md:pt-4">
          <span className="eyebrow">Your library</span><span className="rounded-md border border-hair bg-panel px-1.5 py-0.5 font-mono text-[9px] text-dim">{String(docs.length).padStart(2, '0')}</span>
        </div>
        <div className="flex-1 overflow-y-auto px-4 pb-4">
          {documentsError && <div role="alert" className="mb-3 rounded-lg border border-critical/20 bg-critical/5 p-3 text-xs text-critical">
            {documentsError} <button onClick={refresh} className="underline">Retry</button>
          </div>}
          <DocumentRail docs={docs} selected={selected} onToggle={toggle} onRefresh={refresh} />
        </div>
        <UploadZone onUploaded={refresh} />
      </aside>

      <section aria-label="Document conversation" className="flex min-h-0 min-w-0 flex-col bg-panel/40">
        <header className="flex flex-none items-center justify-between gap-4 border-b border-hair px-8 py-5 max-lg:px-5">
          <div><h1 className="text-[15px] font-medium tracking-tight">Ask your documents</h1>
            <p className="mt-1.5 flex items-center gap-2 text-[11px] text-dim"><Icon name="library" className="size-3" />{scopeLabel}
              {scoped.length > 0 && <button onClick={() => setSelected(new Set())} className="ml-1 text-glow hover:underline">Search all</button>}
            </p>
          </div>
          <span className="hidden items-center gap-1.5 rounded-full border border-hair bg-panel px-2.5 py-1.5 text-[10px] text-dim sm:inline-flex"><Icon name="clock" className="size-3" />Saved history</span>
        </header>

        <div ref={thread} className="min-h-0 flex-1 overflow-y-auto px-8 py-7 max-lg:px-5">
          {historyError && <div role="alert" className="mx-auto mb-5 max-w-[800px] rounded-xl border border-critical/20 bg-critical/5 p-4 text-xs text-critical">
            {historyError}{' '}<button disabled={historyBusy} onClick={() => loadHistory(historyReady ? historyBefore ?? undefined : undefined)} className="underline">Retry</button>
          </div>}
          {historyBefore && <div className="mb-8 text-center">
            <button disabled={historyBusy} onClick={() => loadHistory(historyBefore)} className="inline-flex items-center gap-2 rounded-lg border border-hair bg-panel px-3 py-2 text-[11px] text-dim hover:text-text disabled:opacity-50">
              {historyBusy ? <DotMatrix /> : <Icon name="clock" className="size-3.5" />}{historyBusy ? 'Loading earlier messages' : 'Load older messages'}
            </button>
          </div>}
          {!historyReady ? <div className="flex min-h-60 items-center justify-center">
            {historyBusy ? <StatusIndicator size="md" label="Loading your conversations" detail="Bringing back your saved questions and sources" />
              : <p className="text-sm text-dim">Chat history is unavailable. Retry to continue.</p>}
          </div> : turns.length === 0 ? <div className="mx-auto flex min-h-full max-w-[530px] flex-col items-center justify-center py-12 text-center">
            <span className="mb-7 grid size-20 place-items-center rounded-3xl border border-hair bg-panel shadow-sm"><DotMatrix size="lg" animated={false} /></span>
            <p className="eyebrow mb-3">A space to understand</p>
            <h2 className="text-[clamp(1.8rem,3.5vw,2.6rem)] font-medium leading-tight tracking-[-.055em]">Good questions start here.</h2>
            <p className="mt-4 max-w-[380px] text-[13px] leading-6 text-dim">{ready.length
              ? 'Your documents are ready. Start with the big picture, or follow a detail that caught your eye.'
              : 'Add a PDF to your library. We’ll help you find the important parts, with sources you can check.'}</p>
            {ready.length > 0 && <div className="mt-8 flex w-full max-w-[420px] flex-col gap-2 text-left">
              {['What is this document about?', 'What are the key takeaways?', 'Which details should I pay attention to?'].map((q) => <button key={q} onClick={() => suggest(q)}
                className="group flex items-center justify-between gap-4 rounded-xl border border-hair bg-panel px-4 py-3 text-[12px] text-dim transition-colors hover:border-halo hover:text-text">{q}<Icon name="arrow" className="size-3.5 text-faint group-hover:text-glow" /></button>)}
            </div>}
          </div> : turns.map((t) => <article key={t.id} className="mx-auto mb-10 max-w-[800px] last:mb-3">
            <div className="mb-6 flex flex-col items-end">
              <div className="mb-2 flex items-center gap-2 px-1 text-[10px] text-dim"><span>You</span>{t.created_at && <time dateTime={t.created_at}>{new Date(t.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>}</div>
              <h2 className="max-w-[90%] rounded-2xl rounded-br-sm border border-hair bg-raised/70 px-4 py-3 text-[14px] font-normal leading-6 text-text">{t.question}</h2>
            </div>
            <div className="mb-3 flex items-center gap-2.5"><span className="grid size-7 place-items-center rounded-lg border border-hair bg-panel"><DotMatrix animated={false} /></span>
              <span className="text-[11px] font-medium">PaperTrail</span>
              {!t.streaming && !t.error && t.sources.length > 0 && <span className={`ml-auto inline-flex items-center gap-1 text-[10px] ${t.unverified.length ? 'text-warning' : 'text-good'}`}><Icon name={t.unverified.length ? 'shield' : 'check'} className="size-3" />{t.unverified.length ? 'Review citations' : 'Source pages matched'}</span>}
            </div>
            {t.streaming && <div className="mb-4 rounded-xl border border-hair bg-panel px-4 py-3"><StatusIndicator {...STAGES[t.stage ?? 'searching']} /></div>}
            {(!t.error || t.answer) && <Answer text={t.answer} sources={t.sources} streaming={t.streaming} />}
            {t.error && <p role="alert" className="mt-3 rounded-xl border border-critical/25 bg-critical/5 p-4 text-[13px] leading-6 text-critical">{t.error}</p>}
            <Margin sources={t.sources} unverified={t.unverified} done={!t.streaming} />
          </article>)}
        </div>

        <div className="flex-none px-8 pb-5 pt-2 max-lg:px-5">
          <div className="composer mx-auto max-w-[800px] rounded-2xl border border-hair bg-panel p-3">
            <textarea ref={composer} rows={2} aria-label="Ask a question about your documents" aria-describedby="composer-hint"
              value={draft} placeholder={ready.length ? 'Where would you like to start?' : 'Add a PDF to get started…'} disabled={ready.length === 0}
              onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask() } }}
              className="block max-h-36 min-h-[52px] w-full resize-none bg-transparent px-1 py-1 text-[14px] leading-6 text-text placeholder:text-faint focus:outline-none" />
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-1.5 rounded-md bg-void px-2 py-1.5 text-[10px] text-dim"><Icon name="file" className="size-3" /><span className="truncate">{scopeLabel}</span></span>
              <div className="flex shrink-0 items-center gap-3"><span className="hidden text-[10px] text-faint sm:inline">↵ Send</span>
                <button onClick={() => void ask()} disabled={!canAsk} aria-label={busy ? 'Answering your question' : 'Send question'}
                  className="press grid size-9 place-items-center rounded-xl bg-glow text-primary-foreground hover:opacity-90 disabled:bg-raised disabled:text-faint">
                  {busy ? <DotMatrix className="!text-current" /> : <Icon name="up" className="size-[18px]" />}
                </button>
              </div>
            </div>
          </div>
          <div id="composer-hint" className="mx-auto mt-3 flex max-w-[800px] justify-center text-[10px] text-faint">
            {working ? <StatusIndicator label="Indexing your documents" detail="You can ask about documents that are ready" /> : 'Conversations are saved. Always check the source passages.'}
          </div>
        </div>
      </section>
    </div>
  )
}
