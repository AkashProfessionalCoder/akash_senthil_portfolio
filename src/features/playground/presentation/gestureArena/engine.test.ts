import { describe, expect, it } from 'vitest'
import type { RecognizerId } from './arena'
import { GestureArenaEngine } from './engine'
import type { GestureEffect, Scheduler } from './recognizers'

/** A clock that only moves when the test says so. */
class FakeScheduler implements Scheduler {
  time = 0
  private nextId = 1
  private timers = new Map<number, { at: number; fn: () => void }>()

  now() {
    return this.time
  }

  setTimeout(fn: () => void, ms: number) {
    const id = this.nextId++
    this.timers.set(id, { at: this.time + ms, fn })
    return id
  }

  clearTimeout(handle: unknown) {
    this.timers.delete(handle as number)
  }

  advance(ms: number) {
    const end = this.time + ms
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | undefined
      for (const entry of this.timers) if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry
      if (!next) break
      this.timers.delete(next[0])
      this.time = next[1].at
      next[1].fn()
    }
    this.time = end
  }
}

function setup(enabled?: RecognizerId[], slopMode?: 'auto' | 'touch' | 'mouse') {
  const clock = new FakeScheduler()
  const effects: GestureEffect['type'][] = []
  const engine = new GestureArenaEngine({ scheduler: clock, enabled, slopMode, onEffect: (e) => effects.push(e.type) })
  const winner = () => engine.snapshot().verdict?.winner ?? null
  const status = (id: RecognizerId) => engine.snapshot().rows.find((r) => r.id === id)?.status
  return { clock, engine, effects, winner, status }
}

/** Moves a pointer in small steps, like a real finger. */
function slide(t: ReturnType<typeof setup>, pointer: number, from: [number, number], to: [number, number], ms: number) {
  const steps = Math.max(1, Math.round(ms / 16))
  for (let i = 1; i <= steps; i++) {
    t.clock.advance(ms / steps)
    t.engine.pointerMove(pointer, from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps)
  }
}

describe('tap', () => {
  it('wins on lift when nothing else wants the touch', () => {
    const t = setup(['tap', 'longPress', 'horizontalDrag', 'scale'])
    t.engine.pointerDown(1, 100, 100)
    t.clock.advance(80)
    t.engine.pointerUp(1)
    expect(t.winner()).toBe('tap')
    expect(t.engine.snapshot().verdict?.text).toMatch(/Arena swept|Last one standing/)
    expect(t.effects).toContain('tap')
    expect(t.engine.isActive()).toBe(false)
  })

  it('is the last one standing at touch down when it is alone', () => {
    const t = setup(['tap'])
    t.engine.pointerDown(1, 100, 100)
    expect(t.status('tap')).toBe('won')
    expect(t.effects).toEqual([])
    t.engine.pointerUp(1)
    expect(t.effects).toEqual(['tap'])
  })

  it('drops out when the finger moves past kTouchSlop', () => {
    const t = setup(['tap', 'longPress'])
    t.engine.pointerDown(1, 100, 100)
    slide(t, 1, [100, 100], [100, 125], 100)
    expect(t.status('tap')).toBe('out')
  })

  it('waits for the double tap window before firing', () => {
    const t = setup(['tap', 'doubleTap'])
    t.engine.pointerDown(1, 100, 100)
    t.clock.advance(60)
    t.engine.pointerUp(1)
    expect(t.effects).toEqual([])
    expect(t.status('doubleTap')).toBe('waiting')
    t.clock.advance(299)
    expect(t.effects).toEqual([])
    t.clock.advance(2)
    expect(t.effects).toEqual(['tap'])
    expect(t.winner()).toBe('tap')
    expect(t.status('doubleTap')).toBe('out')
  })
})

describe('double tap', () => {
  it('wins when the second tap comes inside 300 ms, and tap never fires', () => {
    const t = setup()
    t.engine.pointerDown(1, 100, 100)
    t.clock.advance(60)
    t.engine.pointerUp(1)
    t.clock.advance(120)
    t.engine.pointerDown(1, 104, 98)
    t.clock.advance(60)
    t.engine.pointerUp(1)
    expect(t.effects).toEqual(['doubleTap'])
    expect(t.winner()).toBe('doubleTap')
    t.clock.advance(1000)
    expect(t.effects).toEqual(['doubleTap'])
    expect(t.engine.isActive()).toBe(false)
  })

  it('ignores a second tap more than kDoubleTapSlop away', () => {
    const t = setup(['tap', 'doubleTap'])
    t.engine.pointerDown(1, 20, 20)
    t.engine.pointerUp(1)
    t.clock.advance(100)
    t.engine.pointerDown(2, 220, 20)
    t.engine.pointerUp(2)
    expect(t.effects).not.toContain('doubleTap')
    t.clock.advance(300)
    expect(t.effects).toContain('tap')
  })
})

describe('long press', () => {
  it('claims the win after 500 ms of holding still', () => {
    const t = setup()
    t.engine.pointerDown(1, 100, 100)
    t.clock.advance(499)
    expect(t.effects).toEqual([])
    t.clock.advance(2)
    expect(t.winner()).toBe('longPress')
    expect(t.effects).toEqual(['longPress'])
    t.engine.pointerUp(1)
    expect(t.effects).toEqual(['longPress', 'longPressEnd'])
    expect(t.status('tap')).toBe('out')
  })

  it('drops out when you lift early', () => {
    const t = setup(['longPress', 'horizontalDrag'])
    t.engine.pointerDown(1, 100, 100)
    t.clock.advance(200)
    t.engine.pointerUp(1)
    expect(t.status('longPress')).toBe('out')
    expect(t.winner()).toBe(null)
  })
})

describe('horizontal drag', () => {
  it('wins once the finger moves 18 px sideways and beats the long press', () => {
    const t = setup()
    t.engine.pointerDown(1, 100, 100)
    t.clock.advance(150)
    slide(t, 1, [100, 100], [160, 102], 100)
    expect(t.winner()).toBe('horizontalDrag')
    expect(t.status('longPress')).toBe('out')
    t.clock.advance(600)
    expect(t.effects).not.toContain('longPress')
    t.engine.pointerUp(1)
    expect(t.effects).toEqual(expect.arrayContaining(['dragStart', 'dragUpdate', 'dragEnd']))
  })

  it('starts after a single pixel for a mouse', () => {
    const t = setup(['tap', 'horizontalDrag'])
    t.engine.pointerDown(1, 100, 100, 'mouse')
    t.engine.pointerMove(1, 102, 100)
    expect(t.winner()).toBe('horizontalDrag')
  })

  it('uses touch slop for a mouse when told to', () => {
    const t = setup(['tap', 'horizontalDrag'], 'touch')
    t.engine.pointerDown(1, 100, 100, 'mouse')
    t.engine.pointerMove(1, 102, 100)
    expect(t.winner()).toBe(null)
    t.engine.pointerUp(1)
    expect(t.winner()).toBe('tap')
  })
})

describe('scale', () => {
  it('claims a one finger vertical move once the focal point moves 36 px', () => {
    const t = setup()
    t.engine.pointerDown(1, 100, 100)
    slide(t, 1, [100, 100], [100, 130], 80)
    expect(t.winner()).toBe(null)
    slide(t, 1, [100, 130], [100, 140], 30)
    expect(t.winner()).toBe('scale')
    expect(t.effects).toContain('scaleStart')
  })

  it('wins a pinch as soon as a second finger lands', () => {
    const t = setup()
    t.engine.pointerDown(1, 100, 100)
    t.clock.advance(40)
    t.engine.pointerDown(2, 160, 160)
    expect(t.winner()).toBe('scale')
    expect(t.status('tap')).toBe('out')
    expect(t.status('longPress')).toBe('out')
    t.engine.pointerMove(2, 200, 200)
    t.engine.pointerUp(1)
    t.engine.pointerUp(2)
    expect(t.effects[0]).toBe('scaleStart')
    expect(t.effects.at(-1)).toBe('scaleEnd')
    expect(t.engine.isActive()).toBe(false)
  })
})

describe('engine', () => {
  it('reports that nobody won when nothing is listening', () => {
    const t = setup([])
    t.engine.pointerDown(1, 10, 10)
    t.engine.pointerUp(1)
    expect(t.engine.snapshot().verdict?.text).toMatch(/no recognizer is listening/)
  })

  it('keeps one timeline across both taps of a double tap', () => {
    const t = setup(['tap', 'doubleTap'])
    t.engine.pointerDown(1, 100, 100)
    t.engine.pointerUp(1)
    t.clock.advance(100)
    t.engine.pointerDown(1, 100, 100)
    t.engine.pointerUp(1)
    const log = t.engine.snapshot().log.map((e) => e.text)
    expect(log.some((line) => line.includes('Finger #1 down'))).toBe(true)
    expect(log.some((line) => line.includes('Finger #2 down'))).toBe(true)
  })

  it('lets a cancelled pointer leave nothing behind', () => {
    const t = setup()
    t.engine.pointerDown(1, 100, 100)
    t.engine.pointerCancel(1)
    t.clock.advance(1000)
    expect(t.engine.isActive()).toBe(false)
    expect(t.effects).toEqual([])
  })
})
