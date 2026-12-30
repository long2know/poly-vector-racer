import { clamp, random } from './math.js';
import { windbreakCrown } from './racer-flight-islands.js';
import { atlasHash } from '../world-atlas-scenery.js';
import { atlasSceneryIntersects, distanceToSegment2, insideRing, scenerySites, woodlandSites } from '../world-atlas-geometry.js';
import { wrapAtlasX } from '../world-atlas.js';
import { geographicCoordinates, sampleLandCover } from '../world-landcover.js';
import { address, buildNeighborhood, minorStreet, neighborhoodKit, pavementBatch, planNeighborhood } from './racer-flight-neighborhood.js';

const maxTrees = 1000, maxPines = 12;
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

function growth(lon, lat) {
  const cover = sampleLandCover(lon, lat) ?? .55;
  // Pale tropical mosaics (cropland and forest mixed in one coarse
  // pixel) support deeper green hillsides. Do not irrigate bare desert.
  return cover + .23 * clamp((32 - Math.abs(lat)) / 9, 0, 1) *
    clamp((cover - .28) / .14, 0, 1) * clamp((.85 - cover) / .27, 0, 1);
}

function* reserveGround(tile, parts, region, sites, grid, streets) {
  const { x, z } = tile, span = tile.step * 32;
  const block = site => { site.blocked = true; };
  function* setback({ extent, polygon, bridge, style }, street = false) {
    yield* scenerySites(sites, grid, extent, 40, site => {
      if (insideRing(polygon, site.x, site.z)) return block(site);
      let d2 = 1600;
      for (let i = 0; i < polygon.length; i++) {
        const [a, b] = polygon[i], [c, d] = polygon[(i + 1) % polygon.length];
        d2 = Math.min(d2, distanceToSegment2(site.x, site.z, a, b, c, d));
      }
      if (street && d2 < 28 * 28) site.verge = true;
      if (!street) site.wall = Math.min(site.wall ?? Infinity, Math.sqrt(d2) - 1);
      if (street && streets && !bridge && style.material !== 6) {
        const [a, b, c, d] = polygon;
        address(site, (a[0] + d[0]) / 2, (a[1] + d[1]) / 2, (b[0] + c[0]) / 2, (b[1] + c[1]) / 2, style.halfWidth);
      }
      site.room = Math.min(site.room ?? 18, Math.sqrt(d2) - 2);
      if (site.room < 3) block(site);
    });
  }
  // The finest WFT1 buckets include bridge decks. Use the same road
  // document regardless of the map palette or the current terrain cut.
  if (region.roads) {
    for (let i = x; i < x + span; i += 1024) for (let j = z; j < z + span; j += 1024)
      for (const road of region.roads.get(`8/${i / 1024}/${j / 1024}`) ?? []) {
        yield;
        yield* setback(road, true);
      }
  }
  for (const landmark of region.landmarks ?? []) yield* setback(landmark);
  let checked = 0;
  for (const building of region.buildings ?? []) {
    if (!(checked++ % 64)) yield;
    const [w, s, e, n] = building.extent;
    if (w < x + span && e > x && s < z + span && n > z) yield* setback(building);
  }
  for (const runway of region.runways ?? []) {
    if (![runway.width, runway.length, runway.heading].every(Number.isFinite)) continue;
    const u = x + wrapAtlasX(runway.centerX - x), v = runway.centerZ;
    const c = Math.cos(runway.heading), s = Math.sin(runway.heading);
    yield* scenerySites(sites, grid, [u, v, u, v], runway.length / 2 + 340, site => {
      const dx = site.x - u, dz = site.z - v;
      if (Math.abs(dx * c - dz * s) < runway.width / 2 + 128 &&
          Math.abs(dx * s + dz * c) < runway.length / 2 + 240) block(site);
    });
  }
  // A place label is not an urban footprint. Let actual roads and walls
  // shape its parks and boulevards. A seaplane port needs no land runway.
  for (const part of parts) for (const label of part.labels) {
    const u = x + wrapAtlasX(label.x - x), v = label.z;
    const radius = label.rank === 1 && /seaplane|floatplane/i.test(label.name) ? 90 : [60, 1650, 1850, 460][label.rank];
    if (u < x - radius || u > x + span + radius || v < z - radius || v > z + span + radius) continue;
    yield* scenerySites(sites, grid, [u, v, u, v], radius, site => {
      const w = 1 - ((site.x - u) ** 2 + (site.z - v) ** 2) / (radius * radius);
      if (w > 0 && label.rank <= 1) block(site);
      else if (w > 0) site.town = Math.max(site.town ?? 0, w);
    });
  }
}

function* sow(page, region, coordinates, lots, roads) {
  const { tile, parts, streets } = page;
  const { x, z, step, water } = tile, middle = step * 16;
  if (water.every(Boolean)) return [];
  const [lon, lat] = coordinates(x + middle, z + middle);
  page.tropical = Math.abs(lat) < 30;
  const cover = growth(lon, lat);
  const regional = region.forest;
  const coastal = regional && water.some(Boolean);
  const cool = clamp((Math.abs(lat) - 23) / 25, 0, 1);
  const lush = clamp((cover - .29) * 2.1, 0, 1);
  const grove = yield* woodlandSites(tile, parts, {
    treeline: regional ? 1670 : undefined,
    maxRise: regional ? 5 : 7,
    reserve: (sites, grid) => reserveGround(tile, parts, region, sites, grid, streets),
    streets, address,
    minor: streets instanceof Map ? (part, entry, resume) => minorStreet(roads, tile, part, entry, resume) : null,
    district: streets && (region.buildings?.length || parts.some(part => part.buildings.length)) ?
      (sites, grid) => planNeighborhood(lots, tile, region, page.tropical, sites, grid) : null,
    tree({ x, z, gx, gz, room, verge, town = 0 }, y, patch, forest, park) {
      if (regional && (y < 3 || regional.runwayExcluded(x, z, 19))) return;
      if (regional) for (const city of regional.cities) {
        const d2 = (x - city.x) ** 2 + (z - city.z) ** 2;
        if (d2 < 2600 ** 2 && !region.buildings) return;
        town = Math.max(town, 1 - d2 / 3400 ** 2);
      }
      // Town belts and open glades break up the broad regional wash. An
      // explicit park or forest takes precedence over the coarse raster.
      const stand = clamp(4.6 * (patch - .56 + lush * .17), 0, 1);
      const shore = coastal && town > .12 ? clamp((65 - y) / 38, 0, 1) * (.31 + .73 * stand) : 0;
      const density = forest ? .61 + .39 * patch : park ? .18 + .79 * stand :
        Math.max(shore, verge ? .94 * clamp(2 * lush, 0, 1) : 0, (.025 + .95 * stand + .28 * town) * lush);
      if (atlasHash(gx, gz, 9127) >= density) return;
      const needle = atlasHash(gx, gz, 737) < (.06 + .69 * cool + .18 * clamp(y / 1300, 0, 1)) * (1 - .71 * town);
      const height = Math.min((room ?? 18) * 2.2,
        (17 + 16 * atlasHash(gx, gz, 1987)) * (1 - .21 * town) * (park ? .86 : needle ? 1.16 : 1));
      const radius = Math.min(room ?? Infinity, 18, height * (needle ? .5 : .61));
      return { height, radius, needle };
    },
  });
  if (!grove) return [];
  const trees = grove.sites.filter(site => site && !site.blocked);
  // Scatter every quality and distance prefix across the whole page.
  const rng = random(47 + x * 23 + z * 37);
  for (let i = 0; i < Math.min(trees.length, maxTrees + maxPines); i++) {
    const j = i + Math.floor(rng() * (trees.length - i));
    [trees[i], trees[j]] = [trees[j], trees[i]];
  }
  return trees;
}

function* plant(GE, shape, page, trees, limit) {
  const { group, tile } = page;
  const pines = Math.min(maxPines, Math.floor(trees.length / 12));
  const count = Math.min(limit, trees.length - pines);
  if (!count) return;
  const { wood, leaves } = shape.assets;
  const crowns = new GE.InstancedMesh(shape.crown, leaves, count);
  const trunks = new GE.InstancedMesh(shape.trunk, wood, 0);
  const shade = new GE.InstancedMesh(shape.disc, shape.shadow, 0);
  trunks.instanceMatrix = shade.instanceMatrix = crowns.instanceMatrix;
  crowns.name = 'Flight / mapped canopies';
  trunks.name = 'Flight / mapped stems';
  shade.name = 'Flight / mapped shade';
  group.add(crowns, trunks, shade);
  page.crowns = crowns;
  page.trunks = trunks;
  page.shade = shade;
  let bottom = Infinity, top = -Infinity;
  const matrix = new GE.Matrix4(), size = new GE.Vector3(), tint = new GE.Color();
  for (let i = 0; i < count; i++) {
    if ((i & 31) === 0) yield;
    const { x, y, z, gx, gz, tree: { height, radius, needle, east, north } } = trees[i];
    bottom = Math.min(bottom, y - radius);
    top = Math.max(top, y + height + radius);
    const age = atlasHash(gx, gz, 3049), width = radius * (.78 + .075 * age);
    const angle = 2 * Math.PI * atlasHash(gx, gz, 5147);
    matrix.makeRotationY(angle).scale(size.set(width, height, .9 * width)).setPosition(x - tile.x, y, tile.z - z);
    // The same buffer lays the lower sprays and their contact shade along
    // the local grade, leaving the stem and the central leader upright.
    const e = matrix.elements;
    e[1] = east * e[0] - north * e[2];
    e[9] = east * e[8] - north * e[10];
    crowns.setMatrixAt(i, matrix);
    crowns.setColorAt(i, needle ? tint.setRGB(.25 + .17 * age, .45 + .23 * age, .79 + .40 * age) :
      page.tropical ? tint.setRGB(.45 + .41 * age, .75 + .49 * age, .33 + .3 * age) :
        tint.setRGB(.38 + .29 * age, .66 + .31 * age, .57 + .35 * age));
  }
  if (pines) {
    const { trunks, branches, crowns, plant } = shape.nursery(pines);
    page.boughs = [trunks, branches, crowns];
    page.boughs.forEach(mesh => {
      mesh.name = 'Flight / mapped boughs';
      shape.geometry.add(mesh.geometry);
      group.add(mesh);
    });
    for (let i = count; i < count + pines; i++) {
      yield;
      const { x, y, z, tree } = trees[i], h = Math.min(tree.height, tree.radius * 1.1);
      plant(x - tile.x, y - .12, tile.z - z, h, .35 * h, .024 * h, tree.needle);
    }
  }
  // Avoid another full scan of both instance buffers during handoff.
  // Nursery calculates its own tight bough bounds for its distance LOD.
  const half = tile.step * 16, bounds = shape.crown.boundingSphere.clone();
  bounds.center.set(half, (bottom + top) / 2, -half);
  bounds.radius = Math.hypot(half, half, (top - bottom) / 2);
  crowns.boundingSphere = trunks.boundingSphere = shade.boundingSphere = bounds;
}

function* buildPage(GE, shape, page, woodland, coordinates) {
  const lots = [], roads = pavementBatch(GE, false, true), trees = yield* sow(page, woodland, coordinates, lots, roads);
  let capacity = maxTrees;
  if (lots.length || roads.floatCount) {
    const kit = shape.neighborhood ??= neighborhoodKit(GE);
    const bytes = yield* buildNeighborhood(GE, kit, page, lots, page.tropical, roads);
    // One shared 64-byte pose + a 12-byte crown tint per tree. Keep the
    // page below 160 KiB including twelve nursery trees (15 poses each).
    capacity = Math.min(maxTrees, Math.max(0, Math.floor((149000 - bytes) / 76)));
  }
  yield* plant(GE, shape, page, trees, capacity);
  for (const mesh of page.group.children) mesh.receiveShadow = mesh !== page.shade;
}

export function createFlightWoodland(GE, root, lighting, assets, region) {
  const coordinates = geographicCoordinates[region] ?? geographicCoordinates.atlas;
  const coverAt = (x, z) => growth(...coordinates(x, z));
  const pages = new Map();
  const crown = windbreakCrown(GE), trunk = new GE.CylinderGeometry(.025, .062, .66, 3, 1, true).translate(0, .30, 0);
  crown.computeBoundingSphere();
  trunk.setAttribute('color', new GE.Float32BufferAttribute(new Float32Array(trunk.attributes.position.count * 3).fill(1), 3));
  const disc = new GE.CircleGeometry(1.16, 6).rotateX(-Math.PI / 2).translate(0, .022, 0);
  const alpha = new GE.Float32BufferAttribute(disc.attributes.position.count * 4, 4);
  for (let i = 0; i < alpha.count; ++i) alpha.setXYZW(i, 1, 1, 1, i ? 0 : .86);
  disc.setAttribute('color', alpha);
  const shadow = new GE.MeshBasicMaterial({ color: 0x101f21, vertexColors: true, transparent: true, depthWrite: false });
  const shape = { assets, crown, trunk, disc, shadow, geometry: new Set([crown, trunk, disc]),
    nursery: GE.nursery(false, assets.wood, assets.leaves) };
  let trees = 0, closeTrees = 0, draws = 0, pending = 0, ready = 0, homes = 0;

  function retire(page, mesh) {
    page.work?.return();
    page.group.removeFromParent();
    for (const batch of page.group.children) if (batch.isInstancedMesh) batch.dispose();
    page.apron?.dispose();
    page.contact?.dispose();
    page.minor?.geometry.dispose();
    pages.delete(mesh);
  }

  return {
    update(woodland, eye, high, replaced) {
      woodland.coverAt = coverAt;
      shadow.opacity = 1 - .56 * clamp((eye[1] - 950) / 2100, 0, 1);
      trees = closeTrees = draws = ready = homes = 0;
      const targets = [];
      for (const { tile, draw, native, streets } of woodland.pages) {
        // Outdoor's terrain cover continues beyond the instance budget,
        // including while a page is being prepared. Never mix native cones in.
        for (const old of native) replaced.add(old);
        const span = tile.step * 32, x = eye[0] - draw.model[12], z = eye[2] - draw.model[14];
        const horizontal = Math.hypot(Math.max(0, -x, x - span), Math.max(0, -z, z - span));
        const altitude = Math.max(0, eye[1] - tile.heights[544]);
        if (horizontal > (high ? 8800 : 5700) || altitude > (high ? 4300 : 3000)) continue;
        targets.push({ tile, draw, streets, distance: Math.hypot(horizontal, altitude) });
      }
      targets.sort((a, b) => a.distance - b.distance);
      targets.length = Math.min(targets.length, high ? 48 : 26);
      const active = new Set(targets.map(target => target.draw.mesh));
      for (const [mesh, page] of pages) if (!active.has(mesh)) retire(page, mesh);
      let prepared = false;
      for (const { tile, draw, streets, distance } of targets) {
        const { mesh, model } = draw;
        let page = pages.get(mesh);
        if (!page && prepared) continue;
        let parts = page?.parts;
        if (!page || page.index !== woodland.parts) {
          const span = tile.step * 32, pad = 1850;
          const bounds = [tile.x - pad, tile.z - pad, tile.x + span + pad, tile.z + span + pad];
          parts = woodland.parts?.filter(part => atlasSceneryIntersects(part.bounds, bounds)) ?? [];
        }
        if (page && (page.streets !== streets || page.roads !== woodland.roads || page.buildings !== woodland.buildings ||
            page.parts !== parts && !same(page.parts, parts))) {
          retire(page, mesh);
          page = null;
        }
        if (!page && !prepared) {
          page = { tile, group: new GE.Group(), parts, streets, roads: woodland.roads, buildings: woodland.buildings };
          page.work = buildPage(GE, shape, page, woodland, coordinates);
          pages.set(mesh, page);
        }
        if (!page) continue;
        page.index = woodland.parts;
        if (page.work && !prepared) {
          const deadline = performance.now() + (high ? 1.25 : .85);
          prepared = true;
          for (let i = 0; i < 4096; i++) {
            if ((i & 7) === 0 && performance.now() >= deadline) break;
            if (!page.work.next().done) continue;
            page.work = null;
            if (page.group.children.length) {
              lighting?.bind(page.group);
              root.add(page.group);
            }
            break;
          }
        }
        if (page.work) continue;
        ready++;
        page.group.position.set(model[12], model[13], -model[14]);
        if (page.minor) page.minor.material = woodland.mapRoads ? shape.neighborhood.chart : shape.neighborhood.local;
        homes += page.lots ?? 0;
        if (!page.crowns) continue;
        const density = (high ? 1 : .65) * clamp(1.54 - distance / (high ? 5100 : 3600), .06, 1);
        page.shade.count = page.trunks.count = page.crowns.count = Math.ceil(page.crowns.instanceMatrix.count * density);
        page.trunks.visible = distance < (high ? 2150 : 1300);
        trees += page.crowns.count;
        draws += page.trunks.visible ? 3 : 2;
        if (page.boughs) {
          const close = distance < (high ? 660 : 410);
          for (const part of page.boughs) part.visible = close;
          if (close) {
            closeTrees += page.boughs[0].count;
            draws += 3;
          }
        }
      }
      pending = targets.length - ready;
    },
    diagnostics: () => ({ trees: trees + closeTrees, closeTrees, forestDraws: draws, forestPages: pages.size,
      forestPrepared: ready, forestPending: pending, infillHomes: homes }),
    dispose() {
      pages.forEach(retire);
      for (const geometry of shape.geometry) geometry.dispose();
      shape.neighborhood?.dispose();
      shadow.dispose();
    },
  };
}
