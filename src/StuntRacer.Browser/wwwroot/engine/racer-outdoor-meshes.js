function groundProfile(id, role) {
  const legacy = id & 15, finish = id >> 4;
  if (legacy === 1 || legacy === 12 || (legacy >= 6 && legacy <= 11)) return 'asphalt';
  if (legacy === 3 || finish === 1) return 'grass';
  if (legacy === 13 || (id === 0 && role === 'road')) return 'marking';
  if (finish === 6 || finish === 3 || legacy === 14 || (id === 0 && role === 'land')) return 'concrete';
}

function convertGeometry(GE, data, count, role) {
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
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3);
  const color = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  let start = 0, group = 0;
  for (const [material, length] of groups) {
    geometry.addGroup(start, length, group++);
    starts.set(material, start);
    start += length;
  }
  for (let i = 0; i < count; i += 3) {
    const material = materialAt(i), first = starts.get(material);
    // Outdoor ground profiles measure cracks, grass clumps and pool swatches in metres.
    const period = groundProfile(material, role) ? 1 : (material >> 4) === 5 ? .65 : 2.4;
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
      if (Math.abs(ny) >= Math.max(Math.abs(nx), Math.abs(nz))) {
        uv[k * 2] = x / period;
        uv[k * 2 + 1] = (ny < 0 ? z : -z) / period;
      } else {
        const xFace = Math.abs(nx) > Math.abs(nz);
        uv[k * 2] = (xFace ? (nx < 0 ? z : -z) : (nz < 0 ? -x : x)) / period;
        uv[k * 2 + 1] = y / period;
      }
    }
  }
  for (const [name, array, size] of [['position', position, 3], ['normal', normal, 3],
    ['color', color, 3], ['uv', uv, 2]]) {
    geometry.setAttribute(name, new GE.Float32BufferAttribute(array, size));
  }
  geometry.computeBoundingSphere();
  const materials = [...groups.keys()];
  return { geometry, materials, role, vehicle: materials.some(material => (material >> 4) === 5),
    variants: new Map(), instances: [], used: 0 };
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
      const seed = { concrete: 413, plaster: 457, metal: 509, paint: 557, weather: 601 }[profile];
      const texture = profile === 'weather' ? this.GE.makeWeather(seed, this.anisotropy)
        : this.GE.makeResponse(seed, profile, this.anisotropy);
      this.textures.set(profile, texture);
    }
    return this.textures.get(profile);
  }

  material(id, side, opacity, glazing, role) {
    const ground = groundProfile(id, role);
    const key = `${id}/${side}/${opacity}/${glazing}/${ground ?? ''}`;
    const cached = this.materials.get(key);
    if (cached) return cached;
    const GE = this.GE, legacy = id & 15, finish = id >> 4;
    const transparent = opacity < 1 || glazing;
    const common = { name: `Racer ${legacy}:${finish}`, vertexColors: true, side,
      transparent, opacity: glazing && opacity === 1 ? .46 : opacity, depthWrite: !transparent,
      forceSinglePass: true };
    let material, profile, strength;
    if (legacy === 4) {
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
      } else if (ground === 'grass') {
        // The legacy land vertices already contain a green albedo; keep just their relative tint.
        common.color = new GE.Color(3.75, 2.85, 4.4);
        roughness = .93;
      } else if (ground === 'marking') {
        roughness = .72; profile = 'paint'; strength = .30;
      } else if (legacy === 5) {
        roughness = .24; metalness = .30;
      } else if (ground === 'concrete') {
        profile = 'concrete'; strength = .60;
      } else if (finish === 2) {
        common.map = this.assets.plaster;
        common.color = new GE.Color(1.9, 1.9, 1.9);
        profile = 'plaster'; strength = .55;
      } else if (legacy === 2) {
        roughness = .48; metalness = .52; profile = 'metal'; strength = .35;
      }
      material = new GE.MeshStandardMaterial({ ...common, roughness, metalness });
    }
    if (profile) GE.applyOutdoorResponse(material, this.response(profile), this.response('weather'), strength);
    if (ground) GE.applyOutdoorGround(material, this.assets, ground);
    this.materials.set(key, material);
    return material;
  }

  update(draws, outdoor, frame) {
    const GE = this.GE;
    let shadowChanged = false;
    for (const record of this.records.values()) record.used = 0;
    for (const draw of draws) {
      const { mesh, model, face, opacity = 1 } = draw;
      if (mesh.count < 3 || outdoor?.replaces(draw)) continue;
      let record = this.records.get(mesh);
      if (!record) {
        const source = this.sourceFor(mesh);
        if (!source) continue;
        const role = mesh === frame?.road ? 'road' : mesh === frame?.land ? 'land' : null;
        record = convertGeometry(GE, source, mesh.count, role);
        this.records.set(mesh, record);
      }
      const side = face === 'front' ? GE.FrontSide : face === 'back' ? GE.BackSide : GE.DoubleSide;
      const key = `${side}/${opacity}`;
      let variant = record.variants.get(key);
      if (!variant) {
        const glass = id => record.vehicle && (id >> 4) === 4;
        variant = {
          solid: record.materials.map(id => glass(id) ? this.hidden : this.material(id, side, opacity, false, record.role)),
          glass: record.materials.some(glass)
            ? record.materials.map(id => glass(id) ? this.material(id, side, opacity, true) : this.hidden) : null,
        };
        record.variants.set(key, variant);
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
    record.geometry.dispose();
    this.records.delete(mesh);
  }

  prune() {
    for (const mesh of this.records.keys()) if (!this.sourceFor(mesh)) this.release(mesh);
  }

  dispose() {
    for (const mesh of this.records.keys()) this.release(mesh);
    for (const material of this.materials.values()) material.dispose();
    for (const texture of this.textures.values()) texture.dispose();
    this.hidden.dispose();
    this.materials.clear();
    this.textures.clear();
  }
}
