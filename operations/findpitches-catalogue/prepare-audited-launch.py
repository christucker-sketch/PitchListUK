"""Validate Fable's completed audit; do not fetch sources or repeat the audit."""
import argparse
import csv
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

p=argparse.ArgumentParser()
p.add_argument('--audit-dir',required=True)
p.add_argument('--out',required=True)
p.add_argument('--prior-holds',required=True)
a=p.parse_args()
root=Path(a.audit_dir)
def read(name):
    return list(csv.DictReader((root/name).open(encoding='utf-8-sig',newline='')))
file=root/'findpitches-uk-us-exclusions-and-approvals-2026-11-16.csv'
rows=read(file.name)
full=read('findpitches-catalogue-launch-decisions-2026-11-16.csv')+read('findpitches-us-catalogue-launch-decisions-2026-11-16.csv')
index={r['id']:r for r in full}
actions={'EXCLUDE-PERMANENT','EXCLUDE-DUPLICATE','EXCLUDE-UNTIL-REOPENS','HOLD','PUBLISH'}
seen=set(); decisions=[]
for row in rows:
    identity=row['id']; action=row['recommended_action']; original=index.get(identity)
    if not re.fullmatch(r'ent_[a-f0-9]{32}',identity) or identity in seen or action not in actions:
        raise SystemExit('Invalid, duplicate or unsupported audit decision')
    if not original or original['country']!=row['country'] or original['recommended_action']!=action:
        raise SystemExit('Combined decision conflicts with full audit')
    if action=='PUBLISH' and (row['classification']!='VERIFIED' or row['suggested_decision']!='approve'):
        raise SystemExit('Unsupported promotion refused')
    seen.add(identity)
    decisions.append({'id':identity,'country':row['country'],'action':action,'review':'approved' if action=='PUBLISH' else 'rejected','classification':row['classification']})
prior=list(csv.DictReader(Path(a.prior_holds).open(encoding='utf-8-sig',newline='')))
evidence=hashlib.sha256(file.read_bytes()).hexdigest()
policy={'evidence_ref':'fable-launch-audit-2026-11-16:'+evidence[:16], 'audit_sha256':evidence,
        'audited_records':{'GB':379,'US':1145},'decisions':decisions,
        'restore_prior_ids':[r['id'] for r in prior if r['id'] not in seen],
        'temporary_release_requires':'fresh evidence that the correct application has reopened; restore review=auto by exact id',
        'temporary_restore_ids':[d['id'] for d in decisions if d['action'] in ('HOLD','EXCLUDE-UNTIL-REOPENS')]}
out=Path(a.out);out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps(policy,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'decisions':len(decisions),'by_country':dict(Counter(d['country'] for d in decisions)),
 'actions':dict(Counter(d['action'] for d in decisions)), 'prior_holds_to_restore':len(policy['restore_prior_ids']),
 'temporary_holds_reversible':len(policy['temporary_restore_ids']),'audit_sha256':evidence}))
