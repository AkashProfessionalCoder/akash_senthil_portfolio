import React from 'react'
import { cn } from '@core/utils/cn'
import { buildTimeline, type BudgetSettings } from '../../jankLab/budgetMath'
import type { Framework } from '../../jankLab/codeSamples'

const pct = (ms: number, span: number) => `${Math.min(100, (ms / span) * 100)}%`

// A picture of the first 100 ms with the current settings: which thread is
// busy when, and which vsyncs get a new frame. Worked out, not measured.
export const ThreadTimeline: React.FC<{ settings: BudgetSettings; framework: Framework }> = ({ settings, framework }) => {
  const t = buildTimeline(settings)
  const lanes = [
    { id: 'ui' as const, name: framework.threads.ui },
    { id: 'render' as const, name: framework.threads.render },
    ...(settings.offload ? [{ id: 'background' as const, name: framework.threads.background }] : []),
  ]
  const missed = t.vsyncs.filter((v) => !v.fresh).length

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <p className="text-sm font-medium text-white">Threads in {framework.label}, first 100 ms</p>
        <p className="text-xs font-mono text-text-dim">
          {missed === 0 ? 'every vsync gets a new frame' : `${missed} of ${t.vsyncs.length} vsyncs repeat an old frame`}
        </p>
      </div>

      <div className="mt-3 space-y-1.5">
        {/* Vsync row */}
        <div className="flex items-center gap-2">
          <span className="w-28 sm:w-36 flex-shrink-0 text-[11px] text-text-dim">Screen (vsync)</span>
          <div className="relative flex-1 h-5">
            {t.vsyncs.map((v) => (
              <span
                key={v.at}
                title={v.fresh ? 'New frame shown' : 'Old frame shown again'}
                className={cn(
                  'absolute top-0.5 -translate-x-1/2 h-4 w-1.5 rounded-sm',
                  v.fresh ? 'bg-[#10b981]' : 'bg-[#ef4444]',
                )}
                style={{ left: pct(v.at, t.spanMs) }}
              />
            ))}
          </div>
        </div>

        {lanes.map((lane) => (
          <div key={lane.id} className="flex items-center gap-2">
            <span className="w-28 sm:w-36 flex-shrink-0 text-[11px] text-white truncate" title={lane.name}>
              {lane.name}
            </span>
            <div className="relative flex-1 h-6 rounded bg-white/[0.04] overflow-hidden">
              {t.vsyncs.map((v) => (
                <span
                  key={v.at}
                  className="absolute inset-y-0 border-l border-dashed border-white/15"
                  style={{ left: pct(v.at, t.spanMs) }}
                />
              ))}
              {t.blocks
                .filter((b) => b.lane === lane.id && b.start < t.spanMs)
                .map((b, i) => {
                  const long = b.end - b.start > t.budgetMs
                  return (
                    <span
                      key={i}
                      className={cn(
                        'absolute inset-y-1 rounded-sm border border-black/30',
                        lane.id === 'render' && 'bg-[#38bdf8]/70',
                        lane.id === 'background' && (b.spike ? 'bg-[#c084fc]' : 'bg-[#a855f7]/70'),
                        lane.id === 'ui' && (b.spike ? 'bg-[#ef4444]' : long ? 'bg-[#f59e0b]' : 'bg-[#10b981]'),
                      )}
                      style={{ left: pct(b.start, t.spanMs), width: pct(Math.min(b.end, t.spanMs) - b.start, t.spanMs) }}
                    />
                  )
                })}
            </div>
          </div>
        ))}

        <div className="flex items-center gap-2 text-[10px] font-mono text-text-dim">
          <span className="w-28 sm:w-36 flex-shrink-0" />
          <div className="flex-1 flex justify-between">
            <span>0 ms</span>
            <span>50 ms</span>
            <span>100 ms</span>
          </div>
        </div>
      </div>

      <p className="mt-2 text-[11px] text-text-dim leading-relaxed">
        Green ticks are vsyncs that show a new frame, red ticks show the old one again. Worked out from your settings
        with 2 ms of base UI work and 3 ms of drawing per frame, not measured.
      </p>
    </div>
  )
}
