import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { BatteryFull, Check, Copy, Heart, Link2, Play, Share2, Signal, Wifi, Download } from 'lucide-react'
import { cn } from '@core/utils/cn'
import type { RecognizerId } from '../gestureArena/arena'
import { kDoubleTapTimeout, kLongPressTimeout, kPanSlop, kTouchSlop, type PointerKind } from '../gestureArena/constants'
import { dartSnippet } from '../gestureArena/dartSnippet'
import {
  GestureArenaEngine,
  RECOGNIZER_ORDER,
  type ArenaSnapshot,
  type LogTone,
  type RecognizerStatus,
  type SlopMode,
} from '../gestureArena/engine'
import { recognizerFlutterNames, recognizerLabels, type GestureEffect, type Scheduler } from '../gestureArena/recognizers'
import { scenarioLength, scenarios, type Scenario } from '../gestureArena/scenarios'

// Pointer ids for the mirrored second finger (Alt or Shift + drag with a mouse).
const MIRROR_OFFSET = 10_000

const recognizerColors: Record<RecognizerId, string> = {
  tap: '#38bdf8',
  doubleTap: '#f472b6',
  longPress: '#fbbf24',
  horizontalDrag: '#a78bfa',
  scale: '#34d399',
}

const statusLabels: Record<RecognizerStatus, string> = {
  off: 'Off',
  idle: 'Ready',
  listening: 'In the arena',
  waiting: 'Waiting',
  won: 'Won',
  out: 'Out',
}

const statusClasses: Record<RecognizerStatus, string> = {
  off: 'border-border-subtle text-text-dim/60',
  idle: 'border-border-glow text-text-dim',
  listening: 'border-[#38bdf8]/50 text-[#7dd3fc] bg-[#38bdf8]/10',
  waiting: 'border-[#fbbf24]/50 text-[#fcd34d] bg-[#fbbf24]/10',
  won: 'border-[#34d399]/60 text-[#6ee7b7] bg-[#34d399]/15',
  out: 'border-[#f87171]/40 text-[#fca5a5] bg-[#f87171]/10',
}

const toneColors: Record<LogTone, string> = {
  pointer: '#e2e8f0',
  join: '#38bdf8',
  out: '#f87171',
  claim: '#34d399',
  win: '#34d399',
  hold: '#fbbf24',
  fire: '#c084fc',
  info: '#64748b',
}

const SLOP_MODES: { mode: SlopMode; label: string }[] = [
  { mode: 'auto', label: 'Auto' },
  { mode: 'touch', label: 'Finger · 18 px' },
  { mode: 'mouse', label: 'Mouse · 1 px' },
]

interface Photo {
  title: string
  sky: [string, string]
  sun: string
  hills: [string, string]
}

const photos: Photo[] = [
  { title: 'Golden hour', sky: ['#fbbf77', '#f472b6'], sun: '#fff7d6', hills: ['#7c3aed', '#4c1d95'] },
  { title: 'Blue lagoon', sky: ['#7dd3fc', '#2563eb'], sun: '#f0f9ff', hills: ['#0f766e', '#134e4a'] },
  { title: 'Paddy fields', sky: ['#fde68a', '#86efac'], sun: '#fffbeb', hills: ['#16a34a', '#14532d'] },
]

const readReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

const browserScheduler: Scheduler = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (handle) => window.clearTimeout(handle as number),
}

const kindOf = (pointerType: string): PointerKind =>
  pointerType === 'mouse' ? 'mouse' : pointerType === 'pen' ? 'pen' : 'touch'

// ---------------------------------------------------------------------------

const PhotoArt: React.FC<{ photo: Photo }> = ({ photo }) => {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 400 500" className="block w-full h-full" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={photo.sky[0]} />
          <stop offset="1" stopColor={photo.sky[1]} />
        </linearGradient>
      </defs>
      <rect width="400" height="500" fill={`url(#sky${id})`} />
      <circle cx="270" cy="190" r="62" fill={photo.sun} opacity="0.9" />
      <path d="M0 330 C 90 260 170 300 240 270 S 360 250 400 280 V500 H0 Z" fill={photo.hills[0]} opacity="0.85" />
      <path d="M0 400 C 120 340 220 400 300 360 S 380 350 400 370 V500 H0 Z" fill={photo.hills[1]} />
    </svg>
  )
}

interface Burst {
  id: number
  x: number
  y: number
}

// The phone, drawn with container query units so it scales with its column.
const Phone: React.FC<{
  surfaceRef: React.RefObject<HTMLDivElement | null>
  cardRef: React.RefObject<HTMLDivElement | null>
  snap: ArenaSnapshot
  photo: Photo
  likes: number
  liked: boolean
  ripples: Burst[]
  hearts: Burst[]
  menu: Burst | null
  showHint: boolean
  handlers: {
    onPointerDown: React.PointerEventHandler<HTMLDivElement>
    onPointerMove: React.PointerEventHandler<HTMLDivElement>
    onPointerUp: React.PointerEventHandler<HTMLDivElement>
    onPointerCancel: React.PointerEventHandler<HTMLDivElement>
    onLostPointerCapture: React.PointerEventHandler<HTMLDivElement>
  }
}> = ({ surfaceRef, cardRef, snap, photo, likes, liked, ripples, hearts, menu, showHint, handlers }) => (
  <div className="@container w-full">
    <div
      className="relative w-full aspect-[9/16] lg:aspect-[9/18] bg-[#16171d] shadow-2xl shadow-black/60 border border-white/10"
      style={{ borderRadius: '13cqw', padding: '2.6cqw' }}
    >
      <div
        className="relative h-full w-full overflow-hidden flex flex-col bg-[#f6f5f2] text-[#1c1b1f]"
        style={{ borderRadius: '10.6cqw' }}
      >
        {/* Status bar */}
        <div
          className="relative flex items-center justify-between font-medium flex-shrink-0"
          style={{ height: '9cqw', padding: '0 6cqw', fontSize: '3.6cqw' }}
        >
          <span>9:41</span>
          <span
            aria-hidden="true"
            className="absolute left-1/2 -translate-x-1/2 rounded-full bg-[#16171d]"
            style={{ width: '3.6cqw', height: '3.6cqw', top: '2.6cqw' }}
          />
          <span className="flex items-center" style={{ gap: '1.2cqw' }}>
            <Signal style={{ width: '3.6cqw', height: '3.6cqw' }} />
            <Wifi style={{ width: '3.6cqw', height: '3.6cqw' }} />
            <BatteryFull style={{ width: '4.4cqw', height: '4.4cqw' }} />
          </span>
        </div>
        {/* App bar */}
        <div className="flex items-center flex-shrink-0" style={{ height: '11cqw', padding: '0 5.5cqw' }}>
          <span className="font-semibold" style={{ fontSize: '5.6cqw' }}>
            Photos
          </span>
        </div>

        {/* Gesture surface: everything below the app bar */}
        <div
          ref={surfaceRef}
          {...handlers}
          onContextMenu={(e) => e.preventDefault()}
          className="relative flex-1 touch-none select-none overflow-hidden cursor-pointer [-webkit-touch-callout:none]"
          role="region"
          aria-label="Photo you can tap, double tap, hold, swipe or pinch. The Watch it buttons below replay each gesture."
        >
          <div className="absolute inset-0 flex items-start justify-center" style={{ padding: '3cqw 6cqw' }}>
            <div
              ref={cardRef}
              className="relative w-full overflow-hidden bg-white shadow-lg will-change-transform"
              style={{ borderRadius: '5cqw' }}
            >
              <div className="relative w-full aspect-[4/5]">
                <PhotoArt photo={photo} />
              </div>
              <div className="flex items-center justify-between" style={{ padding: '3cqw 4cqw' }}>
                <span className="font-semibold truncate" style={{ fontSize: '4.2cqw' }}>
                  {photo.title}
                </span>
                <span className="flex items-center text-[#625f68]" style={{ gap: '1.4cqw', fontSize: '3.6cqw' }}>
                  <Heart
                    style={{ width: '4.4cqw', height: '4.4cqw' }}
                    className={cn(liked && 'fill-[#ef4444] text-[#ef4444]')}
                  />
                  {likes}
                </span>
              </div>
            </div>
          </div>

          {/* What fired: ripples, hearts and the long press menu */}
          <div className="pointer-events-none absolute inset-0">
            <AnimatePresence>
              {ripples.map((r) => (
                <motion.span
                  key={r.id}
                  className="absolute rounded-full bg-white/70"
                  style={{ left: r.x - 30, top: r.y - 30, width: 60, height: 60 }}
                  initial={{ scale: 0.2, opacity: 0.8 }}
                  animate={{ scale: 1.6, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.5, ease: 'easeOut' }}
                />
              ))}
              {hearts.map((h) => (
                <motion.span
                  key={h.id}
                  className="absolute"
                  style={{ left: h.x - 40, top: h.y - 40 }}
                  initial={{ scale: 0.3, opacity: 0 }}
                  animate={{ scale: [0.3, 1.25, 1], opacity: [0, 1, 1] }}
                  exit={{ scale: 1.4, opacity: 0, y: -30 }}
                  transition={{ duration: 0.45 }}
                >
                  <Heart size={80} className="fill-[#ef4444] text-[#ef4444] drop-shadow-lg" />
                </motion.span>
              ))}
            </AnimatePresence>
            <AnimatePresence>
              {menu && (
                <motion.div
                  key={menu.id}
                  className="absolute left-[6cqw] right-[6cqw] bottom-[4cqw] rounded-2xl bg-white/95 shadow-xl border border-black/5 overflow-hidden"
                  initial={{ y: 40, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  exit={{ y: 40, opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  style={{ fontSize: '3.8cqw' }}
                >
                  {[
                    { icon: Share2, label: 'Share' },
                    { icon: Download, label: 'Save to device' },
                    { icon: Link2, label: 'Copy link' },
                  ].map(({ icon: Icon, label }) => (
                    <div key={label} className="flex items-center border-b border-black/5 last:border-0" style={{ gap: '3cqw', padding: '3cqw 4cqw' }}>
                      <Icon style={{ width: '4.4cqw', height: '4.4cqw' }} />
                      {label}
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* The fingers and the tap slop circle */}
          <div className="pointer-events-none absolute inset-0" aria-hidden="true">
            {snap.ring && (
              <span
                className={cn(
                  'absolute rounded-full border-2 border-dashed transition-colors',
                  snap.ring.crossed ? 'border-[#ef4444]/80' : 'border-[#10b981]/80',
                )}
                style={{
                  left: snap.ring.x - snap.ring.r,
                  top: snap.ring.y - snap.ring.r,
                  width: snap.ring.r * 2,
                  height: snap.ring.r * 2,
                }}
              />
            )}
            {snap.pointers.map((p) => (
              <span
                key={p.id}
                className={cn(
                  'absolute h-9 w-9 -ml-[18px] -mt-[18px] rounded-full border-2 shadow-md',
                  p.synthetic ? 'border-dashed border-[#1c1b1f]/50 bg-[#1c1b1f]/15' : 'border-white bg-[#1c1b1f]/25',
                )}
                style={{ left: p.x, top: p.y }}
              />
            ))}
          </div>

          <p
            className={cn(
              'pointer-events-none absolute inset-x-0 bottom-[3cqw] text-center text-[#79747e] transition-opacity duration-500',
              showHint ? 'opacity-100' : 'opacity-0',
            )}
            style={{ fontSize: '3.3cqw' }}
            aria-hidden="true"
          >
            Tap · Double tap · Hold · Swipe · Pinch
          </p>
        </div>

        {/* Gesture bar */}
        <div className="flex-shrink-0 flex items-center justify-center" style={{ height: '6cqw' }}>
          <span className="rounded-full bg-[#1c1b1f]/80" style={{ width: '30cqw', height: '1.1cqw' }} />
        </div>
      </div>
    </div>
  </div>
)

// ---------------------------------------------------------------------------

const Switch: React.FC<{ id: string; checked: boolean; label: string; onChange: (on: boolean) => void }> = ({
  id,
  checked,
  label,
  onChange,
}) => (
  <button
    id={id}
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    className={cn(
      'relative h-6 w-10 flex-shrink-0 rounded-full border transition-colors cursor-pointer',
      checked ? 'bg-accent-emerald border-accent-emerald' : 'bg-white/10 border-border-glow',
    )}
  >
    <span
      className={cn(
        'absolute top-0.5 left-0.5 h-[18px] w-[18px] rounded-full bg-white shadow transition-transform',
        checked && 'translate-x-4',
      )}
    />
  </button>
)

const Card: React.FC<{ title: string; aside?: React.ReactNode; className?: string; children: React.ReactNode }> = ({
  title,
  aside,
  className,
  children,
}) => (
  <section className={cn('rounded-xl border border-border-subtle bg-bg-card p-4', className)}>
    <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
      <h2 className="text-sm font-medium text-white">{title}</h2>
      {aside}
    </div>
    {children}
  </section>
)

// Loaded lazily from GestureArenaPage, so prerendering only outputs the
// fallback and none of this touches window on the server.
export default function GestureArena() {
  const surfaceRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const logRef = useRef<HTMLOListElement>(null)
  const rafRef = useRef<number | null>(null)
  const mirrored = useRef(new Set<number>())
  const playTimers = useRef<number[]>([])
  const burstId = useRef(0)
  const reducedMotion = useRef(readReducedMotion())

  const [engine] = useState(() => new GestureArenaEngine({ scheduler: browserScheduler }))
  const [snap, setSnap] = useState<ArenaSnapshot>(() => engine.snapshot())
  const [enabled, setEnabled] = useState<RecognizerId[]>(RECOGNIZER_ORDER)
  const [slopMode, setSlopMode] = useState<SlopMode>('auto')
  const [playing, setPlaying] = useState<string | null>(null)
  const [lesson, setLesson] = useState<Scenario | null>(null)
  const [photoIndex, setPhotoIndex] = useState(0)
  const [likes, setLikes] = useState(128)
  const [liked, setLiked] = useState(false)
  const [ripples, setRipples] = useState<Burst[]>([])
  const [hearts, setHearts] = useState<Burst[]>([])
  const [menu, setMenu] = useState<Burst | null>(null)
  const [touched, setTouched] = useState(false)
  const [copied, setCopied] = useState(false)

  const addBurst = (setter: React.Dispatch<React.SetStateAction<Burst[]>>, x: number, y: number, life: number) => {
    const burst = { id: ++burstId.current, x, y }
    setter((list) => [...list, burst])
    window.setTimeout(() => setter((list) => list.filter((b) => b.id !== burst.id)), life)
  }

  const setCard = (transform: string, transition = 'none') => {
    const card = cardRef.current
    if (!card) return
    card.style.transition = reducedMotion.current ? 'none' : transition
    card.style.transform = transform
  }

  // Draw the latest snapshot on the next frame, and keep drawing while a
  // gesture is live so the timer bars move. Then, what each
  // GestureDetector-style callback does to the phone.
  useEffect(() => {
    const scheduleRender = () => {
      if (rafRef.current !== null) return
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null
        setSnap(engine.snapshot())
        if (engine.isActive()) scheduleRender()
      })
    }
    const onEffect = (effect: GestureEffect) => {
      const surface = surfaceRef.current
      const width = surface?.clientWidth ?? 300
      switch (effect.type) {
        case 'tap':
          addBurst(setRipples, effect.x, effect.y, 600)
          break
        case 'doubleTap':
          addBurst(setHearts, effect.x, effect.y, 800)
          setLiked(true)
          setLikes((n) => n + 1)
          break
        case 'longPress':
          setMenu({ id: ++burstId.current, x: effect.x, y: effect.y })
          break
        case 'dragStart':
        case 'scaleStart':
          setCard('none')
          break
        case 'dragUpdate':
          setCard(`translateX(${effect.dx}px) rotate(${effect.dx * 0.04}deg)`)
          break
        case 'dragEnd': {
          const flung = Math.abs(effect.dx) > width * 0.33 || Math.abs(effect.velocityX) > 700
          if (!flung) {
            setCard('none', 'transform 320ms cubic-bezier(0.2, 1.4, 0.4, 1)')
            break
          }
          const dir = Math.sign(effect.dx || effect.velocityX) || 1
          setCard(`translateX(${dir * width * 1.3}px) rotate(${dir * 12}deg)`, 'transform 200ms ease-in')
          window.setTimeout(
            () => {
              setPhotoIndex((i) => (i + 1) % photos.length)
              setLiked(false)
              setCard(`translateX(${-dir * width * 1.3}px)`)
              requestAnimationFrame(() => requestAnimationFrame(() => setCard('none', 'transform 280ms ease-out')))
            },
            reducedMotion.current ? 0 : 200,
          )
          break
        }
        case 'scaleUpdate': {
          const scale = Math.min(3, Math.max(0.5, effect.scale))
          setCard(`translate(${effect.dx}px, ${effect.dy}px) scale(${scale})`)
          break
        }
        case 'scaleEnd':
          setCard('none', 'transform 340ms cubic-bezier(0.2, 1.2, 0.4, 1)')
          break
        default:
          break
      }
    }
    engine.setHandlers({ onEffect, onChange: scheduleRender })
  })

  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      for (const t of playTimers.current) window.clearTimeout(t)
      engine.cancelAll()
    },
    [engine],
  )

  useEffect(() => {
    const list = logRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [snap.log])

  // --- pointers ------------------------------------------------------------

  const local = (e: React.PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top, w: rect.width, h: rect.height }
  }

  const handlers = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (playing) return
      if (e.pointerType === 'mouse' && e.button !== 0) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      if (!engine.isActive()) setMenu(null)
      setTouched(true)
      setLesson(null)
      const { x, y, w, h } = local(e)
      const kind = kindOf(e.pointerType)
      engine.pointerDown(e.pointerId, x, y, kind)
      // A mouse has one pointer, so Alt or Shift adds a second finger
      // mirrored around the centre, like the iOS Simulator's Option key.
      if (kind === 'mouse' && (e.altKey || e.shiftKey)) {
        mirrored.current.add(e.pointerId)
        engine.pointerDown(MIRROR_OFFSET + e.pointerId, w - x, h - y, kind, true)
      }
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!engine.isDown(e.pointerId)) return
      const { x, y, w, h } = local(e)
      engine.pointerMove(e.pointerId, x, y)
      if (mirrored.current.has(e.pointerId)) engine.pointerMove(MIRROR_OFFSET + e.pointerId, w - x, h - y)
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!engine.isDown(e.pointerId)) return
      const { x, y, w, h } = local(e)
      engine.pointerUp(e.pointerId, x, y)
      if (mirrored.current.delete(e.pointerId)) engine.pointerUp(MIRROR_OFFSET + e.pointerId, w - x, h - y)
    },
    onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => {
      engine.pointerCancel(e.pointerId)
      if (mirrored.current.delete(e.pointerId)) engine.pointerCancel(MIRROR_OFFSET + e.pointerId)
    },
    onLostPointerCapture: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!engine.isDown(e.pointerId)) return
      engine.pointerCancel(e.pointerId)
      if (mirrored.current.delete(e.pointerId)) engine.pointerCancel(MIRROR_OFFSET + e.pointerId)
    },
  }

  // --- controls ------------------------------------------------------------

  const toggle = (id: RecognizerId, on: boolean) => {
    engine.setEnabled(id, on)
    setEnabled(RECOGNIZER_ORDER.filter((r) => engine.isEnabled(r)))
  }

  const changeSlopMode = (mode: SlopMode) => {
    engine.setSlopMode(mode)
    setSlopMode(mode)
  }

  const play = useCallback(
    (scenario: Scenario) => {
      const surface = surfaceRef.current
      if (!surface || playing) return
      engine.cancelAll()
      engine.setEnabledSet(scenario.enabled)
      engine.setSlopMode('auto')
      setEnabled(scenario.enabled)
      setSlopMode('auto')
      setMenu(null)
      setTouched(true)
      setLesson(null)
      setPlaying(scenario.id)
      const width = surface.clientWidth
      const height = surface.clientHeight
      // Replay ids sit far away from real pointer ids.
      const id = (pointer: number) => 20_000 + pointer
      playTimers.current = scenario.steps.map((step) =>
        window.setTimeout(() => {
          const x = step.x * width
          const y = step.y * height
          if (step.type === 'down') engine.pointerDown(id(step.pointer), x, y, scenario.kind, true)
          else if (step.type === 'move') engine.pointerMove(id(step.pointer), x, y)
          else engine.pointerUp(id(step.pointer), x, y)
        }, step.at),
      )
      const settle = Math.max(kDoubleTapTimeout, kLongPressTimeout) + 150
      playTimers.current.push(
        window.setTimeout(() => {
          setPlaying(null)
          setLesson(scenario)
        }, scenarioLength(scenario) + settle),
      )
    },
    [engine, playing],
  )

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(dartSnippet(enabled))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  const verdict = snap.verdict
  const verdictColor = verdict?.winner ? recognizerColors[verdict.winner] : undefined
  const switchIdBase = useId()

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-5 lg:gap-x-10">
      {/* Phone */}
      {/* Pinned beside the panel on wide screens, sized to fit the window */}
      <div className="lg:row-span-6 self-start lg:sticky lg:top-6 w-full max-w-[250px] sm:max-w-[300px] lg:max-w-[min(300px,calc((100dvh-7rem)*0.5))] mx-auto">
        <Phone
          surfaceRef={surfaceRef}
          cardRef={cardRef}
          snap={snap}
          photo={photos[photoIndex]}
          likes={likes}
          liked={liked}
          ripples={ripples}
          hearts={hearts}
          menu={menu}
          showHint={!touched}
          handlers={handlers}
        />
        <p className="text-xs text-text-dim text-center mt-3 pointer-coarse:hidden">
          No touch screen? Hold <kbd className="font-mono text-white">Alt</kbd> or{' '}
          <kbd className="font-mono text-white">Shift</kbd> and drag to pinch with a mirrored second finger.
        </p>
        <p className="text-xs text-text-dim text-center mt-3 hidden pointer-coarse:block">
          The dashed circle is the {kTouchSlop} px tap slop. Leave it and taps are out.
        </p>
      </div>

      {/* Verdict */}
      <div
        className="rounded-xl border bg-bg-card px-4 py-3.5 transition-colors"
        style={{ borderColor: verdictColor ? `${verdictColor}66` : 'var(--color-border-subtle)' }}
        aria-live="polite"
      >
        <p className="text-[11px] font-mono uppercase tracking-widest text-text-dim">
          {playing ? 'Replaying…' : snap.active ? 'Arena open…' : 'Verdict'}
        </p>
        <p className="mt-1 text-base sm:text-lg font-semibold text-white leading-snug">
          {verdict ? (
            <>
              {verdict.winner && (
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full mr-2 align-middle"
                  style={{ background: verdictColor }}
                />
              )}
              {verdict.text}
            </>
          ) : (
            'Touch the photo. Every gesture switched on below joins the arena, and one of them wins.'
          )}
        </p>
        {lesson && <p className="mt-2 text-sm text-text-dim">{lesson.lesson}</p>}
      </div>

      {/* Contenders */}
      <Card
        title="The arena"
        aside={
          <div className="inline-flex rounded-full border border-border-glow p-0.5" role="radiogroup" aria-label="Slop">
            {SLOP_MODES.map(({ mode, label }) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={slopMode === mode}
                onClick={() => changeSlopMode(mode)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-[11px] font-mono transition-colors cursor-pointer',
                  slopMode === mode ? 'bg-white text-bg-primary' : 'text-text-dim hover:text-white',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        <ul className="divide-y divide-border-subtle">
          {snap.rows.map((row) => {
            const share = row.meter ? Math.min(1, row.meter.value / Math.max(row.meter.max, 0.0001)) : 0
            const switchId = `${switchIdBase}-${row.id}`
            return (
              <li key={row.id} className="py-2.5 first:pt-0 last:pb-0">
                <div className="flex items-center gap-3">
                  <Switch
                    id={switchId}
                    checked={row.enabled}
                    label={`Listen for ${recognizerLabels[row.id]}`}
                    onChange={(on) => toggle(row.id, on)}
                  />
                  <div className="min-w-0 flex-1">
                    <label htmlFor={switchId} className="flex items-center gap-2 text-sm font-medium text-white cursor-pointer">
                      <span className="h-2 w-2 rounded-full flex-shrink-0" style={{ background: recognizerColors[row.id] }} />
                      {recognizerLabels[row.id]}
                    </label>
                    <p className="text-[10px] font-mono text-text-dim truncate">{recognizerFlutterNames[row.id]}</p>
                  </div>
                  <span
                    className={cn(
                      'flex-shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-mono transition-colors',
                      statusClasses[row.status],
                    )}
                  >
                    {statusLabels[row.status]}
                  </span>
                </div>
                {row.enabled && (
                  <div className="mt-2 pl-[52px]">
                    <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${share * 100}%`,
                          background: row.status === 'out' ? '#64748b' : recognizerColors[row.id],
                        }}
                      />
                    </div>
                    <p className="mt-1 text-xs text-text-dim leading-snug min-h-[1rem]">
                      {row.reason || (row.meter ? row.meter.label : '')}
                      {row.reason && row.meter && row.status !== 'won' && row.status !== 'out' && (
                        <span className="font-mono"> · {row.meter.label}</span>
                      )}
                    </p>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <p className="mt-3 text-xs text-text-dim">
          {slopMode === 'auto'
            ? `Auto: fingers use kTouchSlop (${kTouchSlop} px) and a mouse uses the precise 1 px slop for drags, as Flutter does.`
            : slopMode === 'touch'
              ? `Every pointer gets the finger slops: ${kTouchSlop} px for drags and scale, ${kPanSlop} px for a pan.`
              : 'Every pointer gets the mouse slops: drags start after 1 px.'}{' '}
          Switches apply from your next touch.
        </p>
      </Card>

      {/* Challenges */}
      <Card title="Try these">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {scenarios.map((scenario) => (
            <div
              key={scenario.id}
              className={cn(
                'rounded-lg border p-3 flex flex-col gap-2 transition-colors',
                playing === scenario.id || lesson?.id === scenario.id
                  ? 'border-accent-emerald/50 bg-accent-emerald/5'
                  : 'border-border-subtle',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-medium text-white">{scenario.title}</p>
                <button
                  type="button"
                  onClick={() => play(scenario)}
                  disabled={playing !== null}
                  className="flex-shrink-0 inline-flex items-center gap-1 rounded-full border border-border-glow px-2.5 py-1 text-[11px] text-white hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  aria-label={`Watch it: ${scenario.title}`}
                >
                  <Play size={11} />
                  {playing === scenario.id ? 'Playing' : 'Watch it'}
                </button>
              </div>
              <p className="text-xs text-text-dim leading-relaxed">{scenario.tryIt}</p>
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-xs text-text-dim">Watching a replay switches on just the gestures it needs.</p>
          {enabled.length < RECOGNIZER_ORDER.length && (
            <button
              type="button"
              onClick={() => {
                engine.setEnabledSet(RECOGNIZER_ORDER)
                setEnabled(RECOGNIZER_ORDER)
              }}
              className="rounded-full border border-border-glow px-3 py-1 text-[11px] text-white hover:bg-white/5 transition-colors cursor-pointer"
            >
              Switch all five back on
            </button>
          )}
        </div>
      </Card>

      {/* Timeline and code */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <Card title="Timeline" aside={<span className="text-[11px] font-mono text-text-dim">ms since first touch</span>}>
          {snap.log.length === 0 ? (
            <p className="text-xs text-text-dim">Every join, drop out, hold and win shows up here, with the reason.</p>
          ) : (
            <ol ref={logRef} className="max-h-72 overflow-y-auto space-y-1.5 pr-1 font-mono text-[11px] leading-snug">
              {snap.log.map((entry, i) => (
                <li key={i} className="flex gap-2">
                  <span className="w-10 flex-shrink-0 text-right tabular-nums text-text-dim">{Math.round(entry.t)}</span>
                  <span
                    className="mt-[5px] h-1.5 w-1.5 flex-shrink-0 rounded-full"
                    style={{ background: entry.who && entry.tone !== 'out' ? recognizerColors[entry.who] : toneColors[entry.tone] }}
                  />
                  <span className={cn(entry.tone === 'win' || entry.tone === 'fire' ? 'text-white' : 'text-text-dim')}>
                    {entry.text}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card
          title="The same thing in Flutter"
          aside={
            <button
              type="button"
              onClick={copySnippet}
              className="inline-flex items-center gap-1.5 rounded-full border border-border-glow px-2.5 py-1 text-[11px] text-white hover:bg-white/5 transition-colors cursor-pointer"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          }
        >
          <pre className="overflow-x-auto rounded-lg bg-terminal-bg border border-border-subtle p-3 text-[11px] sm:text-xs leading-relaxed font-mono text-slate-200">
            <code>{dartSnippet(enabled)}</code>
          </pre>
          <p className="mt-2 text-xs text-text-dim">
            Each callback you add puts one more recognizer in the arena. Flip the switches and watch this change.
          </p>
        </Card>
      </div>

      {/* How it works */}
      <Card title="How the arena decides">
        <ol className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm text-text-dim leading-relaxed">
          {[
            ['Every finger opens an arena.', 'When a finger lands, every recognizer that cares about it joins, then the arena closes.'],
            [
              'Each one watches the finger.',
              `How far a finger may wander is its slop. A tap drops out past ${kTouchSlop} px. A drag claims the win once it moves ${kTouchSlop} px sideways. A long press claims it at ${kLongPressTimeout} ms.`,
            ],
            ['First to claim, or last one standing, wins.', 'Everyone else is told they lost and stops listening.'],
            [
              'Lifting the finger sweeps the arena.',
              `If nobody has claimed it, the first in line wins. Unless someone holds the arena: double tap holds it for ${kDoubleTapTimeout} ms, waiting for a second tap.`,
            ],
          ].map(([title, body], i) => (
            <li key={title} className="rounded-lg border border-border-subtle p-3">
              <p className="text-white font-medium">
                <span className="font-mono text-accent-emerald mr-1.5">{i + 1}.</span>
                {title}
              </p>
              <p className="mt-1 text-xs">{body}</p>
            </li>
          ))}
        </ol>
        <details className="mt-4 text-xs text-text-dim leading-relaxed group">
          <summary className="cursor-pointer text-white text-sm font-medium">This model vs real Flutter</summary>
          <ul className="mt-2 space-y-1.5 list-disc pl-5">
            <li>
              The thresholds, the per-finger arenas, holds and sweeps follow Flutter's{' '}
              <span className="font-mono">GestureArenaManager</span> and its gesture constants.
            </li>
            <li>
              Simplified: tap, double tap, long press and horizontal drag follow only the first finger, and once Scale wins
              one finger's arena it claims the others. Real recognizers track more than this.
            </li>
            <li>Left out: vertical drag, pan, force press, mouse buttons and the 100 ms onTapDown delay.</li>
            <li>Distances are CSS pixels, which match Flutter's logical pixels closely.</li>
          </ul>
          <p className="mt-3">
            Read more:{' '}
            <a
              href="https://api.flutter.dev/flutter/gestures/GestureArenaManager-class.html"
              target="_blank"
              rel="noreferrer"
              className="text-accent-emerald hover:underline"
            >
              GestureArenaManager
            </a>
            {' · '}
            <a
              href="https://api.flutter.dev/flutter/gestures/"
              target="_blank"
              rel="noreferrer"
              className="text-accent-emerald hover:underline"
            >
              gestures library and constants
            </a>
          </p>
        </details>
      </Card>
    </div>
  )
}
