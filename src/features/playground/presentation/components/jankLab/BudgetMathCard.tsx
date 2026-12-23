import React from 'react'
import { cn } from '@core/utils/cn'
import { budgetMath, type BudgetSettings } from '../../jankLab/budgetMath'

const fmt = (ms: number) => (Number.isInteger(ms) ? `${ms}` : ms.toFixed(1))
/** "an 81 ms frame", "a 60 ms frame". */
const article = (n: number) => {
  const s = String(Math.round(n))
  return s.startsWith('8') || s === '11' || s === '18' ? 'an' : 'a'
}

/** One frame drawn as vsync slots, with the work filling them. */
const FrameRow: React.FC<{ label: string; workMs: number; budgetMs: number; slots: number; tone: 'ok' | 'over' | 'spike' }> = ({
  label,
  workMs,
  budgetMs,
  slots,
  tone,
}) => {
  const fill = Math.min(1, workMs / (budgetMs * slots))
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="text-white font-medium">{label}</span>
        <span className="font-mono text-text-dim tabular-nums">
          {fmt(workMs)} ms · {Math.max(1, Math.ceil(workMs / budgetMs - 1e-9))} vsync
          {Math.ceil(workMs / budgetMs - 1e-9) > 1 ? 's' : ''}
        </span>
      </div>
      <div className="relative mt-1.5 h-6 rounded-md overflow-hidden border border-border-glow bg-white/[0.03]">
        <div
          className={cn(
            'absolute inset-y-0 left-0 transition-[width] duration-300',
            tone === 'ok' && 'bg-[#10b981]/70',
            tone === 'over' && 'bg-[#f59e0b]/75',
            tone === 'spike' && 'bg-[#ef4444]/75',
          )}
          style={{ width: `${fill * 100}%` }}
        />
        {Array.from({ length: slots - 1 }, (_, i) => (
          <div
            key={i}
            className="absolute inset-y-0 border-l border-dashed border-white/50"
            style={{ left: `${((i + 1) / slots) * 100}%` }}
          />
        ))}
      </div>
    </div>
  )
}

// Answers "what do these settings cost?", with the same numbers as the code pad.
export const BudgetMathCard: React.FC<{ settings: BudgetSettings }> = ({ settings }) => {
  const m = budgetMath(settings)
  const slots = Math.min(8, Math.max(2, m.vsyncsPerFrame, m.spike?.vsyncs ?? 1))
  const B = fmt(m.budgetMs)

  let verdict: string
  let tone: 'good' | 'warn' | 'bad'
  if (settings.offload) {
    tone = 'good'
    verdict = m.background
      ? `The UI thread does no extra work, so every frame can make the ${B} ms budget. The background thread runs the ${m.background.jobMs} ms job about ${Math.round(m.background.jobsPerSecond)} times a second${m.background.keepsUp ? '' : ', slower than the frames, so results arrive later, but the list stays smooth'}.`
      : `Nothing to move yet. Add some work per frame, or turn on Spikes.`
  } else if (m.spike) {
    tone = m.spike.frozenMs >= 50 ? 'bad' : 'warn'
    verdict = `Once a second ${article(m.spike.workMs)} ${m.spike.workMs} ms frame freezes the list for ${Math.round(m.spike.frozenMs)} ms, ${m.spike.vsyncs - 1} missed frame${m.spike.vsyncs - 1 === 1 ? '' : 's'} in a row. The average still reads ${Math.round(m.fps)} fps, so an fps counter hides it, but on a moving list the eye catches the stop.`
  } else if (m.vsyncsPerFrame === 1) {
    tone = 'good'
    verdict = `Fits: ${fmt(m.uiWorkMs)} ms of work in a ${B} ms frame leaves ${fmt(m.headroomMs)} ms for layout and drawing, which real frames need too.`
  } else {
    tone = 'bad'
    verdict = `Over budget: every frame takes ${m.vsyncsPerFrame} vsyncs, so the list moves at ${fmt(m.steadyFps)} fps and every frame stutters.`
  }

  // Splitting the spike into frame-sized pieces is the other fix.
  const chunk = m.spike && m.headroomMs > 2 ? Math.ceil((m.spike.workMs - m.uiWorkMs) / (m.headroomMs - 1)) : 0

  return (
    <div className="rounded-xl border border-border-subtle bg-bg-card p-4 space-y-4">
      <div>
        <p className="text-sm font-medium text-white">Frame budget math</p>
        <p className="text-xs text-text-dim mt-0.5">
          Is one janky frame a second OK? Here's what your settings cost at {settings.budgetHz} Hz. Dashed lines are
          vsyncs, {B} ms apart.
        </p>
      </div>

      <div className="space-y-3">
        <FrameRow
          label="Ordinary frame"
          workMs={m.uiWorkMs}
          budgetMs={m.budgetMs}
          slots={slots}
          tone={m.vsyncsPerFrame === 1 ? 'ok' : 'over'}
        />
        {m.spike && <FrameRow label="Spike frame" workMs={m.spike.workMs} budgetMs={m.budgetMs} slots={slots} tone="spike" />}
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        {[
          { label: 'Frames a second', value: `${Math.round(m.fps)} / ${settings.budgetHz}` },
          { label: 'Missed a second', value: `${Math.round(m.missedPerSecond)}` },
          {
            label: 'Longest freeze',
            value: m.spike
              ? `${Math.round(m.spike.frozenMs)} ms`
              : m.vsyncsPerFrame > 1
                ? `${Math.round(m.vsyncsPerFrame * m.budgetMs)} ms`
                : 'none',
          },
        ].map((item) => (
          <div key={item.label} className="rounded-lg bg-white/[0.04] px-2 py-2">
            <p className="font-mono text-base text-white tabular-nums">{item.value}</p>
            <p className="text-[11px] text-text-dim mt-0.5">{item.label}</p>
          </div>
        ))}
      </div>

      <p
        className={cn(
          'text-sm leading-relaxed rounded-lg px-3 py-2.5 border',
          tone === 'good' && 'border-[#10b981]/30 bg-[#10b981]/10 text-[#a7f3d0]',
          tone === 'warn' && 'border-[#f59e0b]/30 bg-[#f59e0b]/10 text-[#fde68a]',
          tone === 'bad' && 'border-[#ef4444]/30 bg-[#ef4444]/10 text-[#fecaca]',
        )}
      >
        {verdict}
      </p>
      {m.spike && (
        <p className="text-xs text-text-dim leading-relaxed">
          Two ways out: move the heavy job to a background thread (the switch above), or
          {chunk > 0
            ? ` split it into about ${chunk} pieces under ${fmt(m.headroomMs - 1)} ms each and run one piece per frame.`
            : ' split it into pieces, though at this much work per frame there is no room left in the budget for them.'}{' '}
          Image decoding and JSON parsing are the usual suspects.
        </p>
      )}
      <p className="text-[11px] text-text-dim">
        This counts only the work you add. Real frames also spend a few ms on layout and drawing, so they run out of
        budget sooner.
      </p>
    </div>
  )
}
