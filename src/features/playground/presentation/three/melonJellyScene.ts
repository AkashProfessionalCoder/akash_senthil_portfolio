import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

// A glossy jelly watermelon wedge that you can grab, stretch, fling and cut.
//
// Everything is built in code. Every piece of jelly is a convex outline in
// one shared "shape space" (the flat plane of the original wedge), extruded
// into a rounded slab. The colour bands (red flesh, cream, lime, striped
// rind) and the seeds are painted per pixel from where each point sits in
// that space, so wherever you cut, the inside of each piece shows the right
// layers. Each piece is a soft body (see SoftLattice below): grab any spot
// and that spot follows your finger while the rest stretches after it and
// wobbles back. A knife swipe becomes a vertical plane; each piece it
// crosses is clipped into two convex halves, which become new soft bodies.

export interface MelonJellyScene {
  /** Puts the wedge back together in one piece. */
  reset: () => void
  /** Zooms the camera: below 1 moves closer, above 1 moves away. */
  zoomBy: (factor: number) => void
  /** Puts the camera back to its starting angle and distance. */
  resetView: () => void
  dispose: () => void
}

export interface MelonJellyOptions {
  /** Called once on the first drag, swipe or tap, e.g. to fade out a hint. */
  onFirstInteraction?: () => void
  /** Called whenever the number of pieces changes. */
  onPiecesChange?: (count: number) => void
  reducedMotion?: boolean
}

// Wedge dimensions, in scene units.
const RADIUS = 2.15
const SPAN = THREE.MathUtils.degToRad(74)
const A0 = -SPAN / 2
const A1 = SPAN / 2
const HEIGHT = 0.92
const MAX_BEVEL = 0.18
const FILLET = 0.2
const APEX_FILLET = 0.34

const MAX_PIECES = 32
// A cut that would leave a piece narrower than this is ignored for that piece.
const MIN_PIECE_WIDTH = 0.16
const MIN_PIECE_AREA = 0.04
// How fast (scene units per second) the two sides of a cut slide apart
// before friction stops them.
const CUT_SPEED = 0.4

const BACKGROUND = '#f1f0ec'

// Hold a piece this long (seconds) without moving to pick it up.
const HOLD_TIME = 0.2
// A press that moves further than this (CSS pixels) before then is a knife stroke.
const HOLD_SLOP = 10
// How far (scene units) a press may miss a piece and still pick it up, so
// even tiny pieces are easy to grab.
const PICK_SLACK = 0.35
const MIN_ZOOM = 0.45
const MAX_ZOOM = 2.2

type Outline = THREE.Vector2[]

// ---------------------------------------------------------------------------
// Outlines (2D, shape space)

function arcPoints(r: number, from: number, to: number, segments: number) {
  const pts: THREE.Vector2[] = []
  for (let i = 0; i <= segments; i++) {
    const a = from + ((to - from) * i) / segments
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r))
  }
  return pts
}

// The whole wedge: apex at the origin, rind along the arc.
function wedgeOutline(): Outline {
  return [new THREE.Vector2(0, 0), ...arcPoints(RADIUS, A0, A1, 96)]
}

function outlineArea(poly: Outline) {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % poly.length]
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

function outlineCentroid(poly: Outline) {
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
function outlineWidth(poly: Outline) {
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

function outlineRadius(poly: Outline, center: THREE.Vector2) {
  let r = 0
  for (const p of poly) r = Math.max(r, p.distanceTo(center))
  return r
}

function insideConvex(poly: Outline, p: THREE.Vector2) {
  const sign = Math.sign(outlineArea(poly)) || 1
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    if (((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) * sign < 0) return false
  }
  return true
}

function segmentsCross(a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, d: THREE.Vector2) {
  const cross = (o: THREE.Vector2, p: THREE.Vector2, q: THREE.Vector2) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
  const d1 = cross(c, d, a)
  const d2 = cross(c, d, b)
  const d3 = cross(a, b, c)
  const d4 = cross(a, b, d)
  return d1 * d2 < 0 && d3 * d4 < 0
}

// Whether the knife's path from a to b touches the outline at all.
function segmentTouches(poly: Outline, a: THREE.Vector2, b: THREE.Vector2) {
  if (insideConvex(poly, a) || insideConvex(poly, b)) return true
  for (let i = 0; i < poly.length; i++) {
    if (segmentsCross(a, b, poly[i], poly[(i + 1) % poly.length])) return true
  }
  return false
}

function dedupe(poly: Outline) {
  const out: Outline = []
  for (const p of poly) {
    if (!out.length || out[out.length - 1].distanceTo(p) > 1e-4) out.push(p)
  }
  while (out.length > 1 && out[0].distanceTo(out[out.length - 1]) <= 1e-4) out.pop()
  return out
}

// Drops points that sit almost on top of their neighbour (a cut can land a
// hair away from an arc vertex), which would otherwise make a tiny edge.
function simplify(poly: Outline) {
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
function splitConvex(poly: Outline, a: THREE.Vector2, b: THREE.Vector2): [Outline, Outline] | null {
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
function walk(pts: THREE.Vector2[], i: number, dir: 1 | -1, dist: number) {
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
function roundCorners(pts: THREE.Vector2[], radiusAt: (p: THREE.Vector2) => number) {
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

// ---------------------------------------------------------------------------
// Geometry

// Extrudes an outline into a rounded slab lying flat: shape space becomes
// XZ (shape y -> scene -z), thickness runs up +Y from y = 0. Narrow pieces
// get a smaller bevel and fillet so they never turn inside out.
function slab(poly: Outline) {
  const width = outlineWidth(poly)
  const fillet = (p: THREE.Vector2) => Math.min(p.length() < 0.05 ? APEX_FILLET : FILLET, width * 0.4)
  const rounded = roundCorners(simplify(poly), fillet)
  const bevel = THREE.MathUtils.clamp(Math.min(width * 0.3, rounded.minRadius * 0.85), 0.03, MAX_BEVEL)
  const shape = new THREE.Shape(rounded.outline)
  let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, {
    depth: HEIGHT - bevel * 2,
    curveSegments: 1,
    steps: 1,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    // Pull the outline in by the bevel first, so the rounded slab keeps the
    // outline's exact footprint and neighbouring pieces meet without overlap.
    bevelOffset: -bevel,
    bevelSegments: 8,
  })
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, bevel, 0)
  // ExtrudeGeometry is non-indexed with flat normals. Welding the vertices
  // (UVs and normals would block it; the shader doesn't use UVs) and
  // recomputing normals gives smooth jelly.
  geo.deleteAttribute('uv')
  geo.deleteAttribute('normal')
  geo = mergeVertices(geo, 1e-4)
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

// ---------------------------------------------------------------------------
// Material
//
// Colours are painted from each vertex's rest position (the restPos
// attribute, in shape space), so the bands and seeds stay put on the jelly
// however much the simulation stretches it.

const palette = {
  uRedDeep: { value: new THREE.Color('#d8203f') },
  uRedLight: { value: new THREE.Color('#ef5a70') },
  uCream: { value: new THREE.Color('#f6efd2') },
  uLime: { value: new THREE.Color('#b9d47c') },
  uRind: { value: new THREE.Color('#3d7a30') },
  uStripe: { value: new THREE.Color('#123f19') },
  uSeed: { value: new THREE.Color('#24140d') },
}

const VERTEX_PARS = /* glsl */ `
attribute vec3 restPos;
varying vec3 vShapePos;
`

const FRAGMENT_PARS = /* glsl */ `
varying vec3 vShapePos;
uniform vec3 uRedDeep;
uniform vec3 uRedLight;
uniform vec3 uCream;
uniform vec3 uLime;
uniform vec3 uRind;
uniform vec3 uStripe;
uniform vec3 uSeed;

float jellyTrans = 1.0;
float rindMask = 0.0;
float fleshMask = 1.0;
float seedMask = 0.0;

float jHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
vec3 jHash3(vec3 p) {
  p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
  return fract(sin(p) * 43758.5453);
}
float jNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(jHash(i), jHash(i + vec2(1.0, 0.0)), u.x),
             mix(jHash(i + vec2(0.0, 1.0)), jHash(i + vec2(1.0, 1.0)), u.x), u.y);
}

// Seeds: teardrops scattered through the flesh on a jittered 3D grid,
// pointing towards the apex, right up to the top and bottom faces. A
// surface shows a seed wherever it passes through one, so every face,
// including fresh cuts, is dotted with them.
float seeds(vec3 p) {
  const float cell = 0.21;
  vec3 base = floor(p / cell);
  float best = 0.0;
  for (int i = -1; i <= 1; i++)
  for (int j = -1; j <= 1; j++)
  for (int k = -1; k <= 1; k++) {
    vec3 c = base + vec3(float(i), float(j), float(k));
    vec3 h = jHash3(c);
    if (h.x > 0.6) continue;
    vec3 centre = (c + 0.2 + 0.6 * jHash3(c + 7.31)) * cell;
    float rc = length(centre.xz) / ${RADIUS.toFixed(4)};
    if (rc < 0.2 || rc > 0.74 || centre.y < 0.03 || centre.y > ${(HEIGHT - 0.03).toFixed(4)}) continue;
    vec2 radial = normalize(centre.xz);
    vec2 tangent = vec2(-radial.y, radial.x);
    vec3 d = p - centre;
    float a = dot(d.xz, radial);
    float b = dot(d.xz, tangent);
    // A teardrop: wider towards the rind, pointed towards the apex.
    float width = 0.036 * (1.0 + 0.45 * clamp(a / 0.07, -1.0, 1.0));
    float e = (a * a) / (0.07 * 0.07) + (b * b) / (width * width) + (d.y * d.y) / (0.055 * 0.055);
    best = max(best, 1.0 - smoothstep(0.75, 1.0, e));
  }
  // A second layer sits just under the top face, so the big face you look
  // at is speckled too, like a fresh slice.
  const float cell2 = 0.24;
  vec2 base2 = floor(p.xz / cell2);
  for (int i = -1; i <= 1; i++)
  for (int k = -1; k <= 1; k++) {
    vec2 c = base2 + vec2(float(i), float(k));
    vec3 h = jHash3(vec3(c.x, 41.0, c.y));
    if (h.x > 0.62) continue;
    vec3 centre = vec3((c.x + 0.2 + 0.6 * h.y) * cell2, ${(HEIGHT - 0.035).toFixed(4)}, (c.y + 0.2 + 0.6 * h.z) * cell2);
    float rc = length(centre.xz) / ${RADIUS.toFixed(4)};
    if (rc < 0.22 || rc > 0.74) continue;
    vec2 radial = normalize(centre.xz);
    vec2 tangent = vec2(-radial.y, radial.x);
    vec3 d = p - centre;
    float a = dot(d.xz, radial);
    float b = dot(d.xz, tangent);
    float width = 0.036 * (1.0 + 0.45 * clamp(a / 0.07, -1.0, 1.0));
    float e = (a * a) / (0.07 * 0.07) + (b * b) / (width * width) + (d.y * d.y) / (0.055 * 0.055);
    best = max(best, 1.0 - smoothstep(0.75, 1.0, e));
  }
  return best;
}

vec3 jellyColor(vec3 p) {
  vec2 sp = vec2(p.x, -p.z);
  float r = length(sp) / ${RADIUS.toFixed(4)};
  float ang = atan(sp.y, sp.x);
  float h = clamp(p.y / ${HEIGHT.toFixed(4)}, 0.0, 1.0);

  float tCream = smoothstep(0.80, 0.82, r);
  float tLime = smoothstep(0.88, 0.895, r);
  float tRind = smoothstep(0.925, 0.945, r);
  float tSkin = smoothstep(0.972, 0.995, r);

  vec3 red = mix(uRedDeep, uRedLight, smoothstep(0.25, 0.78, r));
  vec3 c = mix(red, uCream, tCream);
  c = mix(c, uLime, tLime);

  // Dark stripes with ragged edges, running across the rind's thickness.
  float wav = sin(h * 4.0 + ang * 9.0) * 0.03 + (jNoise(vec2(ang * 30.0, h * 2.5)) - 0.5) * 0.035;
  float st = sin((ang + wav) * 46.0) + (jNoise(vec2(ang * 70.0, h * 5.0)) - 0.5) * 0.45;
  float stripe = smoothstep(-0.25, 0.25, st);
  vec3 skin = mix(uRind, uStripe, stripe);
  vec3 rind = mix(uRind * 0.85, skin, tSkin);
  c = mix(c, rind, tRind);

  seedMask = r < 0.78 ? seeds(p) : 0.0;
  c = mix(c, uSeed, seedMask);

  rindMask = max(tLime * 0.6, tRind);
  fleshMask = (1.0 - tCream) * (1.0 - seedMask);
  jellyTrans = mix(1.0, 0.1, max(max(tCream * 0.55, rindMask), seedMask));
  return c;
}
`

function createJellyMaterial() {
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.14,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    transmission: 0.5,
    thickness: 1.2,
    ior: 1.36,
    attenuationColor: new THREE.Color('#ff4f68'),
    attenuationDistance: 1.4,
    specularIntensity: 1,
    sheen: 0.35,
    sheenRoughness: 0.45,
    sheenColor: new THREE.Color('#ffd9de'),
  })

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, palette)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShapePos = restPos;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = jellyColor(vShapePos);')
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.4, max(rindMask, seedMask * 0.6));',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.07 * fleshMask;',
      )
      .replace(
        '#include <transmission_fragment>',
        THREE.ShaderChunk.transmission_fragment.replace(
          'material.transmission = transmission;',
          'material.transmission = transmission * jellyTrans;',
        ),
      )
  }
  material.customProgramCacheKey = () => 'melon-jelly-soft-v3'
  return material
}

// ---------------------------------------------------------------------------
// Soft body
//
// Each piece is simulated as a lattice: a coarse 3D grid of particles laid
// over the piece, joined by springs along the grid's edges and diagonals,
// with a shape-matching pull back to the piece's rest shape (which is what
// makes it jelly rather than goo). The rendered mesh rides on the lattice:
// every vertex is a fixed blend of the eight particles around it. Grab a
// spot and only the particles near it follow your finger; the springs drag
// the rest along, so the jelly stretches, lags and wobbles back on its own.
// It is integrated with semi-implicit Euler in small fixed steps, which
// keeps the springs lively (they ring a few times before settling) and
// stable at any frame rate.

const CELL = 0.26
const LAYERS = 2
const GRAVITY = -14
// Spring stiffness and damping between neighbouring particles (per unit mass).
const SPRING_K = 900
const SPRING_C = 3.5
// Pull back towards the best-fit rest shape: the jelly's overall wobble.
const SHAPE_K = 140
// Fraction of velocity lost per second to the air.
const AIR_DRAG = 0.35
// Fraction of sliding speed lost per simulation step while touching the table.
const FRICTION = 0.03
const GRAB_RADIUS = 0.5
const GRAB_K = 700
const GRAB_C = 38
const GRAB_LIFT = 0.32

type Quat = [number, number, number, number]

function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]
}

// Rotation matrix columns of a unit quaternion.
function quatCols(q: Quat) {
  const [x, y, z, w] = q
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)],
    [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)],
    [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)],
  ]
}

class SoftLattice {
  readonly count: number
  readonly pos: Float32Array
  readonly vel: Float32Array
  // Rest positions relative to the rest centre of mass.
  readonly rel: Float32Array
  readonly restCenter = new THREE.Vector3()
  readonly center = new THREE.Vector3()
  rotation: Quat = [0, 0, 0, 1]
  private readonly ci: Uint32Array
  private readonly cj: Uint32Array
  private readonly len: Float32Array
  private readonly stiff: Float32Array
  // Skinning: for each mesh vertex, its eight particles and their weights.
  readonly skinIndex: Uint32Array
  readonly skinWeight: Float32Array
  // Grabbed particles: index, pull weight, offset from the grab point.
  grabbed: { i: number; w: number; ox: number; oy: number; oz: number }[] = []
  readonly grabTarget = new THREE.Vector3()

  constructor(rest: Float32Array, place: (v: THREE.Vector3) => THREE.Vector3) {
    const vertexCount = rest.length / 3
    let minX = Infinity
    let minZ = Infinity
    let maxX = -Infinity
    let maxZ = -Infinity
    for (let v = 0; v < vertexCount; v++) {
      minX = Math.min(minX, rest[v * 3])
      maxX = Math.max(maxX, rest[v * 3])
      minZ = Math.min(minZ, rest[v * 3 + 2])
      maxZ = Math.max(maxZ, rest[v * 3 + 2])
    }
    const eps = 1e-4
    minX -= eps
    minZ -= eps
    maxX += eps
    maxZ += eps
    const nx = Math.max(1, Math.round((maxX - minX) / CELL))
    const nz = Math.max(1, Math.round((maxZ - minZ) / CELL))
    const ny = LAYERS
    const sx = (maxX - minX) / nx
    const sz = (maxZ - minZ) / nz
    const sy = (HEIGHT + 2 * eps) / ny
    const minY = -eps

    // Which cell each vertex falls in, and its position inside that cell.
    const cellOf = new Int32Array(vertexCount)
    const frac = new Float32Array(vertexCount * 3)
    const activeCells = new Set<number>()
    const cellId = (i: number, j: number, k: number) => (j * nz + k) * nx + i
    for (let v = 0; v < vertexCount; v++) {
      const fx = (rest[v * 3] - minX) / sx
      const fy = (rest[v * 3 + 1] - minY) / sy
      const fz = (rest[v * 3 + 2] - minZ) / sz
      const i = THREE.MathUtils.clamp(Math.floor(fx), 0, nx - 1)
      const j = THREE.MathUtils.clamp(Math.floor(fy), 0, ny - 1)
      const k = THREE.MathUtils.clamp(Math.floor(fz), 0, nz - 1)
      const c = cellId(i, j, k)
      cellOf[v] = c
      frac[v * 3] = fx - i
      frac[v * 3 + 1] = fy - j
      frac[v * 3 + 2] = fz - k
      activeCells.add(c)
    }

    // Particles at the corners of every cell the mesh touches.
    const nodeOf = new Map<number, number>()
    const restNodes: number[] = []
    const nodeId = (i: number, j: number, k: number) => {
      const key = (j * (nz + 1) + k) * (nx + 1) + i
      let n = nodeOf.get(key)
      if (n === undefined) {
        n = restNodes.length / 3
        nodeOf.set(key, n)
        restNodes.push(minX + i * sx, minY + j * sy, minZ + k * sz)
      }
      return n
    }
    const corners = (c: number) => {
      const i = c % nx
      const k = Math.floor(c / nx) % nz
      const j = Math.floor(c / (nx * nz))
      const out: number[] = []
      for (let dj = 0; dj <= 1; dj++) for (let dk = 0; dk <= 1; dk++) for (let di = 0; di <= 1; di++) out.push(nodeId(i + di, j + dj, k + dk))
      return out // index = di + 2*dk + 4*dj
    }
    const cellCorners = new Map<number, number[]>()
    for (const c of activeCells) cellCorners.set(c, corners(c))

    this.count = restNodes.length / 3
    this.pos = new Float32Array(this.count * 3)
    this.vel = new Float32Array(this.count * 3)
    this.rel = new Float32Array(this.count * 3)
    for (let n = 0; n < this.count; n++) this.restCenter.add(new THREE.Vector3(restNodes[n * 3], restNodes[n * 3 + 1], restNodes[n * 3 + 2]))
    this.restCenter.divideScalar(this.count)
    const tmp = new THREE.Vector3()
    for (let n = 0; n < this.count; n++) {
      tmp.set(restNodes[n * 3], restNodes[n * 3 + 1], restNodes[n * 3 + 2])
      this.rel[n * 3] = tmp.x - this.restCenter.x
      this.rel[n * 3 + 1] = tmp.y - this.restCenter.y
      this.rel[n * 3 + 2] = tmp.z - this.restCenter.z
      place(tmp)
      this.pos[n * 3] = tmp.x
      this.pos[n * 3 + 1] = tmp.y
      this.pos[n * 3 + 2] = tmp.z
    }

    // Springs: the 28 pairs inside each cell (edges, face and body
    // diagonals), shared between neighbouring cells.
    const pairs = new Map<number, number>()
    const stiffness = [1, 1, 0.75, 1, 0.75, 0.75, 0.55]
    for (const cs of cellCorners.values()) {
      for (let a = 0; a < 8; a++) {
        for (let b = a + 1; b < 8; b++) {
          const diff = a ^ b
          const bits = (diff & 1) + ((diff >> 1) & 1) + ((diff >> 2) & 1)
          const p = Math.min(cs[a], cs[b])
          const q = Math.max(cs[a], cs[b])
          pairs.set(p * this.count + q, stiffness[bits === 1 ? 0 : bits === 2 ? 2 : 6])
        }
      }
    }
    this.ci = new Uint32Array(pairs.size)
    this.cj = new Uint32Array(pairs.size)
    this.len = new Float32Array(pairs.size)
    this.stiff = new Float32Array(pairs.size)
    let s = 0
    for (const [key, k] of pairs) {
      const p = Math.floor(key / this.count)
      const q = key % this.count
      this.ci[s] = p
      this.cj[s] = q
      this.len[s] = Math.hypot(
        restNodes[q * 3] - restNodes[p * 3],
        restNodes[q * 3 + 1] - restNodes[p * 3 + 1],
        restNodes[q * 3 + 2] - restNodes[p * 3 + 2],
      )
      this.stiff[s] = k
      s++
    }

    // Trilinear skinning weights.
    this.skinIndex = new Uint32Array(vertexCount * 8)
    this.skinWeight = new Float32Array(vertexCount * 8)
    for (let v = 0; v < vertexCount; v++) {
      const cs = cellCorners.get(cellOf[v])!
      const fx = frac[v * 3]
      const fy = frac[v * 3 + 1]
      const fz = frac[v * 3 + 2]
      for (let c = 0; c < 8; c++) {
        const di = c & 1
        const dk = (c >> 1) & 1
        const dj = (c >> 2) & 1
        this.skinIndex[v * 8 + c] = cs[c]
        this.skinWeight[v * 8 + c] = (di ? fx : 1 - fx) * (dk ? fz : 1 - fz) * (dj ? fy : 1 - fy)
      }
    }
    this.updateFrame()
  }

  /** Current centre of mass and best-fit rotation (shape matching). */
  updateFrame() {
    const p = this.pos
    let cx = 0
    let cy = 0
    let cz = 0
    for (let n = 0; n < this.count; n++) {
      cx += p[n * 3]
      cy += p[n * 3 + 1]
      cz += p[n * 3 + 2]
    }
    cx /= this.count
    cy /= this.count
    cz /= this.count
    this.center.set(cx, cy, cz)
    // A = sum (p - c) q^T, as three columns.
    const A = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ]
    for (let n = 0; n < this.count; n++) {
      const px = p[n * 3] - cx
      const py = p[n * 3 + 1] - cy
      const pz = p[n * 3 + 2] - cz
      const qx = this.rel[n * 3]
      const qy = this.rel[n * 3 + 1]
      const qz = this.rel[n * 3 + 2]
      A[0][0] += px * qx
      A[0][1] += py * qx
      A[0][2] += pz * qx
      A[1][0] += px * qy
      A[1][1] += py * qy
      A[1][2] += pz * qy
      A[2][0] += px * qz
      A[2][1] += py * qz
      A[2][2] += pz * qz
    }
    // Rotation extraction by iteration (Müller et al. 2016), warm-started
    // from last frame's rotation.
    let q = this.rotation
    for (let it = 0; it < 8; it++) {
      const R = quatCols(q)
      let ox = 0
      let oy = 0
      let oz = 0
      let dot = 0
      for (let c = 0; c < 3; c++) {
        const r = R[c]
        const a = A[c]
        ox += r[1] * a[2] - r[2] * a[1]
        oy += r[2] * a[0] - r[0] * a[2]
        oz += r[0] * a[1] - r[1] * a[0]
        dot += r[0] * a[0] + r[1] * a[1] + r[2] * a[2]
      }
      const inv = 1 / (Math.abs(dot) + 1e-9)
      ox *= inv
      oy *= inv
      oz *= inv
      const w = Math.hypot(ox, oy, oz)
      if (w < 1e-9) break
      const h = Math.sin(w / 2) / w
      q = quatMul([ox * h, oy * h, oz * h, Math.cos(w / 2)], q)
      const l = Math.hypot(q[0], q[1], q[2], q[3])
      q = [q[0] / l, q[1] / l, q[2] / l, q[3] / l]
    }
    this.rotation = q
  }

  /** Maps a point in this piece's current frame back to rest space. */
  toRest(v: THREE.Vector3) {
    const R = quatCols(this.rotation)
    const dx = v.x - this.center.x
    const dy = v.y - this.center.y
    const dz = v.z - this.center.z
    // R^T d: dot with each column.
    return new THREE.Vector3(
      R[0][0] * dx + R[0][1] * dy + R[0][2] * dz + this.restCenter.x,
      R[1][0] * dx + R[1][1] * dy + R[1][2] * dz + this.restCenter.y,
      R[2][0] * dx + R[2][1] * dy + R[2][2] * dz + this.restCenter.z,
    )
  }

  /** Maps a rest-space point to where it sits now, rigidly. */
  fromRest(v: THREE.Vector3) {
    const R = quatCols(this.rotation)
    const dx = v.x - this.restCenter.x
    const dy = v.y - this.restCenter.y
    const dz = v.z - this.restCenter.z
    return new THREE.Vector3(
      R[0][0] * dx + R[1][0] * dy + R[2][0] * dz + this.center.x,
      R[0][1] * dx + R[1][1] * dy + R[2][1] * dz + this.center.y,
      R[0][2] * dx + R[1][2] * dy + R[2][2] * dz + this.center.z,
    )
  }

  grab(point: THREE.Vector3) {
    this.grabbed = []
    const p = this.pos
    for (let n = 0; n < this.count; n++) {
      const dx = p[n * 3] - point.x
      const dy = p[n * 3 + 1] - point.y
      const dz = p[n * 3 + 2] - point.z
      const d = Math.hypot(dx, dy, dz)
      if (d < GRAB_RADIUS) this.grabbed.push({ i: n, w: 1 - d / GRAB_RADIUS, ox: dx, oy: dy, oz: dz })
    }
    if (this.grabbed.length === 0) {
      // Nothing that close: take the nearest particle.
      let best = 0
      let bestD = Infinity
      for (let n = 0; n < this.count; n++) {
        const d = Math.hypot(p[n * 3] - point.x, p[n * 3 + 1] - point.y, p[n * 3 + 2] - point.z)
        if (d < bestD) {
          bestD = d
          best = n
        }
      }
      this.grabbed.push({ i: best, w: 1, ox: p[best * 3] - point.x, oy: p[best * 3 + 1] - point.y, oz: p[best * 3 + 2] - point.z })
    }
    this.grabTarget.copy(point)
  }

  release() {
    this.grabbed = []
  }

  /** Adds `impulse` (a velocity) to particles near `point`, fading out. */
  kick(point: THREE.Vector3, impulse: THREE.Vector3, radius: number) {
    const p = this.pos
    for (let n = 0; n < this.count; n++) {
      const d = Math.hypot(p[n * 3] - point.x, p[n * 3 + 1] - point.y, p[n * 3 + 2] - point.z)
      if (d > radius) continue
      const w = 1 - d / radius
      this.vel[n * 3] += impulse.x * w
      this.vel[n * 3 + 1] += impulse.y * w
      this.vel[n * 3 + 2] += impulse.z * w
    }
  }

  /** Moves the whole piece along the table, with a little of that as velocity. */
  shift(dx: number, dz: number, carry: number) {
    for (let n = 0; n < this.count; n++) {
      this.pos[n * 3] += dx
      this.pos[n * 3 + 2] += dz
      this.vel[n * 3] += dx * carry
      this.vel[n * 3 + 2] += dz * carry
    }
    this.center.x += dx
    this.center.z += dz
  }

  /** Gives every particle the same extra velocity. */
  push(vx: number, vy: number, vz: number) {
    for (let n = 0; n < this.count; n++) {
      this.vel[n * 3] += vx
      this.vel[n * 3 + 1] += vy
      this.vel[n * 3 + 2] += vz
    }
  }

  step(dt: number) {
    const p = this.pos
    const v = this.vel
    const n3 = this.count * 3

    // Springs between neighbours, with damping along each spring.
    for (let s = 0; s < this.len.length; s++) {
      const a = this.ci[s] * 3
      const b = this.cj[s] * 3
      const dx = p[b] - p[a]
      const dy = p[b + 1] - p[a + 1]
      const dz = p[b + 2] - p[a + 2]
      const l = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (l < 1e-9) continue
      const ux = dx / l
      const uy = dy / l
      const uz = dz / l
      const rel = (v[b] - v[a]) * ux + (v[b + 1] - v[a + 1]) * uy + (v[b + 2] - v[a + 2]) * uz
      const f = (SPRING_K * (l - this.len[s]) + SPRING_C * rel) * this.stiff[s] * dt
      v[a] += ux * f
      v[a + 1] += uy * f
      v[a + 2] += uz * f
      v[b] -= ux * f
      v[b + 1] -= uy * f
      v[b + 2] -= uz * f
    }

    // Shape matching as a spring: every particle is pulled towards where the
    // rest shape, best fitted to the particles right now, says it belongs.
    this.updateFrame()
    const R = quatCols(this.rotation)
    const c = this.center
    const ks = SHAPE_K * dt
    for (let n = 0; n < this.count; n++) {
      const qx = this.rel[n * 3]
      const qy = this.rel[n * 3 + 1]
      const qz = this.rel[n * 3 + 2]
      v[n * 3] += (R[0][0] * qx + R[1][0] * qy + R[2][0] * qz + c.x - p[n * 3]) * ks
      v[n * 3 + 1] += (R[0][1] * qx + R[1][1] * qy + R[2][1] * qz + c.y - p[n * 3 + 1]) * ks
      v[n * 3 + 2] += (R[0][2] * qx + R[1][2] * qy + R[2][2] * qz + c.z - p[n * 3 + 2]) * ks
    }

    // The grabbed spot is pulled firmly towards the finger.
    for (const gr of this.grabbed) {
      const n = gr.i * 3
      const w = gr.w * dt
      v[n] += (GRAB_K * (this.grabTarget.x + gr.ox - p[n]) - GRAB_C * v[n]) * w
      v[n + 1] += (GRAB_K * (this.grabTarget.y + gr.oy - p[n + 1]) - GRAB_C * v[n + 1]) * w
      v[n + 2] += (GRAB_K * (this.grabTarget.z + gr.oz - p[n + 2]) - GRAB_C * v[n + 2]) * w
    }

    const drag = Math.exp(-AIR_DRAG * dt)
    const g = GRAVITY * dt
    for (let n = 0; n < n3; n += 3) {
      v[n] *= drag
      v[n + 1] = (v[n + 1] + g) * drag
      v[n + 2] *= drag
      p[n] += v[n] * dt
      p[n + 1] += v[n + 1] * dt
      p[n + 2] += v[n + 2] * dt
      // The table: no sinking through, a soft bounce, and friction.
      if (p[n + 1] < 0) {
        p[n + 1] = 0
        // A hard landing bounces a little; resting contact doesn't jitter.
        if (v[n + 1] < 0) v[n + 1] = v[n + 1] < -1 ? v[n + 1] * -0.15 : 0
        v[n] *= 1 - FRICTION
        v[n + 2] *= 1 - FRICTION
      }
    }
  }

  /** Writes skinned vertex positions into `out`. */
  skin(out: Float32Array) {
    const p = this.pos
    const vertexCount = out.length / 3
    for (let v = 0; v < vertexCount; v++) {
      let x = 0
      let y = 0
      let z = 0
      for (let c = 0; c < 8; c++) {
        const w = this.skinWeight[v * 8 + c]
        if (w === 0) continue
        const n = this.skinIndex[v * 8 + c] * 3
        x += p[n] * w
        y += p[n + 1] * w
        z += p[n + 2] * w
      }
      out[v * 3] = x
      out[v * 3 + 1] = y
      out[v * 3 + 2] = z
    }
  }

  /** Largest particle speed, to know when the piece is at rest. */
  /** The average velocity across the table (x, z): how the piece is moving as a whole. */
  drift() {
    let x = 0
    let z = 0
    for (let n = 0; n < this.count; n++) {
      x += this.vel[n * 3]
      z += this.vel[n * 3 + 2]
    }
    return new THREE.Vector2(x / this.count, z / this.count)
  }

  motion() {
    let m = 0
    const v = this.vel
    for (let n = 0; n < this.count * 3; n += 3) m = Math.max(m, Math.abs(v[n]) + Math.abs(v[n + 1]) + Math.abs(v[n + 2]))
    return m
  }
}

// A piece of jelly: its outline in shape space, the mesh built from it and
// the lattice that simulates it.
class JellyPiece {
  readonly outline: Outline
  readonly area: number
  readonly radius: number
  readonly mesh: THREE.Mesh
  readonly lattice: SoftLattice
  // A coarse copy of the outline in rest space, for keeping pieces apart.
  private readonly hull: THREE.Vector3[]
  private readonly positions: Float32Array
  private readonly skinnedAt: Float32Array

  constructor(outline: Outline, material: THREE.Material, place: (v: THREE.Vector3) => THREE.Vector3) {
    this.outline = outline
    this.area = Math.abs(outlineArea(outline))
    const centroid = outlineCentroid(outline)
    this.radius = outlineRadius(outline, centroid)
    const geometry = slab(outline)
    const rest = (geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array
    geometry.setAttribute('restPos', new THREE.BufferAttribute(rest.slice(), 3))
    this.lattice = new SoftLattice(rest, place)
    this.positions = rest
    ;(geometry.getAttribute('position') as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    this.mesh = new THREE.Mesh(geometry, material)
    this.mesh.castShadow = true
    const L = this.lattice
    const every = Math.max(1, Math.ceil(outline.length / 24))
    this.hull = outline.filter((_, i) => i % every === 0).map((q) => new THREE.Vector3(q.x, HEIGHT / 2, -q.y))
    this.skinnedAt = new Float32Array(L.pos.length)
    this.refresh(true)
  }

  get held() {
    return this.lattice.grabbed.length > 0
  }

  /** The piece's outline where it sits now, on the table (body XZ). */
  footprint() {
    return this.hull.map((q) => {
      const w = this.lattice.fromRest(q)
      return new THREE.Vector2(w.x, w.z)
    })
  }

  /** Re-skins the mesh if the lattice has moved visibly since last time. */
  refresh(force = false) {
    const p = this.lattice.pos
    if (!force) {
      let moved = 0
      for (let i = 0; i < p.length; i++) moved = Math.max(moved, Math.abs(p[i] - this.skinnedAt[i]))
      if (moved < 0.0015) return
    }
    this.skinnedAt.set(p)
    const geometry = this.mesh.geometry
    this.lattice.skin(this.positions)
    geometry.getAttribute('position').needsUpdate = true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
  }

  dispose() {
    this.mesh.geometry.dispose()
  }
}

// Separating-axis test for two convex outlines. Returns the shortest push
// that moves b off a, or null if they don't overlap.
function overlapPush(a: THREE.Vector2[], b: THREE.Vector2[]) {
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
function nearestOnConvex(poly: THREE.Vector2[], p: THREE.Vector2) {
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

// ---------------------------------------------------------------------------
// Scene

export function createMelonJellyScene(container: HTMLElement, options: MelonJellyOptions = {}): MelonJellyScene {
  const reducedMotion = options.reducedMotion ?? false

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1.02
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  const canvas = renderer.domElement
  canvas.style.display = 'block'
  canvas.style.width = '100%'
  canvas.style.height = '100%'
  canvas.style.touchAction = 'none'
  canvas.style.cursor = 'crosshair'
  canvas.setAttribute(
    'aria-label',
    'Interactive 3D jelly watermelon. Swipe across it to cut it, grab any spot and pull to stretch and move it, use two fingers to spin it, tap it to make it wobble.',
  )
  canvas.setAttribute('role', 'img')
  container.appendChild(canvas)

  // The knife's trail is drawn on a 2D canvas over the 3D one.
  const trail = document.createElement('canvas')
  trail.style.position = 'absolute'
  trail.style.inset = '0'
  trail.style.width = '100%'
  trail.style.height = '100%'
  trail.style.pointerEvents = 'none'
  container.appendChild(trail)
  const trailCtx = trail.getContext('2d')

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(BACKGROUND)

  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const envMap = pmrem.fromScene(room, 0.04).texture
  scene.environment = envMap
  scene.environmentIntensity = 0.85

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100)
  const cameraTarget = new THREE.Vector3(0, 0.35, 0)

  // Lights: a soft warm key from above-left that casts the shadow, plus sky.
  const hemi = new THREE.HemisphereLight('#ffffff', '#e9e4dc', 0.7)
  scene.add(hemi)
  const key = new THREE.DirectionalLight('#fff6ee', 2.1)
  key.position.set(-2.8, 7.5, 3.6)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.camera.left = -6
  key.shadow.camera.right = 6
  key.shadow.camera.top = 6
  key.shadow.camera.bottom = -6
  key.shadow.camera.near = 1
  key.shadow.camera.far = 20
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.02
  key.shadow.radius = 6
  scene.add(key)
  const rim = new THREE.DirectionalLight('#ffe9ef', 0.9)
  rim.position.set(4, 3, -5)
  scene.add(rim)

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.14 }))
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  scene.add(ground)

  // turntable spins about the world Y axis; body recentres the pieces on it.
  // The simulation runs in body space.
  const turntable = new THREE.Group()
  scene.add(turntable)
  const body = new THREE.Group()
  turntable.add(body)

  const material = createJellyMaterial()
  let pieces: JellyPiece[] = []

  function removePiece(piece: JellyPiece) {
    body.remove(piece.mesh)
    piece.dispose()
  }

  function layoutCenter() {
    let a = 0
    let x = 0
    let z = 0
    for (const p of pieces) {
      a += p.area
      x += p.lattice.center.x * p.area
      z += p.lattice.center.z * p.area
    }
    return a > 0 ? new THREE.Vector2(x / a, z / a) : new THREE.Vector2()
  }

  function buildWhole(drop: boolean) {
    for (const p of pieces) removePiece(p)
    pieces = []
    // Rest space is body space for the whole wedge; it can start a little
    // above the table and drop in with a wobble.
    const lift = drop ? 0.6 : 0
    const whole = new JellyPiece(wedgeOutline(), material, (v) => v.setY(v.y + lift))
    pieces.push(whole)
    body.add(whole.mesh)
    const center = layoutCenter()
    body.position.set(-center.x, 0, -center.y)
    options.onPiecesChange?.(pieces.length)
  }
  buildWhole(!reducedMotion)

  // Start with the rind towards the viewer's lower left, like a slice set
  // down on a table.
  let rotY = -2.6
  let velY = 0
  let elevation = 0.62
  let targetElevation = elevation
  let camDist = 0
  let zoom = 1
  let targetZoom = 1
  let now = 0
  let lastInteraction = -10

  // ---- sizing
  function resize() {
    const w = Math.max(1, container.clientWidth)
    const h = Math.max(1, container.clientHeight)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    const dpr = Math.min(window.devicePixelRatio, 2)
    trail.width = Math.round(w * dpr)
    trail.height = Math.round(h * dpr)
    trailCtx?.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(container)
  resize()

  function placeCamera(frameDt: number) {
    // Fit every piece both ways, easing out as cuts spread them apart.
    const center = layoutCenter()
    let extent = 0
    for (const p of pieces) {
      extent = Math.max(extent, Math.hypot(p.lattice.center.x - center.x, p.lattice.center.z - center.y) + p.radius)
    }
    const halfW = Math.max(1.9, extent + 0.35)
    const vHalf = THREE.MathUtils.degToRad(camera.fov / 2)
    const byHeight = 6.2 * (halfW / 2)
    const byWidth = halfW / (Math.tan(vHalf) * camera.aspect) + 1.2
    const target = Math.max(byHeight, byWidth)
    // Hold the framing while a piece is held, so it stays under the finger.
    if (camDist === 0) camDist = target
    else if (!heldPiece) camDist += (target - camDist) * Math.min(1, frameDt * 2)
    zoom += (targetZoom - zoom) * Math.min(1, frameDt * 10)
    const dist = camDist * zoom
    camera.position.set(0, Math.sin(elevation) * dist + cameraTarget.y, Math.cos(elevation) * dist)
    camera.lookAt(cameraTarget)
  }

  // ---- picking
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const knifePlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -HEIGHT / 2)

  function setRay(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect()
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(ndc, camera)
  }

  /** The piece under the pointer and the exact point hit, if any. */
  function pick(clientX: number, clientY: number) {
    setRay(clientX, clientY)
    const hit = raycaster.intersectObjects(
      pieces.map((p) => p.mesh),
      false,
    )[0]
    if (!hit) return null
    const piece = pieces.find((p) => p.mesh === hit.object)
    return piece ? { piece, point: hit.point } : null
  }

  /** Where the pointer meets the knife's plane, halfway up the jelly. */
  function knifePoint(clientX: number, clientY: number) {
    setRay(clientX, clientY)
    return raycaster.ray.intersectPlane(knifePlane, new THREE.Vector3())
  }

  function toBody(world: THREE.Vector3) {
    body.updateMatrixWorld()
    return body.worldToLocal(world.clone())
  }

  // A body-space point in a piece's shape space (rest XZ, shape y = -z).
  function toShape(piece: JellyPiece, bodyPoint: THREE.Vector3) {
    const r = piece.lattice.toRest(bodyPoint)
    return new THREE.Vector2(r.x, -r.z)
  }

  function overJelly(world: THREE.Vector3) {
    const b = toBody(world)
    return pieces.some((p) => insideConvex(p.outline, toShape(p, b)))
  }

  // ---- the knife
  // Cuts every piece that the stroke from `from` to `to` crosses from one
  // edge to the other. Both ends must lie outside a piece for it to be cut,
  // so a short swipe that stops inside the jelly cuts nothing.
  function cut(from: THREE.Vector3, to: THREE.Vector3) {
    const dir = to.clone().sub(from).setY(0)
    if (dir.lengthSq() < 1e-4) return
    const a = toBody(from)
    const b = toBody(to)

    const next: JellyPiece[] = []
    const fresh: JellyPiece[] = []
    let changed = false
    pieces.forEach((piece, index) => {
      // Pieces so far, counting this one and the ones still to come.
      const total = next.length + (pieces.length - index)
      const sa = toShape(piece, a)
      const sb = toShape(piece, b)
      const crosses =
        !insideConvex(piece.outline, sa) && !insideConvex(piece.outline, sb) && segmentTouches(piece.outline, sa, sb)
      const halves = total < MAX_PIECES && crosses ? splitConvex(piece.outline, sa, sb) : null
      const ok = halves?.every((h) => Math.abs(outlineArea(h)) > MIN_PIECE_AREA && outlineWidth(h) > MIN_PIECE_WIDTH)
      if (!halves || !ok) {
        next.push(piece)
        return
      }
      changed = true
      for (const half of halves) {
        // The new piece starts exactly where that part of the parent is,
        // following the parent's current position and turn.
        const child = new JellyPiece(half, material, (v) => v.copy(piece.lattice.fromRest(v)))
        next.push(child)
        fresh.push(child)
        body.add(child.mesh)
      }
      removePiece(piece)
    })
    if (!changed) return
    pieces = next

    // Nudge everything on each side of the cut away from the knife's line,
    // and give the fresh halves a wobble.
    const d = new THREE.Vector2(b.x - a.x, b.z - a.z).normalize()
    const n = new THREE.Vector2(-d.y, d.x)
    const speed = CUT_SPEED
    for (const p of pieces) {
      const c = p.lattice.center
      const side = Math.sign(d.x * (c.z - a.z) - d.y * (c.x - a.x)) || 1
      p.lattice.push(n.x * side * speed, 0, n.y * side * speed)
      if (fresh.includes(p)) p.lattice.kick(c, new THREE.Vector3(0, -1.6, 0), p.radius * 1.2)
    }
    options.onPiecesChange?.(pieces.length)
  }

  // The grab handle's hand icon, on a 24 by 24 grid.
  const GRAB_ICON = [
    'M18 11.5V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1.4',
    'M14 10V8a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2',
    'M10 9.9V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v5',
    'M6 14a2 2 0 0 0-2-2a2 2 0 0 0-2 2',
    'M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8 2 2 0 1 1 4 0',
  ].map((d) => new Path2D(d))

  // Knife trail points, in CSS pixels, with the time they were added.
  const trailPoints: { x: number; y: number; t: number }[] = []

  function drawOverlay() {
    if (!trailCtx) return
    const w = container.clientWidth
    const h = container.clientHeight
    trailCtx.clearRect(0, 0, w, h)

    // While a piece is held, a grab handle sits on the spot being pulled.
    if (heldPiece) {
      body.updateMatrixWorld()
      const at = body.localToWorld(heldPiece.lattice.grabTarget.clone()).project(camera)
      const x = ((at.x + 1) / 2) * w
      const y = ((1 - at.y) / 2) * h
      trailCtx.shadowColor = 'rgba(40, 30, 20, 0.25)'
      trailCtx.shadowBlur = 10
      trailCtx.fillStyle = 'rgba(255, 255, 255, 0.92)'
      trailCtx.beginPath()
      trailCtx.arc(x, y, 18, 0, Math.PI * 2)
      trailCtx.fill()
      trailCtx.shadowBlur = 0
      // A grabbing hand (the outline of Lucide's "grab" icon, ISC licence).
      trailCtx.save()
      trailCtx.translate(x - 10.5, y - 10.5)
      trailCtx.scale(0.875, 0.875)
      trailCtx.strokeStyle = 'rgba(31, 58, 44, 0.95)'
      trailCtx.lineWidth = 2
      trailCtx.lineCap = 'round'
      trailCtx.lineJoin = 'round'
      for (const d of GRAB_ICON) trailCtx.stroke(d)
      trailCtx.restore()
    }

    const life = 0.22
    while (trailPoints.length && now - trailPoints[0].t > life) trailPoints.shift()
    if (trailPoints.length < 2) return
    trailCtx.lineCap = 'round'
    trailCtx.shadowColor = 'rgba(40, 30, 20, 0.18)'
    trailCtx.shadowBlur = 6
    for (let i = 1; i < trailPoints.length; i++) {
      const p = trailPoints[i - 1]
      const q = trailPoints[i]
      const k = 1 - (now - q.t) / life
      trailCtx.strokeStyle = `rgba(255, 255, 255, ${0.95 * k})`
      trailCtx.lineWidth = 1 + 5 * k
      trailCtx.beginPath()
      trailCtx.moveTo(p.x, p.y)
      trailCtx.lineTo(q.x, q.y)
      trailCtx.stroke()
    }
  }

  // ---- pointer input
  //
  // Press and hold a piece (any size) without moving: after HOLD_TIME it
  // lifts, a grab handle appears, and it follows the finger, stretching from the spot you grabbed.
  // Press and move straight away: that's the knife, which cuts every piece
  // the stroke crosses from edge to edge. Two fingers spin, tilt and pinch
  // to zoom; with a mouse, a right-button or Shift drag spins and the wheel
  // zooms. A quick tap on a piece pokes it.
  type Mode = 'none' | 'pending' | 'hold' | 'spin' | 'knife'
  let mode: Mode = 'none'
  const pointers = new Map<number, { x: number; y: number }>()
  let primaryId = -1
  let lastMoveTime = 0
  let spinX = 0
  let spinY = 0
  let pinch = 0
  // The press waiting to become a grab or a stroke.
  const pending: { x: number; y: number; time: number; piece: JellyPiece | null; point: THREE.Vector3 } = {
    x: 0,
    y: 0,
    time: 0,
    piece: null,
    point: new THREE.Vector3(),
  }
  // Knife state: where the blade last was, whether it is over the jelly,
  // and where it came in (only set when it entered from outside).
  let knifeLast: THREE.Vector3 | null = null
  let knifeInside = false
  let knifeEntry: THREE.Vector3 | null = null
  let heldPiece: JellyPiece | null = null
  // The grab follows the pointer on a level plane at the height it was
  // grabbed, lifted a little while held.
  const holdPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const holdPoint = new THREE.Vector3()
  let holdLift = 0
  let interacted = false

  function noteInteraction() {
    lastInteraction = now
    if (!interacted) {
      interacted = true
      options.onFirstInteraction?.()
    }
  }

  function trailPoint(x: number, y: number) {
    const rect = canvas.getBoundingClientRect()
    trailPoints.push({ x: x - rect.left, y: y - rect.top, t: now })
  }

  /**
   * The piece under the pointer, and where on it (world space). If the ray
   * misses every piece, the nearest piece within PICK_SLACK of the pointer
   * still counts, so small pieces don't need a pixel-perfect press.
   */
  function pickPiece(clientX: number, clientY: number) {
    const hit = pick(clientX, clientY)
    if (hit) return hit
    const p = knifePoint(clientX, clientY)
    if (!p) return null
    const b = toBody(p)
    const at = new THREE.Vector2(b.x, b.z)
    let best: { piece: JellyPiece; point: THREE.Vector3 } | null = null
    let bestD = PICK_SLACK
    for (const piece of pieces) {
      const near = nearestOnConvex(piece.footprint(), at)
      if (near.distance < bestD) {
        bestD = near.distance
        const local = new THREE.Vector3(near.point.x, HEIGHT * 0.7, near.point.y)
        body.updateMatrixWorld()
        best = { piece, point: body.localToWorld(local) }
      }
    }
    return best
  }

  function release() {
    heldPiece?.lattice.release()
    heldPiece = null
  }

  function pointerCentre() {
    const pts = [...pointers.values()]
    return {
      x: pts.reduce((sum, p) => sum + p.x, 0) / pts.length,
      y: pts.reduce((sum, p) => sum + p.y, 0) / pts.length,
    }
  }

  function pointerSpread() {
    const pts = [...pointers.values()]
    return pts.length < 2 ? 0 : Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
  }

  function startSpin() {
    release()
    knifeLast = null
    knifeEntry = null
    mode = 'spin'
    velY = 0
    const c = pointerCentre()
    spinX = c.x
    spinY = c.y
    pinch = pointerSpread()
    lastMoveTime = performance.now()
  }

  function startHold() {
    const piece = pending.piece
    if (!piece) return
    mode = 'hold'
    heldPiece = piece
    const p = toBody(pending.point)
    piece.lattice.grab(p)
    holdPoint.copy(p)
    holdLift = 0
    holdPlane.set(new THREE.Vector3(0, 1, 0), -pending.point.y)
    canvas.style.cursor = 'grabbing'
    // A little squeeze to show it's been picked up.
    piece.lattice.kick(p, new THREE.Vector3(0, -1.2, 0), 0.7)
  }

  function startKnife(x: number, y: number) {
    mode = 'knife'
    const p = knifePoint(x, y)
    knifeLast = p
    knifeInside = p ? overJelly(p) : false
    // A stroke that starts on the jelly has no entry point, so the piece it
    // started on isn't cut unless the blade leaves and comes back in.
    knifeEntry = null
    trailPoint(x, y)
  }

  function knifeMove(x: number, y: number) {
    trailPoint(x, y)
    const p = knifePoint(x, y)
    if (!p) return
    const inside = overJelly(p)
    if (!knifeInside && inside) {
      // Coming in from outside: remember where the blade entered.
      knifeEntry = knifeLast ? knifeLast.clone() : null
    } else if (knifeInside && !inside) {
      // Out the other side: cut along the line it travelled.
      if (knifeEntry) cut(knifeEntry, p)
      knifeEntry = null
    } else if (!knifeInside && !inside && knifeLast) {
      // A fast flick can cross a whole piece between two pointer events.
      cut(knifeLast, p)
    }
    knifeInside = inside
    knifeLast = p
  }

  function onPointerDown(e: PointerEvent) {
    // A fresh first finger: forget any pointer whose "up" never arrived
    // (some browsers drop it), which would otherwise look like a second
    // finger and turn every later press into a spin.
    if (e.isPrimary) pointers.clear()
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      // Capture can fail if the pointer is already gone; carry on without it.
    }
    noteInteraction()
    if (pointers.size >= 2) {
      startSpin()
      return
    }
    primaryId = e.pointerId
    lastMoveTime = performance.now()
    if (e.button === 2 || e.shiftKey) {
      startSpin()
      return
    }
    const hit = pickPiece(e.clientX, e.clientY)
    mode = 'pending'
    pending.x = e.clientX
    pending.y = e.clientY
    pending.time = now
    pending.piece = hit ? hit.piece : null
    if (hit) pending.point.copy(hit.point)
  }

  function onPointerMove(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) {
      // Hovering with a mouse: a hand over the jelly, the knife elsewhere.
      if (pointers.size === 0 && e.pointerType === 'mouse') canvas.style.cursor = pickPiece(e.clientX, e.clientY) ? 'grab' : 'crosshair'
      return
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    lastInteraction = now

    if (mode === 'spin') {
      const c = pointerCentre()
      const t = performance.now()
      const dt = Math.max(1, t - lastMoveTime) / 1000
      const turn = (c.x - spinX) * 0.0085
      rotY += turn
      velY = THREE.MathUtils.lerp(velY, turn / dt, 0.5)
      targetElevation = THREE.MathUtils.clamp(targetElevation + (c.y - spinY) * 0.004, 0.12, 1.1)
      // Pinch: fingers apart zooms in, together zooms out.
      const spread = pointerSpread()
      if (pinch > 0 && spread > 0) zoomBy(pinch / spread)
      pinch = spread
      spinX = c.x
      spinY = c.y
      lastMoveTime = t
      return
    }
    if (e.pointerId !== primaryId) return
    if (mode === 'pending') {
      if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > HOLD_SLOP) {
        startKnife(pending.x, pending.y)
        knifeMove(e.clientX, e.clientY)
      }
    } else if (mode === 'knife') {
      knifeMove(e.clientX, e.clientY)
    } else if (mode === 'hold' && heldPiece) {
      setRay(e.clientX, e.clientY)
      const w = raycaster.ray.intersectPlane(holdPlane, new THREE.Vector3())
      if (!w) return
      const p = toBody(w)
      // Keep it within reach of the camera.
      const center = layoutCenter()
      const off = new THREE.Vector2(p.x - center.x, p.z - center.y)
      if (off.length() > 4.2) {
        off.setLength(4.2)
        p.x = center.x + off.x
        p.z = center.y + off.y
      }
      holdPoint.copy(p)
      lastMoveTime = performance.now()
    }
  }

  function onPointerUp(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return
    pointers.delete(e.pointerId)
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)

    if (mode === 'spin') {
      if (pointers.size === 0) {
        if (performance.now() - lastMoveTime > 90) velY = 0
        mode = 'none'
      } else {
        // One finger lifted: carry on with the rest.
        startSpin()
      }
      return
    }
    if (e.pointerId !== primaryId) return
    primaryId = -1

    if (mode === 'pending' && pending.piece) {
      // A tap: press the spot down and let it bounce.
      pending.piece.lattice.kick(toBody(pending.point), new THREE.Vector3(0, -2.6, 0), 0.9)
    } else if (mode === 'hold') {
      release()
    }
    // A stroke that ends on the jelly cuts nothing more: only full crossings cut.
    knifeLast = null
    knifeEntry = null
    knifeInside = false
    mode = 'none'
    canvas.style.cursor = e.pointerType === 'mouse' && pickPiece(e.clientX, e.clientY) ? 'grab' : 'crosshair'
  }

  function onContextMenu(e: Event) {
    e.preventDefault()
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault()
    zoomBy(Math.exp(e.deltaY * 0.0012))
  }

  function zoomBy(factor: number) {
    targetZoom = THREE.MathUtils.clamp(targetZoom * factor, MIN_ZOOM, MAX_ZOOM)
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)
  canvas.addEventListener('lostpointercapture', onPointerUp)
  canvas.addEventListener('contextmenu', onContextMenu)
  canvas.addEventListener('wheel', onWheel, { passive: false })

  // Pieces collide like solid jelly. Where two outlines overlap they are
  // pushed apart (all of it on the piece that isn't held), and if they were
  // moving into each other they bounce: each takes a share of the other's
  // momentum by size, and the hit dents both pieces where they touched, so
  // they squash and wobble on impact. A held piece hits as if it were very
  // heavy, so a swing sends the other piece flying.
  const RESTITUTION = 0.35
  const MIN_HIT = 0.12
  function separate() {
    if (pieces.length < 2) return
    const drifts = pieces.map((p) => p.lattice.drift())
    for (let pass = 0; pass < 3; pass++) {
      const shapes = pieces.map((p) => p.footprint())
      let moved = false
      for (let i = 0; i < pieces.length; i++) {
        for (let j = i + 1; j < pieces.length; j++) {
          const a = pieces[i]
          const b = pieces[j]
          const dx = b.lattice.center.x - a.lattice.center.x
          const dz = b.lattice.center.z - a.lattice.center.z
          const reach = a.radius + b.radius
          if (dx * dx + dz * dz > reach * reach) continue
          const push = overlapPush(shapes[i], shapes[j])
          if (!push) continue
          moved = true
          const depth = push.length()
          const n = push.clone().divideScalar(depth || 1)

          // Where they touch: midway between the deepest points of each.
          let deepA = shapes[i][0]
          let deepB = shapes[j][0]
          for (const v of shapes[i]) if (v.dot(n) > deepA.dot(n)) deepA = v
          for (const v of shapes[j]) if (v.dot(n) < deepB.dot(n)) deepB = v
          const contact = new THREE.Vector3((deepA.x + deepB.x) / 2, HEIGHT * 0.5, (deepA.y + deepB.y) / 2)

          // Inverse masses by area; a held piece doesn't give way.
          const invA = a.held ? 0 : 1 / a.area
          const invB = b.held ? 0 : 1 / b.area
          const invSum = invA + invB
          if (invSum === 0) continue

          // Bounce, only on the first pass and only if closing in.
          if (pass === 0) {
            const closing = drifts[j].clone().sub(drifts[i]).dot(n)
            if (closing < -MIN_HIT) {
              const impulse = (-(1 + RESTITUTION) * closing) / invSum
              const va = n.clone().multiplyScalar(-impulse * invA)
              const vb = n.clone().multiplyScalar(impulse * invB)
              if (invA > 0) {
                a.lattice.push(va.x, 0, va.y)
                drifts[i].add(va)
              }
              if (invB > 0) {
                b.lattice.push(vb.x, 0, vb.y)
                drifts[j].add(vb)
              }
              // The dent: the near side of each piece is knocked inwards,
              // harder for a harder hit, then springs back and wobbles.
              const dent = Math.min(-closing, 6) * 0.55
              const radius = 0.55
              a.lattice.kick(contact, new THREE.Vector3(-n.x * dent, -0.15 * dent, -n.y * dent), radius)
              b.lattice.kick(contact, new THREE.Vector3(n.x * dent, -0.15 * dent, n.y * dent), radius)
            }
          }

          // Positional fix so they end up just touching.
          const shareA = invA / invSum
          const shareB = invB / invSum
          const fix = push.multiplyScalar(1.02)
          if (shareA > 0) {
            a.lattice.shift(-fix.x * shareA, -fix.y * shareA, 1)
            for (const v of shapes[i]) v.addScaledVector(fix, -shareA)
          }
          if (shareB > 0) {
            b.lattice.shift(fix.x * shareB, fix.y * shareB, 1)
            for (const v of shapes[j]) v.addScaledVector(fix, shareB)
          }
        }
      }
      if (!moved) break
    }
  }

  // ---- loop
  let frame = 0
  let last = performance.now()
  let running = true

  function tick() {
    if (!running) return
    frame = requestAnimationFrame(tick)
    const t = performance.now()
    const frameDt = Math.min((t - last) / 1000, 1 / 20)
    last = t
    // Fixed small substeps keep the simulation stable at any frame rate.
    const sub = Math.max(1, Math.ceil(frameDt / (1 / 240)))
    const dt = frameDt / sub
    for (let i = 0; i < sub; i++) update(dt)
    separate()
    for (const p of pieces) p.refresh()
    placeCamera(frameDt)
    renderer.render(scene, camera)
    drawOverlay()
  }

  function update(dt: number) {
    now += dt

    // A press held still on a piece long enough picks it up.
    if (mode === 'pending' && pending.piece && now - pending.time >= HOLD_TIME) {
      if (pieces.includes(pending.piece)) startHold()
      else mode = 'none'
    }

    // Spin: inertia after a flick, and a slow idle turn when left alone.
    if (mode !== 'spin') {
      rotY += velY * dt
      velY *= Math.exp(-dt * 2.2)
      const idleFor = now - lastInteraction
      if (!reducedMotion && idleFor > 4) rotY += 0.16 * Math.min(1, (idleFor - 4) / 2) * dt
    }
    turntable.rotation.y = rotY
    elevation += (targetElevation - elevation) * Math.min(1, dt * 8)

    // The held spot rises a little while held and tracks the pointer.
    if (heldPiece) {
      holdLift += (GRAB_LIFT - holdLift) * Math.min(1, dt * 10)
      heldPiece.lattice.grabTarget.set(holdPoint.x, holdPoint.y + holdLift, holdPoint.z)
    }

    // Keep the pieces, however spread out, centred on the turntable (but
    // not while one is held, or it would slide out from under the finger).
    if (!heldPiece) {
      const center = layoutCenter()
      const ease = Math.min(1, dt * 1.5)
      body.position.x += (-center.x - body.position.x) * ease
      body.position.z += (-center.y - body.position.z) * ease
    }

    for (const piece of pieces) piece.lattice.step(dt)
  }

  function onVisibility() {
    if (document.hidden) {
      running = false
      cancelAnimationFrame(frame)
    } else if (!running) {
      running = true
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  document.addEventListener('visibilitychange', onVisibility)

  placeCamera(0)
  frame = requestAnimationFrame(tick)

  return {
    reset() {
      release()
      mode = 'none'
      buildWhole(true)
    },
    zoomBy,
    resetView() {
      rotY = -2.6
      velY = 0
      targetElevation = 0.62
      targetZoom = 1
    },
    dispose() {
      running = false
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', onVisibility)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('lostpointercapture', onPointerUp)
      canvas.removeEventListener('contextmenu', onContextMenu)
      canvas.removeEventListener('wheel', onWheel)
      resizeObserver.disconnect()
      for (const piece of pieces) piece.dispose()
      pieces = []
      material.dispose()
      ground.geometry.dispose()
      ;(ground.material as THREE.Material).dispose()
      envMap.dispose()
      pmrem.dispose()
      room.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
      trail.remove()
    },
  }
}
