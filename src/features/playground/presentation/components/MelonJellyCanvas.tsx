import { useEffect, useRef, useState } from 'react'
import { Focus, ZoomIn, ZoomOut } from 'lucide-react'
import { createMelonJellyScene, type MelonJellyScene } from '../three/melonJellyScene'

interface MelonJellyCanvasProps {
  /** Bump this number to put the jelly back together. */
  resetCount: number
  onFirstInteraction: () => void
  onPiecesChange: (count: number) => void
}

const supportsWebGL = () => {
  try {
    const canvas = document.createElement('canvas')
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'))
  } catch {
    return false
  }
}

// Loaded lazily (see MelonJellyPage), so three.js stays out of the main
// bundle and is only fetched by people who open the experiment. Never
// rendered during prerendering: the server outputs the Suspense fallback.
export default function MelonJellyCanvas({ resetCount, onFirstInteraction, onPiecesChange }: MelonJellyCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const sceneRef = useRef<MelonJellyScene | null>(null)
  const callbacksRef = useRef({ onFirstInteraction, onPiecesChange })
  const lastResetRef = useRef(resetCount)
  const [failed, setFailed] = useState(() => !supportsWebGL())

  useEffect(() => {
    callbacksRef.current = { onFirstInteraction, onPiecesChange }
  }, [onFirstInteraction, onPiecesChange])

  useEffect(() => {
    const container = containerRef.current
    if (!container || failed) return
    let scene: MelonJellyScene | null = null
    try {
      scene = createMelonJellyScene(container, {
        onFirstInteraction: () => callbacksRef.current.onFirstInteraction(),
        onPiecesChange: (count) => callbacksRef.current.onPiecesChange(count),
        reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      })
    } catch {
      Promise.resolve().then(() => setFailed(true))
      return
    }
    if (!scene) return
    const created = scene
    sceneRef.current = created
    return () => {
      created.dispose()
      sceneRef.current = null
    }
  }, [failed])

  useEffect(() => {
    if (resetCount === lastResetRef.current) return
    lastResetRef.current = resetCount
    sceneRef.current?.reset()
  }, [resetCount])

  if (failed) {
    return (
      <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm" style={{ color: '#6b675f' }}>
        This experiment needs WebGL, which this browser doesn't have turned on.
      </div>
    )
  }

  const controls = [
    { label: 'Zoom in', icon: ZoomIn, onClick: () => sceneRef.current?.zoomBy(1 / 1.25) },
    { label: 'Zoom out', icon: ZoomOut, onClick: () => sceneRef.current?.zoomBy(1.25) },
    { label: 'Reset view', icon: Focus, onClick: () => sceneRef.current?.resetView() },
  ]

  return (
    <>
      <div ref={containerRef} className="absolute inset-0" />
      {/* Zoom and view buttons for mouse and trackpad users; on touch
          screens a pinch does the same. */}
      <div className="absolute right-4 top-1/2 -translate-y-1/2 sm:right-6 hidden pointer-fine:flex flex-col gap-2">
        {controls.map(({ label, icon: Icon, onClick }) => (
          <button
            key={label}
            type="button"
            onClick={onClick}
            aria-label={label}
            title={label}
            className="w-10 h-10 inline-flex items-center justify-center rounded-full backdrop-blur-md transition-colors cursor-pointer hover:bg-white"
            style={{ background: 'rgba(255, 255, 255, 0.6)', border: '1px solid rgba(35, 33, 29, 0.08)', color: '#23211d' }}
          >
            <Icon size={17} />
          </button>
        ))}
      </div>
    </>
  )
}
