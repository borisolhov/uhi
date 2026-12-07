# Карта в безголовому Chromium: клік у центрі, наближення до векторних шестикутників, телефон.
import subprocess, sys, time, json
from pathlib import Path
from playwright.sync_api import sync_playwright
T = Path(__file__).parent; NM = T / 'node_modules'; SH = T / 'shots'; SH.mkdir(exist_ok=True)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8770', '-d', str(T.parent / 'web')], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
BLANK = json.dumps({'version': 8, 'sources': {}, 'layers': [{'id': 'bg', 'type': 'background', 'paint': {'background-color': '#ece8e1'}}]})
LOCAL = {'maplibre-gl.js': NM / 'maplibre-gl/dist/maplibre-gl.js', 'maplibre-gl.css': NM / 'maplibre-gl/dist/maplibre-gl.css', 'proj4.js': NM / 'proj4/dist/proj4.js'}
def route(r):
    u = r.request.url
    if 'openfreemap' in u: return r.fulfill(body=BLANK, content_type='application/json')
    for k, f in LOCAL.items():
        if u.endswith(k): return r.fulfill(path=str(f))
    if 'fonts.g' in u: return r.abort()
    return r.continue_()
errs = []
city = sys.argv[1] if len(sys.argv) > 1 else 'ivano_frankivsk'
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader'])
        pg = b.new_page(viewport={'width': 1366, 'height': 820})
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errs.append(m.text))
        pg.route('**/*', route)
        pg.goto(f'http://localhost:8770/map.html#city={city}&layer=dt_day')
        pg.wait_for_function("document.querySelectorAll('#cities .chip').length === 7", timeout=15000)
        pg.wait_for_timeout(2500)
        box = pg.locator('#map').bounding_box()
        pg.mouse.click(box['x'] + box['width'] * .5, box['y'] + box['height'] * .5)
        pg.wait_for_timeout(1200)
        pg.screenshot(path=str(SH / 'v2_desktop.png'))
        print('картка:', pg.locator('#info').inner_text().replace('\n', ' | ')[:900])
        zp = b.new_page(viewport={'width': 1366, 'height': 820}); zp.route('**/*', route)
        zp.on('pageerror', lambda e: errs.append(str(e)))
        zp.goto(f'http://localhost:8770/map.html#city={city}&layer=dt_day&pt=48.92207,24.71037'); zp.wait_for_timeout(5000)
        print('векторних шестикутників:', zp.evaluate("0"))
        zp.screenshot(path=str(SH / 'v2_zoom.png'))
        mp = b.new_page(viewport={'width': 390, 'height': 844}); mp.route('**/*', route)
        mp.on('pageerror', lambda e: errs.append(str(e)))
        mp.goto(f'http://localhost:8770/map.html#city={city}&layer=utfvi'); mp.wait_for_timeout(3000)
        mp.mouse.click(195, 400); mp.wait_for_timeout(1500)
        mp.screenshot(path=str(SH / 'v2_mobile.png'))
        b.close()
finally:
    srv.terminate()
print('ПОМИЛКИ:', errs or 'немає')
