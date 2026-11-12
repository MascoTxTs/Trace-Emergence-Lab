"""Independent saved-trace audit of q sensitivity; never imports or runs the model."""
import gzip,hashlib,json,math,re,sys,random,statistics
from collections import Counter
from fractions import Fraction
from pathlib import Path
ROOT,RUN,OUT=map(Path,sys.argv[1:4]);OUT.mkdir(exist_ok=True)
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
config_path=ROOT/'experiments/configs/information-feedback-q-sensitivity-v1.json'
config=json.loads(config_path.read_text(encoding='utf-8'));config_hash=sha(config_path)
assert config_hash=='8419662aaa667a79156c09c776f8bcdd84b03f0a17493342d5558c37d8049cdf'
assert config['approval_status']=='CONFIRMED_BY_OWNER'
base_hash='6aeda3b913a27d27126ca0a3a4d793c078d24293547f4e7f3655918d786dcd4d'
assert sha(ROOT/config['base_config']['path'])==base_hash
assert sha(ROOT/config['model']['path'])==config['model']['sha256']
material=ROOT/config['material']['path'];raw=material.read_text(encoding='utf-8')
assert sha(material)==config['material']['sha256']
vectors={m[1]:dict(zip('ABC',map(int,m.groups()[1:]))) for m in re.finditer(r'^([CP]\d-L1) \| .*?A=(\d+)、B=(\d+)、C=(\d+)。$',raw,re.M)}
assert len(vectors)==9 and {k:list(v.values()) for k,v in vectors.items()}==config['material']['source_vectors_ABC']
def u(seed,*keys):
 payload='|'.join([str(seed),*map(str,keys)]).encode()
 return (int.from_bytes(hashlib.sha256(payload).digest()[:8],'big')>>11)/2**53

def audit_one(path,seed,beta,q,label):
 reports=[];firsts=[]
 data=gzip.decompress(path.read_bytes());trace=json.loads(data)
 assert trace['technical_probe'] is False
 expected_config,expected_id=(base_hash,'information-feedback-120-v1') if q==.8 else (config_hash,config['experiment_id'])
 assert trace['experiment_id']==expected_id and trace['config_sha256']==expected_config
 assert trace['freeze_commit']==('ad2cad1cf74ff6de09ffde09f515ea2444992ebc' if q==.8 else '45feaaadf22e67ebf52dcb2fa3fb0b749e3edecb')
 assert path.read_bytes()[4:8]==b'\x00'*4
 assert trace['model_version']=='0.1.1'
 p=trace['parameters'];assert (p['N'],p['rounds'],p['seed'],p['beta'],p['q'])==(120,10,seed,beta,q)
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
 reports.append(dict(condition=label,q=q,beta=beta,trace_path=path.relative_to(ROOT).as_posix(),trace_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                     total_messages=1200,seed=seed,mean_gini=sum(gini_values)/10,
                     final_mean_k=trace['rounds'][-1]['aggregates']['mean_k'],
                     final_mean_b=sum(s['b'] for s in prev.values())/120,
                     full_k_fraction=sum(s['k']==9 for s in prev.values())/120,
                     final_gini=gini_values[-1],choice=choice,loss=trace['final']['loss'],votes=votes,
                     receivers_active_by_round=receiver_activity,
                     individual_k=histories,individual_b=b_histories))
 return reports[0],trace

old_dir=ROOT/config['reuse']['directory']
old_results=json.loads((old_dir/'results.json').read_text(encoding='utf-8'))
paths={}
for row in old_results['runs']:
 p=old_dir/row['trace_path'];gz=p.read_bytes()
 assert sha(p)==row['gzip_sha256'] and hashlib.sha256(gzip.decompress(gz)).hexdigest()==row['raw_json_sha256']
 paths[(row['seed'],int(row['beta']),.8)]=p
new_paths=list(RUN.glob('*.trace.json.gz'));assert len(new_paths)==80
for p in new_paths:
 trace=json.loads(gzip.decompress(p.read_bytes()));par=trace['parameters']
 key=(par['seed'],int(par['beta']),par['q'])
 assert key not in paths and par['q'] in [.5,1.0]
 paths[key]=p
assert len(paths)==120
records=[];lookup={}
for seed in range(20):
 for beta in [0,1]:
  checked={}
  for q in [.5,.8,1.0]:
   row,trace=audit_one(paths[seed,beta,q],seed,beta,q,'q%g-beta%d'%(q,beta))
   row['example_k']={r:row['individual_k'][r] for r in ['role-00','role-119']}
   row['example_b']={r:row['individual_b'][r] for r in ['role-00','role-119']}
   row.pop('individual_k');row.pop('individual_b')
   row['B_vote_share']=row['votes']['B']/120
   row['B_hit']=int(row['choice']=='B')
   assert row['votes']['C']==0
   records.append(row);lookup[seed,beta,q]=row;checked[q]=trace
  states={q:[checked[q]['t0']['states']]+[r['states'] for r in checked[q]['rounds']] for q in checked}
  for t in range(11):
   for r in states[.8][t]:
    a,b,c=(states[q][t][r] for q in [.5,.8,1.0])
    assert a['K']==b['K']==c['K']
    for key in ['k','received','new_distinct','duplicates']:
     assert a[key]==b[key]==c[key]
    assert set(a['B'])<=set(b['B'])<=set(c['B'])==set(c['K'])
    for state in [a,b,c]:assert (state['vote']=='B')==(state['b']>=7) and state['vote']!='C'
   bv=[sum(s['vote']=='B' for s in states[q][t].values()) for q in [.5,.8,1.0]]
   assert bv==sorted(bv)
  for t in range(10):
   msglists=[[{k:v for k,v in m.items() if k!='adopt_outcome'} for m in checked[q]['rounds'][t]['messages']] for q in [.5,.8,1.0]]
   assert msglists[0]==msglists[1]==msglists[2]
   aggs=[checked[q]['rounds'][t]['aggregates'] for q in [.5,.8,1.0]]
   assert aggs[0]==aggs[1]==aggs[2]
  losses=[lookup[seed,beta,q]['loss'] for q in [.5,.8,1.0]]
  assert losses==sorted(losses,reverse=True)

metrics=['B_vote_share','B_hit','loss','final_mean_b']
def exact(s,b,q,m):
 row=lookup[s,b,q]
 if m=='B_vote_share':return Fraction(row['votes']['B'],120)
 if m=='final_mean_b':return Fraction(round(row[m]*120),120)
 return Fraction(row[m])
contrasts={}
for beta in [0,1]:
 for q in [.5,1.0]:
  contrasts['q%g-minus-q0.8-beta%d'%(q,beta)]={m:[float(exact(s,beta,q,m)-exact(s,beta,.8,m)) for s in range(20)] for m in metrics}
for q in [.5,.8,1.0]:
 contrasts['beta1-minus-beta0-q%g'%q]={m:[float(exact(s,1,q,m)-exact(s,0,q,m)) for s in range(20)] for m in metrics}
for q in [.5,1.0]:
 contrasts['interaction-q%g-minus-q0.8'%q]={m:[float((exact(s,1,q,m)-exact(s,0,q,m))-(exact(s,1,.8,m)-exact(s,0,.8,m))) for s in range(20)] for m in metrics}
rng=random.Random(20261112)
indices=[[rng.choice(list(range(20))) for _ in range(20)] for _ in range(10000)]
def pct(values,p):
 i=(len(values)-1)*p;lo=math.floor(i);hi=math.ceil(i)
 return values[lo]+(values[hi]-values[lo])*(i-lo)
summary={}
for name,md in contrasts.items():
 summary[name]={}
 for metric,values in md.items():
  draws=sorted(sum(values[i] for i in ix)/20 for ix in indices)
  summary[name][metric]=dict(mean=statistics.mean(values),median=statistics.median(values),positive=sum(v>0 for v in values),zero=sum(v==0 for v in values),negative=sum(v<0 for v in values),ci95=[pct(draws,.025),pct(draws,.975)],differences=values)
conditions={}
for q in [.5,.8,1.0]:
 for beta in [0,1]:
  rows=[lookup[s,beta,q] for s in range(20)]
  conditions['q%g-beta%d'%(q,beta)]=dict(q=q,beta=beta,n=20,choice_counts=dict(Counter(r['choice'] for r in rows)),mean_B_vote_share=statistics.mean(r['B_vote_share'] for r in rows),mean_loss=statistics.mean(r['loss'] for r in rows),mean_b=statistics.mean(r['final_mean_b'] for r in rows),mean_k=statistics.mean(r['final_mean_k'] for r in rows),mean_k_gini=statistics.mean(r['mean_gini'] for r in rows),receivers_min=min(min(r['receivers_active_by_round']) for r in rows),receivers_max=max(max(r['receivers_active_by_round']) for r in rows))
baseline_path=ROOT/'reports/information-feedback-q-plan-review-2026-11-12/prior-artifact-hashes.json'
baseline=json.loads(baseline_path.read_text(encoding='utf-8'))
for name,h in baseline.items():assert sha(ROOT/name)==h,name
report=dict(passed=True,scope='independent recomputation of 120 saved traces (80 new, 40 reused); model never executed',contrast_arithmetic='Exact fractions from integer vote counts and total adopted-card counts; convert differences to floats only after subtraction, so mathematical zeros are not +/-1e-17.',config_sha256=config_hash,new_runs=80,reused_runs=40,paired_seed_blocks=20,new_messages=96000,new_person_time_states=105600,baseline_files_unchanged=len(baseline),conditions=conditions,contrasts=summary,runs=records)
(OUT/'audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'passed':True,'new_runs':80,'reused_runs':40,'conditions':conditions},ensure_ascii=False))
