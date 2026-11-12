"""Read saved q=1 traces only. No model import, simulation, or parameter changes."""
import csv,gzip,hashlib,json,math,sys,io
from collections import Counter
from pathlib import Path

ROOT=Path(sys.argv[1]).resolve()
OUT=Path(sys.argv[2]).resolve()
SEEDS=list(range(20))
assert not OUT.exists(), 'output must be new'
INDEX=ROOT/'experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json'
CONFIG=ROOT/'experiments/configs/information-feedback-q-sensitivity-v1.json'
read=lambda p:json.loads(p.read_text(encoding='utf-8'))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
config=read(CONFIG);index=read(INDEX)
assert sha(CONFIG)=='8419662aaa667a79156c09c776f8bcdd84b03f0a17493342d5558c37d8049cdf'
assert sha(ROOT/config['model']['path'])==config['model']['sha256']
assert sha(ROOT/config['material']['path'])==config['material']['sha256']
inputs={p.relative_to(ROOT).as_posix():sha(p) for p in [CONFIG,INDEX,ROOT/config['model']['path'],ROOT/config['material']['path']]}

def gini(values):
 values=sorted(values);n=len(values)
 return sum((2*i-n-1)*v for i,v in enumerate(values,1))/(n*sum(values)) if sum(values) else 0
def csv_write(name,rows):
 stream=io.StringIO(newline='')
 writer=csv.DictWriter(stream,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
 raw=stream.getvalue().encode('utf-8-sig')
 if name in ['role-rounds.csv','message-slot-comparison.csv']:
  (OUT/(name+'.gz')).write_bytes(gzip.compress(raw,compresslevel=9,mtime=0))
 else:(OUT/name).write_bytes(raw)
def sources(cards,by):return sorted(by[c]['source_id'] for c in cards)
def u(seed,*keys):
 payload='|'.join([str(seed),*map(str,keys)]).encode('utf-8')
 return (int.from_bytes(hashlib.sha256(payload).digest()[:8],'big')>>11)/2**53

def load(seed,beta):
 row=next(r for r in index['new_runs'] if (r['seed'],r['beta'],r['q'])==(seed,beta,1.0))
 path=ROOT/row['source_trace_path'];data=path.read_bytes();raw=gzip.decompress(data)
 assert sha(path)==row['gzip_sha256']
 assert hashlib.sha256(raw).hexdigest()==row['raw_json_sha256']
 inputs[path.relative_to(ROOT).as_posix()]=sha(path)
 trace=json.loads(raw);p=trace['parameters']
 assert (p['N'],p['rounds'],p['seed'],p['beta'],p['q'])==(120,10,seed,beta,1)
 assert trace['config_sha256']==sha(CONFIG) and trace['model_version']=='0.1.1'
 roles=trace['role_ids'];assert roles==['role-%02d'%i for i in range(120)]
 by={c['clue_id']:c for c in trace['clues']}
 shared={c for c in by if by[c]['source_id'].startswith('C')}
 private=set(by)-shared;assert len(shared)==3 and len(private)==6
 assert all(by[c]['vector']==dict(A=0,B=2,C=0) for c in private)
 assert {o:sum(by[c]['vector'][o] for c in shared) for o in 'ABC'}==dict(A=10,B=3,C=4)
 states=[trace['t0']['states']]+[r['states'] for r in trace['rounds']]
 first={};messages_by_slot={};per_role={r:Counter() for r in roles};stats=[];threshold_at={}
 for t,persons in enumerate(states):
  for r in roles:
   s=persons[r];m=len(set(s['K'])&private)
   assert s['K']==s['B'] and shared<=set(s['K'])
   assert s['k']==s['b']==3+m
   assert s['scores']==dict(A=10,B=3+2*m,C=4)
   assert s['vote']==('B' if m>=4 else 'A')
   if t==0:
    assert m==1
    for c in s['K']:first[r,c]={'t':0,'role':r,'clue_id':c,'source_id':by[c]['source_id'],'kind':'initialization'}
   else:
    assert set(states[t-1][r]['K'])<=set(s['K'])
    assert not (states[t-1][r]['vote']=='B' and s['vote']=='A')
    if s['vote']=='B' and r not in threshold_at:threshold_at[r]=t
  if t:
   rt=trace['rounds'][t-1];assert len(rt['messages'])==120
   assert [m['sender'] for m in rt['messages']]==roles
   new_by_role={r:set() for r in roles};r_counts=Counter()
   for pos,msg in enumerate(rt['messages']):
    s,r,c=msg['sender'],msg['receiver'],msg['clue_id']
    assert s!=r and c in states[t-1][s]['K']
    assert msg['k_sender']==states[t-1][s]['k'] and msg['k_receiver']==states[t-1][r]['k']
    expected_new=c not in states[t-1][r]['K'] and c not in new_by_role[r]
    assert msg['is_first_delivery_this_round']==msg['adopt_judged']==expected_new
    assert msg['adopt_outcome']==(True if expected_new else None)
    is_private=c in private
    r_counts[r]+=1;per_role[r]['received']+=1
    per_role[r]['private' if is_private else 'common']+=1
    per_role[r]['new_P' if expected_new else 'duplicate']+=1
    if is_private and not expected_new:per_role[r]['duplicate_P']+=1
    messages_by_slot[t,s]=dict(msg,message_index=pos)
    if expected_new:
     assert is_private and (r,c) not in first
     assert first[s,c]['t']<t
     new_by_role[r].add(c)
     first[r,c]=dict(t=t,role=r,sender=s,clue_id=c,source_id=by[c]['source_id'],kind='first_delivery',message_index=pos)
   for r in roles:
    assert set(persons[r]['K'])==set(states[t-1][r]['K'])|new_by_role[r]
    assert persons[r]['received']==r_counts[r] and persons[r]['new_distinct']==len(new_by_role[r])
    assert persons[r]['duplicates']==r_counts[r]-len(new_by_role[r])
  ms=[len(set(s['K'])&private) for s in persons.values()]
  recv=[per_role[r]['received'] for r in roles]
  qualified=sum(m>=4 for m in ms)
  stats.append(dict(seed=seed,beta=beta,t=t,B_votes=qualified,A_votes=120-qualified,
    unique_P_role_pairs=sum(ms),new_P_role_pairs=sum(ms)-120,
    m1=ms.count(1),m2=ms.count(2),m3=ms.count(3),m4=ms.count(4),m5=ms.count(5),m6=ms.count(6),
    mean_k=sum(s['k'] for s in persons.values())/120,gini_k=gini([s['k'] for s in persons.values()]),
    received=sum(recv),duplicate=sum(per_role[r]['duplicate'] for r in roles),
    common_messages=sum(per_role[r]['common'] for r in roles),duplicate_P=sum(per_role[r]['duplicate_P'] for r in roles),
    receiver_gini=gini(recv),max_received=max(recv),
    P_pairs_below_threshold=sum(m for m in ms if m<4),P_pairs_above_four=sum(max(m-4,0) for m in ms)))
  assert stats[-1]['unique_P_role_pairs']==4*qualified+stats[-1]['P_pairs_below_threshold']+stats[-1]['P_pairs_above_four']
 assert stats[-1]['B_votes']==trace['final']['plurality']['B']
 assert stats[-1]['received']==1200
 assert stats[-1]['new_P_role_pairs']+stats[-1]['duplicate_P']+stats[-1]['common_messages']==1200
 assert math.isclose(stats[-1]['gini_k'],trace['rounds'][-1]['aggregates']['gini_k'],abs_tol=1e-14)
 return dict(trace=trace,states=states,by=by,private=private,first=first,slots=messages_by_slot,per_role=per_role,stats=stats,threshold_at=threshold_at)

def lineage(run,role,clue):
 result=[];seen=set()
 while True:
  assert (role,clue) not in seen;seen.add((role,clue))
  node=run['first'][role,clue];result.append(node)
  if node['kind']=='initialization':break
  role=node['sender']
 result.reverse()
 assert all(a['t']<b['t'] for a,b in zip(result,result[1:]))
 return result

all_roles=[];all_rounds=[];all_stats=[];all_slots=[];seeds=[];witnesses=[]
for seed in SEEDS:
 runs=[load(seed,beta) for beta in [0,1]]
 a,b=runs;roles=a['trace']['role_ids'];assert roles==b['trace']['role_ids']
 assert a['states'][0]==b['states'][0]
 groups={key:[] for key in ['lost','gained','stable_B','stable_A']}
 for r in roles:
  s0,s1=a['states'][-1][r],b['states'][-1][r]
  p0,p1=set(s0['K'])&a['private'],set(s1['K'])&b['private']
  group='lost' if s0['vote']=='B' and s1['vote']=='A' else 'gained' if s0['vote']=='A' and s1['vote']=='B' else 'stable_'+s0['vote']
  groups[group].append(r)
  row=dict(seed=seed,role=r,group=group,m_beta0=len(p0),m_beta1=len(p1),vote_beta0=s0['vote'],vote_beta1=s1['vote'],
   margin_B_minus_A_beta0=2*len(p0)-7,margin_B_minus_A_beta1=2*len(p1)-7,
   first_B_round_beta0=a['threshold_at'].get(r),first_B_round_beta1=b['threshold_at'].get(r),
   received_beta0=a['per_role'][r]['received'],received_beta1=b['per_role'][r]['received'],
   duplicate_beta0=a['per_role'][r]['duplicate'],duplicate_beta1=b['per_role'][r]['duplicate'],
   P_beta0=';'.join(sources(p0,a['by'])),P_beta1=';'.join(sources(p1,b['by'])),
   present_only_beta0=';'.join(sources(p0-p1,a['by'])),present_only_beta1=';'.join(sources(p1-p0,b['by'])))
  all_roles.append(row)
  for t in range(11):
   x,y=a['states'][t][r],b['states'][t][r]
   all_rounds.append(dict(seed=seed,role=r,t=t,group=group,
     m_beta0=x['k']-3,m_beta1=y['k']-3,vote_beta0=x['vote'],vote_beta1=y['vote'],
     received_beta0=x['received'],received_beta1=y['received'],new_P_beta0=x['new_distinct'],new_P_beta1=y['new_distinct'],
     margin_B_minus_A_beta0=x['scores']['B']-10,margin_B_minus_A_beta1=y['scores']['B']-10))
  if group in ['lost','gained']:
   reference,other=(a,b) if group=='lost' else (b,a)
   only_here=(p0-p1) if group=='lost' else (p1-p0)
   cards=[]
   for c in sorted(only_here):
    event=reference['first'][r,c];assert event['t']>0
    counterpart=other['slots'][event['t'],event['sender']]
    cards.append(dict(source_id=reference['by'][c]['source_id'],clue_id=c,
      observed_first_arrival=event,first_arrival_witness_path=lineage(reference,r,c),
      path_counterparts=[dict(reference_edge=node,
         counterpart_same_slot=other['slots'][node['t'],node['sender']],
         reference_sender_round_start_cards=sources(reference['states'][node['t']-1][node['sender']]['K'],reference['by']),
         other_sender_round_start_cards=sources(other['states'][node['t']-1][node['sender']]['K'],other['by']))
         for node in lineage(reference,r,c) if node['kind']=='first_delivery'],
      counterpart_same_sender_and_round=counterpart,
      counterpart_source_id=other['by'][counterpart['clue_id']]['source_id'],
      same_clue=counterpart['clue_id']==c,
      other_run_never_received_by_target=(r,c) not in other['first']))
   witnesses.append(dict(seed=seed,role=r,group=group,reference_beta=0 if group=='lost' else 1,
    m_beta0=len(p0),m_beta1=len(p1),received_beta0=row['received_beta0'],received_beta1=row['received_beta1'],cards=cards))
 first_route=next((t for t in range(1,11) if any(a['slots'][t,s]['receiver']!=b['slots'][t,s]['receiver'] for s in roles)),None)
 first_card=next((t for t in range(1,11) if any(a['slots'][t,s]['clue_id']!=b['slots'][t,s]['clue_id'] for s in roles)),None)
 assert a['trace']['rounds'][0]['messages']==b['trace']['rounds'][0]['messages']
 route_differences=[sum(a['slots'][t,s]['receiver']!=b['slots'][t,s]['receiver'] for s in roles) for t in range(1,11)]
 card_differences=[sum(a['slots'][t,s]['clue_id']!=b['slots'][t,s]['clue_id'] for s in roles) for t in range(1,11)]
 slot_novelty=Counter()
 for t in range(1,11):
  for sender in roles:
   x,y=a['slots'][t,sender],b['slots'][t,sender]
   draw=u(seed,'card',t,sender)
   for run,msg in [(a,x),(b,y)]:
    pool=sorted(run['states'][t-1][sender]['K'])
    assert pool[int(draw*len(pool))]==msg['clue_id']
   novelty=('both_new' if x['is_first_delivery_this_round'] and y['is_first_delivery_this_round'] else
     'only_beta0_new' if x['is_first_delivery_this_round'] else 'only_beta1_new' if y['is_first_delivery_this_round'] else 'both_duplicate')
   slot_novelty[novelty]+=1
   all_slots.append(dict(seed=seed,t=t,sender=sender,card_U=draw,
    receiver_beta0=x['receiver'],receiver_beta1=y['receiver'],
    source_beta0=a['by'][x['clue_id']]['source_id'],source_beta1=b['by'][y['clue_id']]['source_id'],
    new_beta0=x['is_first_delivery_this_round'],new_beta1=y['is_first_delivery_this_round'],
    sender_k_beta0=x['k_sender'],sender_k_beta1=y['k_sender'],
    receiver_k_beta0=x['k_receiver'],receiver_k_beta1=y['k_receiver'],
    selected_probability_beta0=x['p_selected'],selected_probability_beta1=y['p_selected'],novelty_comparison=novelty))
 lostrows=[r for r in all_roles if r['seed']==seed and r['group']=='lost']
 recv_counts=Counter('fewer' if r['received_beta1']<r['received_beta0'] else 'equal' if r['received_beta1']==r['received_beta0'] else 'more' for r in lostrows)
 counts={g:len(v) for g,v in groups.items()}
 assert a['stats'][-1]['B_votes']==counts['stable_B']+counts['lost']
 assert b['stats'][-1]['B_votes']==counts['stable_B']+counts['gained']
 selected=next((r['role'] for r in lostrows if r['received_beta1']==r['received_beta0']),None)
 seed_summary=dict(seed=seed,groups=groups,group_counts=counts,net_B_change=counts['gained']-counts['lost'],
   final_beta0=a['stats'][-1],final_beta1=b['stats'][-1],
   B_votes_by_round_beta0=[x['B_votes'] for x in a['stats']],B_votes_by_round_beta1=[x['B_votes'] for x in b['stats']],
   first_route_divergence_round=first_route,first_card_divergence_round=first_card,
   route_differences_by_round=route_differences,card_differences_by_round=card_differences,
   slot_novelty_comparison=dict(slot_novelty),
   lost_receipt_comparison={k:recv_counts.get(k,0) for k in ['fewer','equal','more']},
   example_selection='first numeric lost-role id with equal total receipts in both conditions; illustrative, not random sample',
   selected_lost_role=selected,
   role_transition_matrix=[dict(m_beta0=i,m_beta1=j,count=sum(r['seed']==seed and r['m_beta0']==i and r['m_beta1']==j for r in all_roles)) for i in range(1,7) for j in range(1,7)])
 seeds.append(seed_summary);all_stats.extend(a['stats']+b['stats'])

assert len(all_roles)==120*len(SEEDS) and len(all_rounds)==1320*len(SEEDS) and len(all_stats)==22*len(SEEDS)
assert len(all_slots)==1200*len(SEEDS)
# Preserve the original two cases as an explicit method-regression check.
for row in seeds:
 if row['seed'] in [2,19]:
  expected={2:(-8,21,13),19:(-5,23,18)}[row['seed']]
  assert (row['net_B_change'],row['group_counts']['lost'],row['group_counts']['gained'])==expected
for name,h in inputs.items():assert sha(ROOT/name)==h,name
OUT.mkdir(parents=True)
csv_write('role-comparison.csv',all_roles)
csv_write('role-rounds.csv',all_rounds)
csv_write('round-summary.csv',all_stats)
csv_write('message-slot-comparison.csv',all_slots)
output=dict(passed=True,scope='post hoc read-only trace diagnosis of all 20 existing q=1 seed pairs; original cases 2/19 and other 18 compared; no model import or execution',
 new_simulation_runs=0,population_per_trace=120,llm_roles=0,input_trace_count=2*len(SEEDS),input_messages=2400*len(SEEDS),input_person_time_states=2640*len(SEEDS),
 analytical_unit='20 existing seed pairs, comprising original 2 cases and other 18; descriptive diagnosis of the fixed batch, no new independent replication or external-validity claim',
 threshold=dict(A_score=10,C_score=4,B_score='3 + 2*m',m='number of distinct P cards adopted; at q=1 equals exposed P count',B_vote_min_m=4,group_B_votes_required=61),
 inputs=inputs,seeds=seeds,role_comparisons=all_roles,witnesses=witnesses,
 witness_limit='A first-arrival path is an observed witness rooted at a synthetic initial holder, not a unique necessary causal path. Same sender/round across conditions is a shared random slot, not identical content or a localized intervention.',
 interpretation_limit='K and B only accumulate within each trace. Lost/gained votes compare conditions, not actual within-run forgetting or B-to-A reversals. beta changes routing and later card pools jointly; no isolated mediation experiment was run.')

raw=json.dumps(output,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode('utf-8')
compressed=gzip.compress(raw,compresslevel=9,mtime=0)
(OUT/'diagnosis.json.gz').write_bytes(compressed)
summary={k:v for k,v in output.items() if k not in ['role_comparisons','witnesses']}
summary['detail_artifact']={'path':'diagnosis.json.gz','gzip_sha256':hashlib.sha256(compressed).hexdigest(),'raw_json_sha256':hashlib.sha256(raw).hexdigest()}
summary['role_rows']=len(all_roles);summary['role_round_rows']=len(all_rounds);summary['paired_message_slots']=len(all_slots);summary['witness_roles']=len(witnesses)
(OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(dict(passed=True,trace_count=2*len(SEEDS),new_simulation_runs=0,seed_summaries=[dict(seed=r['seed'],lost=r['group_counts']['lost'],gained=r['group_counts']['gained'],net=r['net_B_change'],delta_new_P=r['final_beta1']['new_P_role_pairs']-r['final_beta0']['new_P_role_pairs'],delta_receiver_gini=r['final_beta1']['receiver_gini']-r['final_beta0']['receiver_gini']) for r in seeds]),ensure_ascii=False))
