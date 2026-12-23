import React, { useEffect, useId, useRef, useState } from 'react'
import { BatteryFull, RotateCcw, Search, Signal, Wifi } from 'lucide-react'
import { cn } from '@core/utils/cn'
import { conversations, initials } from '../jankLab/conversations'
import { SPIKE_MS } from '../jankLab/budgetMath'
import type { FrameworkId } from '../jankLab/codeSamples'
import { createJankLab, supportsWorkers, type JankLab as JankLabEngine } from '../jankLab/jankLabEngine'
import { BudgetMathCard } from './jankLab/BudgetMathCard'
import { CodePad } from './jankLab/CodePad'
import { FrameworkTable } from './jankLab/FrameworkTable'

const MAX_WORK_MS = 40
const BUDGETS = [60, 90, 120] as const

const GLOSSARY: [string, string][] = [
  ['Vsync', 'The moment the screen takes the next frame, 60 to 120 times a second.'],
  ['Frame budget', 'Time between two vsyncs: 16.7 ms at 60 Hz, 8.3 ms at 120 Hz.'],
  ['UI thread', 'The one thread that handles touches and builds each frame. Also called the main thread.'],
  ['Dropped frame', 'A vsync where no new frame was ready, so the old one stays on screen.'],
  ['Jank', 'The stutter you see when frames drop while something is moving.'],
  [
    'Readouts',
    'FPS covers the last second. Dropped, Worst and On time cover the last 5 seconds. A frame a ms or two over budget still counts as on time, because frame timings jitter.',
  ],
  ['Isolate, worker', 'A separate thread with its own memory, so heavy work there never blocks the UI thread.'],
]

/** The highest budget a screen of this rate can hit. */
const budgetForScreen = (hz: number) => [...BUDGETS].reverse().find((b) => hz >= b * 0.95) ?? 60

const readReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Readout colours by state, set by the frame loop through data-state.
const readoutValue =
  'font-mono text-base sm:text-lg lg:text-xl font-semibold tabular-nums text-white transition-colors data-[state=good]:text-[#34d399] data-[state=warn]:text-[#fbbf24] data-[state=bad]:text-[#f87171]'

interface SwitchRowProps {
  label: string
  hint: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}

const SwitchRow: React.FC<SwitchRowProps> = ({ label, hint, checked, disabled, onChange }) => {
  const id = useId()
  return (
    <div className={cn('flex items-center justify-between gap-4 py-3', disabled && 'opacity-50')}>
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-white">
          {label}
        </label>
        <p className="text-xs text-text-dim mt-0.5">{hint}</p>
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative h-7 w-12 flex-shrink-0 rounded-full border transition-colors cursor-pointer disabled:cursor-not-allowed',
          checked ? 'bg-accent-emerald border-accent-emerald' : 'bg-white/10 border-border-glow',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 left-0.5 h-[22px] w-[22px] rounded-full bg-white shadow transition-transform',
            checked && 'translate-x-5',
          )}
        />
      </button>
    </div>
  )
}

// The phone, drawn with container query units so it scales with its column.
const Phone: React.FC<{
  viewportRef: React.RefObject<HTMLDivElement | null>
  listRef: React.RefObject<HTMLDivElement | null>
}> = ({ viewportRef, listRef }) => {
  const rows = [...conversations, ...conversations]
  return (
    <div className="@container w-full">
      <div
        className="relative w-full aspect-[9/19] bg-[#16171d] shadow-2xl shadow-black/60 border border-white/10"
        style={{ borderRadius: '13cqw', padding: '2.6cqw' }}
      >
        <div
          className="relative h-full w-full overflow-hidden flex flex-col bg-[#ffffff] text-[#1c1b1f]"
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
          <div
            className="flex items-center justify-between flex-shrink-0 border-b border-[#ece9f1]"
            style={{ height: '13cqw', padding: '0 5.5cqw' }}
          >
            <span className="font-semibold" style={{ fontSize: '6cqw' }}>
              Messages
            </span>
            <Search style={{ width: '5cqw', height: '5cqw' }} />
          </div>
          {/* Scrolling list, moved by the frame loop */}
          <div
            ref={viewportRef}
            className="relative flex-1 overflow-hidden touch-none select-none cursor-grab active:cursor-grabbing"
            aria-label="Messages list. Drag to scroll."
          >
            <div ref={listRef} className="will-change-transform">
              {rows.map((c, i) => (
                <div
                  key={i}
                  className="flex items-center"
                  style={{ height: '18cqw', padding: '0 5cqw', gap: '3.4cqw' }}
                  aria-hidden={i >= conversations.length}
                >
                  <div
                    className="flex-shrink-0 rounded-full flex items-center justify-center font-semibold text-[#ffffff]"
                    style={{ width: '11cqw', height: '11cqw', fontSize: '4cqw', background: c.color }}
                  >
                    {initials(c.name)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between" style={{ gap: '2cqw' }}>
                      <span className="font-semibold truncate" style={{ fontSize: '4.3cqw' }}>
                        {c.name}
                      </span>
                      <span
                        className={cn('flex-shrink-0', c.unread ? 'text-[#0b8a5f] font-semibold' : 'text-[#79747e]')}
                        style={{ fontSize: '3.2cqw' }}
                      >
                        {c.time}
                      </span>
                    </div>
                    <div className="flex items-center justify-between" style={{ gap: '2cqw', marginTop: '0.8cqw' }}>
                      <span className="truncate text-[#625f68]" style={{ fontSize: '3.7cqw' }}>
                        {c.preview}
                      </span>
                      {c.unread > 0 && (
                        <span
                          className="flex-shrink-0 rounded-full bg-[#0b8a5f] text-[#ffffff] font-semibold flex items-center justify-center"
                          style={{ minWidth: '5cqw', height: '5cqw', fontSize: '3cqw', padding: '0 1.4cqw' }}
                        >
                          {c.unread}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
          {/* Gesture bar */}
          <div className="flex-shrink-0 flex items-center justify-center" style={{ height: '6cqw' }}>
            <span className="rounded-full bg-[#1c1b1f]/80" style={{ width: '30cqw', height: '1.1cqw' }} />
          </div>
        </div>
      </div>
    </div>
  )
}

const Readout: React.FC<{
  label: string
  hint: string
  valueRef: React.RefObject<HTMLSpanElement | null>
  initial: string
}> = ({ label, hint, valueRef, initial }) => (
  <div className="rounded-lg border border-border-subtle bg-bg-card px-2.5 py-1.5 sm:px-3 sm:py-2" title={hint}>
    <p className="text-[9px] sm:text-[10px] font-mono uppercase tracking-widest text-text-dim">{label}</p>
    <span ref={valueRef} className={readoutValue}>
      {initial}
    </span>
  </div>
)

// Loaded lazily from JankLabPage, so prerendering only outputs the fallback
// and none of this touches window on the server.
export default function JankLab() {
  const viewportRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const graphRef = useRef<HTMLCanvasElement>(null)
  const fpsRef = useRef<HTMLSpanElement>(null)
  const droppedRef = useRef<HTMLSpanElement>(null)
  const worstRef = useRef<HTMLSpanElement>(null)
  const onTimeRef = useRef<HTMLSpanElement>(null)
  const jobsRef = useRef<HTMLSpanElement>(null)
  const labRef = useRef<JankLabEngine | null>(null)

  const [workMs, setWorkMs] = useState(0)
  const [spikes, setSpikes] = useState(false)
  const [budgetHz, setBudgetHz] = useState<number>(60)
  const [offload, setOffload] = useState(false)
  const [autoScroll, setAutoScroll] = useState(() => !readReducedMotion())
  const [screenHz, setScreenHz] = useState<number | null>(null)
  const [workersOk] = useState(supportsWorkers)
  const [framework, setFramework] = useState<FrameworkId>('flutter')
  const settingsRef = useRef({ workMs, spikes, budgetHz, offload, autoScroll })
  // Once the visitor picks a budget, a new screen reading doesn't override it.
  const budgetPickedRef = useRef(false)

  useEffect(() => {
    const els = {
      viewport: viewportRef.current,
      list: listRef.current,
      graph: graphRef.current,
      fps: fpsRef.current,
      dropped: droppedRef.current,
      worst: worstRef.current,
      onTime: onTimeRef.current,
      jobs: jobsRef.current,
    }
    if (Object.values(els).some((node) => !node)) return
    const lab = createJankLab(els as { [K in keyof typeof els]: NonNullable<(typeof els)[K]> }, {
      ...settingsRef.current,
      onRefreshRate: (hz) => {
        setScreenHz(hz)
        // Match the budget to the screen: 11.1 ms at 90 Hz, 8.3 ms at 120 Hz.
        if (!budgetPickedRef.current) setBudgetHz(budgetForScreen(hz))
      },
    })
    labRef.current = lab
    return () => {
      lab.destroy()
      labRef.current = null
    }
  }, [])

  useEffect(() => labRef.current?.setWorkMs(workMs), [workMs])
  useEffect(() => labRef.current?.setSpikes(spikes), [spikes])
  useEffect(() => labRef.current?.setBudgetHz(budgetHz), [budgetHz])
  useEffect(() => labRef.current?.setOffload(offload), [offload])
  useEffect(() => labRef.current?.setAutoScroll(autoScroll), [autoScroll])

  const budgetMs = 1000 / budgetHz
  const settings = { workMs, spikes, offload, budgetHz }

  return (
    <div className="lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-x-10 lg:items-start">
      {/* Live panel: phone, readouts and frame graph. It stays in view while the
          rest scrolls, as a strip across the top on phones and a column on wide screens. */}
      <aside
        aria-label="Live frame stats"
        className="sticky top-0 z-20 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2.5 bg-bg-primary/95 backdrop-blur-md border-b border-border-subtle lg:top-6 lg:mx-0 lg:px-0 lg:py-0 lg:bg-transparent lg:backdrop-blur-none lg:border-0"
      >
        <div className="flex gap-3 sm:gap-4 lg:flex-col">
          <div className="w-[24vw] min-w-[84px] max-w-[130px] flex-shrink-0 self-start lg:self-center lg:max-w-none lg:w-[min(100%,calc((100dvh-23rem)*9/19))]">
            <Phone viewportRef={viewportRef} listRef={listRef} />
          </div>

          <div className="flex-1 min-w-0 flex flex-col gap-2 lg:gap-3">
            <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
              <Readout label="FPS" hint="Frames shown in the last second" valueRef={fpsRef} initial="–" />
              <Readout
                label="Dropped"
                hint="Vsyncs in the last 5 seconds that showed an old frame again"
                valueRef={droppedRef}
                initial="0"
              />
              <Readout label="Worst" hint="Longest frame in the last 5 seconds" valueRef={worstRef} initial="–" />
              <Readout
                label="On time"
                hint="Share of frames in the last 5 seconds that made the budget"
                valueRef={onTimeRef}
                initial="100%"
              />
            </div>

            <div className="flex-1 flex flex-col rounded-xl border border-border-subtle bg-bg-card px-2.5 py-2 sm:px-3 sm:py-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-white">Frame times</p>
                <div className="flex items-center gap-2 text-[10px] text-text-dim font-mono">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-sm bg-[#10b981]" /> ok
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-sm bg-[#f59e0b]" /> late
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-1.5 w-1.5 rounded-sm bg-[#ef4444]" /> janky
                  </span>
                </div>
              </div>
              <canvas ref={graphRef} className="mt-1.5 block w-full flex-1 min-h-[56px] h-14 sm:h-20 lg:h-24 lg:flex-none" aria-hidden="true" />
            </div>
            <p className="hidden lg:block text-[11px] text-text-dim leading-snug">
              FPS covers the last second, the rest the last 5 seconds. Drag or scroll the list too.
            </p>
          </div>
        </div>
      </aside>

      <div className="mt-5 lg:mt-0 space-y-4 sm:space-y-5">
        {/* Controls */}
        <div className="rounded-xl border border-border-subtle bg-bg-card px-4 py-3">
          <div className="py-3">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor="jank-work" className="text-sm font-medium text-white">
                Work per frame
              </label>
              <span className="font-mono text-sm tabular-nums text-white">{workMs} ms</span>
            </div>
            <p className="text-xs text-text-dim mt-0.5">Real CPU work on the UI thread, every frame.</p>
            <input
              id="jank-work"
              type="range"
              min={0}
              max={MAX_WORK_MS}
              step={1}
              value={workMs}
              onChange={(e) => setWorkMs(Number(e.target.value))}
              className="mt-3 w-full h-8 cursor-pointer accent-[#10b981]"
            />
            <div className="flex justify-between text-[10px] font-mono text-text-dim">
              <span>0 ms</span>
              <span>{MAX_WORK_MS} ms</span>
            </div>
          </div>

          <div className="py-3 border-t border-border-subtle">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <p className="text-sm font-medium text-white">Frame budget</p>
                <p className="text-xs text-text-dim mt-0.5">
                  {screenHz
                    ? `Your screen runs at about ${screenHz} Hz, so a frame has ${(1000 / screenHz).toFixed(1)} ms.`
                    : 'Measuring your screen…'}
                </p>
              </div>
              <div className="inline-flex rounded-full border border-border-glow p-0.5" role="radiogroup" aria-label="Frame budget">
                {BUDGETS.map((hz) => {
                  const tooFast = screenHz !== null && screenHz < hz * 0.9
                  return (
                    <button
                      key={hz}
                      type="button"
                      role="radio"
                      aria-checked={budgetHz === hz}
                      disabled={tooFast}
                      title={tooFast ? `Your screen can't refresh at ${hz} Hz` : undefined}
                      onClick={() => {
                        budgetPickedRef.current = true
                        setBudgetHz(hz)
                      }}
                      className={cn(
                        'rounded-full px-3 py-1.5 text-xs font-mono whitespace-nowrap transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
                        budgetHz === hz ? 'bg-white text-bg-primary' : 'text-text-dim hover:text-white',
                      )}
                    >
                      {hz} Hz<span className="hidden sm:inline"> · {(1000 / hz).toFixed(1)} ms</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <div className="border-t border-border-subtle">
            <SwitchRow
              label="Spikes"
              hint={`One extra ${SPIKE_MS} ms frame every second, like decoding a big image.`}
              checked={spikes}
              onChange={setSpikes}
            />
          </div>
          <div className="border-t border-border-subtle">
            <SwitchRow
              label="Move work off the UI thread"
              hint={
                workersOk
                  ? 'Same work, done in a background worker. The list stays smooth.'
                  : "This browser can't run background workers."
              }
              checked={offload}
              disabled={!workersOk}
              onChange={setOffload}
            />
            <p className={cn('pb-3 -mt-1 text-xs font-mono text-text-dim', !offload && 'hidden')}>
              Background jobs done: <span ref={jobsRef} className="text-white tabular-nums">0</span>
            </p>
          </div>
          <div className="border-t border-border-subtle">
            <SwitchRow
              label="Auto-scroll"
              hint="Keeps the list moving so every dropped frame shows."
              checked={autoScroll}
              onChange={setAutoScroll}
            />
          </div>
          <div className="border-t border-border-subtle pt-3 pb-1">
            <button
              type="button"
              onClick={() => labRef.current?.resetStats()}
              className="inline-flex items-center gap-2 rounded-full border border-border-glow px-4 py-2 text-sm text-white hover:bg-white/5 transition-colors cursor-pointer"
            >
              <RotateCcw size={14} />
              Reset stats
            </button>
          </div>
        </div>

        {/* Budget math */}
        <div>
          <BudgetMathCard settings={settings} />
        </div>

        {/* Code pad and threads */}
        <div>
          <CodePad
            settings={settings}
            maxWorkMs={MAX_WORK_MS}
            framework={framework}
            onFramework={setFramework}
            onWorkMs={setWorkMs}
            onSpikes={setSpikes}
            onOffload={setOffload}
            offloadDisabled={!workersOk}
          />
        </div>

        {/* Framework comparison */}
        <div>
          <FrameworkTable selected={framework} onSelect={setFramework} />
        </div>

        {/* What's going on */}
        <div className="rounded-xl border border-border-subtle bg-bg-card p-4 space-y-2 text-sm text-text-dim leading-relaxed">
          <p className="text-sm font-medium text-white">What's going on</p>
          <p>
            A screen asks for a new frame every {budgetMs.toFixed(1)} ms. The UI thread has to handle input, run your
            code and lay out the frame inside that budget. When it runs late, the screen shows the old frame again and the
            scroll jumps to catch up. That's jank.
          </p>
          <p>
            The fix is to keep heavy work off the UI thread: an isolate in Flutter, a coroutine on a background
            dispatcher on Android, a task off the main actor on iOS. Here it's a Web Worker. It works because phones
            have several CPU cores, so the other thread runs alongside the UI thread instead of taking turns with it.
          </p>
          <dl className="pt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-[8rem_minmax(0,1fr)] text-xs">
            {GLOSSARY.map(([term, meaning]) => (
              <React.Fragment key={term}>
                <dt className="text-white font-medium">{term}</dt>
                <dd className="mb-1 sm:mb-0">{meaning}</dd>
              </React.Fragment>
            ))}
          </dl>
        </div>
      </div>
    </div>
  )
}
