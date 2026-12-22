import type { SoftLattice } from './softLattice'

// How deep a particle can be below a surface and still be lifted back onto
// it. Deeper than this, the pieces are side by side, not stacked.
const REACH = 0.3
// Share of the sideways speed difference lost per step to rubbing.
const RUB = 0.05
// The contact is a stiff, well damped cushion, which lets stacks lie still.
const CUSHION_K = 2600
const CUSHION_C = 60
// Past the edge of the surface below, support fades out over this distance.
// A hard edge would make particles on it flicker in and out of contact.
const FADE = 0.12

const CALM = 5

/**
 * One piece resting on another. Every particle of `upper` over `lower` is held
 * up by the surface beneath it, and pushes back on the particles there, so
 * the lower piece sags under the weight and an overhang can topple. Returns
 * the hardest landing speed, for the sound.
 */
export function support(upper: SoftLattice, lower: SoftLattice, dt: number) {
  const surface = lower.surface()
  const p = upper.pos
  const v = upper.vel
  const q = lower.pos
  const u = lower.vel
  let hit = 0
  let touching = false
  const weights = new Float32Array(surface.length)
  for (let n = 0; n < upper.count; n++) {
    const i = n * 3
    if (p[i + 1] > lower.top + 0.02 || p[i + 1] < lower.top - REACH - 0.6) continue
    // The surface under this particle, blended from the closest ones on it.
    let sum = 0
    let nearest = Infinity
    for (let s = 0; s < surface.length; s++) {
      const j = surface[s] * 3
      const d = (q[j] - p[i]) ** 2 + (q[j + 2] - p[i + 2]) ** 2 + 0.004
      nearest = Math.min(nearest, d)
      const w = 1 / (d * d)
      weights[s] = w
      sum += w
    }
    const hold = Math.min(1, (lower.spacing + FADE - Math.sqrt(nearest)) / FADE)
    if (hold <= 0) continue
    let y = 0
    let vx = 0
    let vy = 0
    let vz = 0
    for (let s = 0; s < surface.length; s++) {
      const w = (weights[s] /= sum)
      const j = surface[s] * 3
      y += q[j + 1] * w
      vx += u[j] * w
      vy += u[j + 1] * w
      vz += u[j + 2] * w
    }
    const depth = y - p[i + 1]
    if (depth <= 0 || depth > REACH) continue
    touching = true
    const closing = Math.max(0, vy - v[i + 1])
    hit = Math.max(hit, closing)
    const jx = (vx - v[i]) * RUB * hold
    const jy = (CUSHION_K * depth + CUSHION_C * (vy - v[i + 1])) * dt * hold
    const jz = (vz - v[i + 2]) * RUB * hold
    v[i] += jx
    v[i + 1] += jy
    v[i + 2] += jz
    for (let s = 0; s < surface.length; s++) {
      const w = weights[s]
      if (w < 0.01) continue
      const j = surface[s] * 3
      u[j] -= jx * w
      u[j + 1] -= jy * w
      u[j + 2] -= jz * w
    }
  }
  // Two jellies pressed together damp each other's wobble.
  if (touching) {
    upper.calm(CALM, dt)
    lower.calm(CALM, dt)
  }
  return hit
}
