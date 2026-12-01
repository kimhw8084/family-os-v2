from pathlib import Path
import json,csv,hashlib,collections
p=Path(__file__).resolve().parents[1]
sha=lambda f: hashlib.sha256(f.read_bytes()).hexdigest()
r=json.loads((p/'master/requirements.json').read_text())['requirements']; old=json.loads((p/'modules/wallet/spec/requirements.json').read_text())['requirements']
assert len(r)==971 and len(old)==638
assert len({x['id'] for x in r})==len({x['test_id'] for x in r})==971
assert collections.Counter(x['module'] for x in r)=={'wallet':638,'platform':116,'purchases':177,'cross-module':40}
for a,b in zip(r,old): assert a['id']==b['id'] and a['requirement']==b['requirement'] and a['test_id']=='W-'+b['test_id']
with (p/'master/requirements.csv').open() as f: assert list(csv.DictReader(f))==r
with (p/'qualification/traceability.csv').open() as f: assert [x['id'] for x in csv.DictReader(f)]==[x['id'] for x in r]
assert len((p/'GOAL.txt').read_text().strip())<4000
assert sum(l.startswith('| U') for l in (p/'design/screens.md').read_text().splitlines())==18
assert sum(l.startswith('| R') for l in (p/'modules/wallet/design/screens.md').read_text().splitlines())==27
for l in (p/'modules/wallet/SHA256SUMS.txt').read_text().splitlines():
    if l.strip():
        h,n=l.split(None,1); assert sha(p/'modules/wallet'/n.strip().lstrip('*'))==h,n
for l in (p/'SHA256SUMS.txt').read_text().splitlines():
    if l.strip():
        h,n=l.split(None,1); assert sha(p/n.strip().lstrip('*'))==h,n
print('PASS: register, 638 preserved wallet IDs and file checksums, 971 unique requirements/tests, CSV, traceability, 45 screen contracts, goal length, root manifest.')
