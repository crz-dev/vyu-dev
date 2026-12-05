# Frontend — Agent Instructions

Applies to `src/lib/` and `src/routes/`. `+page.svelte` is the composition root.

## Svelte

- Svelte 5 runes only: `$state`, `$derived`, `$effect`. Use `let` for `$state`; no legacy `let`/`$:` reactivity.
- Derive values with `$derived`; reserve `$effect` for side effects.
- Keep the single-page model. Add a route only when no existing view, menu, or dialog path fits.

## State and ownership

- Shared/application state → singleton feature export (`export const x = createX()`).
- Feature-local state → the owning feature module; use a factory when multiple instances are needed.
- Page/view state, dialog flags, and page-level DOM refs → `src/routes/+page.svelte`. Do not migrate them unless they become shared or domain-owned.
- Component-local presentation state and DOM refs → the component that renders or binds them.
- Leaf components receive props and callbacks. Orchestration components (`Shell.svelte`, `Dialog.svelte`, `SettingsDialog.svelte`) may import feature stores directly.
- `+page.svelte` imports features; features never import `+page.svelte`. Circular imports indicate a boundary problem.
- Create a module only when no existing owner fits, the responsibility is distinct, and extending the current module would reduce cohesion.

## IPC and styling

- Frontend IPC goes through the owning wrapper (`features/*/api.ts`, `services/database.ts`, `services/files.ts`). Components never call `invoke()` directly.
- Most styling is global CSS in `src/lib/styles/`; use existing CSS variables and `data-theme`/`data-*` attributes. Use component-scoped styles only for self-contained components. Reusable UI components live in `src/lib/components/`, not `shared/`.
- Keep the main toolbar's icon set and visual design unchanged unless explicitly requested.

## Other

- Keep `pdfjs-dist` and `hls.js` as lazy imports. Do not add startup imports for them.
- User-facing text uses `locale.t()` / `locale.tp()`; see `lib/features/i18n/AGENTS.md`.
- Use `grep`/`glob` before `read`; read only relevant ranges and do not re-read unchanged files.
