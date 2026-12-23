import React from 'react'
import { Check, ExternalLink, X } from 'lucide-react'
import { ACTION_STYLE } from './labStyles'

type Cell = boolean | string

const ROWS: { label: string; cells: [Cell, Cell, Cell] }[] = [
  { label: 'Keeps state (your count, the text you typed)', cells: [true, false, false] },
  { label: 'Runs main() again', cells: [false, true, true] },
  { label: 'Runs field initialisers and initState() again', cells: [false, true, true] },
  { label: 'Picks up native code and new plugins', cells: [false, false, true] },
  { label: 'Usually takes', cells: ['Under a second', 'A few seconds', 'A minute or more'] },
  { label: 'With flutter run', cells: ['Press r', 'Press R', 'Stop, then run again'] },
]

const CANT_RELOAD = [
  'Changes to main() or initState(): they already ran, so the new code never runs. Hot restart.',
  'New starting values for fields, globals and static fields: the old values are kept as state. Hot restart.',
  'Turning an enum into a class (or back), or changing a generic type such as A<T> to A<T, V>. Hot restart.',
  'Native Kotlin, Java, Swift or Objective-C code, which includes adding a plugin. Full restart.',
  'Code that doesn’t compile: the reload is rejected and the app keeps running the old code. Fix it and reload.',
]

const CellView: React.FC<{ cell: Cell }> = ({ cell }) =>
  typeof cell === 'string' ? (
    <span className="text-white">{cell}</span>
  ) : cell ? (
    <Check size={16} className="text-[#34d399]" aria-label="Yes" />
  ) : (
    <X size={16} className="text-[#64748b]" aria-label="No" />
  )

export const LearnSection: React.FC = () => (
  <section className="mt-14 space-y-8" aria-labelledby="hr-learn">
    <div className="max-w-2xl">
      <p className="text-xs font-mono font-bold tracking-widest text-accent-emerald uppercase">// WHAT JUST HAPPENED</p>
      <h2 id="hr-learn" className="text-2xl sm:text-3xl font-extrabold font-display mt-2">
        Reload, restart, rebuild
      </h2>
      <p className="text-text-dim mt-3">
        Hot reload swaps your new Dart code into the app that is already running and rebuilds the widgets. Anything that
        lives in State survives, which is why your count stays. The catch is that code which only runs once, like main()
        or a field’s starting value, doesn’t run again.
      </p>
    </div>

    <div className="overflow-x-auto rounded-xl border border-border-glow">
      <table className="w-full min-w-[560px] text-sm text-left">
        <thead className="bg-white/[0.03]">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium text-text-dim">
              <span className="sr-only">Behaviour</span>
            </th>
            {(['reload', 'restart', 'full'] as const).map((a) => (
              <th key={a} scope="col" className="px-4 py-3 font-semibold" style={{ color: ACTION_STYLE[a].color }}>
                {ACTION_STYLE[a].label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row.label} className="border-t border-border-subtle">
              <th scope="row" className="px-4 py-3 font-normal text-text-dim">
                {row.label}
              </th>
              {row.cells.map((cell, i) => (
                <td key={i} className="px-4 py-3">
                  <CellView cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>

    <div className="grid gap-6 md:grid-cols-2">
      <div className="rounded-xl border border-border-glow bg-bg-card p-5">
        <h3 className="font-semibold font-display text-lg">When hot reload can’t show a change</h3>
        <ul className="mt-3 space-y-2.5 text-sm text-text-dim list-disc pl-5 marker:text-[#38bdf8]">
          {CANT_RELOAD.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
      <div className="rounded-xl border border-border-glow bg-bg-card p-5 space-y-3 text-sm text-text-dim">
        <h3 className="font-semibold font-display text-lg text-white">Not just Flutter</h3>
        <p>
          React Fast Refresh works the same way on the web: it keeps useState values in a function component while you
          edit it. Class components are remounted, and an edit it can’t handle falls back to a full page reload.
        </p>
        <p>
          This lab is a simulation that follows Flutter’s rules. The timings are shortened; real ones depend on your
          project and machine.
        </p>
        <a
          href="https://docs.flutter.dev/tools/hot-reload"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-accent-emerald hover:underline"
        >
          Flutter’s hot reload docs <ExternalLink size={13} />
        </a>
      </div>
    </div>
  </section>
)
