import * as THREE from 'three'
import { HEIGHT, RADIUS } from './dimensions'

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

export function createJellyMaterial() {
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
