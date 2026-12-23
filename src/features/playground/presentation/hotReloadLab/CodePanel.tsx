import React from 'react'
import { CHANGES, type ChangeId, type Runtime, type Source, livenessOf } from './reloadEngine'
import { LIVENESS_STYLE } from './labStyles'

// The Dart code of the mock app. Strings are plain code; a ChangeId is a
// token you can tap to edit. Keep line 15 as the `return` line: the console's
// compile error points at it.
type Segment = string | ChangeId
const MAIN_DART: Segment[][] = [
  ['// lib/main.dart'],
  ['void main() {'],
  ['  runApp(CounterApp(flavor: ', 'flavor', '));'],
  ['}'],
  [''],
  ['class CounterState extends State<Counter> {'],
  ['  int _count = ', 'initial', ';'],
  [''],
  ['  void _add() {'],
  ['    setState(() => _count += ', 'step', ');'],
  ['  }'],
  [''],
  ['  @override'],
  ['  Widget build(BuildContext context) {'],
  ['    ', 'typo', ' Scaffold('],
  ['      appBar: AppBar('],
  ['        title: Text(', 'title', '),'],
  ['        backgroundColor: ', 'color', ','],
  ['      ),'],
  ['      body: Counter(_count),'],
  ['    );'],
  ['  }'],
  ['}'],
]
const PUBSPEC: Segment[][] = [['# pubspec.yaml'], ['dependencies:'], ['  flutter:'], ['    sdk: flutter'], ['  ', 'haptics']]

const KEYWORDS = new Set(['void', 'class', 'extends', 'int', 'final', 'return', 'Widget', 'override'])

// A very small highlighter: comments, strings, numbers and a few keywords.
const highlight = (text: string, key: string): React.ReactNode[] => {
  if (/^\s*(\/\/|#)/.test(text)) {
    return [
      <span key={key} className="text-[#64748b]">
        {text}
      </span>,
    ]
  }
  return text.split(/('[^']*'|\b\d+\b|\b[A-Za-z_]+\b)/).map((part, i) => {
    if (!part) return null
    let cls = ''
    if (part.startsWith("'")) cls = 'text-[#a5d6a7]'
    else if (/^\d+$/.test(part)) cls = 'text-[#f9a8d4]'
    else if (KEYWORDS.has(part)) cls = 'text-[#c4b5fd]'
    else if (/^[A-Z]/.test(part)) cls = 'text-[#7dd3fc]'
    return (
      <span key={`${key}-${i}`} className={cls}>
        {part}
      </span>
    )
  })
}

const tokenText = (id: ChangeId, source: Source) => {
  if (id === 'haptics') return source.haptics === 1 ? 'vibration: any' : '+ add vibration'
  return CHANGES[id].options[source[id]]
}

interface CodePanelProps {
  source: Source
  runtime: Runtime
  onEdit: (id: ChangeId) => void
}

const Token: React.FC<{ id: ChangeId } & CodePanelProps> = ({ id, source, runtime, onEdit }) => {
  const liveness = livenessOf(id, source, runtime)
  const style = LIVENESS_STYLE[liveness]
  const text = tokenText(id, source)
  const off = id === 'haptics' && source.haptics === 0
  return (
    <button
      type="button"
      onClick={() => onEdit(id)}
      title={CHANGES[id].label}
      aria-label={`${CHANGES[id].label}. Now ${text}. ${style.label}.`}
      className="relative inline rounded-[3px] px-[3px] -mx-[1px] cursor-pointer transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1"
      style={{
        color: liveness === 'error' ? style.color : off ? '#94a3b8' : '#f8fafc',
        background: liveness === 'live' ? 'rgba(255,255,255,0.05)' : `${style.color}1f`,
        textDecoration: 'underline',
        textDecorationStyle: liveness === 'error' ? 'wavy' : 'dashed',
        textDecorationColor: style.color,
        textUnderlineOffset: '4px',
        outlineColor: style.color,
      }}
    >
      {text}
      {liveness !== 'live' && (
        <span
          aria-hidden="true"
          className="absolute -top-1 -right-1 h-2 w-2 rounded-full motion-safe:animate-pulse"
          style={{ background: style.color }}
        />
      )}
    </button>
  )
}

const Lines: React.FC<{ lines: Segment[][]; start: number } & CodePanelProps> = ({ lines, start, ...props }) => (
  <>
    {lines.map((line, i) => (
      <div key={i} className="flex">
        <span aria-hidden="true" className="w-7 flex-shrink-0 select-none pr-3 text-right text-[#475569]">
          {start + i}
        </span>
        <span className="whitespace-pre">
          {line.map((seg, j) =>
            CHANGES[seg as ChangeId] ? (
              <Token key={j} id={seg as ChangeId} {...props} />
            ) : (
              <React.Fragment key={j}>{highlight(seg, `${i}-${j}`)}</React.Fragment>
            ),
          )}
        </span>
      </div>
    ))}
  </>
)

export const CodePanel: React.FC<CodePanelProps> = (props) => (
  <div className="rounded-xl border border-border-glow bg-terminal-bg overflow-hidden">
    <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-border-subtle bg-terminal-bar">
      <span className="text-xs font-mono text-text-dim">main.dart · pubspec.yaml</span>
      <span className="text-[11px] text-text-dim">Tap an underlined value to edit it</span>
    </div>
    <div className="overflow-x-auto px-3 py-4 font-mono text-[12px] sm:text-[13px] leading-[1.75]">
      <Lines lines={MAIN_DART} start={1} {...props} />
      <div className="h-4" />
      <Lines lines={PUBSPEC} start={1} {...props} />
    </div>
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 px-4 py-3 border-t border-border-subtle text-[11px] text-text-dim">
      {(['live', 'reload', 'restart', 'full'] as const).map((l) => (
        <li key={l} className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full" style={{ background: LIVENESS_STYLE[l].color }} />
          {LIVENESS_STYLE[l].label}
        </li>
      ))}
    </ul>
  </div>
)
