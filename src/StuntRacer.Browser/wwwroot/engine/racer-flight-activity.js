const phaseRate = 7, walkingSpeed = 1.1, crewCapacity = 8;

function seed(id) {
  let value = 0;
  for (const c of String(id)) value = Math.imul(value, 31) + c.charCodeAt(0);
  return value >>> 0;
}

// FlightAmbientSimulation interpolates between Original's 8 Hz ticks. Measure
// travel from those poses, including both legs of a right-angle apron turn.
function motion(history, actor, seconds) {
  let m = history.get(actor.id);
  if (!m || seconds < m.seconds) {
    m = { id: seed(actor.id), distance: 0, speed: 0 };
    history.set(actor.id, m);
  } else if (seconds > m.seconds) {
    const dt = seconds - m.seconds, dx = actor.x - m.x, dz = actor.z - m.z;
    const s = Math.sin(actor.yaw), c = Math.cos(actor.yaw);
    const step = dx * s + dz * c + Math.abs(dx * c - dz * s);
    if (Math.abs(step) <= dt * 20 + .01) {
      m.distance += step;
      m.speed = step / dt;
    } else m.speed = 0;
  }
  m.x = actor.x; m.z = actor.z; m.seconds = seconds;
  return m;
}

export function createFlightActivity(GE, { studio, root, high, lighting, assets, world }) {
  const cars = new GE.Group(), crew = new GE.Group(), history = new Map(), submitted = [];
  const stats = { serviceCars: 0, servicePending: false, serviceError: null, groundCrew: 0, crewError: null };
  const yellow = new GE.Color(0xd98f1f), model = GE.automobileSize?.hatch;
  // makeServiceCar's outside tyre width, roof height and body length. Both
  // models put the origin on the apron, not at a sprung centre of mass.
  const scale = model && [1.94 / model.width, 1.525 / model.height, 3.8 / model.length];
  cars.name = 'Flight / service cars';
  crew.name = 'Flight / ground crew';
  let fleet, shells, figures, disposed = false;

  function releaseCars() {
    cars.removeFromParent();
    fleet?.dispose();
    fleet = shells = null;
    stats.serviceCars = 0;
  }

  async function loadCars() {
    const detail = high;
    stats.servicePending = true;
    try {
      if (!model || !GE.buildOutdoorAutomobiles) throw new Error('Outdoor automobiles unavailable');
      const pause = globalThis.requestAnimationFrame && (() => new Promise(resolve => requestAnimationFrame(resolve)));
      const built = await GE.buildOutdoorAutomobiles({ ...studio, root: cars, high: detail }, pause, assets);
      if (disposed || detail !== high) return built.dispose();
      fleet = built;
      shells = cars.children.filter(mesh => mesh.isInstancedMesh && mesh.instanceColor);
      lighting?.bind(cars);
      root.add(cars);
    } catch (error) {
      if (!disposed && detail === high) {
        stats.serviceError = String(error);
        releaseCars();
      }
    } finally {
      stats.servicePending = false;
    }
  }

  function placeCars(entries, eye, seconds, replaced) {
    stats.serviceCars = 0;
    cars.visible = false;
    if (!entries?.length || stats.serviceError) return;
    if (!fleet && !stats.servicePending) void loadCars();
    submitted.length = 0;
    try {
      // The street default would cut the 260 m apron in half. Let the
      // flight camera's frustum and Outdoor's own near/far batches decide.
      fleet?.begin(eye, eye.far, seconds);
      for (const { actor, draw } of entries) {
        const m = motion(history, actor, seconds);
        if (!fleet) continue;
        const paint = fleet.place('hatch', m.id, actor.x, actor.y, -actor.z, actor.yaw, actor.pitch, actor.roll,
          m.distance / scale[2], false, { speed: m.speed, seconds, scale });
        if (Number.isFinite(paint)) submitted.push(draw);
      }
      if (!fleet) return;
      // Replace the random civilian paint only; retain the engine's trim,
      // glazing, running lights, driver, rolling wheels and tyre shadows.
      for (const mesh of shells) for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, yellow);
      fleet.finish();
      stats.serviceCars = submitted.length;
      cars.visible = submitted.length > 0;
      for (const draw of submitted) replaced.add(draw);
    } catch (error) {
      stats.serviceError = String(error);
      releaseCars();
    }
  }

  function placeCrew(entries, eye, seconds, replaced) {
    stats.groundCrew = 0;
    crew.visible = false;
    if (!entries?.length || stats.crewError) return;
    submitted.length = 0;
    try {
      if (!figures) {
        figures = GE.createFigures(crew, high, crewCapacity);
        lighting?.bind(crew);
        root.add(crew);
      }
      figures.begin(seconds, eye.position);
      for (const { actor, draws } of entries) {
        if (submitted.length === crewCapacity) break;
        const { x, y, z, yaw, phase } = actor;
        if (Math.hypot(x - eye.position.x, y - eye.position.y, z + eye.position.z) > (high ? 480 : 360)) continue;
        figures.place({ id: seed(actor.id), x, y, z: -z, yaw, speed: walkingSpeed,
          distance: walkingSpeed * (phase / phaseRate) });
        submitted.push(draws);
      }
      figures.end();
      stats.groundCrew = submitted.length;
      crew.visible = submitted.length > 0;
      for (const group of submitted) for (const draw of group) replaced.add(draw);
    } catch (error) { stats.crewError = String(error); }
  }

  function release() {
    releaseCars();
    crew.removeFromParent();
    figures?.dispose();
    figures = null;
    stats.groundCrew = 0;
    submitted.length = 0;
  }

  return {
    world, stats,
    update({ flight, seconds }, eye, replaced) {
      const phase = flight.serviceCars?.[0]?.actor.phase;
      const time = Number.isFinite(phase) ? phase / phaseRate : seconds;
      placeCars(flight.serviceCars, eye, time, replaced);
      placeCrew(flight.groundCrew, eye, time, replaced);
    },
    setQuality(next) {
      if (next === high) return;
      high = next;
      release();
      stats.serviceError = stats.crewError = null;
    },
    dispose() {
      disposed = true;
      release();
      history.clear();
    },
  };
}
