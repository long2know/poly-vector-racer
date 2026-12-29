import { buildExterior, buildWheel, tyreRadius, vehicles } from './racer-vehicle-body.js';
import { buildCockpit, buildInstruments, buildMirrorPanes, buildPlate, buildSteering } from './racer-vehicle-cockpit.js';
import { buildDriver } from './racer-vehicle-driver.js';
import { createVehicleContact } from './racer-vehicle-contact.js';
import { createTyreShadows } from './racer-tyre-shadows.js';

function workshop(GE, high, rival) {
  const instruments = rival ? null : buildInstruments(GE), plate = buildPlate(GE);
  const surface = { vertexColors: true, side: GE.DoubleSide };
  const finishes = {
    paint: new GE.MeshPhysicalMaterial({ ...surface, roughness: .285, metalness: .53,
      clearcoat: .94, clearcoatRoughness: .125 }),
    polish: new GE.MeshPhysicalMaterial({ ...surface, roughness: .16, metalness: .64,
      clearcoat: .91, clearcoatRoughness: .087 }),
    glass: new GE.MeshPhysicalMaterial({ ...surface, side: GE.FrontSide, transparent: true, depthWrite: false,
      opacity: .51, roughness: .105, metalness: .23, clearcoat: 1, clearcoatRoughness: .074 }),
    lens: new GE.MeshPhysicalMaterial({ ...surface, side: GE.FrontSide, transparent: true, depthWrite: false,
      opacity: .27, roughness: .145, metalness: .13, clearcoat: 1, clearcoatRoughness: .09 }),
    metal: new GE.MeshStandardMaterial({ ...surface, roughness: .285, metalness: .75 }),
    trim: new GE.MeshStandardMaterial({ ...surface, roughness: .69 }),
    hide: new GE.MeshStandardMaterial({ ...surface, roughness: .72 }),
    fabric: new GE.MeshStandardMaterial({ ...surface, roughness: .86 }),
    led: new GE.MeshBasicMaterial({ ...surface, toneMapped: false }),
    plate: new GE.MeshStandardMaterial({ ...surface, roughness: .46, map: plate }),
  };
  if (instruments) finishes.instruments = new GE.MeshBasicMaterial({ ...surface, map: instruments.map, toneMapped: false });
  const enamel = GE.makeResponse(823, 'paint', high ? 4 : 2);
  const grain = GE.makeResponse(877, 'plaster', high ? 4 : 2);
  const wear = GE.makeWeather(892, high ? 4 : 2);
  GE.applyOutdoorResponse(finishes.paint, enamel, wear, .14);
  GE.applyOutdoorResponse(finishes.hide, grain, undefined, .67);
  GE.applyOutdoorResponse(finishes.fabric, grain, undefined, 1.1);
  for (const [key, material] of Object.entries(finishes)) material.name = `Racer / vehicle ${key}`;
  const textures = [enamel, grain, wear, plate, instruments?.map].filter(Boolean);
  return {
    finishes, instruments,
    setQuality(detail) {
      for (const texture of textures) {
        texture.anisotropy = detail ? 4 : 2;
        texture.needsUpdate = true;
      }
    },
    dispose() {
      for (const material of Object.values(finishes)) material.dispose();
      for (const texture of textures) texture.dispose();
    },
  };
}

export function createRacerVehicles(GE, options) {
  return createRig(GE, options, false);
}

// A rival is a separate scene actor, not part of the six player draws
// hidden during live mirror renders. Allocate its finishes only in a race.
export function withRaceRival(GE, options, detail) {
  let rig, high = options.high, disposed = false;
  return {
    update(frame, eye) {
      if (disposed) return;
      detail.update(frame, eye);
      if (frame?.rival) rig ??= createRig(GE, { ...options, high }, true);
      rig?.update(frame?.rival ? { ...frame, player: frame.rival.car, vehicle: frame.rival } : null);
    },
    replaces(draw) { return !!rig?.replaces(draw) || detail.replaces(draw); },
    setQuality(next) {
      high = next;
      detail.setQuality(next);
      rig?.setQuality(next);
    },
    diagnostics() {
      const rival = rig?.diagnostics();
      return { ...detail.diagnostics(), rival: rival?.active ? rival : null };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      rig?.dispose();
      detail.dispose();
    },
  };
}

function createRig(GE, { studio, root = studio.root, high = studio.high, lighting, sourceFor }, rival) {
  const branch = new GE.Group(), replaced = new Set(), cache = new Map();
  const shadows = createTyreShadows(GE), ground = createVehicleContact(GE, sourceFor, shadows);
  const reflection = new GE.Matrix4().makeScale(1, 1, -1);
  const smallWheel = new GE.Vector3(.59, .59, .59);
  branch.name = rival ? 'Racer / rival' : 'Racer / player';
  branch.visible = false;
  root.add(branch);

  function mount(name) {
    const node = new GE.Group();
    node.name = rival ? `Racer / rival ${name}` : `Racer / ${name}`;
    node.matrixAutoUpdate = false;
    branch.add(node);
    return node;
  }
  const chassis = mount('body pose'), steering = rival ? null : mount('steering pose');
  const wheels = Array.from({ length: 4 }, (_, i) => mount(`wheel pose ${i}`));
  branch.add(shadows.mesh);
  let kit, activeStyle, mode, reading, driver, mirrors, panes, support, disposed = false;

  function part(key, build) {
    if (!cache.has(key)) {
      const model = build(GE, kit.finishes);
      // The shared lighting owns the street/sky reflection and its textures.
      lighting?.bind(model);
      cache.set(key, model);
    }
    return cache.get(key);
  }

  function select(style, cockpit) {
    if (!kit) {
      kit = workshop(GE, high, rival);
      const wheel = part('wheel', buildWheel);
      wheels.forEach((mount, i) => {
        const instance = wheel.clone();
        instance.scale.x = i % 2 ? 1 : -1;
        mount.add(instance);
      });
    }
    kit.finishes.paint.color.setHex(rival ? 0x12bde4 : vehicles[style].color);
    const body = cockpit ? part('cockpit', buildCockpit)
      : part(style, (engine, finishes) => buildExterior(engine, finishes, style));
    chassis.clear().add(body);
    activeStyle = style;
    if (rival) return;
    const helm = part(cockpit ? 'driver' : 'column', (engine, finishes) => {
      const wheel = buildSteering(engine, finishes, cockpit);
      if (cockpit) {
        driver = buildDriver(engine, finishes);
        wheel.add(driver.model);
      }
      return wheel;
    });
    steering.clear().add(helm);
  }

  function pose(node, draw) {
    node.matrix.fromArray(draw.model).premultiply(reflection).multiply(reflection);
    node.matrixWorldNeedsUpdate = true;
    replaced.add(draw);
  }

  // GE owns the three live materials and render targets; the car owns only
  // the aperture meshes. Never pass the live materials to the lighting kit.
  function mountMirrors() {
    if (mirrors) return;
    mirrors = GE.createOutdoorMirrors(high);
    panes = buildMirrorPanes(GE, mirrors);
    cache.get('cockpit').add(panes);
  }

  function releaseMirrors() {
    if (!mirrors) return;
    panes.removeFromParent();
    panes.traverse(node => node.geometry?.dispose());
    mirrors.dispose();
    panes = mirrors = null;
  }

  // The old draw rig is sized for outboard buggy wheels (1.06 m offset,
  // .52 m radius). Inset the hubs and keep the same tyre contact height.
  // Offsets are in sprung body axes, not the rotating, steering wheel axes.
  function fit(node, dx, dy) {
    const body = chassis.matrix.elements, m = node.matrix.elements;
    for (let i = 0; i < 3; i++) m[12 + i] += dx * body[i] + dy * body[4 + i];
  }

  // A crash can finish on a corner or the roof, with all springs unloaded.
  // Measure the actual low vertex against the native grass quad, including
  // the brief rebound, rather than assuming a whole car fits below its COM.
  function clearRunout({ player, land, track, world, yard }) {
    if (world || yard || !track?.points?.length || !player.suspension?.every(s => s === 0)) return;
    const turf = sourceFor?.(land) ?? land?.vertices;
    if (turf?.[9] !== 3 || player.y < turf[1] || player.y - turf[1] > 3 ||
        player.x < turf[0] || player.x > turf[20] || player.z < turf[2] || player.z > turf[22]) return;
    branch.updateMatrixWorld(true);
    const lowest = mount => {
      let low = Infinity;
      mount.traverse(node => {
        if (!node.isMesh) return;
        const m = node.matrixWorld.elements, vertices = node.geometry.attributes.position.array;
        for (let i = 0; i < vertices.length; i += 3)
          low = Math.min(low, m[13] + m[1] * vertices[i] + m[5] * vertices[i + 1] + m[9] * vertices[i + 2]);
      });
      return low;
    };
    const bottoms = wheels.map(lowest), low = Math.min(lowest(chassis), ...bottoms);
    if (low >= turf[1]) return;
    for (const mount of branch.children) {
      if (mount === shadows.mesh) continue;
      mount.matrix.elements[13] += turf[1] - low;
      mount.matrixWorldNeedsUpdate = true;
    }
    support.contacts = player.grounded ? bottoms.filter(y => y - low < .002).length : 0;
  }

  return {
    update(frame) {
      replaced.clear();
      const car = frame?.vehicle;
      branch.visible = false;
      if (disposed || !frame?.player || !car || !Object.hasOwn(vehicles, car.style) ||
          !car.body?.model || (!rival && !car.steering?.model) || car.wheels?.length !== 4 ||
          !car.wheels.every(draw => draw?.model)) return;
      const cockpit = !rival && car.mode === 'cockpit';
      if (activeStyle !== car.style || cockpit !== (mode === 'cockpit')) select(car.style, cockpit);
      mode = car.mode;
      pose(chassis, car.body);
      if (steering) pose(steering, car.steering);
      if (cockpit) {
        mountMirrors();
        driver.update(chassis.matrix, steering.matrix);
      } else if (steering) {
        steering.matrix.scale(smallWheel);
        fit(steering, 0, -.33);
      }
      for (let i = 0; i < wheels.length; i++) {
        pose(wheels[i], car.wheels[i]);
        fit(wheels[i], (i % 2 ? -1 : 1) * (i < 2 ? .206 : .175), tyreRadius - .52);
      }
      support = ground(frame, wheels);
      if (!cockpit && support.bodyLift > 0) {
        fit(chassis, 0, support.bodyLift);
        if (steering) fit(steering, 0, support.bodyLift);
      }
      if (!cockpit) clearRunout(frame);
      reading = cockpit ? kit.instruments.update(frame.player) : null;
      branch.visible = true;
    },
    rearViews() {
      if (!branch.visible || mode !== 'cockpit') return;
      mountMirrors();
      const view = mirrors.view?.(chassis.matrix);
      if (view) return [view];
    },
    renderMirrors(renderer, scene, seconds, frozen) {
      if (!branch.visible || mode !== 'cockpit') return;
      mountMirrors();
      branch.visible = false;
      try {
        mirrors.render(renderer, scene, chassis.matrix, seconds * 60, frozen);
      } finally {
        branch.visible = true;
      }
    },
    replaces(draw) { return replaced.has(draw); },
    setQuality(nextHigh) {
      if (high === nextHigh || disposed) return;
      high = nextHigh;
      releaseMirrors();
      kit?.setQuality(high);
    },
    diagnostics() {
      return { active: branch.visible, style: branch.visible ? activeStyle : null, mode: branch.visible ? mode : null,
        wheels: branch.visible ? wheels.length : 0, instruments: branch.visible ? reading : null,
        replacedDraws: replaced.size, ...(branch.visible && support) };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      branch.visible = false;
      branch.removeFromParent();
      replaced.clear();
      releaseMirrors();
      shadows.dispose();
      for (const model of cache.values()) model.traverse(node => node.geometry?.dispose());
      cache.clear();
      kit?.dispose();
    },
  };
}
