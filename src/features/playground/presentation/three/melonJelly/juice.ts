import * as THREE from 'three'

const COUNT = 72
const GRAVITY = -12

/** Drops of juice and loose seeds thrown up by a cut. */
export function createJuice(parent: THREE.Object3D) {
  const geometry = new THREE.SphereGeometry(1, 10, 8)
  const material = new THREE.MeshPhysicalMaterial({ roughness: 0.15, clearcoat: 1 })
  const mesh = new THREE.InstancedMesh(geometry, material, COUNT)
  mesh.frustumCulled = false
  mesh.castShadow = true
  const red = new THREE.Color('#e8304c')
  const seed = new THREE.Color('#24140d')
  const drops = Array.from({ length: COUNT }, () => ({
    at: new THREE.Vector3(),
    v: new THREE.Vector3(),
    size: 0,
    life: 0,
    seed: false,
  }))
  for (let i = 0; i < COUNT; i++) mesh.setColorAt(i, red)
  parent.add(mesh)
  let next = 0
  let active = true

  return {
    /** Sprays from random spots between a and b. */
    spray(a: THREE.Vector3, b: THREE.Vector3, count: number, speed: number) {
      active = true
      for (let i = 0; i < count; i++) {
        const d = drops[next]
        d.seed = i % 5 === 0
        d.at.copy(a).lerp(b, Math.random())
        d.v.set((Math.random() - 0.5) * 2, 0.9 + Math.random() * 1.4, (Math.random() - 0.5) * 2).multiplyScalar(speed)
        d.size = d.seed ? 0.036 : 0.014 + Math.random() * 0.026
        d.life = 0.9 + Math.random() * 0.7
        mesh.setColorAt(next, d.seed ? seed : red)
        next = (next + 1) % COUNT
      }
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    },
    update(dt: number) {
      if (!active) return
      active = false
      const matrix = new THREE.Matrix4()
      drops.forEach((d, i) => {
        d.life = Math.max(0, d.life - dt)
        if (d.life > 0) {
          active = true
          d.v.y += GRAVITY * dt
          d.at.addScaledVector(d.v, dt)
          if (d.at.y < d.size * 0.5) {
            d.at.y = d.size * 0.5
            d.v.set(d.v.x * 0.5, d.seed ? Math.abs(d.v.y) * 0.3 : 0, d.v.z * 0.5)
          }
        }
        // They shrink away over the last part of their life.
        const s = d.size * Math.min(1, d.life / 0.35)
        // Drops flatten on the table; seeds stay long and thin.
        const landed = !d.seed && d.at.y < d.size
        matrix.makeScale(s * (landed ? 1.5 : 1), s * (d.seed ? 0.55 : landed ? 0.4 : 1), s * (d.seed ? 0.7 : landed ? 1.5 : 1))
        matrix.setPosition(d.at)
        mesh.setMatrixAt(i, matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
    },
    dispose() {
      parent.remove(mesh)
      mesh.dispose()
      geometry.dispose()
      material.dispose()
    },
  }
}
