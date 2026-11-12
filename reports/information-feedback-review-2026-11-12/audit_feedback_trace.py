"""Independently recompute saved message/state traces; does not run the model."""
import hashlib,json,math,re,sys
from collections import Counter
from fractions import Fraction
from pathlib import Path
ROOT,RUN,OUT=map(Path,sys.argv[1:4])
OUT.mkdir(exist_ok=True)
material=ROOT/'data/drafts/venue-hidden-profile-v0.1.md'
raw=material.read_text(encoding='utf-8')
vectors={m[1]:dict(zip('ABC',map(int,m.groups()[1:]))) for m in re.finditer(r'^([CP]\d-L1) \| .*?A=(\d+)、B=(\d+)、C=(\d+)。$',raw,re.M)}
assert len(vectors)==9
reports=[];firsts=[]
def u(seed,*keys):
 payload='|'.join([str(seed),*map(str,keys)]).encode()
 return (int.from_bytes(hashlib.sha256(payload).digest()[:8],'big')>>11)/2**53
for label,beta in [('beta0',0),('beta1',1)]:
 path=RUN/(label+'.trace.json');trace=json.loads(path.read_text(encoding='utf-8'))
 assert trace['model_version']=='0.1.1'
 p=trace['parameters'];assert (p['N'],p['rounds'],p['seed'],p['beta'],p['q'])==(12,10,0,beta,.8)
 assert trace['materials']['sha256']==hashlib.sha256(material.read_bytes()).hexdigest()
 roles=trace['role_ids'];assert len(set(roles))==12
 by={c['clue_id']:c for c in trace['clues']};assert len(by)==9
 for c in by.values():assert c['vector']==vectors[c['source_id']]
 prev=trace['t0']['states']
 for state in prev.values():assert state['k']==state['b']==4 and state['K']==state['B'] and state['vote']=='A'
 histories={r:[prev[r]['k']] for r in roles};b_histories={r:[prev[r]['b']] for r in roles}
 gini_values=[];receiver_activity=[]
 for t,row in enumerate(trace['rounds'],1):
  assert row['t']==t
  msgs=row['messages'];states=row['states'];assert len(msgs)==len(roles)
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
  assert agg['population']==12 and agg['llm_participants']==0
  assert agg['senders_active']==agg['voting_roles']==12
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
                     total_messages=120,mean_gini=sum(gini_values)/10,
                     final_mean_k=trace['rounds'][-1]['aggregates']['mean_k'],
                     final_gini=gini_values[-1],choice=choice,loss=trace['final']['loss'],votes=votes,
                     receivers_active_by_round=receiver_activity,
                     individual_k=histories,individual_b=b_histories))
assert firsts[0]==firsts[1]
baseline=json.loads((Path(__file__).resolve().parent/'information-feedback-baseline.json').read_text())
for path,h in baseline.items():assert hashlib.sha256((ROOT/path).read_bytes()).hexdigest()==h
manifest=json.loads((RUN/'manifest.json').read_text(encoding='utf-8'))
assert manifest['overall']=='pass'
for path,h in manifest['sha256_sources'].items():assert hashlib.sha256((ROOT/path).read_bytes()).hexdigest()==h
report=dict(passed=True,scope='independent saved-trace audit; no model execution',
            technical_population=12,llm_participants=0,paired_seeds=[0],formal_experiment=False,
            baseline_files_unchanged=len(baseline),conditions=reports,first_round_identical=True)
(OUT/'trace-audit.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(dict(passed=True,conditions=[{k:v for k,v in row.items() if k in ['condition','final_mean_k','final_gini','choice','votes']} for row in reports])))
