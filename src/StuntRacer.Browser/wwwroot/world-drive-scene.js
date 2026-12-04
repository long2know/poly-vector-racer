import { RaceScene } from './scene.js';
import { SeattleCamera } from './world-drive-camera.js';
import { SeattleWalkers } from './world-drive-walkers.js';
import { prepareWorldBuildings, WorldScenery, worldBuildingAnchor } from './world-flight-scene.js';
import { fetchWorldJson, terrainTileSpan, WorldTerrain } from './world-terrain.js';

const driveAssets = new WeakMap();

export function seattleRegion(catalog) {
  return catalog?.regions.find(region => region.id === 'conus' && region.roads?.id === 'seattle') ?? null;
}

async function loadBuildingData(terrain, city, signal) {
  try {
    const data = await fetchWorldJson(new URL(`${city.id}-buildings.json`, terrain.catalog.tilesUrl), 4 * 1024 * 1024, signal);
    if (data?.license !== 'ODbL-1.0' || !Array.isArray(data.buildings) || data.buildings.length !== city.featureCount)
      throw new Error('The building footprints do not match the terrain catalog.');
    return data;
  } catch (error) {
    throw new Error(`Seattle building data is unavailable or invalid: ${error.message}`, { cause: error });
  }
}

async function prepareBuildingAssets(terrain, city, data, signal) {
  try {
    const level = 8, span = terrainTileSpan(level);
    const missing = new Map();
    for (const row of data.buildings) {
      const [x, z] = worldBuildingAnchor(row);
      if (Math.abs(x) > 40000 || Math.abs(z) > 40000) throw new Error('A building is outside Seattle terrain coordinates.');
      if (terrain.at(x, z)) continue;
      const col = Math.floor(x / span), line = Math.floor(z / span);
      missing.set(`${col}/${line}`, [col, line]);
      if (missing.size > 32) throw new Error('Too many additional building elevation tiles are required.');
    }
    const tiles = await Promise.all([...missing.values()].map(([x, z]) => terrain.fetchTile(level, x, z, signal)));
    const prepared = prepareWorldBuildings(city, data.buildings, terrain);
    return { tiles, prepared };
  } catch (error) {
    throw new Error(`Seattle building geometry is unavailable or invalid: ${error.message}`, { cause: error });
  }
}

export async function loadSeattleDrive(api, catalog) {
  const region = seattleRegion(catalog);
  if (!region) throw new Error('This World Flight package does not include Seattle road data.');
  const area = JSON.parse(api.SeattleDriveAreaInfo());
  const terrain = new WorldTerrain(catalog, region, { add() {}, remove() {} });
  const controller = new AbortController();
  const city = region.cities?.find(city => city.id === 'seattle');
  try {
    const [roads, tiles, buildings] = await Promise.all([
      terrain.loadRoads(),
      Promise.all(area.tiles.map(({ level, x, z }) => terrain.fetchTile(level, x, z, controller.signal))),
      city ? loadBuildingData(terrain, city, controller.signal) : null,
    ]);
    if (!roads) throw new Error('Seattle road data is not available.');
    const assets = buildings ? await prepareBuildingAssets(terrain, city, buildings, controller.signal) : null;
    const seed = tiles.concat(assets?.tiles ?? []).map(tile => btoa(String.fromCharCode(...new Uint8Array(tile.buffer)))).join(';');
    const definition = JSON.parse(api.SelectSeattleDrive(JSON.stringify(roads), seed, buildings ? JSON.stringify(buildings) : null));
    driveAssets.set(terrain, { roads: roads.roads, buildings: assets?.prepared ?? null });
    return { ...definition, terrain };
  } catch (error) {
    controller.abort();
    terrain.dispose();
    throw error;
  }
}

export class WorldDriveScene extends RaceScene {
  constructor(graphics, world, terrain) {
    const empty = { vertices: [] };
    super(graphics, { name: world.name, length: 0, points: [] }, { land: empty, props: empty, road: empty });
    this.world = world;
    this.terrain = terrain;
    const assets = driveAssets.get(terrain);
    this.scenery = new WorldScenery(graphics, terrain, [], assets?.buildings);
    this.seattleCamera = new SeattleCamera(terrain, world.bounds);
    this.walkers = new SeattleWalkers(graphics, world, terrain, assets?.roads ?? []);
    driveAssets.delete(terrain);
  }

  update(state, dt, mode, compatibility) {
    const { x, z } = state.player;
    if (state.tick < this.lastTick || (this.lastPosition &&
        Math.hypot(x - this.lastPosition[0], z - this.lastPosition[1]) > 24)) {
      this.cameraYaw = undefined;
      this.previousMode = null;
      this.seattleCamera.reset();
    }
    this.lastTick = state.tick;
    this.lastPosition = [x, z];
    const frame = super.update(state, dt, mode, compatibility);
    return this.scenery.decorate(frame, x, z, {
      far: 25000, view: 'ground', appendGroundActors: frame => {
        this.driveCamera = this.seattleCamera.update(frame.camera, state.player, dt, mode,
          state.phase === 'ready', this.orbit, this.graphics.canvas, this.scenery.buildingVolumes);
        this.walkers.append(frame, state, this.scenery);
      },
    });
  }

  hasDetailedGround({ x, z }) {
    return Boolean(this.terrain.visualTileAt(x, z, 8));
  }

  mapPoint(x, z) {
    const { minX, minZ, maxX, maxZ } = this.world.bounds;
    const scale = 136 / Math.max(maxX - minX, maxZ - minZ);
    return [80 + (x - (minX + maxX) / 2) * scale, 80 - (z - (minZ + maxZ) / 2) * scale];
  }

  mapStreetPath() {
    return this.world.streets.map(([x, z, a, b]) =>
      `M${this.mapPoint(x, z).map(n => n.toFixed(2)).join(' ')}L${this.mapPoint(a, b).map(n => n.toFixed(2)).join(' ')}`).join('');
  }

  mapPlanPath(points) {
    return points.map(({ x, z }, i) => `${i === 0 ? 'M' : 'L'}${this.mapPoint(x, z).map(n => n.toFixed(2)).join(' ')}`).join('');
  }

  diagnostics() { return { ...this.scenery.diagnostics(), camera: this.driveCamera, pedestrians: this.walkers.diagnostics() }; }

  dispose() {
    this.walkers.dispose();
    this.scenery.dispose();
  }
}
