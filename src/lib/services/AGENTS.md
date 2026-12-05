# Services — Agent Instructions

- App settings → `services/storage.ts`. Per-file metadata → `services/database.ts` + `src-tauri/src/database/*`.
- Per-file metadata is SQLite-backed. Add new fields with a migration, never as a new localStorage key.
- Migrations are additive; never edit an applied migration.
- Preserve the existing localStorage fallback and dual-write for resume points, EQ, and CD color. SQLite is primary after the one-time migration; read localStorage only when the DB row is absent or the query fails.
- Live `vyu-*` keys are the active profile; inactive profiles are versioned snapshots. Switching captures the live keys, applies the target snapshot, and reloads the webview. Device/window keys and per-file SQLite metadata stay shared.
- Thumbnail requests go through `services/thumbnailCache.svelte.ts`; do not bypass its queue or cache.
- Runtime paths and cache ownership are in `ARCHITECTURE.md` → Persistence and runtime data.
