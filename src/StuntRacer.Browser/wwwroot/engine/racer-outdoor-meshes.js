import { applyLandscape, facadeSheet, shadeElevationTile } from './racer-outdoor-surfaces.js';
import { applyBuildingFinish, roofCourse, wallCourse } from './mapped-elevations.js';
import { createMappedFrontages } from './mapped-frontages.js';
import { applyElevation, applyFlightLanes } from './racer-outdoor-terrain.js';
import { shadeDeck, unfoldDeck } from './racer-deck.js';

const mapPalette = [0x2b7acc, 0xf09638, 0xd4dbca];
const mapRoad = id => (id & 15) >= 6 && (id & 15) <= 11;
// The source ribbons are coloured for a chart. Bring each class (and
// its bridge) into the same linear albedo range as the driveable streets.
const pavementGain = [[.19, .245, .345], [.225, .265, .34], [.30, .315, .34]];

function groundProfile(id, role) {
  if (role === 'elevation') return role;
  const legacy = id & 15, finish = id >> 4;
  if (legacy === 1 || legacy === 12 || mapRoad(id)) return 'asphalt';
  if (legacy === 3 || finish === 1 || (role === 'atlas' && id === 0)) return 'grass';
  if (legacy === 13 || (id === 0 && role === 'road')) return 'marking';
  if (finish === 6 || finish === 3 || legacy === 14 || legacy === 15 || (id === 0 && role === 'land')) return 'concrete';
}

// The streamed vertices are tile-local. Offset Outdoor's metre UVs by the
// original tile position (not the moving camera origin). Wrap the *offset*,
// never individual vertices; 65,536 m divides the Atlas circumference.
function anchorSurface(material, origin, planar) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}/racer-ground`;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    shader.uniforms.racerOrigin = origin;
    shader.vertexShader = `uniform vec2 racerOrigin;\n${shader.vertexShader}`.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vec2 tile = racerOrigin + modelMatrix[3].xz * vec2(1., -1.);
      tile = mod(tile + 32768., 65536.) - 32768.;
      ${planar ? '' : `if (abs(normal.y) >= max(abs(normal.x), abs(normal.z))) {
        if (normal.y < 0.) tile.y = -tile.y;
      } else {
        tile = vec2(abs(normal.x) > abs(normal.z) ? sign(normal.x) * tile.y : sign(normal.z) * tile.x, 0.);
      }`}
      #ifdef USE_MAP
        vMapUv += mat2(mapTransform) * tile;
      #endif
      #ifdef USE_NORMALMAP
        vNormalMapUv += mat2(normalMapTransform) * tile;
      #endif
    `);
  };
}

function convertGeometry(GE, data, count, role, water, coverAt, origin, { model, lanes, laneStart = 0 }) {
  count -= count % 3;
  const compact = data instanceof ArrayBuffer;
  const floats = compact ? new Float32Array(data) : data;
  const normals = compact ? new Int16Array(data) : data;
  const bytes = compact ? new Uint8Array(data) : data;
  // Racer's flat material varying uses the last vertex of each triangle.
  const materialAt = i => (compact ? bytes[(i + 2) * 24 + 21] : floats[(i + 2) * 10 + 9]) | 0;
  const groups = new Map();
  for (let i = 0; i < count; i += 3) {
    const material = materialAt(i);
    groups.set(material, (groups.get(material) ?? 0) + 3);
  }
  const geometry = new GE.BufferGeometry(), starts = new Map();
  // Fill the attribute storage directly; avoid copying every streamed tile twice.
  function attribute(name, size) {
    const buffer = new GE.Float32BufferAttribute(count * size, size);
    geometry.setAttribute(name, buffer);
    return buffer.array;
  }
  const position = attribute('position', 3), normal = attribute('normal', 3);
  const color = attribute('color', 3), uv = attribute('uv', 2);
  const courses = (groups.has(32) || groups.has(34) || groups.has(48)) && attribute('courseData', 3);
  let roof, cursor = 0;
  let start = 0, group = 0;
  for (const [material, length] of groups) {
    geometry.addGroup(start, length, group++);
    starts.set(material, start);
    start += length;
  }
  for (let i = 0; i < count; i += 3) {
    const material = materialAt(i), first = starts.get(material);
    while (lanes && cursor < lanes.length && lanes[cursor].end <= laneStart + i) cursor++;
    const strip = lanes?.[cursor];
    // Outdoor ground profiles measure cracks, grass clumps and pool swatches in metres.
    const ground = groundProfile(material, role), planar = ground === 'grass' || (material & 15) === 5;
    const period = ground ? 1 : (material >> 4) === 5 ? .65 : 2.4;
    // Both triangles in a mapped wall share their first corner. Fit whole
    // window bays to its actual span, including diagonally oriented walls.
    let wallX, wallZ, top, acrossX, acrossZ, base, wall;
    if (material === 48) {
      const stride = compact ? 6 : 10;
      roof ??= roofCourse(floats, i * stride, stride);
    } else roof = null;
    if (material === 32 || material === 34) {
      const stride = compact ? 6 : 10, a = i * stride, b = a + stride, c = b + stride;
      wallX = floats[a]; wallZ = floats[a + 2];
      top = Math.max(floats[a + 1], floats[b + 1], floats[c + 1]);
      // World buildings have a 5 m skirt; Atlas embeds only half a metre.
      base = floats[a + 1] + (material === 34 ? 5 : .5);
      wall = wallCourse(top, base);
      const end = floats[b] === wallX && floats[b + 2] === wallZ ? c : b;
      const dx = floats[end] - wallX, dz = floats[end + 2] - wallZ;
      const span2 = dx * dx + dz * dz || 1;
      const scale = Math.max(1, Math.round(Math.sqrt(span2) / 2.7)) / (8 * span2);
      acrossX = dx * scale; acrossZ = dz * scale;
    }
    starts.set(material, first + 3);
    // S reflects Z: reverse the triangle once, without changing its diagonal or vertex data.
    for (let offset = 0; offset < 3; offset++) {
      const j = i + (3 - offset) % 3, k = first + offset;
      const p = j * (compact ? 6 : 10), n = compact ? j * 12 + 6 : p + 3;
      const c = compact ? j * 24 + 18 : p + 6;
      const x = floats[p], y = floats[p + 1], z = -floats[p + 2];
      const s = compact ? 1 / 32767 : 1, t = compact ? 1 / 255 : 1;
      const nx = normals[n] * s, ny = normals[n + 1] * s, nz = -normals[n + 2] * s;
      position[k * 3] = x; position[k * 3 + 1] = y; position[k * 3 + 2] = z;
      normal[k * 3] = nx; normal[k * 3 + 1] = ny; normal[k * 3 + 2] = nz;
      color[k * 3] = bytes[c] * t; color[k * 3 + 1] = bytes[c + 1] * t; color[k * 3 + 2] = bytes[c + 2] * t;
      if (roof) {
        courses[k * 3] = x * roof.u - z * roof.v;
        courses[k * 3 + 1] = -x * roof.v - z * roof.u;
        courses[k * 3 + 2] = roof.type;
        for (let d = 0; d < 3; d++) color[k * 3 + d] *= roof.tint[d];
      }
      if (wall) {
        courses[k * 3] = wall.style;
        courses[k * 3 + 1] = (y - base) * wall.floors;
        courses[k * 3 + 2] = top - y;
        uv[k * 2] = wall.phase + (x - wallX) * acrossX + (-z - wallZ) * acrossZ;
        uv[k * 2 + 1] = (y - top) / (8 * 3.5) + Math.floor(top % 8) / 8;
      } else if (strip && strip.start <= laneStart + i && mapRoad(material)) {
        const dx = x - strip.x, dz = -z - strip.z;
        uv[k * 2] = (dz * strip.u - dx * strip.v) / strip.width;
        uv[k * 2 + 1] = strip.along + dx * strip.u + dz * strip.v;
      } else if (planar) {
        uv[k * 2] = x;
        uv[k * 2 + 1] = -z;
      } else if (Math.abs(ny) >= Math.max(Math.abs(nx), Math.abs(nz))) {
        uv[k * 2] = x / period;
        uv[k * 2 + 1] = (ny < 0 ? z : -z) / period;
      } else {
        const xFace = Math.abs(nx) > Math.abs(nz);
        uv[k * 2] = (xFace ? (nx < 0 ? z : -z) : (nz < 0 ? -x : x)) / period;
        uv[k * 2 + 1] = y / period;
      }
    }
  }
  const wet = groups.get(5) ?? 0;
  if (compact && (role === 'mapped' || role === 'atlas') && (groups.get(16) ?? 0) + wet === count) {
    const grid = count === 32 * 32 * 6 && floats[8] > 0 && floats[12] === floats[8];
    const seam = count <= 32 * 6 && normal.every((v, i) => i % 3 !== 1 || v === 0);
    const end = starts.get(5) ?? 0;
    if ((grid || seam) && shadeElevationTile(position, normal, color, uv, end - wet, end, grid ? floats[8] : 0, water)) {
      // A continuous cover field replaces the flat per-triangle material split.
      role = 'elevation';
      if (coverAt) {
        // Sample distinct geographic corners once, before the material's
        // short texture wrap. Both copies of an edge see the same climate.
        const cover = attribute('landCover', 1), cache = grid && new Float32Array(1089).fill(-1);
        const x = origin[0] + model[12], z = origin[1] + model[14];
        for (let i = 0; i < count; i++) {
          const dx = position[3 * i], dz = -position[3 * i + 2];
          const k = (dx + dz * 33) / floats[8];
          if (!grid) cover[i] = coverAt(x + dx, z + dz);
          else {
            if (cache[k] < 0) cache[k] = coverAt(x + dx, z + dz);
            cover[i] = cache[k];
          }
        }
      }
      groups.clear();
      groups.set(16, count);
      geometry.clearGroups();
      geometry.addGroup(0, count, 0);
    }
  }
  geometry.computeBoundingSphere();
  const materials = [...groups.keys()];
  return { geometry, materials, role, vehicle: materials.some(material => (material >> 4) === 5),
    routes: materials.some(mapRoad), variants: new Map(), instances: [], used: 0 };
}

const reflectedModelSign = [1, 1, -1, 1, 1, 1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1];

function setModel(object, model) {
  if (!model && !object.hasRacerModel) return false;
  const elements = object.matrix.elements;
  let changed = false;
  // S * model * S, in column-major order.
  for (let i = 0; i < 16; i++) {
    const value = model ? model[i] * reflectedModelSign[i] : (i % 5 === 0 ? 1 : 0);
    if (elements[i] === value) continue;
    elements[i] = value;
    changed = true;
  }
  object.hasRacerModel = Boolean(model);
  if (changed) object.matrixWorldNeedsUpdate = true;
  return changed;
}

export class RacerOutdoorMeshes {
  records = new Map();
  materials = new Map();
  textures = new Map();
  drawCalls = 0;
  onDraw = () => { this.drawCalls++; };

  constructor(GE, root, sourceFor, renderer, lighting, high, assets) {
    Object.assign(this, { GE, root, sourceFor, renderer, lighting, assets });
    this.hidden = new GE.MeshBasicMaterial({ visible: false });
    this.origin = { value: new GE.Vector2() };
    this.setQuality(high);
  }

  setQuality(high) {
    this.anisotropy = Math.min(high ? 8 : 2, this.renderer.capabilities.getMaxAnisotropy());
    for (const texture of this.textures.values()) if (texture.anisotropy !== this.anisotropy) {
      texture.anisotropy = this.anisotropy;
      texture.needsUpdate = true;
    }
  }

  response(profile) {
    if (!this.textures.has(profile)) {
      const seed = { concrete: 413, plaster: 457, metal: 509, paint: 557, weather: 601, tile: 683 }[profile];
      const texture = profile === 'facade' ? facadeSheet(this.GE, this.anisotropy)
        : profile === 'weather' ? this.GE.makeWeather(seed, this.anisotropy)
        : this.GE.makeResponse(seed, profile, this.anisotropy);
      if (profile === 'tile') {
        texture.repeat.set(5 / 128, 5 / 256);
        texture.rotation = Math.atan2(3, 4);
      }
      this.textures.set(profile, texture);
    }
    return this.textures.get(profile);
  }

  material(id, side, opacity, glazing, role, landCover, laneDetail) {
    const mapped = this.mapRoads && mapRoad(id);
    const deck = role === 'deck' && (id === 0 || id === 1);
    const ground = mapped ? null : groundProfile(id, deck ? 'road' : role);
    const key = `${id}/${side}/${glazing}/${ground ?? ''}${deck ? '/deck' : ''}${landCover ? '/flight' : ''}${laneDetail ? '/lanes' : ''}`;
    const cached = opacity === 1 && this.materials.get(key);
    if (cached) return cached;
    const GE = this.GE, legacy = id & 15, finish = id >> 4;
    const transparent = opacity < 1 || glazing;
    const common = { name: `Racer ${legacy}:${finish}`, vertexColors: true, side,
      transparent, opacity: glazing && opacity === 1 ? .46 : opacity, depthWrite: !transparent,
      forceSinglePass: true };
    let material, profile, strength;
    if (mapped) {
      material = new GE.MeshBasicMaterial({ ...common, vertexColors: false, toneMapped: false,
        color: mapPalette[(legacy - 6) % 3] });
    } else if (legacy === 4) {
      material = new GE.MeshBasicMaterial(common);
    } else if (finish === 5) {
      material = new GE.MeshPhysicalMaterial({ ...common, roughness: .30, metalness: .32,
        clearcoat: 1, clearcoatRoughness: .096 });
      profile = 'paint'; strength = .22;
    } else if (finish === 4) {
      material = new GE.MeshPhysicalMaterial({ ...common, roughness: .18, metalness: .09,
        clearcoat: 1, clearcoatRoughness: .12 });
    } else {
      let roughness = .86, metalness = 0;
      if (ground === 'asphalt') {
        roughness = .79; profile = 'concrete'; strength = .57;
        if (mapRoad(id)) common.color = new GE.Color(...pavementGain[(legacy - 6) % 3]);
      } else if (ground === 'grass' || ground === 'elevation') {
        common.map = this.assets.grass;
        if (role === 'atlas' && id === 0) common.color = new GE.Color(.68, .66, .80);
        roughness = .93;
      } else if (ground === 'marking') {
        roughness = .72; profile = 'paint'; strength = .30;
      } else if (legacy === 5) {
        // Water is dielectric; a metal finish activates Outdoor's repeating
        // streetscape reflection, projecting columns across the entire sea.
        common.map = this.response('weather');
        common.color = new GE.Color(.41, .49, .61);
        roughness = .30; profile = 'tile'; strength = 1.65;
      } else if (ground === 'concrete') {
        if (finish === 3) common.color = new GE.Color(.43, .47, .52);
        profile = 'concrete'; strength = .60;
      } else if (finish === 2) {
        common.map = this.response('facade');
        roughness = .48; metalness = .15; profile = 'plaster'; strength = .34;
      } else if (legacy === 2) {
        roughness = .48; metalness = .52; profile = 'metal'; strength = .35;
      }
      material = new GE.MeshStandardMaterial({ ...common, roughness, metalness });
    }
    if (profile) GE.applyOutdoorResponse(material, this.response(profile), legacy === 5 ? undefined : this.response('weather'), strength);
    if (ground === 'elevation') {
      anchorSurface(material, this.origin, true);
      applyElevation(material, this.response('weather'), this.response('tile'), this.assets.sky, landCover);
    } else {
      const planar = ground === 'grass' || legacy === 5;
      if (planar) applyLandscape(material, this.response('weather'), legacy === 5);
      else if (ground) GE.applyOutdoorGround(material, this.assets, ground);
      if (deck) shadeDeck(material, this.deckSpace, id === 1);
      else if (ground || planar) anchorSurface(material, this.origin, planar);
      if (laneDetail && !mapped) applyFlightLanes(material, (legacy - 6) % 3);
    }
    if (id === 32 || id === 34 || id === 48) {
      applyBuildingFinish(material, id === 48);
      this.frontages ??= createMappedFrontages(GE);
    }
    if (opacity === 1) this.materials.set(key, material);
    return material;
  }

  update(draws, outdoor, frame, camera, seconds) {
    const GE = this.GE;
    if (frame?.track?.isSpatial) {
      const model = frame.vehicle?.body?.model;
      this.deckSpace ??= { value: new GE.Matrix4() };
      if (model) this.deckSpace.value.fromArray(model).invert();
      else this.deckSpace.value.makeScale(0, 0, 0);
    }
    const origin = camera?.materialOrigin;
    this.origin.value.set((origin?.[0] ?? 0) % 65536, (origin?.[1] ?? 0) % 65536);
    this.mapRoads = Boolean(camera?.mapRoads);
    let shadowChanged = false;
    for (const record of this.records.values()) record.used = 0;
    for (const draw of draws) {
      const { mesh, model, face, opacity = 1 } = draw;
      if (mesh.count < 3 || outdoor?.replaces(draw)) continue;
      let record = this.records.get(mesh);
      if (!record) {
        const source = this.sourceFor(mesh);
        if (!source) throw new Error('Outdoor received a draw without a live Racer mesh.');
        // Only compact Atlas feature pages drape parks, woodland and rail
        // ballast as material zero. Trees and aircraft use zero for solids.
        const atlas = frame?.world?.atlas && source instanceof ArrayBuffer && !draw.atlasScenery;
        const role = mesh === frame?.road ? 'road' : mesh === frame?.land ? 'land' : atlas ? 'atlas' : origin ? 'mapped' : null;
        const water = mesh.count === 32 * 32 * 6 ? frame?.terrain?.visible?.find(tile => tile.mesh === mesh)?.water : null;
        record = convertGeometry(GE, source, mesh.count, role, water,
          origin && model && frame?.flight?.woodland?.coverAt, origin, draw);
        if (frame?.track?.isSpatial && (role === 'road' || face) && unfoldDeck(record, frame.track)) record.role = 'deck';
        this.records.set(mesh, record);
      }
      const side = face === 'front' ? GE.FrontSide : face === 'back' ? GE.BackSide : GE.DoubleSide;
      // Walkers fade continuously, so retain one transparent material per
      // instance, not a shader/material entry for every sampled opacity.
      const transparent = opacity < 1;
      const key = `${side}/${this.mapRoads && record.routes}/${transparent ? record.used : 'solid'}`;
      let variant = record.variants.get(key);
      if (!variant) {
        const glass = id => record.vehicle && (id >> 4) === 4;
        variant = {
          transparent,
          solid: record.materials.map(id => glass(id) ? this.hidden :
            this.material(id, side, opacity, false, record.role, Boolean(record.geometry.attributes.landCover),
              Boolean(draw.lanes?.length && mapRoad(id)))),
          glass: record.materials.some(glass)
            ? record.materials.map(id => glass(id) ? this.material(id, side, opacity, true) : this.hidden) : null,
        };
        record.variants.set(key, variant);
      } else if (transparent) {
        for (const part of variant.solid) if (part !== this.hidden) part.opacity = opacity;
        if (variant.glass) for (const part of variant.glass) if (part !== this.hidden) part.opacity = opacity;
      }
      let instance = record.instances[record.used++];
      if (!instance) {
        const solid = new GE.Mesh(record.geometry, variant.solid);
        solid.matrixAutoUpdate = false;
        solid.receiveShadow = true;
        solid.onAfterRender = this.onDraw;
        this.lighting.bind(solid);
        this.root.add(solid);
        instance = { solid, glass: null };
        if (variant.glass) {
          instance.glass = new GE.Mesh(record.geometry, variant.glass);
          instance.glass.matrixAutoUpdate = false;
          instance.glass.onAfterRender = this.onDraw;
          this.lighting.bind(instance.glass);
          this.root.add(instance.glass);
        }
        record.instances.push(instance);
      }
      const { solid, glass } = instance;
      const castShadow = draw.shadow !== false && opacity === 1;
      const moved = setModel(solid, model);
      if (solid.material !== variant.solid) {
        solid.material = variant.solid;
        this.lighting.bind(solid);
        shadowChanged ||= castShadow;
      }
      shadowChanged ||= solid.castShadow !== castShadow || castShadow && (!solid.visible || moved);
      solid.castShadow = castShadow;
      solid.visible = true;
      solid.renderOrder = face === 'back' && opacity < 1 ? -1 : 0;
      if (glass) {
        if (glass.material !== variant.glass) {
          glass.material = variant.glass;
          this.lighting.bind(glass);
        }
        glass.visible = true;
        setModel(glass, model);
      }
    }
    for (const record of this.records.values()) for (let i = record.used; i < record.instances.length; i++) {
      const { solid, glass } = record.instances[i];
      shadowChanged ||= solid.visible && solid.castShadow;
      solid.visible = false;
      if (glass) glass.visible = false;
    }
    this.frontages?.update(this.records, frame);
    this.textures.get('tile')?.offset.set(seconds * .037 % 1, seconds * .061 % 1);
    return shadowChanged;
  }

  release(mesh) {
    const record = this.records.get(mesh);
    if (!record) return;
    for (const { solid, glass } of record.instances) {
      if (solid.visible && solid.castShadow) this.renderer.shadowMap.needsUpdate = true;
      this.root.remove(solid);
      if (glass) this.root.remove(glass);
    }
    for (const variant of record.variants.values()) if (variant.transparent) {
      for (const part of variant.solid) if (part !== this.hidden) part.dispose();
      if (variant.glass) for (const part of variant.glass) if (part !== this.hidden) part.dispose();
    }
    record.geometry.dispose();
    this.records.delete(mesh);
  }

  prune() {
    for (const mesh of this.records.keys()) if (!this.sourceFor(mesh)) this.release(mesh);
  }

  dispose() {
    this.frontages?.dispose();
    for (const mesh of this.records.keys()) this.release(mesh);
    for (const material of this.materials.values()) material.dispose();
    for (const texture of this.textures.values()) texture.dispose();
    this.hidden.dispose();
    this.materials.clear();
    this.textures.clear();
  }
}
