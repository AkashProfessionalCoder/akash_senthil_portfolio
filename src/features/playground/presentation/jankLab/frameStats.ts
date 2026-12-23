// Frame-time bookkeeping for the Jank Lab. Pure (no DOM), so the numbers the
// page shows can be tested without a browser. Every readout except fps looks
// at the same window, so they always describe the same frames.

/** Frames a little over budget still count as on time: vsync timestamps jitter. */
export const ON_TIME_SLACK = 1.25

/** How far back "worst frame" and "on time" look. */
export const STATS_WINDOW_MS = 5000

export type FrameClass = 'ok' | 'slow' | 'janky'

/** ok: made the budget. slow: missed it by up to one frame. janky: worse. */
export function classifyFrame(durationMs: number, budgetMs: number): FrameClass {
  if (durationMs <= budgetMs * ON_TIME_SLACK) return 'ok'
  if (durationMs <= budgetMs * 2 * ON_TIME_SLACK) return 'slow'
  return 'janky'
}

/** How many vsyncs went by with no new frame: a 40 ms frame at 60 Hz drops 1 or 2. */
export function missedFrames(durationMs: number, budgetMs: number): number {
  return Math.max(0, Math.round(durationMs / budgetMs) - 1)
}

const COMMON_RATES = [30, 48, 60, 75, 90, 120, 144, 165, 240]

/** The screen's refresh rate from idle frame intervals: the median, snapped to a common rate. */
export function detectRefreshRate(intervalsMs: number[]): number {
  if (intervalsMs.length === 0) return 60
  const sorted = [...intervalsMs].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  const hz = 1000 / median
  let best = COMMON_RATES[0]
  for (const rate of COMMON_RATES) {
    if (Math.abs(rate - hz) < Math.abs(best - hz)) best = rate
  }
  return best
}

export interface FrameSnapshot {
  fps: number
  /** Vsyncs missed in the last STATS_WINDOW_MS. */
  dropped: number
  /** Longest frame in the last STATS_WINDOW_MS, in ms. */
  worstMs: number
  /** Share of frames in the last STATS_WINDOW_MS that made the budget, 0 to 100. */
  onTimePct: number
  /** Frames counted in that window. */
  frames: number
}

export class FrameStats {
  budgetMs: number
  private readonly capacity: number
  private readonly durations: Float64Array
  private readonly stamps: Float64Array
  private head = 0
  private size = 0

  constructor(budgetMs = 1000 / 60, capacity = 1200) {
    this.budgetMs = budgetMs
    this.capacity = capacity
    this.durations = new Float64Array(capacity)
    this.stamps = new Float64Array(capacity)
  }

  /** Records one frame that took durationMs and ended at nowMs. */
  push(durationMs: number, nowMs: number): void {
    this.durations[this.head] = durationMs
    this.stamps[this.head] = nowMs
    this.head = (this.head + 1) % this.capacity
    this.size = Math.min(this.size + 1, this.capacity)
  }

  reset(): void {
    this.head = 0
    this.size = 0
  }

  get count(): number {
    return this.size
  }

  /** Calls fn for the last n frames, oldest first; index runs 0..n-1. */
  forEachRecent(n: number, fn: (durationMs: number, index: number) => void): void {
    const take = Math.min(n, this.size)
    for (let i = 0; i < take; i++) {
      const slot = (this.head - take + i + this.capacity) % this.capacity
      fn(this.durations[slot], i)
    }
  }

  snapshot(nowMs: number): FrameSnapshot {
    let fpsFrames = 0
    let fpsTime = 0
    let frames = 0
    let onTime = 0
    let worst = 0
    let dropped = 0
    for (let i = 0; i < this.size; i++) {
      const slot = (this.head - 1 - i + this.capacity) % this.capacity
      const age = nowMs - this.stamps[slot]
      if (age > STATS_WINDOW_MS) break
      const d = this.durations[slot]
      frames++
      if (d > worst) worst = d
      if (classifyFrame(d, this.budgetMs) === 'ok') onTime++
      dropped += missedFrames(d, this.budgetMs)
      if (age <= 1000) {
        fpsFrames++
        fpsTime += d
      }
    }
    return {
      fps: fpsTime > 0 ? (fpsFrames * 1000) / fpsTime : 0,
      dropped,
      worstMs: worst,
      onTimePct: frames > 0 ? (onTime / frames) * 100 : 100,
      frames,
    }
  }
}
