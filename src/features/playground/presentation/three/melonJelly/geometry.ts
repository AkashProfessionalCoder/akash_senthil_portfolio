import * as THREE from 'three'
import { APEX_FILLET, FILLET, MAX_BEVEL } from './dimensions'
import { outlineArea, outlineCentroid, outlineRadius, outlineWidth, roundCorners, roundEvenly, simplify, type Outline } from './outline'

// Spacing of points across the faces: under the soft body's cell size, so
// every cell inside a piece is covered and the faces can dent.
const FACE_STEP = 0.2
const BEVEL_STEPS = 6

// Evens out an outline's points: long edges are divided, crowded points go.
function resample(pts: Outline, min: number, max: number) {
  const kept: Outline = []
  for (const p of pts) {
    if (!kept.length || kept[kept.length - 1].distanceTo(p) > min) kept.push(p)
  }
  while (kept.length > 3 && kept[0].distanceTo(kept[kept.length - 1]) <= min) kept.pop()
  const out: Outline = []
  for (let i = 0; i < kept.length; i++) {
    const a = kept[i]
    const b = kept[(i + 1) % kept.length]
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / max))
    for (let k = 0; k < n; k++) out.push(a.clone().lerp(b, k / n))
  }
  return out
}

// Builds a rounded slab lying flat, from height y0 to y1: shape space becomes
// XZ (shape y -> scene -z). The outline is convex, so the whole surface is a
// stack of rings: out from the middle of the bottom face, round the bevel, up
// the side, over the top bevel and in to the middle of the top face. Narrow or
// thin pieces get a smaller bevel and fillet so they never turn inside out.
export function slab(poly: Outline, y0: number, y1: number) {
  const width = outlineWidth(poly)
  const height = y1 - y0
  const fillet = (p: THREE.Vector2) => Math.min(p.length() < 0.05 ? APEX_FILLET : FILLET, width * 0.4)
  let rounded = roundCorners(simplify(poly), fillet)
  // Two corners almost on top of each other leave no room for a fillet each.
  if (rounded.minRadius < Math.min(0.06, width * 0.2)) rounded = roundEvenly(poly, Math.min(0.1, width * 0.3))
  const bevel = THREE.MathUtils.clamp(
    Math.min(width * 0.3, height * 0.35, rounded.minRadius * 0.85),
    Math.min(0.03, height * 0.2),
    MAX_BEVEL,
  )
  const rim = resample(rounded.outline, 0.025, 0.12)
  if (outlineArea(rim) < 0) rim.reverse()
  const n = rim.length
  const normals = rim.map((_, i) => {
    const a = rim[(i - 1 + n) % n]
    const b = rim[(i + 1) % n]
    return new THREE.Vector2(b.y - a.y, a.x - b.x).normalize()
  })
  const inset = rim.map((p, i) => p.clone().addScaledVector(normals[i], -bevel))
  const middle = outlineCentroid(inset)
  const faceRings = Math.max(2, Math.ceil(outlineRadius(inset, middle) / FACE_STEP))
  const sideRings = Math.max(1, Math.ceil((height - bevel * 2) / FACE_STEP))

  const position: number[] = [middle.x, y0, -middle.y]
  const ring = (at: (i: number) => THREE.Vector2, y: number) => {
    for (let i = 0; i < n; i++) {
      const p = at(i)
      position.push(p.x, y, -p.y)
    }
  }
  const face = (k: number, y: number) => ring((i) => middle.clone().lerp(inset[i], k / faceRings), y)
  const round = (k: number, y: (rise: number) => number) => {
    const a = (k / BEVEL_STEPS) * (Math.PI / 2)
    ring((i) => inset[i].clone().addScaledVector(normals[i], bevel * Math.sin(a)), y(bevel * (1 - Math.cos(a))))
  }
  for (let k = 1; k <= faceRings; k++) face(k, y0)
  for (let k = 1; k <= BEVEL_STEPS; k++) round(k, (rise) => y0 + rise)
  for (let k = 1; k < sideRings; k++) ring((i) => rim[i], THREE.MathUtils.lerp(y0 + bevel, y1 - bevel, k / sideRings))
  for (let k = BEVEL_STEPS; k >= 1; k--) round(k, (rise) => y1 - rise)
  for (let k = faceRings; k >= 1; k--) face(k, y1)
  position.push(middle.x, y1, -middle.y)

  const rings = (position.length / 3 - 2) / n
  const last = position.length / 3 - 1
  const index: number[] = []
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    index.push(0, 1 + j, 1 + i)
    for (let r = 0; r < rings - 1; r++) {
      const a = 1 + r * n
      index.push(a + i, a + j, a + n + j, a + i, a + n + j, a + n + i)
    }
    index.push(1 + (rings - 1) * n + i, 1 + (rings - 1) * n + j, last)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}
