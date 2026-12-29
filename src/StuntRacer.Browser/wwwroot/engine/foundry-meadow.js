import { clamp, random } from './math.js';

// Keep a deterministic, spatially mixed prefix of each stand as it recedes.
// Only the instance count changes in play, never the buffers or the roots.
export function buildMeadows(GE, art, land, plots, bough, clear) {
  const rng = random(2174), order = random(399), cells = new Map(), stands = [];
  const { height } = land;
  function field(wheat) {
    // Viewed from the viaduct the short Campagna fans are enough. Keep
    // their upward canopy normals on both faces, including in backlight.
    const { geometry, map } = GE.sward(false, wheat);
    const front = Array.from(geometry.index.array);
    geometry.setIndex([...front, ...front.reverse()]);
    map.anisotropy = art.high ? 4 : 2;
    art.maps.push(map);
    const name = wheat ? 'standing grain' : 'verge grasses';
    const material = art.finish(name, { map, roughness: .95, vertexColors: true,
      alphaTest: .25, alphaToCoverage: true });
    material.userData.noShadow = true;
    return { name, geometry, material, range: wheat ? 192 : 116 };
  }
  const oats = field(true), grass = field(false);
  const brush = { name: 'hedgerows', geometry: bough, material: art.assets.leaves, range: 253 };
  function plant(kind, x, z, w, h, r, g, b) {
    const key = `${kind.name}/${Math.floor(x / 64)}/${Math.floor(z / 64)}`;
    if (!cells.has(key)) cells.set(key, { kind, plants: [] });
    cells.get(key).plants.push({ x, z, w, h, r, g, b, yaw: order() * 2 * Math.PI, rank: order() });
  }

  for (const [cx, cz, w, d, ripeness] of plots) {
    const pitch = 1.52 + .66 * (1 - ripeness);
    for (let i = 0; i < 2 * (w - 1) / pitch; i++) {
      // Tractor lanes between windrows, with uncut heads along the fence.
      for (let t = 1; t < 2 * d - 1; t += 1.22 + .59 * rng()) {
        if (i % 13 === 8 && t > 3 && t < 2 * d - 3) continue;
        const x = cx - w + 1 + pitch * (i + .55 * rng()), z = cz - d + t;
        const sun = .88 + .13 * Math.sin(.28 * x + .14 * z) + .19 * rng();
        plant(oats, x, z, 1.62 + .47 * rng(), .64 + .32 * ripeness + .16 * rng(),
          (.73 + .32 * ripeness) * sun, 1.26 * sun, 1.87 * sun);
      }
    }
  }

  function thicket(x, z, radius, height) {
    if (!clear(x, z)) return;
    const dry = rng(), count = Math.ceil(radius * radius * 2.1);
    for (let i = 0; i < count; i++) {
      const a = rng() * 2 * Math.PI, t = Math.sqrt(rng());
      const u = x + Math.cos(a) * t * radius, v = z + Math.sin(a) * t * radius * .76;
      if (!clear(u, v)) continue;
      const size = .64 + .75 * rng();
      if (height && t < .68 && i % 2 === 0) {
        plant(brush, u, v, size * 1.78, height * size * (1.1 - .64 * t),
          .82 + .89 * dry, 1.17 - .17 * dry, 1.24 - .49 * dry);
      } else {
        plant(grass, u, v, size * 1.39, size * (.92 + rng()),
          .73 + .82 * dry, 1.07 - .12 * dry, 1.09 - .36 * dry);
      }
    }
    if (height) land.shade(x, z, radius);
  }

  // Follow the drains and boundaries instead of scattering uniformly over
  // the pasture. Leave the lanes, yards and bridge run-out open.
  for (let i = 1; i < land.lane.length; i += 3) {
    const [x, z] = land.lane[i], [u, v] = land.lane[i - 1];
    const d = (rng() > .46 ? 1 : -1) * (4 + 2 * rng()) / Math.max(.01, Math.hypot(x - u, z - v));
    thicket(x + d * (v - z), z + d * (x - u), 2.8 + 2.5 * rng(), rng() < .5 ? 1.2 + 1.6 * rng() : 0);
  }
  for (const [x, z, w, d] of plots) for (const side of [-1, 1]) {
    for (let t = -d; t < d; t += 5 + 5 * rng())
      thicket(x + side * (w + 2.7), z + t, 3.1, rng() < .37 ? 1.7 : 0);
    for (let t = -w; t < w; t += 7 + 6 * rng())
      thicket(x + t, z + side * (d + 2.5), 3.4, rng() < .28 ? 1.8 : 0);
  }
  for (const [x, z, dx, dz] of [
    [-39, -107, .3, -5], [-41, -139, 4.1, -2], [-10, -166, 4.3, 1.8], [-74, -137, -3.1, -4],
    [-98, -146, -4, 2.3], [-129, -171, 4.6, -.6], [-66, -215, -3, -3.3], [33, -131, -3, -3.9],
    [-75, 19, -3, -.5], [-47, 19, 1.1, 4.7], [68, 182, 4.7, .61], [18, 161, -4.6, -.28],
    [41, 124, -3, -2.4], [78, 92, -1.4, 5.2], [42, -15, -1.6, 4.9], [-25, 203, 4.8, -.27],
  ]) for (let i = 0; i < 7; i++)
    thicket(x + i * dx, z + i * dz + rng() * 3, 3.7 + rng() * 1.7, rng() < .7 ? 1.6 + rng() * 2 : 0);
  for (const [x, z] of land.understory) thicket(x, z, 3.1 + 2.8 * rng(), rng() < .53 ? 2.1 : 0);

  const matrix = new GE.Matrix4(), scale = new GE.Vector3(), tint = new GE.Color();
  for (const { kind, plants } of cells.values()) {
    const mesh = new GE.InstancedMesh(kind.geometry, kind.material, plants.length);
    mesh.name = `Foundry / ${kind.name}`;
    mesh.castShadow = kind === brush;
    mesh.receiveShadow = true;
    plants.sort((a, b) => a.rank - b.rank);
    for (const [i, { x, z, w, h, r, g, b, yaw }] of plants.entries()) {
      const y = height(x, z);
      matrix.makeRotationY(yaw).scale(scale.set(w, h, w)).setPosition(x, y + (kind === brush ? .31 * h : 0), z);
      // Fit the footprint to the slope without inclining the stalks.
      const dx = height(x + .5, z) - height(x - .5, z), dz = height(x, z + .5) - height(x, z - .5);
      const m = matrix.elements;
      m[1] = dx * m[0] + dz * m[2];
      m[9] = dx * m[8] + dz * m[10];
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, tint.setRGB(r, g, b));
    }
    mesh.computeBoundingSphere();
    stands.push({ mesh, count: mesh.count, range: kind.range });
    art.root.add(mesh);
  }
  cells.clear();

  return (eye, high) => {
    if (!eye) return;
    for (const { mesh, count, range } of stands) {
      const { center, radius } = mesh.boundingSphere;
      const d = Math.max(0, center.distanceTo(eye.position) - radius);
      const fraction = clamp(1.6 * (1 - d / (high ? range : .76 * range)), 0, 1);
      mesh.count = Math.round(count * fraction * (high ? 1 : .68));
      mesh.visible = mesh.count > 0;
    }
  };
}
