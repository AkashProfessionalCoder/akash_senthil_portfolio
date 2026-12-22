import * as THREE from 'three'
import { HEIGHT } from './dimensions'
import { slab } from './geometry'
import { outlineArea, outlineCentroid, outlineRadius, type Outline } from './outline'
import { SoftLattice } from './softLattice'

// A piece of jelly: its outline in shape space, the mesh built from it and
// the lattice that simulates it.
export class JellyPiece {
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
