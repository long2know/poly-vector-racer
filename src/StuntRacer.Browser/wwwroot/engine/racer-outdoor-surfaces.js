// Keep the engine's materials, lights and weather. A lawn-sized swatch alone
// cannot cover a flight region. These sampling bases turn in different
// directions and share the 65,536 m wrap used by Racer's geographic UVs.
const landCover = `
  vec2 p = vMapUv;
  vec4 ridge = texture2D(racerBands, mat2(3., 2., -2., 3.) * p / 65536.);
  vec4 field = texture2D(racerBands, mat2(12., -17., 17., 12.) * p / 32768. + .17 * ridge.bg);
  vec4 tuft = texture2D(racerBands, mat2(19., 7., -7., 19.) * p / 2048. + .18 * field.gr);
  float dry = smoothstep(.18, .82, .39 * ridge.g + .38 * field.r + .23 * tuft.g);
  vec3 meadow = mix(vec3(.17, .24, .22), vec3(.42, .43, .29), dry);
  float nearGround = 1. - smoothstep(.05, .74, length(fwidth(p)));
  vec2 blade = mat2(131., -91., 91., 131.) * p / 1024. + .21 * tuft.rb;
  vec3 grass = texture2D(map, blade).rgb * vec3(3.9, 3.74, 14.5);
  meadow *= mix(vec3(1.), clamp(grass, .38, 1.7), .53 * nearGround);
  float greenery = smoothstep(.025, .113, diffuseColor.g - .5 * (diffuseColor.r + diffuseColor.b));
  vec3 mineral = mix(vec3(.37, .41, .44), vec3(.74, .78, .83), smoothstep(.38, .81, diffuseColor.b));
  diffuseColor.rgb *= mix(mineral, meadow, greenery) * (.84 + .32 * field.b);
`;

const waterCover = `
  vec2 p = vMapUv;
  vec4 basin = texture2D(map, mat2(7., -9., 9., 7.) * p / 32768.);
  vec4 current = texture2D(map, mat2(11., 5., -5., 11.) * p / 2048. + .31 * basin.gb);
  vec2 flow = vNormalMapUv + .42 * current.rg + .57 * basin.br;
  float ripple = 1. - smoothstep(.14, 2.8, length(fwidth(p)));
  vec2 wind = texture2D(map, flow).rg - .5;
  diffuseColor.rgb *= 1. + .18 * (basin.g - .5) + .13 * (current.r - .5) + ripple * dot(wind, vec2(.09, .13));
  // Feed the same warped coordinate to Outdoor's roughness and Three's normal response.
  #define vNormalMapUv flow
`;

export function applyLandscape(material, weather, water) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}/racer-${water ? 'water' : 'land'}`;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    if (!water) {
      shader.uniforms.racerBands = { value: weather };
      shader.fragmentShader = `uniform sampler2D racerBands;\n${shader.fragmentShader}`;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${water ? waterCover : landCover}`);
    if (water) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      vec3 stillWater = normal;
      #include <normal_fragment_maps>
      #undef vNormalMapUv
      normal = normalize(mix(stillWater, normal, ripple));
      roughnessFactor = mix(.36, roughnessFactor, ripple);
    `);
  };
}

// Fog is applied after output conversion in Three. Meet its exact colour at
// the far plane instead of cutting the cloud panorama against a bright band.
export function joinHorizon(world) {
  const sky = world.getObjectByName('Outdoor sky')?.material;
  if (!sky || !world.fog) return;
  const compile = sky.onBeforeCompile;
  sky.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    shader.uniforms.racerHorizon = { value: world.fog.color };
    shader.fragmentShader = `uniform vec3 racerHorizon;\n${shader.fragmentShader}`.replace('#include <colorspace_fragment>', `
      #include <colorspace_fragment>
      vec3 haze = linearToOutputTexel(vec4(racerHorizon, 1.)).rgb;
      gl_FragColor.rgb = mix(haze, gl_FragColor.rgb, smoothstep(0., .16, normalize(bearing).y));
    `);
  };
  return () => world.fog.color.setHex(0xb6c5d4);
}

// The elevation shader projects metre UVs from XYZ. Reuse this buffer for
// shoreline coverage and signed relief, without adding a per-tile GPU upload.
export function shadeElevationTile(position, normal, color, uv, wetStart, wetEnd, spacing, water) {
  if (!spacing) {
    // A vertical LOD join is a sliver of ground, not a shaded cliff.
    for (let i = 0; i < position.length / 3; i++) {
      normal[3 * i] = normal[3 * i + 2] = 0;
      normal[3 * i + 1] = 1;
      uv[2 * i] = Number(i >= wetStart && i < wetEnd);
      uv[2 * i + 1] = 0;
    }
    return true;
  }
  // Accumulate normal, colour, sample count, water bit and height per
  // corner. The last two slots hold the filtered outputs.
  const stride = 11, sums = new Float32Array(33 * 33 * stride);
  const corner = i => (position[i] - position[i + 2] * 33) / spacing * stride;
  for (let i = 0; i < position.length; i += 3) {
    const x = position[i] / spacing, z = -position[i + 2] / spacing;
    if (!Number.isInteger(x) || !Number.isInteger(z) || x < 0 || x > 32 || z < 0 || z > 32) return false;
    const j = corner(i);
    for (let d = 0; d < 3; d++) {
      sums[j + d] += normal[i + d];
      sums[j + 3 + d] += color[i + d];
    }
    sums[j + 6]++;
    // Atlas marks dry corners on a wet facet with its brighter shelf
    // palette. Even at maximum tint, open sea and lake green stay below .32.
    if (i >= 3 * wetStart && i < 3 * wetEnd && color[i + 1] < .32) sums[j + 7] = 1;
    sums[j + 8] = position[i + 1];
  }
  for (let j = 0; j < sums.length; j += stride) {
    const count = sums[j + 6];
    if (!count) return false;
    const magnitude = Math.sqrt(sums[j] ** 2 + sums[j + 1] ** 2 + sums[j + 2] ** 2) || 1;
    for (let d = 0; d < 3; d++) {
      sums[j + d] /= magnitude;
      sums[j + 3 + d] /= count;
    }
    if (water) sums[j + 7] = Number(water[j / stride] !== 0);
  }
  for (let k = 0; k < 33 * 33; k++) {
    const j = k * stride;
    // Filter along, never across, a tile boundary: both copies of the edge
    // can evaluate the same stencil independently of streaming order.
    const x = k % 33 === 0 || k % 33 === 32 ? 0 : stride;
    const z = k < 33 || k >= 32 * 33 ? 0 : 33 * stride;
    const w = j + 7, h = j + 8;
    const coverage = .4 * sums[w] + .1 * (sums[w - x] + sums[w + x] + sums[w - z] + sums[w + z])
      + .05 * (sums[w - x - z] + sums[w + x - z] + sums[w - x + z] + sums[w + x + z]);
    // Even an isolated islet or pond stays on its side of the noisy contour.
    sums[j + 9] = sums[w] ? Math.max(.625, coverage) : Math.min(.375, coverage);
    sums[j + 10] = (4 * sums[h] - sums[h - x] - sums[h + x] - sums[h - z] - sums[h + z]) / spacing;
  }
  for (let i = 0; i < position.length; i += 3) {
    const j = corner(i);
    for (let d = 0; d < 3; d++) {
      normal[i + d] = sums[j + d];
      color[i + d] = sums[j + 3 + d];
    }
    uv[i / 3 * 2] = sums[j + 9];
    uv[i / 3 * 2 + 1] = sums[j + 10];
  }
  return true;
}

// Four upper-storey fabrics and a separate shop/lobby course. The channels
// are linear albedo and a glass mask, not opacity. Keep Outdoor's filtering.
export function facadeSheet(GE, anisotropy) {
  const map = GE.makeWeather(753, anisotropy), { width, height, data: wear } = map.image;
  const data = new Uint8Array(wear.length * 5);
  map.name = 'Racer / mapped elevations';
  map.image = { width, height: height * 5, data };
  for (let style = 0; style < 5; style++) for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const first = (row * width + col) * 32 * 4;
    const light = wear[first + 2] / 255, shade = wear[first + 3];
    const shadeLine = shade > 161 ? Math.round(10 + light * 13) : 32;
    const curtain = style === 1, ribbon = style === 2, brick = style === 3, shop = style === 4;
    const jamb = curtain ? 1 : shop ? 2 : ribbon ? (col % 2 ? 1 : 3) : brick ? 6 : 4;
    const sill = curtain ? 2 : shop ? 1 : ribbon ? 9 : brick ? 7 : 5;
    const lintel = curtain ? 30 : shop ? 24 : ribbon ? 26 : 28;
    const fascia = col < 3 ? [12, 44, 39] : col < 5 ? [78, 27, 17] : [22, 31, 43];
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const at = first + (y * width + x) * 4, i = style * wear.length + at;
      const grain = wear[at + 1] / 255, edge = Math.min(x, 31 - x);
      let r, g, b, glass = 0;
      if (edge >= jamb && y >= sill && y < lintel) {
        const sun = (.36 + .78 * light + .31 * y / 32 + .25 * grain) * (shop ? .48 : 1);
        r = 13 * sun; g = (curtain ? 48 : 31) * sun; b = (curtain ? 73 : 43) * sun;
        glass = 255;
        if (shop) {
          if (y === 20 && x > 6 && x < 25) { r = 218; g = 166; b = 94; }
          if ((y === 6 || y === 12) && col % 3) { r = 53; g = 37; b = 21; }
          if (col % 3 === 0 && (x === 11 || x === 20) && y < 12 && y > 5) r = g = b = 98;
        } else if (y >= shadeLine && !(curtain && col % 2)) {
          r = (y % 3 ? 91 : 51) * (.45 + light); g = r * .93; b = r * .77;
          glass = 92;
        } else if (light > .82 && !curtain) { r = 120; g = 87; b = 49; }
        if (edge === jamb || y === lintel - 1 || x === 15 || (curtain ? y === 8 : y === 19)) {
          r = 8; g = 13; b = 16; glass = 0;
        } else if (x === 16 || y === sill) { r = 57; g = 67; b = 71; glass = 0; }
      } else if (shop) {
        [r, g, b] = fascia;
        if (y === 31 || y === 24) r = g = b = 9;
        if (y === 30 || (y === 26 && edge > 3)) { r = 182; g = 155; b = 99; }
        if (y < 24) r = g = b = 17;
      } else if (brick) {
        const mortar = y % 3 === 0 || (x + (Math.floor(y / 3) % 2) * 4) % 8 === 0;
        r = 67 + 61 * grain; g = 22 + 18 * grain; b = 13 + 16 * grain;
        if (mortar) { g += 12; b += 13; }
        if (edge > 3 && (y === 6 || y === 28 || y === 29)) { r = 168; g = 142; b = 106; }
        if (edge > 3 && y === 5) { r = 39; g = 21; b = 14; }
      } else if (curtain) {
        r = 13; g = 24; b = 34;
        if (x === 0 && !(col % 2)) { r = 104; g = 117; b = 127; }
      } else {
        r = 99 + grain * 49; g = r * (ribbon ? .99 : .90); b = r * (ribbon ? .94 : .76);
        if (y === sill - 1 || x === 1 && !ribbon) r = g = b = 194;
        else if (y < 2 || x === 0 && !ribbon || y === lintel) r = g = b = 52;
      }
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = glass;
    }
  }
  map.needsUpdate = true;
  return map;
}
