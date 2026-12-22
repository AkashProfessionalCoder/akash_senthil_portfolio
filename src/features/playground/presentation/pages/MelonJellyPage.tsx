import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, RotateCcw } from 'lucide-react'
import { cn } from '@core/utils/cn'

const MelonJellyCanvas = lazy(() => import('../components/MelonJellyCanvas'))

// Full-screen route for the Melon Jelly experiment. It sits outside the
// site's Shell on purpose: no navbar, grid or custom cursor, just the jelly
// on a soft studio backdrop, which is always light whatever the site theme.
export const MelonJellyPage: React.FC = () => {
  const [resetCount, setResetCount] = useState(0)
  const [pieces, setPieces] = useState(1)
  const [showHint, setShowHint] = useState(true)

  const hideHint = useCallback(() => setShowHint(false), [])

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Melon Jelly · Playground | Akash Senthil'
    return () => {
      document.title = previousTitle
    }
  }, [])

  return (
    <div
      className="fixed inset-0 overflow-hidden select-none font-sans"
      style={{ background: '#f1f0ec', color: '#23211d' }}
    >
      <Suspense
        fallback={
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-8 h-8 rounded-full border-[3px] border-[#dc2c48]/20 border-t-[#dc2c48] animate-spin" />
          </div>
        }
      >
        <MelonJellyCanvas resetCount={resetCount} onFirstInteraction={hideHint} onPiecesChange={setPieces} />
      </Suspense>

      {/* Soft studio falloff towards the corners */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ background: 'radial-gradient(ellipse at 50% 42%, transparent 52%, rgba(60, 50, 40, 0.07) 100%)' }}
      />

      <Link
        to="/#playground"
        className="absolute top-4 left-4 sm:top-6 sm:left-6 inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium backdrop-blur-md transition-colors"
        style={{ background: 'rgba(255, 255, 255, 0.6)', border: '1px solid rgba(35, 33, 29, 0.08)' }}
      >
        <ArrowLeft size={15} />
        <span>Playground</span>
      </Link>

      <div className="absolute bottom-6 sm:bottom-8 left-1/2 -translate-x-1/2 flex flex-col items-center gap-3">
        <p
          className={cn(
            'text-xs tracking-wide transition-opacity duration-700 text-center max-w-[300px] sm:max-w-none',
            showHint ? 'opacity-100' : 'opacity-0',
          )}
          style={{ color: '#8a857b' }}
          aria-hidden={!showHint}
        >
          <span className="pointer-coarse:hidden">
            Press and hold to squash · Then pull to stretch · Swipe across to cut · Right-drag to spin
          </span>
          <span className="hidden pointer-coarse:inline">
            Press and hold to squash · Then pull to stretch · Swipe across to cut · Two fingers to spin
          </span>
        </p>
        <button
          type="button"
          onClick={() => setResetCount((n) => n + 1)}
          className={cn(
            'inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium backdrop-blur-md transition-all duration-300 cursor-pointer',
            pieces > 1 ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none',
          )}
          style={{ background: '#1f3a2c', color: '#ffffff' }}
          aria-hidden={pieces <= 1}
          tabIndex={pieces > 1 ? 0 : -1}
        >
          <RotateCcw size={15} />
          <span>Put it back together</span>
        </button>
      </div>
    </div>
  )
}
