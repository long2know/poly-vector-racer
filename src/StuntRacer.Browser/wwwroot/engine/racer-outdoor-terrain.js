// Natural Earth provides broad colour evidence, not the shape of the
// forest. Follow catchments, crests and aspect down to individual stands.
const flightCover = `
  float cover = vElevation.w;
  float growth = smoothstep(.36, .71, cover);
  float arid = 1. - smoothstep(.26, .48, cover);
  vec4 sprays = texture2D(racerBands, mat2(11., -7., 7., 11.) * p / 4096.
    + .34 * divide.gr + .19 * fold.ba + .13 * stand.rg + .018 * grit.gr);
  float grove = smoothstep(.32, .62, .18 + .43 * growth - .62 * exposure
    + dot(divide.rg - .5, vec2(.25, .18)) + dot(fold.rg - .5, vec2(.29, .22))
    + dot(stand.rg - .5, vec2(.54, .34)) + dot(sprays.rg - .5, vec2(.27, .17)));
  float timber = growth * grove * (1. - smoothstep(.42, .84, gradient)) * green;
  // Near trees have actual contact shade. Let it show through, then
  // filter the smallest sprays again when they become sub-pixel.
  timber *= .54 + .46 * smoothstep(.5, 4.8, footprint);
  float dapple = dot(vec4(stand.ba, grit.rg) - .5, vec4(.43, .33, .35, .25)) * (.49 + .51 * detail);
  float fronds = smoothstep(.21, .76, .5 + .72 * dapple + dot(sprays.gb - .5, vec2(.46, .68)));
  fronds = mix(.5, fronds, .34 + .66 * detail);
  vec3 firs = mix(vec3(.012, .029, .015), vec3(.043, .091, .037), fronds);
  firs *= .71 + .52 * fold.g + .16 * stand.r;
  vec3 glade = mix(vec3(.051, .093, .027), vec3(.155, .152, .043), sunBleach);
  floorColor = mix(floorColor, glade, .86 * growth);
  floorColor = mix(floorColor, firs, timber) * (1. + (.20 + .52 * timber) * dapple);
  // Elevation bands break into weathered benches. Filter the narrow seams
  // out in long views instead of flickering distant parallel lines.
  float beds = .093 * vElevation.z + 2.1 * fold.b + .71 * stand.a;
  float strata = .5 + .5 * cos(beds) * (1. - smoothstep(.21, 2.8, fwidth(beds)));
  vec3 sand = mix(vec3(.228, .132, .061), vec3(.44, .312, .167), .7 * divide.g + .3 * fold.r);
  vec3 sandstone = mix(vec3(.196, .077, .037), vec3(.398, .218, .118), .6 * vein + .4 * strata);
  floorColor = mix(floorColor, sand * (1. + .24 * dapple), arid);
  shale = mix(shale, sandstone * (1. + .43 * dapple), arid);
`;

// Each basis turns an integer number of times over the geographic 65,536 m
// wrap. Outdoor's four weather bands supply finer detail within each octave.
const terrain = flight => `
  vec2 p = vMapUv;
  vec3 survey = inverseTransformDirection(normalize(vNormal), viewMatrix);
  float gradient = length(survey.xz);
  float crest = clamp(vElevation.y, -.5, .5);
  float footprint = length(fwidth(p));
  float detail = 1. - smoothstep(.8, 14., footprint);
  vec4 divide = texture2D(racerBands, mat2(3., 2., -2., 3.) * p / 65536.);
  vec4 fold = texture2D(racerBands, mat2(9., -14., 14., 9.) * p / 65536. + .095 * divide.bg);
  vec4 stand = texture2D(racerBands, mat2(14., 5., -5., 14.) * p / 16384. + .074 * fold.gr);
  vec4 grit = texture2D(racerBands, mat2(15., -11., 11., 15.) * p / 2048. + .097 * stand.gb);
  vec4 tuft = texture2D(racerBands, mat2(16., 9., -9., 16.) * p / 512. + .085 * grit.gr);

  // Let the surveyed folds, aspect and drainage read at altitude. A canopy
  // smaller than a pixel should not colour a mountainside like a clearing.
  float green = smoothstep(.025, .109, diffuseColor.g - .5 * (diffuseColor.r + diffuseColor.b));
  float exposure = .23 * crest + .24 * dot(survey.xz, lightDirection.xz);
  float dry = .50 + exposure + dot(divide.rg - .5, vec2(.18, .14))
    + dot(fold.rg - .5, vec2(.16, .09)) + (.06 + .10 * detail) * (stand.r - .5)
    + detail * (.085 * (stand.g - .5) + .042 * (grit.g - .5));
  float upland = smoothstep(180., 875., vElevation.z);
  float wood = 1. - smoothstep(.38, .71, dry - .064 * upland);
  float sunBleach = smoothstep(.43, .78, dry + .08 * (stand.a - .5));
  vec3 heath = mix(vec3(.054, .104, .054), vec3(.117, .123, .067), sunBleach);
  vec3 forest = mix(vec3(.019, .049, .039), vec3(.042, .082, .053), .64 * fold.g + .36 * stand.g);
  vec3 floorColor = mix(heath, forest, wood);
  float soil = smoothstep(.655, .91, dry + .08 * (stand.r - .5) + .16 * gradient);
  floorColor = mix(floorColor, vec3(.137, .105, .068), soil);
  floorColor *= mix(vec3(1.), diffuseColor.rgb * vec3(4.4, 2.95, 4.55), .35);
  floorColor *= 1. + (.34 + .66 * detail) * dot(vec4(stand.ba, grit.gb) - .5, vec4(.22, .19, .21, .15));
  vec4 bedding = texture2D(racerBands, mat2(7., 12., -5., 17.) * p / 8192.
    + vec2(.00038, .00071) * vElevation.z + .083 * fold.gb);
  float rock = smoothstep(.30, .66, gradient + .38 * (1. - green)
    + .22 * crest + (.13 + .11 * detail) * (stand.b - .5) + .11 * (grit.g - .5));
  float vein = smoothstep(.23, .76, dot(bedding.rgb, vec3(.33, .38, .18)) + .11 * stand.b);
  vec3 shale = mix(vec3(.073, .085, .092), vec3(.164, .158, .147), vein);
  shale *= 1. + .19 * (fold.a - .5) + detail * (.21 * (stand.a - .5) + .19 * (grit.b - .5));
  ${flight ? flightCover : ''}
  float ice = smoothstep(.48, .76, diffuseColor.b + .28 * (fold.a - .5)
    + .25 * (stand.g - .5) - .24 * gradient);
  vec3 land = mix(mix(floorColor, shale, rock), vec3(.59, .68, .75) * (.85 + .30 * stand.g), ice);
  land *= 1. + .43 * crest + .29 * detail * (tuft.g - .5);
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
  #ifdef RACER_FLIGHT_COVER
    bump += timber * (3.8 * fronds + 6. * grove) * (1. - ice);
  #endif
  vec2 dx = dFdx(p), dy = dFdy(p);
  float area = dx.x * dy.y - dx.y * dy.x;
  vec2 slope = (dFdx(bump) * vec2(dy.y, -dy.x) + dFdy(bump) * vec2(-dx.y, dx.x))
    * sign(area) / max(1e-6, abs(area));
  slope *= (.28 + .72 * detail) * inversesqrt(1. + 12. * dot(slope, slope));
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

export function applyElevation(material, weather, wave, sky, flight) {
  material.normalMap = wave;
  material.normalScale.setScalar(1.8);
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}/racer-elevation${flight ? '/land-cover' : ''}`;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    shader.uniforms.racerBands = { value: weather };
    shader.uniforms.racerSky = { value: sky };
    shader.vertexShader = `varying vec4 vElevation;\n${flight ? 'attribute float landCover;' : ''}\n${shader.vertexShader}`.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vElevation = vec4(uv, position.y, ${flight ? 'landCover' : '0.'});
      vec3 meters = vec3(position.x, -position.z, 1.);
      vMapUv = (mapTransform * meters).xy;
      vNormalMapUv = (normalMapTransform * meters).xy;
    `).replace('#include <project_vertex>', `
      // Add exact tile offsets before the camera transform, so both copies
      // of a shared edge project identically after rebasing.
      vec4 mvPosition = viewMatrix * (modelMatrix * vec4(transformed, 1.));
      gl_Position = projectionMatrix * mvPosition;
    `);
    shader.fragmentShader = `varying vec4 vElevation;
      ${flight ? '#define RACER_FLIGHT_COVER' : ''}
      uniform sampler2D racerBands, racerSky;
      ${shader.fragmentShader}`.replace('#include <map_fragment>', '')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${terrain(flight)}`)
      .replace('#include <normal_fragment_maps>', relief)
      .replace('#include <lights_fragment_maps>', reflection);
    if (flight) shader.fragmentShader = shader.fragmentShader.replace('#include <alphamap_fragment>', `
      // The shared frontage pass paints the yards here. Retain more of
      // the underlying sward along low banks and through open blocks.
      vec3 beforeYards = diffuseColor.rgb;
      #include <alphamap_fragment>
      float lowBank = max(smoothstep(.01, .18, bank), 1. - smoothstep(8., 58., vElevation.z));
      float garden = smoothstep(.28, .69, dot(stand.rg, vec2(.52, .32)) + .16 * sprays.r);
      float lawn = growth * (1. - wet) * (.09 + .13 * garden + lowBank * (.26 + .42 * garden));
      diffuseColor.rgb = mix(diffuseColor.rgb, beforeYards, lawn);
    `);
  };
}

// Use each surveyed strip's signed width and accumulated length. Filter
// road paint in screen space; keep the Outdoor asphalt in geographic metres.
export function applyFlightLanes(material, grade) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}/flight-lanes/${grade}`;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    shader.vertexShader = `varying vec2 flightLane;\n${shader.vertexShader}`.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      flightLane = uv;
      vec3 pavementMeters = vec3(position.x, -position.z, 1.);
      #ifdef USE_MAP
        vMapUv = (mapTransform * pavementMeters).xy;
      #endif
      #ifdef USE_NORMALMAP
        vNormalMapUv = (normalMapTransform * pavementMeters).xy;
      #endif
    `);
    shader.fragmentShader = `varying vec2 flightLane;\n${shader.fragmentShader}`.replace('#include <color_fragment>', `
      #include <color_fragment>
      float laneEdge = abs(flightLane.x);
      vec2 lanePixel = max(fwidth(flightLane), vec2(.002));
      float laneFade = 1. - smoothstep(.27, .94, lanePixel.x);
      float laneCurb = smoothstep(${grade === 2 ? '.73' : '.85'} - .4 * lanePixel.x,
        ${grade === 2 ? '.78' : '.89'} + .4 * lanePixel.x, laneEdge);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.246, .233, .209), laneCurb * laneFade * .77);
      ${grade === 2 ? '' : `
      float laneStripe = .023 + .54 * lanePixel.x;
      float laneMark = abs(fract(flightLane.y / 14.) - .5);
      float laneDash = 1. - smoothstep(.15, .22 + lanePixel.y / 14., laneMark);
      float laneMedian = 1. - smoothstep(.008, laneStripe, laneEdge);
      float laneBorder = 1. - smoothstep(.008, laneStripe, abs(laneEdge - .79));
      float laneWhite = ${grade === 0 ? 'max(laneBorder, laneDash * (1. - smoothstep(.008, laneStripe, abs(laneEdge - .40))))' : 'laneBorder'};
      float lanePaint = laneFade * min(1., .042 / laneStripe);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.73, .71, .61), laneWhite * lanePaint);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.85, .53, .12), laneMedian * lanePaint * ${grade === 0 ? '1.' : 'laneDash'});
      `}
    `);
  };
}
