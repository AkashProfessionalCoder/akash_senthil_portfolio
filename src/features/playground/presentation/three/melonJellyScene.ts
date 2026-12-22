import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'

// A glossy jelly watermelon wedge that spins, wobbles and slices apart.
//
// Everything is built in code: the wedge is an extruded circular sector whose
// colour bands (red flesh, cream, lime, striped rind) are painted per pixel
// from the distance to the wedge's apex, so the whole slice and every piece
// it splits into share one colour field and line up exactly. The wobble is a
// set of damped springs (twist, shear, squash) that a few lines injected into
// MeshPhysicalMaterial's vertex shader turn into a jelly-like deformation.

export interface MelonJellyScene {
  setSliced: (sliced: boolean) => void
  dispose: () => void
}

export interface MelonJellyOptions {
  /** Called when the user double-taps the jelly, to toggle sliced/whole. */
  onToggleRequest?: () => void
  /** Called once on the first drag or tap, e.g. to fade out a hint. */
  onFirstInteraction?: () => void
  reducedMotion?: boolean
}

// Wedge dimensions, in scene units.
const RADIUS = 2.15
const SPAN = THREE.MathUtils.degToRad(74)
const A0 = -SPAN / 2
const A1 = SPAN / 2
const BEVEL = 0.18
const CORE_DEPTH = 0.56
const HEIGHT = CORE_DEPTH + BEVEL * 2
const TIP_RADIUS = 1.15
const RIND_PIECES = 3

const BACKGROUND = '#f1f0ec'

// ---------------------------------------------------------------------------
// Geometry

const FILLET = 0.2
const APEX_FILLET = 0.34

function arcPoints(r: number, from: number, to: number, segments: number) {
  const pts: THREE.Vector2[] = []
  for (let i = 0; i <= segments; i++) {
    const a = from + ((to - from) * i) / segments
    pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r))
  }
  return pts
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

// Rounds every sharp corner of a closed outline, so the slab has soft
// vertical edges as well as the bevelled top and bottom: a jelly has no
// sharp corners anywhere. Each corner is replaced by a quadratic curve that
// starts and ends `radius` along the two edges that meet there.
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
  if (sharp.length === 0) return pts

  // Distance along the outline from each vertex to the next one.
  const seg = pts.map((p, i) => p.distanceTo(pts[(i + 1) % n]))
  const along = (from: number, to: number) => {
    let d = 0
    for (let k = from; k !== to; k = (k + 1) % n) d += seg[k]
    return d
  }

  // Each corner's replacement curve, and the vertices it swallows. A corner
  // may use at most 45% of each edge it sits on, so neighbours never overlap.
  const replace = new Map<number, THREE.Vector2[]>()
  const skip = new Set<number>()
  sharp.forEach((i, s) => {
    const prev = sharp[(s - 1 + sharp.length) % sharp.length]
    const next = sharp[(s + 1) % sharp.length]
    const r = Math.min(radiusAt(pts[i]), along(prev, i) * 0.45, along(i, next) * 0.45)
    const before = walk(pts, i, -1, r)
    const after = walk(pts, i, 1, r)
    const curve = new THREE.QuadraticBezierCurve(before.point, pts[i].clone(), after.point)
    replace.set(i, curve.getPoints(10))
    for (let k = (before.index + 1) % n; k !== i; k = (k + 1) % n) skip.add(k)
    for (let k = (i + 1) % n; k !== after.index; k = (k + 1) % n) skip.add(k)
  })
  const out: THREE.Vector2[] = []
  for (let i = 0; i < n; i++) {
    if (replace.has(i)) out.push(...replace.get(i)!)
    else if (!skip.has(i)) out.push(pts[i])
  }
  return out
}

const cornerRadius = (p: THREE.Vector2) => (p.length() < 0.05 ? APEX_FILLET : FILLET)

// A full sector (apex at the origin) out to radius `r`.
function sectorShape(a0: number, a1: number, r: number, segments: number) {
  const pts = [new THREE.Vector2(0, 0), ...arcPoints(r, a0, a1, segments)]
  return new THREE.Shape(roundCorners(pts, cornerRadius))
}

// An annular sector (a rind chunk) between radii r0 and r1.
function ringSectorShape(a0: number, a1: number, r0: number, r1: number, segments: number) {
  const pts = [...arcPoints(r1, a0, a1, segments), ...arcPoints(r0, a1, a0, Math.max(4, Math.round(segments / 2)))]
  return new THREE.Shape(roundCorners(pts, cornerRadius))
}

// Extrudes a shape into a rounded slab lying flat: the shape's plane becomes
// XZ (shape y -> scene -z), thickness runs up +Y from y = 0.
function slab(shape: THREE.Shape) {
  let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, {
    depth: CORE_DEPTH,
    curveSegments: 1,
    steps: 1,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    // Pull the outline in by the bevel first, so the rounded slab keeps the
    // shape's exact footprint and neighbouring pieces meet without overlap.
    bevelOffset: -BEVEL,
    bevelSegments: 8,
  })
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, BEVEL, 0)
  // ExtrudeGeometry is non-indexed, which shades flat. Welding the vertices
  // (UVs would block it, and the shader doesn't use them) gives smooth jelly.
  geo.deleteAttribute('uv')
  geo.deleteAttribute('normal')
  geo = mergeVertices(geo, 1e-4)
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

// Area-weighted centre of the slab's footprint (the flat caps dominate; the
// walls project to almost nothing), used as the pivot for squash and twist.
function footprintCenter(geo: THREE.BufferGeometry) {
  const pos = geo.getAttribute('position')
  const index = geo.getIndex()
  const count = index ? index.count : pos.count
  const at = (i: number) => (index ? index.getX(i) : i)
  let area = 0
  let x = 0
  let z = 0
  for (let i = 0; i < count; i += 3) {
    const a = at(i)
    const b = at(i + 1)
    const c = at(i + 2)
    const ax = pos.getX(a)
    const az = pos.getZ(a)
    const bx = pos.getX(b)
    const bz = pos.getZ(b)
    const cx = pos.getX(c)
    const cz = pos.getZ(c)
    const w = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az))
    area += w
    x += w * (ax + bx + cx)
    z += w * (az + bz + cz)
  }
  return area > 0 ? new THREE.Vector2(x / (3 * area), z / (3 * area)) : new THREE.Vector2()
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

  constructor(geometry: THREE.BufferGeometry, time: THREE.IUniform<number>, idle: THREE.IUniform<number>) {
    const c = footprintCenter(geometry)
    this.uniforms = {
      uTwist: { value: 0 },
      uShear: { value: new THREE.Vector2() },
      uSquash: { value: 0 },
      uPivot: { value: c },
      uTime: time,
      uIdle: idle,
    }
    this.material = createJellyMaterial(this.uniforms)
    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.castShadow = true
  }

  get center() {
    return this.uniforms.uPivot.value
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

// A piece of the sliced wedge: a body plus springs that move it between its
// place in the whole slice and its spot in the fanned-out arrangement.
class JellyPiece {
  readonly body: JellyBody
  readonly px = new Spring()
  readonly py = new Spring()
  readonly pz = new Spring()
  readonly fan = new Spring()
  readonly split: THREE.Vector3
  readonly splitFan: number
  readonly delay: number
  private prevVel = new THREE.Vector3()

  constructor(body: JellyBody, split: THREE.Vector3, splitFan: number, delay: number) {
    this.body = body
    this.split = split
    this.splitFan = splitFan
    this.delay = delay
  }

  step(dt: number, sliced: boolean, elapsedSinceToggle: number, twistForce: number) {
    // Pieces leave one after another; they all head home together.
    const out = sliced && elapsedSinceToggle >= this.delay
    const tx = out ? this.split.x : 0
    const tz = out ? this.split.z : 0
    const tf = out ? this.splitFan : 0
    const k = 95
    const c = 8.5
    this.px.step(dt, k, c, tx)
    this.pz.step(dt, k, c, tz)
    this.py.step(dt, k * 1.6, c)
    this.fan.step(dt, k, c, tf)

    // The jelly's inertia: accelerating the piece drags its top behind it.
    const vel = new THREE.Vector3(this.px.v, 0, this.pz.v)
    const acc = vel.clone().sub(this.prevVel).divideScalar(Math.max(dt, 1e-4))
    this.prevVel.copy(vel)
    // Into the piece's own frame, which is turned by the fan angle.
    acc.applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.fan.x)
    const shearForce = new THREE.Vector2(-acc.x * 0.55, -acc.z * 0.55)
    this.body.step(dt, twistForce, shearForce)

    const m = this.body.mesh
    m.position.set(this.px.x, Math.max(0, this.py.x), this.pz.x)
    m.rotation.y = this.fan.x
  }

  get home() {
    return (
      Math.abs(this.px.x) < 0.006 &&
      Math.abs(this.pz.x) < 0.006 &&
      Math.abs(this.py.x) < 0.006 &&
      Math.abs(this.fan.x) < 0.003 &&
      Math.abs(this.px.v) + Math.abs(this.pz.v) + Math.abs(this.fan.v) < 0.08
    )
  }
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
  canvas.style.cursor = 'grab'
  canvas.setAttribute('aria-label', 'Interactive 3D jelly watermelon. Drag to spin, tap to wobble, double tap to slice.')
  canvas.setAttribute('role', 'img')
  container.appendChild(canvas)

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
  key.shadow.camera.left = -4.5
  key.shadow.camera.right = 4.5
  key.shadow.camera.top = 4.5
  key.shadow.camera.bottom = -4.5
  key.shadow.camera.near = 1
  key.shadow.camera.far = 20
  key.shadow.bias = -0.0004
  key.shadow.normalBias = 0.02
  key.shadow.radius = 6
  scene.add(key)
  const rim = new THREE.DirectionalLight('#ffe9ef', 0.9)
  rim.position.set(4, 3, -5)
  scene.add(rim)

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ opacity: 0.14 }))
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  scene.add(ground)

  // turntable spins about the world Y axis; body centres the wedge on it.
  const turntable = new THREE.Group()
  scene.add(turntable)
  const body = new THREE.Group()
  turntable.add(body)

  const time: THREE.IUniform<number> = { value: 0 }
  const idle: THREE.IUniform<number> = { value: reducedMotion ? 0 : 1 }

  const whole = new JellyBody(slab(sectorShape(A0, A1, RADIUS, 96)), time, idle)
  body.add(whole.mesh)
  body.position.set(-whole.center.x, 0, -whole.center.y)

  // Pieces: a tip and four rind chunks that fan out around the apex.
  const pieces: JellyPiece[] = []
  const tipBody = new JellyBody(slab(sectorShape(A0, A1, TIP_RADIUS, 40)), time, idle)
  pieces.push(new JellyPiece(tipBody, new THREE.Vector3(-0.55, 0, 0), 0, 0))
  const step = SPAN / RIND_PIECES
  for (let i = 0; i < RIND_PIECES; i++) {
    const a0 = A0 + step * i
    const a1 = a0 + step
    const mid = (a0 + a1) / 2
    const geo = slab(ringSectorShape(a0, a1, TIP_RADIUS, RADIUS, 28))
    const pieceBody = new JellyBody(geo, time, idle)
    const offset = 0.42 + Math.abs(i - (RIND_PIECES - 1) / 2) * 0.06
    // Shape-space direction (cos, sin) maps to scene (x, -z).
    const dir = new THREE.Vector3(Math.cos(mid), 0, -Math.sin(mid)).multiplyScalar(offset)
    const fan = (i - (RIND_PIECES - 1) / 2) * 0.2
    pieces.push(new JellyPiece(pieceBody, dir, fan, 0.05 + i * 0.045))
  }
  for (const piece of pieces) {
    piece.body.mesh.visible = false
    body.add(piece.body.mesh)
  }

  // Start with the rind towards the viewer's lower left, like a slice set
  // down on a table.
  let rotY = -2.6
  let velY = 0
  let prevRotY = rotY
  let omega = 0
  let prevOmega = 0
  let elevation = 0.62
  let camDist = 0
  let targetElevation = elevation

  let sliced = false
  let piecesShown = false
  let toggleTime = 0
  let now = 0
  let lastInteraction = -10

  function showPieces() {
    if (piecesShown) return
    piecesShown = true
    whole.mesh.visible = false
    for (const piece of pieces) {
      piece.body.mesh.visible = true
      piece.body.copyWobbleFrom(whole)
    }
  }

  function showWhole() {
    if (!piecesShown) return
    piecesShown = false
    whole.mesh.visible = true
    for (const piece of pieces) piece.body.mesh.visible = false
    whole.squash.v += 1.4
  }

  function setSliced(next: boolean) {
    if (next === sliced) return
    sliced = next
    toggleTime = now
    if (sliced) {
      showPieces()
      for (const piece of pieces) {
        piece.py.v = 2.4 + Math.random() * 0.8
        piece.body.squash.v -= 1.2
      }
    }
  }

  // ---- sizing
  function resize() {
    const w = Math.max(1, container.clientWidth)
    const h = Math.max(1, container.clientHeight)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(container)
  resize()

  function placeCamera(frameDt: number) {
    // Distance that fits the (possibly sliced) wedge both ways, eased so the
    // camera glides back when it slices instead of jumping.
    const halfW = sliced ? 2.5 : 2.0
    const vHalf = THREE.MathUtils.degToRad(camera.fov / 2)
    const byHeight = sliced ? 7.0 : 6.2
    const byWidth = halfW / (Math.tan(vHalf) * camera.aspect) + 1.2
    const target = Math.max(byHeight, byWidth)
    camDist = camDist === 0 ? target : camDist + (target - camDist) * Math.min(1, frameDt * 3)
    camera.position.set(0, Math.sin(elevation) * camDist + cameraTarget.y, Math.cos(elevation) * camDist)
    camera.lookAt(cameraTarget)
  }

  // ---- pointer input
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  let dragging = false
  let pointerId = -1
  let downX = 0
  let downY = 0
  let downTime = 0
  let lastX = 0
  let lastY = 0
  let lastMoveTime = 0
  let lastTapTime = -1
  let interacted = false

  function noteInteraction() {
    lastInteraction = now
    if (!interacted) {
      interacted = true
      options.onFirstInteraction?.()
    }
  }

  function pick(clientX: number, clientY: number) {
    const rect = canvas.getBoundingClientRect()
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(ndc, camera)
    const targets = piecesShown ? pieces.map((p) => p.body.mesh) : [whole.mesh]
    const hit = raycaster.intersectObjects(targets, false)[0]
    if (!hit) return null
    const bodyHit = piecesShown ? pieces.find((p) => p.body.mesh === hit.object)?.body : whole
    return bodyHit ? { body: bodyHit, point: hit.point } : null
  }

  function poke(target: JellyBody, worldPoint: THREE.Vector3) {
    const local = target.mesh.worldToLocal(worldPoint.clone())
    const away = new THREE.Vector2(target.center.x - local.x, target.center.y - local.z)
    if (away.lengthSq() > 1e-6) away.normalize()
    target.squash.v += 2.6
    target.shearX.v += away.x * 1.6
    target.shearZ.v += away.y * 1.6
    target.twist.v += (Math.random() - 0.5) * 1.2
  }

  function onPointerDown(e: PointerEvent) {
    if (pointerId !== -1) return
    pointerId = e.pointerId
    dragging = true
    downX = lastX = e.clientX
    downY = lastY = e.clientY
    downTime = lastMoveTime = performance.now()
    canvas.setPointerCapture(e.pointerId)
    canvas.style.cursor = 'grabbing'
    velY = 0
    noteInteraction()
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging || e.pointerId !== pointerId) return
    const dx = e.clientX - lastX
    const dy = e.clientY - lastY
    const t = performance.now()
    const dt = Math.max(1, t - lastMoveTime) / 1000
    lastX = e.clientX
    lastY = e.clientY
    lastMoveTime = t
    const turn = dx * 0.0085
    rotY += turn
    velY = THREE.MathUtils.lerp(velY, turn / dt, 0.5)
    targetElevation = THREE.MathUtils.clamp(targetElevation + dy * 0.004, 0.12, 1.1)
    lastInteraction = now
  }

  function onPointerUp(e: PointerEvent) {
    if (e.pointerId !== pointerId) return
    pointerId = -1
    dragging = false
    canvas.style.cursor = 'grab'
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
    // A drag that stopped before release shouldn't keep spinning.
    if (performance.now() - lastMoveTime > 90) velY = 0

    const moved = Math.hypot(e.clientX - downX, e.clientY - downY)
    const quick = performance.now() - downTime < 350
    if (moved < 8 && quick) {
      const hit = pick(e.clientX, e.clientY)
      if (hit) {
        poke(hit.body, hit.point)
        const t = performance.now()
        if (lastTapTime > 0 && t - lastTapTime < 320) {
          lastTapTime = -1
          options.onToggleRequest?.()
        } else {
          lastTapTime = t
        }
      }
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown)
  canvas.addEventListener('pointermove', onPointerMove)
  canvas.addEventListener('pointerup', onPointerUp)
  canvas.addEventListener('pointercancel', onPointerUp)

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
    placeCamera(frameDt)
    renderer.render(scene, camera)
  }

  const zero = new THREE.Vector2()

  function update(dt: number) {
    now += dt
    time.value = now

    // Spin: inertia after a flick, and a slow idle turn when left alone.
    if (!dragging) {
      rotY += velY * dt
      velY *= Math.exp(-dt * 2.2)
      const idleFor = now - lastInteraction
      if (!reducedMotion && idleFor > 3) {
        const idleSpeed = 0.18 * Math.min(1, (idleFor - 3) / 2)
        rotY += idleSpeed * dt
      }
    }
    turntable.rotation.y = rotY
    elevation += (targetElevation - elevation) * Math.min(1, dt * 8)

    // Angular acceleration of the turntable drives the twist: the jelly's
    // top lags behind when it speeds up and runs on when it stops.
    const w = (rotY - prevRotY) / dt
    prevRotY = rotY
    omega += (w - omega) * Math.min(1, dt * 25)
    const alpha = (omega - prevOmega) / dt
    prevOmega = omega
    const twistForce = THREE.MathUtils.clamp(-alpha * 0.32, -60, 60)

    whole.step(dt, twistForce, zero)

    const since = now - toggleTime
    for (const piece of pieces) piece.step(dt, sliced, since, twistForce * 0.8)

    if (!sliced && piecesShown && pieces.every((p) => p.home)) showWhole()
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
    setSliced,
    dispose() {
      running = false
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', onVisibility)
      canvas.removeEventListener('pointerdown', onPointerDown)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerup', onPointerUp)
      canvas.removeEventListener('pointercancel', onPointerUp)
      resizeObserver.disconnect()
      whole.dispose()
      for (const piece of pieces) piece.body.dispose()
      ground.geometry.dispose()
      ;(ground.material as THREE.Material).dispose()
      envMap.dispose()
      pmrem.dispose()
      room.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
