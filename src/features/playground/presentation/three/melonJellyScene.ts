import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

// A glossy jelly watermelon wedge that you spin, poke and cut with a knife.
//
// Everything is built in code. Every piece of jelly is a convex outline in
// one shared "shape space" (the flat plane of the original wedge), extruded
// into a rounded slab. The colour bands (red flesh, cream, lime, striped
// rind) are painted per pixel from the distance to the wedge's apex in that
// space, so wherever you cut, the inside of each piece shows the right
// layers and the pieces still line up. A knife swipe becomes a vertical
// plane; each piece it crosses is clipped into two convex halves, which are
// rebuilt as slabs and nudged apart. The wobble is a set of damped springs
// (twist, shear, squash) that a few lines injected into
// MeshPhysicalMaterial's vertex shader turn into a jelly-like deformation.

export interface MelonJellyScene {
  /** Puts the wedge back together in one piece. */
  reset: () => void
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
// How far the two sides of a cut slide apart.
const CUT_GAP = 0.13

const BACKGROUND = '#f1f0ec'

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

const palette = {
  uRedDeep: { value: new THREE.Color('#d8203f') },
  uRedLight: { value: new THREE.Color('#ef5a70') },
  uCream: { value: new THREE.Color('#f6efd2') },
  uLime: { value: new THREE.Color('#b9d47c') },
  uRind: { value: new THREE.Color('#3d7a30') },
  uStripe: { value: new THREE.Color('#123f19') },
}

interface WobbleUniforms {
  uTwist: THREE.IUniform<number>
  uShear: THREE.IUniform<THREE.Vector2>
  uSquash: THREE.IUniform<number>
  uPivot: THREE.IUniform<THREE.Vector2>
  uTime: THREE.IUniform<number>
  uIdle: THREE.IUniform<number>
}

const VERTEX_PARS = /* glsl */ `
uniform float uTwist;
uniform vec2 uShear;
uniform float uSquash;
uniform vec2 uPivot;
uniform float uTime;
uniform float uIdle;
varying vec3 vShapePos;
`

const VERTEX_DEFORM = /* glsl */ `
vShapePos = position;
float jh = clamp(position.y / ${HEIGHT.toFixed(4)}, 0.0, 1.0);
float jh2 = jh * jh * (3.0 - 2.0 * jh);

// Squash down from the base and bulge out around the piece's centre.
float sq = uSquash + uIdle * sin(uTime * 1.7) * 0.01;
transformed.y *= (1.0 - sq);
transformed.xz = uPivot + (transformed.xz - uPivot) * (1.0 + sq * 0.5);

// Twist: the top turns relative to the base, more the higher up.
float ta = uTwist * jh2;
vec2 rel = transformed.xz - uPivot;
float cs = cos(ta);
float sn = sin(ta);
transformed.xz = uPivot + vec2(rel.x * cs + rel.y * sn, -rel.x * sn + rel.y * cs);

// Shear: the top slides sideways relative to the base.
transformed.xz += uShear * jh2;

// A faint surface ripple while it's moving.
float energy = clamp(abs(uSquash) * 6.0 + length(uShear) * 4.0 + abs(uTwist) * 3.0, 0.0, 1.0);
transformed.y += sin(position.x * 3.1 + uTime * 9.0) * sin(position.z * 2.7 - uTime * 7.5) * 0.02 * jh * energy;
`

const FRAGMENT_PARS = /* glsl */ `
varying vec3 vShapePos;
uniform vec3 uRedDeep;
uniform vec3 uRedLight;
uniform vec3 uCream;
uniform vec3 uLime;
uniform vec3 uRind;
uniform vec3 uStripe;

float jellyTrans = 1.0;
float rindMask = 0.0;
float fleshMask = 1.0;

float jHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
float jNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(jHash(i), jHash(i + vec2(1.0, 0.0)), u.x),
             mix(jHash(i + vec2(0.0, 1.0)), jHash(i + vec2(1.0, 1.0)), u.x), u.y);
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

  rindMask = max(tLime * 0.6, tRind);
  fleshMask = 1.0 - tCream;
  jellyTrans = mix(1.0, 0.1, max(tCream * 0.55, rindMask));
  return c;
}
`

function createJellyMaterial(wobble: WobbleUniforms) {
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
    Object.assign(shader.uniforms, palette, wobble)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_DEFORM}`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = jellyColor(vShapePos);')
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.4, rindMask);',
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
  // Every jelly material compiles to the same program; only uniforms differ.
  material.customProgramCacheKey = () => 'melon-jelly-v1'
  return material
}

// ---------------------------------------------------------------------------
// Springs

const WOBBLE_K = 150
const WOBBLE_C = 4.8

class Spring {
  x = 0
  v = 0
  step(dt: number, k: number, c: number, target = 0, force = 0) {
    const a = -k * (this.x - target) - c * this.v + force
    this.v += a * dt
    this.x += this.v * dt
  }
  get settled() {
    return Math.abs(this.x) < 1e-3 && Math.abs(this.v) < 1e-2
  }
}


// One jelly body: a mesh plus its wobble springs.
class JellyBody {
  readonly mesh: THREE.Mesh
  readonly material: THREE.MeshPhysicalMaterial
  readonly uniforms: WobbleUniforms
  readonly twist = new Spring()
  readonly shearX = new Spring()
  readonly shearZ = new Spring()
  readonly squash = new Spring()

  constructor(geometry: THREE.BufferGeometry, pivot: THREE.Vector2, time: THREE.IUniform<number>, idle: THREE.IUniform<number>) {
    this.uniforms = {
      uTwist: { value: 0 },
      uShear: { value: new THREE.Vector2() },
      uSquash: { value: 0 },
      uPivot: { value: pivot },
      uTime: time,
      uIdle: idle,
    }
    this.material = createJellyMaterial(this.uniforms)
    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.castShadow = true
  }

  copyWobbleFrom(other: JellyBody) {
    for (const key of ['twist', 'shearX', 'shearZ', 'squash'] as const) {
      this[key].x = other[key].x
      this[key].v = other[key].v
    }
  }

  step(dt: number, twistForce: number, shearForce: THREE.Vector2) {
    this.twist.step(dt, WOBBLE_K * 0.8, WOBBLE_C, 0, twistForce)
    this.shearX.step(dt, WOBBLE_K, WOBBLE_C, 0, shearForce.x)
    this.shearZ.step(dt, WOBBLE_K, WOBBLE_C, 0, shearForce.y)
    this.squash.step(dt, WOBBLE_K * 1.3, WOBBLE_C * 1.2)
    this.twist.x = THREE.MathUtils.clamp(this.twist.x, -0.3, 0.3)
    this.squash.x = THREE.MathUtils.clamp(this.squash.x, -0.25, 0.32)
    this.uniforms.uTwist.value = this.twist.x
    this.uniforms.uShear.value.set(
      THREE.MathUtils.clamp(this.shearX.x, -0.4, 0.4),
      THREE.MathUtils.clamp(this.shearZ.x, -0.4, 0.4),
    )
    this.uniforms.uSquash.value = this.squash.x
  }

  dispose() {
    this.material.dispose()
    this.mesh.geometry.dispose()
  }
}

const UP = new THREE.Vector3(0, 1, 0)

// A piece of jelly: its outline in shape space, a slab built from it, and
// springs that slide, turn and lift it to where it was pushed or dragged.
class JellyPiece {
  readonly outline: Outline
  readonly centroid: THREE.Vector2
  readonly area: number
  readonly radius: number
  readonly group = new THREE.Group()
  readonly body: JellyBody
  readonly px = new Spring()
  readonly pz = new Spring()
  readonly py = new Spring()
  readonly rot = new Spring()
  tx = 0
  tz = 0
  trot = 0
  held = false
  // A coarse copy of the outline around the centroid, for bumping.
  private readonly hull: THREE.Vector2[]
  private prevVel = new THREE.Vector3()

  constructor(outline: Outline, time: THREE.IUniform<number>, idle: THREE.IUniform<number>) {
    this.outline = outline
    this.centroid = outlineCentroid(outline)
    this.area = Math.abs(outlineArea(outline))
    this.radius = outlineRadius(outline, this.centroid)
    // The group sits at the centroid; the mesh is offset so its shape-space
    // coordinates (which the shader paints from) stay untouched.
    const local = this.localCentroid
    this.body = new JellyBody(slab(outline), local, time, idle)
    this.body.mesh.position.set(-local.x, 0, -local.y)
    this.group.add(this.body.mesh)
    const step = Math.max(1, Math.ceil(outline.length / 24))
    this.hull = outline
      .filter((_, i) => i % step === 0)
      .map((p) => new THREE.Vector2(p.x - this.centroid.x, -(p.y - this.centroid.y)))
  }

  /** The centroid in the mesh's own XZ (shape y -> scene -z). */
  get localCentroid() {
    return new THREE.Vector2(this.centroid.x, -this.centroid.y)
  }

  /** The outline where the piece is now, in the body's XZ. */
  worldHull() {
    const c = Math.cos(this.rot.x)
    const s = Math.sin(this.rot.x)
    // Same rotation as rotation.y: x' = x cos + z sin, z' = -x sin + z cos.
    return this.hull.map((p) => new THREE.Vector2(this.px.x + p.x * c + p.y * s, this.pz.x - p.x * s + p.y * c))
  }

  place(x: number, z: number, rot: number) {
    this.px.x = this.tx = x
    this.pz.x = this.tz = z
    this.rot.x = this.trot = rot
    this.prevVel.set(0, 0, 0)
    this.sync()
  }

  step(dt: number, twistForce: number) {
    // Held pieces follow the finger closely; loose ones settle softly.
    const k = this.held ? 260 : 70
    const c = this.held ? 20 : 9
    this.px.step(dt, k, c, this.tx)
    this.pz.step(dt, k, c, this.tz)
    this.rot.step(dt, 70, 9, this.trot)
    const wasAbove = this.py.x > 0.02
    this.py.step(dt, 160, 9, this.held ? 0.16 : 0)
    if (this.py.x < 0) {
      // Landing: stop at the table and squash a little, harder if it fell fast.
      if (wasAbove || this.py.v < -0.6) this.body.squash.v += Math.min(3.2, -this.py.v * 1.6)
      this.py.x = 0
      this.py.v = 0
    }

    // The jelly's inertia: moving the piece leaves its top leaning back, and
    // speeding up or stopping makes it slosh.
    const vel = new THREE.Vector3(this.px.v, 0, this.pz.v)
    const acc = vel.clone().sub(this.prevVel).divideScalar(Math.max(dt, 1e-4))
    this.prevVel.copy(vel)
    const push = vel.multiplyScalar(this.held ? 16 : 8).add(acc.multiplyScalar(this.held ? 0.9 : 0.5))
    push.applyAxisAngle(UP, -this.rot.x)
    this.body.step(dt, twistForce, new THREE.Vector2(-push.x, -push.z))
    this.sync()
  }

  private sync() {
    this.group.position.set(this.px.x, this.py.x, this.pz.x)
    this.group.rotation.y = this.rot.x
  }

  dispose() {
    this.body.dispose()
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
        // Point the push from a towards b.
        axis.copy(n).multiplyScalar(maxA - minB < maxB - minA ? 1 : -1)
      }
    }
  }
  return axis.multiplyScalar(best)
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
  canvas.setAttribute('aria-label', 'Interactive 3D jelly watermelon. Swipe across it to cut it, drag a piece to move it, use two fingers to spin it, tap a piece to make it wobble.')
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
  const turntable = new THREE.Group()
  scene.add(turntable)
  const body = new THREE.Group()
  turntable.add(body)

  const time: THREE.IUniform<number> = { value: 0 }
  const idle: THREE.IUniform<number> = { value: reducedMotion ? 0 : 1 }

  let pieces: JellyPiece[] = []

  function addPiece(piece: JellyPiece) {
    pieces.push(piece)
    body.add(piece.group)
  }

  function removePiece(piece: JellyPiece) {
    body.remove(piece.group)
    piece.dispose()
  }

  function layoutCenter() {
    let a = 0
    let x = 0
    let z = 0
    for (const p of pieces) {
      a += p.area
      x += p.tx * p.area
      z += p.tz * p.area
    }
    return a > 0 ? new THREE.Vector2(x / a, z / a) : new THREE.Vector2()
  }

  function buildWhole() {
    for (const p of pieces) removePiece(p)
    pieces = []
    const whole = new JellyPiece(wedgeOutline(), time, idle)
    const c = whole.localCentroid
    whole.place(c.x, c.y, 0)
    addPiece(whole)
    const center = layoutCenter()
    body.position.set(-center.x, 0, -center.y)
    options.onPiecesChange?.(pieces.length)
    return whole
  }
  buildWhole()

  // Start with the rind towards the viewer's lower left, like a slice set
  // down on a table.
  let rotY = -2.6
  let velY = 0
  let prevRotY = rotY
  let omega = 0
  let prevOmega = 0
  let elevation = 0.62
  let targetElevation = elevation
  let camDist = 0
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
    for (const p of pieces) extent = Math.max(extent, Math.hypot(p.tx - center.x, p.tz - center.y) + p.radius)
    const halfW = Math.max(1.9, extent + 0.35)
    const vHalf = THREE.MathUtils.degToRad(camera.fov / 2)
    const byHeight = 6.2 * (halfW / 2)
    const byWidth = halfW / (Math.tan(vHalf) * camera.aspect) + 1.2
    const target = Math.max(byHeight, byWidth)
    // Hold the zoom while a piece is being dragged, so it stays under the finger.
    if (camDist === 0) camDist = target
    else if (!heldPiece) camDist += (target - camDist) * Math.min(1, frameDt * 2)
    camera.position.set(0, Math.sin(elevation) * camDist + cameraTarget.y, Math.cos(elevation) * camDist)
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
      pieces.map((p) => p.body.mesh),
      false,
    )[0]
    if (!hit) return null
    const piece = pieces.find((p) => p.body.mesh === hit.object)
    return piece ? { piece, point: hit.point } : null
  }

  /** Where the pointer meets the knife's plane, halfway up the jelly. */
  function knifePoint(clientX: number, clientY: number) {
    setRay(clientX, clientY)
    return raycaster.ray.intersectPlane(knifePlane, new THREE.Vector3())
  }

  function toShape(piece: JellyPiece, world: THREE.Vector3) {
    const local = piece.body.mesh.worldToLocal(world.clone())
    return new THREE.Vector2(local.x, -local.z)
  }

  function overJelly(world: THREE.Vector3) {
    return pieces.some((p) => insideConvex(p.outline, toShape(p, world)))
  }

  // ---- the knife
  function cut(from: THREE.Vector3, to: THREE.Vector3) {
    scene.updateMatrixWorld()
    // Lengthen the stroke a little at both ends so a swipe that stops just
    // short of an edge still goes through.
    const dir = to.clone().sub(from).setY(0)
    if (dir.lengthSq() < 1e-4) return
    dir.normalize()
    const a = from.clone().addScaledVector(dir, -0.35)
    const b = to.clone().addScaledVector(dir, 0.35)

    const next: JellyPiece[] = []
    const fresh = new Set<JellyPiece>()
    let changed = false
    pieces.forEach((piece, index) => {
      // Pieces so far, counting this one and the ones still to come.
      const total = next.length + (pieces.length - index)
      const sa = toShape(piece, a)
      const sb = toShape(piece, b)
      const halves = total < MAX_PIECES && segmentTouches(piece.outline, sa, sb) ? splitConvex(piece.outline, sa, sb) : null
      const ok = halves?.every((h) => Math.abs(outlineArea(h)) > MIN_PIECE_AREA && outlineWidth(h) > MIN_PIECE_WIDTH)
      if (!halves || !ok) {
        next.push(piece)
        return
      }
      changed = true
      const parentLocal = piece.localCentroid
      for (const half of halves) {
        const child = new JellyPiece(half, time, idle)
        // Keep the child exactly where that part of the parent was.
        const offset = new THREE.Vector3(child.localCentroid.x - parentLocal.x, 0, child.localCentroid.y - parentLocal.y)
        offset.applyAxisAngle(UP, piece.rot.x)
        child.place(piece.px.x + offset.x, piece.pz.x + offset.z, piece.rot.x)
        child.tx = piece.tx + offset.x
        child.tz = piece.tz + offset.z
        child.trot = piece.trot
        child.px.v = piece.px.v
        child.pz.v = piece.pz.v
        child.body.copyWobbleFrom(piece.body)
        child.body.squash.v += 1.8
        next.push(child)
        fresh.add(child)
        body.add(child.group)
      }
      body.remove(piece.group)
      piece.dispose()
    })
    if (!changed) return
    pieces = next

    // Slide everything on each side of the cut away from the knife's line,
    // in the body's frame.
    const inv = body.matrixWorld.clone().invert()
    const A = a.clone().applyMatrix4(inv)
    const B = b.clone().applyMatrix4(inv)
    const d = new THREE.Vector2(B.x - A.x, B.z - A.z).normalize()
    const n = new THREE.Vector2(-d.y, d.x)
    for (const p of pieces) {
      const side = Math.sign(d.x * (p.tz - A.z) - d.y * (p.tx - A.x)) || 1
      p.tx += n.x * side * (CUT_GAP / 2)
      p.tz += n.y * side * (CUT_GAP / 2)
      p.px.v += n.x * side * 1.4
      p.pz.v += n.y * side * 1.4
      if (fresh.has(p)) p.trot += side * 0.05
    }
    options.onPiecesChange?.(pieces.length)
  }

  // Knife trail points, in CSS pixels, with the time they were added.
  const trailPoints: { x: number; y: number; t: number }[] = []

  function drawTrail() {
    if (!trailCtx) return
    const w = container.clientWidth
    const h = container.clientHeight
    trailCtx.clearRect(0, 0, w, h)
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
  // Start on the jelly: grab that piece and drag it around. Start anywhere
  // else: draw the knife. Two fingers (or a right-button or Shift drag with a
  // mouse) spin the plate and tilt the view. A quick tap on a piece pokes it.
  type Mode = 'none' | 'hold' | 'spin' | 'knife'
  let mode: Mode = 'none'
  const pointers = new Map<number, { x: number; y: number }>()
  let primaryId = -1
  let downX = 0
  let downY = 0
  let downTime = 0
  let lastMoveTime = 0
  let spinX = 0
  let spinY = 0
  let knifeFrom: THREE.Vector3 | null = null
  let knifeLast: THREE.Vector3 | null = null
  let heldPiece: JellyPiece | null = null
  const grabOffset = new THREE.Vector2()
  let interacted = false

  function noteInteraction() {
    lastInteraction = now
    if (!interacted) {
      interacted = true
      options.onFirstInteraction?.()
    }
  }

  function poke(piece: JellyPiece, worldPoint: THREE.Vector3) {
    const target = piece.body
    const local = target.mesh.worldToLocal(worldPoint.clone())
    const c = target.uniforms.uPivot.value
    const away = new THREE.Vector2(c.x - local.x, c.y - local.z)
    if (away.lengthSq() > 1e-6) away.normalize()
    target.squash.v += 2.6
    target.shearX.v += away.x * 1.6
    target.shearZ.v += away.y * 1.6
    target.twist.v += (Math.random() - 0.5) * 1.2
  }

  function trailPoint(x: number, y: number) {
    const rect = canvas.getBoundingClientRect()
    trailPoints.push({ x: x - rect.left, y: y - rect.top, t: now })
  }

  /** The pointer's spot on the knife plane, in the body's XZ. */
  function bodyPoint(clientX: number, clientY: number) {
    const p = knifePoint(clientX, clientY)
    if (!p) return null
    body.updateMatrixWorld()
    const local = body.worldToLocal(p)
    return new THREE.Vector2(local.x, local.z)
  }

  function release() {
    if (heldPiece) heldPiece.held = false
    heldPiece = null
  }

  function startSpin() {
    release()
    knifeFrom = null
    knifeLast = null
    mode = 'spin'
    velY = 0
    const pts = [...pointers.values()]
    spinX = pts.reduce((sum, p) => sum + p.x, 0) / pts.length
    spinY = pts.reduce((sum, p) => sum + p.y, 0) / pts.length
    lastMoveTime = performance.now()
  }

  function onPointerDown(e: PointerEvent) {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    canvas.setPointerCapture(e.pointerId)
    noteInteraction()
    if (pointers.size >= 2) {
      startSpin()
      return
    }
    primaryId = e.pointerId
    downX = e.clientX
    downY = e.clientY
    downTime = lastMoveTime = performance.now()
    if (e.button === 2 || e.shiftKey) {
      startSpin()
      return
    }
    const hit = pick(e.clientX, e.clientY)
    const grab = hit && bodyPoint(e.clientX, e.clientY)
    if (hit && grab) {
      mode = 'hold'
      heldPiece = hit.piece
      heldPiece.held = true
      grabOffset.set(heldPiece.tx - grab.x, heldPiece.tz - grab.y)
      canvas.style.cursor = 'grabbing'
    } else {
      mode = 'knife'
      knifeLast = knifePoint(e.clientX, e.clientY)
      knifeFrom = null
      trailPoint(e.clientX, e.clientY)
    }
  }

  function knifeMove(e: PointerEvent) {
    trailPoint(e.clientX, e.clientY)
    const p = knifePoint(e.clientX, e.clientY)
    if (!p) return
    const prev = knifeLast ?? p
    if (overJelly(p)) {
      // Entered (or still inside): remember where the blade came in.
      if (!knifeFrom) knifeFrom = prev.clone()
    } else {
      // Out the other side, or flicked clean across between two events.
      cut(knifeFrom ?? prev, p)
      knifeFrom = null
    }
    knifeLast = p
  }

  function onPointerMove(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) {
      // Hovering with a mouse: a hand over the jelly, the knife elsewhere.
      if (pointers.size === 0 && e.pointerType === 'mouse') canvas.style.cursor = pick(e.clientX, e.clientY) ? 'grab' : 'crosshair'
      return
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    lastInteraction = now

    if (mode === 'spin') {
      const pts = [...pointers.values()]
      const x = pts.reduce((sum, p) => sum + p.x, 0) / pts.length
      const y = pts.reduce((sum, p) => sum + p.y, 0) / pts.length
      const t = performance.now()
      const dt = Math.max(1, t - lastMoveTime) / 1000
      const turn = (x - spinX) * 0.0085
      rotY += turn
      velY = THREE.MathUtils.lerp(velY, turn / dt, 0.5)
      targetElevation = THREE.MathUtils.clamp(targetElevation + (y - spinY) * 0.004, 0.12, 1.1)
      spinX = x
      spinY = y
      lastMoveTime = t
      return
    }
    if (e.pointerId !== primaryId) return
    if (mode === 'knife') {
      knifeMove(e)
    } else if (mode === 'hold' && heldPiece) {
      const p = bodyPoint(e.clientX, e.clientY)
      if (!p) return
      // Keep it on the table, within reach of the camera.
      const target = p.add(grabOffset)
      const center = layoutCenter()
      const off = target.clone().sub(center)
      const reach = 4.2
      if (off.length() > reach) target.copy(center).add(off.setLength(reach))
      heldPiece.tx = target.x
      heldPiece.tz = target.y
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
        // One finger lifted: carry on spinning with the rest.
        startSpin()
      }
      return
    }
    if (e.pointerId !== primaryId) return
    primaryId = -1
    const moved = Math.hypot(e.clientX - downX, e.clientY - downY)
    const quick = performance.now() - downTime < 350

    if (mode === 'knife') {
      // A stroke that ends inside the jelly still cuts along its line.
      const p = knifePoint(e.clientX, e.clientY)
      if (knifeFrom && p && moved > 20) cut(knifeFrom, p)
      knifeFrom = null
      knifeLast = null
    } else if (mode === 'hold') {
      const piece = heldPiece
      release()
      if (piece && moved < 8 && quick) {
        const hit = pick(e.clientX, e.clientY)
        if (hit) poke(hit.piece, hit.point)
      }
    }
    mode = 'none'
    canvas.style.cursor = e.pointerType === 'mouse' && pick(e.clientX, e.clientY) ? 'grab' : 'crosshair'
  }

  function onContextMenu(e: Event) {
    e.preventDefault()
  }

  // Keeps pieces from passing through each other: anything the held piece
  // (or a piece it shoved) runs into gets pushed out of the way, and wobbles.
  function bump() {
    for (let i = 0; i < pieces.length; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        const a = pieces[i]
        const b = pieces[j]
        const dx = b.px.x - a.px.x
        const dz = b.pz.x - a.pz.x
        const reach = a.radius + b.radius
        if (dx * dx + dz * dz > reach * reach) continue
        const push = overlapPush(a.worldHull(), b.worldHull())
        if (!push) continue
        // A held piece doesn't give way; otherwise both give half.
        const shareA = a.held ? 0 : b.held ? 1 : 0.5
        const shareB = 1 - shareA
        a.tx -= push.x * shareA
        a.tz -= push.y * shareA
        a.px.x -= push.x * shareA * 0.6
        a.pz.x -= push.y * shareA * 0.6
        b.tx += push.x * shareB
        b.tz += push.y * shareB
        b.px.x += push.x * shareB * 0.6
        b.pz.x += push.y * shareB * 0.6
      }
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)
  canvas.addEventListener('contextmenu', onContextMenu)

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
    // Fixed small substeps keep the springs stable at any frame rate.
    const sub = Math.max(1, Math.ceil(frameDt / (1 / 120)))
    const dt = frameDt / sub
    for (let i = 0; i < sub; i++) update(dt)
    if (pieces.length > 1) bump()
    placeCamera(frameDt)
    renderer.render(scene, camera)
    drawTrail()
  }

  function update(dt: number) {
    now += dt
    time.value = now

    // Spin: inertia after a flick, and a slow idle turn when left alone.
    if (mode !== 'spin') {
      rotY += velY * dt
      velY *= Math.exp(-dt * 2.2)
      const idleFor = now - lastInteraction
      if (!reducedMotion && idleFor > 4) {
        rotY += 0.16 * Math.min(1, (idleFor - 4) / 2) * dt
      }
    }
    turntable.rotation.y = rotY
    elevation += (targetElevation - elevation) * Math.min(1, dt * 8)

    // Keep the pieces, however spread out, centred on the turntable (but
    // not while one is held, or it would slide out from under the finger).
    if (!heldPiece) {
      const center = layoutCenter()
      const ease = Math.min(1, dt * 1.5)
      body.position.x += (-center.x - body.position.x) * ease
      body.position.z += (-center.y - body.position.z) * ease
    }

    // Angular acceleration of the turntable drives the twist: the jelly's
    // top lags behind when it speeds up and runs on when it stops.
    const w = (rotY - prevRotY) / dt
    prevRotY = rotY
    omega += (w - omega) * Math.min(1, dt * 25)
    const alpha = (omega - prevOmega) / dt
    prevOmega = omega
    const twistForce = THREE.MathUtils.clamp(-alpha * 0.32, -60, 60)

    for (const piece of pieces) piece.step(dt, twistForce)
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
      heldPiece = null
      const whole = buildWhole()
      whole.body.squash.v += 2.2
    },
    dispose() {
      running = false
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', onVisibility)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      canvas.removeEventListener('contextmenu', onContextMenu)
      resizeObserver.disconnect()
      for (const piece of pieces) piece.dispose()
      pieces = []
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
