// Generate first-in and versus one open charts, indexed by seats still to act.
use serde_json::{json, Value};
use solver::preflop::{
    equity::{class_label, EquityTable, NUM_CLASSES},
    PreflopConfig, PreflopSolver,
};
use std::sync::Arc;

fn chart(s: &PreflopSolver, path: &[usize]) -> Value {
    let v = s.node_view(path).unwrap();
    let strat = v.strategy.unwrap();
    let ev = s.diagnostic_action_evs(path, false).unwrap();
    let rows: Vec<_> = (0..NUM_CLASSES)
        .map(|h| {
            let mut values = Vec::new();
            for i in 0..v.actions.len() {
                values.push((1000.0 * strat[i * NUM_CLASSES + h]).round() as i32);
                values.push((1000.0 * ev[i][h]).round() as i32);
            }
            json!(values)
        })
        .collect();
    json!({"actor":v.actor,"moves":v.actions.iter().map(|a|json!([a.kind,a.to])).collect::<Vec<_>>(),"rows":rows})
}
fn main() {
    let n: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    let rounds: usize = std::env::args().nth(2).unwrap().parse().unwrap();
    let mut posts = vec![0.0; n];
    posts[n - 2] = 0.5;
    posts[n - 1] = 1.0;
    let positions = &["UTG", "UTG1", "UTG2", "LJ", "HJ", "CO", "BTN", "SB", "BB"][9 - n..];
    let cfg: PreflopConfig = serde_json::from_value(json!({
    "positions":positions,"stack":100.0,"posts":posts,"ante":0.0,"limp":false,
    "open_raises":[2.5],"raise_mults":[3.0],"max_raises":2,"add_allin":false,
    "realization":"calibrated","card_removal":true
    }))
    .unwrap();
    let mut s = PreflopSolver::new(cfg, Arc::new(EquityTable::standard())).unwrap();
    assert!(s.realization_note.is_empty(), "{}", s.realization_note);
    for _ in 0..rounds {
        s.iterate();
    }
    let gap = s.gaps_and_evs().0.iter().sum::<f64>();
    let mut entries = json!({});
    let mut prefix = vec![];
    for i in 0..n - 1 {
        let view = s.node_view(&prefix).unwrap();
        entries[i.to_string()] = chart(&s, &prefix);
        let mut path = prefix.clone();
        path.push(view.actions.iter().position(|a| a.to == 2.5).unwrap());
        for j in i + 1..n {
            let next = s.node_view(&path).unwrap();
            entries[format!("{i}-{j}")] = chart(&s, &path);
            path.push(next.actions.iter().position(|a| a.kind == "fold").unwrap());
        }
        prefix.push(view.actions.iter().position(|a| a.kind == "fold").unwrap());
    }
    println!(
        "{}",
        json!({"positions":positions,"hands":(0..NUM_CLASSES).map(class_label).collect::<Vec<_>>(),"gap":gap,"entries":entries})
    );
}
