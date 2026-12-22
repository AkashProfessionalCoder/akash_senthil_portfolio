import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { HEIGHT } from './melonJelly/dimensions'
import { createJellyAudio } from './melonJelly/jellyAudio'
import { JellyPiece } from './melonJelly/jellyPiece'
import { createJellyMaterial } from './melonJelly/material'
import {
  insideConvex,
  nearestOnConvex,
  outlineArea,
  outlineWidth,
  overlapPush,
  segmentTouches,
  splitConvex,
  wedgeOutline,
} from './melonJelly/outline'
import { GRAB_LIFT } from './melonJelly/softLattice'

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
// A cut that would leave a piece narrower than this is ignored for that piece.
const MIN_PIECE_WIDTH = 0.16
const MIN_PIECE_AREA = 0.04
// How fast (scene units per second) the two sides of a cut slide apart
// before friction stops them.
const CUT_SPEED = 0.4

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
  audio.setMuted(options.muted ?? false)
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
    audio.slice()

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

  // Knife trail points, in CSS pixels, with the time they were added.
  const trailPoints: { x: number; y: number; t: number }[] = []

  function drawOverlay() {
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
  // Knife state: where the blade last was, whether it is over the jelly,
  // and where it came in (only set when it entered from outside).
  let knifeLast: THREE.Vector3 | null = null
  let knifeInside = false
  let knifeEntry: THREE.Vector3 | null = null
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
    holdAt.x = x
    holdAt.y = y
    canvas.style.cursor = 'grabbing'
    audio.squish(0.5)
  }

  // Where the held spot should be: under the pointer, at the lifted height.
  function followPointer() {
    if (!heldPiece) return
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

  function startKnife(x: number, y: number) {
    endPress(0)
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
    followPointer()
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
      holdLift += (GRAB_LIFT * (stuck ? 0.5 : 1) - holdLift) * Math.min(1, dt * 10)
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
