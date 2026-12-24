import { describe, expect, it } from 'vitest'
import { SPIKE_MS, budgetMath, buildTimeline } from './budgetMath'

const base = { workMs: 0, spikes: false, offload: false, budgetHz: 60 }

describe('budgetMath', () => {
  it('fits when the work is under budget', () => {
    const m = budgetMath({ ...base, workMs: 10 })
    expect(m.vsyncsPerFrame).toBe(1)
    expect(m.headroomMs).toBeCloseTo(6.67, 1)
    expect(m.fps).toBe(60)
    expect(m.missedPerSecond).toBe(0)
  })

  it('halves the frame rate when each frame takes two vsyncs', () => {
    const m = budgetMath({ ...base, workMs: 21 })
    expect(m.vsyncsPerFrame).toBe(2)
    expect(m.fps).toBe(30)
    expect(m.missedPerSecond).toBe(30)
  })

  it('shows one heavy frame a second barely moves the average', () => {
    const m = budgetMath({ ...base, spikes: true })
    expect(m.spike?.workMs).toBe(SPIKE_MS)
    expect(m.spike?.vsyncs).toBe(4)
    expect(m.spike?.frozenMs).toBeCloseTo(66.7, 1)
    expect(m.fps).toBe(57)
    expect(m.missedPerSecond).toBe(3)
  })

  it('takes the work off the UI thread when offloaded', () => {
    const m = budgetMath({ ...base, workMs: 21, spikes: true, offload: true })
    expect(m.uiWorkMs).toBe(0)
    expect(m.fps).toBe(60)
    expect(m.spike).toBeNull()
    expect(m.background?.keepsUp).toBe(false)
    expect(m.background?.jobsPerSecond).toBeCloseTo(47.6, 1)
  })

  it('uses a tighter budget at 120 Hz', () => {
    const m = budgetMath({ ...base, workMs: 10, budgetHz: 120 })
    expect(m.vsyncsPerFrame).toBe(2)
    expect(m.fps).toBe(60)
  })
})

describe('buildTimeline', () => {
  it('gets a new frame at every vsync with no work', () => {
    const t = buildTimeline(base)
    expect(t.vsyncs.length).toBe(6)
    expect(t.vsyncs.every((v) => v.fresh)).toBe(true)
  })

  it('marks the vsyncs a heavy frame misses', () => {
    const t = buildTimeline({ ...base, workMs: 21 })
    const fresh = t.vsyncs.map((v) => v.fresh)
    expect(fresh.slice(0, 4)).toEqual([false, true, false, true])
  })

  it('moves the work to the background lane when offloaded', () => {
    const t = buildTimeline({ ...base, workMs: 21, spikes: true, offload: true })
    expect(t.blocks.some((b) => b.lane === 'background' && b.spike)).toBe(true)
    expect(t.blocks.filter((b) => b.lane === 'ui').every((b) => b.end - b.start <= 2)).toBe(true)
    expect(t.vsyncs.every((v) => v.fresh)).toBe(true)
  })
})
