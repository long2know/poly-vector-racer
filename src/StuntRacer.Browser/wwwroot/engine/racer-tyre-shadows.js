// Clip the receiver, not a floating quad. A triangle clipped by the four
// sides of a tread patch has at most seven vertices (five triangles).
const across = .38, along = .53, wheelBudget = 12 * 5 * 3;

function clip(input, count, output, axis, edge, sign) {
  if (count < 3) return 0;
  let a = input[count - 1], da = sign * (a[axis] - edge), n = 0;
  for (let i = 0; i < count; i++) {
    const b = input[i], db = sign * (b[axis] - edge);
    if (da * db < 0) output[n++].lerpVectors(a, b, da / (da - db));
    if (db >= 0) output[n++].copy(b);
    a = b;
    da = db;
  }
  return n;
}

export function createTyreShadows(GE) {
  const geometry = new GE.BufferGeometry();
  const buffer = () => new GE.Float32BufferAttribute(4 * wheelBudget * 3, 3).setUsage(GE.DynamicDrawUsage);
  const position = buffer(), tread = buffer();
  geometry.setAttribute('position', position);
  geometry.setAttribute('tread', tread);
  const material = new GE.MeshBasicMaterial({ color: 0x020307, transparent: true, depthWrite: false,
    toneMapped: false, side: GE.FrontSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  material.onBeforeCompile = shader => {
    shader.vertexShader = `attribute vec3 tread;
      varying vec3 tyrePatch;
      ${shader.vertexShader}`.replace('#include <logdepthbuf_vertex>', `
        #include <logdepthbuf_vertex>
        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          vFragDepth -= .0008;
        #endif
        tyrePatch = tread;
      `);
    shader.fragmentShader = `varying vec3 tyrePatch;\n${shader.fragmentShader}`.replace('#include <alphamap_fragment>', `
      vec2 d = max(abs(tyrePatch.xy) - vec2(.09, .045), vec2(0.));
      float core = 1. - smoothstep(0., 1., length(d * vec2(8.3, 5.3)));
      float skirt = 1. - smoothstep(0., 1., length(d * vec2(3.55, 2.14)));
      diffuseColor.a *= tyrePatch.z * (.56 * core + .41 * skirt);
    `);
  };
  const mesh = new GE.Mesh(geometry, material);
  mesh.name = 'Racer / tyre contact shadows';
  mesh.visible = mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  const polygon = () => Array.from({ length: 7 }, () => new GE.Vector3());
  const first = polygon(), second = polygon(), vertex = new GE.Vector3();
  const fromHub = new GE.Matrix4(), plane = new GE.Vector3();
  let count = 0, limit, center, strength;

  function emit(p) {
    vertex.copy(p).applyMatrix4(fromHub);
    position.setXYZ(count, vertex.x, vertex.y, -vertex.z);
    tread.setXYZ(count++, p.x, p.z - center, strength);
  }

  return {
    mesh,
    wheel(local, hub, deck, z, load) {
      // Restore the unspun, steered basis in the display's rebased coordinates.
      fromHub.copy(local).invert().setPosition(hub[12], hub[13], -hub[14]);
      plane.copy(deck);
      center = z;
      strength = Math.min(1, .78 + .44 * load) * Math.min(1, 10 * load);
      limit = count + wheelBudget;
    },
    face(points) {
      const [a, b, c] = points;
      if (count >= limit || Math.min(a.x, b.x, c.x) > across || Math.max(a.x, b.x, c.x) < -across ||
          Math.min(a.z, b.z, c.z) > center + along || Math.max(a.z, b.z, c.z) < center - along ||
          (b.z - a.z) * (c.x - a.x) <= (b.x - a.x) * (c.z - a.z)) return;
      let n = clip(points, 3, first, 'x', -across, 1);
      n = clip(first, n, second, 'x', across, -1);
      n = clip(second, n, first, 'z', center - along, 1);
      n = clip(first, n, second, 'z', center + along, -1);
      if (n < 3 || count + (n - 2) * 3 > limit) return;
      // Follow grade breaks, but never project onto a separate crossing deck.
      let nearest = Infinity;
      for (let i = 0; i < n; i++) {
        const p = second[i], gap = Math.abs(p.y - plane.x * p.x - plane.z * p.z - plane.y);
        if (gap > .115) return;
        nearest = Math.min(nearest, gap);
      }
      if (nearest > .002) return;
      for (let i = 2; i < n; i++) {
        emit(second[0]);
        emit(second[i]); // reverse the reflected winding
        emit(second[i - 1]);
      }
    },
    finish() {
      geometry.setDrawRange(0, count);
      mesh.visible = count > 0;
      if (count) for (const attribute of [position, tread]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * 3);
        attribute.needsUpdate = true;
      }
      count = 0;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
