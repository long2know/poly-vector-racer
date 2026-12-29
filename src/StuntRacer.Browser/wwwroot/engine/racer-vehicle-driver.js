import { clamp } from './math.js';
import { sides, tau, wheelGrip, wheelRadius } from './racer-vehicle-mesh.js';

function part(GE, material, name, positions, colors, uv, index) {
  const geometry = new GE.BufferGeometry();
  geometry.setAttribute('position', new GE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new GE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new GE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const mesh = new GE.Mesh(geometry, material);
  mesh.name = `Racer / ${name}`;
  mesh.receiveShadow = true;
  return mesh;
}

function glove(GE, material, side, name) {
  const { wrist, position, triangles, finger, tones } = GE.wheelHand;
  const positions = [], colors = [], uv = [], index = [];
  const leather = new GE.Color(0xe4ded0), suede = new GE.Color(0x323942), piping = new GE.Color(0xd05a28);
  const dye = new GE.Color(), clock = side < 0 ? .455 : .143;
  // The shared grip is in Three's unsteered wheel frame, in tenths of a
  // millimetre about a wrist specified in mm. Expand around the *section*
  // of the rim, not the hub, to fit the thicker thumb rests on this wheel.
  for (let i = 0; i < position.length; i += 3) {
    const x = wrist[0] * .001 + position[i] * .0001;
    const y = wrist[1] * .001 + position[i + 1] * .0001;
    const z = wrist[2] * .001 + position[i + 2] * .0001;
    const a = Math.atan2(y, x) + clock, delta = Math.hypot(x, y) - .17;
    const d = Math.hypot(delta, z), contact = clamp((.042 - d) / .022, 0, 1);
    const thick = wheelGrip(a), fit = Math.max(.028 + thick, d * wheelRadius / .17 + thick * contact) / d;
    const radius = wheelRadius + delta * fit;
    positions.push(side * radius * Math.cos(a), radius * Math.sin(a), z * fit);
    const thumb = finger[i / 3] < -32;
    const inset = thumb ? .147 - x - .13 * z : .006 - z;
    const stripe = z + .43 * y - .057;
    dye.copy(leather).lerp(suede, clamp(.55 + inset * 122, 0, 1));
    dye.lerp(piping, clamp(1 - Math.abs(stripe) * 205, 0, 1));
    const gain = (.13 + tones[i] / 157) * (1 - .51 * contact);
    colors.push(dye.r * gain, dye.g * gain, dye.b * gain);
    uv.push(10 * (x + .67 * z), 10 * (y - .32 * z));
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    index.push(a, side > 0 ? b : c, side > 0 ? c : b);
  }
  return part(GE, material, `${name} glove`, positions, colors, uv, index);
}

// Distance down the arm, radius, fabric. The rolled edge and double band
// sit above a gathered sleeve rather than ending the wrist in a flat disc.
const cuff = 0x242932, ivory = 0xcac8bb, copper = 0xc44e21, suit = 0x354654;
const sleeve = [
  [0, 0, cuff], [.01, .048, 0x14161c], [.017, .054, cuff], [.022, .056, 0x464b52],
  [.026, .055, cuff], [.036, .056, cuff], [.037, .057, ivory], [.042, .057, ivory],
  [.043, .056, cuff], [.047, .056, cuff], [.048, .058, copper], [.059, .058, copper],
  [.061, .059, cuff], [.066, .059, 0x151b23], [.068, .065, suit], [.076, .07, suit],
  [.084, .068, 0x263039], [.097, .072, suit], [.114, .074, suit], [.133, .072, 0x253341],
  [.15, .076, suit], [.184, .078, suit], [.206, .075, 0x2b3c46], [.245, .082, suit], [.54, .095, suit],
];

function forearm(GE, material, side, name, hand) {
  const rim = GE.wheelHand.cuff.map(i => new GE.Vector3().fromBufferAttribute(hand.geometry.attributes.position, i));
  const origin = new GE.Vector3(), count = rim.length;
  for (const p of rim) origin.add(p);
  origin.divideScalar(count);
  for (const p of rim) p.sub(origin);
  const axis = new GE.Vector3().crossVectors(rim[0], rim[5]).normalize().multiplyScalar(-side);
  const radial = rim.map(p => p.clone().projectOnPlane(axis).normalize());
  const positions = [], colors = [], uv = [], index = [], dye = new GE.Color();
  for (const [distance, radius, color] of sleeve) for (let i = 0; i < count; i++) {
    const k = positions.length / 3, next = i + 1 === count ? k - i : k + 1;
    const u = i / count, fold = distance < .07 ? .001 * Math.sin(tau * 3 * u)
      : .003 * Math.sin(tau * 4 * u + 36 * distance) + .002 * Math.cos(tau * 5 * u - 43 * distance);
    const p = distance ? radial[i].clone().multiplyScalar(radius + fold).addScaledVector(axis, distance) : rim[i];
    positions.push(p.x, p.y, p.z);
    dye.setHex(color).multiplyScalar(1 + 42 * fold);
    colors.push(dye.r, dye.g, dye.b);
    uv.push(3 * u, 9 * distance);
    if (!distance) continue;
    if (side > 0) index.push(k - count, k, next - count, next - count, k, next);
    else index.push(k - count, next - count, k, next - count, next, k);
  }
  const mesh = part(GE, material, `${name} forearm`, positions, colors, uv, index);
  mesh.position.copy(origin);
  const { geometry } = mesh, attr = geometry.attributes.position.setUsage(GE.DynamicDrawUsage);
  const direction = new GE.Vector3(), previous = new GE.Vector3(), p = new GE.Vector3();
  const bend = new GE.Quaternion(), twist = new GE.Quaternion();
  function update(bodyToWheel) {
    // Follow the grip with the wrist but aim the sleeve back at the seated
    // elbow. Ease the twist only through the short, flexible cuff.
    direction.set(side * .468, .106, .192).applyMatrix4(bodyToWheel).sub(origin).normalize();
    if (direction.distanceToSquared(previous) < 1e-8) return;
    previous.copy(direction);
    mesh.quaternion.setFromUnitVectors(axis, direction);
    bend.copy(mesh.quaternion).invert();
    for (let j = 0; sleeve[j][0] < .047; j++) {
      twist.identity().slerp(bend, 1 - sleeve[j][0] / .047);
      for (let i = j * count; i < (j + 1) * count; i++) {
        p.fromArray(positions, 3 * i).applyQuaternion(twist);
        attr.setXYZ(i, p.x, p.y, p.z);
      }
    }
    attr.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  return { mesh, update };
}

export function buildDriver(GE, finishes) {
  const model = new GE.Group(), bodyToWheel = new GE.Matrix4();
  model.name = 'Racer / driver';
  const arms = sides.map(side => {
    const name = side < 0 ? 'left' : 'right';
    const hand = glove(GE, finishes.hide, side, name);
    const arm = forearm(GE, finishes.fabric, side, name, hand);
    model.add(hand, arm.mesh);
    return arm;
  });
  return {
    model,
    update(body, steering) {
      bodyToWheel.copy(steering).invert().multiply(body);
      for (const arm of arms) arm.update(bodyToWheel);
    },
  };
}
