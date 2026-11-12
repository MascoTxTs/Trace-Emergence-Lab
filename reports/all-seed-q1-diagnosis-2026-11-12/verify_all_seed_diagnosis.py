"""Independently check derived CSV/JSON against original selected trace records."""
import csv,gzip,json,hashlib,sys,io,math,statistics
from pathlib import Path
from collections import Counter
ROOT=Path(sys.argv[1]).resolve()
REPORT=Path(sys.argv[2]).resolve()
SEEDS=list(range(20))
read=lambda p:json.loads(p.read_text(encoding='utf-8'))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
d=json.loads(gzip.decompress((REPORT/'diagnosis.json.gz').read_bytes()))
summary=read(REPORT/'summary.json')
assert hashlib.sha256((REPORT/'diagnosis.json.gz').read_bytes()).hexdigest()==summary['detail_artifact']['gzip_sha256']
assert hashlib.sha256(gzip.decompress((REPORT/'diagnosis.json.gz').read_bytes())).hexdigest()==summary['detail_artifact']['raw_json_sha256']
index=read(ROOT/'experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json')
traces={}
for row in index['new_runs']:
 if row['seed'] in SEEDS and row['q']==1:
  path=ROOT/row['source_trace_path'];raw=gzip.decompress(path.read_bytes())
  assert sha(path)==row['gzip_sha256'] and hashlib.sha256(raw).hexdigest()==row['raw_json_sha256']
  traces[row['seed'],int(row['beta'])]=json.loads(raw)
assert len(traces)==40
def states(trace,t):return trace['t0']['states'] if not t else trace['rounds'][t-1]['states']
def rows(name):
 p=REPORT/name
 data=p.read_bytes() if p.exists() else gzip.decompress((REPORT/(name+'.gz')).read_bytes())
 return list(csv.DictReader(io.StringIO(data.decode('utf-8-sig'),newline='')))
finals=rows('role-comparison.csv');times=rows('role-rounds.csv');slots=rows('message-slot-comparison.csv');rounds=rows('round-summary.csv')
assert (len(finals),len(times),len(slots),len(rounds))==(2400,26400,24000,440)
assert len({(r['seed'],r['role']) for r in finals})==2400
assert len({(r['seed'],r['role'],r['t']) for r in times})==26400
assert len({(r['seed'],r['t'],r['sender']) for r in slots})==24000
groups={s:Counter() for s in SEEDS}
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

seedcsv=rows('seed-comparison.csv');assert len(seedcsv)==20
reviewed=read(ROOT/'reports/information-feedback-q-sensitivity-review-2026-11-12/analysis-reviewed.json')
expected_differences=reviewed['contrasts']['beta1_minus_beta0_q1.0']['metrics']['B_vote_share']['values']
for row in seedcsv:
 seed=int(row['seed']);a,b=(traces[seed,k] for k in [0,1])
 assert int(row['net_B_votes'])==b['final']['plurality']['B']-a['final']['plurality']['B']
 assert math.isclose(int(row['net_B_votes'])/120,expected_differences[seed],abs_tol=1e-12)
 assert row['choice_beta0']==a['final']['choice'] and row['choice_beta1']==b['final']['choice']
 new=[];duplicateP=[];common=[];recv_gini=[]
 for trace in [a,b]:
  msgs=[m for rt in trace['rounds'] for m in rt['messages']]
  by={c['clue_id']:c['source_id'] for c in trace['clues']}
  new.append(sum(m['is_first_delivery_this_round'] for m in msgs))
  common.append(sum(by[m['clue_id']].startswith('C') for m in msgs))
  duplicateP.append(sum(by[m['clue_id']].startswith('P') and not m['is_first_delivery_this_round'] for m in msgs))
  rc=Counter(m['receiver'] for m in msgs);v=[rc.get(r,0) for r in trace['role_ids']]
  recv_gini.append(sum(abs(x-y) for x in v for y in v)/(2*len(v)*sum(v)))
 assert int(row['delta_new_P'])==new[1]-new[0]
 assert int(row['delta_duplicate_P'])==duplicateP[1]-duplicateP[0]
 assert int(row['delta_common'])==common[1]-common[0]
 assert math.isclose(float(row['delta_receiver_gini']),recv_gini[1]-recv_gini[0],abs_tol=1e-12)
 assert int(row['delta_new_P'])+int(row['delta_duplicate'])==0
assessment=read(REPORT/'representativeness.json')
for name,group in assessment['groups'].items():
 subset=[r for r in seedcsv if int(r['seed']) in group['seeds']]
 assert len(subset)==group['n']
 assert sum(int(r['lost']) for r in subset)==group['total_lost']
 assert sum(int(r['gained']) for r in subset)==group['total_gained']
 assert dict(Counter(r['choice_beta0']+'->'+r['choice_beta1'] for r in subset))==group['choices']
 for key,values in group['directions'].items():
  direct={k:[] for k in ['negative','zero','positive']}
  for r in subset:
   v=float(r[key]);sign='zero' if abs(v)<1e-12 else 'positive' if v>0 else 'negative'
   direct[sign].append(int(r['seed']))
  assert direct==values['seeds'] and {k:len(v) for k,v in direct.items()}==values['counts']
 for key,stats in group['distributions'].items():
  values=[float(r[key]) for r in subset]
  assert math.isclose(statistics.mean(values),stats['mean'],abs_tol=1e-12)
  assert math.isclose(statistics.median(values),stats['median'],abs_tol=1e-12)
  assert min(values)==stats['min'] and max(values)==stats['max']
 for kind in ['fewer','equal','more']:
  assert sum(int(r['lost_receipt_'+kind]) for r in subset)==group['lost_receipt_counts'][kind]
assert sum(int(r['net_B_votes']) for r in seedcsv)==-53
result=dict(passed=True,method='Second implementation checks all derived CSV/JSON and first-arrival edges directly against original traces; receiver Gini independently recomputed using pairwise absolute differences; no analyzer import or model execution.',
 input_traces=40,messages_in_source=48000,person_time_states_in_source=52800,role_rows_checked=2400,role_round_rows_checked=26400,message_slots_checked=24000,witness_roles_checked=len(d['witnesses']),all_input_hashes_unchanged=True,all_20_seed_decompositions_match_original=True,all_20_vote_differences_match_prior_q_analysis=True,all_3_group_descriptions_match=True,new_simulation_runs=0)
(REPORT/'independent-check.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result,ensure_ascii=False))
