// Each basis turns an integer number of times over the geographic 65,536 m
// wrap. Outdoor's four weather bands supply finer detail within each octave.
const terrain = `
  vec2 p = vMapUv;
  vec3 survey = inverseTransformDirection(normalize(vNormal), viewMatrix);
  float gradient = length(survey.xz);
  float crest = clamp(vElevation.y, -.5, .5);
  vec4 divide = texture2D(racerBands, mat2(3., 2., -2., 3.) * p / 65536.);
  vec4 fold = texture2D(racerBands, mat2(9., -14., 14., 9.) * p / 65536. + .095 * divide.bg);
  vec4 stand = texture2D(racerBands, mat2(14., 5., -5., 14.) * p / 16384. + .074 * fold.gr);
  vec4 grit = texture2D(racerBands, mat2(15., -11., 11., 15.) * p / 2048. + .097 * stand.gb);
  vec4 tuft = texture2D(racerBands, mat2(16., 9., -9., 16.) * p / 512. + .085 * grit.gr);

  // Preserve the native latitude/altitude biomes. Break up the treeline
  // with slope, drainage, outcrops and the smaller stand and scree scales.
  float green = smoothstep(.025, .109, diffuseColor.g - .5 * (diffuseColor.r + diffuseColor.b));
  float exposure = .23 * crest + .17 * dot(survey.xz, lightDirection.xz);
  float dry = dot(divide.gr, vec2(.18, .12)) + dot(fold.rg, vec2(.21, .13))
    + dot(stand.grb, vec3(.14, .09, .08)) + .05 * grit.r + exposure;
  float upland = smoothstep(180., 875., vElevation.z);
  float wood = 1. - smoothstep(.432, .647, dry + .105 * (grit.g - .5) - .067 * upland);
  float sunBleach = smoothstep(.43, .77, dry + .18 * (stand.a - .5));
  vec3 heath = mix(vec3(.056, .104, .048), vec3(.111, .117, .062), sunBleach);
  vec3 forest = mix(vec3(.019, .048, .034), vec3(.051, .087, .047), stand.g);
  vec3 floorColor = mix(heath, forest, wood);
  float soil = smoothstep(.61, .83, .68 * dry + .32 * stand.r + .19 * gradient);
  floorColor = mix(floorColor, vec3(.15, .104, .057), soil);
  floorColor *= mix(vec3(1.), diffuseColor.rgb * vec3(4.4, 2.95, 4.55), .35);
  floorColor *= .49 + dot(vec4(stand.ba, grit.gb), vec4(.33, .28, .26, .15));
  vec4 bedding = texture2D(racerBands, mat2(7., 12., -5., 17.) * p / 8192.
    + vec2(.00038, .00071) * vElevation.z + .083 * fold.gb);
  float rock = smoothstep(.31, .63, gradient + .40 * (1. - green)
    + .24 * crest + .31 * (stand.b - .5) + .17 * (grit.g - .5));
  float vein = smoothstep(.25, .71, dot(bedding.gba, vec3(.43, .30, .12)) + .15 * stand.b);
  vec3 shale = mix(vec3(.066, .077, .086), vec3(.172, .165, .149), vein);
  shale *= .62 + .24 * stand.a + .24 * grit.b + .28 * fold.a;
  float ice = smoothstep(.48, .76, diffuseColor.b + .28 * (fold.a - .5)
    + .25 * (stand.g - .5) - .24 * gradient);
  vec3 land = mix(mix(floorColor, shale, rock), vec3(.59, .68, .75) * (.85 + .30 * stand.g), ice);
  land *= 1. + .45 * crest + .37 * (tuft.g - .5);
  float footprint = length(fwidth(p));
  vec2 blade = mat2(131., -91., 91., 131.) * p / 1024. + .21 * tuft.rb;
  vec3 grass = texture2D(map, blade).rgb * vec3(3.9, 3.74, 14.5);
  land *= mix(vec3(1.), clamp(grass, .38, 1.7), .62 * (1. - smoothstep(.05, .83, footprint)));

  // The contour crosses triangles. The waterline and a narrow, broken
  // wash sit inside a wider shelf of wet stone and suspended sediment.
  float bank = vElevation.x + (.103 * (stand.b - .5) + .084 * (grit.g - .5) + .04 * (tuft.g - .5))
    * (1. - smoothstep(.18, .49, abs(vElevation.x - .5)));
  float edge = min(.17, .48 * fwidth(vElevation.x));
  float wet = smoothstep(.44 - edge, .56 + edge, bank);
  float shallows = 1. - smoothstep(.53, .98, bank);
  vec3 shingle = mix(vec3(.068, .059, .048), vec3(.26, .225, .156), .55 * grit.b + .45 * tuft.g);
  land = mix(land, shingle, smoothstep(.12, .43, bank));
  vec4 wind = texture2D(racerBands, mat2(8., -7., 18., 16.) * p / 2048.
    + .098 * fold.rg + vec2(.006, .012) * weatherTime);
  float inland = smoothstep(.245, .295, diffuseColor.g);
  vec3 deep = mix(vec3(.009, .053, .086), vec3(.019, .086, .09), inland);
  vec3 sea = mix(deep, vec3(.042, .181, .159), shallows);
  sea *= .68 + .24 * fold.b + .18 * stand.g + .22 * wind.g;
  float wash = (1. - smoothstep(.008, .047 + edge, abs(bank - .54))) * (.34 * wind.g + .43 * tuft.b);
  diffuseColor.rgb = mix(mix(land, sea, wet), vec3(.32, .39, .36), wash);
`;

const relief = `
  #include <normal_fragment_maps>
  // Derive sub-sample relief in metres; no vertex displacement or extra
  // geometry. A degenerate XZ projection on a vertical join gets no bump.
  float bump = 9. * stand.g + 3. * stand.b + .71 * grit.g + .15 * tuft.b + 3. * rock * vein;
  vec2 dx = dFdx(p), dy = dFdy(p);
  float area = dx.x * dy.y - dx.y * dy.x;
  vec2 slope = (dFdx(bump) * vec2(dy.y, -dy.x) + dFdy(bump) * vec2(-dx.y, dx.x))
    * sign(area) / max(1e-6, abs(area));
  slope *= inversesqrt(1. + 12. * dot(slope, slope));
  vec3 landNormal = normalize(survey + vec3(-slope.x, 0., slope.y) * (1. - .57 * ice));
  vec2 swell = .074 * (wind.gb - .5) + .036 * (grit.br - .5);
  vec3 seaNormal = mat3(viewMatrix) * vec3(swell.x, 1., swell.y)
    + (normal - nonPerturbedNormal) * (1. - smoothstep(.32, 4., footprint));
  normal = normalize(mix(mat3(viewMatrix) * landNormal, seaNormal, wet));
  roughnessFactor = mix(.94 - .19 * rock, .353 + .114 * (wind.g - .5) + .04 * shallows, wet);
`;

const reflection = `
  #include <lights_fragment_maps>
  if (wet > 0.) {
    vec3 reflected = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
    float bearing = atan(reflected.x, -reflected.z) - atan(lightDirection.x, -lightDirection.z);
    vec2 skyUv = vec2(.593 + .15915494 * bearing, .63661977 * asin(clamp(reflected.y, 0., 1.)));
    vec3 clouds = textureLod(racerSky, skyUv, 2.65 + 4. * roughnessFactor).rgb;
    radiance += wet * (clouds * (.69 + .88 * clouds) - vec3(.13, .16, .19));
  }
`;

export function applyElevation(material, weather, wave, sky) {
  material.normalMap = wave;
  material.normalScale.setScalar(1.8);
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}/racer-elevation`;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    shader.uniforms.racerBands = { value: weather };
    shader.uniforms.racerSky = { value: sky };
    shader.vertexShader = `varying vec3 vElevation;\n${shader.vertexShader}`.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vElevation = vec3(uv, position.y);
      vec3 meters = vec3(position.x, -position.z, 1.);
      vMapUv = (mapTransform * meters).xy;
      vNormalMapUv = (normalMapTransform * meters).xy;
    `).replace('#include <project_vertex>', `
      // Add exact tile offsets before the camera transform, so both copies
      // of a shared edge project identically after rebasing.
      vec4 mvPosition = viewMatrix * (modelMatrix * vec4(transformed, 1.));
      gl_Position = projectionMatrix * mvPosition;
    `);
    shader.fragmentShader = `varying vec3 vElevation;
      uniform sampler2D racerBands, racerSky;
      ${shader.fragmentShader}`.replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${terrain}`)
      .replace('#include <normal_fragment_maps>', relief)
      .replace('#include <lights_fragment_maps>', reflection);
  };
}
