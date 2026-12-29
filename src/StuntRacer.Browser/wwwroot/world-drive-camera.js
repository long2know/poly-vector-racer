import { add, clamp, cross, dot, lerp3, mix, normalize, pose, scale, sub, transform } from './engine/math.js';

const bucketSize = 64, wallClearance = .4, eyeClearance = 1.1;
const viewSteps = { forward: 0, 'forward-left': -1, 'forward-right': 1, left: -2, right: 2,
  'rear-left': -3, 'rear-right': 3, rear: 4 };
const maxElevation = Math.PI / 3, minBoom = 3.8, focusLift = .28, focusHeight = 1 + focusLift;
const key = (x, z) => `${x}/${z}`;
const bucket = n => Math.floor(n / bucketSize);

function indexBuildings(buildings, bounds) {
  const grid = new Map();
  for (const building of buildings ?? []) {
    const xs = building.ring.map(p => p[0]), zs = building.ring.map(p => p[1]);
    const minX = Math.min(...xs) - wallClearance, maxX = Math.max(...xs) + wallClearance;
    const minZ = Math.min(...zs) - wallClearance, maxZ = Math.max(...zs) + wallClearance;
    const entry = { ...building, minX, maxX, minZ, maxZ };
    const margin = 32;
    const x0 = bucket(Math.max(minX, (bounds?.minX ?? -Infinity) - margin));
    const x1 = bucket(Math.min(maxX, (bounds?.maxX ?? Infinity) + margin));
    const z0 = bucket(Math.max(minZ, (bounds?.minZ ?? -Infinity) - margin));
    const z1 = bucket(Math.min(maxZ, (bounds?.maxZ ?? Infinity) + margin));
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      const cell = key(x, z);
      if (!grid.has(cell)) grid.set(cell, []);
      grid.get(cell).push(entry);
    }
  }
  return grid;
}

function inFootprint(ring, x, z, margin = 0) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[j], [c, d] = ring[i];
    if ((b > z) !== (d > z) && x < a + (z - b) * (c - a) / (d - b)) inside = !inside;
    if (!margin) continue;
    const dx = c - a, dz = d - b;
    const t = clamp(((x - a) * dx + (z - b) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    if (Math.hypot(x - a - dx * t, z - b - dz * t) < margin) return true;
  }
  return inside;
}

function eyeHits(eye, b) {
  const [x, y, z] = eye;
  return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ &&
    y >= b.bottom - wallClearance && y <= b.top + wallClearance && inFootprint(b.ring, x, z, wallClearance);
}

function rayHits(eye, point, b) {
  const [x, y, z] = eye, [px, py, pz] = point;
  if (Math.max(x, px) < b.minX || Math.min(x, px) > b.maxX ||
      Math.max(z, pz) < b.minZ || Math.min(z, pz) > b.maxZ) return false;
  const low = b.bottom - .12, high = b.top + .12;
  if (Math.min(y, py) > high || Math.max(y, py) < low) return false;
  // Clip the sightline to the roof/floor slab before testing the real, possibly concave footprint.
  const dy = py - y, enter = dy ? (low - y) / dy : 0, exit = dy ? (high - y) / dy : 1;
  const from = Math.max(0, Math.min(enter, exit)), to = Math.min(1, Math.max(enter, exit));
  const dx = px - x, dz = pz - z;
  if (inFootprint(b.ring, x + dx * from, z + dz * from) ||
      inFootprint(b.ring, x + dx * to, z + dz * to)) return true;
  for (let i = 0, j = b.ring.length - 1; i < b.ring.length; j = i++) {
    const [a, c] = b.ring[j], [q, r] = b.ring[i];
    const hx = q - a, hz = r - c, det = dx * hz - dz * hx;
    if (Math.abs(det) < 1e-8) continue;
    const t = ((a - x) * hz - (c - z) * hx) / det;
    const u = ((a - x) * dz - (c - z) * dx) / det;
    if (t >= from && t <= to && u >= 0 && u <= 1) return true;
  }
  return false;
}

function aim(focus, eye, fov, aspect, x, y) {
  const towards = sub(focus, eye), forward = normalize(towards);
  const right = normalize(cross([0, 1, 0], forward)), up = cross(forward, right);
  const span = Math.hypot(...towards) * Math.tan(fov / 2);
  return add(add(focus, scale(right, -x * span * aspect)), scale(up, -y * span));
}

function cityVolumes(world) {
  return [...world.buildings, ...world.structures].map(building => {
    const { id, centerX, centerZ, width, depth, baseY, height, yaw } = building;
    const frame = pose([centerX, baseY, centerZ], yaw);
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
      const [x, , z] = transform(frame, [u * width / 2, 0, v * depth / 2]);
      return [x, z];
    });
    return { id, ring, bottom: baseY, top: baseY + height + 1 };
  });
}

// Slice the actual asphalt triangles in the plane swept by raising the camera boom.
// In this plane each road section is a line, so its endpoints bound the whole sightline.
function clearDeck(patches, focus, eye, up, checkEdges) {
  const delta = sub(eye, focus), lift = dot(delta, up), flat = sub(delta, scale(up, lift));
  const length2 = dot(flat, flat);
  if (length2 < 1e-6 || !patches.length) return eye;
  const side = cross(up, flat), distance = Math.hypot(...delta), radius = distance + eyeClearance;
  const sections = [];
  for (const { min, max, faces } of patches) {
    if (focus.some((v, i) => v + radius < min[i] || v - radius > max[i])) continue;
    for (const face of faces) {
      const across = face.map(p => dot(side, sub(p, focus)));
      if (Math.min(...across) > 0 || Math.max(...across) < 0) continue;
      let start = Infinity, end = -Infinity, low, high;
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3, a = across[i], b = across[j];
        if (a !== 0 && a * b >= 0) continue;
        const point = sub(a === 0 ? face[i] : lerp3(face[i], face[j], a / (a - b)), focus);
        const t = dot(flat, point) / length2;
        if (t < start) { start = t; low = dot(up, point); }
        if (t > end) { end = t; high = dot(up, point); }
      }
      if (end <= 0 || start >= 1 || end - start < 1e-7) continue;
      const slope = (high - low) / (end - start);
      if (start < 0) { low -= start * slope; start = 0; }
      if (end > 1) { high -= (end - 1) * slope; end = 1; }
      sections.push({ start, end, low, high });
    }
  }
  // Follow the deck connected to the player, not the highest XZ hit at a crossing.
  // An overhead bridge limits upward motion instead of snapping the eye onto it.
  let deck, covered = 0;
  for (const s of sections.sort((a, b) => a.start - b.start)) {
    const level = deck ? mix(deck.low, deck.high, Math.min(1, (s.start - deck.start) / (deck.end - deck.start))) : -focusHeight;
    s.overhead = s.low > level + focusHeight;
    if (!s.overhead && s.low >= level - focusHeight) {
      if (s.start <= covered + 1e-6) covered = Math.max(covered, s.end);
      deck = s;
    }
  }
  // Side-mounted signs, posts and lamps sit outboard of the actual strip.
  // Stop inside the lip without following a disconnected strip past the drop.
  const length = Math.sqrt(length2), minLength = minBoom * Math.cos(maxElevation);
  const limit = checkEdges && covered > 0 && covered < 1
    ? clamp(covered - wallClearance / length, minLength / length, 1) : 1;
  // At a loop's crossed toe a full-length arm may have no clear angle. Retract
  // before the crossing; never extrapolate a nearby edge to an extreme pitch.
  for (const fraction of [1, .85, .7, .55]) {
    const reach = limit * fraction, arm = length * reach;
    if (arm < minLength - 1e-6) break;
    let floor = -Infinity, ceiling = Infinity;
    for (const s of sections) {
      if (s.start >= reach) break;
      const end = Math.min(s.end, reach);
      const far = mix(s.low, s.high, (end - s.start) / (s.end - s.start)) * reach / end;
      const near = s.start > 0 ? s.low * reach / s.start : far;
      if (s.overhead) ceiling = Math.min(ceiling, near, far);
      else floor = Math.max(floor, near, far);
    }
    const clearance = Math.min(eyeClearance, (ceiling - floor) / 2);
    const min = Math.max(Math.sqrt(Math.max(0, minBoom ** 2 - arm ** 2)), floor + clearance);
    const max = Math.min(distance * Math.sin(maxElevation), arm * Math.tan(maxElevation), ceiling - clearance);
    if (clearance < wallClearance || min > max + 1e-6) continue;
    const allowed = clamp(lift * reach, min, max);
    return reach === 1 && allowed === lift ? eye : add(add(focus, scale(flat, reach)), scale(up, allowed));
  }
  return eye;
}

function fitVehicle(camera, body, aspect) {
  const forward = normalize(sub(camera.target, camera.eye));
  const right = normalize(cross(camera.up, forward)), up = cross(forward, right);
  let span = 0;
  for (const x of [-1.34, 1.34]) for (const y of [-1, 1.6]) for (const z of [-2.14, 2.14]) {
    const corner = sub(transform(body, [x, y, z]), camera.eye);
    const depth = dot(corner, forward);
    span = Math.max(span, Math.abs(dot(corner, right)) / (depth * aspect * .9), Math.abs(dot(corner, up)) / (depth * .8));
  }
  camera.fov = Math.max(camera.fov, 2 * Math.atan(span));
}

export class DriveCamera {
  view = 'forward';
  viewYaw = 0;
  viewPitch = 0;
  deck = [];

  indexDeck(...meshes) {
    // Group nearby runs of triangles so long tracks need only a few slice tests per frame.
    for (const mesh of meshes) {
      if (!mesh) continue;
      const v = mesh.vertices;
      let patch;
      for (let i = 0; i < v.length; i += 30) {
        if (v[i + 9] !== 1) continue;
        if (!patch || patch.faces.length === 32) {
          patch = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], faces: [] };
          this.deck.push(patch);
        }
        const face = [v.slice(i, i + 3), v.slice(i + 10, i + 13), v.slice(i + 20, i + 23)];
        for (const p of face) for (let k = 0; k < 3; k++) {
          patch.min[k] = Math.min(patch.min[k], p[k]);
          patch.max[k] = Math.max(patch.max[k], p[k]);
        }
        patch.faces.push(face);
      }
    }
  }

  reset() {
    this.offset = null;
    this.mode = null;
    this.setView('forward');
  }

  setView(view) {
    if (!Object.hasOwn(viewSteps, view)) throw new Error(`Unknown driving camera view: ${view}`);
    const yaw = viewSteps[view] * Math.PI / 4;
    if (this.viewYaw !== yaw || this.viewPitch) this.offset = null;
    this.view = view;
    this.viewYaw = yaw;
    this.viewPitch = 0;
  }

  orbitView(dx, dy) {
    const yaw = this.viewYaw + dx * .007;
    this.view = 'orbit';
    this.viewYaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
    this.viewPitch = clamp(this.viewPitch - dy * .007, -.33, .65);
    this.offset = null;
  }

  apply(camera, player, dt, active, { city, canvas = {}, orbit, volumes, boom, groundY = 0, body }) {
    if (this.mode !== active) this.offset = null;
    this.mode = active;
    const ready = active === 'orbit', geographic = Boolean(this.terrain);
    const { x, y, z, yaw, pitch, roll } = player;
    const result = () => ({ mode: active, view: this.view, eye: camera.eye, target: camera.target,
      up: camera.up, fov: camera.fov, corrected: false });
    if (active === 'cockpit') {
      if (this.viewYaw) {
        const rotation = pose([0, 0, 0], yaw, pitch, roll);
        const distance = Math.hypot(...sub(camera.target, camera.eye));
        camera.target = add(camera.eye, transform(rotation,
          [Math.sin(this.viewYaw) * distance, 0, Math.cos(this.viewYaw) * distance]));
      }
      return result();
    }
    const manual = !ready && this.view !== 'forward';
    if (!geographic && !city && !manual) return result();
    const width = canvas.clientWidth || canvas.width, height = canvas.clientHeight || canvas.height;
    const aspect = width / height || 1, portrait = width <= 700 && aspect < .85;
    const focus = add([x, y, z], scale(camera.up, focusLift));
    let requested = camera.eye;
    if (geographic && ready) {
      // The two-row portrait menu leaves a shallow slot between the toolbar and the title.
      const angle = yaw + (portrait ? 2.42 : 1.08) + Math.sin(orbit * .1) * .08;
      const radius = portrait ? 30 : 10.2;
      requested = [x - Math.sin(angle) * radius, y + (portrait ? 4.5 : 5.6), z - Math.cos(angle) * radius];
      if (portrait) camera.fov = 77 * Math.PI / 180;
    } else if (geographic && portrait) {
      requested = [requested[0], Math.max(requested[1], y + 4.2), requested[2]];
      camera.fov += 6 * Math.PI / 180;
    }
    if (manual) {
      // Orbit the current car, not the smoothed chase eye or a distant loop-reveal camera.
      const offset = sub(requested, focus);
      const back = boom?.back ?? Math.hypot(offset[0], offset[2]), lift = boom ? boom.height - focusLift : offset[1];
      const forward = boom?.forward ?? [Math.sin(yaw), 0, Math.cos(yaw)];
      const right = boom?.right ?? [Math.cos(yaw), 0, -Math.sin(yaw)];
      const elevation = clamp(Math.atan2(lift, back) + this.viewPitch, .08, maxElevation);
      const distance = Math.max(Math.hypot(back, lift), portrait ? 3 / (aspect * Math.tan(camera.fov / 2)) : 0);
      const flat = distance * Math.cos(elevation);
      requested = add(add(focus, scale(camera.up, distance * Math.sin(elevation))),
        add(scale(right, flat * Math.sin(this.viewYaw)), scale(forward, -flat * Math.cos(this.viewYaw))));
      camera.target = focus;
    }
    const floor = eye => {
      const safe = geographic ? eye : clearDeck(this.deck, focus, eye, camera.up, !city && Math.abs(Math.sin(this.viewYaw)) > .5);
      const ground = geographic ? this.ground(safe[0], safe[2]) : groundY;
      return [safe[0], Math.max(safe[1], ground + eyeClearance), safe[2]];
    };
    body ??= pose([x, y, z], yaw, pitch, roll);
    if (!geographic && !city) {
      camera.eye = floor(requested);
      fitVehicle(camera, body, aspect);
      return { ...result(), requested, corrected: Math.hypot(...sub(camera.eye, requested)) > .02 };
    }
    if (city) volumes = this.cityVolumes ??= cityVolumes(city);
    if (volumes !== this.volumes || !this.grid) {
      this.volumes = volumes;
      this.grid = indexBuildings(volumes, city?.bounds ?? this.bounds);
    }
    // Include both ends and the wheel span, not just a sightline to the roof or centre.
    const probes = [focus];
    for (const side of [-1.34, 1.34]) for (const end of [-2.14, 2.14])
      probes.push(transform(body, [side, -.55, end]));

    const [dx, , dz] = sub(requested, focus), radius = Math.hypot(dx, dz);
    const reach = Math.max(radius, 5) + wallClearance;
    const nearby = new Set();
    for (let a = bucket(x - reach); a <= bucket(x + reach); a++) for (let b = bucket(z - reach); b <= bucket(z + reach); b++)
      for (const building of this.grid.get(key(a, b)) ?? []) nearby.add(building);
    const blocker = eye => {
      for (const building of nearby)
        if (eyeHits(eye, building) || probes.some(point => rayHits(eye, point, building))) return building.id;
      return geographic && probes.some(point => this.groundBlocks(eye, point)) ? 'terrain' : null;
    };
    const angle = Math.atan2(dx, dz);
    const candidate = (offset, distance, level = requested[1]) =>
      floor([x + Math.sin(angle + offset) * distance, level, z + Math.cos(angle + offset) * distance]);
    const preferred = floor(requested);
    const obstruction = blocker(preferred);
    let eye = preferred, clear = obstruction === null;
    if (!clear) {
      const close = Math.min(radius, portrait && ready ? 27 : 5.3);
      const lensClear = eye => {
        for (const building of nearby) if (eyeHits(eye, building)) return false;
        return true;
      };
      let unembedded = lensClear(preferred) ? preferred : null;
      // Retract along the boom first. If an obstruction is close to the subject, look around it.
      search: for (const offset of [0, .32, -.32, .65, -.65, 1.1, -1.1, 1.7, -1.7, Math.PI]) {
        for (const length of offset ? [radius, close] : [.9 * radius, .8 * radius, .66 * radius, close]) {
          if (length < close) continue;
          const alternative = candidate(offset, length);
          if (blocker(alternative) === null) {
            eye = alternative;
            clear = true;
            break search;
          }
          if (!unembedded && lensClear(alternative)) unembedded = alternative;
        }
      }
      if (!clear) {
        // A high close view also keeps the lens outside a wall if the car itself is inside scenery.
        for (const lift of [7, 11, 15]) {
          const alternative = candidate(0, 3.2, y + lift);
          if (!lensClear(alternative)) continue;
          unembedded ??= alternative;
          if (blocker(alternative) === null) {
            eye = alternative;
            clear = true;
            break;
          }
        }
        if (!clear && unembedded) eye = unembedded;
      }
    }
    if (clear && this.offset) {
      const eased = floor(lerp3(add(preferred, this.offset), eye, 1 - Math.exp(-dt * 5)));
      if (blocker(eased) === null) eye = eased;
    }
    const offset = sub(eye, preferred);
    this.offset = Math.hypot(...offset) > .02 ? offset : null;
    const correction = Math.hypot(...sub(eye, requested));
    if (geographic && (ready || portrait)) {
      const [screenX, screenY] = ready ? (portrait ? [-.37, .71] : [.15, -.10]) : [0, -.21];
      camera.target = aim(focus, eye, camera.fov, aspect, screenX, screenY);
    } else if (correction > 0) {
      camera.target = lerp3(focus, camera.target, clamp(1 - correction * .12, .35, 1));
    }
    camera.eye = eye;
    if (manual) fitVehicle(camera, body, aspect);
    return { ...result(), requested, corrected: correction > .02, obstruction, clear };
  }
}

export class SeattleCamera extends DriveCamera {
  constructor(terrain, bounds) {
    super();
    this.terrain = terrain;
    this.bounds = bounds;
  }

  ground(x, z) {
    return Math.max(this.terrain.sample(x, z) ?? -Infinity, this.terrain.visualSample(x, z) ?? -Infinity);
  }

  groundBlocks(eye, point) {
    const [x, y, z] = eye, [dx, dy, dz] = sub(point, eye);
    const steps = Math.ceil(Math.hypot(dx, dz) / 1.25);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (y + dy * t < this.ground(x + dx * t, z + dz * t) + .18) return true;
    }
    return false;
  }

  update(camera, player, dt, mode, ready, orbit, canvas, volumes) {
    return this.apply(camera, player, dt, ready ? 'orbit' : mode, { orbit, canvas, volumes });
  }
}
