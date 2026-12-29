import { cross, dot, normalize, scale, sub } from './math.js';

export const tau = Math.PI * 2;
export const sides = [-1, 1];
export const wheelRadius = .292;
export const wheelGrip = a => .009 * Math.abs(Math.cos(a)) ** 11;
export const sample = (steps, at) => Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
export const squircle = (x, power) => Math.sign(x) * Math.abs(x) ** power;

// A pressing has smooth normals inside each patch, never across a panel gap.
// Batch the small fittings with their neighbours, not one draw per bolt/stitch.
export class VehiclePart {
  constructor(GE, finishes) {
    this.GE = GE;
    this.finishes = finishes;
    this.buffers = new Map();
    this.tint = new GE.Color();
  }

  sheet(finish, color, columns, rows, at, { flip = false, loop = false, uv, shade } = {}) {
    let b = this.buffers.get(finish);
    if (!b) {
      b = { positions: [], colors: [], uv: [], index: [] };
      this.buffers.set(finish, b);
    }
    const { r, g, b: blue } = this.tint.setHex(color);
    const start = b.positions.length / 3, stride = columns + (loop ? 0 : 1);
    for (let j = 0; j <= rows; j++) for (let i = 0; i < stride; i++) {
      const u = i / columns, v = j / rows, [x, y, z] = at(u, v);
      const gain = shade ? shade(u, v) : 1;
      b.positions.push(x, y, -z);
      b.colors.push(r * gain, g * gain, blue * gain);
      if (uv) b.uv.push(...uv(u, v));
      else b.uv.push(u, v);
      if (j === rows || i === columns) continue;
      const a = start + j * stride + i, right = i + 1 === stride ? a - i : a + 1;
      // Reflect the local Racer geometry across Z, reversing its winding once.
      if (flip) b.index.push(a, right, a + stride, right, right + stride, a + stride);
      else b.index.push(a, a + stride, right, right, a + stride, right + stride);
    }
  }

  tube(finish, color, path, radius, segments = 6) {
    let up = [0, 1, 0];
    const basis = path.map((_, i) => {
      const tangent = normalize(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(0, i - 1)]));
      if (Math.abs(dot(tangent, up)) > .99) up = Math.abs(tangent[0]) > .9 ? [0, 0, 1] : [1, 0, 0];
      const right = normalize(cross(tangent, up));
      up = cross(right, tangent);
      return [scale(up, radius), scale(right, radius)];
    });
    this.sheet(finish, color, segments, path.length - 1, (u, v) => {
      const j = Math.round(v * (path.length - 1)), [a, b] = basis[j];
      const c = Math.cos(tau * u), s = Math.sin(tau * u);
      return path[j].map((x, k) => x + a[k] * c + b[k] * s);
    }, { loop: true });
  }

  // Rounded XY section, rolled front and back edges. Dimensions are full spans.
  pad(finish, color, [x, y, z], [w, h, d], power = .35, lean = 0, segments = 20) {
    const rings = [[-1, 0], [-1, .78], [-.8, .96], [-.45, 1], [.45, 1], [.8, .96], [1, .78], [1, 0]];
    this.sheet(finish, color, segments, rings.length - 1, (u, v) => {
      const [depth, r] = rings[Math.round(v * (rings.length - 1))];
      const dx = r * w * .5 * squircle(Math.cos(tau * u), power);
      const dy = r * h * .5 * squircle(Math.sin(tau * u), power);
      return [x + dx, y + dy, z + d * depth * .5 + lean * dy];
    }, { loop: true });
  }

  build(name, castShadow = true) {
    const GE = this.GE, group = new GE.Group();
    group.name = name;
    for (const [finish, b] of this.buffers) {
      const geometry = new GE.BufferGeometry();
      geometry.setAttribute('position', new GE.Float32BufferAttribute(b.positions, 3));
      geometry.setAttribute('color', new GE.Float32BufferAttribute(b.colors, 3));
      geometry.setAttribute('uv', new GE.Float32BufferAttribute(b.uv, 2));
      geometry.setIndex(b.index);
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      const material = this.finishes[finish];
      const mesh = new GE.Mesh(geometry, material);
      mesh.name = `${name} / ${finish}`;
      mesh.castShadow = castShadow && !material.transparent && !material.isMeshBasicMaterial;
      mesh.receiveShadow = !material.isMeshBasicMaterial;
      group.add(mesh);
    }
    return group;
  }
}
