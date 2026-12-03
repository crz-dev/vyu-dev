use serde::Serialize;
#[cfg(target_os = "windows")]
use std::cell::RefCell;
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
#[cfg(target_os = "windows")]
use windows::core::Interface;
#[cfg(target_os = "windows")]
use windows::ApplicationModel::DataTransfer::{DataRequestedEventArgs, DataTransferManager};
#[cfg(target_os = "windows")]
use windows::Foundation::{Rect, TypedEventHandler};
#[cfg(target_os = "windows")]
use windows::Media::Casting::{
    CastingConnection, CastingDevice, CastingDevicePicker, CastingDeviceSelectedEventArgs,
};
#[cfg(target_os = "windows")]
use windows::Media::Playback::MediaPlayer;
#[cfg(target_os = "windows")]
use windows::Storage::{IStorageItem, StorageFile};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Shell::{IDataTransferManagerInterop, IInitializeWithWindow};
#[cfg(target_os = "windows")]
use windows_collections::IIterable;

use crate::constants::CREATE_NO_WINDOW;
use crate::util::{canonicalize_path, ffprobe_command};

#[cfg(target_os = "windows")]
thread_local! {
    static SHARE_MANAGER: RefCell<Option<DataTransferManager>> = RefCell::new(None);
}

#[cfg(target_os = "windows")]
struct CastSession {
    player: MediaPlayer,
    connection: CastingConnection,
}

// The casting picker and active connection must outlive the command call.
#[cfg(target_os = "windows")]
static CAST_PICKER: std::sync::Mutex<Option<CastingDevicePicker>> = std::sync::Mutex::new(None);
#[cfg(target_os = "windows")]
static CAST_SESSION: std::sync::Mutex<Option<CastSession>> = std::sync::Mutex::new(None);

#[cfg(target_os = "windows")]
fn reset_cast_connection() {
    let session = CAST_SESSION
        .lock()
        .ok()
        .and_then(|mut slot| slot.take());
    if let Some(session) = session {
        let _ = session.connection.DisconnectAsync();
        let _ = session.player.Close();
    }
}

#[cfg(target_os = "windows")]
fn reset_cast_session() {
    reset_cast_connection();
    if let Ok(mut slot) = CAST_PICKER.lock() {
        *slot = None;
    }
}

#[cfg(target_os = "windows")]
fn begin_cast(window: tauri::WebviewWindow, device: CastingDevice, path: String) {
    std::thread::spawn(move || {
        let winrt_ready = unsafe {
            windows::Win32::System::WinRT::RoInitialize(
                windows::Win32::System::WinRT::RO_INIT_MULTITHREADED,
            )
            .is_ok()
        };
        let result = (|| -> Result<(), String> {
            let file = StorageFile::GetFileFromPathAsync(&windows::core::HSTRING::from(
                path.as_str(),
            ))
            .map_err(|e| format!("Failed to open media for casting: {e}"))?
            .join()
            .map_err(|e| format!("Failed to open media for casting: {e}"))?;
            let player =
                MediaPlayer::new().map_err(|e| format!("Failed to create media player: {e}"))?;
            // Rendering stays on the receiver; keep the local player silent.
            player
                .SetIsMuted(true)
                .map_err(|e| format!("Failed to prepare media for casting: {e}"))?;
            player
                .SetAutoPlay(true)
                .map_err(|e| format!("Failed to prepare media for casting: {e}"))?;
            let media_source = windows::Media::Core::MediaSource::CreateFromStorageFile(&file)
                .map_err(|e| format!("Failed to load media for casting: {e}"))?;
            player
                .SetSource(&media_source)
                .map_err(|e| format!("Failed to load media for casting: {e}"))?;
            let source = player
                .GetAsCastingSource()
                .map_err(|e| format!("Failed to create casting source: {e}"))?;

            let (tx, rx) = std::sync::mpsc::channel();
            window
                .run_on_main_thread(move || {
                    let result = (|| -> Result<(), String> {
                        reset_cast_connection();
                        let connection = device
                            .CreateCastingConnection()
                            .map_err(|e| format!("Failed to create casting connection: {e}"))?;
                        let _operation = connection
                            .RequestStartCastingAsync(&source)
                            .map_err(|e| format!("Failed to start casting: {e}"))?;
                        let mut slot = CAST_SESSION
                            .lock()
                            .map_err(|_| "Casting state is unavailable".to_string())?;
                        *slot = Some(CastSession { player, connection });
                        Ok(())
                    })();
                    let _ = tx.send(result);
                })
                .map_err(|e| format!("Failed to start casting: {e}"))?;
            rx.recv()
                .map_err(|e| format!("Failed to start casting: {e}"))??;
            Ok(())
        })();
        if winrt_ready {
            unsafe { windows::Win32::System::WinRT::RoUninitialize() };
        }
        if let Err(error) = result {
            eprintln!("Casting failed: {error}");
        }
    });
}

#[derive(Serialize)]
pub struct SongIdentification {
    pub title: String,
    pub artist: String,
}

// Tauri places sidecars next to the executable. A placeholder file is worse than
// a missing one because the build succeeds while the command fails at runtime.
fn ensure_sidecar_ready() -> Result<(), String> {
    let Ok(exe) = std::env::current_exe() else {
        return Ok(());
    };
    let Some(dir) = exe.parent() else {
        return Ok(());
    };
    for name in ["songrec.exe", "songrec-x86_64-pc-windows-msvc.exe"] {
        let path = dir.join(name);
        if !path.is_file() {
            continue;
        }
        if path.metadata().map(|m| m.len()).unwrap_or(0) == 0 {
            return Err("Song ID sidecar is missing or invalid in this build".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn identify_song(
    app: tauri::AppHandle,
    file_path: String,
) -> Result<Option<SongIdentification>, String> {
    use tauri_plugin_shell::ShellExt;

    ensure_sidecar_ready()?;

    let p = PathBuf::from(&file_path);
    if !p.exists() {
        return Err("File does not exist".into());
    }

    let sidecar = app
        .shell()
        .sidecar("songrec")
        .map_err(|e| format!("Failed to create sidecar command: {e}"))?;

    let output = sidecar
        .args(["audio-file-to-recognized-song", &file_path])
        .output()
        .await
        .map_err(|e| format!("Failed to run songrec: {e}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let value: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Invalid songrec output: {e}"))?;

    match value.get("track") {
        Some(track) => {
            let title = track
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("Unknown")
                .to_string();
            let artist = track
                .get("subtitle")
                .and_then(|v| v.as_str())
                .unwrap_or("Unknown")
                .to_string();
            Ok(Some(SongIdentification { title, artist }))
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub fn print_file(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::System::Com::{
            CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED,
        };

        let com_initialized = unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok()
        };
        let wide_path = windows::core::HSTRING::from(&path);
        let result = unsafe {
            windows::Win32::UI::Shell::ShellExecuteW(
                None,
                windows::core::w!("print"),
                &wide_path,
                None,
                None,
                windows::Win32::UI::WindowsAndMessaging::SW_SHOWDEFAULT,
            )
        };
        if com_initialized {
            unsafe { CoUninitialize() };
        }
        if result.0 as isize <= 32 {
            return Err("No print handler is registered for this file type".into());
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Printing is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn open_in_default_app(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        let wide_path = windows::core::HSTRING::from(&path);
        let result = unsafe {
            windows::Win32::UI::Shell::ShellExecuteW(
                None,
                windows::core::w!("open"),
                &wide_path,
                None,
                None,
                windows::Win32::UI::WindowsAndMessaging::SW_SHOWDEFAULT,
            )
        };
        if result.is_invalid() || result.0 as isize <= 32 {
            return Err("NO_DEFAULT_APP".into());
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Opening files is only supported on Windows.".into());
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn show_windows_share(
    window: &tauri::WebviewWindow,
    path: &str,
    title: &str,
) -> Result<(), String> {
    let _ = unsafe {
        windows::Win32::System::WinRT::RoInitialize(
            windows::Win32::System::WinRT::RO_INIT_MULTITHREADED,
        )
    };
    let hwnd = window
        .hwnd()
        .map_err(|e| format!("Failed to get window handle: {e}"))?;
    let interop: IDataTransferManagerInterop =
        windows::core::factory::<DataTransferManager, IDataTransferManagerInterop>()
            .map_err(|e| format!("Failed to get share manager: {e}"))?;
    let manager: DataTransferManager = unsafe { interop.GetForWindow(hwnd) }
        .map_err(|e| format!("Failed to create share manager: {e}"))?;

    let share_path = path.to_string();
    let share_title = title.to_string();
    let handler = TypedEventHandler::<DataTransferManager, DataRequestedEventArgs>::new(
        move |_, args| {
            let args = args.ok()?;
            let request = args.Request()?;
            let data = request.Data()?;
            data.Properties()?
                .SetTitle(&windows::core::HSTRING::from(share_title.clone()))?;
            let wide_path = windows::core::HSTRING::from(share_path.clone());
            let file_result = (|| -> windows::core::Result<()> {
                let file = StorageFile::GetFileFromPathAsync(&wide_path)?.join()?;
                let items: IIterable<IStorageItem> =
                    vec![Some(file.cast::<IStorageItem>()?)].into();
                data.SetStorageItems(&items, true)?;
                Ok(())
            })();
            if file_result.is_err() {
                data.SetText(&wide_path)?;
            }
            Ok(())
        },
    );
    manager
        .DataRequested(&handler)
        .map_err(|e| format!("Failed to listen for share data: {e}"))?;
    SHARE_MANAGER.with(|slot| {
        *slot.borrow_mut() = Some(manager);
    });
    unsafe { interop.ShowShareUIForWindow(hwnd) }
        .map_err(|e| format!("Failed to open share UI: {e}"))
}

#[tauri::command]
pub async fn share_file(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        let title = p
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("File")
            .to_string();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let share_window = window.clone();
        window
            .run_on_main_thread(move || {
                let result = show_windows_share(&share_window, &path, &title);
                let _ = tx.send(result);
            })
            .map_err(|e| format!("Failed to show share UI: {e}"))?;
        return rx
            .await
            .map_err(|e| format!("Share UI did not start: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
        return Err("Sharing is only supported on Windows.".into());
    }
}

#[tauri::command]
pub async fn cast_file(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let window_for_ui = window.clone();
        let path_for_event = path.clone();
        window
            .run_on_main_thread(move || {
                let _ = unsafe {
                    windows::Win32::System::WinRT::RoInitialize(
                        windows::Win32::System::WinRT::RO_INIT_MULTITHREADED,
                    )
                };
                let result = (|| -> Result<(), String> {
                    reset_cast_session();
                    let picker = CastingDevicePicker::new()
                        .map_err(|e| format!("Failed to create cast picker: {e}"))?;
                    let interop: IInitializeWithWindow = picker
                        .cast()
                        .map_err(|e| format!("Failed to initialize cast picker: {e}"))?;
                    let hwnd = window_for_ui
                        .hwnd()
                        .map_err(|e| format!("Failed to get window handle: {e}"))?;
                    unsafe {
                        interop
                            .Initialize(hwnd)
                            .map_err(|e| format!("Failed to initialize cast picker: {e}"))?;
                    }

                    let filter = picker
                        .Filter()
                        .map_err(|e| format!("Failed to configure cast picker: {e}"))?;
                    filter
                        .SetSupportsAudio(true)
                        .map_err(|e| format!("Failed to configure cast picker: {e}"))?;
                    filter
                        .SetSupportsVideo(true)
                        .map_err(|e| format!("Failed to configure cast picker: {e}"))?;

                    let window_for_event = window_for_ui.clone();
                    let handler = TypedEventHandler::<
                        CastingDevicePicker,
                        CastingDeviceSelectedEventArgs,
                    >::new(move |_, args| {
                        let args = args.ok()?;
                        let device = args.SelectedCastingDevice()?;
                        begin_cast(window_for_event.clone(), device, path_for_event.clone());
                        Ok(())
                    });
                    picker
                        .CastingDeviceSelected(&handler)
                        .map_err(|e| format!("Failed to listen for cast devices: {e}"))?;

                    if let Ok(mut slot) = CAST_PICKER.lock() {
                        *slot = Some(picker.clone());
                    }

                    let mut client = windows::Win32::Foundation::RECT::default();
                    unsafe {
                        windows::Win32::UI::WindowsAndMessaging::GetClientRect(
                            hwnd, &mut client,
                        )
                        .map_err(|e| format!("Failed to get window bounds: {e}"))?;
                    }
                    let scale = window_for_ui.scale_factor().unwrap_or(1.0) as f32;
                    let width = (client.right - client.left) as f32 / scale;
                    let height = (client.bottom - client.top) as f32 / scale;
                    let selection = Rect {
                        X: width / 2.0,
                        Y: height / 2.0,
                        Width: 1.0,
                        Height: 1.0,
                    };
                    picker
                        .Show(selection)
                        .map_err(|e| format!("Failed to open cast picker: {e}"))?;
                    Ok(())
                })();
                let _ = tx.send(result);
            })
            .map_err(|e| format!("Failed to open cast picker: {e}"))?;
        return rx
            .await
            .map_err(|e| format!("Cast picker did not open: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
        return Err("Casting is only supported on Windows.".into());
    }
}

#[tauri::command]
pub fn send_bluetooth(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("fsquirt.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["-send", &path])
            .spawn()
            .map_err(|e| format!("Failed to launch Bluetooth wizard: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Bluetooth transfer is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn set_wallpaper(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        let wide_path = windows::core::HSTRING::from(&path);
        unsafe {
            windows::Win32::UI::WindowsAndMessaging::SystemParametersInfoW(
                windows::Win32::UI::WindowsAndMessaging::SPI_SETDESKWALLPAPER,
                0,
                Some(wide_path.as_ptr() as _),
                windows::Win32::UI::WindowsAndMessaging::SPIF_UPDATEINIFILE
                    | windows::Win32::UI::WindowsAndMessaging::SPIF_SENDCHANGE,
            )
            .map_err(|e| format!("SystemParametersInfoW failed: {e}"))?;
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Setting wallpaper is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn set_lock_screen(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        let local_app = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| {
            std::env::var("USERPROFILE").unwrap_or_default() + "\\AppData\\Local"
        });
        let wallpapers_dir = PathBuf::from(&local_app).join("vyu").join("wallpapers");
        fs::create_dir_all(&wallpapers_dir)
            .map_err(|e| format!("Failed to create wallpapers dir: {e}"))?;
        let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("png");
        let dest = wallpapers_dir.join(format!("lockscreen.{ext}"));
        fs::copy(&p, &dest).map_err(|e| format!("Failed to copy image: {e}"))?;

        let wide_dest = windows::core::HSTRING::from(dest.to_string_lossy().to_string());
        unsafe {
            let mut key = Default::default();
            let open_err = windows::Win32::System::Registry::RegOpenKeyExW(
                windows::Win32::System::Registry::HKEY_CURRENT_USER,
                windows::core::w!(r"Software\Microsoft\Windows\CurrentVersion\Lock Screen"),
                Some(0),
                windows::Win32::System::Registry::KEY_SET_VALUE,
                &mut key,
            );
            if open_err.0 != 0 {
                return Err(format!(
                    "Failed to open registry key: error {:#x}",
                    open_err.0
                ));
            }

            let data_bytes =
                std::slice::from_raw_parts(wide_dest.as_ptr() as *const u8, wide_dest.len() * 2);
            let set_err = windows::Win32::System::Registry::RegSetValueExW(
                key,
                windows::core::w!("Wallpaper"),
                Some(0),
                windows::Win32::System::Registry::REG_SZ,
                Some(data_bytes),
            );
            let _ = windows::Win32::System::Registry::RegCloseKey(key);
            if set_err.0 != 0 {
                return Err(format!(
                    "Failed to set registry value: error {:#x}",
                    set_err.0
                ));
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Setting lock screen is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn create_desktop_shortcut(path: String) -> Result<(), String> {
    let p = canonicalize_path(&path)?;
    #[cfg(target_os = "windows")]
    {
        unsafe {
            let hr = windows::Win32::System::Com::CoInitializeEx(
                None,
                windows::Win32::System::Com::COINIT_APARTMENTTHREADED,
            );
            if hr.is_err() && hr.0 != 0 {
                return Err(format!("COM initialization failed: HRESULT {:#x}", hr.0));
            }

            let com_result = (|| -> Result<(), String> {
                let shell_link: windows::Win32::UI::Shell::IShellLinkW =
                    windows::Win32::System::Com::CoCreateInstance(
                        &windows::Win32::UI::Shell::ShellLink,
                        None,
                        windows::Win32::System::Com::CLSCTX_INPROC_SERVER,
                    )
                    .map_err(|e| format!("Failed to create IShellLink: {e}"))?;

                let wide_path = windows::core::HSTRING::from(&path);
                shell_link
                    .SetPath(&wide_path)
                    .map_err(|e| format!("SetPath failed: {e}"))?;
                shell_link
                    .SetDescription(windows::core::w!("Shortcut created by Vyu"))
                    .map_err(|e| format!("SetDescription failed: {e}"))?;

                let persist: windows::Win32::System::Com::IPersistFile = shell_link
                    .cast()
                    .map_err(|e| format!("IPersistFile cast failed: {e}"))?;

                let user_profile = std::env::var("USERPROFILE").unwrap_or_default();
                let file_stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("shortcut");
                let lnk_path = format!("{user_profile}\\Desktop\\{file_stem}.lnk");

                let final_lnk = if Path::new(&lnk_path).exists() {
                    let mut counter = 2u32;
                    loop {
                        let candidate =
                            format!("{user_profile}\\Desktop\\{file_stem} ({counter}).lnk");
                        if !Path::new(&candidate).exists() {
                            break candidate;
                        }
                        counter += 1;
                        if counter > 999 {
                            return Err("Too many duplicates on Desktop".into());
                        }
                    }
                } else {
                    lnk_path
                };

                let wide_lnk = windows::core::HSTRING::from(&final_lnk);
                persist
                    .Save(&wide_lnk, true)
                    .map_err(|e| format!("IPersistFile::Save failed: {e}"))?;

                Ok(())
            })();

            windows::Win32::System::Com::CoUninitialize();
            return com_result;
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Creating shortcuts is only supported on Windows.".into());
    }
    #[allow(unreachable_code)]
    Ok(())
}

#[tauri::command]
pub fn open_in_photos(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        let wide_path = windows::core::HSTRING::from(&path);
        unsafe {
            let hinst = windows::Win32::UI::Shell::ShellExecuteW(
                None,
                windows::core::w!("open"),
                &wide_path,
                None,
                None,
                windows::Win32::UI::WindowsAndMessaging::SW_SHOWDEFAULT,
            );
            if hinst.is_invalid() {
                return Err(
                    "APP_NOT_FOUND:Photos:https://apps.microsoft.com/store/apps/microsoft-photos/9WZDNCRFJBH4"
                        .into(),
                );
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Opening in Photos is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn open_in_paint(path: String, executable: Option<String>) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        let custom = executable
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let program = if let Some(exe) = custom {
            if !Path::new(exe).is_file() {
                return Err("Custom Paint path not found".into());
            }
            exe
        } else {
            "mspaint"
        };
        let result = Command::new(program)
            .creation_flags(CREATE_NO_WINDOW)
            .arg(&path)
            .spawn();
        match result {
            Ok(_) => {}
            Err(e) => {
                if custom.is_none() && e.kind() == std::io::ErrorKind::NotFound {
                    return Err(
                        "APP_NOT_FOUND:Paint:https://apps.microsoft.com/store/apps/microsoft-paint/9PCFS5B6T72H"
                            .into(),
                    );
                }
                return Err(format!("Failed to open Paint: {e}"));
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = executable;
        return Err("Opening in Paint is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn open_in_vlc(path: String, executable: Option<String>) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        let custom = executable
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let mut vlc_path: Option<String> = None;
        if let Some(exe) = custom {
            if !Path::new(exe).is_file() {
                return Err("Custom VLC path not found".into());
            }
            vlc_path = Some(exe.to_string());
        }
        if vlc_path.is_none() {
            let local_app = std::env::var("LOCALAPPDATA").unwrap_or_default();
            let known_paths = [
                format!("{local_app}\\VideoLAN\\VLC\\vlc.exe"),
                "C:\\Program Files\\VideoLAN\\VLC\\vlc.exe".to_string(),
                "C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe".to_string(),
            ];
            for kp in &known_paths {
                if Path::new(kp).exists() {
                    vlc_path = Some(kp.clone());
                    break;
                }
            }
        }
        if vlc_path.is_none() {
            let path_var = std::env::var("PATH").unwrap_or_default();
            for dir in path_var.split(';') {
                let candidate = format!("{dir}\\vlc.exe");
                if Path::new(&candidate).exists() {
                    vlc_path = Some(candidate);
                    break;
                }
            }
        }
        match vlc_path {
            Some(exe) => {
                Command::new(&exe)
                    .creation_flags(CREATE_NO_WINDOW)
                    .arg(&path)
                    .spawn()
                    .map_err(|e: std::io::Error| format!("Failed to launch VLC: {e}"))?;
            }
            None => {
                return Err("APP_NOT_FOUND:VLC:https://www.videolan.org/vlc/".into());
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = executable;
        return Err("Opening in VLC is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn open_in_spotify(path: String, executable: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_in_spotify_sync(path, executable))
        .await
        .map_err(|e| format!("Thread join error: {e}"))?
}

fn open_in_spotify_sync(path: String, executable: Option<String>) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        let user_profile = std::env::var("USERPROFILE").unwrap_or_default();
        let vyu_dir = PathBuf::from(&user_profile).join("Music").join("Vyu");
        fs::create_dir_all(&vyu_dir)
            .map_err(|e| format!("Failed to create Music/Vyu directory: {e}"))?;

        let file_name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("audio.mp3");
        let mut dest = vyu_dir.join(file_name);
        if dest.exists() {
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("audio");
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("mp3");
            let mut counter = 2u32;
            loop {
                let candidate = vyu_dir.join(format!("{stem} ({counter}).{ext}"));
                if !candidate.exists() {
                    dest = candidate;
                    break;
                }
                counter += 1;
                if counter > 9999 {
                    return Err("Too many duplicate files".into());
                }
            }
        }
        fs::copy(&p, &dest).map_err(|e| format!("Failed to copy file to Music/Vyu: {e}"))?;

        let custom = executable
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let spotify_exe = if let Some(exe) = custom {
            if !Path::new(exe).is_file() {
                return Err("Custom Spotify path not found".into());
            }
            exe.to_string()
        } else {
            let local_app = std::env::var("LOCALAPPDATA").unwrap_or_default();
            format!("{local_app}\\Spotify\\Spotify.exe")
        };
        if !Path::new(&spotify_exe).exists() {
            return Err("APP_NOT_FOUND:Spotify:https://www.spotify.com/download/".into());
        }
        Command::new(&spotify_exe)
            .creation_flags(CREATE_NO_WINDOW)
            .arg("spotify:localfiles")
            .spawn()
            .map_err(|e| format!("Failed to launch Spotify: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = executable;
        return Err("Opening in Spotify is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn open_with_dialog(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["shell32.dll,OpenAs_RunDLL", &path])
            .spawn()
            .map_err(|e| format!("Failed to open Open With dialog: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        return Err("Open With dialog is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn get_media_properties(path: String) -> Result<crate::types::MediaProperties, String> {
    tauri::async_runtime::spawn_blocking(move || get_media_properties_sync(path))
        .await
        .map_err(|e| format!("Thread join error: {e}"))?
}

fn get_media_properties_sync(path: String) -> Result<crate::types::MediaProperties, String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }

    let output = ffprobe_command()
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_streams",
            "-show_format",
            &path,
        ])
        .output()
        .map_err(|e| format!("ffprobe not available: {e}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let value: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Invalid ffprobe output: {e}"))?;

    let streams = value
        .get("streams")
        .and_then(|s| s.as_array())
        .cloned()
        .unwrap_or_default();
    let video_stream = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(|t| t.as_str()) == Some("video"));
    let audio_stream = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(|t| t.as_str()) == Some("audio"));

    Ok(crate::types::MediaProperties {
        container: value
            .get("format")
            .and_then(|f| f.get("format_name"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        video_codec: video_stream
            .and_then(|s| s.get("codec_name"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        audio_codec: audio_stream
            .and_then(|s| s.get("codec_name"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        pixel_format: video_stream
            .and_then(|s| s.get("pix_fmt"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        color_space: video_stream
            .and_then(|s| s.get("color_space"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        color_primaries: video_stream
            .and_then(|s| s.get("color_primaries"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        color_transfer: video_stream
            .and_then(|s| s.get("color_transfer"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        bit_depth: video_stream
            .and_then(|s| s.get("bits_per_raw_sample"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        frame_rate: video_stream
            .and_then(|s| s.get("r_frame_rate"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
    })
}

#[tauri::command]
pub fn open_devtools(window: tauri::WebviewWindow) {
    // Devtools are only available in debug builds; release builds compile this
    // to a no-op because the `devtools` feature is not enabled.
    #[cfg(debug_assertions)]
    window.open_devtools();
    #[cfg(not(debug_assertions))]
    let _ = window;
}
