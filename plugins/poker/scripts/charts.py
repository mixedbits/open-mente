"""Generate 100 BB first-in and one-open charts with GTOpen at cce62338."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

poker = Path(__file__).resolve().parents[1]
repo = Path(sys.argv[1]).resolve()
shutil.copyfile(poker / "scripts/charts.rs", repo / "crates/solver/src/bin/charts.rs")
subprocess.run(["cargo","build","--release","--locked","-p","solver","--bin","charts"], cwd=repo, check=True)
tables = []
for n in range(3, 10):
    data = json.loads(subprocess.check_output([repo / "target/release/charts", str(n), "200"],
        cwd=repo, env=dict(os.environ, RAYON_NUM_THREADS="2")))
    assert data["gap"] < 0.02
    tables.append(data)
(poker / "src/charts.json").write_text(json.dumps(tables,separators=(",",":")) + "\n")
