import { fmt } from './grid.js?v=e7fab699b1';

const [meta, cfg] = await Promise.all([
  fetch('data/cities.json').then(r => r.json()),
  fetch('data/layers.json').then(r => r.json())
]);
const L = cfg.layers;
// Налаштування версії (window.UHI у пробних версіях): стартовий шар, порядок шарів, префікс посилань
const CFG = window.UHI || {};
const DEF = CFG.defaultLayer || 'dt_day', ORDER = CFG.order || cfg.order, PRE = CFG.prefix || '';
const signed = v => v == null ? '—' : (v > 0 ? '+' : '') + fmt(v, 1);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// ---------- Жива міні-карта: центр Івано-Франківська з вулицями й підписами ----------
// місто превью задається у window.UHI.hero (пробні версії), типово — центр Івано-Франківська
const HERO = { city: 'ivano_frankivsk', center: [24.7111, 48.9215], zoom: 12.6, ...(CFG.hero || {}) };
const IF = meta.cities.find(c => c.id === HERO.city);
if (window.maplibregl && IF) {
  const m = new maplibregl.Map({
    container: 'heroMap', style: 'https://tiles.openfreemap.org/styles/positron',
    center: HERO.center, zoom: HERO.zoom, interactive: false, attributionControl: false
  });
  // контейнер міг змінити розмір після першого виміру (шрифти, сітка на телефоні) — переміряємо
  new ResizeObserver(() => m.resize()).observe(document.getElementById('heroMap'));
  m.on('load', () => {
    m.resize();
    const firstSymbol = m.getStyle().layers.find(l => l.type === 'symbol')?.id;
    m.addSource('heat', { type: 'image', url: `data/${IF.id}/${DEF}.png`, coordinates: IF.corners });
    m.addLayer({ id: 'heat', type: 'raster', source: 'heat',
                 paint: { 'raster-opacity': .62, 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } }, firstSymbol);
  });
}

// ---------- Що показує карта: картки шарів із кольоровою шкалою і прикладом ----------
const EXAMPLES = {
  dt_day: 'Приклад: «+5 °C, дуже гаряче» — удень поверхня на 5 градусів тепліша, ніж поля за містом.',
  dt_night: 'Приклад: «+2 °C, сильно тримає тепло» — уночі район не встигає охолонути.',
  utfvi: 'Порівнює комірку з рештою міста: від «прохолодно» до «розпечено».',
  ndvi: 'Від «без зелені» (асфальт, дахи, вода) до «густа зелень» (парк, ліс).',
  bld_type: 'Допомагає зрозуміти, чому сусідні комірки нагріваються по-різному.'
};
const QUESTIONS = {
  dt_day: 'Наскільки тут гаряче вдень?', dt_night: 'Чи охолоджується район уночі?',
  utfvi: 'Де найгарячіші місця в місті?', ndvi: 'Скільки тут зелені?', bld_type: 'Що тут збудовано?'
};
const lc = document.getElementById('layerCards');
for (const k of ORDER) {
  const l = L[k], card = el('article', 'layer-card');
  const ramp = el('span', 'ramp');
  [...l.colors].reverse().forEach(c => { const s = el('span'); s.style.background = c; ramp.append(s); });
  const h = el('h3', null, l.title);
  h.append(el('span', 'code', l.code));
  card.append(ramp, h, el('p', null, QUESTIONS[k] + ' ' + l.short), el('p', 'example', EXAMPLES[k]));
  lc.append(card);
}

// ---------- Картки міст: мініатюра стартового шару і його числа (числа статті) ----------
const box = document.getElementById('cityCards');
const pct = v => v == null ? '—' : fmt(v, 0) + ' %';
for (const c of meta.cities) {
  const art = c.article || {}, dayOk = c.dt_day_comparable !== false;
  const a = el('a', 'city-card');
  a.href = `${PRE}map.html#city=${c.id}&layer=${DEF}`;
  let nums;
  if (DEF === 'utfvi') {
    // частка забудованих комірок: «спекотно» і гірше (стаття) та «прохолодно» (растри сайту)
    const hot = art.share_utfvi_bad_pct ?? 100 * c.stats.share_utfvi.slice(3).reduce((x, y) => x + y, 0);
    const cool = 100 * c.stats.share_utfvi[0];
    nums = `<span><i class="dot" style="background:${L.utfvi.colors[4]}"></i>гарячих точок <b>${pct(hot)}</b></span>
      <span><i class="dot" style="background:${L.utfvi.colors[0]}"></i>прохолодних місць <b>${pct(cool)}</b></span>`;
  } else {
    const day = art.dT_day ?? c.stats.mean_dt_day, night = art.dT_night_ecostress ?? c.stats.mean_dt_night;
    nums = `<span><i class="dot day"></i>удень <b>${signed(day)} °C${dayOk ? '' : '*'}</b></span>
      <span><i class="dot night"></i>уночі <b>${signed(night)} °C</b></span>`;
    if (!dayOk) a.title = '* Поля довкола міста такі самі гарячі, як забудова, — у статті денний перегрів цього міста не входить до порівняння міст';
  }
  a.innerHTML = `
    <span class="thumb"><img src="data/${c.id}/${DEF}.png" alt="" loading="lazy"></span>
    <span class="nm">${c.name}</span>
    <span class="nums">${nums}</span>`;
  box.append(a);
}
const odd = meta.cities.filter(c => c.dt_day_comparable === false);
if (odd.length && DEF !== 'utfvi') {
  box.after(el('p', 'footnote', '* ' + odd.map(c => c.name).join(', ') +
    ': степові поля довкола міста влітку такі самі гарячі, як забудова, тому денний перегрів близький до нуля; у статті він не входить до денного порівняння міст.'));
}
