# Architecture

Technical map for coding agents. Read the section relevant to the change; operational rules are in the root and scoped `AGENTS.md` files; setup is in `README.md`.

## System shape

- **Frontend** (`src/`): SvelteKit static SPA (`ssr = false`), Svelte 5 runes, TypeScript strict. `+page.svelte` is the only application route; `+layout.svelte` and `+error.svelte` are scaffolding.
- **Backend** (`src-tauri/src/`): Tauri 2 + Rust, Windows-only. `lib.rs` handles startup, plugins, command registration, and window lifecycle. `commands/` is IPC by domain; `database/` is SQLite; `state/` holds window and system config; `util.rs`, `types.rs`, and `constants.rs` are shared.
- **IPC**: typed wrappers in `src/lib/features/*/api.ts` and `src/lib/services/{database,files}.ts` centralize `invoke` calls.
- **Network**: local-first. The CSP allows `http(s)` in `media-src` and `connect-src` so user-opened media, HLS segments, and remote links can load; loopback HTTP is used for network-stream relays and NAS byte ranges. Loopback URLs use random per-registration tokens, are released when playback moves on, and only accept requests from the app's own origin. Network-share credentials stay in backend state and are stripped from links shown in the UI. Phone sharing (`commands/phone_share.rs`) binds the chosen LAN IPv4 on an ephemeral port, serves only one unguessable token path for one supported media file, caps concurrent connections, and stops when its dialog closes. The update check is opt-in and backend-only (`commands/system.rs`). External app and browser launches are user actions.

## Data flow

```text
+page.svelte  (composition root: page/view state, refs, feature instances, wiring)
  ├─ feature modules (domain logic and state)
  │    ├─ services (files, database, storage, clipboard, init)
  │    └─ api wrappers → Tauri commands → Rust helpers / FFmpeg / Windows APIs
  └─ Shell.svelte and feature components (orchestration, props, callbacks)
```

- `+page.svelte` creates factories, owns page/view state and DOM refs, and wires callbacks and derived props. It is not a stateless shell.
- `features/media/media.svelte.ts` is a factory: it receives page-held state through callbacks instead of owning it.
- Commands generally return `Result<T, String>`. Long-running work emits `conversion-progress` and `edit-apply-progress`.
- Async loads use generation counters to discard stale results (`media.svelte.ts`, `folderWatcher.svelte.ts`). Follow that pattern for new async loaders.

## Where changes go

Frontend paths are relative to `src/lib/`; Rust paths are relative to `src-tauri/src/`.

- **Open, navigate, library:** `features/file-actions/*`, `features/navigation/*`, `features/library/*`, `commands/{file_ops,collections}.rs`.
- **Properties and clipboard:** `features/actions/propertiesActions.ts`, `features/dialogs/LibraryPropertiesDialog.svelte`, `features/dialogs/LibraryToolPanel.svelte` (folder health, duplicate fusion, collage), `features/library/libraryTools.ts`, `shared/fileMeta.ts`, `services/clipboard.ts`, `commands/{clipboard,external_apps,library_tools}.rs`.
- **Media loading and playback:** `features/media/media.svelte.ts`, `features/media/playback*`, `features/media/{queue,slideshow,sleepTimer,backgroundAudio}.svelte.ts`, `features/media/tracks.svelte.ts`, `features/media/{MediaBar,PlaybackControls}.svelte`, `components/NowPlayingPill.svelte`, `commands/{tracks,conversion}.rs`.
- **Playlists and queue files:** `features/playlists/*` (m3u/m3u8/pls parse and save), `features/media/queue.svelte.ts` (restore and persist), `commands/file_ops.rs` (atomic playlist writes).
- **Links, network, and NAS sources:** `features/network/*`, `commands/network.rs`, `shared/mediaKind.ts` URL classification, and the empty-state `other sources` action plus paste/navigation resolution. The dialog has a source-type picker and switches to the matching type when a scheme is typed or pasted; folder sources open `NetworkDialog`'s browser.
- **Optical discs:** `commands/optical.rs` (drive/media detection, CDDA streaming, DVD and Blu-ray title preparation), `commands/network.rs` (loopback CDDA source), `features/media/discApi.ts`, `features/network/NetworkDialog.svelte` (disc picker in the external-file dialog), `features/media/media.svelte.ts` (virtual `vyu-disc://` entries), and `features/file-actions/navigation.svelte.ts` (disc title lists).
- **Comic archives:** `features/viewer/comic.svelte.ts`, `features/viewer/ComicView.svelte`, `commands/comics.rs` (CBZ/CBR listing, page extraction, display-cache pages).
- **Viewer, zoom, PDF, PiP:** `features/viewer/*`, `services/imagePreload.ts`, `commands/display.rs`.
- **Editing, markup, export:** `features/editing/*`, `features/markup/*`, `commands/{editing,annotations}.rs`.
- **Share, convert, save-as:** `features/dialogs/Dialog.svelte`, `features/media/conversionPrefs.svelte.ts`, `commands/{conversion,external_apps}.rs`.
- **Repair and integrity:** `features/media/corruption.svelte.ts`, `commands/integrity.rs`.
- **Clips, cut, markers, timeline, chapters:** `features/media/clips.svelte.ts`, `features/media/CutPanel.svelte`, `features/markers/*`, `components/TimelineMarkers.svelte`, `features/media/timelinePreview.ts`, `commands/clips.rs`; embedded chapters come from `commands/tracks.rs` and are read-only. Cut keeps one region and reuses the clip FFmpeg segment helper.
- **Audio effects, EQ, visualizers, CD color:** `features/{effects,equalizer,visualizer}/*`, `features/media/cdColor.ts`.
- **Settings UI:** `features/dialogs/SettingsDialog.svelte`, `features/settings/*`, plus the store owned by the setting.
- **Menus, context actions, window controls:** `components/Shell.svelte`, `features/menus/*`, `features/actions/*`.
- **System, OS integration, diagnostics, danger:** `features/{system,debug,danger}/*`, `commands/{system,database}.rs`.
- **Windows media integration, tray, global hotkeys:** `commands/media_session.rs` (SMTC), `state/tray.rs` (tray lifecycle and localized menu), `features/media/mediaSession.svelte.ts` (playback bridge), `features/keybinds/globalShortcuts.svelte.ts` (OS shortcut registration), `features/system/tray.svelte.ts` (tray prefs and labels).
- **Persistence:** `services/storage.ts`, `services/database.ts`, `src-tauri/src/database/*`.
- **Thumbnails, display cache, cover art:** `commands/{thumbnail,display}.rs`, `services/thumbnailCache.svelte.ts`.
- **i18n:** `features/i18n/*`, `features/i18n/messages/<namespace>/<locale>.json`.
- **Keybinds and command palette:** `features/keybinds/*`, `shared/keybinds.ts`, `features/command-palette/*`; keybind labels and descriptions in `keybindDefinitions.ts` are i18n keys. The palette only shows actions listed in `paletteData.ts` `ACTION_META`.
- **Profiles and settings transfer:** `features/profiles/*`, `services/storage.ts`.
- **Theme, appearance, accessibility:** `features/{theme,accessibility}/*`, `features/menus/accessibility.svelte.ts`, `styles/*`.
- **Add/remove a media format:** `shared/constants.ts`, `src-tauri/src/constants.rs`, `shared/mediaKind.ts`, `commands/{thumbnail,display,conversion}.rs`, comic page handling in `commands/comics.rs`, and file associations in `src-tauri/tauri.conf.json` plus the matching default-apps list in `src-tauri/installer/hooks.nsh`. `.ts` opens in Vyu but is deliberately not associated, because it is also TypeScript.
- **App shell, dialogs, shared UI:** `components/*` (`components/RangeSlider.svelte` owns the shared horizontal slider geometry, presets, and keyboard/pointer behavior), `features/dialogs/*`, `shared/pageProps.ts`.
- **Slider click animation:** `services/sliderAnimation.ts` installs the delegated pointer behavior for native and custom sliders; `components/RangeSlider.svelte` handles its own glide. Slider transition styles live in `styles/components.css` and `styles/pip.css`.

### Rust command map

`file_ops` (stat, delete/trash, rename/copy, atomic writes, temp cleanup), `editing`/`clips`/`conversion` (FFmpeg output), `thumbnail`/`display` (caches and prepared media), `network` (SMB/FTP browsing, live-stream relay and recording, loopback byte-range server), `optical` (drives, audio-CD streaming, DVD/Blu-ray title preparation), `comics` (CBZ/CBR page listing and extraction plus Windows OCR for comic pages and standalone images), `tracks` (audio, subtitles, chapters), `external_apps` (share, open-in, properties), `phone_share` (QR LAN transfer), `system` (config, registry, window/PiP, tray settings, updates, uninstall/restart), `media_session` (SMTC), `database` (metadata, stats, vacuum, reset), `collections`, `clipboard`, `annotations` (PDF markup), `pdf_redaction` (page flattening), `library_tools` (folder health and duplicate-content scans), and `integrity` (repair).

## Ownership and layering

- Feature modules own domain logic and feature state. Services own shared infrastructure. Components render and wire UI.
- Feature modules may import `shared/`, `services/`, and other feature modules when ownership is clear; prefer an existing store or service over a new abstraction.
- State placement and module-boundary rules are in `src/AGENTS.md`.
- `shared/` holds cross-feature constants, types, and helpers. It does not own application state.

## Persistence and runtime data

**SQLite — primary per-file store.** `src-tauri/src/database/` + `services/database.ts`.

- Database lives under the app data directory. WAL mode, a single connection, and versioned migrations in the database module. DB commands run on a blocking worker (serialized through an async gate) so the UI thread never waits on SQLite. If initialization fails, database commands return a `DATABASE_UNAVAILABLE` error and the status banner is frontend-owned; `retry_database_init` retries without re-managing the connection.
- Stores per-file metadata: resume positions, timestamps, clips, cut markers, EQ, CD color, subtitle position, and last viewed. Measured loudness is cached per file in `audio_loudness` and invalidated by size and modification time.
- Migrations are additive; never edit an applied migration in place.

**localStorage — app settings and fallback.** `services/storage.ts`.

- App settings use the `vyu-*` namespace; system, window, power, and external-app settings use `vyu-system-*`.
- Legacy per-file fallback keys use `vyu-ts-`, `vyu-clips-`, `vyu-resume-`, `vyu-eq-`, and `vyu-cd-color-`, each suffixed by the file path.
- SQLite is primary after the one-time localStorage migration. Timestamps and clips use SQLite; localStorage is read only when the DB row is absent or the query fails. Resume points, EQ, and CD color are still dual-written when the user changes them.
- `vyu-queue` holds the restored up-next list; it is profile-scoped like other `vyu-*` settings.

**Profiles.** Live `vyu-*` keys are the active profile; inactive profiles are snapshots in a versioned registry. Switching captures the live keys, applies the target snapshot, and reloads the webview. Device/window keys, custom export apps (executable paths), and per-file SQLite metadata stay shared; library and accessibility settings can be scoped per profile.

**Other runtime paths.**

- Edit backups live under the app data directory (opt-in via File Backups).
- Window state is stored in the app config directory.
- System config (`system.json` in the app config directory) holds GPU, single instance, launch, cache, and tray settings. It is read before the webview exists. `closeToTray` requires `showTrayIcon`; sanitization enforces that pairing.
- Thumbnail, display, and cover-art caches live under the app cache directory. Thumbnail and display caches are bounded; the thumbnail cache is capped at 2 GB. Extracted comic pages and their OCR text boxes are display-cache files, so cache clearing and eviction treat them like other prepared media.
- Temp files live under the system temp directory.
- Filesystem and asset-protocol scopes are limited to the user-profile roots in `capabilities/default.json` and `tauri.conf.json`; `allow_media_path` extends both scopes at runtime for stored, recent, CLI, and other user-opened paths that do not arrive through the dialog or drag-drop APIs.
- Launch at login (installed builds only) and the Explorer context menu are registry-backed.

## Media and caches

- Keep mirrored extension lists in sync between `src/lib/shared/constants.ts` and `src-tauri/src/constants.rs`: `IMAGE_EXTS` ↔ `IMAGE_EXTS_RUST` (except `svg`, frontend-only), plus `VIDEO_EXTS`, `AUDIO_EXTS`, `DOCUMENT_EXTS`, `COMIC_EXTS`, `BROWSER_UNSUPPORTED_IMAGE_EXTS`, `BROWSER_UNSUPPORTED_VIDEO_EXTS`, `PLAYBACK_TRANSCODE_VIDEO_EXTS`, `PLAYBACK_TRANSCODE_AUDIO_EXTS`, and `REMUX_VIDEO_EXTS`. Rust-only lists need no TypeScript mirror: `FFMPEG_IMAGE_EXTS_RUST`, `RAW_IMAGE_EXTS_RUST`, and `COMIC_PAGE_EXTS_RUST`.
- Local playback prepares a display rendition when WebView2 cannot decode the source. TS/M2TS are remuxed; AVI/WMV/MPEG/MPG video is transcoded to cached H.264/AAC MP4 with `yadif=deint=interlaced` so interlaced sources are smoothed while progressive frames pass through, and WMA audio to cached AAC M4A. Prepared renditions live in the display cache and are reused until the source changes. Prepared images and renditions are written to a unique temp file and renamed into place so concurrent readers never see a partial file.
- Thumbnail requests go through `services/thumbnailCache.svelte.ts`, the single two-lane (fast image/audio vs. slow video/RAW/comic/PDF) viewport-priority queue/cache. Do not bypass it from the library or thumbnail bar. Only cells near the viewport request thumbnails; the plain grid virtualizes rows (requesting visible cells at high priority before lookahead rows) and the fixed-size views use `content-visibility` so offscreen cells are not laid out or painted. The backend streams each thumbnail over a Tauri `Channel` (`stream_thumbnails`) as soon as it completes, serves cached `.jpg` filenames via the off-UI-thread `vyuthumb` URI protocol with `Cache-Control: immutable` (avoiding base64 IPC and WebView2 UI-thread contention), reuses larger cached library thumbnails for smaller thumbnail-bar sizes, and caches permanent no-thumbnail outcomes in memory. Generation runs on separate bounded `BELOW_NORMAL` priority worker pools (images/audio/RAW vs. videos/comics/FFmpeg) using Windows WIC (`IWICImagingFactory`), Windows Shell (`IShellItemImageFactory` / Media Foundation), pure-Rust ID3/FLAC/MP4 cover and RAW preview extractors, and a low-priority keyframe-only FFmpeg fallback. A backend "no thumbnail" result is terminal, so unsupported, coverless-audio, and undecodable files show a static placeholder instead of retrying. SVG previews use the asset URL directly. Password-protected PDFs show a lock placeholder; their rendered preview is kept in memory only while the viewer is open and is deleted from the cache on close.
- Prepared audio tracks, extracted WebVTT/ASS, and bitmap subtitle PNG cues use the display cache; active audio-track variants and bitmap cue images are pinned so playback is not interrupted. Thumbnail and display caches evict best-effort at their soft limits.
- Audio-track switching remuxes a cached single-audio rendition because WebView2 cannot reliably select embedded audio tracks. Embedded text subtitles are parsed to a typed cue document; ASS/SSA fonts, colours and outlines are preserved. PGS/VobSub/DVD bitmap subtitles are decoded to cached transparent PNG cues and drawn over the video; OCR is not implemented. Text subtitles can be burned into MP4/MKV/WebM exports from the Save As panel; the active text document exposes its on-disk subtitle file (cached for embedded tracks) for FFmpeg's `subtitles` filter, and bitmap cues are not burnable.
- FFmpeg is pinned and SHA-256-verified. It is resolved at startup from app resources; the PATH fallback is debug-only, so release builds report FFmpeg as unavailable when the bundled binaries are missing. Use `util::ffmpeg_command`/`ffprobe_command` rather than hardcoded paths. `src-tauri/resources/` is generated. Releases are published with `scripts/release.ps1` (`pnpm release <version>`): it builds the NSIS installer through `scripts/build-release.ps1`, which strips local paths from the binaries, then syncs `release/` and the license files to `vyumedia/vyu` and publishes the installer there as `Vyu-Setup.exe`. Keep that asset name, because the website and README link to it. Installers ship `src-tauri/legal/`; update `THIRD_PARTY_NOTICES.txt` there when a bundled dependency, font, or the FFmpeg build changes, and the FFmpeg source pin in `release.ps1` with it.
- RAW photos open through `commands/raw_image.rs`: the largest embedded JPEG when it is big enough, then a full WIC decode, then FFmpeg, with the camera orientation applied. Viewing, copying, OCR and conversion share it.
- Optical discs are handled by `commands/optical.rs`. Drives are found with `GetLogicalDrives`, `GetDriveTypeW`, the volume label, and the CD table of contents. Audio CD tracks are read as raw CDDA sectors with `IOCTL_CDROM_RAW_READ` and served as a virtual WAV by the loopback HTTP server, so they start and seek without ripping. DVD-Video titles (VOB title sets) are stitched with FFmpeg into a browser-playable MP4 cached in the display cache; Blu-ray titles (MPLS playlists, with a stream fallback) use the session temp disc folder because stream copies can exceed the display-cache bound. Cache names are keyed by volume serial plus source sizes and modification times. `vob` is a normal transcoded video extension. Disc entries become stable `vyu-disc://<drive>/<kind>/<id>.<ext>` virtual paths and are marked remote, so the existing player, queue, resume, and media session work while destructive file actions stay disabled. Commercial CSS/AACS encryption is not decrypted; those titles fail with a clear playback error. DVD titles are grouped per VTS set, so several PGCs in one set are concatenated into one title. Blu-ray playlists ignore in/out points when clips are stitched, so seamless-branching discs may include extra material.
- Concurrency is bounded by semaphores with separate image, video/RAW/FFmpeg, audio, and preview lanes. Preview frames skip the library thumbnail queue.
- Stat-based sorting uses one `batch_stat` IPC call; do not add per-file stat loops. Library reactive stats must remain proxy-friendly (`$state<Record>` rather than `Map`).

## Playback, viewer, and window

- `pdfjs-dist` is dynamically imported only when a PDF opens. CBZ/CBR are not PDFs and never enter the PDF store or PDF mutation paths.
- Comic archives are listed in natural filename order and their pages are extracted lazily into the display cache as bounded JPEGs. Extraction is read-only, skips non-image entries, rejects oversized archives, and reuses the display-cache eviction and clear paths. `features/viewer/comic.svelte.ts` owns page state and generation guards; `ComicView.svelte` reuses the PDF viewer's page-flow and index panel styling, with fit-page default, fit-width toggle, zoom, single-page mode, rotation, bookmarks, night mode, auto-scroll, page thumbnails, and the PDF page keybinds. Markup on a comic page is flattened to a PNG export because the archive itself is never mutated. Comic search runs Windows.Media.Ocr per page and caches normalized word boxes as `.ocr.json` display-cache files; the find bar scans pages on first use, streams matches while indexing, and reuses those boxes for highlights after zoom and rotation.
- Images and paused video frames expose OCR text through `features/viewer/OcrTextLayer.svelte`: normalized word boxes become an invisible native-selection layer, and selecting text shows the same copy pill as PDFs. `commands/comics.rs` recognizes standalone images with Windows.Media.Ocr, while video frames are extracted through FFmpeg first. Image OCR starts after the image settles; video OCR runs on pause, seek, and load and clears during playback.
- PDF view state lives in `features/viewer/pdf.svelte.ts`: pages render through layout rows so single and dual page views share one scroll/current-page model. Page proxies are fetched as pages approach the viewport, and scroll position updates are batched to one animation frame. Long page jumps animate with page fetches suppressed until the destination is reached. Outline entries, internal link rectangles, and AcroForm widgets come from the PDF.js document, not the DOM. Form values are saved with `saveDocument` through `write_pdf_atomic`; encrypted PDFs stay read-only for writes. Page rotation is always the page's own `/Rotate` plus the viewer rotation; markup export receives the viewer rotation separately. Redaction replaces affected pages with flattened images and prunes their streams, annotations, and form widgets while leaving forms on untouched pages. Night reading is a canvas filter and persists under `vyu-pdf-night`. PDF reading position reuses the per-file resume slot to store a page number, restores it with a toast, and marks that page in the Index. Page bookmarks use the per-file `pdf_bookmarks` JSON column, storing page, color, and title. Read aloud uses WebView2 speech synthesis on extracted page text.
- HLS uses lazy `hls.js` with workers disabled; WebView2 has no native HLS, and the CSP has no `worker-src blob:`.
- HDR video presentation is capped per element with CSS `dynamic-range-limit` on the `<video>` (`vyu-hdr-limit`: `no-limit`, `constrained`, or `standard`). It is a presentation ceiling, not a force switch: WebView2, Windows HDR mode, and the display decide whether HDR is used, and transforms, filters, or missing hardware acceleration can force a tone-mapped SDR composite.
- Output device selection lives in `features/media/audioOutput.svelte.ts`. Local media routed through Web Audio follows the `AudioContext` sink; remote and background elements use `HTMLMediaElement.setSinkId`. The chosen endpoint is a shared device setting (`vyu-system-audio-output`), not profile-scoped. Chromium exposes only the default output until one microphone grant is given, so the full list is loaded explicitly from Settings and no prompt runs at launch.
- ReplayGain and loudness normalization run inside the equalizer graph. `commands/tracks.rs` reads `REPLAYGAIN_TRACK_*` tags and, when normalized, measures untagged audio once with FFmpeg and caches the result in SQLite. Gain is peak-clamped and applies to local audio only; video, remote, and background audio are unchanged. Audio delay is a positive-only `DelayNode` (0–2000 ms) because WebView2 cannot delay video rendering.
- Gapless playback is not implemented. File switches intentionally clear `fileSrc`, unmount the media element, and release the audio graph in `features/media/media.svelte.ts`; true gapless needs a second preloaded element and an in-place track advance.
- Remote `http(s)` media plays in-stream and is not persisted: no recents, resume, markers, clips, or track inspection.
- Network sources use `commands/network.rs`. SMB addresses map to Windows UNC paths, so images, PDFs, comics, video, and audio reuse the local pipeline (thumbnails, resume, folder order); their bytes are served by a loopback HTTP server with byte ranges because the webview asset scope does not cover UNC shares. FTP files are served by the same loopback server, which fetches byte ranges from the FTP server. RTSP/RTMP/UDP/RTP streams are relayed by the bundled FFmpeg into a temporary HLS playlist under the temp directory and served from the loopback server; the relay is killed when the file changes, the viewer closes, or the app exits. While a live stream plays, a user-started record toggle copies it to a chosen MKV/MP4 with FFmpeg; one recording runs at a time, and it stops on file change, user stop, stream shutdown, or app exit. FTP/stream playback is therefore remote (`isRemote`), not persisted, and has no track inspection. FTP is plain `ftp://` only; FTPS/SFTP return an unsupported error. SMB browsing supports `smb://user:password@server/share` and uses `WNetAddConnection2W` with `CONNECT_TEMPORARY`. The loopback server binds `127.0.0.1` on a random port, uses per-source tokens, sends CORS headers, and is the only reason `img-src` allows `http://127.0.0.1:*`.
- The up-next queue stores absolute paths and is restored from `vyu-queue` on launch; every mutation rewrites the stored list.
- `.m3u`/`.m3u8`/`.pls` files open into the queue: relative entries resolve against the playlist folder, unsupported and remote entries are ignored, and opening replaces Up Next. Saved playlists contain absolute paths and reuse `write_file_atomic`.
- Global marker clears update the database and the in-memory timestamp/clip/cut stores.
- Chapter navigation reads the per-file `get_media_chapters` result; chapter position is not persisted. Frame stepping uses the probed `r_frame_rate` from the track catalog, so 23.976/25/29.97/59.94 fps files advance by one real frame. Frame copy reuses one canvas snapshot; its toast can write that PNG through `write_file_atomic` or open a temp copy in the viewer.
- Subtitle appearance and saved custom text colors are global `vyu-subtitle-style`/`vyu-subtitle-custom-colors` settings; the dragged subtitle offset, delay, and the last selected subtitle and audio tracks are per-file metadata. A preferred audio or subtitle language in playback settings is used when a file has several tracks and the file has no saved selection. Photo EXIF (camera, lens, ISO, aperture, shutter, focal length, date taken, GPS) is read locally for image files; audio and video tags (title, artist, album, year, genre, track) are read locally through ffprobe; PDF document metadata comes from pdf.js; and ComicInfo.xml is read from comic archives. The properties File/Metadata pages show ten rows each for every file type, and SMTC uses the audio tags.
- SMTC is the single path for Windows media keys and the Windows 11 taskbar/quick-settings media flyout. Do not also register media keys with `RegisterHotKey` or the global-shortcut plugin. The session runs on a dedicated MTA thread, ignores stale generation updates, and follows background audio when the library is open.
- The tray menu is native; labels are pushed from the frontend so no user-facing English is hardcoded. Close-to-tray lives in the frontend close handler because the existing confirm/cleanup/`destroy()` flow is there; tray Quit emits `system:quit-requested` through that same path.
- Global hotkeys are user-bound in the `system` keybind context, registered through `tauri-plugin-global-shortcut`, and require a modifier. They share the same transport dispatcher as SMTC and the tray.
- Window state is not written while PiP is active; mini geometry must not replace normal bounds.
- WebView2's browser UI is disabled at window setup (`state/window.rs::disable_browser_ui`): no native context menu, browser accelerators (print, reload, find, save, view source, devtools, zoom), or general form autofill. App context menus and keybinds still receive the DOM events; devtools and printing remain available only through explicit app commands.
- `--safe-mode` forces GPU acceleration on for recovery from a bad disabled-GPU startup.
- Keybind conflicts are scoped to viewer/library/PDF. Escape, Backspace, and plain Delete are reserved (close/clear binding).
- The keep-awake monitor uses a dedicated thread because `SetThreadExecutionState` is per-thread.
- `vacuum_database` runs in `spawn_blocking` because `VACUUM` rewrites the database.
- Diagnostics omit the current media path unless the user explicitly copies file metadata.
- Danger Zone and factory reset clear Vyu data, caches, backups, and installation files; they never delete user media.

## Files and lifecycle

- `watchImmediate()` is debounced in `services/files.ts::watchFolderChanges`. The viewer watches the open file's folder and the library watches the visible folder or collection; a change rescans, re-sorts, and keeps the current file if present. Watcher startup noise is not treated as a user change, and app-initiated writes still call the explicit rescan paths.
- `allow_media_path` returns whether it granted a directory recursively. The frontend shares pending requests and caches successful grants. A single-file grant covers only that file. Folder rescans compare Windows paths without regard to case or slash direction.
- On external change: rescan, re-sort, keep the current file if present, otherwise load the nearest remaining file or close the viewer.
- `displayFile` uses a load generation counter; `onBeforeSwitch` saves the current position, and `onReset` resets zoom, editing, and markup for the next file.
- In-app moves migrate the file's metadata to the new path; bulk moves do the same without reopening the file.
- Cross-volume renames fall back to copy+delete on `ERROR_NOT_SAME_DEVICE` (error 17).
- Temp files and directories must use unique per-operation paths; clean them up after failures where practical. Conversions write through `util::write_staged`, so a failure never replaces an existing file.
- A file copied in Explorer is loaded from its original path (native `CF_HDROP` lookup). Only clipboard blobs with no filesystem path — browser images, screenshots, copied audio/video bits — are written to `%TEMP%\Vyu-temp`, which is cleared on the next launch. The media picker uses the non-blocking multi-select `pick_media_file` command; the first selected file opens and the rest are enqueued, and the shell dialog COM/folder view is prewarmed at startup because the first native picker otherwise pays a one-time process initialization cost.
