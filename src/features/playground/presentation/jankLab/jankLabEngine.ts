import { SPIKE_MS } from './budgetMath'
import { spin } from './busyWork'
import { FrameStats, classifyFrame, detectRefreshRate } from './frameStats'

// The Jank Lab's frame loop. It runs outside React on purpose: one
// requestAnimationFrame callback moves the list, draws the frame graph,
// updates the readouts and then does the requested work, all on the UI
// thread, the way an app's UI thread handles a frame. The list is moved by
// this script rather than by the browser's own scrolling, because the
// browser scrolls on another thread and would hide the jank.

const SPIKE_EVERY_MS = 1000
/** Auto-scroll speed, in list rows per second. */
const ROWS_PER_SECOND = 2.6
/** Auto-scroll waits this long after a drag or fling before it picks up again. */
const RESUME_AFTER_MS = 1400
/** Fling slows with this time constant, in ms. */
const FLING_DECAY_MS = 325
/** Top of the frame graph, in ms: four frames at 60 Hz. */
const GRAPH_MAX_MS = 66.7
const BAR_WIDTH = 3
const BAR_GAP = 1
const READOUT_EVERY_MS = 250
/** Idle frames used to measure the screen's refresh rate, re-checked as it runs. */
const REFRESH_SAMPLES = 45
const REFRESH_RECHECK_EVERY = 30

const COLORS = {
  ok: '#10b981',
  slow: '#f59e0b',
  janky: '#ef4444',
  line: 'rgba(248, 250, 252, 0.55)',
  label: 'rgba(248, 250, 252, 0.8)',
  labelBack: 'rgba(13, 14, 21, 0.85)',
}

export interface JankLabElements {
  /** The phone screen area the list scrolls in. Takes the drag and wheel input. */
  viewport: HTMLElement
  /** The list, holding its rows twice over so it can loop without a seam. */
  list: HTMLElement
  graph: HTMLCanvasElement
  fps: HTMLElement
  dropped: HTMLElement
  worst: HTMLElement
  onTime: HTMLElement
  jobs: HTMLElement
}

export interface JankLabOptions {
  workMs: number
  spikes: boolean
  budgetHz: number
  offload: boolean
  autoScroll: boolean
  /** Called when the screen's refresh rate is first known, and when it changes. */
  onRefreshRate: (hz: number) => void
}

export interface JankLab {
  setWorkMs: (ms: number) => void
  setSpikes: (on: boolean) => void
  setBudgetHz: (hz: number) => void
  setOffload: (on: boolean) => void
  setAutoScroll: (on: boolean) => void
  resetStats: () => void
  destroy: () => void
}

export const supportsWorkers = () => typeof Worker !== 'undefined'

const formatInt = (n: number) => Math.round(n).toLocaleString('en-US')

export function createJankLab(el: JankLabElements, options: JankLabOptions): JankLab {
  const stats = new FrameStats(1000 / options.budgetHz)
  let { workMs, spikes, offload, autoScroll } = options

  // List motion
  let offset = 0
  let loopHeight = 0
  let rowHeight = 0
  let dragging = false
  let pointerId: number | null = null
  let lastPointerY = 0
  let moves: { t: number; y: number }[] = []
  let flinging = false
  let velocity = 0
  let lastTouched = -Infinity

  // Frame loop
  let raf = 0
  let lastFrame: number | null = null
  let lastSpike = 0
  let lastReadout = 0
  let lastFrameWork = 0
  // Intervals of frames that followed a frame with no work on this thread.
  const refreshSamples: number[] = []
  let refreshHz = 0
  let samplesSinceCheck = 0

  // Background worker
  let worker: Worker | null = null
  let workerBusy = false
  let jobsDone = 0

  // Graph canvas
  const ctx = el.graph.getContext('2d')
  let graphWidth = 0
  let graphHeight = 0

  const measure = () => {
    loopHeight = el.list.scrollHeight / 2
    const firstRow = el.list.firstElementChild as HTMLElement | null
    rowHeight = firstRow ? firstRow.offsetHeight : 64
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    graphWidth = el.graph.clientWidth
    graphHeight = el.graph.clientHeight
    el.graph.width = Math.round(graphWidth * dpr)
    el.graph.height = Math.round(graphHeight * dpr)
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  measure()
  const resizeObserver = new ResizeObserver(measure)
  resizeObserver.observe(el.viewport)
  resizeObserver.observe(el.list)
  resizeObserver.observe(el.graph)

  // --- Input -------------------------------------------------------------

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    dragging = true
    flinging = false
    velocity = 0
    pointerId = e.pointerId
    lastPointerY = e.clientY
    moves = [{ t: e.timeStamp, y: e.clientY }]
    lastTouched = performance.now()
    try {
      el.viewport.setPointerCapture(e.pointerId)
    } catch {
      // Capture can fail if the pointer is already gone; the drag still works.
    }
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== pointerId) return
    offset -= e.clientY - lastPointerY
    lastPointerY = e.clientY
    moves.push({ t: e.timeStamp, y: e.clientY })
    while (moves.length > 2 && e.timeStamp - moves[0].t > 100) moves.shift()
    lastTouched = performance.now()
  }

  const endDrag = (e: PointerEvent) => {
    if (!dragging || e.pointerId !== pointerId) return
    dragging = false
    pointerId = null
    const first = moves[0]
    const last = moves[moves.length - 1]
    const dt = last.t - first.t
    // A finger that stopped before lifting shouldn't fling.
    if (dt > 0 && e.timeStamp - last.t < 80) {
      velocity = (first.y - last.y) / dt
      flinging = Math.abs(velocity) > 0.05
    }
    lastTouched = performance.now()
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const scale = e.deltaMode === 1 ? rowHeight : e.deltaMode === 2 ? loopHeight : 1
    offset += e.deltaY * scale
    flinging = false
    lastTouched = performance.now()
  }

  el.viewport.addEventListener('pointerdown', onPointerDown)
  el.viewport.addEventListener('pointermove', onPointerMove)
  el.viewport.addEventListener('pointerup', endDrag)
  el.viewport.addEventListener('pointercancel', endDrag)
  el.viewport.addEventListener('lostpointercapture', endDrag)
  el.viewport.addEventListener('wheel', onWheel, { passive: false })

  // --- Worker ------------------------------------------------------------

  const ensureWorker = () => {
    if (worker || !supportsWorkers()) return worker
    try {
      worker = new Worker(new URL('./busyWorker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = () => {
        workerBusy = false
        jobsDone++
      }
      worker.onerror = () => {
        worker?.terminate()
        worker = null
        workerBusy = false
      }
    } catch {
      worker = null
    }
    return worker
  }

  // --- Drawing -----------------------------------------------------------

  const drawGraph = () => {
    if (!ctx || graphWidth === 0) return
    ctx.clearRect(0, 0, graphWidth, graphHeight)
    const top = 14
    const plot = graphHeight - top
    const scale = plot / GRAPH_MAX_MS
    const slots = Math.floor(graphWidth / (BAR_WIDTH + BAR_GAP))
    const shown = Math.min(slots, stats.count)
    const startX = graphWidth - shown * (BAR_WIDTH + BAR_GAP)

    stats.forEachRecent(shown, (d, i) => {
      const h = Math.max(1.5, Math.min(d, GRAPH_MAX_MS) * scale)
      ctx.fillStyle = COLORS[classifyFrame(d, stats.budgetMs)]
      ctx.fillRect(startX + i * (BAR_WIDTH + BAR_GAP), graphHeight - h, BAR_WIDTH, h)
    })

    const y = Math.round(graphHeight - stats.budgetMs * scale) + 0.5
    ctx.strokeStyle = COLORS.line
    ctx.lineWidth = 1
    ctx.setLineDash([4, 4])
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(graphWidth, y)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.font = '10px "Fira Code Variable", ui-monospace, monospace'
    ctx.textBaseline = 'bottom'
    const label = `${stats.budgetMs.toFixed(1)} ms budget`
    // A backing so the label stays readable over tall bars.
    ctx.fillStyle = COLORS.labelBack
    ctx.fillRect(0, y - 16, ctx.measureText(label).width + 8, 13)
    ctx.fillStyle = COLORS.label
    ctx.fillText(label, 4, y - 3)
    ctx.textBaseline = 'top'
    ctx.textAlign = 'right'
    ctx.fillText(`${Math.round(GRAPH_MAX_MS)} ms`, graphWidth - 2, 0)
    ctx.textAlign = 'left'
  }

  const setReadout = (node: HTMLElement, text: string, state: 'good' | 'warn' | 'bad') => {
    if (node.textContent !== text) node.textContent = text
    if (node.dataset.state !== state) node.dataset.state = state
  }

  const updateReadouts = (now: number) => {
    const s = stats.snapshot(now)
    const targetFps = 1000 / stats.budgetMs
    const fpsRatio = s.fps / targetFps
    setReadout(el.fps, s.frames ? formatInt(s.fps) : '–', fpsRatio > 0.9 ? 'good' : fpsRatio > 0.6 ? 'warn' : 'bad')
    setReadout(el.dropped, formatInt(s.dropped), s.dropped === 0 ? 'good' : 'warn')
    const worstClass = classifyFrame(s.worstMs, stats.budgetMs)
    setReadout(
      el.worst,
      s.frames ? `${s.worstMs.toFixed(1)} ms` : '–',
      worstClass === 'ok' ? 'good' : worstClass === 'slow' ? 'warn' : 'bad',
    )
    setReadout(
      el.onTime,
      `${Math.floor(s.onTimePct)}%`,
      s.onTimePct >= 95 ? 'good' : s.onTimePct >= 70 ? 'warn' : 'bad',
    )
    const jobsText = formatInt(jobsDone)
    if (el.jobs.textContent !== jobsText) el.jobs.textContent = jobsText
  }

  // --- Frame loop --------------------------------------------------------

  const wrap = (value: number) => (loopHeight > 0 ? ((value % loopHeight) + loopHeight) % loopHeight : 0)

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame)

    if (lastFrame !== null) {
      const dt = now - lastFrame
      // Skip the gap after the tab was hidden; it isn't a frame.
      if (dt > 0 && dt < 1000) {
        stats.push(dt, now)
        if (lastFrameWork === 0) {
          refreshSamples.push(dt)
          if (refreshSamples.length > REFRESH_SAMPLES) refreshSamples.shift()
          samplesSinceCheck++
          // Screens can change rate as they run (variable refresh, power saving).
          if (refreshSamples.length === REFRESH_SAMPLES && (refreshHz === 0 || samplesSinceCheck >= REFRESH_RECHECK_EVERY)) {
            samplesSinceCheck = 0
            const hz = detectRefreshRate(refreshSamples)
            if (hz !== refreshHz) {
              // The first frames include the page loading, so start the
              // readouts clean once the screen is measured.
              if (refreshHz === 0) stats.reset()
              refreshHz = hz
              options.onRefreshRate(hz)
            }
          }
        }
      }
      // Motion follows the clock, so a late frame shows a jump, like a real app.
      const step = Math.min(Math.max(dt, 0), 120)
      if (!dragging) {
        if (flinging) {
          offset += velocity * step
          velocity *= Math.exp(-step / FLING_DECAY_MS)
          if (Math.abs(velocity) < 0.02) flinging = false
          lastTouched = now
        } else if (autoScroll && now - lastTouched > RESUME_AFTER_MS) {
          offset += ((rowHeight * ROWS_PER_SECOND) / 1000) * step
        }
      }
    }
    lastFrame = now

    el.list.style.transform = `translate3d(0, ${-wrap(offset)}px, 0)`
    drawGraph()
    if (now - lastReadout >= READOUT_EVERY_MS) {
      lastReadout = now
      updateReadouts(now)
    }

    // The work this frame asked for, after the frame's own updates.
    let ms = workMs
    if (spikes && now - lastSpike >= SPIKE_EVERY_MS) {
      lastSpike = now
      ms += SPIKE_MS
    }
    lastFrameWork = 0
    if (ms > 0) {
      const background = offload ? ensureWorker() : null
      if (background) {
        if (!workerBusy) {
          workerBusy = true
          background.postMessage(ms)
        }
      } else {
        spin(ms)
        lastFrameWork = ms
      }
    }
  }
  raf = requestAnimationFrame(frame)

  return {
    setWorkMs: (ms) => {
      workMs = Math.max(0, ms)
    },
    setSpikes: (on) => {
      spikes = on
      lastSpike = 0
    },
    setBudgetHz: (hz) => {
      stats.budgetMs = 1000 / hz
    },
    setOffload: (on) => {
      offload = on
      if (on) ensureWorker()
    },
    setAutoScroll: (on) => {
      autoScroll = on
      lastTouched = -Infinity
    },
    resetStats: () => {
      stats.reset()
      jobsDone = 0
      lastReadout = 0
    },
    destroy: () => {
      cancelAnimationFrame(raf)
      resizeObserver.disconnect()
      el.viewport.removeEventListener('pointerdown', onPointerDown)
      el.viewport.removeEventListener('pointermove', onPointerMove)
      el.viewport.removeEventListener('pointerup', endDrag)
      el.viewport.removeEventListener('pointercancel', endDrag)
      el.viewport.removeEventListener('lostpointercapture', endDrag)
      el.viewport.removeEventListener('wheel', onWheel)
      worker?.terminate()
      worker = null
    },
  }
}
