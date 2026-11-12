"""Prepare raw, independently selected viewer acceptance examples; never run model."""
from pathlib import Path
import json,gzip,hashlib,csv
ROOT=Path('C:/Users/lenovo/Desktop/s/Trace-Emergence-Lab')
LAB=Path(__file__).parent
index=json.loads((ROOT/'experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json').read_text(encoding='utf-8'))
with (ROOT/'reports/all-seed-q1-diagnosis-2026-11-12/role-comparison.csv').open(encoding='utf-8-sig',newline='') as f:role_rows=list(csv.DictReader(f))
chosen={2:['role-01','role-00','role-99','role-100','role-119'],19:['role-12']}
for seed,group in [(5,'gained'),(13,'lost')]:chosen[seed]=[next(r['role'] for r in role_rows if int(r['seed'])==seed and r['group']==group)]
out={}
for seed,roles in chosen.items():
 out[str(seed)]={}
 for beta in [0,1]:
  row=next(r for r in index['new_runs'] if (r['seed'],r['beta'],r['q'])==(seed,beta,1))
  path=ROOT/row['source_trace_path'];gz=path.read_bytes();raw=gzip.decompress(gz)
  assert hashlib.sha256(gz).hexdigest()==row['gzip_sha256'] and hashlib.sha256(raw).hexdigest()==row['raw_json_sha256']
  trace=json.loads(raw);by={c['clue_id']:c for c in trace['clues']}
  first={}
  for r,state in trace['t0']['states'].items():
   for c in state['K']:first[r,c]=dict(t=0,role=r,source_id=by[c]['source_id'])
  for rt in trace['rounds']:
   for j,m in enumerate(rt['messages']):
    if m['is_first_delivery_this_round']:first[m['receiver'],m['clue_id']]=dict(t=rt['t'],role=m['receiver'],sender=m['sender'],source_id=by[m['clue_id']]['source_id'],message_index=j)
  snapshots=[trace['t0']['states']]+[r['states'] for r in trace['rounds']]
  role_cases={}
  for r in roles:
   cards={}
   for c,clue in by.items():
    present=c in snapshots[-1][r]['K'];chain=[];node=r
    if present:
     while True:
      record=first[node,c];chain.append(record)
      if record['t']==0:break
      node=record['sender']
     chain.reverse()
    cards[clue['source_id']]=dict(present=present,first_round=first.get((r,c),{}).get('t'),path=chain)
   role_cases[r]=dict(final=snapshots[-1][r],received=sum(s[r]['received'] for s in snapshots),timeline=[dict(t=t,**s[r]) for t,s in enumerate(snapshots)],cards=cards)
  out[str(seed)][str(beta)]=dict(source_trace_path=row['source_trace_path'],gzip_sha256=row['gzip_sha256'],raw_json_sha256=row['raw_json_sha256'],final=trace['final'],roles=role_cases)
(LAB/'viewer-reference.json').write_text(json.dumps(out,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(dict(selected_roles=chosen,case_seed5=out['5']['1']['final'],case_seed13=out['13']['1']['final'],simulation_runs=0),ensure_ascii=False))
