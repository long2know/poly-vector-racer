import { random } from './math.js';

const size = 2048;
const swatches = ['#22534b', '#8b3930', '#335469', '#ad6d31', '#396968', '#ad4937', '#344054', '#cfa057'];
export const tenants = [
  'NORTHLINE COFFEE', 'BOOKS & MAPS', 'SUNRISE BAKERY', 'GARDEN MARKET', 'CORK & VINE',
  'THE ROASTERY', 'FOLIO', 'MARIGOLD', 'ROSE & FINCH', 'THE CELLAR',
  'CAFÉ MERIDIAN', 'CITY PRESS', 'SUGAR MILL', 'LANTERN FLORAL', 'RIVER HOUSE',
];

// Normalized, bottom-up UV rectangles; inset each cut slightly for mip filtering.
export function cut(x, y, w, h, width = size, height = size) {
  return [(x + 1) / width, 1 - (y + h - 1) / height, (x + w - 1) / width, 1 - (y + 1) / height];
}

function canvas(GE, pixels, high, name, paint) {
  if (typeof document === 'undefined') return null;
  const page = document.createElement('canvas');
  page.width = page.height = pixels;
  const g = page.getContext('2d', { alpha: false });
  paint(g);
  const map = new GE.CanvasTexture(page);
  map.name = `Meridian / ${name}`;
  map.colorSpace = GE.SRGBColorSpace;
  map.anisotropy = high ? 8 : 2;
  return map;
}

function wash(g, w, h, ...colors) {
  const light = g.createLinearGradient(0, 0, 0, h);
  colors.forEach((color, i) => light.addColorStop(i / (colors.length - 1), color));
  g.fillStyle = light;
  g.fillRect(0, 0, w, h);
}

function rect(g, color, ...bounds) {
  g.fillStyle = color;
  g.fillRect(...bounds);
}

function oval(g, color, x, y, rx, ry, angle = 0) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();
}

function shop(g, kind, r) {
  if (kind === 7) {
    wash(g, 512, 384, '#252d30', '#747b78', '#424445');
    for (let j = 0; j < 384; j += 9) {
      rect(g, '#15171991', 0, j, 512, 3);
      rect(g, '#ddd8cc70', 0, j + 4, 512, 1);
    }
    rect(g, '#293334', 0, 105, 512, 67);
    for (let x = 15; x < 512; x += 82) {
      rect(g, '#121f22', x, 114, 68, 50);
      rect(g, '#71838a', x + 3, 117, 61, 27);
    }
    return;
  }
  if (kind === 6) {
    wash(g, 512, 384, '#30231a', '#68432e', '#412719');
    for (let i = 0; i < 300; i++) rect(g, '#160d081f', r() * 512, r() * 384, 2, r() * 97);
    for (const x of [18, 264]) for (const [y, h] of [[12, 93], [113, 162], [283, 86]]) {
      rect(g, '#2c1b15', x, y, 230, h);
      rect(g, '#a27647', x + 7, y + 5, 216, h - 10);
      rect(g, '#36231d', x + 11, y + 8, 208, h - 16);
      rect(g, '#68412c', x + 24, y + 17, 182, h - 34);
    }
    return;
  }
  const lobby = kind === 5;
  wash(g, 512, 384, '#1c1a1b', lobby ? '#a88d6e' : '#75503c', '#332421', '#191a1f');
  for (let x = 0; x < 512; x += lobby ? 64 : 15) rect(g, '#160e0d45', x, 0, 3, 384);
  if (lobby) {
    rect(g, '#3f3f39', 165, 92, 182, 221);
    rect(g, '#856849', 178, 102, 156, 204);
    rect(g, '#301f1b', 254, 101, 4, 207);
    rect(g, '#594133', 0, 231, 149, 81);
    rect(g, '#e1d4b6', 0, 227, 155, 9);
    for (let i = 0; i < 36; i++) oval(g, i % 2 ? '#496347' : '#253f36',
      424 + r() * 51, 140 + r() * 135, 28, 6, 2 * r() - 1);
    rect(g, '#806346', 426, 240, 48, 68);
  } else {
    const paints = ['#dbaa64', '#a25035', '#dbc996', '#4e7563', '#7c3331', '#a89b74'];
    const menu = kind === 0 || kind === 2;
    for (const y of [155, 207, 259, 311]) {
      for (let x = 9; x < 500; x += kind === 1 ? 14 : 26) {
        const ink = paints[Math.floor(r() * paints.length)], h = 24 + r() * 18;
        if (kind === 1) {
          rect(g, ink, x, y - h, 12, h);
          rect(g, '#eee0c6', x, y - 9, 12, 2);
          rect(g, '#120e0d6c', x + 8, y - h, 4, h);
        } else if (kind === 2 || kind === 3) {
          for (let j = 0; j < 3; j++) {
            const u = x + r() * 12, v = y - 7 - j * 8;
            oval(g, kind === 2 ? '#e3af60' : ink, u, v, 13, 7, -.4);
            oval(g, '#fff1b992', u - 5, v - 2, 5, 1, -.4);
          }
        } else {
          rect(g, '#2a2d20', x + 5, y - 40, 7, 18);
          rect(g, '#253427', x, y - 29, 17, 29);
          rect(g, ink, x, y - 23, 17, 16);
          rect(g, '#ffe6aa', x + 3, y - 30, 2, 19);
        }
      }
      rect(g, '#3c2119', 0, y, 512, 10);
      rect(g, '#bf9555', 0, y, 512, 3);
    }
    if (menu) {
      rect(g, '#c69966', 66, 93, 136, 143);
      rect(g, '#26302d', 70, 97, 128, 135);
      g.font = 'italic 25px Georgia, serif';
      g.fillStyle = '#fce8c5';
      g.fillText(kind === 0 ? 'Coffee' : 'Pastries', 134, 120);
      for (let y = 142; y < 218; y += 13) {
        g.fillRect(82, y, 44 + r() * 29, 2);
        g.fillRect(172, y, 12, 2);
      }
    }
    rect(g, '#17191a', 0, 319, 512, 65);
    rect(g, '#a67747', 0, 318, 512, 7);
  }
  for (const x of [63, 202, 317, 454]) {
    const y = 44 + r() * 47, halo = g.createRadialGradient(x, y, 2, x, y, 83);
    halo.addColorStop(0, '#ffc77a');
    halo.addColorStop(1, '#eb9a4000');
    rect(g, halo, x - 83, y - 83, 166, 166);
    rect(g, '#191e1c', x - 1, 0, 2, y);
    oval(g, '#623c2c', x, y, 14, 9);
    oval(g, '#fff2ce', x, y + 5, 15, 4);
  }
  wash(g, 512, 384, '#110f15ac', '#170d0908', '#18101c43');
}

function casement(g, kind, street) {
  wash(g, 256, 320, '#263a47', '#7e9195', '#373c40');
  if (street) {
    g.globalAlpha = .28;
    g.drawImage(street, 518 + kind * 127, 599, 228, 281, 0, 0, 256, 320);
    g.globalAlpha = 1;
  }
  for (const x of [0, 202]) for (let i = 0; i < 9; i++) {
    rect(g, i % 2 ? '#aa907441' : '#d0c8a96d', x + i * 6, 5, 7, 310);
  }
  const blind = [0, 79, 126, 238, 32, 0][kind];
  for (let i = 0; i < blind; i += 7) {
    rect(g, kind % 2 ? '#867567' : '#a39781', 0, i, 256, 6);
    rect(g, '#3f3935', 0, i + 6, 256, 1);
  }
  for (const x of [0, 124, 248]) rect(g, '#252422', x, 0, 8, 320);
  for (const y of [0, 77, 311]) rect(g, '#352f2a', 0, y, 256, 9);
  wash(g, 256, 320, '#100c0ae0', '#20151436', '#120e122d');
}

function dial(g) {
  rect(g, '#42544f', 0, 0, 256, 320);
  for (const [radius, color] of [[126, '#9c7b4a'], [116, '#241e17'], [111, '#f5e2b2']])
    oval(g, color, 128, 160, radius, radius);
  g.translate(128, 160);
  for (let i = 0; i < 60; i++) {
    rect(g, '#342d2c', i % 5 ? -1 : -3, -106, i % 5 ? 2 : 6, i % 5 ? 8 : 24);
    g.rotate(Math.PI / 30);
  }
  g.rotate(-1.12);
  rect(g, '#17202b', -6, -66, 12, 78);
  g.rotate(2.17);
  rect(g, '#17202b', -4, -95, 8, 112);
  oval(g, '#ae652d', 0, 0, 9, 9);
}

function curtainWall(g, assets) {
  const r = random(1164);
  g.scale(1024 / 960, 1024 / 960);
  wash(g, 960, 960, '#526e7e', '#68848e', '#284350');
  if (assets.sky?.image && assets.street?.image) {
    g.globalAlpha = .32;
    g.drawImage(assets.sky.image, 1150, 140, 1440, 830, 0, 0, 960, 960);
    g.globalAlpha = .23;
    g.drawImage(assets.street.image, 1036, 12, 487, 435, 0, 0, 960, 960);
    g.globalAlpha = 1;
  }
  for (let y = 0; y < 960; y += 160) for (let x = 0; x < 960; x += 160) {
    rect(g, '#122736', x, y, 160, 26);
    rect(g, '#a1b7b0', x, y + 23, 160, 3);
    for (let i = x; i < x + 160; i += 80) {
      if (r() < .35) {
        const drop = 32 + r() * 91;
        rect(g, '#bcbba678', i, y + 28, 80, drop);
        for (let j = 0; j < drop; j += 6) rect(g, '#2a282b58', i, y + 28 + j, 80, 1);
      }
      rect(g, r() < .18 ? '#fdd49035' : '#0c2e45' + (r() > .4 ? '4a' : '77'), i, y + 26, 80, 134);
      rect(g, '#253943', i, y, 5, 160);
      rect(g, '#c2cdca', i + 4, y, 2, 160);
      if (r() < .2) rect(g, '#ffe4aab7', i + 14, y + 44, 52, 3);
    }
  }
}

export function meridianAtlas(GE, assets, world, high) {
  const parks = world.areas.filter(a => a.kind === 'park').map(a => a.name);
  const labels = [...new Set([...tenants, ...parks, ...world.buildings.map(b => b.name), ...world.roads.map(r => r.name)])];
  const signs = new Map(), r = random(914);
  const rows = world.roads.map(r => r.name);
  const map = canvas(GE, size, high, 'shop joinery and enamel', g => {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const paint = (x, y, w, h, draw) => {
      g.save();
      g.translate(x, y);
      g.beginPath();
      g.rect(0, 0, w, h);
      g.clip();
      draw();
      g.restore();
    };
    for (let i = 0; i < 8; i++) {
      paint(i % 4 * 512, Math.floor(i / 4) * 384, 512, 384, () => shop(g, i, r));
      paint(i * 256, 768, 256, 320, () => {
        if (i < 6) casement(g, i, assets.street?.image);
        else if (i === 6) dial(g);
        else {
          wash(g, 256, 320, '#144b55', '#256771', '#143d47');
          g.font = 'bold 172px Georgia, serif';
          g.fillStyle = '#fbd6a0';
          g.fillText('M', 128, 137);
          g.font = 'bold 34px Arial, sans-serif';
          g.fillText('MERIDIAN', 128, 238, 202);
          for (const y of [12, 302]) g.fillRect(10, y, 236, 5);
        }
      });
    }
    swatches.forEach((color, i) => paint(i * 256, 1088, 256, 128, () => {
      rect(g, color, 0, 0, 256, 128);
      for (let x = 0; x < 256; x += 32) {
        if (i < 4) rect(g, '#f7e6c4', x + 8, 0, i % 2 ? 15 : 4, 128);
        rect(g, '#1b110b28', x, 0, 1, 128);
      }
      if (i >= 4) rect(g, '#fbe7be', 0, 110, 256, 2);
      rect(g, '#fbe7be', 0, 118, 256, 4);
      wash(g, 256, 128, '#230e0f77', '#ffffff11', '#11262b38');
    }));
    labels.slice(0, 39).forEach((label, i) => {
      const x = i % 4 * 512, y = 1216 + Math.floor(i / 4) * 80, street = rows.includes(label);
      signs.set(label, cut(x, y, 512, 80));
      paint(x, y, 512, 80, () => {
        const trim = street ? '#e1f0e5' : '#d1b581';
        rect(g, trim, 0, 0, 512, 80);
        rect(g, street ? '#175047' : ['#273832', '#342420', '#623931', '#203142'][i % 4], 4, 4, 504, 72);
        g.font = street ? 'bold 49px Arial, sans-serif' : 'bold 45px Georgia, serif';
        g.fillStyle = street ? '#fffdf2' : '#ffe5b9';
        g.fillText((label ?? 'Meridian').toUpperCase(), 256, 43, 466);
      });
      paint(1536, 1936, 80, 80, () => {
        rect(g, '#fffcf3', 0, 0, 80, 80);
        rect(g, '#184a83', 4, 4, 72, 72);
        g.fillStyle = '#fffef9';
        g.font = 'bold 63px Arial, sans-serif';
        g.fillText('P', 40, 44);
      });
    });
    for (let i = 0; i < 11000; i++)
      rect(g, i % 2 ? '#eedab51a' : '#1b121e13', r() * size, r() * size, 1 + r() * 3, 1);
  });
  const glass = canvas(GE, 1024, high, 'curtain wall', g => curtainWall(g, assets));
  if (glass) glass.wrapS = glass.wrapT = GE.RepeatWrapping;
  const shade = canvas(GE, 64, high, 'furniture contacts', g => {
    const fade = g.createRadialGradient(32, 32, 5, 32, 32, 32);
    fade.addColorStop(0, '#ffffff');
    fade.addColorStop(.46, '#acacac');
    fade.addColorStop(1, '#000000');
    rect(g, fade, 0, 0, 64, 64);
  });
  return {
    map, glass, shade,
    sign: name => signs.get(name),
    shop: i => cut(i % 4 * 512, Math.floor(i / 4) * 384, 512, 384),
    pane: i => cut(i * 256, 768, 256, 320),
    awning: i => cut(i * 256, 1088, 256, 128),
    parking: cut(1536, 1936, 80, 80),
    clock: cut(1536, 800, 256, 256),
    pennant: cut(1792, 768, 256, 320),
  };
}
