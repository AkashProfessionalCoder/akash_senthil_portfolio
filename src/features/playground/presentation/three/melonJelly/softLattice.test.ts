import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { HEIGHT } from './dimensions'
import { JellyPiece } from './jellyPiece'
import { wedgeOutline } from './outline'

const DT = 1 / 240
const SPOT = new THREE.Vector3(1.3, HEIGHT, 0)

function wedge() {
  const lattice = new JellyPiece({ outline: wedgeOutline(), y0: 0, y1: HEIGHT }, new THREE.Material(), (v) => v).lattice
  run(lattice, 3)
  return lattice
}
type Lattice = ReturnType<typeof wedge>

function run(l: Lattice, seconds: number, each?: (t: number) => void) {
  for (let t = 0; t < seconds; t += DT) {
    each?.(t)
    l.step(DT)
  }
}
// The highest particle near the spot, and how wide the piece is.
function topAt(l: Lattice) {
  let y = 0
  for (let n = 0; n < l.count; n++) {
    if (Math.hypot(l.pos[n * 3] - SPOT.x, l.pos[n * 3 + 2] - SPOT.z) < 0.35) y = Math.max(y, l.pos[n * 3 + 1])
  }
  return y
}
function span(l: Lattice, axis: 0 | 2) {
  let lo = Infinity
  let hi = -Infinity
  for (let n = 0; n < l.count; n++) {
    lo = Math.min(lo, l.pos[n * 3 + axis])
    hi = Math.max(hi, l.pos[n * 3 + axis])
  }
  return hi - lo
}
function squash(l: Lattice, seconds: number) {
  l.press(SPOT)
  run(l, seconds, (t) => {
    l.pressDepth = 0.68 * (1 - Math.exp(-2 * t))
  })
}

describe('soft lattice', () => {
  it('rests at its own height', () => {
    const l = wedge()
    expect(topAt(l)).toBeGreaterThan(HEIGHT * 0.88)
    expect(l.motion()).toBeLessThan(0.05)
  })

  it('sinks deeper the longer it is pressed, and bulges sideways', () => {
    const short = wedge()
    const long = wedge()
    const width = span(long, 2)
    squash(short, 0.25)
    squash(long, 1.5)
    expect(topAt(long)).toBeLessThan(topAt(short) - 0.05)
    expect(topAt(long)).toBeLessThan(HEIGHT * 0.65)
    expect(span(long, 2)).toBeGreaterThan(width * 1.03)
  })

  it('springs past its rest height after a squash, then settles', () => {
    const l = wedge()
    const rest = topAt(l)
    squash(l, 1.5)
    l.endPress(4)
    let peak = 0
    run(l, 0.6, () => (peak = Math.max(peak, topAt(l))))
    expect(peak).toBeGreaterThan(rest + 0.08)
    run(l, 3)
    expect(topAt(l)).toBeCloseTo(rest, 1)
    expect(l.motion()).toBeLessThan(0.1)
  })

  it('visibly dents when poked', () => {
    const l = wedge()
    const rest = topAt(l)
    l.poke(SPOT, 11)
    let low = rest
    run(l, 0.4, () => (low = Math.min(low, topAt(l))))
    expect(rest - low).toBeGreaterThan(0.12)
  })

  it('stretches while the base is stuck, then peels off and follows', () => {
    const l = wedge()
    const length = span(l, 0)
    l.stick()
    l.grab(SPOT)
    const held = l.grabbed.reduce((a, b) => (a.w > b.w ? a : b)).i * 3
    const start = l.pos[held]
    let stretch = 0
    let peeledAt = -1
    run(l, 2, (t) => {
      l.grabTarget.set(SPOT.x + Math.min(2, t * 1.6), SPOT.y + 0.3, 0)
      if (l.isStuck) stretch = l.pos[held] - start
      else if (peeledAt < 0) peeledAt = t
    })
    expect(stretch).toBeGreaterThan(0.5)
    expect(peeledAt).toBeGreaterThan(0.2)
    expect(l.pos[held] - start).toBeGreaterThan(1.7)
    l.release()
    run(l, 3)
    expect(span(l, 0)).toBeCloseTo(length, 1)
  })

  it('squashes a small piece near its edge without tipping it', () => {
    const small = [
      [1, 0],
      [1.6, 0],
      [1.6, 0.6],
      [1, 0.6],
    ].map(([x, y]) => new THREE.Vector2(x, y))
    const l = new JellyPiece({ outline: small, y0: 0, y1: HEIGHT }, new THREE.Material(), (v) => v).lattice
    run(l, 2)
    l.press(new THREE.Vector3(1.55, HEIGHT, -0.05))
    run(l, 1.5, (t) => (l.pressDepth = 0.68 * (1 - Math.exp(-2 * t))))
    // The piece's own "up" still points up.
    const up = l.fromRest(new THREE.Vector3(0, 1, 0)).sub(l.fromRest(new THREE.Vector3()))
    expect(up.y).toBeGreaterThan(0.9)
  })

  it('survives a violent fling', () => {
    const l = wedge()
    l.grab(SPOT)
    run(l, 2, (t) => l.grabTarget.set(4 * Math.sin(t * 25), 1.2, 4 * Math.cos(t * 19)))
    l.release()
    run(l, 4)
    expect(l.pos.every(Number.isFinite)).toBe(true)
    expect(span(l, 0)).toBeLessThan(3.5)
    expect(l.motion()).toBeLessThan(0.3)
  })
})

describe('piece mesh', () => {
  it('has soft points throughout, not just around the rim', () => {
    const l = new JellyPiece({ outline: wedgeOutline(), y0: 0, y1: HEIGHT }, new THREE.Material(), (v) => v).lattice
    for (let x = 0.5; x < 2; x += 0.1) {
      let nearest = Infinity
      for (let n = 0; n < l.count; n++) nearest = Math.min(nearest, Math.hypot(l.pos[n * 3] - x, l.pos[n * 3 + 2]))
      expect(nearest).toBeLessThan(0.2)
    }
  })
})
