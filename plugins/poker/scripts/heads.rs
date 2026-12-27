// Copy into crates/solver/src/bin in the pinned GTOpen checkout. Run from its root.
use serde_json::{json, Value};
use solver::preflop::{
    equity::{class_label, EquityTable, NUM_CLASSES},
    PreflopConfig, PreflopSolver,
};
use std::sync::Arc;

fn visit(s: &PreflopSolver, path: &mut Vec<usize>, line: String, nodes: &mut Value) {
    let v = s.node_view(path).unwrap();
    let Some(freq) = v.strategy else { return };
    let mut moves = vec![];
    for (i, a) in v.actions.iter().enumerate() {
        let name = match a.kind.as_str() {
            "check" => "k".to_string(),
            "fold" => "f".to_string(),
            "call" => "c".to_string(),
            "raise" | "jam" => format!("r{}", (2.0 * a.to).round() as u32),
            _ => panic!("{}", a.kind),
        };
        if name != "f" {
            path.push(i);
            visit(s, path, format!("{line}{name}"), nodes);
            path.pop();
        }
        moves.push(name);
    }
    let rows: Vec<Vec<u16>> = (0..NUM_CLASSES)
        .map(|h| {
            (0..moves.len())
                .map(|i| (1000.0 * freq[i * NUM_CLASSES + h]).round() as u16)
                .collect()
        })
        .collect();
    nodes[line] = json!({"moves":moves,"rows":rows});
}
fn main() {
    let mut tables = json!({});
    for stack in [20, 50, 100, 200, 500] {
        let cfg: PreflopConfig = serde_json::from_value(json!({
            "positions":["SB","BB"],"stack":stack,"posts":[0.5,1.0],"ante":0,"limp":true,
            "open_raises":[2.5],"raise_mults":[4.0],"fourbet_mults":[2.3],"allin_threshold":1.0,
            "max_raises":4,"add_allin":stack<25,"realization":"leafnet","leaf_net":"v4","card_removal":true
        })).unwrap();
        let mut s = PreflopSolver::new(cfg, Arc::new(EquityTable::standard())).unwrap();
        assert!(s.realization_note.is_empty(), "{}", s.realization_note);
        for _ in 0..6000 {
            s.iterate();
        }
        let gap = s.gaps_and_evs().0.iter().sum::<f64>();
        eprintln!("{stack} BB gap {gap}");
        assert!(gap < 0.01);
        let mut nodes = json!({});
        visit(&s, &mut vec![], String::new(), &mut nodes);
        tables[stack.to_string()] = nodes;
    }
    println!(
        "{}",
        json!({"hands":(0..NUM_CLASSES).map(class_label).collect::<Vec<_>>(),"tables":tables})
    );
}
