"""Regression coverage found by independent viewer and source review."""
import io,json,tempfile,threading,unittest,http.client
from pathlib import Path
from unittest import mock
from src import trace_viewer as tv
from tests import test_trace_viewer as fixtures

class ViewerReviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.store=tv.DataStore()
        cls.server=tv.create_server(port=0,store=cls.store)
        cls.thread=threading.Thread(target=cls.server.serve_forever,daemon=True)
        cls.thread.start()
    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown();cls.thread.join(10);cls.server.server_close()
    def request(self,path):
        c=http.client.HTTPConnection('127.0.0.1',self.server.server_address[1],timeout=10)
        c.request('GET',path);r=c.getresponse();status=r.status;body=r.read();c.close()
        return status,json.loads(body)
    def test_three_digit_roles_are_queryable(self):
        for role in ['role-100','role-119']:
            status,body=self.request('/api/role?seed=2&role='+role)
            self.assertEqual(status,200,role)
            self.assertEqual(body['role'],role)
    def test_common_holder_metadata_is_a_complete_list(self):
        meta=self.store.card_detail(2,"role-100","C1-L1")["card_meta"]
        self.assertIsInstance(meta["initial_holders"],list)
        self.assertEqual(len(meta["initial_holders"]),120)
        self.assertEqual(meta["initial_holders"][100],"role-100")
        self.assertEqual(meta["initial_holder_count"],120)
    def test_non_loopback_host_rejected_before_bind(self):
        with mock.patch.object(tv,'ThreadingHTTPServer') as bind:
            with self.assertRaises(ValueError):tv.create_server(host='0.0.0.0',store=self.store)
            bind.assert_not_called()
    def test_missing_required_summary_hash_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);diag=fixtures.SourceIntegrityTestCase._copy_env(root)
            p=diag/'artifact-manifest.json';data=json.loads(p.read_text(encoding='utf-8'))
            data['artifacts'].pop('summary.json')
            p.write_text(json.dumps(data),encoding='utf-8')
            with self.assertRaises(tv.SourceIntegrityError):tv.DataStore(diag_dir=diag,project_root=root)
    def test_invalid_timeline_number_is_not_zero(self):
        row=dict(t='0',m_beta0='invalid',m_beta1='1',vote_beta0='A',vote_beta1='A',received_beta0='0',received_beta1='0',new_P_beta0='0',new_P_beta1='0',margin_B_minus_A_beta0='-5',margin_B_minus_A_beta1='-5')
        with self.assertRaises(tv.SourceIntegrityError):tv.DataStore._timeline_row(row)
    def test_parse_same_config_bytes_that_were_verified(self):
        config=(fixtures.ROOT/'experiments/configs/information-feedback-q-sensitivity-v1.json').resolve()
        original_read=Path.read_bytes;original_hash=tv.sha256_file
        poisoned=json.loads(original_read(config));poisoned['parameters_fixed']['N']=999
        poisoned_bytes=json.dumps(poisoned).encode('utf-8');verified=[False]
        def digest(p):
            value=original_hash(p)
            if Path(p).resolve()==config:verified[0]=True
            return value
        def read(p):
            data=original_read(p)
            return poisoned_bytes if p.resolve()==config and verified[0] else data
        with mock.patch.object(tv,'sha256_file',side_effect=digest),mock.patch.object(Path,'read_bytes',read):
            store=tv.DataStore()
        self.assertEqual(store.config['parameters_fixed']['N'],120)
    def test_blank_repeated_query_parameter_is_rejected(self):
        for path in ['/api/seed?seed=2&seed=','/api/role?seed=2&role=role-01&role=']:
            status,_=self.request(path)
            self.assertEqual(status,400,path)
    def test_missing_inventory_reports_source_error(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(tv.SourceIntegrityError):tv.DataStore(diag_dir=Path(tmp)/'missing')

if __name__=='__main__':unittest.main()
