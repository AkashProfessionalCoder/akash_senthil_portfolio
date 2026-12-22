import * as THREE from 'three'
import { A0, A1, RADIUS } from './dimensions'

export type Outline = THREE.Vector2[]

// ---------------------------------------------------------------------------
// Outlines (2D, shape space)

export function arcPoints(r: number, from: number, to: number, segments: number) {
  const pts: THREE.Vector2[] = []
  for (let i = 0; i <= segments; i++) {
    const a = from + ((to - from) * i) / segments
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r))
  }
  return pts
}

// The whole wedge: apex at the origin, rind along the arc.
export function wedgeOutline(): Outline {
  return [new THREE.Vector2(0, 0), ...arcPoints(RADIUS, A0, A1, 96)]
}

export function outlineArea(poly: Outline) {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

export function outlineCentroid(poly: Outline) {
  let a = 0
  let x = 0
  let y = 0
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    const c = p.x * q.y - q.x * p.y
    a += c
    x += (p.x + q.x) * c
    y += (p.y + q.y) * c
  }
  return a === 0 ? poly[0].clone() : new THREE.Vector2(x / (3 * a), y / (3 * a))
}

// Narrowest width of a convex outline: for each edge, how far the farthest
// vertex sits from it; the smallest of those.
export function outlineWidth(poly: Outline) {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    const len = p.distanceTo(q)
    if (len < 1e-6) continue
    let far = 0
    for (const v of poly) far = Math.max(far, Math.abs((q.x - p.x) * (v.y - p.y) - (q.y - p.y) * (v.x - p.x)) / len)
    best = Math.min(best, far)
  }
  return best
}

export function outlineRadius(poly: Outline, center: THREE.Vector2) {
  let r = 0
  for (const p of poly) r = Math.max(r, p.distanceTo(center))
  return r
}

export function insideConvex(poly: Outline, p: THREE.Vector2) {
  const sign = Math.sign(outlineArea(poly)) || 1
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    if (((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) * sign < 0) return false
  }
  return true
}

export function segmentsCross(a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, d: THREE.Vector2) {
  const cross = (o: THREE.Vector2, p: THREE.Vector2, q: THREE.Vector2) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  return d1 * d2 < 0 && d3 * d4 < 0
}

// Whether the knife's path from a to b touches the outline at all.
export function segmentTouches(poly: Outline, a: THREE.Vector2, b: THREE.Vector2) {
  if (insideConvex(poly, a) || insideConvex(poly, b)) return true
  for (let i = 0; i < poly.length; i++) {
    if (segmentsCross(a, b, poly[i], poly[(i + 1) % poly.length])) return true
  }
  return false
}

export function dedupe(poly: Outline) {
  const out: Outline = []
  for (const p of poly) {
    if (!out.length || out[out.length - 1].distanceTo(p) > 1e-4) out.push(p)
  }
  while (out.length > 1 && out[0].distanceTo(out[out.length - 1]) <= 1e-4) out.pop()
  return out
}

// Drops points that sit almost on top of their neighbour (a cut can land a
// hair away from an arc vertex), which would otherwise make a tiny edge.
export function simplify(poly: Outline) {
  const out: Outline = []
  for (const p of poly) {
    if (!out.length || out[out.length - 1].distanceTo(p) > 0.02) out.push(p)
  }
  while (out.length > 3 && out[0].distanceTo(out[out.length - 1]) <= 0.02) out.pop()
  return out.length >= 3 ? out : poly
}

// Splits a convex outline along the line through a and b. Both halves of a
// convex outline are convex, so every piece stays convex however often it
// is cut.
export function splitConvex(poly: Outline, a: THREE.Vector2, b: THREE.Vector2): [Outline, Outline] | null {
  const side = (p: THREE.Vector2) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
  const eps = 1e-7
  const left: Outline = []
  const right: Outline = []
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    const sp = side(p)
    const sq = side(q)
    if (sp >= -eps) left.push(p)
    if (sp <= eps) right.push(p)
    if ((sp > eps && sq < -eps) || (sp < -eps && sq > eps)) {
      const hit = p.clone().lerp(q, sp / (sp - sq))
      left.push(hit)
      right.push(hit.clone())
    }
  }
  const l = dedupe(left)
  const r = dedupe(right)
  if (l.length < 3 || r.length < 3) return null
  return [l, r]
}

// Walks `dist` along the closed polyline from vertex i, forwards (dir 1) or
// backwards (dir -1), and returns the point reached.
export function walk(pts: THREE.Vector2[], i: number, dir: 1 | -1, dist: number) {
  const n = pts.length
  let left = dist
  let cur = pts[i]
  let j = i
  for (let guard = 0; guard < n; guard++) {
    const next = pts[(j + dir + n) % n]
    const seg = cur.distanceTo(next)
    if (seg >= left) return { point: cur.clone().lerp(next, left / seg), index: (j + dir + n) % n }
    left -= seg
    cur = next
    j = (j + dir + n) % n
  }
  return { point: cur.clone(), index: j }
}

// Rounds every sharp corner of a closed outline with a circular fillet, so
// the slab has soft vertical edges as well as the bevelled top and bottom: a
// jelly has no sharp corners anywhere. Returns the new outline and the
// tightest fillet radius used, which the bevel must stay under (an inset
// bigger than a corner's radius would turn that corner inside out).
export function roundCorners(pts: THREE.Vector2[], radiusAt: (p: THREE.Vector2) => number) {
  const n = pts.length
  const sharp: number[] = []
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n]
    const b = pts[i]
    const c = pts[(i + 1) % n]
    const d1 = b.clone().sub(a).normalize()
    const d2 = c.clone().sub(b).normalize()
    if (d1.dot(d2) < Math.cos(THREE.MathUtils.degToRad(20))) sharp.push(i)
  }
  if (sharp.length === 0) return { outline: pts, minRadius: Infinity }

  // Distance along the outline from each vertex to the next one.
  const seg = pts.map((p, i) => p.distanceTo(pts[(i + 1) % n]))
  const perimeter = seg.reduce((x, y) => x + y, 0)
  const along = (from: number, to: number) => {
    if (from === to) return perimeter
    let d = 0
    for (let k = from; k !== to; k = (k + 1) % n) d += seg[k]
    return d
  }

  let minRadius = Infinity
  const replace = new Map<number, THREE.Vector2[]>()
  const skip = new Set<number>()
  sharp.forEach((i, s) => {
    const prev = sharp[(s - 1 + sharp.length) % sharp.length]
    const next = sharp[(s + 1) % sharp.length]
    const p = pts[i]
    const toPrev = pts[(i - 1 + n) % n].clone().sub(p).normalize()
    const toNext = pts[(i + 1) % n].clone().sub(p).normalize()
    // Interior angle at the corner; a fillet of radius r touches each edge
    // r / tan(angle / 2) from the corner. Each corner may use at most 45% of
    // the edges it sits on, so neighbouring fillets never overlap.
    const angle = Math.acos(THREE.MathUtils.clamp(toPrev.dot(toNext), -1, 1))
    const tanHalf = Math.tan(angle / 2)
    if (tanHalf < 1e-3) return
    const maxReach = Math.min(along(prev, i), along(i, next)) * 0.45
    const r = Math.min(radiusAt(p), maxReach * tanHalf)
    if (r < 1e-3) return
    const reach = r / tanHalf
    const before = walk(pts, i, -1, reach)
    const after = walk(pts, i, 1, reach)
    const bisector = toPrev.clone().add(toNext).normalize()
    const center = p.clone().addScaledVector(bisector, r / Math.sin(angle / 2))
    const a0 = Math.atan2(before.point.y - center.y, before.point.x - center.x)
    let a1 = Math.atan2(after.point.y - center.y, after.point.x - center.x)
    // Go the short way round.
    while (a1 - a0 > Math.PI) a1 -= Math.PI * 2
    while (a1 - a0 < -Math.PI) a1 += Math.PI * 2
    const steps = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 0.12))
    const arc: THREE.Vector2[] = []
    for (let k = 0; k <= steps; k++) {
      const t = a0 + ((a1 - a0) * k) / steps
      const rr = THREE.MathUtils.lerp(before.point.distanceTo(center), after.point.distanceTo(center), k / steps)
      arc.push(new THREE.Vector2(center.x + Math.cos(t) * rr, center.y + Math.sin(t) * rr))
    }
    replace.set(i, arc)
    minRadius = Math.min(minRadius, r)
    for (let k = (before.index + 1) % n; k !== i; k = (k + 1) % n) skip.add(k)
    for (let k = (i + 1) % n; k !== after.index; k = (k + 1) % n) skip.add(k)
  })
  const out: THREE.Vector2[] = []
  for (let i = 0; i < n; i++) {
    if (replace.has(i)) out.push(...replace.get(i)!)
    else if (!skip.has(i)) out.push(pts[i])
  }
  return { outline: dedupe(out), minRadius }
}

// Separating-axis test for two convex outlines. Returns the shortest push
// that moves b off a, or null if they don't overlap.
export function overlapPush(a: THREE.Vector2[], b: THREE.Vector2[]) {
  let best = Infinity
  const axis = new THREE.Vector2()
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]
      const q = poly[(i + 1) % poly.length]
      const n = new THREE.Vector2(-(q.y - p.y), q.x - p.x)
      const len = n.length()
      if (len < 1e-6) continue
      n.divideScalar(len)
      let minA = Infinity
      let maxA = -Infinity
      let minB = Infinity
      let maxB = -Infinity
      for (const v of a) {
        const d = v.dot(n)
        minA = Math.min(minA, d)
        maxA = Math.max(maxA, d)
      }
      for (const v of b) {
        const d = v.dot(n)
        minB = Math.min(minB, d)
        maxB = Math.max(maxB, d)
      }
      const overlap = Math.min(maxA - minB, maxB - minA)
      if (overlap <= 0) return null
      if (overlap < best) {
        best = overlap
        axis.copy(n).multiplyScalar(maxA - minB < maxB - minA ? 1 : -1)
      }
    }
  }
  return axis.multiplyScalar(best)
}

// Distance from a point to a convex outline (0 inside), and the nearest
// point on it.
export function nearestOnConvex(poly: THREE.Vector2[], p: THREE.Vector2) {
  if (insideConvex(poly, p)) return { distance: 0, point: p.clone() }
  let best = Infinity
  const point = new THREE.Vector2()
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const ab = b.clone().sub(a)
    const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-9), 0, 1)
    const q = a.clone().addScaledVector(ab, t)
    const d = q.distanceTo(p)
    if (d < best) {
      best = d
      point.copy(q)
    }
  }
  return { distance: best, point }
}

/** The convex outline around a set of points. */
export function convexHull(points: THREE.Vector2[]): Outline {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const half = (list: THREE.Vector2[]) => {
    const out: Outline = []
    for (const p of list) {
      while (out.length > 1) {
        const a = out[out.length - 2]
        const b = out[out.length - 1]
        if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) > 0) break
        out.pop()
      }
      out.push(p)
    }
    out.pop()
    return out
  }
  return [...half(pts), ...half(pts.reverse())]
}

/**
 * Rounds a convex outline by shrinking it by `radius` and growing it back, so
 * every corner gets the same radius however close together the corners are.
 * Halves the radius until something is left after shrinking.
 */
export function roundEvenly(poly: Outline, radius: number): { outline: Outline; minRadius: number } {
  const ccw = outlineArea(poly) < 0 ? [...poly].reverse() : poly
  for (let r = radius; r > 1e-3; r /= 2) {
    let core: Outline = ccw
    for (let i = 0; i < ccw.length && core.length; i++) {
      const p = ccw[i]
      const q = ccw[(i + 1) % ccw.length]
      const edge = q.clone().sub(p)
      if (edge.length() < 1e-6) continue
      edge.normalize()
      // How far inside this edge, moved in by r, a point sits.
      const inside = (v: THREE.Vector2) => edge.x * (v.y - p.y) - edge.y * (v.x - p.x) - r
      const next: Outline = []
      core.forEach((v, k) => {
        const w = core[(k + 1) % core.length]
        const a = inside(v)
        const b = inside(w)
        if (a >= 0) next.push(v)
        if (a * b < 0) next.push(v.clone().lerp(w, a / (a - b)))
      })
      core = next
    }
    core = dedupe(core)
    if (core.length < 3 || outlineArea(core) < 1e-4) continue
    const out: Outline = []
    core.forEach((v, k) => {
      const before = core[(k - 1 + core.length) % core.length]
      const after = core[(k + 1) % core.length]
      const from = Math.atan2(before.x - v.x, v.y - before.y)
      let turn = Math.atan2(v.x - after.x, after.y - v.y) - from
      while (turn < 0) turn += Math.PI * 2
      if (turn > Math.PI) turn = 0
      const steps = Math.max(1, Math.ceil(turn / 0.2))
      for (let s = 0; s <= steps; s++) {
        const a = from + (turn * s) / steps
        out.push(new THREE.Vector2(v.x + Math.cos(a) * r, v.y + Math.sin(a) * r))
      }
    })
    return { outline: dedupe(out), minRadius: r }
  }
  return { outline: poly, minRadius: 0 }
}
