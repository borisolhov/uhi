#!/usr/bin/env python3
"""
Пробна версія сайту в web/<назва>/ (напр. web/v2/) — генерується з основних сторінок, щоб не розходитися з ними.

Що робить:
  • копіює index/map/compare/methodology.html у web/<назва>/;
  • додає <base href="../"> — стилі, скрипти й дані беруться з основного сайту, нічого не дублюється;
  • задає window.UHI: стартовий шар, порядок шарів, префікс посилань (їх читають js/app.js і js/home.js);
  • переводить усі внутрішні посилання й якорі на сторінки пробної версії;
  • додає помітку «Пробна версія» з посиланням на основну;
  • замінює тексти, залежні від стартового шару (герой головної).

Запуск:  python scripts/make_variant.py          (версія v2: стартовий шар UTFVI)
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
PAGES = ["index.html", "map.html", "compare.html", "methodology.html"]

VARIANTS = {
    "v2": {
        "label": "Пробна версія: на старті — «Гарячі точки міста» (UTFVI) замість денного перегріву.",
        "config": {"defaultLayer": "utfvi", "order": ["utfvi", "dt_day", "dt_night", "ndvi", "bld_type"], "prefix": "v2/",
                   # місто відкривається на весь екран без порожніх кутів; превью головної — центр Києва
                   "fillView": True,
                   "hero": {"city": "kyiv", "center": [30.5234, 50.4501], "zoom": 12.3}},
        # заміни тексту на головній (точний збіг, інакше скрипт зупиниться)
        "index": [
            ('<h1>Наскільки влітку розпечений ваш район?</h1>',
             '<h1>Де у вашому місті влітку гарячі, а де прохолодні місця?</h1>'),
            ('Знайдіть свою вулицю на карті й за кілька секунд побачите, наскільки там нагрівається асфальт і дахи вдень, чи встигає район охолонути вночі та скільки поруч зелені. Усе — порівняно з полями й луками за містом.',
             'Знайдіть свою вулицю на карті й побачите, чи належить вона до гарячих точок міста чи до його прохолодних куточків, чи встигає район охолонути вночі та скільки поруч зелені.'),
            ('<a class="hero-map" href="map.html#city=ivano_frankivsk&amp;layer=dt_day" aria-label="Відкрити карту Івано-Франківська">',
             '<a class="hero-map" href="map.html#city=kyiv&amp;layer=utfvi" aria-label="Відкрити карту Києва">'),
            ('<span class="callout"><b>Центр Івано-Франківська</b>Червоні шестикутники — найгарячіші місця: удень тут поверхня на 6–9 °C тепліша, ніж поля за містом.</span>',
             '<span class="callout"><b>Центр Києва</b>Зелені шестикутники — прохолодніші за середню забудову міста (парки, Дніпро, схили), червоні — його гарячі точки.</span>'),
            ('<p class="sub">Середній перегрів забудови порівняно з полями за містом, °C. Натисніть, щоб відкрити місто на карті.</p>',
             '<p class="sub">Яка частка забудови належить до гарячих точок міста («спекотно» і гірше за UTFVI), а яка — до прохолодних місць. Натисніть, щоб відкрити місто на карті.</p>'),
        ],
    },
}

INTERNAL = "|".join(re.escape(p) for p in PAGES)


def build(name, v):
    out = WEB / name
    out.mkdir(exist_ok=True)
    pre = v["config"]["prefix"]
    for page in PAGES:
        s = (WEB / page).read_text(encoding="utf-8")
        if page == "index.html":
            for a, b in v["index"]:
                if a not in s:
                    raise SystemExit(f"{name}/{page}: не знайдено текст для заміни: {a[:70]}…")
                s = s.replace(a, b)
        # посилання на сторінки сайту → сторінки пробної версії; якорі на тій самій сторінці теж
        s = re.sub(rf'href="({INTERNAL})', lambda m: f'href="{pre}{m.group(1)}', s)
        s = re.sub(r'href="#', f'href="{pre}{page}#', s)
        s = s.replace("location.replace('map.html'", f"location.replace('{pre}map.html'")
        head = (f'<head>\n  <base href="../">\n'
                f'  <script>window.UHI = {json.dumps(v["config"], ensure_ascii=False)};</script>\n'
                f'  <meta name="robots" content="noindex">')
        s = s.replace("<head>", head, 1)
        note = (f'<div class="variant-note">{v["label"]} '
                f'<a href="{page}">Відкрити основну версію</a></div>')
        if page == "map.html":
            s = s.replace('<div id="panelBody" class="panel-body">', '<div id="panelBody" class="panel-body">\n        ' + note, 1)
        else:
            s = re.sub(r'(<body[^>]*>\s*<div class="page[^"]*">)', lambda m: m.group(1) + "\n    " + note, s, count=1)
        if 'class="variant-note"' not in s:
            raise SystemExit(f"{name}/{page}: не вдалося вставити помітку версії")
        (out / page).write_text(s, encoding="utf-8")
        print(f"✓ web/{name}/{page}")


if __name__ == "__main__":
    for name, v in VARIANTS.items():
        build(name, v)
