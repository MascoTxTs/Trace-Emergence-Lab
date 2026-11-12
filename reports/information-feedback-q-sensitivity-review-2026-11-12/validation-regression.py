from pathlib import Path
import json,gzip,hashlib,importlib.util,sys
sys.dont_write_bytecode=True
ROOT=Path('C:/Users/lenovo/Desktop/s/Trace-Emergence-Lab')
REVIEW=ROOT/'reports/information-feedback-q-sensitivity-review-2026-11-12'
SNAP=REVIEW/'first-validation-failure'
manifest=json.loads((SNAP/'manifest.json').read_text(encoding='utf-8'))
assert manifest['overall']=='fail' and manifest['batch_exit_code']==1
fixed=(SNAP/'run_batch.py').read_bytes()
expected=manifest['batch_script_sha256']
results=json.loads((SNAP/'results.json').read_text(encoding='utf-8'))
print('result keys',list(results))
rows=results.get('new_runs',results.get('runs'))
assert rows is not None
print('rows',len(rows))
rows=[r for r in rows if r.get('q') in [.5,1.0]]
assert len(rows)==80 and all(r['function_status']=='ok' for r in rows)
case=next(r for r in rows if r['seed']==0 and r['beta']==0 and r['q']==1)
trace=json.loads(gzip.decompress((SNAP/case['trace_path']).read_bytes()))
assert trace['final']['choice']=='A' and trace['final']['plurality']['B']==60
sys.path.insert(0,str(ROOT))
def load(name,p):
 spec=importlib.util.spec_from_file_location(name,p);mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod
new=load('q_corrected_validation',SNAP/'run_batch.py')
# Reproduce the exact observed bad predicate, not an unverified full-source reconstruction.
old_errors=['q=1 group B votes < 61: %d'%trace['final']['plurality']['B']] if 1.0==1.0 and trace['final']['plurality']['B']<61 else []
new_errors=new.check_run_invariants(trace,1.0,trace['materials']['sha256'])
assert old_errors==['q=1 group B votes < 61: 60']
assert new_errors==[]
for row in rows:
 p=SNAP/row['trace_path'];raw=gzip.decompress(p.read_bytes())
 assert hashlib.sha256(raw).hexdigest()==row['raw_json_sha256']
 assert hashlib.sha256(p.read_bytes()).hexdigest()==row['gzip_sha256']
bad=[r for r in rows if not r['invariant_ok']]
assert len(bad)==38 and all(r['q']==1.0 for r in bad)
report=dict(passed=True,kind='read-only validation regression; no model execution',
 original_batch_exit_code=1,original_driver_sha256=expected,
 initial_source_limit='Initial complete driver source was overwritten by platform before snapshot; initial manifest retains its hash. Snapshot run_batch.py is corrected source and does not match that initial hash. Regression reproduces the observed original predicate, not a verified full-source reconstruction.',
 corrected_driver_sha256=hashlib.sha256(fixed).hexdigest(),
 case=dict(seed=0,beta=0,q=1,group_choice='A',B_votes=60,expected_validation='pass',original_errors=old_errors,corrected_errors=new_errors),
 source_function_calls_completed=80,source_function_status_all='ok',historical_invariant_false=38,
 source_trace_raw_and_gzip_hashes_checked=80,
 fail_fast_violation='Initial driver collected 38 validation failures but still completed all 80 runs; it did not implement the agreed immediate stop.',
 interrupted_replay='Platform corrected the conditional and attempted to rerun in the same directory before being stopped. No complete replay exit record is available; replay count is unknown and contributes no samples.',
 scope='Correction concerns validation only; model/material/config/initialization/seeds unchanged. Subsequent recovery reads saved traces, no model rerun needed.')
(REVIEW/'validation-correction.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
(REVIEW/'failure-snapshot-hashes.json').write_text(json.dumps({p.relative_to(SNAP).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in SNAP.rglob('*') if p.is_file() and '__pycache__' not in p.parts},indent=2)+'\n',encoding='utf-8')
print(json.dumps(report,ensure_ascii=False))
