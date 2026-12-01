from pathlib import Path
import csv,json,re,hashlib
p=Path(__file__).resolve().parents[1]
d=json.loads((p/'spec/requirements.json').read_text()); rows=d['requirements']; ids=[x['id'] for x in rows]
assert ids==[f'G{i:02}' for i in range(1,19)]+[f'R{i:03}' for i in range(1,601)]+[f'S{i:03}' for i in range(1,21)]
assert len({x['test_id'] for x in rows})==638
for path in ['spec/requirements.csv','qualification/traceability.csv']:
 with (p/path).open() as f: assert [x['id'] for x in csv.DictReader(f)]==ids
assert [int(x) for x in re.findall(r'^\| R(\d+) /', (p/'design/screens.md').read_text(),re.M)]==list(range(430,457))
for name in ['README.md','GOAL.txt','AGENTS.md','spec/MASTER.md','spec/ARCHITECTURE.md','spec/DOMAIN.md','spec/AUTOMATION.md','spec/SECURITY.md','spec/SOURCES.md','qualification/ACCEPTANCE.md','qualification/SCENARIOS.md','fixtures/scenarios.json','design/DESIGN.md','design/tokens.css','design/preview.html']:
 assert (p/name).is_file(),name
assert (p/'GOAL.txt').read_text().startswith('/goal ')
assert all(x['engineering_status']=='NOT_STARTED' for x in rows)
if (p/'SHA256SUMS.txt').exists():
 for line in (p/'SHA256SUMS.txt').read_text().splitlines():
  digest,name=line.split('  ',1);assert hashlib.sha256((p/name).read_bytes()).hexdigest()==digest,name
print('PASS: 638 unique IDs (600 functional, 18 governing, 20 supplemental); 638 test IDs; CSV parity; 27 screen contracts; required files and optional manifest verified. Design integrity only, not app qualification.')
