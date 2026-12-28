//! The math checker: CPython (built for WASI, with SymPy loaded) run under wasmtime.
//!
//! `openmente-checker compile <checker.wasm> <checker.cwasm>` compiles the pre-initialized component ahead of
//! time; only a build with the `compiler` feature has it (the build uses it; the shipped checker has no compiler).
//! `openmente-checker serve <checker.cwasm> <lib-dir>` reads one job per line on stdin and writes one
//! answer per line on stdout. Each job runs in a fresh instance made from the snapshot, so nothing a job does
//! is seen by the next. The instance sees one folder, read-only (the Python standard library, SymPy and
//! mpmath), no environment variables, no arguments and no network; its output goes nowhere. A job that runs
//! past its time is stopped by epoch interruption, and memory is capped per instance.

use std::io::{BufRead, Write};
use std::path::Path;
use std::time::{Duration, Instant};

mod jail;

use serde::Deserialize;
use serde_json::Value;
use wasmtime::component::{Component, Linker, ResourceTable};
use wasmtime::error::Context;
use wasmtime::{bail, format_err, Config, Engine, Error, Result, Store, StoreLimits, StoreLimitsBuilder, Trap, UpdateDeadline};
use wasmtime_wasi::{FsPerms, WasiCtx, WasiCtxView, WasiView};

/// How often the epoch advances, and so how often a running job's time is looked at.
const TICK: Duration = Duration::from_millis(10);
/// Memory one instance may grow to.
const MEMORY_LIMIT: usize = 512 << 20;

fn config() -> Config {
    let mut config = Config::new();
    config.wasm_component_model(true);
    config.epoch_interruption(true);
    config
}

/// The engine jobs run on: it uses what this computer's CPU has.
fn engine() -> Result<Engine> {
    Engine::new(&config())
}

/// The engine the snapshot is compiled with, ahead of time: for the same target, but only with CPU features every
/// computer the app runs on has, so the compiled file loads on any of them, not just on the build machine.
#[cfg(feature = "compiler")]
fn engine_for_compiling() -> Result<Engine> {
    let mut config = config();
    config.target(env!("CHECKER_TARGET"))?;
    if env!("CHECKER_TARGET").starts_with("x86_64") {
        // x86-64-v2: every 64-bit Intel or AMD CPU since about 2009, and what macOS 11 and Windows 11 need.
        for feature in ["has_sse3", "has_ssse3", "has_sse41", "has_sse42", "has_popcnt"] {
            // SAFETY: the features are checked against the CPU when the compiled file is loaded.
            unsafe {
                config.cranelift_flag_enable(feature);
            }
        }
    }
    Engine::new(&config)
}

struct Job {
    wasi: WasiCtx,
    table: ResourceTable,
    limits: StoreLimits,
}

impl WasiView for Job {
    fn ctx(&mut self) -> WasiCtxView<'_> {
        WasiCtxView { ctx: &mut self.wasi, table: &mut self.table }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    /// Given back with the answer, so an answer is never taken for another job's.
    id: u64,
    timeout_ms: u64,
    /// The job as JSON text, passed to Python as it is: `{"fn": ..., "args": [...]}`.
    job: String,
}

/// What a job may use: the one folder, read-only, as `/`. No sockets (every address is refused by default too), no
/// environment, no arguments, an empty stdin; stdout and stderr go nowhere.
fn job_context(lib_dir: &Path) -> Result<WasiCtx> {
    let mut wasi = WasiCtx::builder();
    wasi.preopened_dir(lib_dir, "/", FsPerms::ReadOnly)?;
    wasi.allow_tcp(false).allow_udp(false).allow_ip_name_lookup(false);
    Ok(wasi.build())
}

struct Checker {
    engine: Engine,
    pre: wasmtime::component::InstancePre<Job>,
    lib_dir: std::path::PathBuf,
}

impl Checker {
    fn load(cwasm: &Path, lib_dir: &Path) -> Result<Self> {
        let engine = engine()?;
        // SAFETY: the file is our own build's output, compiled by `compile` (the `compiler` build) with this engine's
        // settings.
        let component = unsafe { Component::deserialize_file(&engine, cwasm) }
            .with_context(|| format!("loading {}", cwasm.display()))?;
        let mut linker = Linker::<Job>::new(&engine);
        wasmtime_wasi::p2::add_to_linker_sync(&mut linker)?;
        let pre = linker.instantiate_pre(&component)?;
        Ok(Self { engine, pre, lib_dir: lib_dir.to_path_buf() })
    }

    /// Runs one job in a fresh instance; the answer to write back, as one line.
    fn run(&self, request: &Request) -> String {
        let answer = match self.run_in_fresh_instance(request) {
            Ok(text) => guest_answer(&text),
            Err(err) => failure(&err),
        };
        with_id(answer, request.id)
    }

    fn run_in_fresh_instance(&self, request: &Request) -> Result<String> {
        let job = Job {
            wasi: job_context(&self.lib_dir)?,
            table: ResourceTable::new(),
            limits: StoreLimitsBuilder::new().memory_size(MEMORY_LIMIT).build(),
        };
        let mut store = Store::new(&self.engine, job);
        store.limiter(|job| &mut job.limits);
        // Each tick, the job's time is looked at: past it, the instance stops with an interrupt.
        let deadline = Instant::now() + Duration::from_millis(request.timeout_ms);
        store.set_epoch_deadline(1);
        store.epoch_deadline_callback(move |_| {
            if Instant::now() >= deadline {
                Ok(UpdateDeadline::Interrupt)
            } else {
                Ok(UpdateDeadline::Continue(1))
            }
        });
        let instance = self.pre.instantiate(&mut store)?;
        let run = instance.get_typed_func::<(&str,), (String,)>(&mut store, "run")?;
        let (answer,) = run.call(&mut store, (request.job.as_str(),))?;
        Ok(answer)
    }
}

/// The longest answer that is read, in bytes: what a job checks itself, code it runs may have got round.
const MOST_ANSWER: usize = 1_000_000;

/// What the guest answered, read as JSON: code a job runs may have tampered with how it is written, so anything
/// but one JSON object is a failed job, and what is written back is always serialized here, on one line.
fn guest_answer(text: &str) -> Value {
    if text.len() > MOST_ANSWER {
        return serde_json::json!({ "failed": "crashed", "message": "the job's answer is too long" });
    }
    match serde_json::from_str::<Value>(text) {
        Ok(answer @ Value::Object(_)) => answer,
        _ => serde_json::json!({ "failed": "crashed", "message": "the job's answer couldn't be read" }),
    }
}

/// A job that didn't finish: out of time, or stopped by a trap (memory, stack, a bug).
fn failure(err: &Error) -> Value {
    let kind = match err.downcast_ref::<Trap>() {
        Some(Trap::Interrupt) => "timeout",
        _ => "crashed",
    };
    let message = format!("{err:#}");
    serde_json::json!({ "failed": kind, "message": message })
}

fn with_id(mut answer: Value, id: u64) -> String {
    if let Value::Object(fields) = &mut answer {
        fields.insert("id".to_string(), Value::from(id));
    }
    answer.to_string()
}

fn serve(cwasm: &Path, lib_dir: &Path) -> Result<()> {
    let checker = Checker::load(cwasm, lib_dir)?;
    let engine = checker.engine.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(TICK);
        engine.increment_epoch();
    });
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    writeln!(stdout, "{}", serde_json::json!({ "ready": true }))?;
    stdout.flush()?;
    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let answer = match serde_json::from_str::<Request>(&line) {
            Ok(request) => checker.run(&request),
            Err(err) => failure(&format_err!("bad request: {err}")).to_string(),
        };
        writeln!(stdout, "{answer}")?;
        stdout.flush()?;
    }
    Ok(())
}

#[cfg(feature = "compiler")]
fn compile(wasm: &Path, cwasm: &Path) -> Result<()> {
    let bytes = std::fs::read(wasm).with_context(|| format!("reading {}", wasm.display()))?;
    let compiled = engine_for_compiling()?.precompile_component(&bytes)?;
    std::fs::write(cwasm, compiled)?;
    Ok(())
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args.as_slice() {
        #[cfg(feature = "compiler")]
        ["compile", wasm, cwasm] => compile(Path::new(wasm), Path::new(cwasm)),
        ["serve", cwasm, lib_dir] => serve(Path::new(cwasm), Path::new(lib_dir)),
        ["jail", folder, program, rest @ ..] => jail::run(Path::new(folder), Path::new(program), rest),
        _ => bail!("usage: openmente-checker serve <checker.cwasm> <lib-dir> (and, built with the `compiler` feature, compile <checker.wasm> <checker.cwasm>; jail <folder> <program> [args...])"),
    }
}
