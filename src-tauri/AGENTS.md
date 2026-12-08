# Rust / Tauri — Agent Instructions

- New Tauri command: implement in `src-tauri/src/commands/<domain>.rs`, register it in `lib.rs`, expose it through a typed frontend wrapper, and add any required plugin permission to `src-tauri/capabilities/default.json`.
- Find the existing command domain and helpers before adding a file. `commands/` is IPC by domain; `database/` is SQLite; `state/` holds window and system config; `util.rs`, `types.rs`, and `constants.rs` are shared.
- Commands generally return `Result<T, String>`. Long-running work emits progress events.
- Tests live beside the code in `util.rs`, `types.rs`, `state/`, and command modules. Add focused Rust tests for testable fixes.
- Verify Rust with `cargo check --manifest-path src-tauri/Cargo.toml`; use `cargo test --manifest-path src-tauri/Cargo.toml` for logic changes. `cargo fmt --check` is not clean.
- Keep mirrored media extension lists in sync between `src/lib/shared/constants.ts` and `src-tauri/src/constants.rs`. The lists and the `svg` exception are in `ARCHITECTURE.md` → Media and caches.
- Use `util::ffmpeg_command` / `ffprobe_command`, not hardcoded paths. `src-tauri/resources/` is generated.
- Database migrations are additive; never edit an applied migration.
- `commands/phone_share.rs` serves one supported image, video, audio, or PDF file over LAN. Keep it on an ephemeral port, serve only the token path, restrict peers to private addresses, keep the extension allowlist, and stop it when the QR dialog closes. Do not add accounts, telemetry, or background network calls; keep the local-first CSP boundary.
- Do not edit generated output under `src-tauri/target/`, `src-tauri/gen/`, or `src-tauri/resources/*.exe`.
