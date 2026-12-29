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

// WFT1 and Atlas both submit 33x33 height fields as independent triangles.
// Average only *shading* at common dry corners. Water, seams, XYZ, winding,
// the original vertex buffer and all sampling/collision data stay untouched.
export function shadeElevationTile(position, normal, color, start, length, spacing) {
  const sums = new Float32Array(33 * 33 * 7);
  const end = (start + length) * 3, scale = 1 / spacing;
  for (let i = start * 3; i < end; i += 3) {
    const corner = (position[i] - position[i + 2] * 33) * scale;
    if (!Number.isInteger(corner) || corner < 0 || corner >= 33 * 33) return;
    const j = corner * 7;
    sums[j] += normal[i]; sums[j + 1] += normal[i + 1]; sums[j + 2] += normal[i + 2];
    sums[j + 3] += color[i]; sums[j + 4] += color[i + 1]; sums[j + 5] += color[i + 2];
    sums[j + 6]++;
  }
  for (let j = 0; j < sums.length; j += 7) {
    const count = sums[j + 6];
    if (count <= 1) continue;
    const magnitude = Math.sqrt(sums[j] ** 2 + sums[j + 1] ** 2 + sums[j + 2] ** 2) || 1;
    for (let d = 0; d < 3; d++) {
      sums[j + d] /= magnitude;
      sums[j + 3 + d] /= count;
    }
  }
  for (let i = start * 3; i < end; i += 3) {
    const j = (position[i] - position[i + 2] * 33) * scale * 7;
    for (let d = 0; d < 3; d++) {
      normal[i + d] = sums[j + d];
      color[i + d] = sums[j + 3 + d];
    }
  }
}

// Turn one Outdoor weather swatch into a mipmapped elevation sheet. The
// source building colour tints the walls; no extra glass meshes or draws.
export function facadeSheet(GE, anisotropy) {
  const map = GE.makeWeather(753, anisotropy), { width, height, data } = map.image;
  map.name = 'Racer / mapped window bays';
  const w = width / 8, h = height / 8;
  for (let row = 0; row < height; row += h) for (let col = 0; col < width; col += w) {
    const first = (row * width + col) * 4, shade = data[first + 2] / 255;
    const blind = data[first + 3] > 162 ? 7 + Math.round(shade * 12) : 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = first + (y * width + x) * 4;
      const u = Math.floor(32 * x / w), v = Math.floor(32 * y / h);
      const stucco = 126 + data[i + 1] * .15;
      let r = stucco, g = stucco, b = stucco * .96;
      if (u >= 3 && u < 29 && v >= 5 && v < 28) {
        const light = .52 + .62 * shade + .34 * v / 32;
        r = 11 * light; g = 28 * light; b = 44 * light;
        if (v >= 28 - blind) { r = v % 3 ? 95 : 57; g = r * .97; b = r * .86; }
        if (u === 3 || u === 15 || u === 28 || v === 27 || v === 21) { r = 12; g = 17; b = 20; }
        if (u === 16 || v === 5) { r = 76; g = 87; b = 92; }
      } else if (v === 4 || u === 1) r = g = b = 194;
      else if (v < 2 || u === 0) r = g = b = 68;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
  }
  map.needsUpdate = true;
  return map;
}
