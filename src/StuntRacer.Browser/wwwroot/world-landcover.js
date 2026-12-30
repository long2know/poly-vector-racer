// Loaded only by the Realistic flight adapter. White cells in Natural Earth
// mean no evidence, not desert: normalize the remaining taps along a coast.
import { height, runs, width } from './world-landcover-data.js';
import { atlasCoordinates } from './world-atlas.js';

let pixels;
function unpack() {
  const bytes = atob(runs), grid = new Uint8Array(width * height);
  let offset = 0;
  for (let i = 0; i < bytes.length; i++) {
    const run = bytes.charCodeAt(i), end = offset + 1 + (run & 15);
    while (offset < end) grid[offset++] = run >>> 4;
  }
  return grid;
}

export function sampleLandCover(lon, lat) {
  const grid = pixels ??= unpack();
  const u = (lon / 360 + .5) * width - .5, v = Math.max(0, Math.min(height - 1, (.5 - lat / 180) * height - .5));
  const x = Math.floor(u), y = Math.floor(v), s = u - x, t = v - y;
  const a = (x % width + width) % width, b = (a + 1) % width, i = y * width, j = Math.min(height - 1, y + 1) * width;
  const nw = grid[i + a], ne = grid[i + b], sw = grid[j + a], se = grid[j + b];
  const w0 = nw && (1 - s) * (1 - t), w1 = ne && s * (1 - t), w2 = sw && (1 - s) * t, w3 = se && s * t;
  const sum = w0 + w1 + w2 + w3;
  return sum ? ((nw * w0 + ne * w1 + sw * w2 + se * w3) / sum - 1) / 14 : null;
}

// WFT1 uses locally translated Albers metres, not the equirectangular
// Atlas grid. Invert via authalic latitude to well below our 0.2° cell.
// Hawaii's short LCC span is also approximated at its two true parallels.
const radians = Math.PI / 180, e2 = .00669438, e = Math.sqrt(e2);
const m2 = s => (1 - s * s) / (1 - e2 * s * s);
const q = s => (1 - e2) * (s / (1 - e2 * s * s) + Math.atanh(e * s) / e);
function conic(first, second, meridian, lon, lat) {
  const a = Math.sin(first * radians), b = Math.sin(second * radians);
  const n = (m2(a) - m2(b)) / (q(b) - q(a)), c = m2(a) + n * q(a);
  const radius = 6378137 / n, scale = n * q(1);
  const base = radius * Math.sqrt(c - n * q(Math.sin(lat * radians))), theta = n * (lon - meridian) * radians;
  const east = base * Math.sin(theta), south = base * Math.cos(theta);
  return (x, z) => {
    const dx = east + x, dz = south - z;
    const beta = Math.asin(Math.max(-1, Math.min(1, (c - (dx * dx + dz * dz) / (radius * radius)) / scale)));
    return [meridian + Math.atan2(dx, dz) / (n * radians), (beta + e2 / 3 * Math.sin(2 * beta)) / radians];
  };
}

// Standard parallels, central meridian and WFT1 origin (tools/WorldFlight/build.py).
export const geographicCoordinates = {
  atlas: atlasCoordinates,
  conus: conic(29.5, 45.5, -96, -122.31, 47.53),
  alaska: conic(55, 65, -154, -151, 63),
  hawaii: conic(19, 27, -162, -157.85, 21.3),
};
