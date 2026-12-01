from pathlib import Path
import json,csv
r=Path(__file__).resolve().parents[1]; rows=[]
principles=(r/'spec/principles.txt').read_text().splitlines()
for i,t in enumerate(principles,1):
 id=f'G{i:02}'; rows.append(dict(id=id,phase='ALL',category='Governing principles',requirement=t,test_id='T-'+id,acceptance='Demonstrate runtime and release-gate enforcement of: '+t,scenario_ref='qualification/SCENARIOS.md#independent-scenario-oracle-catalog',engineering_status='NOT_STARTED',live_status='NOT_CONNECTED',automation='UNASSESSED'))
lines=(r/'spec/requirements-source.txt').read_text().splitlines()
for head,body in zip(lines[::2],lines[1::2]):
 span,phase,group=head.split('|'); lo,hi=map(int,span.split('-')); req=body.split(';'); assert len(req)==hi-lo+1,head
 for i,t in enumerate(req,lo):
  id=f'R{i:03}'; rows.append(dict(id=id,phase=phase,category=group,requirement=t,test_id='T-'+id,acceptance='Exercise and assert this capability on relevant positive, negative and boundary cases: '+t+'. Verify actual output/state against independent oracle or documented inspection; do not count a smoke test.',scenario_ref=f'qualification/SCENARIOS.md — R{lo:03}–{hi:03}',engineering_status='NOT_STARTED',live_status='NOT_CONNECTED',automation='UNASSESSED'))
for line in (r/'spec/MASTER.md').read_text().splitlines():
 if line.startswith('| S0'):
  _,id,t,_=line.split('|'); id=id.strip(); t=t.strip(); rows.append(dict(id=id,phase='ALL',category='Supplemental controls',requirement=t,test_id='T-'+id,acceptance='Prove enforcement with explicit test or artifact review: '+t,scenario_ref='qualification/SCENARIOS.md — Supplemental controls',engineering_status='NOT_STARTED',live_status='NOT_CONNECTED',automation='UNASSESSED'))
assert len(rows)==638 and len({x['id'] for x in rows})==638
(r/'spec/requirements.json').write_text(json.dumps({'version':'1.0','baseline':618,'supplemental':20,'requirements':rows},indent=2)+'\n')
with (r/'spec/requirements.csv').open('w',newline='') as f:
 w=csv.DictWriter(f,fieldnames=list(rows[0])); w.writeheader();w.writerows(rows)
with (r/'qualification/traceability.csv').open('w',newline='') as f:
 fields=['id','test_id','phase','engineering_status','live_status','automation','implementation_path','test_path','evidence_path','commit','blocker'];w=csv.DictWriter(f,fieldnames=fields);w.writeheader();w.writerows([{k:x.get(k,'') for k in fields} for x in rows])
md=['# Requirements register','600 functional + 18 principles + 20 supplemental controls. Compact baseline wording; full acceptance contracts elsewhere.']
last=''
for x in rows:
 if x['category']!=last: last=x['category'];md+=['',f'## {last}','| ID | Phase | Requirement | Test |','|---|---|---|---|']
 md.append('| '+' | '.join(x[k].replace('|','\\|') for k in ['id','phase','requirement','test_id'])+' |')
(r/'spec/requirements.md').write_text('\n'.join(md)+'\n')
