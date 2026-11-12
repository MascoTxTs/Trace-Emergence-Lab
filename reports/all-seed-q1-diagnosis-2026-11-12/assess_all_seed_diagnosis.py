"""Descriptive assessment of the already saved 20-pair q=1 diagnostic batch."""
from pathlib import Path
from collections import Counter
import json,gzip,statistics,csv,sys
OUT=Path(sys.argv[1])
summary=json.loads((OUT/'summary.json').read_text(encoding='utf-8'))
detail=json.loads(gzip.decompress((OUT/'diagnosis.json.gz').read_bytes()))
seedrows=[]
for s in summary['seeds']:
 a,b=s['final_beta0'],s['final_beta1'];g=s['group_counts']
 row=dict(seed=s['seed'],B_votes_beta0=a['B_votes'],B_votes_beta1=b['B_votes'],net_B_votes=s['net_B_change'],lost=g['lost'],gained=g['gained'],stable_B=g['stable_B'],stable_A=g['stable_A'],
  choice_beta0='B' if a['B_votes']>=61 else 'A',choice_beta1='B' if b['B_votes']>=61 else 'A',
  delta_new_P=b['new_P_role_pairs']-a['new_P_role_pairs'],delta_duplicate=b['duplicate']-a['duplicate'],
  delta_duplicate_P=b['duplicate_P']-a['duplicate_P'],delta_common=b['common_messages']-a['common_messages'],
  delta_receiver_gini=b['receiver_gini']-a['receiver_gini'],delta_final_k_gini=b['gini_k']-a['gini_k'],
  delta_m3=b['m3']-a['m3'],delta_m1_m2=b['m1']+b['m2']-a['m1']-a['m2'],
  delta_above_four=b['P_pairs_above_four']-a['P_pairs_above_four'],
  lost_receipt_fewer=s['lost_receipt_comparison']['fewer'],lost_receipt_equal=s['lost_receipt_comparison']['equal'],lost_receipt_more=s['lost_receipt_comparison']['more'],
  first_route_divergence=s['first_route_divergence_round'],first_card_divergence=s['first_card_divergence_round'])
 assert row['delta_new_P']+row['delta_duplicate_P']+row['delta_common']==0
 assert row['delta_new_P']==-row['delta_duplicate']
 assert row['net_B_votes']==row['gained']-row['lost']
 seedrows.append(row)
def sign(v):return 'zero' if abs(v)<1e-12 else 'positive' if v>0 else 'negative'
def distribution(values):
 return dict(n=len(values),mean=statistics.mean(values),median=statistics.median(values),min=min(values),max=max(values))
def feature(rows,key):
 result={k:[] for k in ['negative','zero','positive']}
 for row in rows:result[sign(row[key])].append(row['seed'])
 return dict(counts={k:len(v) for k,v in result.items()},seeds=result)
groups={}
numeric=['net_B_votes','lost','gained','delta_new_P','delta_receiver_gini','delta_final_k_gini','delta_m3','delta_m1_m2','delta_above_four']
for name,rows in [('original_2',[r for r in seedrows if r['seed'] in [2,19]]),('other_18',[r for r in seedrows if r['seed'] not in [2,19]]),('all_20',seedrows)]:
 groups[name]=dict(n=len(rows),seeds=[r['seed'] for r in rows],
  distributions={key:distribution([r[key] for r in rows]) for key in numeric},
  directions={key:feature(rows,key) for key in ['net_B_votes','delta_new_P','delta_receiver_gini','delta_final_k_gini','delta_duplicate_P','delta_common','delta_m3','delta_m1_m2','delta_above_four']},
  choices=dict(Counter(r['choice_beta0']+'->'+r['choice_beta1'] for r in rows)),
  total_lost=sum(r['lost'] for r in rows),total_gained=sum(r['gained'] for r in rows),
  lost_receipt_counts={k:sum(r['lost_receipt_'+k] for r in rows) for k in ['fewer','equal','more']},
  seeds_with_lost_equal_or_more_receipts=[r['seed'] for r in rows if r['lost_receipt_equal']+r['lost_receipt_more']>0],
  first_route_round_counts=dict(Counter(r['first_route_divergence'] for r in rows)),first_card_round_counts=dict(Counter(r['first_card_divergence'] for r in rows)))
positions={}
for seed in [2,19]:
 row=next(r for r in seedrows if r['seed']==seed);positions[str(seed)]={}
 for key in ['net_B_votes','lost','gained','delta_new_P','delta_receiver_gini','delta_above_four']:
  val=row[key];positions[str(seed)][key]=dict(value=val,strictly_lower=sum(r[key]<val for r in seedrows),equal=sum(r[key]==val for r in seedrows),strictly_higher=sum(r[key]>val for r in seedrows))
counterexamples={
 'higher_receiver_inequality_with_more_B_votes':[r['seed'] for r in seedrows if r['delta_receiver_gini']>1e-12 and r['net_B_votes']>0],
 'fewer_new_P_with_more_B_votes':[r['seed'] for r in seedrows if r['delta_new_P']<0 and r['net_B_votes']>0],
 'fewer_new_P_with_unchanged_B_votes':[r['seed'] for r in seedrows if r['delta_new_P']<0 and r['net_B_votes']==0],
 'more_new_P_with_unchanged_B_votes':[r['seed'] for r in seedrows if r['delta_new_P']>0 and r['net_B_votes']==0],
 'unchanged_net_votes_with_role_turnover':[r['seed'] for r in seedrows if r['net_B_votes']==0 and r['lost']>0],
 'increased_receiver_inequality_fewer_new_P_and_fewer_B_votes':[r['seed'] for r in seedrows if r['delta_receiver_gini']>1e-12 and r['delta_new_P']<0 and r['net_B_votes']<0]}
ROOT=Path(sys.argv[2]).resolve()
old=json.loads((ROOT/'reports/seed-2-19-q1-diagnosis-2026-11-12/diagnosis.json').read_text(encoding='utf-8'))
for seed in [2,19]:
 assert next(s for s in summary['seeds'] if s['seed']==seed)==next(s for s in old['seeds'] if s['seed']==seed)
 assert [r for r in detail['role_comparisons'] if r['seed']==seed]==[r for r in old['role_comparisons'] if r['seed']==seed]
 assert [r for r in detail['witnesses'] if r['seed']==seed]==[r for r in old['witnesses'] if r['seed']==seed]
result=dict(passed=True,scope='Descriptive coverage within the same frozen 20 seed pairs at q=1; no new simulation, no new sample or population inference.',
 interpretation_rules=['Compare original 2, other 18, all 20 separately.','Report all directions and choices, including positive and zero differences.','Common means observed in this fixed batch; no statistical representativeness claim about future seeds, tasks or humans.','Cases 2/19 were selected after their group-choice reversals were seen. Choice reversal is therefore selection-conditioned.','Analyze integer vote/card counts exactly; 1e-12 is used only when classifying floating Gini differences.','No new p-value, multiplicity-adjusted significance or mediated causal attribution.'],
 method_regression=dict(original_case_summaries_identical=True,original_case_role_comparisons_identical=True,original_case_witnesses_identical=True),
 groups=groups,case_positions_within_all_20=positions,counterexamples=counterexamples,seeds=seedrows)
(OUT/'representativeness.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
with (OUT/'seed-comparison.csv').open('w',encoding='utf-8-sig',newline='') as f:
 writer=csv.DictWriter(f,fieldnames=list(seedrows[0]));writer.writeheader();writer.writerows(seedrows)
print(json.dumps({k:result[k] for k in ['passed','groups','counterexamples']},ensure_ascii=False))
