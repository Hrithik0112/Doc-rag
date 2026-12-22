import type { CSSProperties } from 'react'

const paths = {
  arrow: 'M7 17 17 7M7 7h10v10',
  up: 'M12 19V5m-6 6 6-6 6 6',
  right: 'M5 12h14m-6-6 6 6-6 6',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm0 0v6h6M8 13h8m-8 4h5',
  plus: 'M12 5v14M5 12h14',
  check: 'm5 12 4 4L19 6',
  search: 'm21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  grid: 'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  clock: 'M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  close: 'm6 6 12 12M6 18 18 6',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4',
  chevron: 'm6 9 6 6 6-6',
  shield: 'm12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6zm-4 9 3 3 5-5',
  library: 'M4 4v16M8 4v16m4-16v16m4-15 5 14',
  chart: 'M4 4v16h16M8 15v-4m5 4V7m5 8V9',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5m-3 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  moon: 'M20.5 13.5A8.5 8.5 0 0 1 10.5 3a8.5 8.5 0 1 0 10 10.5',
} as const

export function Icon({ name, className = '', style }: {
  name: keyof typeof paths; className?: string; style?: CSSProperties
}) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" className={`size-4 shrink-0 ${className}`} style={style} aria-hidden="true">
    <path d={paths[name]} />
  </svg>
}
