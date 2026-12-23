import { describe, expect, it } from 'vitest'
import { FrameStats, classifyFrame, detectRefreshRate, missedFrames } from './frameStats'

const BUDGET_60 = 1000 / 60

function feed(stats: FrameStats, durations: number[], start = 0) {
  let now = start
  for (const d of durations) {
    now += d
    stats.push(d, now)
  }
  return now
}

describe('classifyFrame', () => {
  it('lets small vsync jitter count as on time', () => {
    expect(classifyFrame(16.7, BUDGET_60)).toBe('ok')
    expect(classifyFrame(19, BUDGET_60)).toBe('ok')
  })
  it('splits misses into slow and janky', () => {
    expect(classifyFrame(33.3, BUDGET_60)).toBe('slow')
    expect(classifyFrame(60, BUDGET_60)).toBe('janky')
  })
  it('follows the budget it is given', () => {
    expect(classifyFrame(16.7, 1000 / 120)).toBe('slow')
  })
})

describe('missedFrames', () => {
  it('counts the vsyncs a long frame skipped', () => {
    expect(missedFrames(16.7, BUDGET_60)).toBe(0)
    expect(missedFrames(33.3, BUDGET_60)).toBe(1)
    expect(missedFrames(50, BUDGET_60)).toBe(2)
    expect(missedFrames(8.3, BUDGET_60)).toBe(0)
  })
})

describe('detectRefreshRate', () => {
  it('snaps noisy intervals to the screen rate', () => {
    expect(detectRefreshRate([16.5, 16.8, 16.6, 17.1, 16.7, 40])).toBe(60)
    expect(detectRefreshRate([8.2, 8.4, 8.3, 8.35, 16.6])).toBe(120)
    expect(detectRefreshRate([11.1, 11.2, 11.0])).toBe(90)
  })
  it('falls back to 60 with no samples', () => {
    expect(detectRefreshRate([])).toBe(60)
  })
})

describe('FrameStats', () => {
  it('reports a steady 60 fps with nothing dropped', () => {
    const stats = new FrameStats(BUDGET_60)
    const now = feed(stats, Array(120).fill(BUDGET_60))
    const s = stats.snapshot(now)
    expect(s.fps).toBeCloseTo(60, 0)
    expect(s.dropped).toBe(0)
    expect(s.onTimePct).toBe(100)
  })

  it('shows the drop when every frame does 30 ms of work', () => {
    const stats = new FrameStats(BUDGET_60)
    const now = feed(stats, Array(60).fill(33.3))
    const s = stats.snapshot(now)
    expect(s.fps).toBeCloseTo(30, 0)
    expect(s.dropped).toBe(60)
    expect(s.onTimePct).toBe(0)
    expect(s.worstMs).toBeCloseTo(33.3, 1)
  })

  it('forgets old frames for every readout, so they never disagree', () => {
    const stats = new FrameStats(BUDGET_60)
    let now = feed(stats, [100])
    expect(stats.snapshot(now).dropped).toBe(5)
    now = feed(stats, Array(400).fill(BUDGET_60), now)
    const s = stats.snapshot(now)
    expect(s.worstMs).toBeCloseTo(BUDGET_60, 1)
    expect(s.onTimePct).toBe(100)
    expect(s.dropped).toBe(0)
  })

  it('counts drops against the budget in force when read', () => {
    const stats = new FrameStats(1000 / 120)
    const now = feed(stats, Array(60).fill(16.7))
    expect(stats.snapshot(now).dropped).toBe(60)
    stats.budgetMs = BUDGET_60
    expect(stats.snapshot(now).dropped).toBe(0)
  })

  it('walks recent frames oldest first, wrapping around the buffer', () => {
    const stats = new FrameStats(BUDGET_60, 4)
    feed(stats, [1, 2, 3, 4, 5, 6])
    const seen: number[] = []
    stats.forEachRecent(3, (d) => seen.push(d))
    expect(seen).toEqual([4, 5, 6])
    expect(stats.count).toBe(4)
  })

  it('starts clean after reset', () => {
    const stats = new FrameStats(BUDGET_60)
    const now = feed(stats, [50, 50])
    stats.reset()
    const s = stats.snapshot(now)
    expect(s.dropped).toBe(0)
    expect(s.frames).toBe(0)
    expect(s.onTimePct).toBe(100)
  })
})
