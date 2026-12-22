import * as THREE from 'three'
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { APEX_FILLET, FILLET, HEIGHT, MAX_BEVEL } from './dimensions'
import { outlineWidth, roundCorners, simplify, type Outline } from './outline'

// ---------------------------------------------------------------------------
// Geometry

// Longest triangle edge in a piece's mesh: under the soft body's cell size,
// so every cell inside a piece is covered.
const MAX_EDGE = 0.22

// Extrudes an outline into a rounded slab lying flat: shape space becomes
// XZ (shape y -> scene -z), thickness runs up +Y from y = 0. Narrow pieces
// get a smaller bevel and fillet so they never turn inside out.
export function slab(poly: Outline) {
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
  // The flat faces come out as a few huge triangles with no points inside, so
  // they could not dent and the soft body would be hollow in the middle.
  geo = new TessellateModifier(MAX_EDGE, 10).modify(geo)
  geo = mergeVertices(geo, 1e-4)
  geo.computeVertexNormals()
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}
