# i18n — Agent Instructions

- User-facing text uses `locale.t()` or `locale.tp()`; never hardcode English.
- Keys live in `messages/<namespace>/<locale>.json`. The folder is the namespace prefix; the JSON key is appended to it.
- Add every new key to `en.json` and every locale in the same change.
- Use `component.element` keys such as `media.play`, not English sentences. Keep placeholders byte-identical across locales. Keep JSON keys sorted.
- Translate only user-facing strings: not logs, `console.*`, Rust errors, CSS, class names, `data-*` values, IDs, storage keys, or media format identifiers.
- If a label is stored in a module-level constant, store the key and call `t()` at render time.
- Use `tp()` for counts; it receives `{count}` automatically.
- Run `pnpm check:i18n` after changing messages or `t()` calls.
- See `README.md` for the API, fallback behavior, and fonts.
