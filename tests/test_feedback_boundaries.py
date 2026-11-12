"""Boundary regressions from independent model review; no formal experiment."""
import math,sys,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
ROOT=Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path: sys.path.insert(0,str(ROOT))
from src import information_feedback as fb

class CoreBoundaryTests(unittest.TestCase):
    def test_uniform_draw_never_rounds_to_one(self):
        with mock.patch.object(fb.hashlib,'sha256',return_value=SimpleNamespace(digest=lambda:b'\xff'*32)):
            self.assertLess(fb.hash_u(0,'boundary'),1)

    def test_finite_large_beta_has_finite_probabilities(self):
        roles=['role-%02d'%i for i in range(12)]
        receiver,p=fb.select_receiver(0,1,roles[0],roles,{r:4 for r in roles},1e308)
        self.assertTrue(math.isfinite(p))
        self.assertAlmostEqual(p,1/11)

    def material(self,text,directory):
        p=Path(directory)/'fixture.md';p.write_text(text,encoding='utf-8');return p

    def test_parser_rejects_fractional_score_prefix(self):
        text=fb.DEFAULT_MATERIAL.read_text(encoding='utf-8').replace('A=4、B=1、C=2。','A=4、B=1、C=2.5。')
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(fb.SimulationError):fb.parse_venue_vectors(self.material(text,directory))

    def test_loss_comes_from_material_not_fixed_answer(self):
        # Alter only a temporary fixture. Under the same scoring rule A becomes optimal.
        text=fb.DEFAULT_MATERIAL.read_text(encoding='utf-8').replace('A=4、B=1、C=2。','A=10、B=1、C=2。')
        with tempfile.TemporaryDirectory() as directory:
            trace=fb.run_simulation(N=12,rounds=0,material_path=self.material(text,directory))
        self.assertEqual(trace['final']['choice'],'A')
        self.assertEqual(trace['final']['loss'],0)
