"""Keep unresolved/unsuitable published routes out of the launch; promote none."""
import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument('--input', required=True)
p.add_argument('--out', required=True)
a = p.parse_args()
rows = list(csv.DictReader(Path(a.input).open(encoding='utf-8-sig', newline='')))
decisions = []
for row in rows:
    existing = row.get('your_decision', '').strip().lower()
    if existing:
        raise SystemExit('Owner decisions exist: reconcile them before preparing a separate launch policy')
    if row['currently'] == 'published' and row['recommendation'] in ('Reject', 'Check by hand'):
        if not re.fullmatch(r'ent_[a-f0-9]{32}', row['id']):
            raise SystemExit('Invalid review identity')
        decisions.append({'id': row['id'], 'decision': 'reject', 'reviewer': 'Codex',
                          'reason': 'launch hold: ' + row['why'],
                          'basis': row['source_page_on_15_nov']})
target = Path(a.out)
target.parent.mkdir(parents=True, exist_ok=True)
with target.open('w', encoding='utf-8', newline='') as f:
    writer = csv.DictWriter(f, fieldnames=['id', 'decision', 'reviewer', 'reason', 'basis'])
    writer.writeheader()
    writer.writerows(decisions)
print(json.dumps({'review_rows': len(rows), 'launch_holds': len(decisions),
                  'promotions': 0, 'original_owner_file_changed': False,
                  'recommendations': dict(Counter(row['recommendation'] for row in rows))}))
