import React, { lazy, Suspense, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

const GestureArena = lazy(() => import('../components/GestureArena'))

// Full-screen route for the Gesture Arena. Like the other experiments it sits
// outside the site's Shell, and it is always dark, whatever the theme.
export const GestureArenaPage: React.FC = () => {
  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Gesture Arena · Playground | Akash Senthil'
    // html and body set overflow-x: hidden, which makes body a scroll
    // container that never scrolls, so position: sticky never sticks. clip
    // hides sideways overflow the same way without that side effect.
    const html = document.documentElement
    const body = document.body
    const previousOverflow = [html.style.overflowX, body.style.overflowX]
    html.style.overflowX = 'clip'
    body.style.overflowX = 'clip'
    return () => {
      document.title = previousTitle
      html.style.overflowX = previousOverflow[0]
      body.style.overflowX = previousOverflow[1]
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

        <header className="mt-5 mb-6 sm:mt-8 sm:mb-8 max-w-2xl">
          <p className="text-xs font-mono font-bold tracking-widest text-accent-emerald uppercase">// PLAYGROUND</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold font-display mt-2">Gesture Arena</h1>
          <p className="text-text-dim mt-3">
            A single touch could be a tap, a double tap, a long press, a swipe or the start of a pinch. Flutter settles it
            with a tiny contest called the gesture arena. Touch the phone and watch who wins, and why.
          </p>
        </header>

        <Suspense
          fallback={
            <div className="flex items-center justify-center py-32">
              <div className="w-8 h-8 rounded-full border-[3px] border-accent-emerald/20 border-t-accent-emerald animate-spin" />
            </div>
          }
        >
          <GestureArena />
        </Suspense>
      </div>
    </div>
  )
}
