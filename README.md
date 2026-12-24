<div align="center">

# View YOUR universe (Vyu)

**A media viewer actually built for this decade. And for you.**

![Platform: Windows](https://img.shields.io/badge/Platform-Windows-0078d4)
![License: MIT](https://img.shields.io/badge/License-MIT-blueviolet)

[**Download**](https://github.com/vyumedia/vyu/releases/latest) · [Website](https://vyu.bycrz.dev)

</div>

---

This is where Vyu is developed. Installers are published at [vyumedia/vyu](https://github.com/vyumedia/vyu).

Vyu is a free, fast Windows media viewer for all common media types: images, video, audio, and PDFs. It is meant to replace the usual mix: Windows Photos for images, VLC or mpv for video and audio, and a separate PDF reader. One app, one interface.

It covers the everyday playback workflow of VLC and mpv: broad format support, audio tracks and subtitles, speed control, loops, queues, and an equalizer. Around that it adds a library, an editor, and Windows integrations beyond playback. There are no accounts, no telemetry, and no extensions. Local playback and editing work offline; remote media, phone sharing on your local network, and the optional update check are the only features that use the network. Phone sharing serves one file to your phone over your LAN and stops when the dialog closes.

## Supported formats

| Type      | Formats                                                                                                                           |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Images    | JPG/JPEG/JFIF, PNG, GIF, WebP, BMP, ICO, SVG, AVIF, TIFF/TIF, PSD, JXL, HEIC/HEIF, TGA, DDS, EXR, HDR, QOI, JP2, PCX, PPM/PGM/PBM |
| RAW       | DNG, CR2, CR3, NEF, NRW, ARW, SRF, SR2, RAF, RW2, ORF, PEF, 3FR, FFF, KDC, X3F                                                    |
| Video     | MP4, WebM, MKV, AVI, MOV, WMV, MPEG/MPG, M4V, TS, M2TS, MTS, VOB, FLV, 3GP, OGV, MXF, RM/RMVB, ASF, DivX                          |
| Audio     | MP3, WAV, FLAC, OGG, AAC, WMA, M4A, M4B, Opus, AIFF/AIF, ALAC, OGA, APE, WV, AC3, DTS, AMR, CAF, AU, MPC, TTA, DSF                |
| Documents | PDF                                                                                                                               |
| Comics    | CBZ, CBR                                                                                                                          |
| Subtitles | Embedded text and PGS/VobSub/DVD bitmap tracks, external SRT/WebVTT/ASS/SUP/IDX                                                   |
| Streams   | HTTP(S) media links, HLS, RTSP, RTMP, UDP/RTP, FTP, SMB                                                                           |
| Discs     | Audio CD, DVD-Video (VOB), Blu-ray (unencrypted)                                                                                  |

Remote streams play in-stream; recents, resume, markers, cut, clips, and track inspection are local-file features. SMB media reuses the local pipeline (folder order, thumbnails, resume); FTP files stream through a loopback byte-range server, and live streams are relayed through FFmpeg.

## What it does

- **Images:** zoom, pan, rotate, crop, color adjustments, markup, conversion, and wallpaper output.
- **Video:** timeline markers, lossless cut and clips, speed and frame controls, tracks, subtitles, resume, sleep timer, crop, and export.
- **Audio:** vinyl and cassette layouts, waveform scrubbing, 10-band EQ, effects, 8D modes, filter presets, and visualizers.
- **Library and playback:** grid, river, list, and filmstrip views; recents, collections, favorites, search, queue, background audio, picture-in-picture, keyboard controls, and session persistence.
- **Links and network:** use **other sources** in the empty viewer or paste a link to open web video/HLS, SMB/FTP shares, camera streams, or file paths; the dialog switches to the matching source type when a scheme is typed or pasted, and folder links open a browser.
- **Discs:** choose **other sources** in the empty viewer, then **Disc or drive**, to play audio CD tracks without ripping them, and DVD-Video or Blu-ray titles; commercial CSS/AACS encryption is not bypassed, DVD titles are prepared once into the display cache, and menus/disc subtitles are not extracted.
- **Sharing:** clipboard, Explorer, open-in apps, print, Bluetooth, phone QR, wallpaper, and desktop shortcuts.
- **Appearance:** themes, accessibility, privacy mode, and profiles.
- **Documents and extras:** PDF rendering and markup, CBZ/CBR comic reading, integrity repair with FFmpeg, and QR phone transfer.

## For developers

Vyu is a Tauri 2 app. Rust handles native filesystem operations, FFmpeg, SQLite, and Windows integration. The UI is Svelte 5 and TypeScript, built as a static SvelteKit SPA and rendered in WebView2. SQLite stores per-file metadata; localStorage stores app settings. See [ARCHITECTURE.md](./ARCHITECTURE.md) for ownership and invariants, and the root and scoped [AGENTS.md](./AGENTS.md) files for working rules.

### Requirements

- Windows with the WebView2 runtime, usually included with Windows 11 and current Windows 10.
- Rust via [rustup.rs](https://rustup.rs), plus the MSVC C++ Build Tools.
- Node.js and pnpm. The repository pins pnpm 11.17.0 through `packageManager`; corepack can install it.
- Internet and Windows `tar` or 7-Zip when FFmpeg must be fetched.

### Commands

| Task              | Command                                            |
| ----------------- | -------------------------------------------------- |
| Install           | `pnpm install`                                     |
| Dev               | `pnpm tauri dev`                                   |
| UI preview        | `pnpm dev`                                         |
| Frontend check    | `pnpm check`                                       |
| Translation check | `pnpm check:i18n`                                  |
| Rust check        | `cargo check --manifest-path src-tauri/Cargo.toml` |
| Rust tests        | `cargo test --manifest-path src-tauri/Cargo.toml`  |
| Frontend build    | `pnpm build`                                       |
| Desktop build     | `pnpm tauri build`                                 |
| Publish a release | `pnpm release <version>`                           |
| Format check      | `pnpm prettier --check <paths>`                    |
| Repair FFmpeg     | `pnpm ffmpeg:ensure`                               |

- `pnpm check` covers Svelte and TypeScript; `cargo check` covers Rust. `cargo test` runs Rust unit tests, and there is no frontend test runner.
- Use `pnpm build` for bundle or import changes. Reserve `pnpm tauri build` for releases.
- `pnpm format` rewrites the repository; `cargo fmt --check` is not currently clean.
- The dev server uses port 1420. `pnpm dev` previews the UI in a browser, but file and media features need the desktop runtime.

### Project layout

```text
src/          SvelteKit UI, feature modules, services, shared components, styles
src-tauri/    Rust commands, SQLite, window and system state, FFmpeg resources
```

### Releasing

1. Describe the changes under a `## <version>` heading in `release/CHANGELOG.md` and commit.
2. Try it with `pnpm release 0.1.1 -DryRun`, which checks and builds everything but publishes nothing.
3. Run `pnpm release 0.1.1`.

The script sets the version, runs every check, builds the installer, scans it for local paths, pushes this repository, updates [vyumedia/vyu](https://github.com/vyumedia/vyu) from `release/`, and publishes the release there. The website's download button and Vyu's update check both follow the latest release, so neither needs a change. It needs the GitHub CLI, signed in with access to both repositories.

### Working notes

- Do not edit generated output: `.svelte-kit/`, `build/`, `src-tauri/target/`, `src-tauri/gen/`, `src-tauri/resources/`.
- `pnpm tauri dev` uses real app data. Back up `%APPDATA%/com.vyu.desktop` and `%LOCALAPPDATA%/com.vyu.desktop` before testing destructive settings.
- User-facing text is translated through `locale.t()`. Add new keys to every locale and run `pnpm check:i18n`.

## Feedback

Please try Vyu and tell me if it covers everything you need. If something is missing or broken, I'm open to feedback.

## Contributing

Bug reports and feature requests are welcome. Code pull requests are not currently accepted; see [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

The code is under the [MIT License](./LICENSE). The Vyu name, logo and icons are not covered by it and stay reserved, so use your own if you publish a modified version. The icon was designed by wamu.

Bundled fonts, libraries and FFmpeg keep their own licenses; see the [third-party notices](./src-tauri/legal/THIRD_PARTY_NOTICES.txt).
