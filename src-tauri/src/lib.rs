mod commands;
mod constants;
mod database;
mod state;
mod types;
mod util;
use commands::*;

use std::fs;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, WindowEvent};
use windows::core::w;
use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

struct InitialFile(std::sync::Mutex<Option<String>>);

#[tauri::command]
fn get_initial_file(state: tauri::State<'_, InitialFile>) -> Option<String> {
    let mut guard = state.0.lock().ok()?;
    guard.take()
}

pub fn run() {
    // A restart spawns the new process before this one exits. Give the
    // single-instance mutex/window time to disappear before registration.
    if std::env::args().any(|arg| arg == "--restart-delay") {
        std::thread::sleep(Duration::from_millis(700));
    }

    let mut context = tauri::generate_context!();
    let identifier = context.config().identifier.clone();
    let system_config = state::system::load_config(&identifier);

    if !system_config.hardware_acceleration && !state::system::safe_mode_enabled() {
        const WRY_DEFAULT_BROWSER_ARGS: &str =
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";
        let existing = context
            .config()
            .app
            .windows
            .first()
            .and_then(|window| window.additional_browser_args.clone())
            .unwrap_or_else(|| WRY_DEFAULT_BROWSER_ARGS.to_string());
        let args = if existing.trim().is_empty() {
            format!("{WRY_DEFAULT_BROWSER_ARGS} --disable-gpu")
        } else {
            format!("{existing} --disable-gpu")
        };
        if let Some(window) = context.config_mut().app.windows.first_mut() {
            window.additional_browser_args = Some(args);
        }
    }

    let config_for_setup = system_config.clone();
    let launch_minimized = config_for_setup.launch_minimized;
    let mut builder = tauri::Builder::default();
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        if let Some(file) = argv.iter().skip(1).find(|arg| Path::new(arg).is_file()) {
            let _ = app.emit("system:open-file", file.clone());
        }
    }));

    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("vyuthumb", |ctx, request, responder| {
            let cache_dir = commands::thumbnail::thumb_cache_dir(ctx.app_handle()).to_path_buf();
            let raw_path = request.uri().path().trim_start_matches('/').to_string();
            tauri::async_runtime::spawn_blocking(move || {
                // Only serve flat `.jpg` filenames from the thumbnail cache directory.
                let safe = !raw_path.is_empty()
                    && raw_path.ends_with(".jpg")
                    && !raw_path.contains('/')
                    && !raw_path.contains('\\')
                    && !raw_path.contains("..");
                if !safe {
                    let resp = tauri::http::Response::builder()
                        .status(400)
                        .body(Vec::new())
                        .unwrap();
                    responder.respond(resp);
                    return;
                }
                let file_path = cache_dir.join(&raw_path);
                match fs::read(&file_path) {
                    Ok(bytes) => {
                        let resp = tauri::http::Response::builder()
                            .status(200)
                            .header("Content-Type", "image/jpeg")
                            .header("Cache-Control", "public, max-age=31536000, immutable")
                            .header("Access-Control-Allow-Origin", "*")
                            .body(bytes)
                            .unwrap();
                        responder.respond(resp);
                    }
                    Err(_) => {
                        let resp = tauri::http::Response::builder()
                            .status(404)
                            .header("Access-Control-Allow-Origin", "*")
                            .body(Vec::new())
                            .unwrap();
                        responder.respond(resp);
                    }
                }
            });
        })
        .invoke_handler(tauri::generate_handler![
            delete_file,
            trash_file,
            write_file_atomic,
            write_pdf_atomic,
            write_temp_file,
            show_in_explorer,
            open_directory,
            get_media_properties,
            get_media_tracks,
            get_media_chapters,
            get_audio_tags,
            get_audio_loudness,
            get_waveform_peaks,
            prepare_audio_track,
            release_audio_track,
            prepare_subtitle_track,
            prepare_external_subtitle,
            release_bitmap_subtitle,
            process_video_clips,
            cut_media,
            rename_file,
            copy_file,
            move_file,
            move_file_unique,
            allow_media_path,
            pick_media_file,
            copy_file_unique,
            set_file_modified_time,
            cleanup_temp_folder,
            batch_stat,
            backup_file,
            get_backup_path,
            restore_backup,
            clear_backups,
            get_clipboard_file_path,
            get_clipboard_text,
            get_clipboard_image_path,
            export_edited_media,
            convert_media,
            get_ffmpeg_info,
            get_thumbnails,
            stream_thumbnails,
            get_video_preview,
            store_thumbnail,
            remove_thumbnail,
            clear_thumbnail_cache,
            migrate_thumbnail_cache,
            prepare_display_image,
            prepare_video_display,
            prepare_audio_display,
            resolve_network_source,
            list_network_directory,
            network_file_url,
            release_network_file,
            stop_network_stream,
            stop_all_network_streams,
            start_network_recording,
            stop_network_recording,
            list_optical_drives,
            read_optical_disc,
            resolve_optical_entry,
            list_comic_pages,
            extract_comic_page,
            export_comic_for_browser,
            ocr_comic_page,
            ocr_image,
            extract_cover_art,
            save_cover_art,
            copy_image_to_clipboard,
            copy_file_to_clipboard,
            fix_media,
            print_file,
            open_in_default_app,
            share_file,
            send_email,
            cast_file,
            send_bluetooth,
            set_wallpaper,
            create_desktop_shortcut,
            open_in_photos,
            open_in_paint,
            detect_export_apps,
            open_in_document_app,
            open_in_custom_app,
            is_vyu_executable,
            open_in_vlc,
            open_in_spotify,
            open_in_browser,
            open_default_browser,
            extract_video_frame,
            open_devtools,
            open_with_dialog,
            convert_audio_to_waveform_video,
            convert_image_to_pdf,
            apply_markup_to_pdf,
            redact_pdf,
            get_files_total_size,
            scan_folder_health,
            scan_folder_duplicates,
            cancel_library_scan,
            start_phone_share,
            stop_phone_share,
            db_get_file_metadata,
            database_status,
            retry_database_init,
            db_get_file_metadata_light,
            db_get_file_metadata_position,
            db_get_resume_positions,
            db_save_file_metadata,
            db_clear_file_metadata_field,
            db_delete_file_metadata,
            db_migrate_file_path,
            db_migrate_folder_paths,
            db_get_setting,
            db_set_setting,
            db_batch_upsert_file_metadata,
            clear_all_markers,
            factory_reset_database,
            create_collection_folder,
            delete_collection_folder,
            get_initial_file,
            get_system_config,
            set_show_tray_icon,
            set_close_to_tray,
            update_tray_menu,
            update_media_session,
            clear_media_session,
            set_pip_active,
            set_pip_background,
            recover_pip_window,
            set_window_bounds,
            animate_window_bounds,
            get_system_restart_status,
            get_runtime_info,
            get_windows_accessibility,
            set_hardware_acceleration,
            set_launch_minimized,
            set_clear_cache_on_exit,
            set_keep_awake,
            get_power_status,
            get_start_on_login,
            set_start_on_login,
            get_explorer_context_menu,
            set_explorer_context_menu,
            get_cache_stats,
            clear_all_caches,
            open_app_folder,
            open_default_apps_settings,
            restart_app,
            restart_app_mode,
            get_database_stats,
            vacuum_database,
            delete_bundled_ffmpeg,
            run_uninstaller,
            reset_system_integrations,
            check_for_updates,
        ])
        .setup(move |app| {
            unsafe {
                let _ = SetCurrentProcessExplicitAppUserModelID(w!("com.vyu.app"));
            }

            if let Some(window) = app.get_webview_window("main") {
                state::window::disable_browser_ui(&window);
            }

            // Warm the native picker shell/DLL path off the click path.
            let _ = std::thread::Builder::new()
                .name("vyu-dialog-prewarm".into())
                .spawn(commands::file_ops::ensure_file_dialog_prewarmed);

            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir());
            let system_state = state::system::SystemState::new(config_for_setup, config_dir);
            let keep_awake = system_state.keep_awake.clone();
            app.manage(system_state);
            state::system::start_keep_awake_monitor(keep_awake);

            app.manage(state::tray::TrayState::default());
            let tray_config = app
                .state::<state::system::SystemState>()
                .config
                .lock()
                .map(|config| config.clone())
                .unwrap_or_default();
            state::tray::apply(app.handle(), &tray_config);
            commands::media_session::init(app.handle());

            app.manage(database::connection::DatabaseStatusState::new());
            if let Err(e) = database::connection::init_with_status(app.handle()) {
                eprintln!("Database initialization failed: {e}");
            }

            if let Ok(resource_dir) = app.path().resource_dir() {
                util::init_ffmpeg_path(&resource_dir);
            }

            app.manage(types::ThumbState::new());
            app.manage(state::window::PipActive::default());
            app.manage(state::window::WindowAnimation::default());
            app.manage(commands::network::NetworkState::default());
            app.manage(commands::phone_share::PhoneShareState::default());

            util::cleanup_vyu_temp();

            // Silently clean orphaned thumbnail cache entries in background at startup
            let cache_dir = commands::thumbnail::thumb_cache_dir(app.handle()).to_path_buf();
            // Allow the WebView asset protocol to serve cached thumbnails directly
            // from disk without base64 encoding or IPC byte copying.
            let _ = app
                .asset_protocol_scope()
                .allow_directory(&cache_dir, true);
            std::thread::spawn(move || {
                // Drop legacy thumbnail entries when quality/pixel handling changes.
                // Preview frames (`_pv2_`) stay.
                let version_marker = cache_dir.join(".thumb-v3");
                if !version_marker.exists() {
                    if let Ok(entries) = fs::read_dir(&cache_dir) {
                        for entry in entries.flatten() {
                            let path = entry.path();
                            let is_thumb_file = path
                                .extension()
                                .and_then(|ext| ext.to_str())
                                .map(|ext| ext == "jpg" || ext == "src")
                                .unwrap_or(false);
                            if !is_thumb_file {
                                continue;
                            }
                            let name = path
                                .file_name()
                                .map(|name| name.to_string_lossy().into_owned())
                                .unwrap_or_default();
                            if !name.contains("_v3_") && !name.contains("_pv2_") {
                                let _ = fs::remove_file(&path);
                            }
                        }
                    }
                    let _ = fs::write(&version_marker, b"");
                }

                // Defer 5s — avoids I/O contention during app init
                std::thread::sleep(Duration::from_secs(5));
                if cache_dir.exists() {
                    if let Ok(entries) = fs::read_dir(&cache_dir) {
                        for entry in entries.flatten() {
                            let p = entry.path();
                            if p.extension().map_or(false, |e| e == "src") {
                                if let Ok(src) = fs::read_to_string(&p) {
                                    let src = src.trim();
                                    if !std::path::Path::new(src).exists() {
                                        let _ = fs::remove_file(&p);
                                        let _ = fs::remove_file(p.with_extension("jpg"));
                                    }
                                }
                            }
                        }
                    }
                }
            });

            let args: Vec<String> = std::env::args().collect();
            let window = app
                .get_webview_window("main")
                .expect("main webview window should exist at startup");

            let skip_save = Arc::new(AtomicBool::new(false));

            state::window::restore_window_state(&window, &skip_save);

            if launch_minimized {
                let _ = window.minimize();
            }

            let window_for_events = window.clone();
            let skip_for_events = skip_save.clone();
            let last_save = Arc::new(Mutex::new(Instant::now() - Duration::from_secs(60)));

            window.on_window_event(move |event| match event {
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                    let mut last = match last_save.lock() {
                        Ok(guard) => guard,
                        Err(poisoned) => {
                            eprintln!("window state mutex was poisoned, recovering");
                            poisoned.into_inner()
                        }
                    };
                    if last.elapsed() > Duration::from_millis(300) {
                        state::window::persist_window_state(&window_for_events, &skip_for_events);
                        *last = Instant::now();
                    }
                }
                WindowEvent::CloseRequested { .. } => {
                    state::window::persist_window_state(&window_for_events, &skip_for_events);
                }
                _ => {}
            });

            let initial_file = args
                .iter()
                .skip(1)
                .find(|arg| !arg.starts_with("--") && Path::new(arg).is_file())
                .cloned();
            app.manage(InitialFile(std::sync::Mutex::new(initial_file)));
            Ok(())
        })
        .build(context)
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                commands::network::shutdown(app_handle);
                let clear = app_handle
                    .state::<state::system::SystemState>()
                    .config
                    .lock()
                    .map(|config| config.clear_cache_on_exit)
                    .unwrap_or(false);
                if clear {
                    let _ = fs::remove_dir_all(commands::thumbnail::thumb_cache_dir(app_handle));
                    commands::display::clear_display_caches(app_handle);
                }
            }
        });
}
