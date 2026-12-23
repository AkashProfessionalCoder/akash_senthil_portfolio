import React from 'react'
import { cn } from '@core/utils/cn'
import { frameworks, type FrameworkId } from '../../jankLab/codeSamples'

// The same question for every framework: where does the frame's work run,
// and how do you get heavy work off that thread?
export const FrameworkTable: React.FC<{ selected: FrameworkId; onSelect: (id: FrameworkId) => void }> = ({
  selected,
  onSelect,
}) => (
  <div className="rounded-xl border border-border-subtle bg-bg-card p-4">
    <p className="text-sm font-medium text-white">Same jank, every framework</p>
    <p className="text-xs text-text-dim mt-0.5">Tap a row to see its code above.</p>
    <div className="mt-3 hidden md:grid grid-cols-[9rem_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.5fr)] gap-x-4 px-3 pb-2 text-[10px] font-mono uppercase tracking-widest text-text-dim border-b border-border-subtle">
      <span>Framework</span>
      <span>Frame work runs on</span>
      <span>Move heavy work with</span>
      <span>Finger scroll while it's busy</span>
    </div>
    <ul className="mt-2 md:mt-0 space-y-2 md:space-y-0">
      {frameworks.map((f) => (
        <li key={f.id}>
          <button
            type="button"
            onClick={() => onSelect(f.id)}
            aria-pressed={selected === f.id}
            className={cn(
              'w-full text-left rounded-lg px-3 py-2.5 grid gap-1 md:gap-x-4 md:grid-cols-[9rem_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.5fr)] text-xs transition-colors cursor-pointer border',
              selected === f.id ? 'border-accent-emerald/40 bg-accent-emerald/10' : 'border-transparent hover:bg-white/[0.04]',
            )}
          >
            <span className="text-sm font-medium text-white">{f.label}</span>
            <span className="text-text-dim">
              <span className="md:hidden text-white/70">Runs on: </span>
              {f.threads.ui}
            </span>
            <span className="text-text-dim">
              <span className="md:hidden text-white/70">Move with: </span>
              {f.moveWith}
            </span>
            <span className="text-text-dim">
              <span className="md:hidden text-white/70">Scroll while busy: </span>
              {f.scrollWhenBusy}
              <span className="block mt-1 text-white/60">Measure it: {f.measureWith}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  </div>
)
