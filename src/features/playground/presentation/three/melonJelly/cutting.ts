import * as THREE from 'three'
import { outlineArea, outlineWidth, splitConvex, type Outline } from './outline'

// A piece is always an upright prism in its own rest space: an outline and
// the heights it runs between. Slicing it upright or level gives two smaller
// prisms, so pieces can be cut again and again.
export interface Block {
  outline: Outline
  y0: number
  y1: number
}

export type Cut = { kind: 'level'; y: number } | { kind: 'upright'; a: THREE.Vector2; b: THREE.Vector2 }

/** A spot where the knife's stroke crosses the visible surface of a piece. */
export interface CutHit {
  /** In the piece's rest space. */
  rest: THREE.Vector3
  /** How far the surface faces up there: 1 on top, 0 on a side. */
  up: number
}

// A cut that would leave a piece smaller than this is refused.
const MIN_WIDTH = 0.16
const MIN_AREA = 0.04
const MIN_HEIGHT = 0.13
// Strokes flatter than this (rise over run, on screen) can slice level.
const LEVEL_SLOPE = 0.7

/**
 * Works out the cut a stroke is asking for. Across the side of a piece it is
 * a level slice at that height; across the top it is an upright cut along the
 * line drawn there; straight down a side it chops away from the viewer.
 *
 * `away` is the viewing direction and `normal` the normal of the plane the
 * stroke sweeps out from the eye, both in rest space. `standing` is false for
 * a piece that has toppled over, where only the swept plane makes sense.
 */
export function chooseCut(
  hits: CutHit[],
  slope: number,
  away: THREE.Vector3,
  normal: THREE.Vector3,
  standing: boolean,
): Cut | null {
  if (!hits.length) return null
  const flat = (v: THREE.Vector3) => new THREE.Vector2(v.x, -v.z)
  const meanY = (list: CutHit[]) => list.reduce((sum, h) => sum + h.rest.y, 0) / list.length
  const through = (p: THREE.Vector3, dir: THREE.Vector2): Cut | null => {
    if (dir.lengthSq() < 1e-8) return null
    const a = flat(p)
    return { kind: 'upright', a, b: a.clone().add(dir.normalize()) }
  }
  const middle = hits[Math.floor(hits.length / 2)].rest
  if (!standing) {
    if (Math.abs(normal.y) > 0.7) return { kind: 'level', y: meanY(hits) }
    return through(middle, new THREE.Vector2(-normal.z, -normal.x))
  }
  const top = hits.filter((h) => h.up > 0.6)
  const side = hits.filter((h) => Math.abs(h.up) < 0.6)
  if (side.length > top.length && slope < LEVEL_SLOPE) return { kind: 'level', y: meanY(side) }
  if (top.length >= 2) {
    const a = flat(top[0].rest)
    const b = flat(top[top.length - 1].rest)
    if (a.distanceTo(b) > 0.08) return { kind: 'upright', a, b }
  }
  return through(middle, flat(away))
}

/** The two halves of a block, or null if either would be too small. */
export function splitBlock(block: Block, cut: Cut): [Block, Block] | null {
  const { outline, y0, y1 } = block
  if (cut.kind === 'level') {
    if (cut.y - y0 < MIN_HEIGHT || y1 - cut.y < MIN_HEIGHT) return null
    return [
      { outline, y0, y1: cut.y },
      { outline, y0: cut.y, y1 },
    ]
  }
  const halves = splitConvex(outline, cut.a, cut.b)
  if (!halves?.every((h) => Math.abs(outlineArea(h)) > MIN_AREA && outlineWidth(h) > MIN_WIDTH)) return null
  return [
    { outline: halves[0], y0, y1 },
    { outline: halves[1], y0, y1 },
  ]
}
