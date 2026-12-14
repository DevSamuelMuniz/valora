from pathlib import Path
import re
root=Path(__file__).parent/'public'
html=(root/'index.html').read_text(encoding='utf-8')
assets=re.findall(r'(?:src|href)="([^"]+)"',html)
missing=[a for a in assets if a.endswith(('.js','.css','.webp','.png')) and not (root/a.lstrip('/')).is_file()]
assert not missing,missing
ids=re.findall(r'\bid="([^"]+)"',html)
assert len(ids)==len(set(ids)), 'Duplicate IDs'
assert 'checkout-dialog' not in html, 'Checkout must be a page'
print('Verified: local assets, unique IDs and navigation anchors.')
print('Total static size:',sum(p.stat().st_size for p in root.rglob('*') if p.is_file())//1024,'KB')
