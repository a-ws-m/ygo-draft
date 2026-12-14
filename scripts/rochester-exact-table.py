#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["ortools==9.15.6755", "tqdm"]
# ///
"""Generate a fresh CP-SAT table. The archived HiGHS implementation is in docs/galois/highs.

Use --out PATH to write the table and its certification manifest. Preserve the
original stdout interface when output is redirected without an explicit path.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

if __name__ == "__main__":
    command = [sys.executable, str(Path(__file__).with_name("rochester-cpsat-table.py")), *sys.argv[1:]]
    if sys.stdout.isatty() or any(arg == "--out" or arg.startswith("--out=") for arg in sys.argv):
        sys.exit(subprocess.call(command))
    with tempfile.TemporaryDirectory() as tmp:
        table = Path(tmp, "table.ts")
        subprocess.run([*command, "--out", str(table)], check=True)
        sys.stdout.write(table.read_text())
