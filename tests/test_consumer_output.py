"""Ensure CLI emits the bytes it checked, without rereading an unvalidated replacement."""
import io,json,sys,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock
ROOT=Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path: sys.path.insert(0,str(ROOT))
from src import config_consumer as consumer,config_gate as gate

class ConsumerOutputRegression(unittest.TestCase):
    def test_cli_outputs_checked_bytes_only_once(self):
        with tempfile.TemporaryDirectory() as directory:
            run=Path(directory)/'run'
            self.assertEqual(gate.run_gate(ROOT/'experiments/e06/candidate.json',run,30),0)
            original=Path.read_bytes
            expected=original(run/'admitted-config.json')
            output=io.BytesIO()
            reads=[]
            def read(path):
                if path==run/'admitted-config.json':
                    reads.append(path)
                    if len(reads)>1: return b'{"unvalidated":"replacement"}'
                return original(path)
            with mock.patch.object(Path,'read_bytes',read),mock.patch.object(consumer.sys,'stdout',SimpleNamespace(buffer=output)):
                code=consumer.main([str(run)])
            self.assertEqual(code,0)
            self.assertEqual(output.getvalue(),expected)
            self.assertEqual(len(reads),1)
