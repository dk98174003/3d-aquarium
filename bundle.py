#!/usr/bin/env python3
"""Bundle the multi-file aquarium into ONE self-contained HTML file.

Inlines js/main.js + the 4 modules into a single <script type="module">.
Three.js still loads from the jsDelivr importmap (CDN) — no local deps.
"""
import re
import pathlib
import sys

root = pathlib.Path('/home/knuds/aquarium')
HEADER = ("import * as THREE from 'three';\n"
          "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';\n")
ORDER = ['fish.js', 'environment.js', 'bottom-life.js', 'effects.js', 'ui.js', 'main.js']

IMPORT_RE = re.compile(r"""^import\s+.*from\s+['"](three|three/addons/[^'"]*|\./[^'"]*)['"];?\s*$""")

parts = [HEADER]
leftovers = []
for name in ORDER:
    src = (root / 'js' / name).read_text(encoding='utf-8')
    out = []
    for ln in src.split('\n'):
        s = ln.strip()
        if IMPORT_RE.match(s):
            continue
        if s.startswith('import '):
            leftovers.append((name, s))
        # strip leading `export ` keyword (function/const/class/...)
        ln2 = re.sub(r'^(\s*)export\s+(?=(function|const|let|var|class)\b)', r'\1', ln)
        out.append(ln2)
    parts.append(f'/* ===== {name} ===== */\n' + '\n'.join(out))

if leftovers:
    print('UNHANDLED IMPORTS:', leftovers)
    sys.exit(1)

bundle = '\n'.join(parts)
html = (root / 'index.html').read_text(encoding='utf-8')
tag = '<script type="module" src="./js/main.js"></script>'
if tag not in html:
    print('script tag not found in index.html')
    sys.exit(1)
html = html.replace(tag, '<script type="module">\n' + bundle + '\n</script>')
out_path = root / 'aquarium.html'
out_path.write_text(html, encoding='utf-8')
print('wrote', out_path, len(html), 'bytes')
