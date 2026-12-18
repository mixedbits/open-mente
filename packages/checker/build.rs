// The target the checker is built for, so `compile` can compile for it without the build machine's CPU features.
fn main() {
    println!("cargo:rustc-env=CHECKER_TARGET={}", std::env::var("TARGET").unwrap());
}
