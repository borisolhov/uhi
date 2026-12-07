# Скриншоти сторінок (повна висота) на телефоні, планшеті й комп'ютері + помилки консолі.
# CDN-бібліотеки підставляються з node_modules, підложка OpenFreeMap — порожнім стилем (з пісочниці недоступна).
import json, subprocess, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
T = Path(__file__).parent; NM = T / 'node_modules'; SH = T / 'shots'; SH.mkdir(exist_ok=True)
pages = sys.argv[1:] or ['index.html', 'compare.html', 'methodology.html']
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8766', '-d', str(T.parent / 'web')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1); errs = []
BLANK = json.dumps({'version': 8, 'sources': {}, 'layers': [{'id': 'bg', 'type': 'background', 'paint': {'background-color': '#ece8e1'}}]})
LOCAL = {'maplibre-gl.js': NM / 'maplibre-gl/dist/maplibre-gl.js', 'maplibre-gl.css': NM / 'maplibre-gl/dist/maplibre-gl.css', 'proj4.js': NM / 'proj4/dist/proj4.js'}
def route(r):
    u = r.request.url
    if 'openfreemap' in u: return r.fulfill(body=BLANK, content_type='application/json')
    for k, f in LOCAL.items():
        if u.endswith(k): return r.fulfill(path=str(f))
    if 'fonts.g' in u: return r.abort()
    return r.continue_()
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader'])
        for pg_name in pages:
            for dev, vp in [('desktop', {'width': 1440, 'height': 900}), ('tablet', {'width': 820, 'height': 1180}), ('mobile', {'width': 390, 'height': 844})]:
                pg = b.new_page(viewport=vp)
                pg.on('pageerror', lambda e, n=pg_name: errs.append(f'{n}: {e}'))
                pg.on('console', lambda m, n=pg_name: m.type == 'error' and 'Failed to load resource' not in m.text and errs.append(f'{n}: {m.text}'))
                pg.route('**/*', route)
                pg.goto(f'http://localhost:8766/{pg_name}'); pg.wait_for_timeout(2200)
                w = pg.evaluate('document.documentElement.scrollWidth')
                print(pg_name, dev, 'ширина', w, '← ГОРИЗОНТАЛЬНИЙ СКРОЛ' if w > vp['width'] else '')
                pg.screenshot(path=str(SH / f'{pg_name[:-5]}_{dev}.png'), full_page=True)
        b.close()
finally:
    srv.terminate()
print('ПОМИЛКИ:', errs or 'немає')
