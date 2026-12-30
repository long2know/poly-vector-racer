import { surfaceFinish } from './graphics.js';
import { lerp3 } from './math.js';
import { sample, sides, tau, VehiclePart } from './racer-vehicle-mesh.js';
import { buildFlightIslands } from './racer-flight-islands.js';
import { buildOriginalFlight } from './racer-flight-original.js';
import { createFlightWoodland } from './racer-flight-woodland.js';

export function buildRangeTarget(GE, finishes, kind, lit) {
  const b = new VehiclePart(GE, finishes), ivory = 0xf3f3dd, graphite = 0x334854;
  const color = lit ? 0x68ff67 : kind === 'drone' ? 0x44faf5 : 0xffac29;
  const ring = (x, y, radius, thickness, finish, tint) =>
    b.tube(finish, tint, sample(36, t => [x + radius * Math.cos(t * tau), y, radius * Math.sin(t * tau)]), thickness, 8);
  if (kind === 'glider') {
    const nose = [0, 1, 10], tail = [0, -1, -11];
    for (const side of sides) {
      const tip = [side * 12, 0, -3];
      const sail = (u, v) => {
        const p = lerp3(lerp3(nose, tail, v), tip, u);
        p[1] += (1 - u) * 3.2 * Math.sin(Math.PI * v) + Math.sin(Math.PI * u) * .6;
        return p;
      };
      b.sheet('lights', color, 16, 16, sail, { flip: side < 0, shade: (u, v) =>
        (.58 + .42 * Math.sin(Math.PI * v)) * (u === .75 || u === .25 ? .48 : 1) });
      b.sheet('skin', ivory, 2, 16, (u, v) => {
        const p = sail(.49 + u * .057, v);
        p[1] += .036;
        return p;
      });
      b.tube('metal', ivory, [nose, tip, tail], .36, 10);
      b.tube('metal', graphite, [nose, [0, -2.8, 0], tip], .22);
      b.tube('lights', color, [tip, [0, -2.8, 0], tail], .15);
    }
    b.tube('metal', graphite, sample(16, t => [0, .95 - 2 * t + 3.22 * Math.sin(Math.PI * t), 10 - 21 * t]), .53);
  } else if (kind === 'drone') {
    b.pad('skin', graphite, [0, 0, 0], [9, 5, 15], .54);
    b.pad('lights', color, [0, 2.25, 1], [5, 1.5, 11]);
    b.pad('metal', 0x213646, [0, .51, 5.96], [5.45, 2.92, 3.78], .67);
    for (const x of [-10, 10]) {
      for (const z of [-3, 3]) b.tube('skin', ivory, [[0, 0, z * 1.7], [x, 0, z]], .38);
      ring(x, 0, 4, .62, 'metal', graphite);
      ring(x, .5, 4.06, .3, 'lights', color);
      ring(x, -.5, 4.06, .3, 'lights', color);
      b.tube('skin', ivory, [[x, -.83, 0], [x, .83, 0]], .78, 16);
      for (let i = 0; i < 6; i++) b.sheet('metal', ivory, 4, 2, (u, v) => {
        const t = i * tau / 6 + .2 * (v + u), r = .57 + 3 * u;
        return [x + r * Math.cos(t), .28 * (v - .5), r * Math.sin(t)];
      });
    }
  } else {
    b.tube('metal', graphite, [[0, 0, 0], [0, 1.25, 0]], 23, 32);
    ring(0, 1.5, 21, 1.15, 'lights', color);
    ring(0, 1.6, 15, .58, 'lights', color);
    for (let i = 0; i < 8; i++) {
      const at = (a, y, r) => [r * Math.cos(a * tau / 8), y, r * Math.sin(a * tau / 8)];
      b.tube('metal', ivory, [at(i, 1, 8), at(i, 16, 4), at(i + 1, 1, 8)], .37);
      b.tube('metal', graphite, [at(i, 16, 7), at(i, 25.5, 7)], .27);
    }
    b.tube('lights', color, [[0, 17, 0], [0, 25, 0]], 6.5, 32);
    for (const y of [16, 25]) ring(0, y, 7.45, .95, 'skin', ivory);
  }
  return b.build(`Flight / ${kind}${lit ? ' tagged' : ''}`, false);
}

const digits = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgecd', 'abc', 'abcdefg', 'abcdfg'];
const segments = { a: [0, 1], b: [.5, .5], c: [.5, -.5], d: [0, -1], e: [-.5, -.5], f: [-.5, .5], g: [0, 0] };

function paintApproach({ width, length, heading }, mark, stencil) {
  for (const end of sides) {
    const course = ((Math.round(heading * 18 / Math.PI) + (end === 1 ? 18 : 0)) % 36 + 36) % 36 || 36;
    const number = String(course).padStart(2, '0'), size = Math.min(width / 9, length / 50);
    if (stencil) stencil(number, end);
    else for (const [i, digit] of [...number].entries()) for (const key of digits[digit]) {
      const [x, z] = segments[key];
      mark(-end * size * ((i - .5) * 1.58 + x), end * (length / 2 - Math.min(171, length * .27) - z * size),
        size * (x ? .2 : 1.2), size * (x ? 1.18 : .22));
    }
    if (length >= 800) for (const side of sides) for (const dz of [240, 302, 314])
      mark(side * width * .26, end * (length / 2 - dz), size * .44, dz === 240 ? 31 : 5);
  }
}

function dressStrip(GE, m, surface, authored) {
  const batch = new GE.DressingBatch(), group = new GE.Group();
  const { width, length, heading } = surface, edge = width / 2;
  const box = (mat, x, y, z, w, h, d) => batch.box(mat, [x, y, -z], [w, h, d], 0, 0, [w, d]);
  const mark = (x, z, w, d) => box(m.paint, x, .084, z, w, .012, d);
  paintApproach(surface, mark);
  for (const end of sides) {
    for (const side of sides) {
      for (const n of [.26, .48, .7, .92])
        box(end === 1 ? m.red : m.green, side * edge * n, .177, end * (length / 2 - .36), .82, .24, .5);
    }
  }
  for (const side of sides) for (let z = -length / 2 + 54; z < length / 2; z += Math.max(65, length / 90)) {
    box(m.steel, side * (edge + 1.3), .216, z, .32, .432, .32);
    box(m.lamp, side * (edge + 1.3), .52, z, .42, .22, .42);
  }
  if (authored) {
    // The island replacement owns the strip too. Keep the native paved
    // footprint and .045 m top; a taxiway links the five hangar aprons.
    box(m.asphalt, 0, .025, 0, width, .04, length);
    for (const side of sides) {
      mark((edge - 2) * side, 0, .65, length);
      for (let x = -3; x <= 3; x++) mark(7 * x, side * (length / 2 - 90), 3.3, 52);
    }
    for (let z = -length / 2 + 25; z < length / 2; z += 60) mark(0, z, 1.3, 30);
    const taxi = edge + 49;
    box(m.asphalt, taxi, .012, 0, 23, .02, length - 172);
    box(m.line, taxi, .043, 0, .76, .008, length - 180);
    for (const z of [-length / 2 + 99, 0, length / 2 - 99]) {
      box(m.asphalt, edge + 26, .016, z, 52, .02, 25);
      box(m.line, edge + 24, .049, z, 48, .008, .76);
    }
    box(m.concrete, edge + 87, .009, -length / 2 + 440, 54, .019, 595);
    for (let i = 0; i < 5; i++) {
      const z = -length / 2 + 200 + i * 120;
      box(m.concrete, edge + 160, 12, z, 60, 24, 85);
      box(m.frame, edge + 160, 25, z, 66, 2, 91);
      box(m.line, edge + 160, 26.08, z + 29, 66, .18, 2.1);
      box(m.line, edge + 160, 26.08, z - 29, 66, .18, 2.1);
      box(m.concrete, edge + 101, .01, z, 58, .032, 81);
      box(m.steel, edge + 129.9, 10, z, .47, 20, 74);
      for (let d = -36; d <= 36; d += 6) {
        box(m.frame, edge + 129.58, 10.05, z + d, .31, 20, .2);
        if (d < 36) box(m.window, edge + 129.55, 14.56, z + d + 3, .34, 3.83, 5.72);
      }
      box(m.concrete, edge + 105, 22, -200, 16, 44, 16);
      box(m.window, edge + 105, 47, -200, 28, 10, 28);
      for (const x of [151, 169]) {
        box(m.steel, edge + x, 26.45, z, 6.1, 1, 5.8);
        box(m.frame, edge + x, 27.06, z, 4.6, .32, 4.2);
      }
      for (const sign of sides) {
        box(m.lamp, edge + 129, 21, z + sign * 31, 1.5, .65, 2.7);
        box(m.red, edge + 128, 1.21, z + sign * 39, .7, 2.4, .7);
      }
    }
    for (const h of [42, 52]) box(m.frame, edge + 105, h, -200, 32, 1.3, 32);
    for (let i = -14; i <= 14; i += 4) for (const s of sides) {
      box(m.steel, edge + 105 + 14.2 * s, 47, -200 + i, .5, 10, .5);
      box(m.steel, edge + 105 + i, 47, -200 + 14.2 * s, .5, 10, .5);
    }
    box(m.steel, edge + 105, 58, -200, .67, 14, .67);
    box(m.red, edge + 105, 65.4, -200, .88, 1, .88);
    box(m.frame, edge + 105, 56, -200, 17, 2.1, 1.5);
  }
  batch.finish(group, 'Flight / airfield');
  group.rotation.y = -heading;
  group.traverse(node => {
    if (node.isMesh) node.castShadow = node.material === m.steel || node.material === m.frame;
  });
  return group;
}

// Fit plant to visible roof triangles, coping to their real outer walls.
// Do not cover the material's punched windows with a second glazing mesh.
function fitBuildings(GE, page, source, budget) {
  const { node } = page;
  const compact = source instanceof ArrayBuffer, p = compact ? new Float32Array(source) : source;
  const tags = compact ? new Uint8Array(source) : source, stride = compact ? 6 : 10;
  const matrix = new GE.Matrix4(), size = new GE.Vector3(), ink = new GE.Color();
  function fixture(x, y, z, w, h, d, color, yaw = 0) {
    if (node.count === node.instanceMatrix.count) return;
    matrix.makeRotationY(yaw).scale(size.set(w, h, d)).setPosition(x, y, -z);
    node.setMatrixAt(node.count, matrix);
    node.setColorAt(node.count++, ink.setHex(color));
  }
  const end = Math.min(p.length, page.next + budget * stride * 3), start = node.count;
  for (let i = page.next; i < end && node.count < node.instanceMatrix.count; i += stride * 3) {
    const j = i + stride, k = j + stride;
    const tag = compact ? tags[k * 4 + 21] : tags[k + 9];
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (tag === surfaceFinish.roof) {
      const ax = p[j] - x, az = p[j + 2] - z, bx = p[k] - x, bz = p[k + 2] - z;
      const det = Math.abs(ax * bz - az * bx);
      // The smallest altitude / 3 is the centroid's safe radius even for a
      // narrow triangle at the edge of a concave rooftop or courtyard.
      const inset = Math.min(9, det / (3 * Math.max(1, Math.hypot(ax, az), Math.hypot(bx, bz), Math.hypot(ax - bx, az - bz))));
      if (inset < (page.high ? 2.6 : 4)) continue;
      const cx = x + (ax + bx) / 3, cz = z + (az + bz) / 3;
      const seed = Math.abs(Math.round(cx) * 71 + Math.round(cz) * 19);
      if (inset < 5 && seed % (page.high ? 4 : 8)) continue;
      const side = Math.hypot(ax, az) < Math.hypot(bx, bz);
      const yaw = side ? Math.atan2(az, ax) : Math.atan2(bz, bx);
      const panel = seed % 7 < 2, h = panel ? .42 : Math.min(3.25, inset * .36);
      const w = inset * 1.34, d = inset * .92;
      fixture(cx, y + .055, cz, w * 1.14, .11, d * 1.15, 0x394045, yaw);
      fixture(cx, y + h / 2, cz, w, h, d, panel ? 0x526b77 : seed % 2 ? 0xbab9ab : 0x898e91, yaw);
      if (panel) {
        for (const s of [-1, 0, 1]) {
          const u = s * w * .31;
          fixture(cx + u * Math.cos(yaw), y + h, cz + u * Math.sin(yaw), .15, .12, d, 0xc4c6bd, yaw);
        }
      } else {
        fixture(cx, y + h, cz, w * .79, .13, d * .7, 0x41494a, yaw);
        if (inset > 6) fixture(cx, y + h + .26, cz, .42, .5, d * .7, 0xbbc2c1, yaw);
      }
    } else if ((tag === surfaceFinish.facade || tag === surfaceFinish.metalFacade) &&
        x === p[j] && z === p[j + 2] && p[j + 1] === p[k + 1]) {
      const dx = p[k] - x, dz = p[k + 2] - z, length = Math.hypot(dx, dz);
      if (length < (page.high ? 26 : 39)) continue;
      const top = p[j + 1], yaw = Math.atan2(dz, dx);
      fixture(x + dx / 2, top + .23, z + dz / 2, length, .53, .5, 0xb1aba0, yaw);
    }
  }
  page.next = end;
  page.done = end === p.length || node.count === node.instanceMatrix.count;
  if (start !== node.count) {
    node.instanceMatrix.needsUpdate = node.instanceColor.needsUpdate = true;
    node.boundingSphere = null;
    node.visible = true;
  }
}

export function createFlightScenery(GE, root, lighting, assets, sourceFor) {
  const fields = new Map(), pages = new Map(), cube = new GE.BoxGeometry();
  let landscape, woodland, activeWorld, originalError;
  const standard = (color, values) => new GE.MeshStandardMaterial({ color, ...values });
  const lamp = color => new GE.MeshBasicMaterial({ color, toneMapped: false });
  const m = {
    paint: standard(0xf7f4df), concrete: standard(0xaaa99e), asphalt: standard(0x46494c), line: standard(0xffbe46),
    steel: standard(0x86939b, { metalness: .39, roughness: .44 }),
    frame: standard(0x39464f, { metalness: .45, roughness: .46 }),
    window: standard(0x47687a, { metalness: .31, roughness: .23 }),
    furniture: standard(0xffffff, { metalness: .25, roughness: .41 }),
    red: lamp(0xff5b28), green: lamp(0x54f398), lamp: lamp(0xffe9bf),
  };
  for (const [key, material] of Object.entries(m)) material.name = `Flight / ${key}`;
  if (assets?.concrete) {
    GE.applyOutdoorGround(m.paint, assets, 'marking');
    GE.applyOutdoorGround(m.concrete, assets, 'concrete');
    GE.applyOutdoorGround(m.asphalt, assets, 'asphalt');
  }
  function removeField(group, surface) {
    group.removeFromParent();
    group.traverse(node => node.geometry?.dispose());
    fields.delete(surface);
  }
  function removePage({ node }, mesh) {
    node.removeFromParent();
    node.dispose();
    pages.delete(mesh);
  }
  return {
    update({ flight, world, player, materialOrigin = [0, 0] }, eye, high, replaced) {
      if (activeWorld !== world) {
        landscape?.dispose();
        woodland?.dispose();
        woodland = null;
        landscape = null;
        originalError = null;
        fields.forEach(removeField);
        if (flight.original) pages.forEach(removePage);
        activeWorld = world;
      }
      const x = eye ? eye.position.x + materialOrigin[0] : player.x;
      const z = eye ? materialOrigin[1] - eye.position.z : player.z;
      if (flight.original) {
        if (originalError) return;
        try {
          if (!landscape) {
            landscape = buildOriginalFlight(GE, world, assets, m, paintApproach, flight.original.apron);
            lighting?.bind(landscape.group);
            root.add(landscape.group);
          }
          landscape.update(high, x, z);
          return flight.original;
        } catch (error) {
          // A failed presentation layer must not suppress either native draw.
          landscape?.dispose();
          landscape = null;
          originalError = error?.name || 'Error';
          return;
        }
      }
      if (flight.islands && !landscape) {
        landscape = buildFlightIslands(GE, world, flight.islands.lots, assets);
        lighting?.bind(landscape.group);
        root.add(landscape.group);
      }
      landscape?.setQuality(high, x, z);
      if (flight.woodland && replaced && assets?.wood && assets.leaves) {
        woodland ??= createFlightWoodland(GE, root, lighting, assets, flight.woodland.region);
        woodland.update(flight.woodland, [x - materialOrigin[0], eye?.position.y ?? player.y, z - materialOrigin[1]], high, replaced);
      }
      const distance = s => Math.hypot(s.centerX - x, s.centerZ - z, s.height - player.y);
      const fieldsInRange = flight.islands ? world.landingSurfaces : world.landingSurfaces.filter(s => s.width > 6 && s.length > 110 &&
        s.name !== 'Carrier deck' && distance(s) < (high ? 9500 : 6800))
        .sort((a, b) => distance(a) - distance(b)).slice(0, 4);
      for (const [surface, group] of fields) if (!fieldsInRange.includes(surface)) removeField(group, surface);
      for (const surface of fieldsInRange) {
        if (!fields.has(surface)) {
          const group = dressStrip(GE, m, surface, Boolean(flight.islands));
          fields.set(surface, group);
          lighting?.bind(group);
          root.add(group);
        }
        fields.get(surface).position.set(surface.centerX - materialOrigin[0], surface.height, materialOrigin[1] - surface.centerZ);
      }
      const blocks = flight.blocks?.slice(0, high ? 6 : 3) ?? [];
      for (const [mesh, page] of pages)
        if (page.high !== high || !blocks.some(draw => draw.mesh === mesh)) removePage(page, mesh);
      let budget = high ? 1536 : 768;
      for (const { mesh, model } of blocks) {
        let page = pages.get(mesh);
        if (page) page.node.position.set(model[12], model[13], -model[14]);
        if (page?.done || !budget) continue;
        const source = sourceFor?.(mesh);
        if (!source) continue;
        if (!page) {
          // World Flight submits the whole city as one draw. Atlas submits
          // small pages, sometimes with the last road and the first tower.
          const capacity = world.atlas ? 512 : 6144;
          const node = new GE.InstancedMesh(cube, m.furniture, high ? capacity : capacity / 2);
          node.name = 'Flight / mapped roof plant and windows';
          node.count = 0;
          node.visible = false;
          node.position.set(model[12], model[13], -model[14]);
          lighting?.bind(node);
          root.add(node);
          page = { node, next: 0, high };
          pages.set(mesh, page);
        }
        fitBuildings(GE, page, source, budget);
        budget = 0;
      }
    },
    diagnostics() {
      let mappedDetails = 0;
      for (const { node } of pages.values()) mappedDetails += node.count;
      return { airfields: fields.size, mappedDetails, ...landscape?.diagnostics(), ...woodland?.diagnostics(),
        ...(originalError && { original: { active: false, error: originalError } }) };
    },
    dispose() {
      landscape?.dispose();
      woodland?.dispose();
      landscape = activeWorld = null;
      fields.forEach(removeField);
      pages.forEach(removePage);
      for (const material of Object.values(m)) material.dispose();
      cube.dispose();
    },
  };
}
