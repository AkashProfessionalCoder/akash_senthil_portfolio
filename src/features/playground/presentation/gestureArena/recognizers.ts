// Five gesture recognizers, modelled on Flutter's. Each joins the arena for
// the pointers it follows, watches them, and claims the win or drops out by
// the same rules (and thresholds) Flutter uses. They don't touch the DOM:
// time comes from an injected scheduler, so tests can run them on a fake clock.
//
// Simplified on purpose: tap, double tap, long press and horizontal drag
// follow only the first finger, and scale claims every finger's arena once it
// wins one. See the "This model vs Flutter" notes on the page.

import type { ArenaMember, GestureArenaManager, RecognizerId } from './arena'
import {
  kDoubleTapSlop,
  kDoubleTapTimeout,
  kDoubleTapTouchSlop,
  kLongPressTimeout,
  kTouchSlop,
  type PointerKind,
  type Slops,
} from './constants'

export interface PointerSample {
  pointer: number
  x: number
  y: number
  kind: PointerKind
}

export interface Scheduler {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/** What a recognizer reports when it fires, like a GestureDetector callback. */
export type GestureEffect =
  | { type: 'tap'; x: number; y: number; /** How long after the lift it fired. */ delay: number }
  | { type: 'tapCancel' }
  | { type: 'doubleTap'; x: number; y: number }
  | { type: 'longPress'; x: number; y: number }
  | { type: 'longPressEnd' }
  | { type: 'dragStart'; x: number; y: number }
  | { type: 'dragUpdate'; dx: number }
  | { type: 'dragEnd'; dx: number; velocityX: number }
  | { type: 'scaleStart'; x: number; y: number }
  | { type: 'scaleUpdate'; scale: number; dx: number; dy: number }
  | { type: 'scaleEnd' }

export interface Meter {
  value: number
  max: number
  label: string
}

export interface RecognizerContext {
  readonly arena: GestureArenaManager
  readonly scheduler: Scheduler
  slops(kind: PointerKind): Slops
  /** Name of the constant behind a slop, for the reasons we show. */
  slopName(kind: PointerKind, which: keyof Slops): string
  emit(effect: GestureEffect): void
  /** Status note from a recognizer: waiting on something, or out after winning. */
  note(id: RecognizerId, status: 'waiting' | 'out' | 'info', text: string): void
  /** Schedules work that changes state; the engine refreshes after it runs. */
  schedule(fn: () => void, ms: number): unknown
}

export interface Recognizer extends ArenaMember {
  /** Pointer down: join this pointer's arena if this recognizer follows it. */
  addPointer(event: PointerSample): void
  handleEvent(type: 'move' | 'up' | 'cancel', event: PointerSample): void
  meter(now: number): Meter | null
  /** True while waiting on a timer or holding an arena. */
  readonly pending: boolean
  reset(): void
}

const distance = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by)
export const px = (value: number) => `${Math.round(value)} px`
const ms = (value: number) => `${Math.round(value)} ms`

export const recognizerFlutterNames: Record<RecognizerId, string> = {
  tap: 'TapGestureRecognizer',
  doubleTap: 'DoubleTapGestureRecognizer',
  longPress: 'LongPressGestureRecognizer',
  horizontalDrag: 'HorizontalDragGestureRecognizer',
  scale: 'ScaleGestureRecognizer',
}

export const recognizerLabels: Record<RecognizerId, string> = {
  tap: 'Tap',
  doubleTap: 'Double tap',
  longPress: 'Long press',
  horizontalDrag: 'Horizontal drag',
  scale: 'Scale',
}

// ---------------------------------------------------------------------------

export class TapRecognizer implements Recognizer {
  readonly id = 'tap' as const
  private readonly ctx: RecognizerContext
  private primary: number | null = null
  private startX = 0
  private startY = 0
  private moved = 0
  private won = false
  private up: PointerSample | null = null
  private upAt = 0

  constructor(ctx: RecognizerContext) {
    this.ctx = ctx
  }

  get pending() {
    return false
  }

  addPointer(event: PointerSample) {
    if (this.primary !== null) return
    this.primary = event.pointer
    this.startX = event.x
    this.startY = event.y
    this.moved = 0
    this.won = false
    this.up = null
    this.ctx.arena.add(event.pointer, this)
  }

  handleEvent(type: 'move' | 'up' | 'cancel', event: PointerSample) {
    if (event.pointer !== this.primary) return
    const pointer = this.primary
    if (type === 'move') {
      this.moved = Math.max(this.moved, distance(event.x, event.y, this.startX, this.startY))
      if (this.moved <= kTouchSlop) return
      const why = `the finger moved ${px(this.moved)}, past the ${kTouchSlop} px a tap allows (kTouchSlop)`
      if (this.won) {
        this.reset()
        this.ctx.emit({ type: 'tapCancel' })
        this.ctx.note(this.id, 'out', `Won, then cancelled: ${why}`)
      } else {
        this.ctx.arena.resolve(pointer, this, 'rejected', why)
      }
    } else if (type === 'up') {
      this.up = event
      this.upAt = this.ctx.scheduler.now()
      if (this.won) this.fire()
      else this.ctx.note(this.id, 'waiting', 'Lifted inside the slop. Waiting for the arena to decide.')
    } else if (this.won) {
      this.reset()
    } else {
      this.ctx.arena.resolve(pointer, this, 'rejected', 'the pointer was cancelled')
    }
  }

  acceptGesture(pointer: number) {
    if (pointer !== this.primary) return
    this.won = true
    if (this.up) this.fire()
  }

  rejectGesture(pointer: number) {
    if (pointer === this.primary) this.reset()
  }

  meter(): Meter | null {
    if (this.primary === null) return null
    return { value: this.moved, max: kTouchSlop, label: `${px(this.moved)} of ${kTouchSlop} px slop` }
  }

  private fire() {
    const up = this.up
    const delay = this.ctx.scheduler.now() - this.upAt
    this.reset()
    if (up) this.ctx.emit({ type: 'tap', x: up.x, y: up.y, delay })
  }

  reset() {
    this.primary = null
    this.won = false
    this.up = null
  }
}

// ---------------------------------------------------------------------------

interface FirstTap {
  pointer: number
  x: number
  y: number
  upAt: number
}

export class DoubleTapRecognizer implements Recognizer {
  readonly id = 'doubleTap' as const
  private readonly ctx: RecognizerContext
  private firstTap: FirstTap | null = null
  private tracker: { pointer: number; x: number; y: number; moved: number } | null = null
  private timer: unknown = null

  constructor(ctx: RecognizerContext) {
    this.ctx = ctx
  }

  get pending() {
    return this.firstTap !== null
  }

  addPointer(event: PointerSample) {
    if (this.tracker) return
    if (this.firstTap) {
      const gap = distance(event.x, event.y, this.firstTap.x, this.firstTap.y)
      if (gap > kDoubleTapSlop) {
        this.ctx.note(
          this.id,
          'info',
          `The second touch landed ${px(gap)} from the first, more than ${kDoubleTapSlop} px (kDoubleTapSlop), so it is ignored.`,
        )
        return
      }
    }
    this.tracker = { pointer: event.pointer, x: event.x, y: event.y, moved: 0 }
    this.ctx.arena.add(event.pointer, this)
  }

  handleEvent(type: 'move' | 'up' | 'cancel', event: PointerSample) {
    const tracker = this.tracker
    if (!tracker || event.pointer !== tracker.pointer) return
    if (type === 'move') {
      tracker.moved = Math.max(tracker.moved, distance(event.x, event.y, tracker.x, tracker.y))
      if (tracker.moved > kDoubleTapTouchSlop) {
        this.rejectTracker(`the finger moved ${px(tracker.moved)}, past ${kDoubleTapTouchSlop} px (kDoubleTapTouchSlop)`)
      }
    } else if (type === 'cancel') {
      this.rejectTracker('the pointer was cancelled')
    } else if (!this.firstTap) {
      this.registerFirstTap(tracker)
    } else {
      this.completeDoubleTap(tracker, event)
    }
  }

  private registerFirstTap(tracker: NonNullable<DoubleTapRecognizer['tracker']>) {
    this.tracker = null
    this.firstTap = { pointer: tracker.pointer, x: tracker.x, y: tracker.y, upAt: this.ctx.scheduler.now() }
    this.ctx.arena.hold(tracker.pointer)
    this.timer = this.ctx.schedule(() => this.windowClosed(), kDoubleTapTimeout)
    this.ctx.note(this.id, 'waiting', `First tap done. Holding the arena for ${kDoubleTapTimeout} ms in case a second tap comes.`)
  }

  private completeDoubleTap(tracker: NonNullable<DoubleTapRecognizer['tracker']>, up: PointerSample) {
    const first = this.firstTap
    if (!first) return
    const gap = this.ctx.scheduler.now() - first.upAt
    this.clearTimer()
    this.firstTap = null
    this.tracker = null
    const why = `the second tap came ${ms(gap)} after the first, inside ${kDoubleTapTimeout} ms (kDoubleTapTimeout)`
    this.ctx.arena.resolve(first.pointer, this, 'accepted', why)
    this.ctx.arena.resolve(tracker.pointer, this, 'accepted', why)
    this.ctx.arena.release(first.pointer)
    this.ctx.emit({ type: 'doubleTap', x: up.x, y: up.y })
  }

  private windowClosed() {
    this.timer = null
    const first = this.firstTap
    if (!first) return
    this.firstTap = null
    const why = `no second tap within ${kDoubleTapTimeout} ms (kDoubleTapTimeout)`
    const second = this.tracker
    this.tracker = null
    if (second) this.ctx.arena.resolve(second.pointer, this, 'rejected', why)
    this.ctx.arena.resolve(first.pointer, this, 'rejected', why)
    this.ctx.arena.release(first.pointer)
  }

  private rejectTracker(why: string) {
    const tracker = this.tracker
    if (!tracker) return
    this.tracker = null
    this.ctx.arena.resolve(tracker.pointer, this, 'rejected', why)
    // The second tap failed, so the whole double tap is off.
    this.giveUpFirstTap(`the second tap failed: ${why}`)
  }

  private giveUpFirstTap(why: string) {
    const first = this.firstTap
    if (!first) return
    this.firstTap = null
    this.clearTimer()
    this.ctx.arena.resolve(first.pointer, this, 'rejected', why)
    this.ctx.arena.release(first.pointer)
  }

  acceptGesture() {
    // Double tap only reports on the second lift, which it resolves itself.
  }

  rejectGesture(pointer: number) {
    if (this.tracker?.pointer === pointer) {
      this.tracker = null
      this.giveUpFirstTap('another gesture won the second touch')
    } else if (this.firstTap?.pointer === pointer) {
      this.firstTap = null
      this.clearTimer()
      this.ctx.arena.release(pointer)
    }
  }

  meter(now: number): Meter | null {
    if (this.firstTap) {
      const waited = Math.min(now - this.firstTap.upAt, kDoubleTapTimeout)
      return { value: waited, max: kDoubleTapTimeout, label: `${ms(waited)} of ${kDoubleTapTimeout} ms window` }
    }
    if (this.tracker) {
      return {
        value: this.tracker.moved,
        max: kDoubleTapTouchSlop,
        label: `${px(this.tracker.moved)} of ${kDoubleTapTouchSlop} px slop`,
      }
    }
    return null
  }

  private clearTimer() {
    if (this.timer !== null) this.ctx.scheduler.clearTimeout(this.timer)
    this.timer = null
  }

  reset() {
    this.clearTimer()
    this.firstTap = null
    this.tracker = null
  }
}

// ---------------------------------------------------------------------------

export class LongPressRecognizer implements Recognizer {
  readonly id = 'longPress' as const
  private readonly ctx: RecognizerContext
  private primary: number | null = null
  private startX = 0
  private startY = 0
  private downAt = 0
  private moved = 0
  private timer: unknown = null
  private won = false
  private deadlinePassed = false
  private fired = false

  constructor(ctx: RecognizerContext) {
    this.ctx = ctx
  }

  get pending() {
    return this.timer !== null
  }

  addPointer(event: PointerSample) {
    if (this.primary !== null) return
    this.primary = event.pointer
    this.startX = event.x
    this.startY = event.y
    this.downAt = this.ctx.scheduler.now()
    this.moved = 0
    this.won = false
    this.deadlinePassed = false
    this.fired = false
    this.ctx.arena.add(event.pointer, this)
    this.timer = this.ctx.schedule(() => this.deadline(), kLongPressTimeout)
  }

  private deadline() {
    this.timer = null
    this.deadlinePassed = true
    if (this.primary === null) return
    this.ctx.arena.resolve(this.primary, this, 'accepted', `the finger stayed put for ${kLongPressTimeout} ms (kLongPressTimeout)`)
    if (this.won) this.fire()
  }

  handleEvent(type: 'move' | 'up' | 'cancel', event: PointerSample) {
    if (event.pointer !== this.primary) return
    const pointer = this.primary
    const heldFor = this.ctx.scheduler.now() - this.downAt
    if (type === 'move') {
      this.moved = Math.max(this.moved, distance(event.x, event.y, this.startX, this.startY))
      // Once accepted, a long press keeps going however far the finger moves.
      if (!this.won && this.moved > kTouchSlop) {
        this.ctx.arena.resolve(
          pointer,
          this,
          'rejected',
          `the finger moved ${px(this.moved)} after ${ms(heldFor)}, before the ${kLongPressTimeout} ms deadline`,
        )
      }
    } else if (type === 'up') {
      if (this.fired) {
        this.reset()
        this.ctx.emit({ type: 'longPressEnd' })
      } else if (this.won) {
        this.reset()
        this.ctx.note(this.id, 'out', `Won early, but you lifted after ${ms(heldFor)}, before ${kLongPressTimeout} ms, so it never fired.`)
      } else {
        this.ctx.arena.resolve(pointer, this, 'rejected', `you lifted after ${ms(heldFor)}, before ${kLongPressTimeout} ms`)
      }
    } else if (this.won) {
      this.reset()
    } else {
      this.ctx.arena.resolve(pointer, this, 'rejected', 'the pointer was cancelled')
    }
  }

  acceptGesture(pointer: number) {
    if (pointer !== this.primary) return
    this.won = true
    if (this.deadlinePassed) this.fire()
  }

  rejectGesture(pointer: number) {
    if (pointer === this.primary) this.reset()
  }

  private fire() {
    if (this.fired) return
    this.fired = true
    this.ctx.emit({ type: 'longPress', x: this.startX, y: this.startY })
  }

  meter(now: number): Meter | null {
    if (this.primary === null) return null
    const held = this.fired ? kLongPressTimeout : Math.min(now - this.downAt, kLongPressTimeout)
    return { value: held, max: kLongPressTimeout, label: `${ms(held)} of ${kLongPressTimeout} ms` }
  }

  reset() {
    if (this.timer !== null) this.ctx.scheduler.clearTimeout(this.timer)
    this.timer = null
    this.primary = null
    this.won = false
    this.fired = false
    this.deadlinePassed = false
  }
}

// ---------------------------------------------------------------------------

export class HorizontalDragRecognizer implements Recognizer {
  readonly id = 'horizontalDrag' as const
  private readonly ctx: RecognizerContext
  private primary: number | null = null
  private kind: PointerKind = 'touch'
  private startX = 0
  private startY = 0
  private dx = 0
  private won = false
  private samples: { x: number; t: number }[] = []

  constructor(ctx: RecognizerContext) {
    this.ctx = ctx
  }

  get pending() {
    return false
  }

  addPointer(event: PointerSample) {
    if (this.primary !== null) return
    this.primary = event.pointer
    this.kind = event.kind
    this.startX = event.x
    this.startY = event.y
    this.dx = 0
    this.won = false
    this.samples = [{ x: event.x, t: this.ctx.scheduler.now() }]
    this.ctx.arena.add(event.pointer, this)
  }

  handleEvent(type: 'move' | 'up' | 'cancel', event: PointerSample) {
    if (event.pointer !== this.primary) return
    const pointer = this.primary
    if (type === 'move') {
      this.dx = event.x - this.startX
      const now = this.ctx.scheduler.now()
      this.samples.push({ x: event.x, t: now })
      this.samples = this.samples.filter((s) => now - s.t <= 100)
      if (this.won) {
        this.ctx.emit({ type: 'dragUpdate', dx: this.dx })
        return
      }
      const slop = this.ctx.slops(this.kind).hit
      if (Math.abs(this.dx) > slop) {
        this.ctx.arena.resolve(
          pointer,
          this,
          'accepted',
          `the finger moved ${px(Math.abs(this.dx))} sideways, past ${slop} px (${this.ctx.slopName(this.kind, 'hit')})`,
        )
      }
    } else if (type === 'up') {
      if (this.won) {
        const velocityX = this.velocity()
        const dx = this.dx
        this.reset()
        this.ctx.emit({ type: 'dragEnd', dx, velocityX })
      } else {
        this.ctx.arena.resolve(pointer, this, 'rejected', `you lifted after only ${px(Math.abs(this.dx))} sideways`)
      }
    } else if (this.won) {
      const dx = this.dx
      this.reset()
      this.ctx.emit({ type: 'dragEnd', dx, velocityX: 0 })
    } else {
      this.ctx.arena.resolve(pointer, this, 'rejected', 'the pointer was cancelled')
    }
  }

  private velocity() {
    const first = this.samples[0]
    const last = this.samples[this.samples.length - 1]
    if (!first || !last || last.t - first.t < 8) return 0
    return ((last.x - first.x) / (last.t - first.t)) * 1000
  }

  acceptGesture(pointer: number) {
    if (pointer !== this.primary) return
    this.won = true
    this.ctx.emit({ type: 'dragStart', x: this.startX, y: this.startY })
    this.ctx.emit({ type: 'dragUpdate', dx: this.dx })
  }

  rejectGesture(pointer: number) {
    if (pointer === this.primary) this.reset()
  }

  meter(): Meter | null {
    if (this.primary === null) return null
    const slop = this.ctx.slops(this.kind).hit
    return { value: Math.abs(this.dx), max: slop, label: `${px(Math.abs(this.dx))} of ${slop} px sideways` }
  }

  reset() {
    this.primary = null
    this.won = false
    this.samples = []
  }
}

// ---------------------------------------------------------------------------

export class ScaleRecognizer implements Recognizer {
  readonly id = 'scale' as const
  private readonly ctx: RecognizerContext
  private readonly pointers = new Map<number, { x: number; y: number }>()
  /** Pointers whose arena this recognizer is still in. */
  private readonly arenaPointers = new Set<number>()
  private kind: PointerKind = 'touch'
  private state: 'idle' | 'possible' | 'accepted' = 'idle'
  private initialFocalX = 0
  private initialFocalY = 0
  private initialSpan = 0
  private baseScale = 1
  private baseDx = 0
  private baseDy = 0
  private scale = 1
  private panDx = 0
  private panDy = 0
  private spanDelta = 0
  private focalDelta = 0

  constructor(ctx: RecognizerContext) {
    this.ctx = ctx
  }

  get pending() {
    return false
  }

  get fingerCount() {
    return this.pointers.size
  }

  addPointer(event: PointerSample) {
    if (this.state === 'idle') {
      this.state = 'possible'
      this.kind = event.kind
    }
    this.pointers.set(event.pointer, { x: event.x, y: event.y })
    this.arenaPointers.add(event.pointer)
    this.ctx.arena.add(event.pointer, this)
    this.reconfigure()
  }

  private focalAndSpan() {
    let fx = 0
    let fy = 0
    for (const p of this.pointers.values()) {
      fx += p.x
      fy += p.y
    }
    const n = Math.max(this.pointers.size, 1)
    fx /= n
    fy /= n
    let span = 0
    for (const p of this.pointers.values()) span += distance(p.x, p.y, fx, fy)
    return { fx, fy, span: span / n }
  }

  /** Fingers changed: carry the current scale and pan over to the new set. */
  private reconfigure() {
    this.baseScale = this.scale
    this.baseDx = this.panDx
    this.baseDy = this.panDy
    const { fx, fy, span } = this.focalAndSpan()
    this.initialFocalX = fx
    this.initialFocalY = fy
    this.initialSpan = span
    this.spanDelta = 0
    this.focalDelta = 0
  }

  handleEvent(type: 'move' | 'up' | 'cancel', event: PointerSample) {
    if (!this.pointers.has(event.pointer)) return
    if (type === 'move') {
      this.pointers.set(event.pointer, { x: event.x, y: event.y })
      const { fx, fy, span } = this.focalAndSpan()
      this.spanDelta = Math.abs(span - this.initialSpan)
      this.focalDelta = distance(fx, fy, this.initialFocalX, this.initialFocalY)
      this.scale = this.initialSpan > 0 ? this.baseScale * (span / this.initialSpan) : this.baseScale
      this.panDx = this.baseDx + fx - this.initialFocalX
      this.panDy = this.baseDy + fy - this.initialFocalY
      if (this.state === 'possible') {
        const slops = this.ctx.slops(this.kind)
        if (this.spanDelta > slops.scale) {
          this.claim(
            `the fingers' span changed ${px(this.spanDelta)}, past ${slops.scale} px (${this.ctx.slopName(this.kind, 'scale')})`,
          )
        } else if (this.focalDelta > slops.pan) {
          this.claim(
            `the focal point moved ${px(this.focalDelta)}, past ${slops.pan} px (${this.ctx.slopName(this.kind, 'pan')}). Scale follows one finger as a pan, too`,
          )
        }
      } else if (this.state === 'accepted') {
        this.ctx.emit({ type: 'scaleUpdate', scale: this.scale, dx: this.panDx, dy: this.panDy })
      }
      return
    }
    // up or cancel
    this.pointers.delete(event.pointer)
    if (this.pointers.size > 0) {
      this.reconfigure()
      return
    }
    if (this.state === 'accepted') {
      this.reset()
      this.ctx.emit({ type: 'scaleEnd' })
    } else {
      const left = [...this.arenaPointers]
      const why = type === 'cancel' ? 'the pointer was cancelled' : 'you lifted before the fingers moved far enough'
      this.reset()
      for (const pointer of left) this.ctx.arena.resolve(pointer, this, 'rejected', why)
    }
  }

  private claim(why: string) {
    for (const pointer of [...this.arenaPointers]) this.ctx.arena.resolve(pointer, this, 'accepted', why)
  }

  /** A second finger: only scale follows it, so it wins that arena at once. */
  acceptGesture(pointer: number) {
    if (!this.arenaPointers.has(pointer)) return
    this.arenaPointers.delete(pointer)
    if (this.state !== 'possible') return
    this.state = 'accepted'
    const { fx, fy } = this.focalAndSpan()
    this.ctx.emit({ type: 'scaleStart', x: fx, y: fy })
    this.ctx.emit({ type: 'scaleUpdate', scale: this.scale, dx: this.panDx, dy: this.panDy })
    // Simplification: having won one finger, scale claims the others too.
    this.claim("it won another finger's arena, so it claims this one too")
  }

  rejectGesture(pointer: number) {
    if (!this.arenaPointers.has(pointer)) return
    this.arenaPointers.delete(pointer)
    if (this.state === 'accepted') return
    this.pointers.delete(pointer)
    if (this.pointers.size === 0) this.reset()
    else this.reconfigure()
  }

  meter(): Meter | null {
    if (this.pointers.size === 0) return null
    const slops = this.ctx.slops(this.kind)
    const spanShare = this.spanDelta / slops.scale
    const focalShare = this.focalDelta / slops.pan
    if (this.pointers.size > 1 || spanShare >= focalShare) {
      return { value: this.spanDelta, max: slops.scale, label: `span ${px(this.spanDelta)} of ${slops.scale} px` }
    }
    return { value: this.focalDelta, max: slops.pan, label: `focal ${px(this.focalDelta)} of ${slops.pan} px` }
  }

  reset() {
    this.pointers.clear()
    this.arenaPointers.clear()
    this.state = 'idle'
    this.scale = 1
    this.panDx = 0
    this.panDy = 0
    this.baseScale = 1
    this.baseDx = 0
    this.baseDy = 0
    this.spanDelta = 0
    this.focalDelta = 0
  }
}
