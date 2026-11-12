"""Check the actual localhost service against frozen traces; never import model/viewer."""
from pathlib import Path
import json,gzip,hashlib,csv,urllib.request,urllib.error
ROOT=Path(__file__).resolve().parents[2]
LAB=Path(__file__).parent
import argparse
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--url',default='http://127.0.0.1:8765')
parser.add_argument('--output-dir',required=True,type=Path)
args=parser.parse_args()
OUT=args.output_dir
OUT.mkdir(parents=True,exist_ok=False)
BASE=args.url.rstrip('/')
read=lambda p:json.loads(p.read_text(encoding='utf-8-sig'))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
index=read(ROOT/'experiments/information-feedback-q-sensitivity-revalidation-2026-11-12/results.json')
reference=read(LAB/'viewer-reference.json')
with (ROOT/'reports/all-seed-q1-diagnosis-2026-11-12/seed-comparison.csv').open(encoding='utf-8-sig',newline='') as f:seeds=list(csv.DictReader(f))
captures=[];checks=[]
def request(path,method='GET',expected=200):
    req=urllib.request.Request(BASE+path,method=method)
    try:
        with urllib.request.urlopen(req,timeout=20) as r:status=r.status;body=r.read();headers=dict(r.headers)
    except urllib.error.HTTPError as e:status=e.code;body=e.read();headers=dict(e.headers)
    captures.append(dict(method=method,path=path,status=status,body_sha256=hashlib.sha256(body).hexdigest(),body_utf8=body.decode('utf-8'),content_type=headers.get('Content-Type')))
    assert status==expected,(path,status,body[:200])
    return json.loads(body) if body and 'json' in headers.get('Content-Type','') else body
def record(name,condition):
    assert condition,name
    checks.append(name)
ov=request('/api/overview')
record('20 seeds and signed directions',len(ov['seeds'])==20 and ov['direction_counts']==dict(positive=4,zero=3,negative=13))
record('population and no model execution in viewer',ov['header']['population']==120 and ov['header']['llm_roles']==0 and ov['header']['model_calls']==0)
for seedrow in seeds:
    seed=int(seedrow['seed']);got=request('/api/seed?seed='+str(seed))
    record('seed %d numeric role order'%seed,[r['role'] for r in got['roles']]==['role-%02d'%i for i in range(120)])
    for key in ['B_votes_beta0','B_votes_beta1','net_B_votes','lost','gained','stable_A','stable_B','delta_new_P']:
        record('seed %d %s'%(seed,key),int(got['summary'][key])==int(seedrow[key]))
    record('seed %d both choices'%seed,all(got['summary'][k]==seedrow[k] for k in ['choice_beta0','choice_beta1']))
traces={};entries={}
for entry in index['new_runs']:
    if str(entry['seed']) in reference and entry['q']==1:
        path=ROOT/entry['source_trace_path'];data=path.read_bytes();raw=gzip.decompress(data)
        assert sha(path)==entry['gzip_sha256'] and hashlib.sha256(raw).hexdigest()==entry['raw_json_sha256']
        traces[entry['seed'],int(entry['beta'])]=json.loads(raw);entries[entry['seed'],int(entry['beta'])]=entry
prototype=traces[2,0]
initial_by_source={c['source_id']:[r for r in prototype['role_ids'] if c['clue_id'] in prototype['t0']['states'][r]['K']] for c in prototype['clues']}
for seedstr,conditions in reference.items():
    seed=int(seedstr)
    for role in conditions['0']['roles']:
        got=request('/api/role?seed=%d&role=%s'%(seed,role))
        record('role identity %s/%s'%(seed,role),got['seed']==seed and got['role']==role and len(got['timeline'])==11)
        for beta in [0,1]:
            ref=conditions[str(beta)]['roles'][role];suffix='beta'+str(beta)
            record('role final %s/%s/%s'%(seed,role,beta),int(got['comparison']['m_'+suffix])==ref['final']['k']-3 and got['comparison']['vote_'+suffix]==ref['final']['vote'] and int(got['comparison']['received_'+suffix])==ref['received'])
            for row,expected in zip(got['timeline'],ref['timeline']):
                record('role time %s/%s/%s/%s'%(seed,role,beta,expected['t']),row['t']==expected['t'] and row['m_'+suffix]==expected['k']-3 and row['vote_'+suffix]==expected['vote'] and row['new_P_'+suffix]==expected['new_distinct'] and row['received_'+suffix]==expected['received'])
        for source in conditions['0']['roles'][role]['cards']:
            card=request('/api/card?seed=%d&role=%s&source_id=%s'%(seed,role,source))
            record('card identity %s/%s/%s'%(seed,role,source),card['seed']==seed and card['role']==role and card['source_id']==source)
            meta=card['card_meta']
            record('initial holders %s/%s/%s'%(seed,role,source),meta['initial_holders']==initial_by_source[source] and meta['initial_holder_count']==len(initial_by_source[source]))
            for beta in [0,1]:
                gotc=card['conditions']['beta'+str(beta)]
                expected=conditions[str(beta)]['roles'][role]['cards'][source]
                record('contact %s/%s/%s/%s'%(seed,role,source,beta),gotc['contacted']==expected['present'] and gotc['first_arrival_t']==expected['first_round'])
                record('path %s/%s/%s/%s'%(seed,role,source,beta),[(n['role'],n['t']) for n in gotc['path']]==[(n['role'],n['t']) for n in expected['path']])
                for n in gotc['path']:
                    if n['kind']=='initialization':continue
                    t=n['t'];tr=traces[seed,beta];other=traces[seed,1-beta]
                    original=tr['rounds'][t-1]['messages'][n['message_index']]
                    other_index=other['role_ids'].index(n['sender']);counterpart=other['rounds'][t-1]['messages'][other_index]
                    record('raw source message %s/%s/%s/%s/%s'%(seed,role,source,beta,t),n['message']==original and n['counterpart']['message']==counterpart)
                    record('source positions and hashes %s/%s/%s/%s/%s'%(seed,role,source,beta,t),n['trace_pointer']=='rounds[%d].messages[%d]'%(t-1,n['message_index']) and n['counterpart']['trace_pointer']=='rounds[%d].messages[%d]'%(t-1,other_index) and n['gzip_sha256']==entries[seed,beta]['gzip_sha256'] and n['counterpart']['gzip_sha256']==entries[seed,1-beta]['gzip_sha256'])
                    record('parent precedes child %s/%s/%s/%s/%s'%(seed,role,source,beta,t),n['parent_obtained_t']<t)
                    for b,container in [(beta,n),(1-beta,n['counterpart'])]:
                        trace=traces[seed,b];prior=trace['t0'] if t==1 else trace['rounds'][t-2]
                        by={c['clue_id']:c['source_id'] for c in trace['clues']}
                        record('sender pool %s/%s/%s/%s/%s'%(seed,role,source,b,t),container['sender_pool']==[by[c] for c in prior['states'][n['sender']]['K']])
for method in ['POST','PUT','PATCH','DELETE','OPTIONS']:request('/api/overview',method=method,expected=405)
request('/api/overview',method='HEAD')
for path in ['/api/seed?seed=20','/api/role?seed=2&role=role-120','/api/card?seed=2&role=role-01&source_id=P7-L1','/api/seed?seed=2&seed=','/api/role?seed=2&role=../..','/api/card?seed=2&role=role-01&source_id=%252e%252e']:
    request(path,expected=400)
for path in ['/../../README.md','/%2e%2e/README.md','/src/information_feedback.py','/api/run']:
    request(path,expected=404)
prov=request('/api/provenance')
record('source checks all passed',all(v['ok'] for v in prov['verifications']))
record('only inventory is unpinned',all(v['role']=='manifest' for v in prov['verifications'] if not v.get('anchored',True)))
baseline=read(LAB/'viewer-before-tracked-hashes.json')
allowed={'README.md','docs/project-brief.md','docs/research-notes.md','docs/architecture.md','docs/source-register.md','docs/development-log.md','.gitignore'}
changed={name for name,h in baseline.items() if sha(ROOT/name)!=h}
record('old research sources unchanged',changed<=allowed)
payload=json.dumps(captures,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode('utf-8')
(OUT/'live-http-captures.json.gz').write_bytes(gzip.compress(payload,mtime=0))
result=dict(passed=True,url=BASE,request_count=len(captures),semantic_check_count=len(checks),checks=checks,seeds_checked=20,roles_checked=sum(len(v['0']['roles']) for v in reference.values()),cards_checked=sum(len(v['0']['roles'])*9 for v in reference.values()),preexisting_files_checked=len(baseline),changed_preexisting_files=sorted(changed),all_protected_research_files_unchanged=True,viewer_research_runs=0,capture_raw_json_sha256=hashlib.sha256(payload).hexdigest(),viewer_source_sha256=sha(ROOT/'src/trace_viewer.py'))
(OUT/'live-http-audit.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({k:v for k,v in result.items() if k!='checks'},ensure_ascii=False))
