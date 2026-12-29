// The mapped meshes emit one horizontal roof fan followed by pairs of wall
// triangles. Keep the surveyed outline; all relief below is material detail.
const lowRise = [0, 2, 3, 3], tower = [2, 1, 0, 1];
const roofs = [
  [.28, .29, .29], [.92, .90, .81], [.67, .65, .57], [.40, .46, .51],
  [1.22, 1.19, 1.09], [.66, .55, .44], [.32, .37, .36], [.86, .51, .34],
];

export function wallCourse(top, base) {
  const height = Math.max(.1, top - base);
  const seed = Math.abs(Math.round(top * 10));
  return { style: (height > 25 ? tower : lowRise)[seed % 4],
    phase: (seed % 8) / 8, floors: Math.max(1, Math.round(height / 3.5)) / height };
}

export function roofCourse(p, a, stride) {
  const b = a + stride, c = b + stride;
  const edge = (i, j) => [p[j] - p[i], p[j + 2] - p[i + 2]];
  const length = ([x, z]) => x * x + z * z;
  const [dx, dz] = [edge(a, b), edge(b, c), edge(c, a)].sort((u, v) => length(u) - length(v))[1];
  const span = Math.hypot(dx, dz) || 1;
  const type = Math.abs(Math.round(p[a]) * 127 + Math.round(p[a + 2]) * 237 + Math.round(p[a + 1] * 10)) % 8;
  return { u: dx / span, v: dz / span, type, tint: roofs[type] };
}

const cladding = `
  // Upper floors wrap in their own sheet. Keep gradients continuous at
  // repeats so the sampler doesn't select the coarsest mip on every seam.
  float floorAt = elevation.y;
  bool lobby = floorAt < 1.;
  vec2 panel = vec2(vMapUv.x, (floorAt + (lobby ? 0. : elevation.x)) / 8.);
  vec2 delta = panel * vec2(1., .2);
  float course = lobby ? 4. : elevation.x;
  vec2 atlas = vec2(panel.x, .2 * (course + clamp(fract(panel.y), .002, .998)));
  vec4 pane = textureGrad(map, atlas, dFdx(delta), dFdy(delta));
  float glass = pane.a;
  vec3 finish = pane.rgb;
  float facing = 1. - abs(dot(normalize(vViewPosition), normalize(vNormal)));
  finish += glass * vec3(.11, .16, .22) * facing * facing;
  // Contact, plinth, cornice and the dark reveal below the coping.
  finish *= mix(.61, 1., smoothstep(0., 2., floorAt));
  if (floorAt < .095) finish = vec3(.095, .087, .081);
  if (elevation.z < .68) finish = elevation.z < .21 ? vec3(.62) : vec3(.058, .069, .078);
  diffuseColor.rgb *= finish;
`;

const roofing = `
  vec2 metre = elevation.xy;
  float finish = floor(elevation.z + .5);
  bool folded = finish == 3. || finish == 7.;
  bool gravel = finish == 2. || finish == 6.;
  vec2 course = metre / (folded ? vec2(9., .67) : vec2(7.2, 1.85));
  vec2 seam = abs(fract(course) - .5);
  vec2 px = max(vec2(.002), fwidth(course));
  vec2 joint = (1. - smoothstep(vec2(.004), px + .018, seam)) * (1. - smoothstep(.2, .84, px));
  vec3 age = texture2D(strata, metre / vec2(86., 57.)).rgb - .5;
  float lap = gravel ? 0. : folded ? .33 * joint.y : .19 * max(joint.x, joint.y);
  diffuseColor.rgb *= 1. - lap + dot(age, gravel ? vec3(.13, .17, .32) : vec3(.17, .10, .07));
`;

export function applyBuildingFinish(material, roof) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}/mapped-${roof ? 'roof' : 'wall'}`;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    shader.vertexShader = `attribute vec3 courseData;\nvarying vec3 elevation;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n elevation = courseData;');
    shader.fragmentShader = `varying vec3 elevation;\n${shader.fragmentShader}`;
    if (roof) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>\n${roofing}`);
    else shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', cladding)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(.018, .23, glass);
        roughnessFactor = mix(.82, .26, glass);`);
  };
}
