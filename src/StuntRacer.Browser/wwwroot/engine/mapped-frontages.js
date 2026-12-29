const size = 512, step = 16;

// Bake sparse tile-local stamps once, not the entire world on every rebase.
// The low three bits mark street, wall and expressway. The rest store
// projected shade, with less coverage for buildings smaller than one cell.
function frontageCells({ geometry, materials }) {
  const p = geometry.attributes.position.array, sites = new Map();
  function stamp(x, z, bit, shade = 0) {
    const key = Math.floor(x / step) + 32768 + Math.floor(z / step) * 65536;
    const prior = sites.get(key) ?? 0;
    sites.set(key, Math.max(prior & ~7, shade << 3) | (prior & 7) | bit);
  }
  for (const { start, count, materialIndex } of geometry.groups) {
    const id = materials[materialIndex], wall = id === 32 || id === 34;
    if (!wall && id !== 6 && id !== 7 && id !== 8 && id !== 12) continue;
    for (let i = start * 3, end = i + count * 3; i < end; i += 9) {
      const x = p[i], z = -p[i + 2];
      if (!wall) {
        // Sample inside each actual clipped ribbon. A centroid alone loses
        // long, narrow triangles; joining separate ribbons would invent roads.
        const cx = (x + p[i + 3] + p[i + 6]) / 3, cz = (z - p[i + 5] - p[i + 8]) / 3;
        const bit = id === 6 ? 4 : 1;
        stamp(cx, cz, bit);
        for (let j = i; j < i + 9; j += 3) {
          const dx = p[j] - cx, dz = -p[j + 2] - cz;
          const ticks = Math.min(8, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / step));
          for (let k = 1; k <= ticks; k++) stamp(cx + dx * k / ticks, cz + dz * k / ticks, bit);
        }
        continue;
      }
      // Converted winding: base A, roof B, roof A. Ignore the second half.
      if (x !== p[i + 6] || z !== -p[i + 8]) continue;
      const dx = p[i + 3] - x, dz = -p[i + 5] - z;
      const height = Math.min(280, p[i + 4] - p[i + 1] - (id === 34 ? 5 : .5));
      const rows = Math.ceil(height / 13), shade = Math.round(255 * Math.min(1, height / step));
      const steps = Math.min(32, Math.ceil(Math.hypot(dx, dz) / 12));
      for (let j = 0; j < steps; j++) {
        const u = x + dx * j / steps, v = z + dz * j / steps;
        stamp(u, v, 2);
        // Ground projection of Outdoor daylight in Racer's +Z coordinates.
        for (let k = 1; k <= rows; k++) {
          const h = k * height / rows;
          stamp(u + .72 * h, v + .507 * h, 0, shade);
        }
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

// Only the survey supplies footprints. The coarse mips describe the
// district, the fine ones soften verges and seat walls on paving.
const frontages = `
    weight *= 1. - smoothstep(.10, .40, vElevation.x);
    vec2 district = textureLod(racerBlocks, site, 4.).rg;
    float access = smoothstep(.04, .37, block.r + .85 * block.g);
    float density = smoothstep(.03, .27, district.r + 1.4 * district.g);
    float court = smoothstep(.04, .46, block.g + .45 * cell.g);
    float urban = density * smoothstep(.002, .055, district.g + .17 * block.g);
    urban = max(.91 * court, urban * (.69 + .28 * access));
    float verge = .43 * cell.r + .30 * cell.a + .17 * block.r + .16 * block.a;
    vec3 shoulder = mix(vec3(.082, .085, .071), vec3(.158, .144, .115), stand.g);
    diffuseColor.rgb = mix(diffuseColor.rgb, shoulder, weight * min(.76, verge));
    float wear = .56 * stand.b + .28 * grit.r + .16 * tuft.g;
    vec3 paving = mix(vec3(.086, .096, .095), vec3(.235, .222, .196),
      smoothstep(.16, .91, wear + .09 * court));
    vec2 joint = abs(fract(mat2(31., -8., 8., 31.) * p / 64.) - .5);
    float pixelWidth = .48 * footprint;
    float score = 1. - smoothstep(.002, .008 + pixelWidth, min(joint.x, joint.y));
    paving *= (1. + .21 * (grit.b - .5)) * (1. - .38 * score * min(1., .008 / max(.001, pixelWidth)));
    diffuseColor.rgb = mix(diffuseColor.rgb, paving, urban * weight);
`;

// Use the rebased point rather than periodic material UVs: the city must
// not reappear 65 km away. Shade only the direct sun, retaining sky fill.
const shade = terrain => `
  float mappedShade = 0.;
  vec3 blockPoint = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
  float limit = max(abs(blockPoint.x), abs(blockPoint.z));
  if (racerBuilt > 0. && limit < 4096.) {
    vec2 site = blockPoint.xz * vec2(1., -1.) / 8192. + .5;
    vec4 cell = textureLod(racerBlocks, site, 0.);
    vec4 block = textureLod(racerBlocks, site, 2.);
    float weight = 1. - smoothstep(3290., 4060., limit);
    ${terrain ? frontages : ''}
    mappedShade = weight * (.66 * cell.b + .15 * block.b + .12 * cell.g);
  }
`;

export function createMappedFrontages(GE) {
  const bound = new WeakSet(), stamps = new WeakMap(), visible = [], enabled = { value: 0 };
  let mask;
  function receive(material, terrain = false) {
    if (!material.isMeshStandardMaterial || bound.has(material)) return;
    bound.add(material);
    const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${key}/mapped-${terrain ? 'frontages' : 'shade'}`;
    material.onBeforeCompile = function(shader, renderer) {
      compile.call(this, shader, renderer);
      shader.uniforms.racerBlocks = { value: mask };
      shader.uniforms.racerBuilt = enabled;
      shader.fragmentShader = `uniform sampler2D racerBlocks;
        uniform float racerBuilt;
        ${shader.fragmentShader}`.replace('#include <alphamap_fragment>', `#include <alphamap_fragment>\n${shade(terrain)}`)
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          reflectedLight.directDiffuse *= 1. - mappedShade;
          reflectedLight.directSpecular *= 1. - mappedShade;`);
    };
    material.needsUpdate = true;
  }
  return {
    update(records, frame) {
      enabled.value = frame?.flight?.blocks?.length || frame?.terrain?.roads?.ground ? 1 : 0;
      if (!enabled.value) { visible.length = 0; return; }
      if (!mask) {
        mask = GE.makeWeather(1089, 1);
        mask.image = { width: size, height: size, data: new Uint8Array(size * size * 4) };
        mask.name = 'Racer / visible street and wall density';
      }
      let count = 0, dirty = false;
      for (const record of records.values()) {
        if (!record.used) continue;
        const { solid } = record.instances[0];
        if (record.role === 'elevation') { receive(solid.material[0], true); continue; }
        for (let i = 0; i < record.materials.length; i++) {
          const id = record.materials[i];
          if (id >= 6 && id <= 8 || id >= 12 && id <= 15 || id === 0 && record.role === 'atlas')
            receive(solid.material[i]);
        }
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
        data[i + 2] = Math.max(data[i + 2], bits >> 3);
        if (bits & 4) data[i + 3] = 255;
      }
      mask.needsUpdate = true;
    },
    dispose() {
      visible.length = 0;
      mask?.dispose();
    },
  };
}
