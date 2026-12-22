import * as THREE from 'three'
import type { Block } from './cutting'
import { slab } from './geometry'
import { convexHull, outlineArea, outlineCentroid, outlineRadius } from './outline'
import { SoftLattice } from './softLattice'

// A piece of jelly: the block it was cut to, the mesh built from it and the
// lattice that simulates it.
export class JellyPiece {
  readonly block: Block
  readonly mass: number
  readonly radius: number
  readonly mesh: THREE.Mesh
  readonly lattice: SoftLattice
  // A coarse copy of the outline in rest space, for keeping pieces apart.
  private readonly hull: THREE.Vector3[]
  private readonly positions: Float32Array
  private readonly skinnedAt: Float32Array

  constructor(block: Block, material: THREE.Material, place: (v: THREE.Vector3) => THREE.Vector3) {
    const { outline, y0, y1 } = block
    this.block = block
    this.mass = Math.abs(outlineArea(outline)) * (y1 - y0)
    this.radius = outlineRadius(outline, outlineCentroid(outline))
    const geometry = slab(outline, y0, y1)
    const rest = (geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array
    geometry.setAttribute('restPos', new THREE.BufferAttribute(rest.slice(), 3))
    this.lattice = new SoftLattice(rest, y0, y1, place)
    this.positions = rest
    ;(geometry.getAttribute('position') as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    this.mesh = new THREE.Mesh(geometry, material)
    this.mesh.castShadow = true
    const every = Math.max(1, Math.ceil(outline.length / 24))
    this.hull = outline.filter((_, i) => i % every === 0).map((q) => new THREE.Vector3(q.x, (y0 + y1) / 2, -q.y))
    this.skinnedAt = new Float32Array(this.lattice.pos.length)
    this.refresh(true)
  }

  get held() {
    return this.lattice.grabbed.length > 0
  }

  /** The piece's outline where it sits now, seen from above (body XZ). */
  footprint() {
    const place = (q: THREE.Vector3) => {
      const w = this.lattice.fromRest(q)
      return new THREE.Vector2(w.x, w.z)
    }
    if (Math.abs(this.lattice.upright) > 0.97) return this.hull.map(place)
    // Tipped over, its top and bottom rims no longer line up.
    const { y0, y1 } = this.block
    return convexHull([y0, y1].flatMap((y) => this.hull.map((q) => place(q.clone().setY(y)))))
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
