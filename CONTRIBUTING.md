# Contributing to SlimDock

Thank you for your interest in contributing to **SlimDock**!

## Prerequisites

- **OS**: Windows 10 (build `19041`+) or Windows 11 (64-bit) with WSL2 enabled
- **Node.js**: `20+` and **pnpm**
- **Rust**: Stable toolchain via [rustup](https://rustup.rs/) (`cargo`, `rustc`)
- **Build Tools**: Microsoft Visual Studio C++ Build Tools (for MSVC linking)

## Development Setup

```powershell
# Clone and install dependencies
git clone https://github.com/maiductuan/SlimDock.git
cd SlimDock
pnpm install

# Launch in development mode (Vite HMR + Tauri backend)
pnpm tauri dev
```

## Verification Before Submitting a PR

Please make sure both checks pass with zero errors or warnings:

```powershell
# 1. Frontend TypeScript check & Vite build
pnpm build

# 2. Rust unit tests (offline/headless safe)
cargo test --manifest-path src-tauri\Cargo.toml -- --skip live_named_pipe
```

If you have an active Ubuntu WSL2 distribution running Docker, you can also run the live Named Pipe proxy smoke test:

```powershell
cargo test --manifest-path src-tauri\Cargo.toml live_named_pipe_proxy_smoke_test_readonly -- --nocapture
```

## Pull Request Guidelines

- Keep PRs focused and small; explain the **why** as well as the **what**.
- Avoid introducing `CREATE_NO_WINDOW` regressions on Windows subprocesses (`std::process::Command` / `tokio::process::Command`).
- Never use `setx` to mutate Windows `PATH`; keep `winreg` `REG_EXPAND_SZ` safety intact.
- Preserve backward compatibility when adding fields to `AppConfig` (`#[serde(default)]`).

## Licensing Agreement

SlimDock is licensed under **GNU AGPL-3.0 (`AGPL-3.0-only`)**. By submitting a contribution, you agree that your contributions will be licensed under the same GNU Affero General Public License v3.0.
