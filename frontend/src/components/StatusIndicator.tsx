import type { CSSProperties } from 'react'

export function DotMatrix({ size = 'sm', animated = true, className = '' }: {
  size?: 'sm' | 'md' | 'lg'; animated?: boolean; className?: string
}) {
  return (
    <span aria-hidden="true" className={`dot-matrix dot-matrix--${size} ${animated ? '' : 'dot-matrix--still'} ${className}`}>
      {Array.from({ length: 25 }, (_, i) => (
        <i key={i} className="dot-matrix__dot" data-lit={(i % 5 + Math.floor(i / 5)) % 3 !== 0}
          style={{ '--dot-delay': `${-(i % 5 + Math.floor(i / 5)) * 125}ms` } as CSSProperties} />
      ))}
    </span>
  )
}

export function StatusIndicator({ label, detail, className = '', size = 'sm' }: {
  label: string; detail?: string; className?: string; size?: 'sm' | 'md' | 'lg'
}) {
  return (
    <div role="status" aria-live="polite" aria-atomic="true" className={`status-indicator ${className}`}>
      <DotMatrix size={size} />
      <span className="min-w-0">
        <span className="block text-[13px] font-medium leading-5 text-text">{label}</span>
        {detail && <span className="mt-0.5 block text-xs leading-5 text-dim">{detail}</span>}
      </span>
    </div>
  )
}
