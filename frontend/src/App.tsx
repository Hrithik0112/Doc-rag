import { useEffect, useState } from 'react'
import { ErrorBoundary } from './components/ErrorBoundary'
import { DotMatrix } from './components/StatusIndicator'
import { Icon } from './components/Icon'
import { Chat } from './screens/Chat'
import { Dashboard } from './screens/Dashboard'
import { Landing } from './screens/Landing'
import { useTheme } from './lib/theme'

type Screen = 'home' | 'ask' | 'instrumentation'
const NAV: { id: Screen; label: string; href: string }[] = [
  { id: 'home', label: 'Overview', href: '#' },
  { id: 'ask', label: 'Ask', href: '#ask' },
  { id: 'instrumentation', label: 'Instrumentation', href: '#instrumentation' },
]
const read = (): Screen => {
  const h = window.location.hash.slice(1)
  return h === 'ask' || h === 'instrumentation' ? h : 'home'
}

export default function App() {
  const [screen, setScreen] = useState<Screen>(read)
  const { theme, toggle } = useTheme()
  useEffect(() => {
    const onHash = () => setScreen(read())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return (
    <div className="flex h-dvh w-full flex-col bg-void">
      <header className="flex min-h-[72px] flex-none items-center gap-6 border-b border-hair bg-panel px-6 max-sm:min-h-[112px] max-sm:flex-wrap max-sm:gap-y-2 max-sm:px-4 max-sm:py-3">
        <a href="#" className="flex shrink-0 items-center gap-3" aria-label="PaperTrail overview" onClick={() => setScreen('home')}>
          <span className="grid size-9 place-items-center rounded-[11px] border border-hair bg-void"><DotMatrix animated={false} /></span>
          <span className="text-[19px] font-semibold tracking-[-.06em]">papertrail<span className="text-glow">.</span></span>
        </a>
        <span className="hidden border-l border-hair pl-6 text-xs text-dim lg:block">A workspace for clearer answers</span>
        <nav aria-label="Main navigation" className="ml-auto flex items-center gap-1 rounded-xl border border-hair bg-void p-1 max-sm:order-3 max-sm:w-full">
          {NAV.map((n) => (
            <a key={n.id} href={n.href} aria-current={screen === n.id ? 'page' : undefined}
              onClick={() => n.id === 'home' && setScreen('home')}
              className={`rounded-lg px-3.5 py-2 text-[12px] font-medium transition-colors max-sm:flex-1 max-sm:text-center ${screen === n.id ? 'bg-panel text-text shadow-sm ring-1 ring-hair' : 'text-dim hover:text-text'}`}>
              {n.label}
            </a>
          ))}
        </nav>
        <button onClick={toggle} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          className="press grid size-9 shrink-0 place-items-center rounded-lg border border-hair text-dim hover:bg-raised hover:text-text max-sm:ml-auto">
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        {/* Retain drafts and active streams while another screen is visible. */}
        <div hidden={screen !== 'ask'} className="min-h-0 flex-1">
          <ErrorBoundary><Chat active={screen === 'ask'} /></ErrorBoundary>
        </div>
        {screen !== 'ask' && <ErrorBoundary key={screen}>{screen === 'home' ? <Landing /> : <Dashboard />}</ErrorBoundary>}
      </main>
    </div>
  )
}
