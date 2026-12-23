import React, { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { cn } from '@core/utils/cn'
import type { BudgetSettings } from '../../jankLab/budgetMath'
import { buildSample, frameworks, spikeComment, workComment, type FrameworkId } from '../../jankLab/codeSamples'
import { highlightLine, type TokenKind } from '../../jankLab/highlight'
import { ThreadTimeline } from './ThreadTimeline'

const TOKEN_CLASS: Record<TokenKind, string> = {
  plain: 'text-[#e2e8f0]',
  comment: 'text-[#7d8aa0] italic',
  string: 'text-[#fbbf24]',
  number: 'text-[#f472b6]',
  keyword: 'text-[#c084fc]',
  type: 'text-[#38bdf8]',
  annotation: 'text-[#34d399]',
}

interface CodePadProps {
  settings: BudgetSettings
  maxWorkMs: number
  framework: FrameworkId
  onFramework: (id: FrameworkId) => void
  onWorkMs: (ms: number) => void
  onSpikes: (on: boolean) => void
  onOffload: (on: boolean) => void
  offloadDisabled: boolean
}

const Chip: React.FC<{ on: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }> = ({
  on,
  disabled,
  onClick,
  children,
}) => (
  <button
    type="button"
    aria-pressed={on}
    disabled={disabled}
    onClick={onClick}
    className={cn(
      'rounded-full border px-3 py-1.5 text-xs transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
      on ? 'border-accent-emerald bg-accent-emerald/15 text-white' : 'border-border-glow text-text-dim hover:text-white',
    )}
  >
    {children}
  </button>
)

// The code behind the lab, written for each framework and rebuilt from the
// lab's settings. Lines that change light up for a moment.
export const CodePad: React.FC<CodePadProps> = ({
  settings,
  maxWorkMs,
  framework,
  onFramework,
  onWorkMs,
  onSpikes,
  onOffload,
  offloadDisabled,
}) => {
  const f = frameworks.find((x) => x.id === framework) ?? frameworks[0]
  const lines = buildSample(f.id, settings)
  const previous = useRef<{ id: FrameworkId; lines: string[] }>({ id: f.id, lines })
  const [changed, setChanged] = useState<Set<number>>(() => new Set())
  const [flashKey, setFlashKey] = useState(0)
  const [copied, setCopied] = useState(false)
  const code = lines.join('\n')
  // The lines whose comments carry the live numbers, repeated under the code
  // so they can be read on a phone without scrolling the code sideways.
  const notes = [workComment(settings), spikeComment(settings)]
    .filter(Boolean)
    .map((text) => ({ text, line: lines.findIndex((l) => l.includes(`// ${text}`)) }))
    .filter((n) => n.line >= 0)

  // Flash the lines a setting changed (not on a framework switch).
  useEffect(() => {
    const prev = previous.current
    const next = code.split('\n')
    previous.current = { id: f.id, lines: next }
    if (prev.id !== f.id) return
    const set = new Set<number>()
    next.forEach((line, i) => {
      if (prev.lines[i] !== line) set.add(i)
    })
    if (set.size === 0) return
    const id = requestAnimationFrame(() => {
      setChanged(set)
      setFlashKey((k) => k + 1)
    })
    return () => cancelAnimationFrame(id)
  }, [code, f.id])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="rounded-xl border border-border-subtle bg-bg-card overflow-hidden">
      <div className="p-4 pb-3">
        <p className="text-sm font-medium text-white">Code pad</p>
        <p className="text-xs text-text-dim mt-0.5">
          The same jank in real code. It rewrites itself as you change the settings, here or above.
        </p>

        <div role="tablist" aria-label="Framework" className="mt-3 flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
          {frameworks.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={x.id === f.id}
              onClick={() => onFramework(x.id)}
              className={cn(
                'flex-shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                x.id === f.id ? 'bg-white text-bg-primary' : 'bg-white/5 text-text-dim hover:text-white',
              )}
            >
              {x.label}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-2 text-xs text-text-dim min-w-[12rem] flex-1">
            <span className="flex-shrink-0">Work</span>
            <input
              type="range"
              min={0}
              max={maxWorkMs}
              step={1}
              value={settings.workMs}
              onChange={(e) => onWorkMs(Number(e.target.value))}
              className="flex-1 h-6 cursor-pointer accent-[#10b981]"
              aria-label="Work per frame"
            />
            <span className="font-mono text-white tabular-nums w-12 text-right">{settings.workMs} ms</span>
          </label>
          <div className="flex gap-2">
            <Chip on={settings.spikes} onClick={() => onSpikes(!settings.spikes)}>
              Spikes
            </Chip>
            <Chip on={settings.offload} disabled={offloadDisabled} onClick={() => onOffload(!settings.offload)}>
              Off the UI thread
            </Chip>
          </div>
        </div>
      </div>

      <div className="border-t border-border-subtle bg-[#08090e]">
        <div className="flex items-center justify-between px-4 py-2 border-b border-border-subtle">
          <span className="font-mono text-[11px] text-text-dim">{f.file}</span>
          <button
            type="button"
            onClick={copy}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-text-dim hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre className="overflow-x-auto py-3 text-[11.5px] sm:text-[12.5px] leading-[1.6] font-mono" aria-label={`${f.label} code`}>
          <code className="block min-w-max">
            {lines.map((line, i) => (
              <span
                key={changed.has(i) ? `${i}-${flashKey}` : i}
                className={cn('flex pr-4', changed.has(i) && 'jank-code-flash')}
              >
                <span className="select-none w-10 flex-shrink-0 pr-3 text-right text-[#475569]">{i + 1}</span>
                <span>
                  {line.length === 0
                    ? ' '
                    : highlightLine(line, f.language).map((token, j) => (
                        <span key={j} className={TOKEN_CLASS[token.kind]}>
                          {token.text}
                        </span>
                      ))}
                </span>
              </span>
            ))}
          </code>
        </pre>
      </div>

      <div className="border-t border-border-subtle px-4 py-3 space-y-1.5 text-xs">
        {notes.map((n) => (
          <p key={n.line} className="text-white">
            <span className="font-mono text-text-dim">Line {n.line + 1}:</span> {n.text}
          </p>
        ))}
        {settings.offload && (
          <p className="text-white">
            The heavy call now runs on another thread ({f.threads.background}), so the frame code only moves the
            list.
          </p>
        )}
        <p className="text-text-dim leading-relaxed">
          busyWork stands in for real work like parsing a big JSON file or decoding an image. Small helpers such as
          offsetFor() are left out to keep it short. To see dropped frames in your own {f.label.replace(' (this page)', '')} app:{' '}
          {f.measureWith}.
        </p>
      </div>

      <div className="border-t border-border-subtle p-4">
        <ThreadTimeline settings={settings} framework={f} />
      </div>
    </div>
  )
}
