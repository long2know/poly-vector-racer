import { terrainTileSpan } from '../world-terrain.js';
import { clamp } from './math.js';
import { archTravel, treadHalfWidth, treadRadius, tyreRadius } from './racer-vehicle-body.js';

// Retain offsets, not a second copy of the streamed Seattle streets. The
// border allows a whole wheel to query one cell even on a vertical loop.
const cell = x => Math.floor(x / 10);
const indices = new WeakMap();

function index(data, stride, accept) {
  const cells = new Map(), large = [];
  for (let i = 0; i < data.length; i += 3 * stride) {
    if (!accept(i)) continue;
    const b = i + stride, c = b + stride;
    const x0 = cell(Math.min(data[i], data[b], data[c]) - 1.5);
    const x1 = cell(Math.max(data[i], data[b], data[c]) + 1.5);
    const z0 = cell(Math.min(data[i + 2], data[b + 2], data[c + 2]) - 1.5);
    const z1 = cell(Math.max(data[i + 2], data[b + 2], data[c + 2]) + 1.5);
    // City ground patches and private imports need not be road-sized.
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 80) { large.push(i); continue; }
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const key = `${x}/${z}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(i);
    }
  }
  return (x, z, visit, ox = 0, oz = 0) => {
    const nearby = cells.get(`${cell(x - ox)}/${cell(z - oz)}`);
    if (nearby) for (const i of nearby) visit(data, i, stride, ox, oz);
    for (const i of large) visit(data, i, stride, ox, oz);
  };
}

function meshIndex(mesh, sourceFor, accept) {
  if (!mesh) return;
  if (indices.has(mesh)) return indices.get(mesh);
  const data = sourceFor?.(mesh) ?? mesh.vertices;
  if (!data) return;
  const bytes = data instanceof ArrayBuffer && new Uint8Array(data);
  const grid = bytes
    ? index(new Float32Array(data), 6, i => accept(bytes[i * 4 + 48 + 21]))
    : index(data, 10, i => accept(data[i + 29]));
  indices.set(mesh, grid);
  return grid;
}

function ribbon(frame, sourceFor) {
  const { track } = frame;
  if (indices.has(track)) return indices.get(track);
  const { points, edges } = track;
  if (!points[0].edge && !edges) return meshIndex(frame.road, sourceFor, id => id === 1);
  // The loop interior lives in its own draw. Use the canonical strip for
  // both draws, with the same diagonal and the same missing spans.
  const positions = new Float32Array(points.length * 18);
  let n = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    if (!points[i].road || !points[j].road) continue;
    const a = points[i].edge ?? edges[i], b = points[j].edge ?? edges[j];
    for (const v of [a.left, b.left, a.right, a.right, b.left, b.right]) {
      positions[n++] = v.x;
      positions[n++] = v.y;
      positions[n++] = v.z;
    }
  }
  const grid = index(positions.subarray(0, n), 3, () => true);
  indices.set(track, grid);
  return grid;
}

const dry = id => id !== 5;
const street = id => id >= 12 && id <= 15; // not Seattle's non-drivable overpasses
const lawn = id => id === 3;

function visitSurface(frame, sourceFor, x, z, visit) {
  if (frame.yard || frame.world?.roads) {
    meshIndex(frame.road, sourceFor, dry)?.(x, z, visit);
    if (!frame.yard) meshIndex(frame.land, sourceFor, dry)?.(x, z, visit);
  } else if (frame.track?.points?.length) {
    ribbon(frame, sourceFor)?.(x, z, visit);
    // A fall has a short, explicitly grounded rest pose before recovery.
    // Never turn the landscape into a road receiver in a jump or a gap.
    if (frame.player.y <= .81 && frame.player.suspension?.every(s => !s))
      meshIndex(frame.land, sourceFor, lawn)?.(x, z, visit);
  } else {
    const terrain = frame.terrain, tile = terrain?.visualTileAt(x, z);
    if (!tile || terrain.isWater(x, z)) return;
    const span = terrainTileSpan(tile.level), ox = tile.x * span, oz = tile.z * span;
    meshIndex(tile.mesh, sourceFor, dry)?.(x, z, visit, ox, oz);
    meshIndex(terrain.roads?.meshes.get(tile)?.mesh, sourceFor, street)?.(x, z, visit, ox, oz);
  }
}

// Clip a circular tread section to this triangle in hub coordinates.
// Maximising road height plus the lower tyre arc also catches a rising
// ramp before the hub crosses the join; a centre ray misses that contact.
function section(points, x, radius, slope, base, hit) {
  let lo = -radius, hi = radius;
  for (let i = 0; i < 3; i++) {
    const a = points[i], b = points[(i + 1) % 3], dx = b.x - a.x, dz = b.z - a.z;
    if (Math.abs(dx) < 1e-8) {
      if (dz * (x - a.x) < -1e-7) return;
    } else {
      const z = a.z + dz * (x - a.x) / dx;
      if (dx > 0) hi = Math.min(hi, z);
      else lo = Math.max(lo, z);
    }
    if (hi < lo) return;
  }
  const z = clamp(radius * slope / Math.sqrt(1 + slope * slope), lo, hi);
  const y = base + slope * z + Math.sqrt(Math.max(0, radius * radius - z * z));
  if (y > hit.y) hit.set(x, y, z);
}

export function createVehicleContact(GE, sourceFor, shadows) {
  const local = new GE.Matrix4(), up = new GE.Vector3(), axle = new GE.Vector3(), along = new GE.Vector3();
  const points = [new GE.Vector3(), new GE.Vector3(), new GE.Vector3()];
  const edge = new GE.Vector3(), normal = new GE.Vector3();
  const deck = new GE.Vector3(), hit = new GE.Vector3();
  let lift, travel, underbody, receiver, contactZ;
  function triangle(data, i, stride, ox, oz) {
    for (const p of points) {
      p.set(data[i] + ox, data[i + 1], data[i + 2] + oz).applyMatrix4(local);
      i += stride;
    }
  }
  function shade(data, i, stride, ox, oz) {
    if (data !== receiver) return;
    triangle(data, i, stride, ox, oz);
    shadows.face(points);
  }
  function face(data, i, stride, ox, oz) {
    triangle(data, i, stride, ox, oz);
    const [a, b, c] = points;
    normal.subVectors(b, a).cross(edge.subVectors(c, a));
    if (normal.y <= 1e-8) return;
    const dx = -normal.x / normal.y, dz = -normal.z / normal.y;
    const base = a.y - dx * a.x - dz * a.z;
    const width = underbody ? .84 : treadHalfWidth;
    hit.y = -Infinity;
    section(points, 0, underbody ? 0 : treadRadius, dz, base, hit);
    section(points, -width, underbody ? 0 : tyreRadius, dz, base - width * dx, hit);
    section(points, width, underbody ? 0 : tyreRadius, dz, base + width * dx, hit);
    // Refuse the wrong layer at crossings. There is .30 m of droop from
    // ride height and extra bump travel on hard landings and kerbs.
    if (hit.y + travel >= -.34 && hit.y + travel <= .65 && hit.y > lift) {
      lift = hit.y;
      receiver = data;
      deck.set(dx, base, dz);
      contactZ = hit.z;
    }
  }

  return (frame, wheels) => {
    const { player, vehicle, materialOrigin = [0, 0] } = frame;
    let contacts = 0, bodyLift = 0;
    if (player.grounded) {
      const body = vehicle.body.model;
      const loaded = player.suspension?.some(s => s > 0);
      up.fromArray(body, 4);
      underbody = false;
      for (const [i, wheel] of wheels.entries()) {
        const m = wheel.matrix.elements, pose = vehicle.wheels[i].model;
        const x = m[12] + materialOrigin[0], y = m[13], z = -m[14] + materialOrigin[1];
        // Undo only spin. Preserve front steer and the source rig's scale.
        axle.fromArray(pose);
        const sin = up.dot(edge.fromArray(pose, 8)), cos = up.dot(edge.fromArray(pose, 4));
        along.fromArray(pose, 8).multiplyScalar(cos).addScaledVector(edge, -sin);
        local.makeBasis(axle, up, along).setPosition(x, y, z).invert();
        lift = -Infinity;
        travel = 1 - tyreRadius + up.dot(edge.set(m[12] - body[12], y - body[13], -m[14] - body[14]));
        visitSurface(frame, sourceFor, x, z, face);
        if (!Number.isFinite(lift) || (loaded && !player.suspension[i] && lift < 0)) continue;
        if (shadows && player.suspension?.[i] > 0) {
          shadows.wheel(local, m, deck, contactZ, player.suspension[i]);
          visitSurface(frame, sourceFor, x, z, shade);
        }
        m[12] += up.x * lift;
        m[13] += up.y * lift;
        m[14] -= up.z * lift;
        bodyLift = Math.max(bodyLift, travel + lift - archTravel);
        contacts++;
      }
      // The chin and rear diffuser overhang the axles. A new grade can
      // reach the bumper before either wheel climbs onto that triangle.
      if (contacts && vehicle.style !== 'buggy' && vehicle.mode !== 'cockpit') {
        underbody = true;
        travel = 0;
        lift = bodyLift;
        for (const z of [-2.15, 2.15]) {
          local.fromArray(body);
          edge.set(0, -.82, z).applyMatrix4(local);
          edge.x += materialOrigin[0];
          edge.z += materialOrigin[1];
          local.setPosition(edge).invert();
          visitSurface(frame, sourceFor, edge.x, edge.z, face);
        }
        bodyLift = lift;
      }
    }
    receiver = undefined;
    shadows?.finish();
    return { contacts, bodyLift };
  };
}
