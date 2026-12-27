//! Solves a decision in a Hold'em hand between two players, for OpenMente's poker plugin. It goes in GTOpen as
//! `crates/solver/src/bin/holdem.rs` (see README.md): GTOpen does the solving, and this says what to solve.
//!
//! It reads one question as JSON and writes one answer, or `{"error": …}`:
//!   {"small":1,"big":2,"ante":0,"stack":200,"seconds":1.5,"hand":"AsKd",
//!    "board":["2c","7d","Jh","3s"],"moves":[["r5","c"],["k","b6","c"],["k"]]}
//! Chips are the learner's own. `moves` are a street each, as the plugin writes them: the button acts first before the flop and last
//! after it, and an amount is all of it on that street. The stack is the smaller of the two. `hand` is that of whoever is to act.
//! `moves` has every street up to the board's. With `ranges` (the big blind's, then the button's) and `pot`, the hand starts on the street of its board, and `moves` with it.

use std::{collections::HashMap, sync::Arc, time::{Duration, Instant}};

use serde::Deserialize;
use serde_json::{json, Value};
use solver::{
    fit::fit_least_loss, parse_sizes, preflop::{equity::{class_label, EquityTable, NUM_CLASSES}, BucketPolicy, PreflopConfig, PreflopSolver},
    NodeView, PathStep, Solver, Spot, SpotConfig, StreetSizing, TreeConfig,
};

#[derive(Deserialize)]
struct Asked {
    #[serde(default)]
    small: f64,
    #[serde(default)]
    big: f64,
    #[serde(default)]
    ante: f64,
    stack: f64,
    seconds: f64,
    #[serde(default)]
    river_bets: bool,
    hand: Option<String>,
    #[serde(default)]
    board: Vec<String>,
    moves: Vec<Vec<String>>,
    ranges: Option<[String; 2]>,
    pot: Option<f64>,
}

/// How much of a hand stays in a range after a move it is never solved to make. People do make them, and a range must not run out.
const KEPT: f32 = 0.02;
/// The least of a range that is still solved with. It is more than KEPT, so a hand that made such a move is left out, for time,
/// unless every hand did.
const LEAST: f32 = 0.025;
/// A move that was made is solved as made at least this often, by the hands that lose the least by it. Left to
/// itself the solver may make it once in 100,000 hands, and then what it says of the hand after that is noise.
const MADE: f64 = 0.1;
/// How many times over that is worked out before the flop.
const ROUNDS: usize = 40;
/// Both players' gain from playing perfectly against this, in percent of the pot: closer than this isn't worth the wait.
const CLOSE: f64 = 0.1;
/// On the flop, where the river isn't counted, there is less to be had from more.
const CLOSE_FLOP: f64 = 0.5;

/// `r120` and `b120` are 120.
fn amount(word: &str) -> Option<f64> {
    word.strip_prefix(['r', 'b'])?.parse().ok()
}

/// Which of the moves in a solved tree was made: the nearest amount, since sizes near all-in are played as all-in.
fn index_of(word: &str, moves: &[(String, f64)]) -> Result<usize, String> {
    let kind = |k: &str| moves.iter().position(|(kind, _)| kind == k);
    let found = match (word, amount(word)) {
        ("f", _) => kind("fold"),
        ("k", _) => kind("check"),
        ("c", _) => kind("call"),
        (_, Some(to)) => (0..moves.len())
            .filter(|&i| !["fold", "check", "call"].contains(&moves[i].0.as_str()))
            .min_by(|&a, &b| (moves[a].1 - to).abs().total_cmp(&(moves[b].1 - to).abs())),
        _ => None,
    };
    found.ok_or_else(|| format!("{word} can't be played there"))
}

/// The moves as the plugin writes them, how often each is made, and for one hand what each is worth beside folding.
fn answer(street: usize, moves: &[(String, f64)], all: Vec<f64>, own: Option<(Vec<f64>, Vec<Option<f64>>)>) -> Value {
    let word = |(kind, to): &(String, f64)| match kind.as_str() {
        "fold" => "f".to_string(),
        "check" => "k".to_string(),
        "call" => "c".to_string(),
        "bet" => format!("b{}", to.round()),
        _ => format!("r{}", to.round()),
    };
    // Folding is worth nothing. Before the flop GTOpen counts it a little off, for the cards the hand itself holds.
    let zero = own.as_ref().filter(|_| moves[0].0 == "fold").and_then(|(_, worth)| worth[0]).unwrap_or(0.0);
    let rows: Vec<Value> = (0..moves.len())
        .map(|i| {
            let mut row = json!({"move": word(&moves[i]), "all": all[i]});
            if let Some((often, worth)) = &own {
                row["often"] = json!(often[i]);
                row["worth"] = json!(worth[i].map(|each| each - zero));
            }
            row
        })
        .collect();
    json!({"street": street, "moves": rows})
}

/// AsKd and KdAs are one hand. The higher card comes first, as GTOpen writes it, and among two of a rank either may.
fn is_hand(hand: &str, combo: &str) -> bool {
    hand == combo || (hand.is_ascii() && hand.len() == 4 && format!("{}{}", &hand[2..], &hand[..2]) == combo)
}
fn class_of(hand: &str) -> Result<usize, String> {
    let [a, x, b, y] = hand.as_bytes() else { return Err("a hand is two cards".into()) };
    let same = x == y;
    (0..NUM_CLASSES)
        .find(|&i| {
            let label = class_label(i).into_bytes();
            let ranks = (label[0] == *a && label[1] == *b) || (label[0] == *b && label[1] == *a);
            ranks && (a == b || (label[2] == b's') == same)
        })
        .ok_or_else(|| format!("{hand} is no hand"))
}

/// Sees to it that a range has a hand, in a small part at least.
fn keep(range: &mut String, hand: &str) -> Result<(), String> {
    let has = solver::Range::parse(range)?;
    let card = |at: usize| solver::card_from_str(&hand[at..at + 2]);
    let (a, b) = (card(0)?, card(2)?);
    if has.weights[solver::combo_index(a, b)] <= LEAST {
        range.push_str(&format!(",{hand}:0.03"));
    }
    Ok(())
}

const NOT_OVER: &str = "a street before the last isn't over";

/// What comes of the deal: the answer, or what the flop starts with.
struct Start {
    found: Option<Value>,
    ranges: [String; 2],
    pot: f64,
    stack: f64,
    rare: f64,
    off: f64,
}

/// Before the flop.
fn before_the_flop(asked: &Asked, until: Instant) -> Result<Start, String> {
    let big = asked.big;
    let moves = asked.moves.first().ok_or("there are no moves")?;
    let raises: Vec<f64> = moves.iter().filter_map(|word| amount(word)).map(|to| to / big).collect();
    // The sizes that were played, and usual ones for what wasn't.
    let times = |i: usize, usual: f64| if raises.len() > i { raises[i] / raises[i - 1] } else { usual };
    // From the third raise on GTOpen has one list of sizes for all of them.
    let later: Vec<f64> = if raises.len() > 2 { (2..raises.len()).map(|i| times(i, 0.0)).collect() } else { vec![2.3] };
    let cfg: PreflopConfig = serde_json::from_value(json!({
        "positions": ["SB", "BB"], "stack": (asked.stack - asked.ante) / big, "posts": [asked.small / big, 1.0], "ante": asked.ante / big, "limp": true,
        "open_raises": [raises.first().copied().unwrap_or(2.5f64.min((asked.stack - asked.ante) / big))], "raise_mults": [times(1, 4.0)], "fourbet_mults": later, "allin_threshold": 1.0,
        "max_raises": (raises.len() + 1).max(4), "add_allin": (asked.stack / big) < 25.0, "realization": "leafnet", "leaf_net": "v4", "card_removal": true
    }))
    .map_err(|e| e.to_string())?;
    let mut solver = PreflopSolver::new(cfg, Arc::new(EquityTable::standard()))?;
    let mut gap = improve_before(&mut solver, until);
    // Which hands lose the least by a move depends on the answer to it, and that on the hands: both settle over the rounds.
    let mut held: Vec<Option<Held>> = moves.iter().map(|_| None).collect();
    let rare = hold_before(&mut solver, moves, big, &mut held, 1.0)?;
    if rare < MADE {
        for round in 2..=ROUNDS {
            solver.restart_after_locks();
            for _ in 0..30 {
                solver.iterate();
            }
            hold_before(&mut solver, moves, big, &mut held, 2.0 / (round as f32 + 1.0))?;
            if Instant::now() > until {
                break;
            }
        }
        gap = improve_before(&mut solver, until);
        // In big blinds. The hands assumed have hardly settled then, and a whole hand may hang on them.
        if gap > 0.05 {
            return Err("there was too little time".into());
        }
    }
    let mut path = Vec::new();
    // What is left of each range: the button's, then the big blind's.
    let mut left = [vec![1f32; NUM_CLASSES], vec![1f32; NUM_CLASSES]];
    for word in moves {
        let view = solver.node_view(&path)?;
        let (Some(actor), Some(strategy)) = (view.actor, &view.strategy) else { return Err("the hand is over before that".into()) };
        let made = index_of(word, &view.actions.iter().map(|a| (a.kind.clone(), a.to * big)).collect::<Vec<_>>())?;
        for class in 0..NUM_CLASSES {
            left[actor][class] *= KEPT + (1.0 - KEPT) * strategy[made * NUM_CLASSES + class];
        }
        path.push(made);
    }
    let view = solver.node_view(&path)?;
    if let Some(strategy) = &view.strategy {
        let named: Vec<(String, f64)> = view.actions.iter().map(|a| (a.kind.clone(), a.to * big)).collect();
        let own = match &asked.hand {
            None => None,
            Some(hand) => {
                let class = class_of(hand)?;
                let worth = solver.diagnostic_action_evs(&path, false)?;
                Some((
                    (0..named.len()).map(|i| strategy[i * NUM_CLASSES + class] as f64).collect(),
                    (0..named.len()).map(|i| Some(worth[i][class] * big)).collect(),
                ))
            }
        };
        let mut found = answer(0, &named, view.actions.iter().map(|a| a.freq as f64).collect(), own);
        if asked.moves.len() > 1 {
            return Err(NOT_OVER.into());
        }
        found["off"] = json!(gap / view.pot * 100.0);
        found["rare"] = json!(rare);
        found["pot"] = json!(view.pot * big);
        return Ok(Start { found: Some(found), ranges: Default::default(), pot: 0.0, stack: 0.0, rare, off: 0.0 });
    }
    if view.kind != "pot_share" {
        return Err("the hand is over".into());
    }
    let range = |weights: &[f32]| {
        let most = weights.iter().fold(0f32, |a, &b| a.max(b));
        weights.iter().enumerate().filter(|(_, &w)| w / most > LEAST).map(|(i, &w)| format!("{}:{:.4}", class_label(i), w / most)).collect::<Vec<_>>().join(",")
    };
    // As it was played, to the chip.
    let put = raises.last().map_or(big, |to| to * big).min(asked.stack - asked.ante);
    let pot = 2.0 * (put + asked.ante);
    Ok(Start { found: None, ranges: [range(&left[1]), range(&left[0])], pot, stack: asked.stack - asked.ante - put, rare, off: gap * big / pot * 100.0 })
}

fn improve_before(solver: &mut PreflopSolver, until: Instant) -> f64 {
    loop {
        for _ in 0..100 {
            solver.iterate();
        }
        let gap = solver.gaps_and_evs().0.iter().sum::<f64>();
        if gap < 0.004 || Instant::now() > until {
            return gap;
        }
    }
}

/// A move before the flop that is made more often than the solver would.
struct Held {
    /// How the solver played there by itself: hand by hand, and how often each move was made. It is gone once the move is held.
    own: Vec<f32>,
    target: Vec<f32>,
    /// How it is played now.
    played: Vec<f32>,
}

/// As `hold`, before the flop. `held` is how each move that is rare was held so far, of which `new` parts are replaced.
fn hold_before(solver: &mut PreflopSolver, moves: &[String], big: f64, held: &mut [Option<Held>], new: f32) -> Result<f64, String> {
    let mut path = Vec::new();
    let mut rare = 1f64;
    let mut left = [vec![1f32; NUM_CLASSES], vec![1f32; NUM_CLASSES]];
    for (word, held) in moves.iter().zip(held) {
        let view = solver.node_view(&path)?;
        let (Some(actor), Some(strategy)) = (view.actor, &view.strategy) else { return Err("the hand is over before that".into()) };
        let named: Vec<(String, f64)> = view.actions.iter().map(|a| (a.kind.clone(), a.to * big)).collect();
        let made = index_of(word, &named)?;
        // How many ways each hand is dealt, of those that are left.
        let reach: Vec<f32> = (0..NUM_CLASSES)
            .map(|class| left[actor][class] * match class_label(class).as_bytes() { [a, b, ..] if a == b => 6.0, [_, _, b's'] => 4.0, _ => 12.0 })
            .collect();
        let all: f32 = reach.iter().sum();
        let shares: Vec<f64> = (0..named.len()).map(|i| (0..NUM_CLASSES).map(|class| reach[class] * strategy[i * NUM_CLASSES + class]).sum::<f32>() as f64 / all as f64).collect();
        rare = rare.min(shares[made]);
        let mut played = strategy.clone();
        // Once held it stays held, so that the rounds have something to settle on.
        if shares[made] < MADE || held.is_some() {
            let first = held.is_none();
            let held = held.get_or_insert_with(|| {
                let (mut own, mut often) = (strategy.clone(), shares.clone());
                if named[made].0 == "raise" {
                    // GTOpen takes one size for all hands here, so whoever would raise to another size raises to this one.
                    for i in (0..named.len()).filter(|&i| i != made && named[i].0 == "raise") {
                        often[made] += std::mem::take(&mut often[i]);
                        for class in 0..NUM_CLASSES {
                            own[made * NUM_CLASSES + class] += std::mem::take(&mut own[i * NUM_CLASSES + class]);
                        }
                    }
                }
                let target = if often[made] < MADE { with(&often, made) } else { often.iter().map(|&each| each as f32).collect() };
                Held { played: own.clone(), own, target }
            });
            let worth: Vec<f64> = solver.diagnostic_action_evs(&path, false)?.concat();
            let now = fit_least_loss(&held.own, &worth, &vec![1.0; NUM_CLASSES], &reach, &held.target, 0.0025 * view.pot, named.len(), NUM_CLASSES).0;
            let new = if first { 1.0 } else { new };
            held.played.iter_mut().zip(now).for_each(|(played, now)| *played = new * now + (1.0 - new) * *played);
            played.clone_from(&held.played);
            let part = |kinds: &[&str]| (0..NUM_CLASSES).map(|class| (0..named.len()).filter(|&i| kinds.contains(&named[i].0.as_str())).map(|i| played[i * NUM_CLASSES + class]).sum()).collect::<Vec<f32>>();
            let raises: Vec<(f64, f64)> = (0..named.len()).filter(|&i| named[i].0 == "raise" && (i == made || named[made].0 != "raise")).map(|i| (view.actions[i].to, (held.target[i] as f64).max(1e-6))).collect();
            let policy = BucketPolicy { raise_multiples: Vec::new(), raise_sizes: raises, call: part(&["call", "check"]), raise: part(&["raise"]), jam: part(&["jam"]), raise_size: "max".into() };
            solver.lock_point(&path, Some(policy))?;
        }
        for class in 0..NUM_CLASSES {
            left[actor][class] *= KEPT + (1.0 - KEPT) * played[made * NUM_CLASSES + class];
        }
        path.push(made);
    }
    Ok(rare)
}

/// How often each move is made once one of them is made as often as MADE.
fn with(shares: &[f64], made: usize) -> Vec<f32> {
    let others = (1.0 - MADE) / (1.0 - shares[made]);
    shares.iter().enumerate().map(|(i, each)| if i == made { MADE } else { each * others } as f32).collect()
}

struct Street<'a> {
    /// 1 is the flop.
    street: usize,
    /// The last street on which bets are counted: after it the hand is solved as if it were checked down.
    bets_to: usize,
    /// How close it has to be, in percent of the pot.
    close: f64,
    is_asked: bool,
    board: &'a [String],
    moves: &'a [String],
    pot: f64,
    stack: f64,
    big: f64,
}

/// The sizes to choose from on a street: the usual, and those that were played, in place of a usual one that is near.
fn sizes(street: &Street) -> ([StreetSizing; 2], u8) {
    let usual = |kind: &str| match (street.street, kind) {
        (_, "raise") => "70",
        (3, _) if street.is_asked => "33,75,a",
        (3, _) => "75",
        (2, _) => "66",
        _ => "50",
    };
    let mut made: [[Vec<f64>; 2]; 2] = Default::default();
    let (mut put, mut to_act, mut raises) = ([0f64; 2], 0, 0u8);
    for word in street.moves {
        let top = put[1 - to_act];
        if let Some(to) = amount(word) {
            let pot = street.pot + put[0] + put[1] + (top - put[to_act]);
            made[to_act][(top > 0.0) as usize].push((to - top) / pot * 100.0);
            raises += (top > 0.0) as u8;
            put[to_act] = to;
        } else if word == "c" {
            put[to_act] = top;
        }
        to_act = 1 - to_act;
    }
    let list = |kind: &str, played: &[f64]| {
        let mut all = parse_sizes(usual(kind)).unwrap();
        // A bet is one big blind at least.
        for each in &mut all {
            if let (solver::BetSize::PotPct(p), "bet") = (each, kind) {
                *p = p.max(street.big / street.pot * 100.0);
            }
        }
        for &size in played {
            all.retain(|each| !matches!(each, solver::BetSize::PotPct(p) if (p / size).ln().abs() < 0.35));
            all.push(solver::BetSize::PotPct(size));
        }
        all
    };
    (made.map(|[bets, raises]| { let bet = list("bet", &bets); StreetSizing { donk: bet.clone(), bet, raise: list("raise", &raises) } }), raises)
}

/// Solves on until it is close enough, in percent of the pot, or the time is up; how close it is.
fn improve(solver: &mut Solver, pot: f64, close: f64, until: Instant) -> f64 {
    let begun = Instant::now();
    let mut rounds = 0;
    loop {
        solver.iterate();
        rounds += 1;
        // Measuring takes about as long as a round, and so does looking up the answer.
        let is_late = Instant::now() + begun.elapsed() / rounds * 3 > until;
        if rounds % 10 == 0 || is_late {
            let off = solver.exploitability() / pot * 100.0;
            if off < close || is_late {
                return off;
            }
        }
    }
}

/// Sees to it that the moves that were made are made often enough from here on. How often the rarest was.
fn hold(solver: &mut Solver, moves: &[String]) -> Result<f64, String> {
    let mut path = Vec::new();
    let mut rare = 1f64;
    for word in moves {
        let view = solver.node_view(&path)?;
        let player = view.player.ok_or("the hand is over before that")? as usize;
        let made = index_of(word, &named(&view))?;
        let shares: Vec<f64> = (0..view.actions.len()).map(|i| share(&view, player, i)).collect();
        rare = rare.min(shares[made]);
        if shares[made] < MADE {
            solver.add_fit(&path, &with(&shares, made), word.clone())?;
        }
        path.push(PathStep::Action { index: made });
    }
    Ok(rare)
}

/// Solves from the start of a street, and goes through its moves: the view where they end, what is left of both ranges, and how close it is.
fn after_the_flop(street: &Street, ranges: &[String; 2], until: Instant) -> Result<(NodeView, [String; 2], f64, f64), String> {
    let (own, raises) = sizes(street);
    let later = |at: usize| {
        if at < street.street || at > street.bets_to {
            return StreetSizing::default();
        }
        let bet = parse_sizes(if at == 3 { "75" } else { "66" }).unwrap();
        // After the flop no later raise is counted: there is no time for them.
        StreetSizing { donk: bet.clone(), bet, raise: if street.street == 1 { Vec::new() } else { parse_sizes("70").unwrap() } }
    };
    let sized = |player: usize| [1, 2, 3].map(|at| if at == street.street { own[player].clone() } else { later(at) });
    let config = SpotConfig {
        board: street.board.concat(), range_oop: ranges[0].clone(), range_ip: ranges[1].clone(),
        tree: TreeConfig { starting_pot: street.pot, effective_stack: street.stack, oop: sized(0), ip: sized(1), max_raises: (raises + street.is_asked as u8).max(if street.street == 3 { 2 } else { 1 }), allin_threshold: 1.0, ..TreeConfig::default() },
    };
    let mut solver = Solver::new(Arc::new(Spot::new(config)?));
    let begun = Instant::now();
    let mut rare = 1f64;
    // Twice: a first look is too rough to tell what is rare.
    for part in [0.3, 0.6] {
        improve(&mut solver, street.pot, street.close.max(2.0), begun + until.saturating_duration_since(begun).mul_f64(part));
        rare = rare.min(hold(&mut solver, street.moves)?);
    }
    let off = improve(&mut solver, street.pot, street.close, until);
    let mut path = Vec::new();
    let mut left: [HashMap<String, f32>; 2] = Default::default();
    let mut view = solver.node_view(&path)?;
    for (player, hands) in left.iter_mut().enumerate() {
        *hands = view.players[player].hands.iter().map(|hand| (hand.combo.clone(), hand.weight)).collect();
    }
    for word in street.moves {
        let player = view.player.ok_or("the hand is over before that")? as usize;
        let index = index_of(word, &named(&view))?;
        for hand in &view.players[player].hands {
            let often = hand.strategy.as_ref().map_or(0.0, |each| each[index]);
            *left[player].get_mut(&hand.combo).unwrap() *= KEPT + (1.0 - KEPT) * often;
        }
        path.push(PathStep::Action { index });
        view = solver.node_view(&path)?;
    }
    let range = |hands: &HashMap<String, f32>| {
        let most = hands.values().fold(0f32, |a, &b| a.max(b));
        hands.iter().filter(|(_, &w)| w / most > LEAST).map(|(hand, w)| format!("{hand}:{:.4}", w / most)).collect::<Vec<_>>().join(",")
    };
    Ok((view, [range(&left[0]), range(&left[1])], off, rare))
}
fn named(view: &NodeView) -> Vec<(String, f64)> {
    view.actions.iter().map(|a| (a.kind.clone(), a.amount)).collect()
}
/// How often a player makes a move with all the hands they may have here.
fn share(view: &NodeView, player: usize, index: usize) -> f64 {
    let (mut made, mut all) = (0f64, 0f64);
    for hand in &view.players[player].hands {
        let weight = (hand.reach * hand.valid) as f64;
        all += weight;
        made += weight * hand.strategy.as_ref().map_or(0.0, |each| each[index]) as f64;
    }
    if all > 0.0 { made / all } else { 0.0 }
}

fn solve(asked: &Asked) -> Result<Value, String> {
    if asked.hand.as_ref().is_some_and(|hand| !hand.is_ascii() || hand.len() != 4) {
        return Err("a hand is two cards".into());
    }
    let start = Instant::now();
    let until = |part: f64| start + Duration::from_secs_f64((asked.seconds * part).max(0.0));
    let street = match asked.board.len() { 0 => 0, 3 => 1, 4 => 2, 5 => 3, _ => return Err("a board is three to five cards".into()) };
    if asked.moves.len() != if asked.ranges.is_some() { 1 } else { street + 1 } {
        return Err("the moves have to go as far as the board".into());
    }
    let (mut ranges, mut pot, mut stack, mut rare, mut worst, first) = match (&asked.ranges, asked.pot) {
        (Some(ranges), Some(pot)) => (ranges.clone(), pot, asked.stack, 1.0, 0.0, asked.board.len().saturating_sub(2)),
        _ => {
            let start = before_the_flop(asked, until(if asked.moves.len() > 1 { 0.3 } else { 0.8 }))?;
            if let Some(found) = start.found {
                return Ok(found);
            }
            (start.ranges, start.pot, start.stack, start.rare, start.off, 1)
        }
    };
    let last = asked.board.len().saturating_sub(2);
    if !(1..=3).contains(&last) || first > last || stack <= 0.0 {
        return Err("nobody has anything to decide there".into());
    }
    for street in first..=last {
        // The moves of a hand that starts before the flop begin a street earlier than its board.
        let moves = asked.moves.get(if asked.ranges.is_some() { street - first } else { street }).map_or(&[][..], |each| each);
        let is_asked = street == last;
        // From the flop, bets on the river too would take half a minute.
        let bets_to = if street == 1 && !asked.river_bets { 2 } else { 3 };
        let here = Street { street, bets_to, close: if !is_asked { 2.0 } else if street == 1 { CLOSE_FLOP } else { CLOSE }, is_asked, board: &asked.board[..street + 2], moves, pot, stack, big: asked.big };
        if let Some(hand) = &asked.hand {
            // Whoever is asked about may have come here with a hand that seldom does. It is solved all the same.
            let actor = asked.moves.last().map_or(0, |last| last.len() % 2);
            keep(&mut ranges[actor], hand)?;
        }
        let (view, left, off, seen) = after_the_flop(&here, &ranges, until(if is_asked { 1.0 } else if street == 1 { 0.65 } else { 0.92 }))?;
        rare = f64::min(rare, seen);
        // An answer is no better than the ranges it was given.
        worst = f64::max(worst, off);
        if is_asked {
            let player = view.player.ok_or("the hand is over")? as usize;
            let named = named(&view);
            let own = match &asked.hand {
                None => None,
                Some(hand) => {
                    let found = view.players[player].hands.iter().find(|each| is_hand(hand, &each.combo)).ok_or("that hand wouldn't be here")?;
                    let often = found.strategy.as_ref().ok_or("that hand wouldn't be here")?;
                    let worth = found.evs.as_ref().map_or(vec![None; named.len()], |all| all.iter().map(|each| each.map(f64::from)).collect());
                    Some((often.iter().map(|&each| each as f64).collect(), worth))
                }
            };
            let all = (0..named.len()).map(|i| share(&view, player, i)).collect();
            let mut found = answer(street, &named, all, own);
            found["off"] = json!(worst);
            found["rare"] = json!(rare);
            // How far bets were counted: 3 is the river, so all of them.
            found["pot"] = json!(view.put[0] + view.put[1]);
            found["betsTo"] = json!(bets_to);
            return Ok(found);
        }
        if view.player.is_some() {
            return Err(NOT_OVER.into());
        }
        let put = view.put[0].max(view.put[1]) - pot / 2.0;
        ranges = left;
        pot += 2.0 * put;
        stack -= put;
        if stack <= 1e-9 {
            return Err("nobody has anything to decide there".into());
        }
    }
    unreachable!()
}

fn main() {
    let read = std::io::read_to_string(std::io::stdin()).map_err(|e| e.to_string());
    let found = read.and_then(|text| serde_json::from_str::<Asked>(&text).map_err(|e| e.to_string())).and_then(|asked| solve(&asked));
    println!("{}", found.unwrap_or_else(|error| json!({ "error": error })));
}
