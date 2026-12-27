"""Generate full-river flop tables offline with the pinned GTOpen checkout."""
import json
import os
from pathlib import Path
import subprocess
import sys

poker = Path(__file__).resolve().parents[1]
repo = Path(sys.argv[1]).resolve()
source = (poker / 'engine/holdem.rs').read_text()
limit = "let bets_to = if street == 1 { 2 } else { 3 };"
assert limit in source
source = source.replace(limit, "let bets_to = 3;")
marker = 'found["betsTo"] = json!(bets_to);'
assert marker in source
source = source.replace(marker, marker + """
            let mut hands = json!({});
            for h in &view.players[player].hands {
                if let (Some(strategy),Some(evs)) = (&h.strategy,&h.evs) {
                    hands[&h.combo] = json!([strategy,evs]);
                }
            }
            found["hands"] = hands;
""")
(repo / "crates/solver/src/bin/deep.rs").write_text(source)
subprocess.run(["cargo", "build", "--release", "--locked", "-p", "solver", "--bin", "deep"], cwd=repo, check=True)

# The example in the writing guide, then single-raised pots on dry and connected boards.
tables = []
for stack, pre, flop, cards in [
    (100, ["c", "k"], ["b4"], "2c7dJh"),
    (200, ["r5", "c"], ["k"], "As7d2c"),
    (200, ["r5", "c"], ["k"], "QsJh2h"),
]:
    spot = dict(stack=stack, small=1, big=2, moves=[pre, flop], board=[cards[i:i+2] for i in (0,2,4)])
    solved = json.loads(subprocess.check_output([repo / "target/release/deep"],
        cwd=poker / "engine", input=json.dumps(dict(**spot, seconds=90)).encode(),
        env=dict(os.environ, RAYON_NUM_THREADS="4")))
    assert solved["betsTo"] == 3 and solved["off"] < 2, solved.get("off")
    print(cards, solved["off"], len(solved["hands"]), flush=True)
    hands = {h: [[round(p, 4) for p in freq], [round(v, 4) for v in ev]]
             for h,(freq,ev) in solved.pop("hands").items() if None not in ev}
    tables.append(dict(spot=spot, solved=solved, hands=hands))
(poker / "src/flops.json").write_text(json.dumps(tables, separators=(',', ':')) + '\n')
