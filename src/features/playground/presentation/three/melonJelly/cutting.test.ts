import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { chooseCut, splitBlock, type CutHit } from './cutting'
import { HEIGHT } from './dimensions'
import { slab } from './geometry'
import { JellyPiece } from './jellyPiece'
import { outlineArea, wedgeOutline } from './outline'
import { support } from './stacking'

const whole = { outline: wedgeOutline(), y0: 0, y1: HEIGHT }
const material = new THREE.Material()
const AWAY = new THREE.Vector3(0, -0.6, -0.8)
const LEVEL = new THREE.Vector3(0, 1, 0)
const hit = (x: number, y: number, z: number, up: number): CutHit => ({ rest: new THREE.Vector3(x, y, z), up })

describe('slab', () => {
  const geo = slab(whole.outline, 0.2, 0.7)
  const p = geo.getAttribute('position')
  const index = geo.getIndex()!
  const corner = (i: number) => new THREE.Vector3().fromBufferAttribute(p, index.getX(i))

  it('is closed and faces outwards, with nearly the full volume', () => {
    let volume = 0
    const edges = new Set<string>()
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)]
      volume += a.dot(b.cross(c)) / 6
      for (let k = 0; k < 3; k++) edges.add(`${index.getX(i + k)}>${index.getX(i + ((k + 1) % 3))}`)
    }
    for (const e of edges) expect(edges.has(e.split('>').reverse().join('>'))).toBe(true)
    const full = outlineArea(whole.outline) * 0.5
    expect(volume).toBeGreaterThan(full * 0.85)
    expect(volume).toBeLessThan(full)
  })

  it('spans exactly the heights asked for', () => {
    expect(geo.boundingBox!.min.y).toBeCloseTo(0.2, 5)
    expect(geo.boundingBox!.max.y).toBeCloseTo(0.7, 5)
  })

  it('stays smooth when a cut passes right beside a corner', () => {
    const corner = whole.outline[1]
    for (const off of [0.02, 0.05, 0.1, 0.15]) {
      const a = new THREE.Vector2(corner.x - 0.02, corner.y + off)
      const halves = splitBlock(whole, { kind: 'upright', a, b: a.clone().add(new THREE.Vector2(-0.8, 1)) })
      for (const h of halves ?? []) {
        const g = slab(h.outline, 0, HEIGHT)
        const pos = g.getAttribute('position')
        // No part of the slab pokes out of the outline it was cut to.
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i))).toBe(true)
          expect(pos.getX(i)).toBeLessThan(2.16)
        }
        // Neighbouring faces never fold back on each other.
        const n = g.getAttribute('normal')
        const idx = g.getIndex()!
        for (let i = 0; i < idx.count; i += 3) {
          const v = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(n, idx.getX(i + k)))
          expect(v[0].dot(v[1])).toBeGreaterThan(0)
          expect(v[1].dot(v[2])).toBeGreaterThan(0)
        }
      }
    }
  })

  it('is quick to build, so a cut never stalls the frame', () => {
    const t = performance.now()
    for (let i = 0; i < 20; i++) new JellyPiece(whole, material, (v) => v)
    expect((performance.now() - t) / 20).toBeLessThan(25)
  })
})

describe('chooseCut', () => {
  it('slices level where a sideways stroke crosses a side', () => {
    const cut = chooseCut([hit(1, 0.4, 1, 0), hit(1.5, 0.42, 1, 0), hit(2, 0.41, 1, 0)], 0.05, AWAY, LEVEL, true)
    expect(cut?.kind).toBe('level')
    expect(cut?.kind === 'level' && cut.y).toBeCloseTo(0.41)
  })
  it('cuts upright along the line drawn across the top', () => {
    const cut = chooseCut([hit(0.5, HEIGHT, 0.3, 1), hit(1, HEIGHT, 0.3, 1), hit(1.5, HEIGHT, 0.3, 1)], 0, AWAY, LEVEL, true)
    expect(cut?.kind === 'upright' && [cut.a.x, cut.a.y, cut.b.x, cut.b.y]).toEqual([0.5, -0.3, 1.5, -0.3])
  })
  it('chops away from the viewer when drawn down a side', () => {
    const cut = chooseCut([hit(1.2, 0.8, 1, 0), hit(1.2, 0.4, 1, 0), hit(1.2, 0.1, 1, 0)], 40, AWAY, LEVEL, true)
    expect(cut?.kind === 'upright' && [cut.a.x, cut.b.x]).toEqual([1.2, 1.2])
  })
})

describe('splitBlock', () => {
  it('splits by height and keeps the outline', () => {
    const halves = splitBlock(whole, { kind: 'level', y: 0.3 })!
    expect(halves.map((h) => [h.y0, h.y1])).toEqual([
      [0, 0.3],
      [0.3, HEIGHT],
    ])
  })
  it('refuses a sliver', () => {
    expect(splitBlock(whole, { kind: 'level', y: 0.05 })).toBeNull()
  })
})

describe('stacking', () => {
  const settle = (upperShift: number, seconds: number) => {
    const [low, high] = splitBlock(whole, { kind: 'level', y: 0.46 })!
    const lower = new JellyPiece(low, material, (v) => v)
    const upper = new JellyPiece(high, material, (v) => v.setX(v.x + upperShift).setY(v.y + 0.2))
    for (let i = 0; i < seconds * 240; i++) {
      upper.lattice.step(1 / 240)
      lower.lattice.step(1 / 240)
      support(upper.lattice, lower.lattice, 1 / 240)
    }
    return { upper: upper.lattice, lower: lower.lattice }
  }
  it('rests one slab on another without sinking, drifting or jittering', () => {
    const { upper, lower } = settle(0.1, 4)
    expect(upper.bottom).toBeGreaterThan(0.3)
    expect(upper.top).toBeGreaterThan(0.75)
    expect(upper.top).toBeLessThan(1)
    expect(upper.upright).toBeGreaterThan(0.98)
    expect(upper.center.x - lower.center.x).toBeCloseTo(0.1, 1)
    expect(upper.motion()).toBeLessThan(0.2)
  })
  it('keeps a tower of three still', () => {
    const [low, rest] = splitBlock(whole, { kind: 'level', y: 0.3 })!
    const [mid, high] = splitBlock(rest, { kind: 'level', y: 0.6 })!
    const tower = [low, mid, high].map((b) => new JellyPiece(b, material, (v) => v))
    tower[1].lattice.push(0.7, 0.9, 0)
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 240; i++) {
        for (const p of tower) p.lattice.step(1 / 240)
        for (let k = 1; k < 3; k++) support(tower[k].lattice, tower[k - 1].lattice, 1 / 240)
      }
    }
    run(5)
    const before = tower.map((p) => p.lattice.pos.slice())
    run(0.37)
    // Nothing moves by even a tenth of a pixel or so.
    tower.forEach((p, k) => p.lattice.pos.forEach((x, n) => expect(Math.abs(x - before[k][n])).toBeLessThan(0.003)))
    expect(tower[1].lattice.bottom).toBeGreaterThan(0.2)
    expect(tower[2].lattice.top).toBeGreaterThan(0.8)
  })
  it('lets an overhanging slab topple off', () => {
    const { upper } = settle(1.5, 3)
    expect(upper.bottom).toBeLessThan(0.1)
  })
})
