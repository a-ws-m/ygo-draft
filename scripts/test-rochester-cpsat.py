"""Run with the same pinned uv environment as rochester-cpsat-table.py."""
from itertools import permutations, product
import hashlib
import json
import runpy
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

gen = runpy.run_path(str(Path(__file__).with_name('rochester-cpsat-table.py')))


class PublicationTests(unittest.TestCase):
    def test_reflection_primary_tie(self):
        _, order, gaps, _, stages = gen['solve_shape']((4, 5, 5))
        self.assertEqual(gaps, (2, 20))
        self.assertEqual(gen['metrics'](order, 4, 5)[:2], (10, 0))
        self.assertEqual(stages['full_p']['status'], 'OPTIMAL')

    def test_published_manifest_and_reflection_tie(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp, 'table.ts')
            subprocess.run([sys.executable, gen['__file__'], '--out', str(output),
                            '--shapes', '4:5:5,2:3:3', '--workers', '1'], check=True)
            table = gen['parse_table'](output)
            manifest = json.loads(output.with_suffix('.manifest.json').read_text())
            self.assertEqual(manifest['table_sha256'], hashlib.sha256(output.read_bytes()).hexdigest())
            self.assertIn((4, 5, 5), table)
            self.assertNotIn((2, 3, 3), table)
            row = manifest['shapes']['2:3:3']
            self.assertEqual(row['source'], 'reflection')
            self.assertTrue(all(s['status'] == 'OPTIMAL' for s in row['stages'].values()))

    def test_cold_search_matches_unrestricted_enumeration(self):
        for n,k,d in [(3,8,5),(4,7,6),(3,9,7),(4,8,3),(4,8,4),(4,8,1)]:
            with self.subTest(shape=(n,k,d)):
                blocks = [list(permutations(range(n), min(n,d-t))) for t in range(0,d,n)]
                expected = min(gen['objective'](sum(parts, ()), n, k) for parts in product(*blocks))
                _, order, _, _, stages = gen['solve_shape']((n,k,d))
                self.assertEqual(gen['objective'](order,n,k), expected)
                self.assertTrue(all(s['status']=='OPTIMAL' for s in stages.values()))

    def test_resume_reuses_only_matching_optimal_prefix(self):
        key = (4, 5, 5)
        _, order, _, _, stages = gen['solve_shape'](key)
        values = gen['objective'](order,4,5)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, 'table.ts')
            records = {'4:5:5': dict(source='solver', scores=values, stages=stages)}
            gen['publish'](path, {key:order}, records, {})
            manifest = path.with_suffix('.manifest.json')
            resume = gen['resume_prefixes'](path, manifest, {key:order})[key]
            self.assertEqual(gen['solve_shape'](key,resume=resume)[3], 'reused')
            data = json.loads(manifest.read_text())
            data['shapes']['4:5:5']['stages']['L2']['status'] = 'FEASIBLE'
            manifest.write_text(json.dumps(data))
            resume = gen['resume_prefixes'](path, manifest, {key:order})[key]
            self.assertEqual(list(resume[1]), ['L','S'])
            self.assertEqual(gen['objective'](gen['solve_shape'](key,resume=resume)[1],4,5),values)
            path.write_text('changed')
            with self.assertRaises(ValueError):
                gen['resume_prefixes'](path,manifest,{key:order})

    def test_failed_verification_preserves_table(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, 'offsets.ts')
            path.write_bytes(b'known good')
            with self.assertRaises(ValueError):
                gen['publish'](path, {}, {}, {(4, 5, 5): [0, 1, 3, 2, 2]})
            self.assertEqual(path.read_bytes(), b'known good')
            self.assertFalse(path.with_suffix('.manifest.json').exists())

    def test_missing_explicit_inputs_fail_before_writing(self):
        script = Path(__file__).with_name('rochester-cpsat-table.py')
        for flag in ('--compare', '--hint'):
            with self.subTest(flag=flag), tempfile.TemporaryDirectory() as tmp:
                output = Path(tmp, 'table.ts')
                output.write_bytes(b'known good')
                result = subprocess.run(
                    [sys.executable, str(script), flag, str(Path(tmp, 'missing.ts')),
                     '--out', str(output), '--max-length', '4'],
                    capture_output=True, check=False,
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(b'missing.ts', result.stderr)
                self.assertEqual(output.read_bytes(), b'known good')


if __name__ == '__main__':
    unittest.main()
