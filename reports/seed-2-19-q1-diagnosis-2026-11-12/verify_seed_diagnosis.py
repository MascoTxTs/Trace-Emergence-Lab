"""Independently check derived CSV/JSON against original selected trace records."""
import csv,gzip,json,hashlib,sys
from pathlib import Path
from collections import Counter
ROOT=Path(sys.argv[1]).resolve()
REPORT=ROOT/'reports/seed-2-19-q1-diagnosis-2026-11-12'
read=lambda p:json.loads(p.read_text(encoding='utf-8'))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
d=read(REPORT/'diagnosis.json')
index=read(ROOT/'experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json')
traces={}
for row in index['new_runs']:
 if row['seed'] in [2,19] and row['q']==1:
  path=ROOT/row['source_trace_path'];raw=gzip.decompress(path.read_bytes())
  assert sha(path)==row['gzip_sha256'] and hashlib.sha256(raw).hexdigest()==row['raw_json_sha256']
  traces[row['seed'],int(row['beta'])]=json.loads(raw)
assert len(traces)==4
def states(trace,t):return trace['t0']['states'] if not t else trace['rounds'][t-1]['states']
def rows(name):
 with (REPORT/name).open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
finals=rows('role-comparison.csv');times=rows('role-rounds.csv');slots=rows('message-slot-comparison.csv');rounds=rows('round-summary.csv')
assert (len(finals),len(times),len(slots),len(rounds))==(240,2640,2400,44)
assert len({(r['seed'],r['role']) for r in finals})==240
assert len({(r['seed'],r['role'],r['t']) for r in times})==2640
assert len({(r['seed'],r['t'],r['sender']) for r in slots})==2400
groups={s:Counter() for s in [2,19]}
for row in finals:
 s=int(row['seed']);r=row['role'];votes=[]
 for b in [0,1]:
  trace=traces[s,b];state=states(trace,10)[r]
  by={c['clue_id']:c['source_id'] for c in trace['clues']}
  p=set(by[c] for c in state['K'] if by[c].startswith('P'))
  assert len(p)==int(row['m_beta%d'%b])
  assert state['vote']==row['vote_beta%d'%b]
  assert ';'.join(sorted(p))==row['P_beta%d'%b]
  assert int(row['received_beta%d'%b])==sum(m['receiver']==r for rt in trace['rounds'] for m in rt['messages'])
  assert int(row['margin_B_minus_A_beta%d'%b])==state['scores']['B']-state['scores']['A']
  votes.append(state['vote'])
 expected='lost' if votes==['B','A'] else 'gained' if votes==['A','B'] else 'stable_'+votes[0]
 assert row['group']==expected;groups[s][expected]+=1
for row in times:
 s=int(row['seed']);r=row['role'];t=int(row['t'])
 for b in [0,1]:
  state=states(traces[s,b],t)[r]
  assert int(row['m_beta%d'%b])==state['k']-3
  assert row['vote_beta%d'%b]==state['vote']
  assert int(row['received_beta%d'%b])==state['received']
  assert int(row['new_P_beta%d'%b])==state['new_distinct']
for row in slots:
 s=int(row['seed']);t=int(row['t']);r=row['sender']
 for b in [0,1]:
  trace=traces[s,b];msg=next(m for m in trace['rounds'][t-1]['messages'] if m['sender']==r)
  by={c['clue_id']:c['source_id'] for c in trace['clues']}
  assert row['receiver_beta%d'%b]==msg['receiver']
  assert row['source_beta%d'%b]==by[msg['clue_id']]
  assert row['new_beta%d'%b]==str(msg['is_first_delivery_this_round'])
for summary in d['seeds']:
 s=summary['seed'];assert dict(groups[s])==summary['group_counts']
 assert sum(groups[s].values())==120
 for b in [0,1]:
  final=traces[s,b]['final'];new_counts=Counter(state['vote'] for state in states(traces[s,b],10).values())
  assert final['plurality']=={v:new_counts.get(v,0) for v in 'ABC'}
  assert summary['final_beta%d'%b]['B_votes']==new_counts['B']
for witness in d['witnesses']:
 seed=witness['seed'];b=witness['reference_beta'];trace=traces[seed,b];other=traces[seed,1-b]
 for card in witness['cards']:
  c=card['clue_id'];role=witness['role']
  assert c not in states(other,10)[role]['K']
  path=card['first_arrival_witness_path']
  assert c in states(trace,0)[path[0]['role']]['K']
  for node in path[1:]:
   t=node['t'];msgs=trace['rounds'][t-1]['messages'];msg=msgs[node['message_index']]
   assert (msg['sender'],msg['receiver'],msg['clue_id'])==(node['sender'],node['role'],c)
   assert msg['is_first_delivery_this_round']
   assert c not in states(trace,t-1)[node['role']]['K']
   assert c in states(trace,t-1)[node['sender']]['K']
  assert path[-1]['role']==role
for name,h in d['inputs'].items():assert sha(ROOT/name)==h
result=dict(passed=True,method='Second implementation checks derived tables and witness edges directly against raw trace records; no analyzer import and no simulation.',
 input_traces=4,messages_in_source=4800,person_time_states_in_source=5280,role_rows_checked=240,role_round_rows_checked=2640,message_slots_checked=2400,witness_roles_checked=len(d['witnesses']),all_input_hashes_unchanged=True,groups={str(s):dict(c) for s,c in groups.items()})
(REPORT/'independent-check.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result,ensure_ascii=False))
