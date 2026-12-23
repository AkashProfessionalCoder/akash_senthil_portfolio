// The arithmetic behind the Jank Lab's settings: how much of the frame
// budget the work uses, how many vsyncs a frame takes, and what one heavy
// frame a second costs. Pure, so the page's numbers can be tested.
//
// It counts only the work the visitor adds. A real frame also spends a few
// ms on layout and drawing, so real apps run out of budget sooner.

/** The extra frame "Spikes" adds once a second, like decoding a large image. */
export const SPIKE_MS = 60

export interface BudgetSettings {
  workMs: number
  spikes: boolean
  offload: boolean
  budgetHz: number
}

export interface BudgetMath {
  budgetMs: number
  /** Work the UI thread does in an ordinary frame. */
  uiWorkMs: number
  /** Budget left over in an ordinary frame (negative when over). */
  headroomMs: number
  /** Vsyncs an ordinary frame takes: 1 means it made it. */
  vsyncsPerFrame: number
  /** Frames per second if every frame were ordinary. */
  steadyFps: number
  /** The once-a-second heavy frame on the UI thread, when there is one. */
  spike: { workMs: number; vsyncs: number; frozenMs: number } | null
  /** Frames actually shown per second, spike included. */
  fps: number
  /** Vsyncs per second that showed an old frame again. */
  missedPerSecond: number
  /** Work done on the background thread, when it's moved there. */
  background: { jobMs: number; jobsPerSecond: number; keepsUp: boolean } | null
}

const vsyncsFor = (ms: number, budgetMs: number) => Math.max(1, Math.ceil(ms / budgetMs - 1e-9))

export function budgetMath({ workMs, spikes, offload, budgetHz }: BudgetSettings): BudgetMath {
  const budgetMs = 1000 / budgetHz
  const uiWorkMs = offload ? 0 : workMs
  const vsyncsPerFrame = vsyncsFor(uiWorkMs, budgetMs)
  const steadyFps = budgetHz / vsyncsPerFrame

  let spike: BudgetMath['spike'] = null
  let fps = steadyFps
  if (spikes && !offload) {
    const spikeWork = uiWorkMs + SPIKE_MS
    const vsyncs = vsyncsFor(spikeWork, budgetMs)
    spike = { workMs: spikeWork, vsyncs, frozenMs: vsyncs * budgetMs }
    // One spike frame, then ordinary frames fill the rest of the second.
    fps = 1 + Math.max(0, Math.floor((budgetHz - vsyncs) / vsyncsPerFrame))
  }

  let background: BudgetMath['background'] = null
  if (offload && (workMs > 0 || spikes)) {
    const jobMs = Math.max(workMs, 0)
    background = {
      jobMs,
      jobsPerSecond: jobMs > 0 ? Math.min(budgetHz, 1000 / jobMs) : budgetHz,
      keepsUp: jobMs <= budgetMs,
    }
  }

  return {
    budgetMs,
    uiWorkMs,
    headroomMs: budgetMs - uiWorkMs,
    vsyncsPerFrame,
    steadyFps,
    spike,
    fps,
    missedPerSecond: Math.max(0, budgetHz - fps),
    background,
  }
}

export interface TimelineBlock {
  lane: 'ui' | 'render' | 'background'
  start: number
  end: number
  /** The once-a-second heavy job. */
  spike: boolean
}

export interface Timeline {
  spanMs: number
  budgetMs: number
  blocks: TimelineBlock[]
  /** Vsync times, and whether a new frame was ready at each. */
  vsyncs: { at: number; fresh: boolean }[]
}

/** Time the frame's own drawing takes on the render thread, for the diagram. */
export const RENDER_MS = 3
/** Time the UI thread needs for a frame with no extra work, for the diagram. */
export const BASE_UI_MS = 2

/**
 * A simplified picture of the first spanMs of the settings: where each
 * thread is busy and which vsyncs get a new frame. The second frame is the
 * spike, so it shows up in view.
 */
export function buildTimeline(settings: BudgetSettings, spanMs = 100): Timeline {
  const budgetMs = 1000 / settings.budgetHz
  const blocks: TimelineBlock[] = []
  const presented = new Set<number>()

  let start = 0
  for (let frame = 0; start < spanMs; frame++) {
    const spike = settings.spikes && frame === 1
    const extra = settings.offload ? 0 : settings.workMs + (spike ? SPIKE_MS : 0)
    const uiEnd = start + BASE_UI_MS + extra
    blocks.push({ lane: 'ui', start, end: uiEnd, spike: spike && !settings.offload })
    blocks.push({ lane: 'render', start: uiEnd, end: uiEnd + RENDER_MS, spike: false })
    // Shown at the first vsync after drawing finishes.
    presented.add(Math.round(Math.ceil((uiEnd + RENDER_MS) / budgetMs - 1e-9)))
    // The next frame starts at the first vsync after the UI thread is free.
    start = Math.max(start + budgetMs, Math.ceil(uiEnd / budgetMs - 1e-9) * budgetMs)
  }

  if (settings.offload) {
    let t = 0
    for (let job = 0; t < spanMs; job++) {
      const ms = settings.workMs + (settings.spikes && job === 1 ? SPIKE_MS : 0)
      if (ms <= 0) break
      blocks.push({ lane: 'background', start: t, end: t + ms, spike: settings.spikes && job === 1 })
      t += ms
    }
  }

  const vsyncs: Timeline['vsyncs'] = []
  for (let i = 1; i * budgetMs <= spanMs + 1e-6; i++) {
    vsyncs.push({ at: i * budgetMs, fresh: presented.has(i) })
  }
  return { spanMs, budgetMs, blocks, vsyncs }
}
