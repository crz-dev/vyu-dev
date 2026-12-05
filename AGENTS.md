# Vyu — Agent Instructions

Windows-only local media viewer: Tauri 2 + Rust backend, Svelte 5 runes + strict TypeScript frontend, pnpm. Local-first: no telemetry or accounts. Network access is limited to user-opened media links, phone sharing on the local network, and an opt-in update check. Frontend paths are relative to `src/lib/`; Rust paths to `src-tauri/src/` unless prefixed.

## Before editing

- Read the relevant `ARCHITECTURE.md` section. Grep its headings first; do not read the whole file.
- Find the existing owner, read its implementation, and trace callers. Changes often cross `+page.svelte` → feature module → service → Tauri command.
- Prefer the smallest change that follows existing patterns. Do not refactor, rename, or reformat unrelated code.
- Use `grep`/`glob` before `read`; read only relevant ranges and do not re-read unchanged files. Delegate broad searches to the `explore` subagent.
- Code is authoritative; if a change makes documentation wrong, update the relevant section.

## Verify

- First setup: `pnpm install` (see `README.md`)
- Svelte/TS changes: `pnpm check`
- Messages or `t()` calls: `pnpm check:i18n`
- Rust changes: `cargo check --manifest-path src-tauri/Cargo.toml`; use `cargo test --manifest-path src-tauri/Cargo.toml` for testable logic
- Imports, build config, or bundle: `pnpm build`
- UI preview without Tauri IPC: `pnpm dev`
- Manual UI/runtime: `pnpm tauri dev` (uses real app data; back up before destructive tests)
- Release/package verification only: `pnpm tauri build`
- Format changed files: `pnpm prettier --check <paths>`
- FFmpeg missing or corrupt: `pnpm ffmpeg:ensure`

Use the narrowest check that can catch the problem. Do not run `pnpm build` or `pnpm tauri build` for routine edits. Tests live beside the code in `util.rs`, `types.rs`, `state/`, and command modules; no frontend test runner exists. For UI-only fixes, state the manual reproduction. `pnpm format` writes the whole repo; avoid it. `cargo fmt --check` is not clean. Report commands run and important checks skipped.

## Cross-cutting rules

- User-facing text uses `locale.t()` / `locale.tp()`; add each key to `en.json` and every locale in the same change. Never hardcode English or use English sentences as keys.
- When adding or removing a media extension, update both `src/lib/shared/constants.ts` and `src-tauri/src/constants.rs`. The mirrored lists and the `svg` exception are documented in `ARCHITECTURE.md`.
- Add a dependency or abstraction only when existing code cannot solve the problem.
- Log failures once at the handling boundary; do not log expected control flow or successes.
- If a behavior has multiple entry points (menu, keybind, context menu, settings), update all applicable surfaces or state why not.
- Keep the single-page model. Add a route only when no existing view, menu, or dialog path fits.

## State, persistence, and platform details

- State placement, Svelte conventions, IPC wrappers, and styling: `src/AGENTS.md`.
- Translation keys and rules: `src/lib/features/i18n/AGENTS.md`.
- Settings, SQLite metadata, migrations, and dual-write paths: `src/lib/services/AGENTS.md`.
- Rust commands, constants, tests, and phone sharing: `src-tauri/AGENTS.md`.

## Data safety

- Never use real user media as a test fixture. Use synthetic files or copies under `%TEMP%`.
- `pnpm tauri dev` uses the real app data under `%APPDATA%` and `%LOCALAPPDATA%`. Back up `%APPDATA%/com.vyu.desktop` and `%LOCALAPPDATA%/com.vyu.desktop` before testing Danger Zone, factory reset, cache clearing, uninstall, or backup deletion.
- Prefer `trash_file` (recycle bin) for user media. Use permanent deletion only when explicitly requested.
- Danger Zone and factory reset clear Vyu data, caches, backups, and installation files; they never delete user media.
- Do not edit generated output: `.svelte-kit/`, `build/`, `src-tauri/target/`, `src-tauri/gen/`, `src-tauri/resources/*.exe`.
- Treat uncommitted changes as user work; never discard them.

## Finishing

- Review `git diff` (including untracked files) for unrelated edits, generated output, and formatting noise.
- Run the checks for every changed layer; do not claim tests that do not exist.
- Report what changed, validation results, and skipped checks. Separate verified behavior from assumptions or unverified risks.
- If ownership, persistence, or an invariant changed, update the relevant section of `ARCHITECTURE.md` instead of appending new prose.
- Keep the final response concise: change summary, notable implementation choices, validation, and remaining limitations.
