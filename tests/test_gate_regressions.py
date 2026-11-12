"""Codex review regressions; subprocess faults are mocked, relative CLI is real."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT=Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path: sys.path.insert(0,str(ROOT))
from src import config_gate as gate

class GateReviewRegressions(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.out=self.root/'result'
        self.candidate=ROOT/'experiments/e06/candidate.json'
        self.proc=subprocess.CompletedProcess([],0,b'{"ok":true}\r\n',b'')

    def test_real_cli_relative_output_from_different_cwd(self):
        p=subprocess.run([sys.executable,str(ROOT/'src/config_gate.py'),
                          str(self.candidate),'--output-dir','result'],
                         cwd=self.root,capture_output=True,timeout=30)
        self.assertEqual(p.returncode,0,p.stderr)
        self.assertEqual(json.loads(p.stdout),{'door_opened_at':'09:12','pickup_deadline':'10:30'})

    def test_no_audit_write_after_commit(self):
        original=Path.write_bytes
        def write(path,data):
            if path.name=='execution.json' and (self.out/'admitted-config.json').exists():
                raise OSError('simulated audit failure after publication')
            return original(path,data)
        with mock.patch.object(gate.subprocess,'run',return_value=self.proc),mock.patch.object(Path,'write_bytes',write):
            code=gate.run_gate(self.candidate,self.out,30)
        self.assertEqual(code,0,'All audit writes must precede publication')
        self.assertTrue((self.out/'admitted-config.json').exists())

    def test_audit_failure_never_publishes(self):
        original=Path.write_bytes
        def write(path,data):
            if path.name=='execution.json': raise OSError('simulated disk failure')
            return original(path,data)
        with mock.patch.object(gate.subprocess,'run',return_value=self.proc),mock.patch.object(Path,'write_bytes',write):
            self.assertEqual(gate.run_gate(self.candidate,self.out,30),2)
        self.assertFalse((self.out/'admitted-config.json').exists())

    def test_rename_failure_never_publishes(self):
        with mock.patch.object(gate.subprocess,'run',return_value=self.proc),mock.patch.object(gate.os,'replace',side_effect=OSError('simulated rename failure')):
            self.assertEqual(gate.run_gate(self.candidate,self.out,30),2)
        self.assertFalse((self.out/'admitted-config.json').exists())

    def test_numeric_overflow_is_protocol_error(self):
        p=subprocess.CompletedProcess([],0,b'{"a":{"n":1e999}}',b'')
        with mock.patch.object(gate.subprocess,'run',return_value=p):
            self.assertEqual(gate.run_gate(self.candidate,self.out,30),2)
        self.assertFalse((self.out/'admitted-config.json').exists())

if __name__=='__main__': unittest.main()
