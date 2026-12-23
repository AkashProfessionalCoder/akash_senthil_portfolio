import React from 'react'
import { BatteryFull, Plus, Signal, Smartphone, Vibrate, Wifi, Zap } from 'lucide-react'
import { cn } from '@core/utils/cn'
import type { Action, AppView, Runtime } from './reloadEngine'
import { FULL_RESTART_STEPS } from './consoleLog'

export interface Snack {
  key: number
  text: string
  tone: 'good' | 'bad'
}

interface LabPhoneProps {
  runtime: Runtime
  view: AppView
  busy: Action | null
  /** Bumps on every finished hot reload, to replay the flash. */
  flashKey: number
  buzzKey: number
  fullStep: number
  snack: Snack | null
  onTap: () => void
  onName: (name: string) => void
  onBuzz: () => void
}

// The mock app, drawn with container query units so it scales with its
// column, like the Jank Lab phone.
export const LabPhone: React.FC<LabPhoneProps> = ({
  runtime,
  view,
  busy,
  flashKey,
  buzzKey,
  fullStep,
  snack,
  onTap,
  onName,
  onBuzz,
}) => {
  const { count, name } = runtime.state
  const icon = { width: '3.6cqw', height: '3.6cqw' }
  return (
    <div className="@container w-full">
      <div
        className={cn(
          'relative w-full aspect-[9/18.5] bg-[#16171d] shadow-2xl shadow-black/60 border border-white/10',
          // Two identical keyframes, swapped on each buzz, restart the shake
          // without remounting the phone.
          buzzKey > 0 &&
            (buzzKey % 2 ? 'motion-safe:animate-[hr-buzz-a_0.35s_ease-in-out]' : 'motion-safe:animate-[hr-buzz-b_0.35s_ease-in-out]'),
        )}
        style={{ borderRadius: '13cqw', padding: '2.6cqw' }}
      >
        <div
          className="relative h-full w-full overflow-hidden flex flex-col bg-[#fbf8fd] text-[#1c1b1f]"
          style={{ borderRadius: '10.6cqw' }}
        >
          {/* Status bar */}
          <div
            className="relative flex items-center justify-between font-medium flex-shrink-0"
            style={{ height: '9cqw', padding: '0 6cqw', fontSize: '3.6cqw', background: view.color, color: '#fff' }}
          >
            <span>9:41</span>
            <span
              aria-hidden="true"
              className="absolute left-1/2 -translate-x-1/2 rounded-full bg-[#16171d]"
              style={{ width: '3.6cqw', height: '3.6cqw', top: '2.6cqw' }}
            />
            <span className="flex items-center" style={{ gap: '1.2cqw' }}>
              <Signal style={icon} />
              <Wifi style={icon} />
              <BatteryFull style={{ width: '4.4cqw', height: '4.4cqw' }} />
            </span>
          </div>

          {/* App bar */}
          <div
            className="relative flex items-center flex-shrink-0 overflow-hidden transition-colors duration-300"
            style={{ height: '14cqw', padding: '0 5.5cqw', background: view.color, color: '#fff' }}
          >
            <span className="font-semibold truncate" style={{ fontSize: '6cqw' }}>
              {view.title}
            </span>
            {/* Flavor ribbon, set once in main() */}
            <span
              className="absolute font-bold uppercase tracking-wider text-center shadow"
              style={{
                top: '3.2cqw',
                right: '-8cqw',
                width: '30cqw',
                transform: 'rotate(45deg)',
                fontSize: '2.6cqw',
                padding: '0.6cqw 0',
                background: view.flavor === 'prod' ? '#1b5e20' : '#b71c1c',
                color: '#fff',
              }}
            >
              {view.flavor}
            </span>
          </div>

          {/* Body */}
          <div className="relative flex-1 flex flex-col items-center text-center" style={{ padding: '8cqw 7cqw' }}>
            <p className="text-[#49454f]" style={{ fontSize: '3.8cqw' }}>
              Taps so far
            </p>
            <p
              className="font-semibold tabular-nums leading-none transition-colors duration-300"
              style={{ fontSize: '17cqw', color: view.color, marginTop: '2cqw' }}
              aria-live="polite"
            >
              {count}
            </p>

            <label className="block w-full text-left" style={{ marginTop: '7cqw' }}>
              <span className="block text-[#49454f]" style={{ fontSize: '3.2cqw', marginBottom: '1.2cqw' }}>
                Your name
              </span>
              <input
                value={name}
                onChange={(e) => onName(e.target.value)}
                disabled={!runtime.running}
                placeholder="Type something"
                maxLength={20}
                // 16px on touch screens, so iOS doesn't zoom in on focus.
                className="w-full rounded-lg border bg-white outline-none text-[#1c1b1f] placeholder:text-[#9e9aa3] text-[4.2cqw] pointer-coarse:text-[16px]"
                style={{ padding: '2.4cqw 3cqw', borderColor: `${view.color}88` }}
              />
            </label>
            <p className="text-[#49454f] truncate w-full" style={{ fontSize: '3.8cqw', marginTop: '3cqw', minHeight: '5cqw' }}>
              {name ? `Hi, ${name}!` : ''}
            </p>

            {view.hasBuzzButton && (
              <button
                type="button"
                onClick={onBuzz}
                disabled={!runtime.running}
                className="inline-flex items-center rounded-full border font-medium cursor-pointer"
                style={{ marginTop: '3cqw', gap: '1.6cqw', padding: '2cqw 4.5cqw', fontSize: '3.8cqw', borderColor: view.color, color: view.color }}
              >
                <Vibrate style={{ width: '4.4cqw', height: '4.4cqw' }} />
                Buzz
              </button>
            )}

            <button
              type="button"
              onClick={onTap}
              disabled={!runtime.running}
              aria-label={`Add ${view.step}`}
              className="absolute flex items-center justify-center shadow-lg cursor-pointer active:scale-95 transition-transform"
              style={{
                right: '5.5cqw',
                bottom: '5.5cqw',
                width: '15cqw',
                height: '15cqw',
                borderRadius: '4.5cqw',
                background: view.color,
                color: '#fff',
              }}
            >
              <Plus style={{ width: '6.5cqw', height: '6.5cqw' }} />
              {view.step > 1 && (
                <span
                  className="absolute font-bold rounded-full bg-white"
                  style={{ top: '-1.6cqw', right: '-1.6cqw', fontSize: '2.8cqw', padding: '0.4cqw 1.4cqw', color: view.color }}
                >
                  +{view.step}
                </span>
              )}
            </button>

            {snack && (
              <div
                key={snack.key}
                role="status"
                className="absolute text-left text-white shadow-lg motion-safe:animate-[hr-snack_0.25s_ease-out]"
                style={{
                  left: '4cqw',
                  right: '4cqw',
                  bottom: '24cqw',
                  borderRadius: '2.4cqw',
                  padding: '2.6cqw 3.4cqw',
                  fontSize: '3.1cqw',
                  lineHeight: 1.35,
                  background: snack.tone === 'bad' ? '#b3261e' : '#313033',
                  fontFamily: snack.tone === 'bad' ? 'var(--font-mono)' : undefined,
                }}
              >
                {snack.text}
              </div>
            )}
          </div>

          {/* Hot reload: a quick flash and a thin bar, the app stays put */}
          {flashKey > 0 && (
            <div
              key={flashKey}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 motion-safe:animate-[hr-flash_0.6s_ease-out]"
              style={{ background: 'rgba(56, 189, 248, 0.14)' }}
            >
              <Zap className="text-[#0ea5e9]" style={{ width: '16cqw', height: '16cqw' }} />
            </div>
          )}
          {busy === 'reload' && (
            <div aria-hidden="true" className="absolute top-0 inset-x-0 h-[3px] overflow-hidden">
              <div className="h-full w-1/3 bg-[#38bdf8] motion-safe:animate-[hr-bar_0.5s_linear_infinite]" />
            </div>
          )}

          {/* Hot restart: the app goes away and comes back from main() */}
          {busy === 'restart' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#fbf8fd]" style={{ gap: '4cqw' }}>
              <div
                className="rounded-full border-[3px] border-[#fbbf24]/25 border-t-[#f59e0b] animate-spin"
                style={{ width: '10cqw', height: '10cqw' }}
              />
              <span className="text-[#49454f]" style={{ fontSize: '3.6cqw' }}>
                Restarting from main()
              </span>
            </div>
          )}

          {/* Full restart: the app is stopped and rebuilt */}
          {busy === 'full' && (
            <div
              className="absolute inset-0 flex flex-col justify-center bg-[#0b0c10] text-[#cbd5e1] font-mono"
              style={{ padding: '8cqw', gap: '2.4cqw', fontSize: '3cqw' }}
            >
              {FULL_RESTART_STEPS.slice(0, fullStep + 1).map((step) => (
                <span key={step} className="break-words">
                  {step}
                </span>
              ))}
              <span className="text-[#fb7185] motion-safe:animate-pulse">Building…</span>
            </div>
          )}

          {!runtime.running && !busy && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center text-center bg-[#0b0c10] text-[#cbd5e1]"
              style={{ padding: '10cqw', gap: '3cqw' }}
            >
              <Smartphone style={{ width: '10cqw', height: '10cqw' }} className="text-[#64748b]" />
              <span className="font-semibold text-white" style={{ fontSize: '4.6cqw' }}>
                App not running
              </span>
              <span style={{ fontSize: '3.4cqw' }}>The build failed. Fix the typo, then do a full restart.</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
