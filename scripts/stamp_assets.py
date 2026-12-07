#!/usr/bin/env python3
"""
Відбитки вмісту в посиланнях на стилі й скрипти (css/style.css?v=…, js/app.js?v=…), щоб браузер
після кожного оновлення сайту брав нові файли, а не старі з кешу (GitHub Pages дозволяє кешувати до 10 хв).

Порядок: спершу js/grid.js (його імпортують інші модулі) → оновити імпорти в js/*.js →
відбитки решти js і css → оновити посилання в web/*.html. Пробні версії (make_variant.py)
запускати після цього скрипту, бо вони копіюють HTML.

Запуск:  python scripts/stamp_assets.py
"""
import hashlib
import re
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"


def short_hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()[:10]


def main():
    js = WEB / "js"
    grid_v = short_hash(js / "grid.js")
    for f in js.glob("*.js"):
        s = f.read_text(encoding="utf-8")
        new = re.sub(r"from '\./grid\.js(\?v=[0-9a-f]+)?'", f"from './grid.js?v={grid_v}'", s)
        if new != s:
            f.write_text(new, encoding="utf-8")
    versions = {f"js/{f.name}": short_hash(f) for f in js.glob("*.js")}
    versions["css/style.css"] = short_hash(WEB / "css/style.css")
    pat = re.compile(r'(src|href)="(css/style\.css|js/[a-z_]+\.js)(\?v=[0-9a-f]+)?"')
    for page in sorted(WEB.glob("*.html")):
        s = page.read_text(encoding="utf-8")
        new = pat.sub(lambda m: f'{m.group(1)}="{m.group(2)}?v={versions[m.group(2)]}"' if m.group(2) in versions else m.group(0), s)
        if new != s:
            page.write_text(new, encoding="utf-8")
        print(f"✓ {page.name}: " + ", ".join(sorted(set(re.findall(r'(?:css|js)/[a-z_]+\.(?:css|js)\?v=[0-9a-f]+', new)))))


if __name__ == "__main__":
    main()
