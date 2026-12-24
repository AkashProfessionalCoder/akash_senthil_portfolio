import { describe, expect, it } from 'vitest'
import { dartSnippet } from './dartSnippet'
import { GestureArenaEngine } from './engine'
import type { Scheduler } from './recognizers'
import { scenarios } from './scenarios'

class StepClock implements Scheduler {
  time = 0
  private timers: { at: number; fn: () => void; id: number }[] = []
  private nextId = 1
  now() {
    return this.time
  }
  setTimeout(fn: () => void, ms: number) {
    const id = this.nextId++
    this.timers.push({ at: this.time + ms, fn, id })
    return id
  }
  clearTimeout(handle: unknown) {
    this.timers = this.timers.filter((t) => t.id !== handle)
  }
  runUntil(end: number) {
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at)
      const next = this.timers[0]
      if (!next || next.at > end) break
      this.timers.shift()
      this.time = next.at
      next.fn()
    }
    this.time = end
  }
}

describe('scenarios', () => {
  for (const scenario of scenarios) {
    it(`${scenario.title}: ${scenario.winner} wins`, () => {
      const clock = new StepClock()
      const engine = new GestureArenaEngine({ scheduler: clock, enabled: scenario.enabled })
      const width = 270
      const height = 520
      for (const step of [...scenario.steps].sort((a, b) => a.at - b.at)) {
        clock.runUntil(step.at)
        const x = step.x * width
        const y = step.y * height
        if (step.type === 'down') engine.pointerDown(step.pointer, x, y, scenario.kind, true)
        else if (step.type === 'move') engine.pointerMove(step.pointer, x, y)
        else engine.pointerUp(step.pointer, x, y)
      }
      clock.runUntil(clock.time + 1000)
      expect(engine.snapshot().verdict?.winner).toBe(scenario.winner)
      expect(engine.isActive()).toBe(false)
    })
  }
})

describe('dartSnippet', () => {
  it('lists only the callbacks that are switched on', () => {
    const code = dartSnippet(['tap', 'scale'])
    expect(code).toContain('onTap:')
    expect(code).toContain('onScaleUpdate:')
    expect(code).not.toContain('onDoubleTap')
  })
  it('warns about the tap delay when tap and double tap are both on', () => {
    expect(dartSnippet(['tap', 'doubleTap'])).toContain('waits 300 ms')
  })
  it('says nothing can win when nothing listens', () => {
    expect(dartSnippet([])).toContain('Nothing is listening')
  })
})
