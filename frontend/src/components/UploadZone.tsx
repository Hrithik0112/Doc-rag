import { useRef, useState } from 'react'
import { uploadDocument } from '../api'
import { Icon } from './Icon'
import { StatusIndicator } from './StatusIndicator'

export function UploadZone({ onUploaded }: { onUploaded: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function send(files: FileList | null) {
    const file = files?.[0]
    if (!file || busy) return
    setBusy(true)
    setError(null)
    try {
      await uploadDocument(file)
      onUploaded()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="flex-none border-t border-hair p-4" onDragOver={(e) => { if (busy) e.preventDefault() }} onDrop={(e) => { if (busy) e.preventDefault() }}>
      {busy ? <div className="rounded-xl border border-hair bg-panel p-4">
        <StatusIndicator label="Uploading and reading" detail="Preparing your PDF for indexing" />
      </div> : <button type="button" disabled={busy}
        className={`press flex w-full items-center gap-3 rounded-xl border border-dashed px-4 py-4 text-left transition-colors ${over ? 'border-glow bg-glow/10' : 'border-halo/60 bg-panel hover:border-glow hover:bg-glow/5'}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void send(e.dataTransfer.files) }}>
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-hair bg-void text-dim"><Icon name="upload" /></span>
        <span><strong className="block text-[13px] font-medium">Add a document</strong>
          <span className="mt-1 block text-[11px] text-dim">Drop a PDF · Up to 25 MB</span></span>
        <Icon name="plus" className="ml-auto size-3.5 text-dim" />
      </button>}
      {error && <p role="alert" className="mt-2 text-xs text-critical">{error}</p>}
      <input ref={input} aria-label="Choose a PDF to upload" type="file" accept="application/pdf" hidden onChange={(e) => void send(e.target.files)} />
    </div>
  )
}
