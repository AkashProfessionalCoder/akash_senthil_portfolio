import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { chooseCut, splitBlock, type CutHit } from './melonJelly/cutting'
import { HEIGHT } from './melonJelly/dimensions'
import { createJellyAudio } from './melonJelly/jellyAudio'
import { JellyPiece } from './melonJelly/jellyPiece'
import { createJuice } from './melonJelly/juice'
import { createJellyMaterial } from './melonJelly/material'
import { nearestOnConvex, overlapPush, wedgeOutline } from './melonJelly/outline'
import { GRAB_LIFT } from './melonJelly/softLattice'
import { support } from './melonJelly/stacking'

// A glossy jelly watermelon wedge that you can grab, stretch, fling and cut.
//
// Everything is built in code. Every piece of jelly is a block: a convex
// outline in one shared "shape space" (the flat plane of the original wedge)
// and the heights it runs between, made into a rounded slab. The colour bands
// (red flesh, cream, lime, striped rind) and the seeds are painted per pixel
// from where each point sits in that space, so wherever you cut, the inside
// of each piece shows the right layers. Each piece is a soft body (see
// SoftLattice). A knife swipe slices level across a side, or upright across
// the top (see cutting.ts); the halves become new soft bodies, which can
// rest on and slide off each other (see stacking.ts).

export interface MelonJellyScene {
  /** Puts the wedge back together in one piece. */
  reset: () => void
  /** Zooms the camera: below 1 moves closer, above 1 moves away. */
  zoomBy: (factor: number) => void
  /** Puts the camera back to its starting angle and distance. */
  resetView: () => void
  setMuted: (muted: boolean) => void
  dispose: () => void
}

export interface MelonJellyOptions {
  /** Called once on the first drag, swipe or tap, e.g. to fade out a hint. */
  onFirstInteraction?: () => void
  /** Called whenever the number of pieces changes. */
  onPiecesChange?: (count: number) => void
  reducedMotion?: boolean
  /** Start with the sound off. */
  muted?: boolean
}

const MAX_PIECES = 32
// How fast (scene units per second) the two sides of a cut slide apart
// before friction stops them.
const CUT_SPEED = 0.45
// A held piece moved slower than this (units per second) climbs over others,
// so it can be stacked; faster and it knocks them away.
const CLIMB_SPEED = 3.2

const BACKGROUND = '#f1f0ec'

// Hold a piece this long (seconds) without moving and it counts as a squash:
// moving after that stretches the piece instead of cutting it.
const HOLD_TIME = 0.2
// A press that moves further than this (CSS pixels) before then is a knife stroke.
const HOLD_SLOP = 10
// How far (scene units) a press may miss a piece and still pick it up, so
// even tiny pieces are easy to grab.
const PICK_SLACK = 0.35
// The deepest squash, as a fraction of the piece's height, and how quickly a
// held press gets there (per second).
const SQUASH_DEPTH = 0.68
const SQUASH_RATE = 2
const POKE = 11
const SQUASH_HOP = 4
const MIN_ZOOM = 0.45
const MAX_ZOOM = 2.2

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
    'Interactive 3D jelly watermelon. Tap it to poke it, press and hold to squash it, then pull to stretch and move it. Swipe across it to cut it, and use two fingers to spin it.',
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
  const audio = createJellyAudio()
  const juice = createJuice(body)
  audio.setMuted(options.muted ?? false)
  let pieces: JellyPiece[] = []
  // Which pieces rest on which, worked out once a frame.
  let stacks: { upper: JellyPiece; lower: JellyPiece }[] = []

  function removePiece(piece: JellyPiece) {
    body.remove(piece.mesh)
    piece.dispose()
  }

  function layoutCenter() {
    let a = 0
    let x = 0
    let z = 0
    for (const p of pieces) {
      a += p.mass
      x += p.lattice.center.x * p.mass
      z += p.lattice.center.z * p.mass
    }
    return a > 0 ? new THREE.Vector2(x / a, z / a) : new THREE.Vector2()
  }

  function buildWhole(drop: boolean) {
    stacks = []
    for (const p of pieces) removePiece(p)
    pieces = []
    // Rest space is body space for the whole wedge; it can start a little
    // above the table and drop in with a wobble.
    const lift = drop ? 0.6 : 0
    const whole = new JellyPiece({ outline: wedgeOutline(), y0: 0, y1: HEIGHT }, material, (v) => v.setY(v.y + lift))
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

  // ---- the knife
  type Spot = { x: number; y: number }

  // Cuts every piece the stroke crosses, along the line as it was drawn on
  // the surface you can see. Both ends lie off the jelly (see knifeMove).
  // `pace` is 1 for an ordinary swipe and more for a fast one.
  function cut(from: Spot, to: Spot, pace: number) {
    const SAMPLES = 32
    const found = new Map<JellyPiece, { hits: CutHit[]; points: THREE.Vector3[]; hidden: number }>()
    body.updateMatrixWorld()
    for (let i = 0; i <= SAMPLES; i++) {
      const t = i / SAMPLES
      setRay(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t)
      const seen = new Set<JellyPiece>()
      for (const hit of raycaster.intersectObjects(
        pieces.map((p) => p.mesh),
        false,
      )) {
        const piece = pieces.find((p) => p.mesh === hit.object)
        if (!piece || seen.has(piece)) continue
        const entry = found.get(piece) ?? { hits: [], points: [], hidden: 0 }
        found.set(piece, entry)
        if (seen.size === 0) {
          const point = toBody(hit.point)
          entry.points.push(point)
          entry.hits.push({ rest: piece.lattice.toRest(point), up: hit.face?.normal.y ?? 0 })
        } else entry.hidden++
        seen.add(piece)
      }
    }

    // The plane the blade sweeps out from the eye.
    const eye = toBody(camera.position)
    const ray = (at: Spot) => {
      setRay(at.x, at.y)
      return toBody(raycaster.ray.at(1, new THREE.Vector3())).sub(eye)
    }
    const swept = ray(from).cross(ray(to)).normalize()
    const slope = Math.abs(to.y - from.y) / Math.max(1, Math.abs(to.x - from.x))

    let changed = false
    for (const [piece, { hits, points, hidden }] of found) {
      // Only pieces the stroke is mostly seen to cross, not ones behind.
      if (knifeMade.has(piece) || hits.length < 2 || hidden > hits.length || pieces.length >= MAX_PIECES) continue
      const L = piece.lattice
      const middle = points[Math.floor(points.length / 2)]
      const choice = chooseCut(
        hits,
        slope,
        L.turnToRest(middle.clone().sub(eye)),
        L.turnToRest(swept),
        Math.abs(L.upright) > 0.85,
      )
      const halves = choice && splitBlock(piece.block, choice)
      if (!halves) continue
      changed = true
      // Each half starts exactly where that part of the parent is, following
      // the parent's current position and turn.
      const [a, b] = halves.map((half) => new JellyPiece(half, material, (v) => v.copy(L.fromRest(v))))
      pieces.splice(pieces.indexOf(piece), 1, a, b)
      body.add(a.mesh, b.mesh)
      knifeMade.add(a).add(b)
      removePiece(piece)
      const speed = CUT_SPEED * pace
      if (choice.kind === 'level') {
        // The top slides along with the blade and settles a little off-centre.
        const along = points[points.length - 1].clone().sub(points[0]).setY(0).normalize()
        const [upper, lower] = a.lattice.center.y > b.lattice.center.y ? [a, b] : [b, a]
        upper.lattice.push(along.x * speed * 1.6, 0.9, along.z * speed * 1.6)
        lower.lattice.push(-along.x * speed * 0.4, 0, -along.z * speed * 0.4)
      } else {
        const apart = b.lattice.center.clone().sub(a.lattice.center)
        const line = L.fromRest(new THREE.Vector3(choice.b.x, 0, -choice.b.y)).sub(
          L.fromRest(new THREE.Vector3(choice.a.x, 0, -choice.a.y)),
        )
        const n = new THREE.Vector3(-line.z, 0, line.x).normalize()
        if (n.dot(apart) < 0) n.negate()
        a.lattice.push(-n.x * speed, 0, -n.z * speed)
        b.lattice.push(n.x * speed, 0, n.z * speed)
        for (const half of [a, b]) half.lattice.kick(half.lattice.center, new THREE.Vector3(0, -1.6, 0), half.radius * 1.2)
      }
      if (!reducedMotion) juice.spray(points[0], points[points.length - 1], Math.round(8 + 8 * pace), 0.7 + 0.4 * pace)
    }
    if (changed) {
      stacks = []
      audio.slice()
      options.onPiecesChange?.(pieces.length)
    }
    return changed
  }

  // Knife trail points, in CSS pixels, with the time they were added.
  const trailPoints: { x: number; y: number; t: number }[] = []

  function drawOverlay() {
    if (!trailCtx) return
    const w = container.clientWidth
    const h = container.clientHeight
    trailCtx.clearRect(0, 0, w, h)

    // The cut so far, drawn straight from where the blade went in.
    if (mode === 'knife' && knifeEntry && knifeLast) {
      const rect = canvas.getBoundingClientRect()
      trailCtx.lineCap = 'round'
      trailCtx.shadowColor = 'rgba(60, 10, 20, 0.45)'
      trailCtx.shadowBlur = 5
      trailCtx.strokeStyle = 'rgba(255, 255, 255, 0.95)'
      trailCtx.lineWidth = 2
      trailCtx.beginPath()
      trailCtx.moveTo(knifeEntry.x - rect.left, knifeEntry.y - rect.top)
      trailCtx.lineTo(knifeLast.x - rect.left, knifeLast.y - rect.top)
      trailCtx.stroke()
      trailCtx.shadowBlur = 0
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
  // Any press on a piece starts sinking in straight away. Let go early and
  // it's a poke; keep holding and it squashes deeper, then hops when let go.
  // Move after HOLD_TIME and the squash becomes a stretch: the spot follows
  // the finger while the base clings to the table, until it peels off.
  // Press and move straight away: that's the knife, which cuts every piece
  // the stroke crosses from edge to edge. Two fingers spin, tilt and pinch
  // to zoom; with a mouse, a right-button or Shift drag spins and the wheel
  // zooms.
  type Mode = 'none' | 'pending' | 'squash' | 'stretch' | 'spin' | 'knife'
  let mode: Mode = 'none'
  const pointers = new Map<number, { x: number; y: number }>()
  let primaryId = -1
  let lastMoveTime = 0
  let spinX = 0
  let spinY = 0
  let pinch = 0
  // The press waiting to become a grab or a stroke.
  const pending: { x: number; y: number; time: number; point: THREE.Vector3 } = {
    x: 0,
    y: 0,
    time: 0,
    point: new THREE.Vector3(),
  }
  // Knife state (CSS pixels): where the blade last was, whether it is over
  // the jelly, and where it came in (only set when it entered from outside).
  let knifeLast: Spot | null = null
  let knifeInside = false
  let knifeEntry: (Spot & { time: number }) | null = null
  // The last spot this stroke touched without cutting anything yet.
  // Halves made by this stroke: the same stroke never cuts them again, even if
  // they slide back under the blade.
  const knifeMade = new Set<JellyPiece>()
  let knifeTouched: { piece: JellyPiece; point: THREE.Vector3 } | null = null
  let heldPiece: JellyPiece | null = null
  let pressedPiece: JellyPiece | null = null
  let hovering = false
  let wasStuck = false
  // The grab follows the pointer on a level plane that rises with the piece,
  // so the held spot stays exactly under the pointer.
  const holdPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const holdAt = { x: 0, y: 0 }
  let holdHeight = 0
  let holdLift = 0
  // Where the held piece's base was when picked up, and how fast it moves.
  let holdBase = 0
  let holdSpeed = 0
  // How high it must rise to clear whatever is beneath it.
  let holdClear = 0
  const holdWas = new THREE.Vector3()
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
    endPress(0)
  }

  function endPress(hop: number) {
    pressedPiece?.lattice.endPress(hop)
    pressedPiece = null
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

  function startStretch(x: number, y: number) {
    const piece = pressedPiece
    if (!piece) return
    endPress(0)
    mode = 'stretch'
    heldPiece = piece
    piece.lattice.grab(toBody(pending.point))
    piece.lattice.stick()
    wasStuck = piece.lattice.isStuck
    holdHeight = pending.point.y
    holdLift = 0
    holdBase = piece.lattice.bottom
    holdClear = 0
    holdSpeed = 0
    holdWas.copy(pending.point)
    holdAt.x = x
    holdAt.y = y
    canvas.style.cursor = 'grabbing'
    audio.squish(0.5)
  }

  // Where the held spot should be: under the pointer, at the lifted height.
  function followPointer(frameDt: number) {
    if (!heldPiece) return
    // How fast the pointer itself moves, at a fixed height: rising over a
    // piece also carries the target across the table and mustn't count.
    holdPlane.constant = -holdHeight
    setRay(holdAt.x, holdAt.y)
    const level = raycaster.ray.intersectPlane(holdPlane, new THREE.Vector3())
    if (level && frameDt > 0) {
      const speed = level.distanceTo(holdWas) / frameDt
      holdSpeed += (speed - holdSpeed) * Math.min(1, frameDt * 10)
      holdWas.copy(level)
    }
    holdPlane.constant = -(holdHeight + holdLift)
    setRay(holdAt.x, holdAt.y)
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
    heldPiece.lattice.grabTarget.copy(p)
  }

  // A held piece moved gently rises over the pieces it passes, so it can be
  // set down on top of them.
  function clearBelow(frameDt: number) {
    // Comes back down gently, so it doesn't bob at a piece's edge.
    holdClear = Math.max(0, holdClear - frameDt * 1.2)
    if (!heldPiece || heldPiece.lattice.isStuck || holdSpeed >= CLIMB_SPEED) return
    const mine = heldPiece.footprint()
    for (const other of pieces) {
      if (other === heldPiece || !overlapPush(mine, other.footprint())) continue
      holdClear = Math.max(holdClear, other.lattice.top + 0.14 - holdBase)
    }
  }

  function startKnife(x: number, y: number) {
    endPress(0)
    mode = 'knife'
    knifeMade.clear()
    knifeLast = { x, y }
    knifeTouched = pick(x, y)
    knifeInside = knifeTouched !== null
    // A stroke that starts on the jelly has no entry point, so the piece it
    // started on isn't cut unless the blade leaves and comes back in.
    knifeEntry = null
    trailPoint(x, y)
  }

  function knifeMove(x: number, y: number) {
    trailPoint(x, y)
    const hit = pick(x, y)
    const inside = hit !== null
    const here = { x, y }
    if (hit) {
      knifeTouched = hit
      // The jelly gives a little under the blade before it parts.
      hit.piece.lattice.kick(toBody(hit.point), new THREE.Vector3(0, -0.7, 0), 0.45)
    }
    if (!knifeInside && inside) {
      // Coming in from outside: remember where the blade entered.
      knifeEntry = knifeLast ? { ...knifeLast, time: performance.now() } : null
    } else if (knifeInside && !inside) {
      // Out the other side: cut along the line it travelled.
      if (knifeEntry) {
        const seconds = Math.max(0.016, (performance.now() - knifeEntry.time) / 1000)
        const speed = Math.hypot(x - knifeEntry.x, y - knifeEntry.y) / seconds
        if (cut(knifeEntry, here, THREE.MathUtils.clamp(speed / 1400, 0.7, 2.4))) knifeTouched = null
      }
      knifeEntry = null
    } else if (!knifeInside && !inside && knifeLast) {
      // A fast flick can cross a whole piece between two pointer events.
      if (cut(knifeLast, here, 2.4)) knifeTouched = null
    }
    knifeInside = inside
    knifeLast = here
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
    audio.unlock()
    // Touching the jelly stops it turning.
    velY = 0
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
    if (hit) {
      pending.point.copy(hit.point)
      pressedPiece = hit.piece
      hit.piece.lattice.press(toBody(hit.point))
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) {
      // Hovering with a mouse: a hand over the jelly, the knife elsewhere.
      if (pointers.size === 0 && e.pointerType === 'mouse') {
        hovering = pickPiece(e.clientX, e.clientY) !== null
        lastInteraction = now
        canvas.style.cursor = hovering ? 'grab' : 'crosshair'
      }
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
    } else if (mode === 'squash') {
      if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > HOLD_SLOP) startStretch(e.clientX, e.clientY)
    } else if (mode === 'stretch') {
      holdAt.x = e.clientX
      holdAt.y = e.clientY
    }
  }

  function onPointerLeave() {
    hovering = false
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

    if (e.type === 'pointercancel') {
      release()
    } else if (mode === 'pending' && pressedPiece) {
      const piece = pressedPiece
      endPress(0)
      piece.lattice.poke(toBody(pending.point), POKE)
      audio.squish(0.3)
    } else if (mode === 'squash' && pressedPiece) {
      const depth = pressedPiece.lattice.pressDepth / SQUASH_DEPTH
      endPress(SQUASH_HOP)
      audio.boing(depth)
    } else if (mode === 'stretch') {
      if (heldPiece?.lattice.isStuck) audio.boing(0.6)
      release()
    }
    // A stroke that ends on the jelly, or can't cut it, still gets a wobble.
    if (mode === 'knife' && knifeTouched && pieces.includes(knifeTouched.piece)) {
      knifeTouched.piece.lattice.poke(toBody(knifeTouched.point), POKE * 0.5)
      audio.squish(0.15)
    }
    knifeTouched = null
    knifeMade.clear()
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
  canvas.addEventListener('pointerleave', onPointerLeave)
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
    stacks = []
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
          // One above the other: they rest on each other (see stacking.ts)
          // rather than being pushed apart sideways.
          const shared = Math.min(a.lattice.top, b.lattice.top) - Math.max(a.lattice.bottom, b.lattice.bottom)
          if (shared < -0.05) continue
          const push = overlapPush(shapes[i], shapes[j])
          if (!push) continue
          const thin = Math.min(a.lattice.top - a.lattice.bottom, b.lattice.top - b.lattice.bottom)
          // Whichever way out is shorter, up or sideways, is the way they met.
          if (shared < Math.max(thin * 0.45, Math.min(push.length(), thin * 0.9))) {
            if (pass === 0) {
              const [upper, lower] = a.lattice.center.y > b.lattice.center.y ? [i, j] : [j, i]
              stacks.push({ upper: pieces[upper], lower: pieces[lower] })
            }
            continue
          }
          // A held piece moved gently is on its way up and over.
          if ((a.held || b.held) && holdSpeed < CLIMB_SPEED) continue
          moved = true
          const depth = push.length()
          const n = push.clone().divideScalar(depth || 1)

          // Where they touch: midway between the deepest points of each.
          let deepA = shapes[i][0]
          let deepB = shapes[j][0]
          for (const v of shapes[i]) if (v.dot(n) > deepA.dot(n)) deepA = v
          for (const v of shapes[j]) if (v.dot(n) < deepB.dot(n)) deepB = v
          const contact = new THREE.Vector3((deepA.x + deepB.x) / 2, (Math.max(a.lattice.bottom, b.lattice.bottom) + Math.min(a.lattice.top, b.lattice.top)) / 2, (deepA.y + deepB.y) / 2)

          // Inverse masses; a held piece doesn't give way.
          const invA = a.held ? 0 : 1 / a.mass
          const invB = b.held ? 0 : 1 / b.mass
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
              audio.plop(Math.min(1, -closing / 4))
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
    followPointer(frameDt)
    clearBelow(frameDt)
    for (let i = 0; i < sub; i++) update(dt)
    separate()
    for (const p of pieces) p.refresh()
    placeCamera(frameDt)
    renderer.render(scene, camera)
    drawOverlay()
  }

  function update(dt: number) {
    now += dt

    // A press sinks in from the moment it lands.
    if (pressedPiece) {
      const age = now - pending.time
      pressedPiece.lattice.pressDepth = SQUASH_DEPTH * (1 - Math.exp(-SQUASH_RATE * age))
      if (mode === 'pending' && age >= HOLD_TIME) {
        mode = 'squash'
        audio.squish(0.8)
      }
    }

    // Spin: inertia after a flick, and a slow idle turn when left alone. The
    // jelly never turns while it's being touched or hovered.
    if (mode !== 'none' || hovering) lastInteraction = now
    if (mode === 'none') {
      rotY += velY * dt
      velY *= Math.exp(-dt * 2.2)
      const idleFor = now - lastInteraction
      if (!reducedMotion && idleFor > 4) rotY += 0.16 * Math.min(1, (idleFor - 4) / 2) * dt
    }
    turntable.rotation.y = rotY
    elevation += (targetElevation - elevation) * Math.min(1, dt * 8)

    // The held piece lifts once its base has peeled off the table.
    if (heldPiece) {
      const stuck = heldPiece.lattice.isStuck
      if (wasStuck && !stuck) audio.pop()
      wasStuck = stuck
      holdLift += (Math.max(GRAB_LIFT * (stuck ? 0.5 : 1), holdClear) - holdLift) * Math.min(1, dt * 12)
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
    for (const { upper, lower } of stacks) {
      const hit = support(upper.lattice, lower.lattice, dt)
      if (hit > 1.2) audio.plop(Math.min(1, hit / 5))
    }
    juice.update(dt)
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
    setMuted: audio.setMuted,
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
      canvas.removeEventListener('pointerleave', onPointerLeave)
      canvas.removeEventListener('lostpointercapture', onPointerUp)
      canvas.removeEventListener('contextmenu', onContextMenu)
      canvas.removeEventListener('wheel', onWheel)
      resizeObserver.disconnect()
      audio.dispose()
      juice.dispose()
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
