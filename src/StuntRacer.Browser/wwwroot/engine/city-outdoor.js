import { random } from './math.js';
import { meridianCurbs } from './meridian-curbs.js';

const rearAxle = 1.3, rearTrack = 1.8; // GameSimulation.WheelForward / WheelRight
// The car's physical footprint is 2.1 × 4 m; the roof reaches the top of the COM ± .65 m chassis band.
const rideHeight = 1, chassisWidth = 2.1, chassisLength = 4, roofHeight = rideHeight + .65;
const cellSize = 48, maxPlantsPerCell = 7;
const noContact = 1e6, empty = [];
const kinds = { ochre: 'beetle', blue: 'estate', cream: 'classic', red: 'hatch', slate: 'van', delivery: 'microbus' };
const litterNames = new Set(['Roma / leaf', 'Roma / paper', 'Roma / wrapper']);
const d2 = (x, z, u, v) => (x - u) ** 2 + (z - v) ** 2;
const cellOf = n => Math.floor(n / cellSize);

function seedFor(id) {
  let seed = 2166136261;
  for (const ch of String(id)) seed = Math.imul(seed ^ ch.codePointAt(0), 16777619);
  return seed >>> 0;
}

function grid() {
  const bins = new Map(), key = (x, z) => `${x},${z}`;
  return {
    at(x, z) { return bins.get(key(cellOf(x), cellOf(z)))?.items ?? empty; },
    add(value, x0, z0, x1 = x0, z1 = z0) {
      for (let z = cellOf(z0); z <= cellOf(z1); z++) for (let x = cellOf(x0); x <= cellOf(x1); x++) {
        const id = key(x, z);
        if (!bins.has(id)) bins.set(id, { id, x: (x + .5) * cellSize, z: (z + .5) * cellSize, items: [] });
        bins.get(id).items.push(value);
      }
    },
    near(x, z, radius) {
      const found = [];
      for (let v = cellOf(z - radius); v <= cellOf(z + radius); v++)
        for (let u = cellOf(x - radius); u <= cellOf(x + radius); u++) {
          const bin = bins.get(key(u, v));
          if (bin) found.push(bin);
        }
      return found;
    },
  };
}

function contains(points, x, z) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

function cityDomain(world) {
  const strips = grid(), walls = grid(), segments = [];
  const { rows, reserved } = meridianCurbs(world), parking = grid();
  for (const row of rows) for (const car of row.cars) parking.add(car, car.x, -car.z);
  function addStrips(items, walk) {
    for (const item of items) for (let i = 1; i < item.points.length; i++) {
      const a = item.points[i - 1], b = item.points[i];
      const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
      if (length < .01) continue;
      const half = item.width / 2, sidewalk = walk ? 0 : item.sidewalkWidth;
      const segment = { id: `${item.id}/${i}`, a, b, dx: dx / length, dz: dz / length, length, half, sidewalk,
        step: walk ? 0 : item.sidewalkHeight, walk, bridge: item.bridge };
      const pad = half + sidewalk;
      strips.add(segment, Math.min(a.x, b.x) - pad, Math.min(a.z, b.z) - pad,
        Math.max(a.x, b.x) + pad, Math.max(a.z, b.z) + pad);
      segments.push(segment);
    }
  }
  addStrips(world.roads, false);
  addStrips(world.walkways, true);
  for (const wall of [...world.buildings, ...world.structures.filter(s => s.solid)]) {
    const { centerX: x, centerZ: z, width, depth, yaw } = wall;
    const radius = Math.hypot(width, depth) / 2;
    walls.add({ wall, cos: Math.cos(yaw), sin: Math.sin(yaw) }, x - radius, z - radius, x + radius, z + radius);
  }
  const water = world.areas.filter(area => area.kind === 'water');
  const land = world.areas.filter(area => area.kind !== 'water');
  const wet = (x, z) => water.some(area => contains(area.points, x, z));
  function pavement(x, z, asphaltOnly = false, ceiling) {
    let best;
    for (const s of strips.at(x, z)) {
      if (asphaltOnly && s.walk) continue;
      const dx = x - s.a.x, dz = z - s.a.z, along = dx * s.dx + dz * s.dz;
      if (along < 0 || along > s.length) continue;
      const lateral = Math.abs(dx * s.dz - dz * s.dx);
      if (lateral > s.half + (asphaltOnly ? 0 : s.sidewalk)) continue;
      const y = s.a.y + (s.b.y - s.a.y) * along / s.length + (lateral > s.half ? s.step : s.walk ? .025 : 0);
      if (ceiling !== undefined && y > ceiling) continue;
      if (asphaltOnly && ceiling === undefined && ((best !== undefined && Math.abs(best - y) > .03) ||
          // A raised deck over dry land gives an XZ query two possible receivers.
          (y > world.groundY + .2 && !wet(x, z)))) return undefined;
      best = best === undefined ? y : Math.max(best, y);
    }
    return best;
  }
  function heightAt(x, z) {
    const area = land.find(a => contains(a.points, x, z));
    return Math.max(area?.points[0].y ?? world.groundY, pavement(x, z) ?? world.groundY);
  }
  function blocked(x, z, y) {
    const b = world.bounds;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ || wet(x, z)) return true;
    for (const { wall, cos, sin } of walls.at(x, z)) {
      if (y < wall.baseY || y > wall.baseY + wall.height) continue;
      const u = x - wall.centerX, v = z - wall.centerZ;
      if (Math.abs(cos * u - sin * v) < wall.width / 2 && Math.abs(sin * u + cos * v) < wall.depth / 2) return true;
    }
    return false;
  }
  const sources = [], anchors = [], plants = grid();
  for (const s of segments) {
    if (s.bridge) continue;
    const r = random(seedFor(s.id));
    function point(along, side) {
      const x = s.a.x + along * s.dx + side * s.dz;
      const z = s.a.z + along * s.dz - side * s.dx;
      return { x, z, y: heightAt(x, z) };
    }
    for (const side of [-1, 1]) {
      for (let along = 4 + 9 * r(); along < s.length - 3; along += 6 + 6 * r()) {
        const p = point(along, side * Math.max(.3, s.half - r() * (s.walk ? .65 : 7)));
        if (blocked(p.x, p.z, p.y)) continue;
        sources.push({ x: p.x, z: -p.z, seed: Math.floor(r() * 2 ** 32), extent: .43 });
      }
      for (let along = 3 + 5 * r(); along < s.length - 3; along += 4 + 4 * r()) {
        const p = point(along, side * (s.half + s.sidewalk + .08));
        if (blocked(p.x, p.z, p.y) || pavement(p.x, p.z) !== undefined || reserved(p.x, -p.z, .58)) continue;
        anchors.push({ x: p.x, z: -p.z, nx: side * s.dz, nz: side * s.dx, seed: Math.floor(r() * 2 ** 32) });
      }
      for (let along = 7 + 24 * r(); along < s.length - 5; along += 20 + 18 * r()) {
        const p = point(along, side * (s.half + s.sidewalk + 1.25));
        if (blocked(p.x, p.z, p.y) || pavement(p.x, p.z) !== undefined || reserved(p.x, -p.z, .55) ||
            plants.at(p.x, p.z).length >= maxPlantsPerCell) continue;
        plants.add({ ...p, size: .78 + .65 * r() }, p.x, p.z);
      }
    }
  }
  return { pavement, heightAt, blocked, sources, anchors, plants, parking };
}

// Off-street ground remains explorable. Only the decorative car yields if
// a live vehicle, walker or the trailing camera actually enters its bay.
function occupied({ x, z }, frame, eye) {
  if (d2(x, z, frame.player.x, -frame.player.z) < 5 ** 2 || d2(x, z, eye.x, eye.z) < 3 ** 2) return true;
  if (frame.rival && d2(x, z, frame.rival.car.x, -frame.rival.car.z) < 5 ** 2) return true;
  for (const { actor: { car } } of frame.traffic) if (d2(x, z, car.x, -car.z) < 5 ** 2) return true;
  for (const { walker } of frame.pedestrians) if (d2(x, z, walker.x, -walker.z) < 3 ** 2) return true;
  return false;
}

// The fleet mesh is rigid and its origin is between the tyre patches.
// Fit the two loaded axles to the actual approach, not the sprung COM.
function fleetPose(domain, car, matrix, model) {
  const x = car.x - rideHeight * matrix[4], z = car.z - rideHeight * matrix[6];
  const y = car.y - rideHeight * matrix[5];
  if (car.grounded && car.suspension?.every(load => load > 0)) {
    const axle = model.wheelbase ? model.wheelbase * chassisLength / (2 * model.length) : rearAxle;
    const road = s => domain.pavement(x + s * matrix[8], z + s * matrix[10], true, car.y + .65);
    const front = road(axle), rear = road(-axle), center = (front + rear) / 2;
    if (Math.abs(center - y) < .65)
      return { x, y: center, z, pitch: Math.atan2(front - rear, 2 * axle * Math.cos(car.pitch)) };
  }
  return { x, y, z, pitch: car.pitch };
}

function tyreGround(domain, car) {
  if (!car.grounded || !(car.suspension?.[2] > 0) || !(car.suspension?.[3] > 0)) return undefined;
  const y = domain.pavement(car.x, car.z, true);
  if (y === undefined) return undefined;
  const cos = Math.cos(car.yaw), sin = Math.sin(car.yaw);
  for (const side of [-rearTrack / 2, rearTrack / 2]) {
    const rear = domain.pavement(car.x - rearAxle * sin + side * cos, car.z - rearAxle * cos - side * sin, true);
    const height = car.y - rearAxle * Math.sin(car.pitch ?? 0) + side * Math.sin(car.roll ?? 0) - rear;
    if (!(height > -.3 && height < 1.38)) return undefined;
  }
  return y;
}

function warped(a, b, elapsed) {
  const dt = Math.max(0, Math.min(.25, elapsed));
  const speed = Math.max(Math.abs(a.speed ?? 0), Math.abs(b.speed ?? 0));
  return d2(a.x, a.z, b.x, b.z) > (.85 + (5 + 1.35 * speed) * dt) ** 2 || Math.abs(a.y - b.y) > 1 + 18 * dt;
}

function slipFromMotion(frame, last) {
  const p = frame.player;
  if (Number.isFinite(p.lateralSlip)) return p.lateralSlip;
  if (Number.isFinite(p.slip)) return p.slip;
  if (!last?.onAsphalt || frame.seconds <= last.seconds) return 0;
  const elapsed = frame.poseSeconds - last.poseSeconds;
  if (!(elapsed > 0 && elapsed <= .25)) return 0;
  const a = last.player, turn = Math.atan2(Math.sin(p.yaw - a.yaw), Math.cos(p.yaw - a.yaw));
  const yaw = a.yaw + turn / 2;
  return ((p.x - a.x) * Math.cos(yaw) - (p.z - a.z) * Math.sin(yaw)) / elapsed;
}

function motion(history, id, p, seconds, walking) {
  const speed = p.speed;
  let m = history.get(id);
  if (!m) history.set(id, m = { x: p.x, y: p.y, z: p.z, seconds, distance: 0, speed: 0 });
  if (seconds > m.seconds) {
    const dt = seconds - m.seconds, dx = p.x - m.x, dz = p.z - m.z, step = Math.hypot(dx, dz);
    if (dt <= .25 && (walking ? step <= 3 * dt + .05 : !warped(m, p, dt))) {
      m.distance += walking ? step : step * (Math.sign(speed || dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw)) || 1);
      m.speed = step / dt;
    } else m.speed = 0;
    Object.assign(m, { x: p.x, y: p.y, z: p.z, seconds });
  }
  if (Number.isFinite(p.distance)) m.distance = p.distance;
  if (Number.isFinite(speed)) m.speed = speed;
  return m;
}

function trim(history, drawGroups, idOf) {
  if (history.size <= drawGroups.length) return;
  const ids = new Set(drawGroups.map(idOf));
  for (const id of history.keys()) if (!ids.has(id)) history.delete(id);
}

function release(group, materials = true) {
  const shapes = new Set(), finishes = new Set();
  group.removeFromParent();
  group.traverse(node => {
    if (node.isInstancedMesh) node.dispose();
    if (node.geometry) shapes.add(node.geometry);
    if (materials && node.material) for (const m of [].concat(node.material)) finishes.add(m);
  });
  for (const g of shapes) g.dispose();
  for (const m of finishes) m.dispose();
}

export function createCityOutdoor(GE, { studio, root, high, lighting, assets }) {
  let world, domain, previous, lastTyre, reduced = false, disposed = false;
  const branch = new GE.Group();
  branch.name = 'Meridian / outdoor';
  branch.visible = false;
  root.add(branch);
  function layer(name) {
    const group = new GE.Group();
    group.name = name;
    branch.add(group);
    return group;
  }
  const skidRoot = layer('Meridian / tyre contacts'), dressing = layer('Meridian / roadside fixtures');
  const litterRoot = layer('Meridian / litter'), weedRoot = layer('Meridian / foliage');
  const figureRoot = layer('Meridian / native pedestrians'), fleetRoot = layer('Meridian / native traffic');
  const skidStudio = { ...studio, root: skidRoot, high };
  const trails = GE.skids(skidStudio, (x, z) => domain?.pavement(x, -z, true) ?? noContact);
  const motionPreference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const trafficHistory = new Map(), walkingHistory = new Map(), replaced = new Set();
  const dressingCells = new Map(), maxFigures = 21;
  let anchorX = Infinity, anchorZ = Infinity, litter, weeds, weatherTime, weatherDirty = true;
  let figures, fleet, figureError, fleetError, fleetPending = false;
  let figureCount = 0, fleetCount = 0, parkedCount = 0, nearbyParking = empty;
  const stone = GE.DressingBatch && new GE.MeshStandardMaterial({ name: 'Meridian / planter stone',
    color: 0x6d6a59, roughness: .94 });

  if (GE.createFigures) {
    try {
      figures = GE.createFigures(figureRoot, high, maxFigures);
      lighting?.bind(figureRoot);
    } catch (error) { figureError = String(error); }
  }
  async function loadFleet() {
    if (!GE.buildOutdoorAutomobiles || disposed || fleetPending) return;
    const detail = high;
    fleetPending = true;
    const yieldFrame = globalThis.requestAnimationFrame &&
      (() => new Promise(resolve => globalThis.requestAnimationFrame(resolve)));
    try {
      const result = await GE.buildOutdoorAutomobiles({ ...studio, root: fleetRoot, high: detail }, yieldFrame, assets);
      if (disposed || high !== detail) result.dispose();
      else {
        fleet = result;
        lighting?.bind(fleetRoot);
      }
    } catch (error) {
      if (!disposed && high === detail) fleetError = String(error);
    } finally {
      fleetPending = false;
      if (high !== detail) void loadFleet();
    }
  }
  void loadFleet();

  function clearDressing() {
    for (const group of dressingCells.values()) release(group, false);
    dressingCells.clear();
    nearbyParking = empty;
  }

  function refreshDressing(x, z) {
    anchorX = x; anchorZ = z;
    // Include the chase camera offset and the distance to the next refresh.
    nearbyParking = domain.parking.near(x, z, high ? 210 : 157).flatMap(cell => cell.items)
      .sort((a, b) => d2(a.x, -a.z, x, z) - d2(b.x, -b.z, x, z));
    if (!stone) return;
    const cells = domain.plants.near(x, z, high ? 88 : 62)
      .sort((a, b) => d2(a.x, a.z, x, z) - d2(b.x, b.z, x, z)).slice(0, high ? 9 : 5);
    const needed = new Set(cells.map(cell => cell.id));
    for (const [id, group] of dressingCells) if (!needed.has(id)) {
      release(group, false);
      dressingCells.delete(id);
    }
    for (const cell of cells) if (!dressingCells.has(cell.id)) {
      const group = new GE.Group(), batch = new GE.DressingBatch();
      for (const p of cell.items)
        batch.cylinder(stone, [p.x, p.y + .055, -p.z], .35 * p.size, .11, [0, 1, 0], 8);
      batch.finish(group, `Meridian / verge ${cell.id}`);
      dressing.add(group);
      dressingCells.set(cell.id, group);
    }
  }

  function disposeWeather() {
    litter?.dispose?.();
    weeds?.dispose?.();
    litter = weeds = undefined;
    weatherTime = undefined;
  }

  function prepareWeather() {
    disposeWeather();
    const ground = (x, z) => domain.heightAt(x, -z), blocked = (x, z, y) => domain.blocked(x, -z, y);
    const open = (x, z) => !blocked(x, z, ground(x, z));
    litter = GE.buildStreetLitter?.({ ...studio, root: litterRoot, high }, { ground, blocked, open }, domain.sources,
      high ? 42 : 32);
    weeds = GE.buildStreetWeeds?.({ ...studio, root: weedRoot, high }, domain.anchors, ground,
      (x, z) => !open(x, z) || domain.pavement(x, -z) !== undefined, high ? 45 : 34, 1.65);
    weatherDirty = false;
  }

  function drawLife(frame, camera, rearViews) {
    const submitted = [];
    figureRoot.visible = fleetRoot.visible = false;
    figureCount = fleetCount = parkedCount = 0;
    const eye = { x: frame.eye[0], y: frame.eye[1], z: -frame.eye[2] };
    const canPeople = figures && !figureError, canCars = fleet && camera && !fleetError;
    try {
      if (canPeople) figures.begin(frame.seconds, eye);
      for (const { walker, draws } of frame.pedestrians) {
        const m = motion(walkingHistory, walker.id, walker, frame.seconds, true);
        if (!canPeople || figureCount >= (high ? maxFigures : 11) ||
            d2(walker.x, -walker.z, eye.x, eye.z) > (high ? 90 : 62) ** 2) continue;
        figures.place({ id: seedFor(walker.id), x: walker.x, y: walker.y, z: -walker.z, yaw: walker.yaw,
          speed: m.speed, distance: m.distance });
        submitted.push(...draws);
        figureCount++;
      }
      if (canPeople) {
        figures.end();
        figureRoot.visible = true;
        for (const draw of submitted) replaced.add(draw);
      }
    } catch (error) { figureError = String(error); figureCount = 0; }
    submitted.length = 0;
    try {
      const range = high ? 185 : 132;
      if (canCars) fleet.begin(camera, range, frame.seconds, rearViews);
      for (const { actor, matrix, draws } of frame.traffic) {
        const car = actor.car, m = motion(trafficHistory, actor.id, car, frame.seconds, false);
        const kind = kinds[actor.style] ?? 'hatch', model = GE.automobileSize?.[kind];
        if (!canCars || !model) continue;
        const scale = [chassisWidth / model.width, roofHeight / model.height, chassisLength / model.length];
        const at = fleetPose(domain, car, matrix, model);
        const paint = fleet.place(kind, seedFor(actor.id), at.x, at.y, -at.z, car.yaw, at.pitch, car.roll, m.distance, car.braking ?? false,
          { speed: m.speed, steer: car.steer * .5, driverId: seedFor(`driver/${actor.id}`), seconds: frame.seconds, scale });
        if (!Number.isFinite(paint)) continue;
        submitted.push(...draws);
        fleetCount++;
      }
      if (canCars) {
        // Native submissions always have priority. Undefined travel selects
        // the engine's unoccupied, unlit parking pose and its tyre footprint.
        for (const spot of nearbyParking) {
          if (parkedCount >= (high ? 30 : 18)) break;
          const { kind, id, x, y, z, yaw } = spot;
          if (!GE.automobileSize?.[kind] || d2(x, z, eye.x, eye.z) > range * range || occupied(spot, frame, eye)) continue;
          if (Number.isFinite(fleet.place(kind, id, x, y, z, yaw, 0, 0, undefined))) parkedCount++;
        }
        fleet.finish();
        fleetRoot.visible = true;
        for (const draw of submitted) replaced.add(draw);
      }
    } catch (error) { fleetError = String(error); fleetCount = parkedCount = 0; }
    trim(walkingHistory, frame.pedestrians, ({ walker }) => walker.id);
    trim(trafficHistory, frame.traffic, ({ actor }) => actor.id);
  }

  function clear() {
    if (previous) trails(undefined, previous.seconds * 60, reduced);
    litter?.reset?.();
    previous = lastTyre = undefined;
    trafficHistory.clear();
    walkingHistory.clear();
    weatherTime = undefined;
    anchorX = anchorZ = Infinity;
    clearDressing();
  }

  return {
    update(frame, camera, rearViews) {
      replaced.clear();
      if (disposed) return;
      branch.visible = !!frame;
      if (!frame) {
        if (previous) {
          clear();
          disposeWeather();
          weatherDirty = true;
        }
        figureCount = fleetCount = parkedCount = 0;
        return;
      }
      const freshWorld = world !== frame.world, seconds = frame.seconds;
      const restart = freshWorld || previous && (seconds < previous.seconds ||
        (frame.phase === 'ready' && previous.phase !== 'ready'));
      if (restart) clear();
      if (freshWorld) {
        world = frame.world;
        domain = cityDomain(world);
        weatherDirty = true;
      }
      const rebuild = weatherDirty;
      if (rebuild) prepareWeather();
      const p = frame.player, elapsed = seconds - previous?.seconds;
      const cut = previous && (frame.recoveries !== previous.recoveries || warped(previous.player, p, elapsed));
      const reduce = !!motionPreference?.matches, changedMotion = reduce !== reduced;
      reduced = reduce;
      if (cut || changedMotion) litter?.reset?.();
      const floor = tyreGround(domain, p);
      const onAsphalt = frame.phase === 'racing' && floor !== undefined;
      if (cut) trails(undefined, seconds * 60, reduced);
      if (!previous || elapsed > 0 || cut) {
        lastTyre = { x: p.x, y: floor ?? p.y - rideHeight, z: -p.z, yaw: p.yaw,
          speed: p.speed, slip: onAsphalt && !cut ? slipFromMotion(frame, previous) : 0, axle: rearAxle, track: rearTrack };
        // Zero slip lifts the links while leaving the engine's existing rings to fade.
        if (!cut) trails(lastTyre, seconds * 60, reduced);
        previous = { seconds, poseSeconds: frame.poseSeconds, recoveries: frame.recoveries, phase: frame.phase, player: p, onAsphalt };
      } else if (changedMotion) trails(lastTyre, seconds * 60, reduced);
      if (cut || d2(p.x, p.z, anchorX, anchorZ) >= 9 ** 2) refreshDressing(p.x, p.z);
      if (rebuild || elapsed !== 0 || cut || changedMotion) {
        weatherTime = reduced ? weatherTime ?? seconds : seconds;
        litter?.(p.x, floor ?? p.y - rideHeight, -p.z, weatherTime);
        weeds?.(p.x, -p.z, weatherTime);
      }
      drawLife(frame, camera, rearViews);
    },
    renderReflections(renderer, scene, frame) {
      if (!high || !frame || !fleetRoot.visible || !fleet?.probe) return;
      // The fleet selects at most one nearby car and clears its prior reflection on an empty selection.
      fleet.probe.render(renderer, scene, studio.root, frame.seconds * 60, frame.phase !== 'racing');
    },
    replaces(draw) { return replaced.has(draw); },
    setQuality(nextHigh) {
      if (high === nextHigh) return;
      high = skidStudio.high = nextHigh;
      anchorX = anchorZ = Infinity;
      weatherDirty = true;
      // The engine fixes the probe, LOD and eligibility at construction. Use Racer's draws during the swap.
      fleet?.dispose();
      fleet = fleetError = undefined;
      fleetRoot.visible = false;
      fleetCount = parkedCount = 0;
      void loadFleet();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      replaced.clear();
      clear();
      disposeWeather();
      world = domain = undefined;
      figureCount = fleetCount = parkedCount = 0;
      if (figures) { figures.dispose(); figureRoot.removeFromParent(); }
      if (fleet || fleetPending) { fleet?.dispose(); fleetRoot.removeFromParent(); }
      stone?.dispose();
      release(branch);
    },
    diagnostics() {
      const active = !disposed && branch.visible;
      const instances = suffix => active ? skidRoot.children.find(node => node.name.endsWith(suffix))?.geometry.instanceCount ?? 0 : 0;
      const litterParts = active ? litterRoot.children.filter(node => node.count > 0 && litterNames.has(node.name)) : empty;
      const weeds = active ? weedRoot.children.filter(node => node.count > 0) : empty;
      const debrisPose = litterParts[0]?.instanceMatrix.array;
      let foliageWind = null, foliage = 0;
      for (const mesh of weeds) {
        const bend = mesh.geometry.getAttribute('weedBend')?.array;
        if (!bend) continue;
        for (let i = 0; i < mesh.count * 3; i += 3) if (bend[i + 2] > 0) {
          foliage++;
          foliageWind ??= [bend[i], bend[i + 1]];
        }
      }
      return { active, seconds: previous?.seconds ?? null, lateralSlip: lastTyre?.slip ?? 0,
        tyreMarks: instances('/ rubber'), tyreMist: instances('/ tyre mist'),
        debris: litterParts.reduce((sum, mesh) => sum + mesh.count, 0), debrisSample: debrisPose ? Array.from(debrisPose.slice(12, 15)) : null,
        foliage, foliageWind,
        dressingBlocks: dressingCells.size, pedestrians: figureCount, automobiles: fleetCount, parkedAutomobiles: parkedCount,
        reflectionActive: active && high && fleetRoot.visible && fleet?.probe?.uniforms.flankOrigin.value.w > 0,
        replacedDraws: replaced.size, fleetPending, figureError, fleetError };
    },
  };
}
