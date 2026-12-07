# Випадкові точки в межах кожного міста + «еталонні» значення: шестикутник точки (hex_of з prepare_web.py)
# → квадратна комірка, у яку потрапляє його центр → значення вихідного растра.
import json, sys, numpy as np, rasterio
from rasterio.warp import transform
sys.path.insert(0, 'scripts'); import prepare_web as pw
pw.RAW = pw.ROOT / ('data/raw_synth' if 'synth' in sys.argv else 'data/raw')
if 'synth' in sys.argv: pw.CITIES = {k: v for k, v in pw.CITIES.items() if k not in ('dnipro', 'kharkiv')}
rng = np.random.default_rng(7); out = []
for cid in pw.CITIES:
    b, prof, _ = pw.load_city(cid); t = prof['transform']; H, W = prof['height'], prof['width']
    xs = t.c + rng.uniform(0, W, 400) * t.a; ys = t.f + rng.uniform(0, H, 400) * t.e
    lon, lat = transform(prof['crs'], 'EPSG:4326', xs, ys)
    for x, y, lo, la in zip(xs, ys, lon, lat):
        q, rr = pw.hex_of(np.array(x - t.c), np.array(y - t.f))
        cx, cy = pw.hex_center(q, rr)
        c, r = int(np.floor(cx / t.a)), int(np.floor(-cy / t.a))
        if not (0 <= r < H and 0 <= c < W):
            out.append({'city': cid, 'lon': lo, 'lat': la, 'ref': None, 'hex': [int(q), int(rr)]}); continue
        v = {k: (None if not np.isfinite(b[k][r, c]) else float(b[k][r, c])) for k in pw.OUT_BANDS}
        out.append({'city': cid, 'lon': lo, 'lat': la, 'ref': v, 'hex': [int(q), int(rr)]})
json.dump(out, open('tests/points.json', 'w'))
print(len(out), 'точок')
