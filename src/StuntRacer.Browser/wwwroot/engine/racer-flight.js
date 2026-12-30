import { airframes } from '../flight-airframes.js';
import { createFlightActivity } from './racer-flight-activity.js';
import { buildAircraft, buildFlightGear } from './racer-flight-aircraft.js';
import { buildFlightCockpit, flightInstruments } from './racer-flight-cockpit.js';
import { buildRangeTarget, createFlightScenery } from './racer-flight-scenery.js';

function workshop(GE, high) {
  const sheet = { vertexColors: true, side: GE.DoubleSide };
  const instruments = flightInstruments(GE);
  const finishes = {
    skin: new GE.MeshPhysicalMaterial({ ...sheet, metalness: .34, roughness: .41,
      clearcoat: .38, clearcoatRoughness: .21 }),
    metal: new GE.MeshStandardMaterial({ ...sheet, metalness: .69, roughness: .33 }),
    trim: new GE.MeshStandardMaterial({ ...sheet, roughness: .78 }),
    glass: new GE.MeshPhysicalMaterial({ ...sheet, side: GE.FrontSide, clearcoat: 1, clearcoatRoughness: .084,
      roughness: .137, metalness: .22, transparent: true, opacity: .54, depthWrite: false }),
    lights: new GE.MeshBasicMaterial({ ...sheet, toneMapped: false }),
    plume: new GE.MeshBasicMaterial({ ...sheet, transparent: true, opacity: .47, depthWrite: false,
      toneMapped: false, forceSinglePass: true }),
    screens: new GE.MeshBasicMaterial({ ...sheet, map: instruments.map ?? null, toneMapped: false }),
  };
  for (const [key, m] of Object.entries(finishes)) m.name = `Flight / ${key}`;
  const maps = [GE.makeWeather(285, high ? 4 : 2)];
  for (const [key, profile, strength] of [['skin', 'paint', .23], ['metal', 'metal', .32], ['trim', 'plaster', .41]]) {
    const map = GE.makeResponse(517 + maps.length, profile, high ? 4 : 2);
    maps.push(map);
    GE.applyOutdoorResponse(finishes[key], map, maps[0], strength);
  }
  return {
    finishes, instruments,
    setQuality(next) {
      for (const map of maps) {
        map.anisotropy = next ? 4 : 2;
        map.needsUpdate = true;
      }
    },
    dispose() {
      for (const material of Object.values(finishes)) material.dispose();
      for (const texture of maps) texture.dispose();
      instruments.map?.dispose();
    },
  };
}

export function createRacerFlight(GE, { studio, root = studio.root, high = studio?.high ?? true, lighting, assets, sourceFor }) {
  const branch = new GE.Group(), body = new GE.Group(), replaced = new Set();
  const reflection = new GE.Matrix4().makeScale(1, 1, -1);
  const targets = new Map(), traffic = [];
  branch.name = 'Flight / outdoor';
  body.name = 'Flight / aircraft pose';
  branch.visible = false;
  branch.add(body);
  root.add(branch);
  let kit, aircraft, cockpit, reading, scenery, activity, flight, disposed = false;

  function releasePlane() {
    if (!aircraft) return;
    for (const copy of traffic) copy.removeFromParent();
    traffic.length = 0;
    for (const model of [aircraft.forebody, aircraft.surfaces, aircraft.gear, aircraft.flame]) {
      model.removeFromParent();
      model.traverse(node => node.geometry?.dispose());
    }
    aircraft = null;
  }

  function select(id, clearance) {
    if (aircraft?.id === id && aircraft.clearance === clearance) return;
    releasePlane();
    aircraft = { id, clearance, ...buildAircraft(GE, kit.finishes, id),
      gear: buildFlightGear(GE, kit.finishes, id, clearance) };
    body.add(aircraft.forebody, aircraft.surfaces, aircraft.flame);
    branch.add(aircraft.gear);
    lighting?.bind(body);
    lighting?.bind(aircraft.gear);
  }

  function place(model, draw) {
    model.visible = Boolean(draw);
    if (!draw) return;
    // The part builder already reflected its local coordinates, so apply S M S.
    model.matrixAutoUpdate = false;
    model.matrix.fromArray(draw.model).premultiply(reflection).multiply(reflection);
    model.matrixWorldNeedsUpdate = true;
    replaced.add(draw);
  }

  function updateTraffic() {
    for (let i = 0; i < flight.traffic.length; i++) {
      if (!traffic[i]) {
        const copy = new GE.Group();
        copy.name = 'Flight / ambient aircraft';
        copy.add(aircraft.forebody.clone(), aircraft.surfaces.clone());
        copy.traverse(node => { node.visible = true; node.castShadow = false; });
        branch.add(copy);
        traffic.push(copy);
      }
      place(traffic[i], flight.traffic[i]);
    }
    for (let i = flight.traffic.length; i < traffic.length; i++) traffic[i].visible = false;
    for (const target of targets.values()) target.visible = false;
    for (const { kind, lit, draw } of flight.targets ?? []) {
      const key = `${kind}/${lit}`;
      if (!targets.has(key)) {
        const model = buildRangeTarget(GE, kit.finishes, kind, lit);
        lighting?.bind(model);
        branch.add(model);
        targets.set(key, model);
      }
      place(targets.get(key), draw);
    }
  }

  return {
    update(frame, eye) {
      replaced.clear();
      branch.visible = false;
      flight = reading = null;
      const onApron = eye && (frame?.flight?.serviceCars?.length || frame?.flight?.groundCrew?.length);
      if (activity && (!onApron || activity.world !== frame.world)) {
        activity.dispose();
        activity = null;
      }
      if (disposed || !frame?.player || !frame.flight?.body?.model || !Object.hasOwn(airframes, frame.flight.id)) return;
      flight = frame.flight;
      kit ??= workshop(GE, high);
      scenery ??= createFlightScenery(GE, branch, lighting, assets, sourceFor);
      select(flight.id, frame.world.gearClearance ?? 2.4);
      const inside = flight.mode === 'cockpit';
      if (inside && !cockpit) {
        cockpit = buildFlightCockpit(GE, kit.finishes, flight);
        lighting?.bind(cockpit);
        body.add(cockpit);
      }
      place(body, flight.body);
      // Keep the wings in side and aft cockpit views without an exterior
      // canopy or pilot over the eye. Leave the HUD glass and live needles alone.
      aircraft.forebody.visible = !inside;
      if (cockpit) cockpit.visible = inside;
      if (inside) reading = kit.instruments.update(frame);
      if (flight.canopy) replaced.add(flight.canopy);
      aircraft.flame.visible = Boolean(flight.flame);
      if (flight.flame) replaced.add(flight.flame);
      place(aircraft.gear, flight.gear);
      updateTraffic();
      if (onApron) {
        activity ??= createFlightActivity(GE, { studio, root: branch, high, lighting, assets, world: frame.world });
        activity.update(frame, eye, replaced);
      }
      const original = scenery.update(frame, eye, high, replaced);
      if (original) {
        // The native ground draw owns the water polygons, landing pads and paint.
        replaced.add(original.base);
        if (original.buildings) replaced.add(original.buildings);
      }
      if (flight.islands) {
        replaced.add(flight.islands.ground);
        if (flight.islands.buildings) replaced.add(flight.islands.buildings);
      }
      branch.visible = true;
    },
    replaces(draw) { return replaced.has(draw); },
    diagnostics() {
      return { active: branch.visible, aircraftId: flight?.id ?? null, mode: flight?.mode ?? null,
        view: flight?.view ?? null, gear: reading?.gear ?? Boolean(flight?.gear),
        afterburner: reading?.afterburner ?? Boolean(flight?.flame),
        instruments: reading, replacedDraws: replaced.size, traffic: flight?.traffic.length ?? 0,
        serviceCars: 0, servicePending: false, serviceError: null, groundCrew: 0, ...activity?.stats,
        targets: flight?.targets?.length ?? 0, ...scenery?.diagnostics() };
    },
    setQuality(nextHigh) {
      if (high === nextHigh || disposed) return;
      high = nextHigh;
      kit?.setQuality(high);
      activity?.setQuality(high);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      branch.visible = false;
      branch.removeFromParent();
      replaced.clear();
      releasePlane();
      activity?.dispose();
      scenery?.dispose();
      for (const model of targets.values()) model.traverse(node => node.geometry?.dispose());
      targets.clear();
      cockpit?.traverse(node => node.geometry?.dispose());
      kit?.dispose();
      branch.clear();
      body.clear();
      flight = reading = kit = cockpit = scenery = activity = null;
    },
  };
}
