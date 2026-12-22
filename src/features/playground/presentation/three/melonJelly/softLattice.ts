import * as THREE from 'three'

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
const LAYER = 0.46
const GRAVITY = -14
// Spring stiffness and damping between neighbouring particles (per unit mass).
const SPRING_K = 620
const SPRING_C = 3.5
// Pull back towards the best-fit rest shape: the jelly's overall wobble.
const SHAPE_K = 140
// Fraction of velocity lost per second to the air.
const AIR_DRAG = 0.35
// Fraction of sliding speed lost per simulation step while touching the table.
const FRICTION = 0.03
const GRAB_RADIUS = .55
const GRAB_K = 2600
const GRAB_C = 70
export const GRAB_LIFT = 0.32
// The furthest a grab pulls a particle from where it is, so a wild fling
// stretches the jelly without tearing the lattice inside out.
const GRAB_REACH = 0.9
// While held, the pull back to the rest shape eases off so it can stretch:
// most while the base is still stuck to the table.
const SHAPE_K_HELD = 80
const SHAPE_K_STUCK = 25
// How strongly each cell resists losing or gaining volume. This is what
// makes the sides bulge when the top is pressed down.
const VOLUME_K = 420
// A finger pressing down from above.
const PRESS_RADIUS = 0.95
const PRESS_K = 5200
const PRESS_C = 60
// The base clings to the table until a particle is dragged this far.
const STICK_K = 300
const STICK_C = 8
const STICK_BREAK = .19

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

export class SoftLattice {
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
  // Pressed particles: index, weight, and height when the press began.
  private pressed: { i: number; w: number; y: number }[] = []
  /** How deep the press is, as a fraction of the piece's height (0 to 1). */
  pressDepth = 0
  private pressBase = 0
  // Base particles clinging to the table, and where they cling.
  private stuck: { i: number; x: number; z: number }[] = []
  private stuckAtStart = 0
  // The particles on the piece's own top and bottom faces.
  private readonly topFace: number[] = []
  private readonly bottomFace: number[] = []
  /** Furthest any point inside the piece is from a particle, seen from above. */
  readonly spacing: number
  /** Height of the highest and lowest particle. */
  top = 0
  bottom = 0
  private readonly cells: Uint32Array
  private readonly cellVolume: Float32Array

  constructor(rest: Float32Array, y0: number, y1: number, place: (v: THREE.Vector3) => THREE.Vector3) {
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
    const ny = Math.max(1, Math.round((y1 - y0) / LAYER))
    const sx = (maxX - minX) / nx
    const sz = (maxZ - minZ) / nz
    const sy = (y1 - y0 + 2 * eps) / ny
    this.spacing = Math.hypot(sx, sz) / 2
    const minY = y0 - eps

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

    this.cells = new Uint32Array(cellCorners.size * 8)
    this.cellVolume = new Float32Array(cellCorners.size).fill(sx * sy * sz)
    let cellAt = 0
    for (const cs of cellCorners.values()) {
      this.cells.set(cs, cellAt)
      cellAt += 8
    }

    for (let n = 0; n < this.count; n++) {
      if (restNodes[n * 3 + 1] > y1 - 1e-3) this.topFace.push(n)
      if (restNodes[n * 3 + 1] < y0 + 1e-3) this.bottomFace.push(n)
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
    this.top = -Infinity
    this.bottom = Infinity
    for (let n = 0; n < this.count; n++) {
      cx += p[n * 3]
      cy += p[n * 3 + 1]
      this.top = Math.max(this.top, p[n * 3 + 1])
      this.bottom = Math.min(this.bottom, p[n * 3 + 1])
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

  /** How upright the piece stands: 1 as built, 0 on its side, -1 upside down. */
  get upright() {
    return quatCols(this.rotation)[1][1]
  }

  /** The particles making up whatever is facing up. */
  surface() {
    const up = this.upright
    if (up > 0.8) return this.topFace
    if (up < -0.8) return this.bottomFace
    const out: number[] = []
    for (let n = 0; n < this.count; n++) if (this.pos[n * 3 + 1] > this.top - 0.2) out.push(n)
    return out
  }

  /** Turns a direction in the piece's current frame into rest space. */
  turnToRest(v: THREE.Vector3) {
    const R = quatCols(this.rotation)
    return new THREE.Vector3(
      R[0][0] * v.x + R[0][1] * v.y + R[0][2] * v.z,
      R[1][0] * v.x + R[1][1] * v.y + R[1][2] * v.z,
      R[2][0] * v.x + R[2][1] * v.y + R[2][2] * v.z,
    )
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
    this.stuck = []
  }

  /** Starts pressing down around `point`; set pressDepth to push deeper. */
  press(point: THREE.Vector3) {
    this.pressed = []
    this.pressDepth = 0
    const p = this.pos
    this.pressBase = this.bottom
    let extent = 0
    for (let n = 0; n < this.count; n++) {
      extent = Math.max(extent, Math.hypot(p[n * 3] - this.center.x, p[n * 3 + 2] - this.center.z))
    }
    // A finger covers a small piece whole, so it goes down evenly like a
    // cushion; a dent on one side would only tip it over.
    const even = THREE.MathUtils.clamp((1.1 - extent) / 0.4, 0, 1)
    for (let n = 0; n < this.count; n++) {
      const d = Math.min(1, Math.hypot(p[n * 3] - point.x, p[n * 3 + 2] - point.z) / PRESS_RADIUS)
      const w = THREE.MathUtils.lerp((1 - d * d) ** 2, 1, even)
      if (w > 0) this.pressed.push({ i: n, w, y: p[n * 3 + 1] })
    }
    // The base grips the table, so pressing near an edge squashes the piece
    // instead of tipping it over.
    this.stick()
  }

  /** Lets go of a press. `hop` is the upward speed given to a full squash. */
  endPress(hop: number) {
    for (const pr of this.pressed) this.vel[pr.i * 3 + 1] += hop * this.pressDepth * pr.w
    this.pressed = []
    this.pressDepth = 0
    this.stuck = []
  }

  /** Glues whatever touches the table to it, until it is pulled off. */
  stick() {
    this.stuck = []
    const p = this.pos
    for (let n = 0; n < this.count; n++) {
      if (p[n * 3 + 1] < 0.03) this.stuck.push({ i: n, x: p[n * 3], z: p[n * 3 + 2] })
    }
    this.stuckAtStart = this.stuck.length
  }

  get isStuck() {
    return this.stuck.length > 0
  }

  /** Knocks a spot in and sends a ring rippling out from it. */
  poke(point: THREE.Vector3, strength: number) {
    const p = this.pos
    const v = this.vel
    for (let n = 0; n < this.count; n++) {
      const dx = p[n * 3] - point.x
      const dz = p[n * 3 + 2] - point.z
      const d = Math.hypot(dx, dz)
      const inner = Math.max(0, 1 - d / 0.7)
      const ring = Math.exp(-(((d - 0.8) / 0.35) ** 2))
      v[n * 3 + 1] += strength * (ring * 0.35 - inner)
      if (d > 1e-4) {
        v[n * 3] += (dx / d) * strength * ring * 0.3
        v[n * 3 + 2] += (dz / d) * strength * ring * 0.3
      }
    }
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

    this.keepVolume(dt)

    // Shape matching as a spring: every particle is pulled towards where the
    // rest shape, best fitted to the particles right now, says it belongs.
    this.updateFrame()
    const R = quatCols(this.rotation)
    const c = this.center
    const ks = (!this.grabbed.length ? SHAPE_K : this.stuck.length ? SHAPE_K_STUCK : SHAPE_K_HELD) * dt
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
      let dx = this.grabTarget.x + gr.ox - p[n]
      let dy = this.grabTarget.y + gr.oy - p[n + 1]
      let dz = this.grabTarget.z + gr.oz - p[n + 2]
      const d = Math.hypot(dx, dy, dz)
      if (d > GRAB_REACH) {
        const k = GRAB_REACH / d
        dx *= k
        dy *= k
        dz *= k
      }
      v[n] += (GRAB_K * dx - GRAB_C * v[n]) * w
      v[n + 1] += (GRAB_K * dy - GRAB_C * v[n + 1]) * w
      v[n + 2] += (GRAB_K * dz - GRAB_C * v[n + 2]) * w
    }

    // A pressing finger only pushes: it never pulls the jelly back up.
    for (const pr of this.pressed) {
      const n = pr.i * 3 + 1
      const over = p[n] - this.pressBase - (pr.y - this.pressBase) * (1 - this.pressDepth * pr.w)
      if (over > 0) v[n] -= (PRESS_K * over + PRESS_C * v[n]) * pr.w * dt
    }

    // The base clings, peeling away particle by particle. Once most of it
    // has let go, the rest comes off at once.
    if (this.stuck.length) {
      this.stuck = this.stuck.filter((st) => {
        const n = st.i * 3
        const dx = st.x - p[n]
        const dz = st.z - p[n + 2]
        if (Math.hypot(dx, p[n + 1], dz) > STICK_BREAK) return false
        v[n] += (STICK_K * dx - STICK_C * v[n]) * dt
        v[n + 1] -= (STICK_K * p[n + 1] + STICK_C * v[n + 1]) * dt
        v[n + 2] += (STICK_K * dz - STICK_C * v[n + 2]) * dt
        return true
      })
      if (this.stuck.length < this.stuckAtStart * 0.45) this.stuck = []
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

  // Each cell pushes its corners apart when squeezed and draws them in when
  // stretched, along the gradient of its volume.
  private keepVolume(dt: number) {
    const p = this.pos
    const v = this.vel
    const C = this.cells
    for (let c = 0; c < this.cellVolume.length; c++) {
      // Average edge vectors of the cell along x (e), y (f) and z (g).
      let ex = 0
      let ey = 0
      let ez = 0
      let fx = 0
      let fy = 0
      let fz = 0
      let gx = 0
      let gy = 0
      let gz = 0
      for (let k = 0; k < 8; k++) {
        const n = C[c * 8 + k] * 3
        const si = k & 1 ? 0.25 : -0.25
        const sk = k & 2 ? 0.25 : -0.25
        const sj = k & 4 ? 0.25 : -0.25
        ex += p[n] * si
        ey += p[n + 1] * si
        ez += p[n + 2] * si
        fx += p[n] * sj
        fy += p[n + 1] * sj
        fz += p[n + 2] * sj
        gx += p[n] * sk
        gy += p[n + 1] * sk
        gz += p[n + 2] * sk
      }
      // Gradients: f x g, g x e and e x f.
      const ax = fy * gz - fz * gy
      const ay = fz * gx - fx * gz
      const az = fx * gy - fy * gx
      const bx = gy * ez - gz * ey
      const by = gz * ex - gx * ez
      const bz = gx * ey - gy * ex
      const cx = ey * fz - ez * fy
      const cy = ez * fx - ex * fz
      const cz = ex * fy - ey * fx
      const rest = this.cellVolume[c]
      const change = THREE.MathUtils.clamp((ex * ax + ey * ay + ez * az) / rest - 1, -0.8, 0.8)
      const f = (-VOLUME_K * change * dt) / rest
      for (let k = 0; k < 8; k++) {
        const n = C[c * 8 + k] * 3
        const si = k & 1 ? 0.25 : -0.25
        const sk = k & 2 ? 0.25 : -0.25
        const sj = k & 4 ? 0.25 : -0.25
        v[n] += f * (ax * si + bx * sj + cx * sk)
        v[n + 1] += f * (ay * si + by * sj + cy * sk)
        v[n + 2] += f * (az * si + bz * sj + cz * sk)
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

  /** Fades out inner wobble, leaving the motion of the piece as a whole. */
  calm(rate: number, dt: number) {
    const v = this.vel
    const mean = [0, 0, 0]
    for (let n = 0; n < this.count * 3; n++) mean[n % 3] += v[n] / this.count
    const keep = Math.exp(-rate * dt)
    for (let n = 0; n < this.count * 3; n++) v[n] = mean[n % 3] + (v[n] - mean[n % 3]) * keep
  }

  /** Largest particle speed, to know when the piece is at rest. */
  motion() {
    let m = 0
    const v = this.vel
    for (let n = 0; n < this.count * 3; n += 3) m = Math.max(m, Math.abs(v[n]) + Math.abs(v[n + 1]) + Math.abs(v[n + 2]))
    return m
  }
}
