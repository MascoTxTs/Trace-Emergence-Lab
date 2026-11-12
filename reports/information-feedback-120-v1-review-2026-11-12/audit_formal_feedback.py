"""Independent frozen 120-person batch audit; saved traces only, no model execution."""
import gzip,hashlib,json,math,re,sys,random,statistics
from collections import Counter
from fractions import Fraction
from pathlib import Path
ROOT,RUN,OUT=map(Path,sys.argv[1:4]);OUT.mkdir(exist_ok=True)
config_path=ROOT/'experiments/configs/information-feedback-120-v1.json'
config=json.loads(config_path.read_text(encoding='utf-8'));config_hash=hashlib.sha256(config_path.read_bytes()).hexdigest()
assert config_hash=='6aeda3b913a27d27126ca0a3a4d793c078d24293547f4e7f3655918d786dcd4d'
material=ROOT/config['material']['path'];raw=material.read_text(encoding='utf-8')
vectors={m[1]:dict(zip('ABC',map(int,m.groups()[1:]))) for m in re.finditer(r'^([CP]\d-L1) \| .*?A=(\d+)、B=(\d+)、C=(\d+)。$',raw,re.M)}
assert len(vectors)==9
assert {k:list(v.values()) for k,v in vectors.items()}==config['material']['source_vectors_ABC']
def u(seed,*keys):
 payload='|'.join([str(seed),*map(str,keys)]).encode()
 return (int.from_bytes(hashlib.sha256(payload).digest()[:8],'big')>>11)/2**53

def audit_one(seed,beta,label):
 reports=[];firsts=[]
 path=RUN/('seed-%02d-beta-%d.trace.json.gz'%(seed,beta));data=gzip.decompress(path.read_bytes());trace=json.loads(data)
 assert trace['technical_probe'] is False
 assert trace['experiment_id']==config['experiment_id'] and trace['config_sha256']==config_hash
 assert path.read_bytes()[4:8]==b'\x00'*4
 assert trace['model_version']=='0.1.1'
 p=trace['parameters'];assert (p['N'],p['rounds'],p['seed'],p['beta'],p['q'])==(120,10,seed,beta,.8)
 assert trace['materials']['sha256']==hashlib.sha256(material.read_bytes()).hexdigest()
 roles=trace['role_ids'];assert roles==['role-%02d'%i for i in range(120)]
 by={c['clue_id']:c for c in trace['clues']};assert len(by)==9
 for c in by.values():assert c['vector']==vectors[c['source_id']]
 prev=trace['t0']['states']
 assert set(prev)==set(roles)
 source_clues={c['source_id']:c['clue_id'] for c in by.values()}
 shared={source_clues['C%d-L1'%i] for i in [1,2,3]}
 for i,r in enumerate(roles):assert set(prev[r]['K'])==shared|{source_clues['P%d-L1'%(i//20+1)]}
 for state in prev.values():assert state['k']==state['b']==4 and state['K']==state['B'] and state['vote']=='A'
 histories={r:[prev[r]['k']] for r in roles};b_histories={r:[prev[r]['b']] for r in roles}
 gini_values=[];receiver_activity=[]
 for t,row in enumerate(trace['rounds'],1):
  assert row['t']==t
  msgs=row['messages'];states=row['states'];assert len(msgs)==len(roles)
  assert set(states)==set(roles)
  assert [m['sender'] for m in msgs]==roles
  receipt=Counter();new={r:set() for r in roles};accepted={r:set() for r in roles}
  for message in msgs:
   s,r,c=message['sender'],message['receiver'],message['clue_id']
   assert s!=r and c in prev[s]['K'] and r in roles
   assert message['k_sender']==prev[s]['k'] and message['k_receiver']==prev[r]['k']
   others=[j for j in roles if j!=s];weights={j:1+beta*prev[j]['k'] for j in others}
   total=sum(weights.values())
   expected_p=Fraction(weights[r],total)
   assert math.isclose(message['p_selected'],float(expected_p),abs_tol=1e-14)
   draw=Fraction(u(p['seed'],'receiver',t,s));acc=Fraction(0);expected_receiver=None
   for j in others:
    acc+=Fraction(weights[j],total)
    if draw<acc:expected_receiver=j;break
   assert r==expected_receiver
   sender_cards=sorted(prev[s]['K'])
   assert c==sender_cards[int(u(p['seed'],'card',t,s)*len(sender_cards))]
   is_new=c not in prev[r]['K'];first=is_new and c not in new[r]
   assert message['was_new_at_round_start']==is_new
   assert message['is_first_delivery_this_round']==message['adopt_judged']==first
   receipt[r]+=1
   if first:
    new[r].add(c);adopt=(u(p['seed'],'adopt',r,c)<p['q'])
    assert message['adopt_outcome'] is adopt
    if adopt:accepted[r].add(c)
   else:assert message['adopt_outcome'] is None
  for r in roles:
   state=states[r]
   assert set(state['K'])==set(prev[r]['K'])|new[r]
   assert set(state['B'])==set(prev[r]['B'])|accepted[r]
   assert set(state['B'])<=set(state['K'])<=by.keys()
   assert state['k']==len(state['K']) and state['b']==len(state['B'])
   assert state['received']==receipt[r]
   assert state['new_distinct']==len(new[r]) and state['duplicates']==receipt[r]-len(new[r])
   assert state['adopted_new']==len(accepted[r])
   scores={o:sum(by[c]['vector'][o] for c in state['B']) for o in 'ABC'}
   assert state['scores']==scores
   assert state['vote']==max('ABC',key=lambda o:scores[o])
   histories[r].append(state['k']);b_histories[r].append(state['b'])
  values=sorted(s['k'] for s in states.values());n=len(values);mean=sum(values)/n
  gini=sum((2*i-n-1)*v for i,v in enumerate(values,1))/(n*sum(values))
  agg=row['aggregates'];assert math.isclose(agg['mean_k'],mean)
  assert math.isclose(agg['gini_k'],gini,abs_tol=1e-14)
  assert math.isclose(agg['std_k'],math.sqrt(sum((v-mean)**2 for v in values)/n),abs_tol=1e-14)
  assert agg['population']==120 and agg['llm_participants']==0
  assert agg['senders_active']==agg['voting_roles']==120
  assert agg['receivers_active']==len(receipt)
  assert agg['state_changed_roles']==sum(bool(new[r]) for r in roles)
  receiver_activity.append(len(receipt));gini_values.append(gini);prev=states
 votes=dict(Counter(state['vote'] for state in prev.values()))
 votes={o:votes.get(o,0) for o in 'ABC'};choice=max('ABC',key=lambda o:votes[o])
 full={o:sum(v[o] for v in vectors.values()) for o in 'ABC'}
 assert trace['final']['plurality']==votes and trace['final']['choice']==choice
 assert trace['final']['loss']==max(full.values())-full[choice]
 firsts.append(trace['rounds'][0]['messages'])
 reports.append(dict(condition=label,trace_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                     total_messages=1200,seed=seed,mean_gini=sum(gini_values)/10,
                     final_mean_k=trace['rounds'][-1]['aggregates']['mean_k'],
                     final_mean_b=sum(s['b'] for s in prev.values())/120,
                     full_k_fraction=sum(s['k']==9 for s in prev.values())/120,
                     final_gini=gini_values[-1],choice=choice,loss=trace['final']['loss'],votes=votes,
                     receivers_active_by_round=receiver_activity,
                     individual_k=histories,individual_b=b_histories))
 return reports[0],firsts[0]

records=[];pairs=[]
for seed in range(20):
 pair=[];first=[]
 for beta in [0,1]:
  row,messages=audit_one(seed,beta,'beta'+str(beta));first.append(messages)
  row['example_k']={r:row['individual_k'][r] for r in ['role-00','role-119']}
  row['example_b']={r:row['individual_b'][r] for r in ['role-00','role-119']}
  row.pop('individual_k');row.pop('individual_b');records.append(row);pair.append(row)
 assert first[0]==first[1]
 pairs.append(dict(seed=seed,delta_mean_gini=pair[1]['mean_gini']-pair[0]['mean_gini'],
                   delta_final_mean_k=pair[1]['final_mean_k']-pair[0]['final_mean_k'],
                   delta_loss=pair[1]['loss']-pair[0]['loss']))
 assert len(records)==2*(seed+1)

def percentile(values,p):
 index=(len(values)-1)*p;lo=math.floor(index);hi=math.ceil(index)
 return values[lo]+(values[hi]-values[lo])*(index-lo)
def summary_differences(values):
 rng=random.Random(20261112)
 samples=sorted(sum(rng.choice(values) for _ in range(len(values)))/len(values) for _ in range(10000))
 return dict(mean=statistics.mean(values),median=statistics.median(values),
             positive=sum(x>0 for x in values),zero=sum(x==0 for x in values),negative=sum(x<0 for x in values),
             bootstrap_mean_95=[percentile(samples,.025),percentile(samples,.975)])
by={}
for beta in [0,1]:
 rows=[r for r in records if r['condition']=='beta'+str(beta)]
 by[str(beta)]=dict(choice_counts=dict(Counter(r['choice'] for r in rows)),
                    optimal_hit_rate=sum(r['choice']=='B' for r in rows)/20,
                    mean_loss=statistics.mean(r['loss'] for r in rows),
                    mean_gini=statistics.mean(r['mean_gini'] for r in rows),
                    final_mean_k=statistics.mean(r['final_mean_k'] for r in rows),
                    final_mean_b=statistics.mean(r['final_mean_b'] for r in rows),
                    final_mean_gini=statistics.mean(r['final_gini'] for r in rows),
                    full_k_fraction=statistics.mean(r['full_k_fraction'] for r in rows),
                    receivers_min=min(min(r['receivers_active_by_round']) for r in rows),
                    receivers_max=max(max(r['receivers_active_by_round']) for r in rows))
# Cross-check all recorded artifacts and summaries against the independently recomputed traces.
results=json.loads((RUN/'results.json').read_text(encoding='utf-8'))
assert results['totals']==dict(runs=40,traces=40,messages=48000,person_state_rows=52800,failed_runs=0)
assert len(results['runs'])==40 and len(list(RUN.glob('*.trace.json.gz')))==40
lookup={(r['seed'],int(r['condition'][-1])):r for r in records}
for row in results['runs']:
 trace_path=RUN/row['trace_path'];gz=trace_path.read_bytes();raw_trace=gzip.decompress(gz)
 assert hashlib.sha256(gz).hexdigest()==row['gzip_sha256']
 assert hashlib.sha256(raw_trace).hexdigest()==row['raw_json_sha256']
 assert row['function_status']=='ok' and row['invariant_ok'] is True
 independent=lookup[(row['seed'],int(row['beta']))]
 assert math.isclose(independent['mean_gini'],row['primary'],abs_tol=1e-12)
 for a,b in [('final_mean_k','final_mean_k'),('final_mean_b','final_mean_b'),('final_gini','final_gini_k'),('full_k_fraction','full_k_fraction')]:
  assert math.isclose(independent[a],row['secondary'][b],abs_tol=1e-12)
 assert row['secondary']['plurality']==independent['votes']
analysis=json.loads((RUN/'analysis.json').read_text(encoding='utf-8'))
for beta in [0,1]:
 saved=analysis['condition_distributions']['beta'+str(beta)];independent=by[str(beta)]
 assert all(saved['choice_counts'].get(o,0)==independent['choice_counts'].get(o,0) for o in 'ABC')
 for a,b in [('primary_mean','mean_gini'),('final_mean_k_mean','final_mean_k'),('final_mean_b_mean','final_mean_b'),('mean_loss','mean_loss')]:
  assert math.isclose(saved[a],independent[b],abs_tol=1e-12)
for pair,saved in zip(pairs,json.loads((RUN/'paired-results.json').read_text(encoding='utf-8'))['pairs']):
 assert pair['seed']==saved['seed']
 assert math.isclose(pair['delta_mean_gini'],saved['difference'],abs_tol=1e-12)
ci=summary_differences([p['delta_mean_gini'] for p in pairs])['bootstrap_mean_95']
assert all(math.isclose(a,b,abs_tol=1e-12) for a,b in zip(ci,analysis['bootstrap']['ci95']))
assert json.loads((RUN/'execution.json').read_text(encoding='utf-8'))['exit_code']==0
assert 'Ran 79 tests' in (RUN/'79test.stderr.log').read_text(encoding='utf-8')

baseline=json.loads((Path(__file__).resolve().parent/'formal-feedback-baseline.json').read_text(encoding='utf-8'))
for name,h in baseline.items():assert hashlib.sha256((ROOT/name).read_bytes()).hexdigest()==h,name
report=dict(passed=True,scope='independent audit of all 40 saved traces; no model execution',
 config_sha256=config_hash,baseline_files_unchanged=len(baseline),population_per_run=120,llm_per_run=0,
 run_count=40,paired_seed_count=20,total_messages=48000,person_state_rows=52800,
 conditions=by,primary_difference=summary_differences([p['delta_mean_gini'] for p in pairs]),
 loss_difference=summary_differences([p['delta_loss'] for p in pairs]),paired=pairs,runs=records)
(OUT/'audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({k:report[k] for k in ['passed','run_count','conditions','primary_difference','loss_difference']}))
