import { cross, dot, normalize } from './math.js';

// After the Z reflection the asphalt and paint quads use different diagonals.
// Entries select the start or end cross-section of the original strip.
const asphalt = [0, 0, 1, 0, 1, 1], paint = [0, 1, 1, 0, 0, 1];

export function unfoldDeck({ geometry, materials }, { points, length }) {
  if (!materials.includes(1) || !points?.length || points.some(p => !p.edge || !p.up)) return false;
  const { position, normal, uv } = geometry.attributes;
  // Put the unwrap cut in the air at the jump, not on the finish straight.
  const gap = points.findIndex(p => !p.road);
  const rows = points.map(({ x, y, z, edge, up, s, road, width }, i) => {
    const { left, right } = edge;
    const across = normalize([right.x - left.x, right.y - left.y, right.z - left.z]);
    return { x, y, z, across, up, along: cross(across, up), road, width, s: gap >= 0 && i > gap ? s - length : s };
  });
  rows.push({ ...rows[0], s: gap < 0 ? length : 0 });
  const offset = (i, p) => [position.getX(i) - p.x, position.getY(i) - p.y, -position.getZ(i) - p.z];
  function onRow(i, p) {
    const d = offset(i, p);
    return Math.abs(dot(d, p.along)) < .001 && Math.abs(dot(d, p.up)) < 1 && Math.abs(dot(d, p.across)) < p.width / 2 + .001;
  }

  function project(group, order) {
    if (!group) return;
    let k = group.start;
    // Grouping preserves station order. Match both ends so the two draws,
    // missing spans and the crossing at the toe all use the same chart.
    for (let i = 0; i < points.length && k < group.start + group.count; i++) {
      const a = rows[i], b = rows[i + 1];
      if (!a.road || !b.road) continue;
      while (k + 5 < group.start + group.count && onRow(k, a) && onRow(k + 2, b)) {
        // The vertical fascias share the paint material, not its top normal.
        if (order === asphalt || dot([normal.getX(k), normal.getY(k), -normal.getZ(k)], a.up) > .8) {
          for (let j = 0; j < 6; j++) {
            const row = rows[i + order[j]];
            uv.setXY(k + j, dot(offset(k + j, row), row.across), row.s);
            normal.setXYZ(k + j, row.up[0], row.up[1], -row.up[2]);
          }
        }
        k += 6;
      }
    }
  }
  project(geometry.groups[materials.indexOf(1)], asphalt);
  project(geometry.groups[materials.indexOf(0)], paint);
  return true;
}

export function shadeDeck(material, carSpace, pavement) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}/racer-deck`;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    shader.uniforms.racerCarSpace = carSpace;
    shader.vertexShader = `uniform mat4 racerCarSpace;
      varying vec3 underCar;
      ${shader.vertexShader}`.replace('#include <project_vertex>', `
        #include <project_vertex>
        underCar = (racerCarSpace * vec4(transformed * vec3(1., 1., -1.), 1.)).xyz;
      `);
    // The chassis blocks the lower-hemisphere bounce even when the sun is
    // behind the deck. Limit it in all three axes; don't shade a crossing.
    shader.fragmentShader = `varying vec3 underCar;\n${shader.fragmentShader}`.replace('#include <aomap_fragment>', `
      #include <aomap_fragment>
      float clearance = -underCar.y;
      float grounded = smoothstep(.28, .7, clearance) * (1. - smoothstep(1., 1.76, clearance));
      vec2 outsideBody = max(abs(underCar.xz) - vec2(.61, 1.52), vec2(0.));
      float deckLight = 1. - .56 * grounded * (1. - smoothstep(.0, .94, length(outsideBody)));
      reflectedLight.indirectDiffuse *= deckLight;
      reflectedLight.indirectSpecular *= deckLight;
    `);
    // Retain Outdoor's aggregate, cracks and normal response, with less
    // contrast from old repairs and a little polish in the travelled paths.
    if (pavement) shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `
      vec2 traffic = texture2D(outdoorWeather, vMapUv * vec2(.18, .021)).rg - .5;
      float path = abs(abs(vMapUv.x + .42 * traffic.x) - 1.06);
      float polish = (1. - smoothstep(.06, .52, path)) * (.72 + .52 * traffic.y)
        * (1. - smoothstep(.15, .52, fwidth(vMapUv.x)));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.72), .32) * (1. - .15 * polish);
      #include <color_fragment>
    `).replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      roughnessFactor -= .12 * polish;
    `);
  };
}
