use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=relay-agent/Cargo.toml");
    println!("cargo:rerun-if-changed=relay-agent/src/main.rs");

    build_relay_agent();
    tauri_build::build();
}

fn find_rust_lld() -> Option<PathBuf> {
    let rustc = env::var("RUSTC").unwrap_or_else(|_| "rustc".to_string());
    let host = env::var("HOST").ok().or_else(|| {
        let out = Command::new(&rustc).arg("-vV").output().ok()?;
        let s = String::from_utf8_lossy(&out.stdout);
        s.lines()
            .find_map(|l| l.strip_prefix("host:").map(|h| h.trim().to_string()))
    })?;
    let sysroot_out = Command::new(&rustc)
        .args(["--print", "sysroot"])
        .output()
        .ok()?;
    if !sysroot_out.status.success() {
        return None;
    }
    let sysroot = PathBuf::from(String::from_utf8_lossy(&sysroot_out.stdout).trim());
    let bin_name = if cfg!(windows) {
        "rust-lld.exe"
    } else {
        "rust-lld"
    };
    let candidate = sysroot
        .join("lib")
        .join("rustlib")
        .join(host)
        .join("bin")
        .join(bin_name);
    if candidate.exists() {
        Some(candidate)
    } else {
        None
    }
}

fn build_relay_agent() {
    let Ok(out_dir) = env::var("OUT_DIR") else {
        return;
    };
    let out_bin = PathBuf::from(out_dir).join("slimdock-relay");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        let _ = fs::write(&out_bin, []);
        return;
    }

    let cargo = env::var("CARGO").unwrap_or_else(|_| "cargo".to_string());
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
    let relay_manifest = manifest_dir.join("relay-agent").join("Cargo.toml");
    let relay_target_dir = manifest_dir.join("relay-agent").join("target");

    let mut cmd = Command::new(cargo);
    cmd.args([
        "build",
        "--manifest-path",
        &relay_manifest.to_string_lossy(),
        "--target",
        "x86_64-unknown-linux-musl",
        "--release",
        "--target-dir",
        &relay_target_dir.to_string_lossy(),
    ])
    .env_remove("RUSTFLAGS")
    .env_remove("CARGO_ENCODED_RUSTFLAGS")
    .env_remove("CARGO_BUILD_TARGET");

    if let Some(lld) = find_rust_lld() {
        cmd.env("CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER", lld);
    }

    let status = cmd.status();

    let built_bin = relay_target_dir
        .join("x86_64-unknown-linux-musl")
        .join("release")
        .join("slimdock-relay");

    match status {
        Ok(s) if s.success() && built_bin.exists() => {
            if let Err(e) = fs::copy(&built_bin, &out_bin) {
                println!(
                    "cargo:warning=Failed to copy slimdock-relay to OUT_DIR ({e}); Windows proxy will fall back to socat/dial-stdio"
                );
                let _ = fs::write(&out_bin, []);
            }
        }
        _ => {
            println!(
                "cargo:warning=slimdock-relay (x86_64-unknown-linux-musl) was not built; Windows proxy will fall back to socat/dial-stdio"
            );
            let _ = fs::write(&out_bin, []);
        }
    }
}
