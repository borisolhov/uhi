// Чисті функції роботи з сіткою міста (без DOM): їх використовують і сайт, і тести в Node.
//
// Розрахунок зроблено на квадратній сітці 100 м у UTM (як в Earth Engine і статті).
// Показуємо шестикутні комірки площею 1 га: кожен шестикутник бере значення квадратної
// комірки, у яку потрапляє його центр. Геометрія — та сама, що hex_of() у scripts/prepare_web.py.
// proj4 передається параметром: у браузері це глобальний proj4 з CDN, у тесті — пакет npm.

const SQ3 = Math.sqrt(3);

// Осьові координати (q, r) шестикутника для точки (px, py) у метрах від верхнього лівого кута сітки, y догори.
export function hexOf(px, py, a) {
  const q = (SQ3 / 3 * px - py / 3) / a, r = (2 / 3 * py) / a;
  const x = q, z = r, y = -x - z;
  let rx = Math.floor(x + 0.5), ry = Math.floor(y + 0.5), rz = Math.floor(z + 0.5);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (!(dy > dz)) rz = -rx - ry;
  return { q: rx, r: rz };
}

export function hexCenter(q, r, a) {
  return [a * (SQ3 * q + SQ3 / 2 * r), a * 1.5 * r];
}

// Шестикутник (q, r, центр у UTM) і квадратна комірка розрахунку (row, col) для точки lon/lat;
// null, якщо центр шестикутника поза сіткою міста.
export function cellOf(proj4, city, lon, lat) {
  const g = city.grid;
  const [x, y] = proj4('EPSG:4326', g.proj4, [lon, lat]);
  const { q, r } = hexOf(x - g.x0, y - g.y0, g.hex_a);
  return hexCell(city, q, r);
}

export function hexCell(city, q, r) {
  const g = city.grid;
  const [cx, cy] = hexCenter(q, r, g.hex_a);
  const col = Math.floor(cx / g.res), row = Math.floor(-cy / g.res);
  if (col < 0 || row < 0 || col >= g.width || row >= g.height) return null;
  return { q, r, row, col, ux: g.x0 + cx, uy: g.y0 + cy };
}

// Межі шестикутника як замкнений полігон у lon/lat (вершиною догори).
export function cellPolygon(proj4, city, cell) {
  const a = city.grid.hex_a, pts = [];
  for (let i = 0; i <= 6; i++) {
    const ang = Math.PI / 180 * (60 * (i % 6) - 30);
    pts.push(proj4(city.grid.proj4, 'EPSG:4326', [cell.ux + a * Math.cos(ang), cell.uy + a * Math.sin(ang)]));
  }
  return pts;
}

// Усі шестикутники, центри яких потрапляють у прямокутник UTM [minx, miny, maxx, maxy] (для векторного показу).
export function hexesInBox(city, minx, miny, maxx, maxy, limit = 6000) {
  const g = city.grid, a = g.hex_a, out = [];
  const pyMin = miny - g.y0 - a, pyMax = maxy - g.y0 + a;
  const r0 = Math.floor(pyMin / (1.5 * a)), r1 = Math.ceil(pyMax / (1.5 * a));
  for (let r = r0; r <= r1; r++) {
    const qMin = Math.floor((minx - g.x0 - a) / (SQ3 * a) - r / 2), qMax = Math.ceil((maxx - g.x0 + a) / (SQ3 * a) - r / 2);
    for (let q = qMin; q <= qMax; q++) {
      const c = hexCell(city, q, r);
      if (c) out.push(c);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

// Значення всіх смуг у комірці: {dt_day: 3.12, dt_night: null, ...}
export function valuesAt(city, data, cell) {
  const g = city.grid, n = g.width * g.height, i = cell.row * g.width + cell.col;
  const out = {};
  city.bands.forEach((b, k) => {
    const v = data[k * n + i];
    out[b] = v === city.nodata ? null : v / city.scales[k];
  });
  return out;
}

// Номер класу значення за описом шару з layers.json (той самий принцип, що в prepare_web.py).
export function classIndex(layer, v) {
  if (v === null || v === undefined) return -1;
  if (layer.kind === 'categories') return layer.values.indexOf(Math.round(v));
  let i = 0;
  while (i < layer.breaks.length && v >= layer.breaks[i]) i++;
  return i;
}

// Число українською: кома як десятковий роздільник, справжній мінус.
export function fmt(v, decimals) {
  const s = Math.abs(v).toFixed(decimals).replace('.', ',');
  return (v < 0 && Number(s.replace(',', '.')) !== 0 ? '−' : '') + s;
}
