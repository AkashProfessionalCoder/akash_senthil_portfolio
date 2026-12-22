// Every sound is synthesised in the browser, so there are no audio files to
// load. Nothing is created until unlock(), which must run inside a press
// (browsers only let sound start from a user gesture).

export interface JellyAudio {
  unlock: () => void
  setMuted: (muted: boolean) => void
  /** A wet press. Strength runs from 0 to 1, as it does for the others. */
  squish: (strength: number) => void
  /** The spring back after a squash. */
  boing: (strength: number) => void
  /** The base peeling off the table. */
  pop: () => void
  slice: () => void
  /** Two pieces bumping. */
  plop: (strength: number) => void
  dispose: () => void
}

export function createJellyAudio(): JellyAudio {
  let ctx: AudioContext | null = null
  let out: GainNode | null = null
  let noise: AudioBuffer | null = null
  let muted = false
  let lastPlop = 0

  function unlock() {
    if (muted) return
    if (!ctx) {
      try {
        ctx = new AudioContext()
      } catch {
        return
      }
      out = ctx.createGain()
      out.gain.value = 0.5
      out.connect(ctx.destination)
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const data = noise.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  }

  // A little pitch variation, so repeats never sound identical.
  const vary = (f: number) => f * (0.92 + Math.random() * 0.16)

  function envelope(peak: number, attack: number, length: number) {
    if (!ctx || !out) return null
    const gain = ctx.createGain()
    const t = ctx.currentTime
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
    gain.connect(out)
    return gain
  }

  function tone(from: number, to: number, length: number, peak: number) {
    if (muted || !ctx) return
    const gain = envelope(peak, 0.008, length)
    if (!gain) return
    const osc = ctx.createOscillator()
    const t = ctx.currentTime
    osc.frequency.setValueAtTime(from, t)
    osc.frequency.exponentialRampToValueAtTime(to, t + length)
    osc.connect(gain)
    osc.onended = () => gain.disconnect()
    osc.start(t)
    osc.stop(t + length)
  }

  function hiss(from: number, to: number, q: number, length: number, peak: number) {
    if (muted || !ctx || !noise) return
    const gain = envelope(peak, 0.015, length)
    if (!gain) return
    const source = ctx.createBufferSource()
    source.buffer = noise
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = q
    const t = ctx.currentTime
    filter.frequency.setValueAtTime(from, t)
    filter.frequency.exponentialRampToValueAtTime(to, t + length)
    source.connect(filter).connect(gain)
    source.onended = () => gain.disconnect()
    source.start(t, Math.random() * 0.4, length)
  }

  return {
    unlock,
    setMuted(next) {
      muted = next
      if (out) out.gain.value = next ? 0 : 0.5
    },
    squish(s) {
      hiss(vary(900), 260, 5, 0.16 + s * 0.14, 0.25 + s * 0.35)
      tone(vary(190), 85, 0.14 + s * 0.08, 0.2 + s * 0.2)
    },
    boing(s) {
      tone(vary(110), vary(230 + s * 130), 0.2 + s * 0.1, 0.2 + s * 0.3)
      hiss(320, vary(1000), 4, 0.14, 0.1 + s * 0.2)
    },
    pop() {
      tone(vary(170), vary(720), 0.09, 0.5)
      hiss(600, 1900, 3, 0.07, 0.3)
    },
    slice() {
      hiss(vary(2600), 700, 1.6, 0.15, 0.45)
      tone(vary(240), 95, 0.16, 0.25)
    },
    plop(s) {
      const t = performance.now()
      if (t - lastPlop < 70) return
      lastPlop = t
      tone(vary(150 + s * 60), 70, 0.12, 0.12 + s * 0.35)
    },
    dispose() {
      void ctx?.close().catch(() => {})
      ctx = null
      out = null
    },
  }
}
