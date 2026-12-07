import { cellOf, cellPolygon, hexesInBox, valuesAt, classIndex, fmt } from './grid.js?v=e7fab699b1';

const BASEMAP = 'https://tiles.openfreemap.org/styles/positron';
const GEOCODER = 'https://nominatim.openstreetmap.org/search';
const ATTRIBUTION = [
  'Дані: Landsat 8/9 (USGS/NASA)', 'ECOSTRESS (NASA)', 'ESA WorldCover', 'GHSL (JRC)',
  'Dynamic World (Google, WRI)', 'будівлі © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> (ODbL)',
  'пошук адреси: Nominatim'
].join(' · ');
// З цього масштабу комірки малюються векторними шестикутниками з тонкими межами (до нього — картинкою).
const HEX_ZOOM = 14;

const $ = id => document.getElementById(id);
// Налаштування версії сайту (window.UHI задають сторінки пробних версій, напр. web/v2/): стартовий шар і порядок шарів
const CFG = window.UHI || {};
const state = { city: null, layer: CFG.defaultLayer || 'dt_day', cell: null, data: {}, meta: null, layers: null, order: null };

// ---------- Завантаження ----------
const [meta, layersCfg] = await Promise.all([
  fetch('data/cities.json').then(r => r.json()),
  fetch('data/layers.json').then(r => r.json())
]);
state.meta = meta;
state.layers = layersCfg.layers;
state.order = CFG.order || layersCfg.order;

// Діапазон «багатоповерхівки тепліші за приватний сектор» зі статті — для пояснення в картці
const diffs = meta.cities.map(c => c.article?.apt_minus_priv).filter(Boolean);
const RANGE = diffs.length ? {
  day: [Math.min(...diffs.map(d => d.day)), Math.max(...diffs.map(d => d.day))],
  night: [Math.min(...diffs.map(d => d.night)), Math.max(...diffs.map(d => d.night))]
} : null;

// стан з адресного рядка: #city=kyiv&layer=dt_night&pt=lat,lon
const hash = new URLSearchParams(location.hash.slice(1));
state.city = meta.cities.find(c => c.id === hash.get('city')) || meta.cities[0];
if (state.order.includes(hash.get('layer'))) state.layer = hash.get('layer');
const startPt = (hash.get('pt') || '').split(',').map(Number);
const MOBILE = matchMedia('(max-width: 760px)');

// ---------- Карта ----------
const map = new maplibregl.Map({
  container: 'map',
  style: BASEMAP,
  bounds: boundsOf(state.city),
  fitBoundsOptions: { padding: 20 },
  attributionControl: false,
  maxZoom: 17,
  minZoom: 5
});
if (CFG.fillView) map.jumpTo(map.cameraForBounds(viewOf(state.city), { padding: 0 }));
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: ATTRIBUTION }));

const opacity = () => +$('opacity').value;

map.on('load', () => {
  const firstSymbol = map.getStyle().layers.find(l => l.type === 'symbol')?.id;
  map.addSource('heat', { type: 'image', url: imageUrl(), coordinates: state.city.corners });
  map.addLayer({
    id: 'heat', type: 'raster', source: 'heat',
    paint: { 'raster-opacity': rasterOpacity(), 'raster-resampling': 'nearest', 'raster-fade-duration': 0 }
  }, firstSymbol);
  map.addSource('hex', { type: 'geojson', data: emptyFC() });
  map.addLayer({ id: 'hex-fill', type: 'fill', source: 'hex', minzoom: HEX_ZOOM,
    paint: { 'fill-color': ['get', 'c'], 'fill-opacity': opacity() } }, firstSymbol);
  map.addLayer({ id: 'hex-line', type: 'line', source: 'hex', minzoom: HEX_ZOOM,
    paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 14, .4, 17, 1.2], 'line-opacity': .7 } }, firstSymbol);
  map.addSource('cell', { type: 'geojson', data: emptyFC() });
  map.addLayer({ id: 'cell-halo', type: 'line', source: 'cell', paint: { 'line-color': '#fff', 'line-width': 5 } });
  map.addLayer({ id: 'cell', type: 'line', source: 'cell', paint: { 'line-color': '#1f1d1a', 'line-width': 2 } });
  if (startPt.length === 2 && startPt.every(Number.isFinite)) {
    map.jumpTo({ center: [startPt[1], startPt[0]], zoom: 15 });
    selectPoint(startPt[1], startPt[0], { quiet: true });
  }
  updateHexes();
});
map.on('moveend', updateHexes);
map.on('click', e => selectPoint(e.lngLat.lng, e.lngLat.lat));
map.getCanvas().style.cursor = 'crosshair';

// На загальних масштабах — картинка, на великих — векторні шестикутники (картинка ховається).
function rasterOpacity() { return ['step', ['zoom'], opacity(), HEX_ZOOM, 0]; }

// Векторні шестикутники лише для видимої частини карти: кількасот–кілька тисяч комірок.
let hexJob = 0;
async function updateHexes() {
  const src = map.getSource('hex');
  if (!src) return;
  if (map.getZoom() < HEX_ZOOM) { src.setData(emptyFC()); return; }
  const job = ++hexJob, c = state.city, L = state.layers[state.layer];
  const data = await loadValues(c);
  if (job !== hexJob) return;
  const b = map.getBounds(), g = c.grid;
  const pts = [[b.getWest(), b.getSouth()], [b.getWest(), b.getNorth()], [b.getEast(), b.getSouth()], [b.getEast(), b.getNorth()]]
    .map(p => proj4('EPSG:4326', g.proj4, p));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const cells = hexesInBox(c, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), 9000);
  const k = c.bands.indexOf(state.layer), n = g.width * g.height, features = [];
  for (const cell of cells) {
    const raw = data[k * n + cell.row * g.width + cell.col];
    if (raw === c.nodata) continue;
    const i = classIndex(L, raw / c.scales[k]);
    if (i < 0) continue;
    features.push({ type: 'Feature', properties: { c: L.colors[i] },
                    geometry: { type: 'Polygon', coordinates: [cellPolygon(proj4, c, cell)] } });
  }
  src.setData({ type: 'FeatureCollection', features });
}

// Коротке повідомлення внизу екрана (телефон)
let toastTimer;
function toast(msg) {
  let t = $('toast');
  if (!t) { t = el('div', 'toast'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); }
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 3200);
}

// Спливна підказка біля точки кліку: проста мітка + значення + перехід до повної картки
const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, focusAfterOpen: false, maxWidth: '270px', offset: 10, className: 'pt-popup' });

// ---------- Інтерфейс ----------
renderCities();
renderLayers();
renderLegend();
updateSummary();

$('opacity').addEventListener('input', () => {
  if (map.getLayer('heat')) map.setPaintProperty('heat', 'raster-opacity', rasterOpacity());
  if (map.getLayer('hex-fill')) map.setPaintProperty('hex-fill', 'fill-opacity', opacity());
});
$('sheetHandle').addEventListener('click', () => toggleSheet());

function toggleSheet(open) {
  const p = $('panel');
  const v = open ?? !p.classList.contains('open');
  p.classList.toggle('open', v);
  $('sheetHandle').setAttribute('aria-expanded', String(v));
}

function renderCities() {
  $('cities').innerHTML = '';
  for (const c of meta.cities) {
    const b = el('button', 'chip', c.name);
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(c.id === state.city.id));
    b.onclick = () => setCity(c);
    $('cities').append(b);
  }
}

function renderLayers() {
  $('layers').innerHTML = '';
  for (const k of state.order) {
    const L = state.layers[k];
    const b = el('button', 'layer');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(k === state.layer));
    b.disabled = !state.city.layers.includes(k);
    const head = el('span', 'layer-head');
    head.append(el('span', 'layer-title', L.title), el('span', 'code', L.code + (L.unit ? `, ${L.unit}` : '')));
    b.append(head, el('span', 'layer-desc', L.short));
    b.onclick = () => setLayer(k);
    $('layers').append(b);
  }
}

function renderLegend() {
  const L = state.layers[state.layer];
  const box = $('legend');
  box.innerHTML = '';
  L.colors.forEach((c, i) => {
    const row = el('div', 'legend-item');
    const sw = el('span', 'swatch'); sw.style.background = c;
    row.append(sw, el('span', 'legend-plain', L.plain[i]));
    if (L.kind === 'classes') row.append(el('span', 'legend-range', L.labels[i] + (L.unit ? ` ${L.unit}` : '')));
    box.append(row);
  });
  // компактна легенда поверх карти (телефон): смуга кольорів і крайні мітки
  const mini = $('mapLegend');
  mini.innerHTML = '';
  mini.append(el('div', 'map-legend-title', L.title));
  const bar = el('div', 'map-legend-bar');
  L.colors.forEach(c => { const s = el('span'); s.style.background = c; bar.append(s); });
  const ends = el('div', 'map-legend-ends');
  ends.append(el('span', null, L.plain[0]), el('span', null, L.plain[L.plain.length - 1]));
  mini.append(bar, ends);
}

function updateSummary() {
  let sum = `${state.city.name} · ${state.layers[state.layer].title}`;
  if (state.cell) {                       // у згорнутій шторці видно значення вибраної точки
    const d = describe(state.layer, state.cell.v[state.layer]);
    sum += ': ' + cap(d.plain);
  }
  $('sheetSummary').textContent = sum;
  const pt = state.cell ? `&pt=${state.cell.lat.toFixed(5)},${state.cell.lon.toFixed(5)}` : '';
  history.replaceState(null, '', location.pathname + `#city=${state.city.id}&layer=${state.layer}${pt}`);
}

function setCity(c) {
  if (c.id === state.city.id) return;
  state.city = c;
  if (!c.layers.includes(state.layer)) state.layer = c.layers[0];
  clearSelection();
  renderCities(); renderLayers(); renderLegend(); updateSummary(); refreshImage();
  if (CFG.fillView) map.fitBounds(viewOf(c), { padding: 0, duration: 600 });
  else map.fitBounds(boundsOf(c), { padding: 20, duration: 600 });
  $('results').hidden = true;
}

function setLayer(k) {
  state.layer = k;
  renderLayers(); renderLegend(); updateSummary(); refreshImage(); updateHexes();
  if (state.cell) { showCell(); showPopup(); }
}

function refreshImage() {
  const src = map.getSource('heat');
  if (src) src.updateImage({ url: imageUrl(), coordinates: state.city.corners });
}

// ---------- Вибір точки ----------
async function selectPoint(lon, lat, opts = {}) {
  const c = state.city;
  const cell = cellOf(proj4, c, lon, lat);
  const v = cell ? valuesAt(c, await loadValues(c), cell) : null;
  if (!cell || (v.dt_day === null && v.ndvi === null)) {
    clearSelection();
    const msg = `Ця точка поза зоною аналізу для міста ${c.name}. Клацніть ближче до центру або оберіть інше місто.`;
    $('info').innerHTML = `<p class="out">${msg}</p>`;
    if (MOBILE.matches) toast(msg);
    else popup.setLngLat([lon, lat]).setDOMContent(el('p', 'pp-out', msg)).addTo(map);
    updateSummary();
    return;
  }
  state.cell = { ...cell, lon, lat, v };
  map.getSource('cell')?.setData({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [cellPolygon(proj4, c, cell)] } }]
  });
  showCell();
  updateSummary();
  if (MOBILE.matches) {
    // на телефоні картка відкривається в шторці, а карта зсувається, щоб точка лишилась видимою над нею
    popup.remove();
    toggleSheet(true);
    requestAnimationFrame(() => {
      scrollToCard($('panelBody'), opts.quiet);
      const sheetH = $('panel').getBoundingClientRect().height;
      map.easeTo({ center: [lon, lat], padding: { top: 0, bottom: sheetH, left: 0, right: 0 }, duration: 400 });
    });
  } else {
    showPopup();
    revealCard(opts.quiet);
  }
}

// Опис значення показника k: проста мітка, число з одиницею, пояснення, колір класу
function describe(k, x) {
  const L = state.layers[k];
  const i = classIndex(L, x);
  const color = i >= 0 ? L.colors[i] : 'transparent';
  if (k === 'bld_type' && x === 0) return { plain: 'немає даних', note: 'комірка поза зоною, для якої завантажено дані OpenStreetMap', color: 'transparent', empty: true };
  if (x === null) {
    const note = k === 'dt_night' ? 'менше 5 придатних нічних знімків для цієї комірки'
      : k === 'bld_type' ? (state.city.osm === false ? 'дані OpenStreetMap для цього міста ще не оброблено' : 'будівель у комірці немає')
      : 'немає даних для цієї комірки';
    return { plain: 'немає даних', note, color: 'transparent', empty: true };
  }
  if (L.kind === 'categories') return { plain: L.plain[i] ?? '—', note: L.explain[i] ?? '', color };
  let note = L.explain[i];
  if (L.classnames) note += `; екологічний стан «${L.classnames[i]}»`;
  if (k === 'dt_day' && state.city.dt_day_comparable === false)
    note += '. * У статті денна ΔT цього міста не входить до порівняння міст: заміська місцевість дуже гаряча';
  const value = (k.startsWith('dt_') && x > 0 ? '+' : '') + fmt(x, L.decimals) + (L.unit ? ' ' + L.unit : '');
  return { plain: L.plain[i], value, note, color };
}

// Підказка біля точки: проста мітка великим, число й пояснення під нею
function showPopup() {
  if (!state.cell || MOBILE.matches) return;
  const { v, lon, lat } = state.cell, k = state.layer, L = state.layers[k];
  const d = describe(k, v[k]);
  const box = el('div', 'pp');
  const head = el('div', 'pp-head');
  const dot = el('span', 'pp-dot'); dot.style.background = d.color;
  head.append(dot, el('span', null, `${L.title} (${L.code})`));
  box.append(head, el('div', 'pp-plain', cap(d.plain)));
  if (d.value) box.append(el('div', 'pp-value', d.value));
  const more = el('button', 'pp-more', 'Усі показники й пояснення →');
  more.type = 'button';
  more.onclick = () => revealCard(false, true);
  box.append(more);
  popup.setLngLat([lon, lat]).setDOMContent(box).addTo(map);
}

function scrollToCard(scroller, quiet) {
  const top = scroller.scrollTop + $('info').getBoundingClientRect().top - scroller.getBoundingClientRect().top - 10;
  scroller.scrollTo({ top, behavior: quiet ? 'auto' : 'smooth' });
}

// Прокрутити панель до картки комірки й коротко підсвітити її
function revealCard(quiet, force) {
  const info = $('info'), panel = $('panel');
  const r = info.getBoundingClientRect(), pr = panel.getBoundingClientRect();
  const visible = r.top >= pr.top && r.top < pr.bottom - 120;
  if (!visible || force) scrollToCard(panel, quiet);
  if (!quiet) { info.classList.remove('flash'); void info.offsetWidth; info.classList.add('flash'); }
}

// «Що може пояснювати це значення»: прості зв'язки з дахами, зеленню й типом забудови.
// Це типові закономірності з дослідження, а не розрахунок причин для конкретної комірки.
function whyLines(v) {
  const out = [];
  const roof = v.f_built, ndvi = v.ndvi, t = v.bld_type;
  if (ndvi !== null && ndvi < 0 && (roof === null || roof < 0.05)) {
    out.push('Схоже, це водойма: вода нагрівається повільно, тому вдень вона прохолодніша за суходіл.');
    return out;
  }
  if (roof !== null) {
    const p = fmt(roof * 100, 0) + ' %';
    if (roof >= 0.3) out.push(`Дахи будівель займають ${p} площі — на сонці вони нагріваються найсильніше.`);
    else if (roof >= 0.1) out.push(`Дахи будівель займають ${p} площі.`);
    else if (v.urban === 1) out.push('Будівель майже немає: імовірно, тут дороги, майданчики чи пустир.');
  }
  if (ndvi !== null) {
    // пороги — ті самі класи, що в шарі «Зелень»: < 0,3 мало, 0,3–0,4 помірно, ≥ 0,4 багато
    const n = fmt(ndvi, 2), ci = classIndex(state.layers.ndvi, ndvi);
    const hot = (v.dt_day !== null && v.dt_day >= 3) || (v.utfvi !== null && v.utfvi >= 0.010);
    if (ci >= 4 && hot) out.push(`Зелені багато (NDVI ${n}), але комірка однаково гаряча: у межах 1 га поруч із деревами, імовірно, багато дахів і покриттів, і вони переважують.`);
    else if (ci >= 4) out.push(`Зелені багато (NDVI ${n}): рослини затіняють поверхню й випаровують воду, тому вона прохолодніша.`);
    else if (ci <= 2 && hot) out.push(`Зелені мало (NDVI ${n}): тіні й охолодження від рослин тут майже немає.`);
    else if (ci <= 2) out.push(`Зелені мало (NDVI ${n}).`);
    else out.push(`Зелені помірно (NDVI ${n}).`);
  }
  if (t === 1 && RANGE) out.push(`Переважають багатоповерхівки. У всіх містах дослідження вони тепліші за приватний сектор: удень на ${fmt(RANGE.day[0], 1)}–${fmt(RANGE.day[1], 1)} °C, уночі на ${fmt(RANGE.night[0], 1)}–${fmt(RANGE.night[1], 1)} °C.`);
  if (t === 2) out.push('Переважають приватні будинки — зазвичай вони нагріваються менше, ніж багатоповерхова забудова.');
  return out;
}

function showCell() {
  const { v, lon, lat } = state.cell;
  const box = $('info');
  box.innerHTML = '';
  const h = el('h3', 'cell-title', 'Комірка ≈ 1 га');
  h.append(el('span', 'tag', v.urban === 1 ? 'забудова' : 'незабудована територія'));
  box.append(h, el('p', 'cell-coords', `${lat.toFixed(5)}° пн. ш., ${lon.toFixed(5)}° сх. д.`));

  for (const k of state.order) {
    const L = state.layers[k];
    const d = describe(k, v[k]);
    const row = el('button', 'metric' + (k === state.layer ? ' active' : '') + (d.empty ? ' empty' : ''));
    row.type = 'button';
    row.disabled = !state.city.layers.includes(k);
    row.title = row.disabled ? '' : `Показати шар «${L.title}» на карті`;
    const dot = el('span', 'swatch'); dot.style.background = d.color;
    row.append(dot, el('span', 'metric-name', L.title), el('span', 'metric-value', d.value || ''),
               el('span', 'metric-plain', cap(d.plain)), el('span', 'metric-note', d.note));
    if (!row.disabled) row.onclick = () => setLayer(k);
    box.append(row);
  }

  const why = whyLines(v);
  if (why.length) {
    const w = el('div', 'why');
    w.append(el('h4', null, 'Що може пояснювати ці значення'));
    const ul = el('ul');
    why.forEach(t => ul.append(el('li', null, t)));
    w.append(ul, el('p', 'why-note', 'Це типові зв\'язки за даними дослідження, а не точний розрахунок причин для цієї комірки. Дороги й асфальт окремо не враховано.'));
    box.append(w);
  }

  const share = el('button', 'btn btn-quiet share', 'Скопіювати посилання на цю комірку');
  share.type = 'button';
  share.onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); share.textContent = 'Посилання скопійовано ✓'; }
    catch { share.textContent = 'Скопіюйте адресу з рядка браузера'; }
    setTimeout(() => { share.textContent = 'Скопіювати посилання на цю комірку'; }, 2500);
  };
  box.append(share);
  if (state.city.note) box.append(el('p', 'note-box', state.city.note));
}

function clearSelection() {
  state.cell = null;
  popup.remove();
  map.getSource('cell')?.setData(emptyFC());
  $('info').innerHTML = '<p class="placeholder">Клацніть по карті або знайдіть адресу, щоб побачити показники комірки й пояснення.</p>';
}

async function loadValues(c) {
  if (!state.data[c.id]) {
    state.data[c.id] = fetch(`data/${c.id}/values.bin`)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(b => new Int16Array(b));
  }
  return state.data[c.id];
}

// ---------- Пошук адреси (Nominatim, лише за натисканням «Знайти») ----------
let lastSearch = 0;
$('search').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('q').value.trim();
  if (!q) return;
  const wait = 1100 - (Date.now() - lastSearch);         // правила Nominatim: не частіше 1 запиту/с
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastSearch = Date.now();
  const [[w, s], [e2, n]] = boundsOf(state.city);
  const url = `${GEOCODER}?` + new URLSearchParams({
    q, format: 'jsonv2', limit: '5', countrycodes: 'ua', 'accept-language': 'uk',
    viewbox: `${w},${n},${e2},${s}`, bounded: '1'
  });
  const list = $('results');
  list.hidden = false;
  list.innerHTML = '<li class="msg">Шукаю…</li>';
  try {
    const res = await fetch(url).then(r => r.json());
    list.innerHTML = '';
    if (!res.length) {
      list.innerHTML = `<li class="msg">У межах міста ${state.city.name} нічого не знайдено. Спробуйте інакше або клацніть по карті.</li>`;
      return;
    }
    for (const r of res) {
      const li = el('li', null, r.display_name.split(', ').slice(0, 4).join(', '));
      li.tabIndex = 0;
      const go = () => {
        list.hidden = true;
        map.flyTo({ center: [+r.lon, +r.lat], zoom: 15 });
        selectPoint(+r.lon, +r.lat);
      };
      li.onclick = go;
      li.onkeydown = ev => { if (ev.key === 'Enter') go(); };
      list.append(li);
    }
  } catch {
    list.innerHTML = '<li class="msg">Пошук зараз недоступний. Клацніть по карті.</li>';
  }
});

// ---------- Допоміжне ----------
function imageUrl() { return `data/${state.city.id}/${state.layer}.png`; }
function emptyFC() { return { type: 'FeatureCollection', features: [] }; }
function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : s; }
// Заповнений екран: найбільший прямокутник із пропорціями видимої карти, що вміщається в коло аналізу
// (з невеликим запасом), навколо центру міста — без порожніх кутів довкола кола.
function viewOf(c) {
  const g = c.grid, R = g.width * g.res / 2 * 0.94;
  const cx = g.x0 + g.width * g.res / 2, cy = g.y0 - g.height * g.res / 2;
  const el = map.getContainer(), W = el.clientWidth || 1, H = el.clientHeight || 1;
  // на телефоні низ карти закриває згорнута шторка — рахуємо лише видиму частину
  const h = MOBILE.matches ? Math.max(1, H - 64) : H;
  const th = Math.atan2(h, W), hw = R * Math.cos(th), hh = R * Math.sin(th);
  const sw = proj4(g.proj4, 'EPSG:4326', [cx - hw, cy - hh]), ne = proj4(g.proj4, 'EPSG:4326', [cx + hw, cy + hh]);
  const nw = proj4(g.proj4, 'EPSG:4326', [cx - hw, cy + hh]), se = proj4(g.proj4, 'EPSG:4326', [cx + hw, cy - hh]);
  // береться внутрішній прямокутник у градусах, щоб і після перепроєкції кути лишались у колі
  return [[Math.max(sw[0], nw[0]), Math.max(sw[1], se[1])], [Math.min(ne[0], se[0]), Math.min(ne[1], nw[1])]];
}
function boundsOf(c) {
  const xs = c.corners.map(p => p[0]), ys = c.corners.map(p => p[1]);
  return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
