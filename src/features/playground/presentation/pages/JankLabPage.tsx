import React, { lazy, Suspense, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

const JankLab = lazy(() => import('../components/JankLab'))

// Full-screen route for the Jank Lab. Like Melon Jelly it sits outside the
// site's Shell, and it is always dark, like a profiler, whatever the theme.
export const JankLabPage: React.FC = () => {
  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Jank Lab · Playground | Akash Senthil'
    // Lets the live panel stick while the page scrolls (see index.css).
    document.documentElement.classList.add('jank-lab-page')
    return () => {
      document.title = previousTitle
      document.documentElement.classList.remove('jank-lab-page')
    }
  }, [])

  return (
    <div data-theme="dark" className="min-h-dvh bg-bg-primary text-white font-sans">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 pt-4 sm:pt-6 pb-12">
        <Link
          to="/#playground"
          className="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium border border-border-glow bg-white/5 hover:bg-white/10 transition-colors"
        >
          <ArrowLeft size={15} />
          <span>Playground</span>
        </Link>

        <header className="mt-6 mb-6 sm:mt-8 sm:mb-8 max-w-2xl">
          <p className="text-xs font-mono font-bold tracking-widest text-accent-emerald uppercase">// PLAYGROUND</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold font-display mt-2">Jank Lab</h1>
          <p className="text-text-dim mt-3">
            Every frame has a time budget. Add work to each one and watch the scroll stutter, then move the work off
            the UI thread and see it smooth out.
          </p>
        </header>

        <Suspense
          fallback={
            <div className="flex items-center justify-center py-32">
              <div className="w-8 h-8 rounded-full border-[3px] border-accent-emerald/20 border-t-accent-emerald animate-spin" />
            </div>
          }
        >
          <JankLab />
        </Suspense>
      </div>
    </div>
  )
}
