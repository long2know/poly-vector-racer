import { random } from './math.js';

// Aerial albedo only. These patches of pavement, roof felt, driveways and
// canopy fade to ground materials on approach. Only mapped walls rise in 3D.
function parcelSheet(GE, anisotropy) {
  const map = GE.makeWeather(1981, anisotropy), { width, data } = map.image, r = random(9051);
  map.name = 'Flight / parcel grain';
  const rect = (x, z, w, d, red, green, blue) => {
    for (let v = z; v < z + d; v++) for (let u = x; u < x + w; u++) {
      const i = ((v & 255) * width + (u & 255)) * 4;
      data[i] = red; data[i + 1] = green; data[i + 2] = blue;
    }
  };
  for (let i = 0; i < data.length; i += 4) {
    const court = data[i + 1] > 138;
    data[i] = (court ? 39 : 9) + data[i + 2] * .057;
    data[i + 1] = (court ? 37 : 17) + data[i + 3] * .071;
    data[i + 2] = (court ? 34 : 7) + data[i + 2] * .072;
  }
  for (let row = 0; row < 16; row++) for (let col = 0; col < 24; col++) {
    const x = Math.round(col * width / 24), z = row * 16 + Math.floor(r() * 3);
    if (r() < .17) continue;
    const w = 5 + Math.floor(r() * 5), d = 5 + Math.floor(r() * 6);
    const roof = 23 + r() ** 2 * 118, warm = r() < .23;
    rect(x - 1, z - 2, 11, 14, 29, 32, 29);
    rect(x + w - 3, z - 3, 3, 6, 63, 61, 55);
    rect(x + 1, z + 2, w + 1, d, 6, 8, 9);
    rect(x, z, w, d, roof, roof * (warm ? .62 : 1), roof * (warm ? .42 : 1.02));
    rect(x, z, 2, d, roof * 1.36, roof * (warm ? .97 : 1.34), roof);
    if (r() < .36) rect(x + 2, z + d - 3, 3, 2, 93, 96, 88);
    if (r() < .45) rect(x + 1, z - 2, 2, 1, 97, 90, 84);
  }
  for (let j = 0; j < 480; j++) {
    const x = Math.floor(r() * width), z = Math.floor(r() * width), t = 7 + 11 * r();
    rect(x, z, 4, 3, 6, 10, 7);
    rect(x - 1, z - 1, 4, 3, t, t * 1.76, t * .84);
    rect(x - 1, z - 1, 2, 2, t * 1.9, t * 2.4, t);
  }
  map.needsUpdate = true;
  return map;
}

const size = 512, step = 16;

// Bake sparse tile-local stamps once, not the entire world on every rebase.
// A cell records frontage access, a façade, and its projected shade.
function frontageCells({ geometry, materials }) {
  const p = geometry.attributes.position.array, sites = new Map();
  function stamp(x, z, bit) {
    const key = Math.floor(x / step) + 32768 + Math.floor(z / step) * 65536;
    sites.set(key, (sites.get(key) ?? 0) | bit);
  }
  for (const { start, count, materialIndex } of geometry.groups) {
    const id = materials[materialIndex], wall = id === 32 || id === 34;
    if (!wall && id !== 7 && id !== 8 && id !== 12) continue;
    for (let i = start * 3, end = i + count * 3; i < end; i += 9) {
      const x = p[i], z = -p[i + 2];
      if (!wall) {
        stamp((x + p[i + 3] + p[i + 6]) / 3, (z - p[i + 5] - p[i + 8]) / 3, 1);
        continue;
      }
      // Converted winding: base A, roof B, roof A. Ignore the second half.
      if (x !== p[i + 6] || z !== -p[i + 8]) continue;
      const dx = p[i + 3] - x, dz = -p[i + 5] - z;
      const height = p[i + 4] - p[i + 1] - (id === 34 ? 5 : .5);
      const steps = Math.min(32, Math.ceil(Math.hypot(dx, dz) / 12));
      for (let j = 0; j < steps; j++) {
        const u = x + dx * j / steps, v = z + dz * j / steps;
        stamp(u, v, 2);
        // Ground projection of Outdoor daylight in Racer's +Z coordinates.
        for (let h = 8; h < Math.min(280, height); h += 15) stamp(u + .72 * h, v + .507 * h, 4);
      }
    }
  }
  const offsets = new Int16Array(sites.size * 3);
  let i = 0;
  for (const [key, bits] of sites) {
    offsets[i++] = (key & 65535) - 32768;
    offsets[i++] = Math.floor(key / 65536);
    offsets[i++] = bits;
  }
  return offsets;
}

// Blend *after* the terrain's base colour, before its normal, GE lighting
// and weather. Coarse mask mips describe the district; a lone highway or a
// single country house must not turn the hills into a carpet of buildings.
const frontages = `
  vec2 localBlock = mod(vMapUv - racerOrigin + 32768., 65536.) - 32768.;
  float limit = max(abs(localBlock.x), abs(localBlock.y));
  if (racerBuilt > 0. && limit < 4096. && vElevation.x < .4) {
    vec2 site = localBlock / 8192. + .5;
    vec3 edgeCell = textureLod(racerBlocks, site, 0.).rgb;
    vec2 block = textureLod(racerBlocks, site, 2.35).rg;
    vec2 neighborhood = textureLod(racerBlocks, site, 4.).rg;
    float density = smoothstep(.025, .15, neighborhood.r + neighborhood.g);
    float frontage = smoothstep(.04, .30, block.r + .85 * block.g);
    float urban = max(frontage, smoothstep(.06, .32, neighborhood.r + 1.8 * neighborhood.g));
    urban *= density * smoothstep(.001, .039, neighborhood.g + .2 * block.g);
    float dryGround = (1. - smoothstep(.1, .4, vElevation.x)) * (1. - smoothstep(3290., 4060., limit));
    vec2 lots = mat2(124., -32., 32., 124.) * vMapUv / 65536.;
    vec3 yards = texture2D(racerParcels, lots).rgb;
    vec3 stone = vec3(.18, .173, .154) * (.86 + .58 * yards.g);
    vec2 joint = abs(fract(lots * 256.) - .5);
    stone *= .8 + .2 * smoothstep(.0, .013, min(joint.x, joint.y));
    float aerial = smoothstep(100., 345., cameraPosition.y - vElevation.z);
    float court = smoothstep(.12, .62, block.g + .37 * edgeCell.g);
    vec3 apron = mix(stone, yards, aerial * (1. - .54 * court));
    float coverage = mix(.51 + .44 * court, .97, aerial);
    diffuseColor.rgb = mix(diffuseColor.rgb, apron, urban * dryGround * coverage);
    diffuseColor.rgb *= 1. - dryGround * (.49 * edgeCell.b + .17 * edgeCell.g);
  }
`;

export function createMappedFrontages(GE) {
  const bound = new WeakSet(), stamps = new WeakMap(), visible = [], enabled = { value: 0 };
  let mask, parcels;
  function receive(material) {
    if (bound.has(material)) return;
    bound.add(material);
    const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${key}/mapped-frontages`;
    material.onBeforeCompile = function(shader, renderer) {
      compile.call(this, shader, renderer);
      shader.uniforms.racerBlocks = { value: mask };
      shader.uniforms.racerParcels = { value: parcels };
      shader.uniforms.racerBuilt = enabled;
      shader.fragmentShader = `uniform sampler2D racerBlocks, racerParcels;
        uniform vec2 racerOrigin;
        uniform float racerBuilt;
        ${shader.fragmentShader}`.replace('#include <alphamap_fragment>', `#include <alphamap_fragment>\n${frontages}`);
    };
    material.needsUpdate = true;
  }
  return {
    update(records, frame, anisotropy) {
      enabled.value = frame?.flight?.blocks?.length || frame?.terrain?.roads?.ground ? 1 : 0;
      if (!enabled.value) { visible.length = 0; return; }
      if (!mask) {
        mask = GE.makeWeather(1089, 1);
        mask.image = { width: size, height: size, data: new Uint8Array(size * size * 4) };
        mask.name = 'Racer / visible street and wall density';
        parcels = parcelSheet(GE, anisotropy);
      }
      if (parcels.anisotropy !== anisotropy) { parcels.anisotropy = anisotropy; parcels.needsUpdate = true; }
      let count = 0, dirty = false;
      for (const record of records.values()) {
        if (!record.used) continue;
        const { solid } = record.instances[0];
        if (record.role === 'elevation') { receive(solid.material[0]); continue; }
        if (!record.routes && !record.geometry.attributes.courseData && !record.materials.includes(12)) continue;
        const origin = solid.matrix.elements;
        const x = size / 2 + Math.round(origin[12] / step), z = size / 2 - Math.round(origin[14] / step);
        if (!stamps.has(record)) stamps.set(record, frontageCells(record));
        const cells = stamps.get(record), prior = visible[count];
        if (prior?.cells !== cells || prior.x !== x || prior.z !== z) {
          visible[count] = { x, z, cells };
          dirty = true;
        }
        count++;
      }
      if (!dirty && count === visible.length) return;
      visible.length = count;
      const data = mask.image.data;
      data.fill(0);
      for (const { x, z, cells } of visible) for (let j = 0; j < cells.length; j += 3) {
        const u = x + cells[j], v = z + cells[j + 1], bits = cells[j + 2];
        if (u < 0 || u >= size || v < 0 || v >= size) continue;
        const i = 4 * (u + v * size);
        if (bits & 1) data[i] = 255;
        if (bits & 2) data[i + 1] = 255;
        if (bits & 4) data[i + 2] = 255;
      }
      mask.needsUpdate = true;
    },
    dispose() {
      visible.length = 0;
      mask?.dispose();
      parcels?.dispose();
    },
  };
}
