from pathlib import Path
import json,csv,collections
r=Path(__file__).resolve().parents[1]
old=json.loads((r/'modules/wallet/spec/requirements.json').read_text())['requirements']
rows=[dict(x, module='wallet',test_id='W-'+x['test_id'],source_ref='modules/wallet/spec/requirements.json#'+x['id'],scenario_ref='modules/wallet/'+x['scenario_ref']) for x in old]
scenarios={'PL':['PL-AUTH','PL-SYNC','PL-INGEST','PL-DEADLINE','PL-EXT','PL-SEC','PL-UX'],'PR':['PR-ORDER','PR-DELIVERY','PR-POLICY','PR-AUTH','PR-TRIP','PR-CARRIER','PR-REFUND','PR-WARRANTY','PR-UI'],'CX':['CX-LEDGER']}
counts=collections.Counter(); group=collections.Counter(); module={'PL':'platform','PR':'purchases','CX':'cross-module'}
for line in (r/'master/new-requirements.txt').read_text().splitlines():
    line=line.strip()
    if not line: continue
    if line.startswith('['):
        prefix,cat,phase=line[1:-1].split('|'); sc=scenarios[prefix][group[prefix]]; group[prefix]+=1; continue
    counts[prefix]+=1; id=f'{prefix}{counts[prefix]:03}'
    rows.append(dict(id=id,phase=phase,category=cat,requirement=line,test_id='T-'+id,acceptance=f'Assert the observable behavior specified by {id} with positive, negative and boundary cases where applicable; record independent expected output and actual result; minimum scenario {sc}.',scenario_ref='qualification/SCENARIOS.md#'+sc,engineering_status='NOT_STARTED',live_status='NOT_CONNECTED',automation='UNASSESSED',module=module[prefix],source_ref='master/new-requirements.txt'))
assert len(rows)==971 and len(set(x['id'] for x in rows))==971
(r/'master/requirements.json').write_text(json.dumps({'version':'2.0','count':len(rows),'counts':dict(collections.Counter(x['module'] for x in rows)),'requirements':rows},indent=2,ensure_ascii=False)+'\n')
with (r/'master/requirements.csv').open('w',newline='') as f:
    w=csv.DictWriter(f,fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
with (r/'master/requirements.md').open('w') as f:
    f.write('# Binding requirement register — 971\n\n')
    last=None
    for x in rows:
        k=(x['module'],x['category'])
        if k!=last: f.write(f'\n## {k[0]} — {k[1]}\n\n| ID | Requirement | Test |\n|---|---|---|\n'); last=k
        f.write(f"| {x['id']} | {x['requirement'].replace('|','/')} | {x['test_id']} |\n")
with (r/'qualification/traceability.csv').open('w',newline='') as f:
    w=csv.writer(f); w.writerow(['id','test_id','module','scenario_ref','implementation','test_path','expected','actual','evidence','engineering_status','live_status','automation','blocker'])
    for x in rows: w.writerow([x['id'],x['test_id'],x['module'],x['scenario_ref'],'','','','','','NOT_STARTED','NOT_CONNECTED','UNASSESSED',''])
print(dict(counts),len(rows))
