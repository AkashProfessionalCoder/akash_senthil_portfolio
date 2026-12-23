// Wires pointers, the arena and the recognizers together the way Flutter's
// GestureBinding does: on pointer down every listening recognizer joins, then
// the arena closes; moves go to whoever follows that pointer; on pointer up
// the arena is swept. Along the way it keeps a timeline of what happened and
// why, and a snapshot the page draws from. No DOM in here.

import { GestureArenaManager, type ArenaMember, type RecognizerId, type WinCause } from './arena'
import { PRECISE_SLOPS, TOUCH_SLOPS, kTouchSlop, slopsFor, type PointerKind, type Slops } from './constants'
import {
  DoubleTapRecognizer,
  HorizontalDragRecognizer,
  LongPressRecognizer,
  ScaleRecognizer,
  TapRecognizer,
  recognizerLabels,
  type GestureEffect,
  type Meter,
  type PointerSample,
  type Recognizer,
  type RecognizerContext,
  type Scheduler,
} from './recognizers'

export type SlopMode = 'auto' | 'touch' | 'mouse'

export type RecognizerStatus = 'off' | 'idle' | 'listening' | 'waiting' | 'won' | 'out'

export type LogTone = 'pointer' | 'join' | 'out' | 'claim' | 'win' | 'hold' | 'fire' | 'info'

export interface LogEntry {
  /** Milliseconds since the first finger of this gesture went down. */
  t: number
  tone: LogTone
  who?: RecognizerId
  text: string
}

export interface RowSnapshot {
  id: RecognizerId
  enabled: boolean
  status: RecognizerStatus
  reason: string
  meter: Meter | null
}

export interface Verdict {
  winner: RecognizerId | null
  text: string
}

export interface ArenaSnapshot {
  rows: RowSnapshot[]
  verdict: Verdict | null
  log: LogEntry[]
  pointers: { id: number; x: number; y: number; synthetic: boolean }[]
  /** The tap slop circle around the first finger. */
  ring: { x: number; y: number; r: number; crossed: boolean } | null
  active: boolean
}

export const RECOGNIZER_ORDER: RecognizerId[] = ['tap', 'doubleTap', 'longPress', 'horizontalDrag', 'scale']

const MAX_LOG = 60

export interface EngineOptions {
  scheduler: Scheduler
  enabled?: RecognizerId[]
  slopMode?: SlopMode
  onEffect?: (effect: GestureEffect) => void
  onChange?: () => void
}

interface TrackedPointer {
  x: number
  y: number
  startX: number
  startY: number
  kind: PointerKind
  synthetic: boolean
}

const effectNames: Partial<Record<GestureEffect['type'], [RecognizerId, string]>> = {
  tap: ['tap', 'onTap()'],
  tapCancel: ['tap', 'onTapCancel()'],
  doubleTap: ['doubleTap', 'onDoubleTap()'],
  longPress: ['longPress', 'onLongPress()'],
  longPressEnd: ['longPress', 'onLongPressUp()'],
  dragStart: ['horizontalDrag', 'onHorizontalDragStart()'],
  dragEnd: ['horizontalDrag', 'onHorizontalDragEnd()'],
  scaleStart: ['scale', 'onScaleStart()'],
  scaleEnd: ['scale', 'onScaleEnd()'],
}

const causeText: Record<WinCause, string> = {
  claimed: '',
  lastStanding: 'Last one standing',
  sweep: 'Arena swept',
}

export class GestureArenaEngine {
  readonly arena: GestureArenaManager
  private readonly scheduler: Scheduler
  private readonly recognizers: Recognizer[]
  private readonly enabled: Set<RecognizerId>
  private onEffect?: (effect: GestureEffect) => void
  private onChange?: () => void
  private slopMode: SlopMode
  /** Live pointers by our own id. Every touch gets a fresh id, like Flutter. */
  private readonly pointers = new Map<number, TrackedPointer>()
  /** Browser pointer id -> our id, while that pointer is down. */
  private readonly external = new Map<number, number>()
  private nextPointer = 1
  private readonly status = new Map<RecognizerId, { status: RecognizerStatus; reason: string }>()
  private log: LogEntry[] = []
  private verdict: Verdict | null = null
  private sessionStart = 0
  private sessionOpen = false
  private ringPointer: number | null = null
  private ringCrossed = false

  constructor(options: EngineOptions) {
    this.scheduler = options.scheduler
    this.enabled = new Set(options.enabled ?? RECOGNIZER_ORDER)
    this.slopMode = options.slopMode ?? 'auto'
    this.onEffect = options.onEffect
    this.onChange = options.onChange

    this.arena = new GestureArenaManager({
      onJoin: (_pointer, member) => {
        const current = this.statusOf(member.id).status
        if (current !== 'waiting' && current !== 'won') this.setStatus(member.id, 'listening', 'In the arena.')
      },
      onClose: (pointer, members) => {
        const names = members.map((m) => recognizerLabels[m.id]).join(', ')
        this.addLog('info', members.length ? `Arena for ${this.pointerName(pointer)} opened and closed with ${names}.` : `Nobody joined the arena for ${this.pointerName(pointer)}.`)
      },
      onDropOut: (_pointer, member, reason) => {
        this.setStatus(member.id, 'out', `Out: ${reason}.`)
        this.addLog('out', `${recognizerLabels[member.id]} dropped out: ${reason}.`, member.id)
      },
      onEagerClaim: (_pointer, member, reason) => {
        this.addLog('claim', `${recognizerLabels[member.id]} claimed the win: ${reason}.`, member.id)
      },
      onWin: (pointer, member, cause, reason, losers) => this.recordWin(pointer, member, cause, reason, losers),
      onHold: (pointer) => this.addLog('hold', `The arena for ${this.pointerName(pointer)} is held, so lifting can't settle it yet.`, 'doubleTap'),
      onRelease: (pointer) => this.addLog('hold', `The arena for ${this.pointerName(pointer)} is released.`, 'doubleTap'),
      onSweepBlocked: (pointer) => this.addLog('info', `The sweep of the arena for ${this.pointerName(pointer)} waits for the hold.`),
    })

    const ctx: RecognizerContext = {
      arena: this.arena,
      scheduler: this.scheduler,
      slops: (kind) => this.slopsFor(kind),
      slopName: (kind, which) => this.slopName(kind, which),
      emit: (effect) => this.emit(effect),
      note: (id, status, text) => {
        if (status !== 'info') this.setStatus(id, status, text)
        this.addLog(status === 'waiting' ? 'hold' : status === 'out' ? 'out' : 'info', `${recognizerLabels[id]}: ${text}`, id)
      },
      schedule: (fn, ms) =>
        this.scheduler.setTimeout(() => {
          fn()
          this.arena.flush()
          this.afterChange()
        }, ms),
    }

    this.recognizers = [
      new TapRecognizer(ctx),
      new DoubleTapRecognizer(ctx),
      new LongPressRecognizer(ctx),
      new HorizontalDragRecognizer(ctx),
      new ScaleRecognizer(ctx),
    ]
    for (const id of RECOGNIZER_ORDER) this.status.set(id, { status: this.enabled.has(id) ? 'idle' : 'off', reason: '' })
  }

  // --- configuration -------------------------------------------------------

  /** Swap the callbacks, e.g. from a React effect. */
  setHandlers(handlers: Pick<EngineOptions, 'onEffect' | 'onChange'>) {
    this.onEffect = handlers.onEffect
    this.onChange = handlers.onChange
  }

  isEnabled(id: RecognizerId) {
    return this.enabled.has(id)
  }

  /** Takes effect from the next touch, like rebuilding a GestureDetector. */
  setEnabled(id: RecognizerId, on: boolean) {
    if (on) this.enabled.add(id)
    else this.enabled.delete(id)
    if (!this.isActive()) this.setStatus(id, on ? 'idle' : 'off', '')
    this.onChange?.()
  }

  setEnabledSet(ids: readonly RecognizerId[]) {
    for (const id of RECOGNIZER_ORDER) this.setEnabled(id, ids.includes(id))
  }

  getSlopMode() {
    return this.slopMode
  }

  setSlopMode(mode: SlopMode) {
    this.slopMode = mode
    this.onChange?.()
  }

  slopsFor(kind: PointerKind): Slops {
    if (this.slopMode === 'touch') return TOUCH_SLOPS
    if (this.slopMode === 'mouse') return PRECISE_SLOPS
    return slopsFor(kind)
  }

  private slopName(kind: PointerKind, which: keyof Slops) {
    const precise = this.slopsFor(kind) === PRECISE_SLOPS
    if (which === 'hit') return precise ? 'kPrecisePointerHitSlop' : 'kTouchSlop'
    if (which === 'pan') return precise ? 'kPrecisePointerPanSlop' : 'kPanSlop'
    return precise ? 'kPrecisePointerScaleSlop' : 'kScaleSlop'
  }

  // --- pointer input -------------------------------------------------------

  pointerDown(externalId: number, x: number, y: number, kind: PointerKind = 'touch', synthetic = false) {
    if (this.external.has(externalId)) return
    if (!this.isActive()) this.startSession()
    const pointer = this.nextPointer++
    this.external.set(externalId, pointer)
    this.pointers.set(pointer, { x, y, startX: x, startY: y, kind, synthetic })
    if (this.ringPointer === null) {
      this.ringPointer = pointer
      this.ringCrossed = false
    }
    this.addLog('pointer', `${this.pointerName(pointer, true)} down${kind === 'mouse' ? ' (mouse)' : ''}.`)
    const sample: PointerSample = { pointer, x, y, kind }
    for (const recognizer of this.recognizers) {
      if (this.enabled.has(recognizer.id)) recognizer.addPointer(sample)
    }
    this.arena.close(pointer)
    this.arena.flush()
    this.afterChange()
  }

  pointerMove(externalId: number, x: number, y: number) {
    const pointer = this.external.get(externalId)
    const tracked = pointer === undefined ? undefined : this.pointers.get(pointer)
    if (pointer === undefined || !tracked) return
    tracked.x = x
    tracked.y = y
    if (pointer === this.ringPointer && !this.ringCrossed) {
      if (Math.hypot(x - tracked.startX, y - tracked.startY) > kTouchSlop) this.ringCrossed = true
    }
    this.dispatch('move', { pointer, x, y, kind: tracked.kind })
    this.arena.flush()
    this.afterChange()
  }

  pointerUp(externalId: number, x?: number, y?: number) {
    this.endPointer(externalId, 'up', x, y)
  }

  pointerCancel(externalId: number) {
    this.endPointer(externalId, 'cancel')
  }

  isDown(externalId: number) {
    return this.external.has(externalId)
  }

  private endPointer(externalId: number, type: 'up' | 'cancel', x?: number, y?: number) {
    const pointer = this.external.get(externalId)
    const tracked = pointer === undefined ? undefined : this.pointers.get(pointer)
    if (pointer === undefined || !tracked) return
    this.external.delete(externalId)
    if (x !== undefined && y !== undefined) {
      tracked.x = x
      tracked.y = y
    }
    this.pointers.delete(pointer)
    this.addLog('pointer', `${this.pointerName(pointer, true)} ${type === 'up' ? 'lifted' : 'cancelled'}.`)
    this.dispatch(type, { pointer, x: tracked.x, y: tracked.y, kind: tracked.kind })
    if (type === 'up') this.arena.sweep(pointer)
    this.arena.flush()
    if (pointer === this.ringPointer) this.ringPointer = null
    this.afterChange()
  }

  private dispatch(type: 'move' | 'up' | 'cancel', sample: PointerSample) {
    // Recognizers keep listening after they win, so everyone gets the event;
    // each one ignores pointers it doesn't follow.
    for (const recognizer of this.recognizers) recognizer.handleEvent(type, sample)
  }

  /** Stop everything at once, e.g. when the page goes away. */
  cancelAll() {
    for (const externalId of [...this.external.keys()]) this.pointerCancel(externalId)
    for (const recognizer of this.recognizers) recognizer.reset()
    this.arena.reset()
    this.pointers.clear()
    this.external.clear()
    this.afterChange()
  }

  // --- state ---------------------------------------------------------------

  isActive(): boolean {
    return this.pointers.size > 0 || this.arena.busy || this.recognizers.some((r) => r.pending)
  }

  snapshot(now = this.scheduler.now()): ArenaSnapshot {
    const ringPointer = this.ringPointer !== null ? this.pointers.get(this.ringPointer) : undefined
    return {
      rows: RECOGNIZER_ORDER.map((id, i) => {
        const s = this.statusOf(id)
        return {
          id,
          enabled: this.enabled.has(id),
          status: s.status,
          reason: s.reason,
          meter: s.status === 'off' || s.status === 'idle' ? null : this.recognizers[i].meter(now),
        }
      }),
      verdict: this.verdict,
      log: this.log,
      pointers: [...this.pointers.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y, synthetic: p.synthetic })),
      ring: ringPointer
        ? { x: ringPointer.startX, y: ringPointer.startY, r: kTouchSlop, crossed: this.ringCrossed }
        : null,
      active: this.isActive(),
    }
  }

  // --- bookkeeping ---------------------------------------------------------

  private startSession() {
    this.sessionOpen = true
    this.sessionStart = this.scheduler.now()
    this.log = []
    this.verdict = null
    this.pointerNames.clear()
    for (const id of RECOGNIZER_ORDER) this.setStatus(id, this.enabled.has(id) ? 'idle' : 'off', '')
    if (this.enabled.size === 0) this.addLog('info', 'Nothing is listening, so this touch goes nowhere.')
  }

  private afterChange() {
    if (this.sessionOpen && !this.isActive()) {
      this.sessionOpen = false
      if (!this.verdict) {
        this.verdict = {
          winner: null,
          text:
            this.enabled.size === 0
              ? 'Nobody won: no recognizer is listening. Turn one on.'
              : 'Nobody won: every recognizer dropped out, so this touch did nothing.',
        }
      }
      this.addLog('info', 'All arenas settled.')
    }
    this.onChange?.()
  }

  private recordWin(pointer: number, member: ArenaMember, cause: WinCause, reason: string, losers: readonly ArenaMember[]) {
    const label = recognizerLabels[member.id]
    const how = causeText[cause]
    const sentence = how ? `${how}: ${reason}` : reason.charAt(0).toUpperCase() + reason.slice(1)
    this.setStatus(member.id, 'won', `Won: ${sentence}.`)
    this.addLog('win', `${label} won the arena for ${this.pointerName(pointer)}. ${sentence}.`, member.id)
    for (const loser of losers) {
      this.setStatus(loser.id, 'out', `Lost: ${label} won the arena.`)
    }
    if (!this.verdict || this.verdict.winner !== member.id) {
      this.verdict = { winner: member.id, text: `${label} won. ${sentence}.` }
    }
  }

  private emit(effect: GestureEffect) {
    const named = effectNames[effect.type]
    if (named) {
      const late = effect.type === 'tap' && effect.delay > 20 ? Math.round(effect.delay) : 0
      this.addLog('fire', late ? `${named[1]} fired, ${late} ms after the finger lifted.` : `${named[1]} fired.`, named[0])
      if (late && this.verdict?.winner === 'tap') {
        this.verdict = { ...this.verdict, text: `${this.verdict.text} onTap() fired ${late} ms after the finger lifted.` }
      }
      if (effect.type === 'tapCancel' && this.verdict?.winner === 'tap') {
        this.verdict = { winner: null, text: 'Tap won, then the finger moved past 18 px, so the tap was cancelled.' }
      }
    }
    this.onEffect?.(effect)
  }

  private statusOf(id: RecognizerId) {
    return this.status.get(id) ?? { status: 'idle' as RecognizerStatus, reason: '' }
  }

  private setStatus(id: RecognizerId, status: RecognizerStatus, reason: string) {
    this.status.set(id, { status, reason })
  }

  private addLog(tone: LogTone, text: string, who?: RecognizerId) {
    const entry: LogEntry = { t: Math.max(0, this.scheduler.now() - this.sessionStart), tone, text, who }
    this.log = [...this.log, entry].slice(-MAX_LOG)
  }

  private readonly pointerNames = new Map<number, number>()

  /** "#1", "#2": pointers numbered in the order they landed this gesture. */
  private pointerName(pointer: number, capital = false) {
    let n = this.pointerNames.get(pointer)
    if (n === undefined) {
      n = this.pointerNames.size + 1
      this.pointerNames.set(pointer, n)
    }
    return `${capital ? 'Finger' : 'finger'} #${n}`
  }
}
