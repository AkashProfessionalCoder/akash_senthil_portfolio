import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, CircleDot, Power, RotateCcw, RotateCw, Zap } from 'lucide-react'
import { cn } from '@core/utils/cn'
import {
  CHANGES,
  INITIAL_SOURCE,
  QUESTS,
  buzz,
  createRuntime,
  neededAction,
  perform,
  questsDoneBy,
  setName,
  tap,
  viewOf,
  type Action,
  type ActionResult,
  type ChangeId,
  type ChangeOutcome,
  type LabEvent,
  type QuestId,
  type Source,
} from '../hotReloadLab/reloadEngine'
import { ACTION_MS, BOOT_LINES, FULL_RESTART_STEPS, linesFor, type ConsoleLine } from '../hotReloadLab/consoleLog'
import { ACTION_STYLE } from '../hotReloadLab/labStyles'
import { CodePanel } from '../hotReloadLab/CodePanel'
import { LabPhone, type Snack } from '../hotReloadLab/LabPhone'
import { LearnSection } from '../hotReloadLab/LearnSection'

const ACTION_ICONS: Record<Action, React.ElementType> = { reload: Zap, restart: RotateCw, full: Power }

const OUTCOME_TEXT: Record<ChangeOutcome, { text: string; color: string }> = {
  applied: { text: 'On screen', color: '#34d399' },
  hidden: { text: 'Loaded, not shown', color: '#fbbf24' },
  needsRestart: { text: 'Needs hot restart', color: '#fbbf24' },
  needsFull: { text: 'Needs full restart', color: '#fb7185' },
  rejected: { text: 'Rejected', color: '#f87171' },
}

// Keyframes for the phone's animations, kept with the lab instead of the
// site's global CSS.
const KEYFRAMES = `
@keyframes hr-flash { 0% { opacity: 1 } 100% { opacity: 0 } }
@keyframes hr-bar { 0% { transform: translateX(-100%) } 100% { transform: translateX(300%) } }
@keyframes hr-snack { 0% { opacity: 0; transform: translateY(8px) } 100% { opacity: 1; transform: none } }
@keyframes hr-buzz-a { 0%, 100% { transform: none } 20% { transform: translateX(-3px) rotate(-1deg) } 40% { transform: translateX(3px) rotate(1deg) } 60% { transform: translateX(-2px) } 80% { transform: translateX(2px) } }
@keyframes hr-buzz-b { 0%, 100% { transform: none } 20% { transform: translateX(-3px) rotate(-1deg) } 40% { transform: translateX(3px) rotate(1deg) } 60% { transform: translateX(-2px) } 80% { transform: translateX(2px) } }
`

const stateLine = (r: ActionResult) => {
  const after = r.runtime.state
  const name = (n: string) => (n ? `“${n}”` : 'empty')
  if (r.state === 'kept') return `Count ${r.before.count} → ${after.count}, name ${name(r.before.name)} → ${name(after.name)}. State kept.`
  if (r.state === 'stopped') return 'The app is stopped, so there is no state at all.'
  return `Count ${r.before.count} → ${after.count}, name ${name(r.before.name)} → ${name(after.name)}. State reset.`
}

const ResultCard: React.FC<{ result: ActionResult | null }> = ({ result }) => {
  if (!result) {
    return (
      <div className="rounded-xl border border-dashed border-border-glow p-5 text-sm text-text-dim">
        Press hot reload, hot restart or full restart and this card explains what was kept, what was lost and why.
      </div>
    )
  }
  const style = ACTION_STYLE[result.action]
  const Icon = ACTION_ICONS[result.action]
  return (
    <div className="rounded-xl border border-border-glow bg-bg-card p-5" aria-live="polite">
      <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: result.ok ? style.color : '#f87171' }}>
        <Icon size={16} />
        <span>{style.label}</span>
      </div>
      <p className="mt-2 text-white">{result.summary}</p>
      <p
        className={cn(
          'mt-2 text-sm font-mono',
          result.state === 'kept' ? 'text-[#34d399]' : result.state === 'reset' ? 'text-[#fbbf24]' : 'text-[#f87171]',
        )}
      >
        {stateLine(result)}
      </p>
      {result.changes.length === 0 ? (
        <p className="mt-3 text-sm text-text-dim">No code changed since the last run, so the screen looks the same.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {result.changes.map((c) => (
            <li key={c.id} className="text-sm">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-white">{CHANGES[c.id].label}</span>
                <span
                  className="rounded px-1.5 py-0.5 text-[11px] font-medium"
                  style={{ color: OUTCOME_TEXT[c.outcome].color, background: `${OUTCOME_TEXT[c.outcome].color}1a` }}
                >
                  {OUTCOME_TEXT[c.outcome].text}
                </span>
              </div>
              <p className="text-text-dim mt-0.5">{c.why}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const TONE: Record<ConsoleLine['tone'], string> = {
  cmd: 'text-white',
  plain: 'text-[#cbd5e1]',
  dim: 'text-[#64748b]',
  good: 'text-[#34d399]',
  warn: 'text-[#fbbf24]',
  bad: 'text-[#f87171]',
}

const Console: React.FC<{ lines: ConsoleLine[] }> = ({ lines }) => {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [lines])
  return (
    <div className="rounded-xl border border-border-glow bg-terminal-bg overflow-hidden">
      <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-border-subtle bg-terminal-bar">
        <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
        <span className="ml-2 text-xs font-mono text-text-dim">terminal · flutter run</span>
      </div>
      <div
        ref={ref}
        role="log"
        aria-label="flutter run output"
        className="h-48 overflow-y-auto px-4 py-3 font-mono text-[12px] leading-relaxed"
      >
        {lines.map((line, i) => (
          <div key={i} className={cn('whitespace-pre-wrap break-words', TONE[line.tone])}>
            {line.tone === 'cmd' && line.text.length === 1 ? `> ${line.text}` : line.text}
          </div>
        ))}
      </div>
    </div>
  )
}

const Quests: React.FC<{ done: Set<QuestId> }> = ({ done }) => {
  const current = QUESTS.find((q) => !done.has(q.id))
  return (
    <div className="rounded-xl border border-border-glow bg-bg-card p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Quests</h2>
        <span className="text-xs font-mono text-text-dim">
          {done.size}/{QUESTS.length}
        </span>
      </div>
      <ol className="mt-3 space-y-2">
        {QUESTS.map((q) => {
          const isDone = done.has(q.id)
          const isCurrent = q.id === current?.id
          return (
            <li key={q.id} className={cn('text-sm', !isDone && !isCurrent && 'text-text-dim')}>
              <div className="flex items-center gap-2">
                {isDone ? (
                  <Check size={15} className="text-[#34d399] flex-shrink-0" />
                ) : isCurrent ? (
                  <ArrowRight size={15} className="text-accent-emerald flex-shrink-0" />
                ) : (
                  <CircleDot size={15} className="text-[#475569] flex-shrink-0" />
                )}
                <span className={cn(isDone && 'line-through decoration-white/30 text-text-dim')}>{q.title}</span>
              </div>
              {isCurrent && <p className="ml-[23px] mt-1 text-xs text-text-dim">{q.hint}</p>}
            </li>
          )
        })}
      </ol>
      {!current && <p className="mt-3 text-sm text-[#34d399]">All four done. You know the difference now.</p>}
    </div>
  )
}

const pendingText = (source: Source, running: boolean, needed: Action | null) => {
  if (!running && source.typo === 0) return 'The app isn’t running. A full restart starts it again.'
  if (source.typo === 1) return 'The code has a typo, so reloads will be rejected.'
  if (!needed) return 'The app matches the code.'
  return `Your edits need a ${ACTION_STYLE[needed].label.toLowerCase()} to show.`
}

export const HotReloadLab: React.FC = () => {
  const [source, setSource] = useState<Source>(INITIAL_SOURCE)
  const [runtime, setRuntime] = useState(createRuntime)
  const [busy, setBusy] = useState<Action | null>(null)
  const [result, setResult] = useState<ActionResult | null>(null)
  const [lines, setLines] = useState<ConsoleLine[]>(BOOT_LINES)
  const [done, setDone] = useState<Set<QuestId>>(() => new Set())
  const [snack, setSnack] = useState<Snack | null>(null)
  const [flashKey, setFlashKey] = useState(0)
  const [buzzKey, setBuzzKey] = useState(0)
  const [fullStep, setFullStep] = useState(0)
  const timers = useRef<number[]>([])

  useEffect(() => {
    const list = timers.current
    return () => list.forEach((t) => window.clearTimeout(t))
  }, [])

  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms))
  }, [])

  const record = useCallback((event: LabEvent) => {
    const ids = questsDoneBy(event)
    if (ids.length) setDone((prev) => new Set([...prev, ...ids]))
  }, [])

  const showSnack = useCallback(
    (text: string, tone: Snack['tone']) => {
      const key = Date.now()
      setSnack({ key, text, tone })
      later(() => setSnack((s) => (s?.key === key ? null : s)), tone === 'bad' ? 4500 : 1800)
    },
    [later],
  )

  const run = useCallback(
    (action: Action) => {
      if (busy) return
      const r = perform(action, source, runtime)
      setBusy(action)
      setSnack(null)
      if (action === 'full') {
        setFullStep(0)
        const stepMs = ACTION_MS.full / (FULL_RESTART_STEPS.length + 1)
        for (let i = 1; i < FULL_RESTART_STEPS.length; i++) later(() => setFullStep(i), stepMs * i)
      }
      const ms = r.ok || action === 'full' ? ACTION_MS[action] : 350
      later(() => {
        setRuntime(r.runtime)
        setResult(r)
        setLines((prev) => [...prev, ...linesFor(r)].slice(-80))
        setBusy(null)
        if (action === 'reload' && r.ok) setFlashKey((k) => k + 1)
        if (!r.ok && r.state === 'kept') showSnack(`${ACTION_STYLE[action].label} rejected: the code doesn’t compile.`, 'bad')
        record({ type: 'action', result: r })
      }, ms)
    },
    [busy, source, runtime, later, record, showSnack],
  )

  // r and R, like flutter run. Ignored while typing in the phone's field.
  const runRef = useRef(run)
  useEffect(() => {
    runRef.current = run
  }, [run])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
      if (e.key === 'r') runRef.current('reload')
      else if (e.key === 'R') runRef.current('restart')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const edit = (id: ChangeId) =>
    setSource((s) => ({ ...s, [id]: (s[id] + 1) % CHANGES[id].options.length }))

  const onBuzz = () => {
    const b = buzz(runtime)
    record({ type: 'buzz', ok: b.ok })
    if (b.ok) {
      setBuzzKey((k) => k + 1)
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(60)
      showSnack('Bzzz. The native plugin answered.', 'good')
    } else {
      showSnack(b.message, 'bad')
      setLines((prev) => [
        ...prev,
        { text: 'E/flutter: Unhandled Exception:', tone: 'bad' as const },
        { text: b.message, tone: 'bad' as const },
      ].slice(-80))
    }
  }

  const resetLab = () => {
    timers.current.forEach((t) => window.clearTimeout(t))
    timers.current = []
    setSource(INITIAL_SOURCE)
    setRuntime(createRuntime())
    setBusy(null)
    setResult(null)
    setLines(BOOT_LINES)
    setDone(new Set())
    setSnack(null)
  }

  const view = viewOf(runtime)
  const needed = runtime.running ? neededAction(source, runtime) : 'full'

  const actionBar = (
    <div
      className={cn(
        'fixed inset-x-0 bottom-0 z-30 border-t border-border-glow bg-bg-primary/90 backdrop-blur-md px-3 pt-2.5',
        'pb-[max(env(safe-area-inset-bottom),10px)]',
        'lg:static lg:z-auto lg:border-0 lg:bg-transparent lg:backdrop-blur-none lg:p-0',
      )}
    >
      <p className="text-center text-[11px] text-text-dim mb-2 lg:text-left lg:text-xs" aria-live="polite">
        {pendingText(source, runtime.running, needed)}
      </p>
      <div className="grid grid-cols-3 gap-2 max-w-md mx-auto lg:max-w-none">
        {(['reload', 'restart', 'full'] as const).map((a) => {
          const style = ACTION_STYLE[a]
          const Icon = ACTION_ICONS[a]
          const isNeeded = needed === a && source.typo === 0
          return (
            <button
              key={a}
              type="button"
              onClick={() => run(a)}
              disabled={busy !== null}
              aria-keyshortcuts={style.key}
              className={cn(
                'relative flex flex-col items-center justify-center gap-1 rounded-xl border px-2 py-2.5 text-xs sm:text-sm font-semibold transition-all cursor-pointer',
                'disabled:cursor-wait disabled:opacity-60 hover:bg-white/5 active:scale-[0.98]',
              )}
              style={{
                borderColor: isNeeded ? style.color : 'var(--color-border-glow)',
                boxShadow: isNeeded ? `0 0 0 1px ${style.color}, 0 0 18px ${style.color}40` : undefined,
                color: style.color,
              }}
            >
              <Icon size={17} className={cn(busy === a && 'motion-safe:animate-pulse')} />
              <span className="leading-tight">{style.label}</span>
              {style.key && (
                <kbd className="hidden lg:block absolute top-1.5 right-2 text-[10px] font-mono text-text-dim">
                  {style.key}
                </kbd>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )

  return (
    <div className="pb-32 lg:pb-0">
      <style>{KEYFRAMES}</style>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start lg:gap-8">
        <div className="order-2 lg:order-1 space-y-6 min-w-0">
          <CodePanel source={source} runtime={runtime} onEdit={edit} />
          <ResultCard result={result} />
          <Console lines={lines} />
        </div>
        <div className="order-1 lg:order-2 space-y-5 lg:sticky lg:top-6">
          <div className="mx-auto w-full max-w-[230px] sm:max-w-[260px] lg:max-w-[280px]">
            <LabPhone
              runtime={runtime}
              view={view}
              busy={busy}
              flashKey={flashKey}
              buzzKey={buzzKey}
              fullStep={fullStep}
              snack={snack}
              onTap={() => setRuntime((rt) => tap(rt))}
              onName={(n) => setRuntime((rt) => setName(rt, n))}
              onBuzz={onBuzz}
            />
          </div>
          {actionBar}
          <Quests done={done} />
          <button
            type="button"
            onClick={resetLab}
            className="inline-flex items-center gap-1.5 text-xs text-text-dim hover:text-white transition-colors cursor-pointer"
          >
            <RotateCcw size={13} />
            Start the lab over
          </button>
        </div>
      </div>
      <LearnSection />
    </div>
  )
}

export default HotReloadLab
