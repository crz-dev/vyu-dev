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
use windows::Win32::System::Mapi::{
    MapiFileDescW, MapiMessageW, MAPI_DIALOG, MAPI_LOGON_UI,
};
#[cfg(target_os = "windows")]
use windows::Win32::UI::Shell::{IDataTransferManagerInterop, IInitializeWithWindow};
#[cfg(target_os = "windows")]
use windows_collections::IIterable;

#[cfg(target_os = "windows")]
windows::core::link!(
    "mapi32.dll" "system" fn MAPISendMailW(
        lhSession: usize,
        ulUIParam: usize,
        lpMessage: *const MapiMessageW,
        flFlags: u32,
        ulReserved: u32,
    ) -> u32
);

use crate::constants::{
    AUDIO_EXTS_RUST, COMIC_EXTS_RUST, CREATE_NO_WINDOW, DOCUMENT_EXTS_RUST, IMAGE_EXTS_RUST,
    VIDEO_EXTS_RUST,
};
use crate::util::{canonicalize_path, ffprobe_command};

fn ensure_allowed_external_extension(path: &Path) -> Result<(), String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let allowed = ext == "svg"
        || IMAGE_EXTS_RUST.contains(&ext.as_str())
        || VIDEO_EXTS_RUST.contains(&ext.as_str())
        || AUDIO_EXTS_RUST.contains(&ext.as_str())
        || DOCUMENT_EXTS_RUST.contains(&ext.as_str())
        || COMIC_EXTS_RUST.contains(&ext.as_str())
        || matches!(ext.as_str(), "m3u" | "m3u8" | "pls");
    if !allowed {
        return Err("FILE_TYPE_NOT_ALLOWED".into());
    }
    Ok(())
}

fn ensure_audio_extension(path: &Path) -> Result<(), String> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !AUDIO_EXTS_RUST.contains(&ext.as_str()) {
        return Err("FILE_TYPE_NOT_ALLOWED".into());
    }
    Ok(())
}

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

#[tauri::command]
pub fn print_file(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    ensure_allowed_external_extension(&p)?;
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
    ensure_allowed_external_extension(&p)?;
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

#[cfg(target_os = "windows")]
fn mapi_send_mail(path: &str, hwnd: usize) -> u32 {
    use std::os::windows::ffi::OsStrExt;

    let file_path = Path::new(path);
    let name = file_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("attachment");
    let mut wide_path: Vec<u16> = file_path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut wide_name: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let mut file = MapiFileDescW {
        nPosition: u32::MAX,
        lpszPathName: windows::core::PWSTR(wide_path.as_mut_ptr()),
        lpszFileName: windows::core::PWSTR(wide_name.as_mut_ptr()),
        ..Default::default()
    };
    let message = MapiMessageW {
        nFileCount: 1,
        lpFiles: &mut file,
        ..Default::default()
    };
    unsafe { MAPISendMailW(0, hwnd, &message, MAPI_LOGON_UI | MAPI_DIALOG, 0) }
}

#[cfg(target_os = "windows")]
fn registry_default_string(
    root: windows::Win32::System::Registry::HKEY,
    subkey: &str,
) -> Option<String> {
    use windows::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_SZ};

    let subkey = windows::core::HSTRING::from(subkey);
    let empty_value = windows::core::HSTRING::new();
    let mut size = 0u32;
    let status = unsafe {
        RegGetValueW(
            root,
            &subkey,
            &empty_value,
            RRF_RT_REG_SZ,
            None,
            None,
            Some(&mut size),
        )
    };
    if status.0 != 0 || size == 0 {
        return None;
    }

    let mut buffer = vec![0u16; (size as usize / 2) + 1];
    let mut output_size = (buffer.len() * 2) as u32;
    let status = unsafe {
        RegGetValueW(
            root,
            &subkey,
            &empty_value,
            RRF_RT_REG_SZ,
            None,
            Some(buffer.as_mut_ptr() as *mut _),
            Some(&mut output_size),
        )
    };
    if status.0 != 0 {
        return None;
    }

    let end = buffer
        .iter()
        .position(|character| *character == 0)
        .unwrap_or(buffer.len());
    let text = String::from_utf16_lossy(&buffer[..end])
        .trim()
        .to_string();
    if text.is_empty() { None } else { Some(text) }
}

#[cfg(target_os = "windows")]
fn default_mail_client() -> Option<String> {
    use windows::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};

    registry_default_string(HKEY_CURRENT_USER, r"Software\Clients\Mail")
        .or_else(|| registry_default_string(HKEY_LOCAL_MACHINE, r"SOFTWARE\Clients\Mail"))
}

/// Opens the default mail client with the file attached. Simple MAPI blocks
/// until the compose window closes, so the caller fires this without awaiting
/// the result. When no mail client is registered, returns NO_MAIL_APP so the
/// frontend can offer copy/browser fallbacks instead of a Windows notice.
#[tauri::command]
pub async fn send_email(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    #[cfg(target_os = "windows")]
    {
        if default_mail_client().is_none() {
            return Err("NO_MAIL_APP".into());
        }
        let hwnd = window.hwnd().map(|handle| handle.0 as usize).unwrap_or(0);
        let path_for_mapi = path.clone();
        let code =
            tauri::async_runtime::spawn_blocking(move || mapi_send_mail(&path_for_mapi, hwnd))
                .await
                .map_err(|e| format!("Thread join error: {e}"))?;
        match code {
            0 | 1 => Ok(()),
            _ => Err("NO_MAIL_APP".into()),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = window;
        Err("Email is only supported on Windows.".into())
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
    ensure_allowed_external_extension(&p)?;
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
            if hinst.is_invalid() || (hinst.0 as isize) <= 32 {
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
    ensure_allowed_external_extension(&p)?;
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
    ensure_allowed_external_extension(&p)?;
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
            let mut known_paths = Vec::new();
            if let Some(local_app) = std::env::var("LOCALAPPDATA")
                .ok()
                .filter(|v| !v.is_empty())
            {
                known_paths.push(format!("{local_app}\\VideoLAN\\VLC\\vlc.exe"));
            }
            known_paths.push("C:\\Program Files\\VideoLAN\\VLC\\vlc.exe".to_string());
            known_paths.push("C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe".to_string());
            for kp in &known_paths {
                if Path::new(kp).is_file() {
                    vlc_path = Some(kp.clone());
                    break;
                }
            }
        }
        if vlc_path.is_none() {
            let path_var = std::env::var("PATH").unwrap_or_default();
            for dir in path_var.split(';') {
                let dir = dir.trim();
                if dir.is_empty() || !Path::new(dir).is_absolute() {
                    continue;
                }
                let candidate = Path::new(dir).join("vlc.exe");
                if candidate.is_file() {
                    vlc_path = Some(candidate.to_string_lossy().into_owned());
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
    ensure_audio_extension(&p)?;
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
        if let Err(error) = fs::copy(&p, &dest) {
            let _ = fs::remove_file(&dest);
            return Err(format!("Failed to copy file to Music/Vyu: {error}"));
        }

        let custom = executable
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        if let Some(exe) = custom {
            if !Path::new(exe).is_file() {
                let _ = fs::remove_file(&dest);
                return Err("Custom Spotify path not found".into());
            }
            if let Err(error) = Command::new(exe)
                .creation_flags(CREATE_NO_WINDOW)
                .arg("spotify:localfiles")
                .spawn()
            {
                let _ = fs::remove_file(&dest);
                return Err(format!("Failed to launch Spotify: {error}"));
            }
            return Ok(());
        }

        // Prefer the registered spotify: handler; it works for both the
        // desktop installer and the Microsoft Store package.
        let result = unsafe {
            windows::Win32::UI::Shell::ShellExecuteW(
                None,
                windows::core::w!("open"),
                windows::core::w!("spotify:localfiles"),
                None,
                None,
                windows::Win32::UI::WindowsAndMessaging::SW_SHOWDEFAULT,
            )
        };
        if result.0 as isize > 32 {
            return Ok(());
        }

        if let Some(exe) = find_spotify_executable() {
            if let Err(error) = Command::new(exe)
                .creation_flags(CREATE_NO_WINDOW)
                .arg("spotify:localfiles")
                .spawn()
            {
                let _ = fs::remove_file(&dest);
                return Err(format!("Failed to launch Spotify: {error}"));
            }
            return Ok(());
        }

        let _ = fs::remove_file(&dest);
        return Err("APP_NOT_FOUND:Spotify:https://www.spotify.com/download/".into());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = executable;
        return Err("Opening in Spotify is only supported on Windows.".into());
    }
}

#[cfg(target_os = "windows")]
fn program_files_dirs() -> Vec<String> {
    ["ProgramFiles", "ProgramFiles(x86)"]
        .iter()
        .filter_map(|key| std::env::var(key).ok())
        .filter(|value| !value.is_empty())
        .collect()
}

#[cfg(target_os = "windows")]
fn local_appdata_dir() -> Option<String> {
    std::env::var("LOCALAPPDATA")
        .ok()
        .filter(|value| !value.is_empty())
}

#[cfg(target_os = "windows")]
fn roaming_appdata_dir() -> Option<String> {
    std::env::var("APPDATA")
        .ok()
        .filter(|value| !value.is_empty())
}

#[cfg(target_os = "windows")]
fn find_executable(candidates: Vec<String>, exe_name: &str) -> Option<String> {
    if let Some(found) = candidates
        .into_iter()
        .find(|candidate| Path::new(candidate).is_file())
    {
        return Some(found);
    }
    let path_var = std::env::var("PATH").unwrap_or_default();
    path_var
        .split(';')
        .map(str::trim)
        .filter(|dir| !dir.is_empty() && Path::new(dir).is_absolute())
        .map(|dir| Path::new(dir).join(exe_name))
        .find(|candidate| candidate.is_file())
        .map(|candidate| candidate.to_string_lossy().into_owned())
}

#[cfg(target_os = "windows")]
fn find_acrobat_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        for relative in [
            r"Adobe\Acrobat DC\Acrobat\Acrobat.exe",
            r"Adobe\Acrobat Reader DC\Reader\AcroRd32.exe",
            r"Adobe\Acrobat\Acrobat.exe",
            r"Adobe\Reader 11.0\Reader\AcroRd32.exe",
            r"Adobe\Reader 10.0\Reader\AcroRd32.exe",
        ] {
            candidates.push(format!("{root}\\{relative}"));
        }
    }
    find_executable(candidates, "Acrobat.exe")
}

#[cfg(target_os = "windows")]
fn find_sumatra_executable() -> Option<String> {
    let mut candidates = Vec::new();
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\SumatraPDF\SumatraPDF.exe"));
    }
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\SumatraPDF\SumatraPDF.exe"));
    }
    find_executable(candidates, "SumatraPDF.exe")
}

#[cfg(target_os = "windows")]
fn find_yacreader_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\YACReader\YACReader.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\YACReader\YACReader.exe"));
        candidates.push(format!(r"{local}\Programs\YACReader\YACReader.exe"));
    }
    find_executable(candidates, "YACReader.exe")
}

#[cfg(target_os = "windows")]
fn find_cdisplayex_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\CDisplayEx\CDisplayEx.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\CDisplayEx\CDisplayEx.exe"));
        candidates.push(format!(r"{local}\Programs\CDisplayEx\CDisplayEx.exe"));
    }
    find_executable(candidates, "CDisplayEx.exe")
}

#[cfg(target_os = "windows")]
fn find_comicrack_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\ComicRack\ComicRack.exe"));
    }
    find_executable(candidates, "ComicRack.exe")
}

#[cfg(target_os = "windows")]
fn comic_reader_app() -> Option<(&'static str, String)> {
    if let Some(exe) = find_yacreader_executable() {
        return Some(("yacreader", exe));
    }
    if let Some(exe) = find_cdisplayex_executable() {
        return Some(("cdisplayex", exe));
    }
    if let Some(exe) = find_comicrack_executable() {
        return Some(("comicrack", exe));
    }
    find_sumatra_executable().map(|exe| ("sumatrapdf", exe))
}

#[cfg(target_os = "windows")]
fn find_7zip_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\7-Zip\7zFM.exe"));
    }
    find_executable(candidates, "7zFM.exe")
}

#[cfg(target_os = "windows")]
fn find_winrar_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\WinRAR\WinRAR.exe"));
    }
    find_executable(candidates, "WinRAR.exe")
}

#[cfg(target_os = "windows")]
fn find_nanazip_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\NanaZip\NanaZip.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\NanaZip\NanaZip.exe"));
        candidates.push(format!(r"{local}\Microsoft\WindowsApps\NanaZip.exe"));
    }
    find_executable(candidates, "NanaZip.exe")
}

#[cfg(target_os = "windows")]
fn archiver_app() -> Option<(&'static str, String)> {
    if let Some(exe) = find_7zip_executable() {
        return Some(("7zip", exe));
    }
    if let Some(exe) = find_winrar_executable() {
        return Some(("winrar", exe));
    }
    find_nanazip_executable().map(|exe| ("nanazip", exe))
}

#[cfg(target_os = "windows")]
fn find_word_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        for version in ["Office16", "Office15", "Office14", "Office12"] {
            candidates.push(format!(r"{root}\Microsoft Office\{version}\WINWORD.EXE"));
            candidates.push(format!(
                r"{root}\Microsoft Office\root\{version}\WINWORD.EXE"
            ));
        }
    }
    find_executable(candidates, "WINWORD.EXE")
}

#[cfg(target_os = "windows")]
fn find_libreoffice_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\LibreOffice\program\soffice.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\LibreOffice\program\soffice.exe"));
    }
    find_executable(candidates, "soffice.exe")
}

#[cfg(target_os = "windows")]
fn find_onlyoffice_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(
            r"{root}\ONLYOFFICE\DesktopEditors\DesktopEditors.exe"
        ));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(
            r"{local}\Programs\ONLYOFFICE\DesktopEditors\DesktopEditors.exe"
        ));
    }
    find_executable(candidates, "DesktopEditors.exe")
}

#[cfg(target_os = "windows")]
fn find_wps_executable() -> Option<String> {
    let mut roots = Vec::new();
    if let Some(local) = local_appdata_dir() {
        roots.push(PathBuf::from(local).join("Kingsoft").join("WPS Office"));
    }
    for root in program_files_dirs() {
        roots.push(PathBuf::from(root).join("Kingsoft").join("WPS Office"));
    }
    for root in roots {
        for exe in ["wpspdf.exe", "wps.exe"] {
            let candidate = root.join("office6").join(exe);
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().into_owned());
            }
        }
        if let Ok(entries) = fs::read_dir(&root) {
            for entry in entries.flatten() {
                for exe in ["wpspdf.exe", "wps.exe"] {
                    let candidate = entry.path().join("office6").join(exe);
                    if candidate.is_file() {
                        return Some(candidate.to_string_lossy().into_owned());
                    }
                }
            }
        }
    }
    find_executable(Vec::new(), "wps.exe")
}

#[cfg(target_os = "windows")]
fn find_file_recursive(root: &Path, file_name: &str, depth: u8) -> Option<String> {
    if depth == 0 {
        return None;
    }
    let entries = fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            let matches = path
                .file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.eq_ignore_ascii_case(file_name))
                .unwrap_or(false);
            if matches {
                return Some(path.to_string_lossy().into_owned());
            }
        } else if path.is_dir() {
            if let Some(found) = find_file_recursive(&path, file_name, depth - 1) {
                return Some(found);
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn file_handler_command(extension: &str) -> Option<String> {
    use windows::Win32::UI::Shell::{AssocQueryStringW, ASSOCF_NONE, ASSOCSTR_COMMAND};

    let extension = windows::core::HSTRING::from(extension);
    let verb = windows::core::HSTRING::from("open");
    let mut size = 0u32;
    let result = unsafe {
        AssocQueryStringW(
            ASSOCF_NONE,
            ASSOCSTR_COMMAND,
            &extension,
            &verb,
            None,
            &mut size,
        )
    };
    if result.is_err() || size == 0 {
        return None;
    }
    let mut buffer = vec![0u16; size as usize];
    let result = unsafe {
        AssocQueryStringW(
            ASSOCF_NONE,
            ASSOCSTR_COMMAND,
            &extension,
            &verb,
            Some(windows::core::PWSTR(buffer.as_mut_ptr())),
            &mut size,
        )
    };
    if result.is_err() {
        return None;
    }
    let end = buffer
        .iter()
        .position(|character| *character == 0)
        .unwrap_or(buffer.len());
    Some(String::from_utf16_lossy(&buffer[..end]))
}

#[cfg(target_os = "windows")]
fn default_handler_is_photos(extension: &str) -> bool {
    file_handler_command(extension)
        .map(|command| {
            let command = command.to_lowercase();
            command.contains("photos") || command.contains("microsoft.windows.photos")
        })
        .unwrap_or(false)
}

#[cfg(target_os = "windows")]
fn photos_package_available() -> bool {
    let Some(local) = local_appdata_dir() else {
        return false;
    };
    let packages = Path::new(&local).join("Packages");
    let Ok(entries) = fs::read_dir(packages) else {
        return false;
    };
    entries.flatten().any(|entry| {
        entry
            .file_name()
            .to_string_lossy()
            .starts_with("Microsoft.Windows.Photos_")
    })
}

#[cfg(target_os = "windows")]
fn photos_available() -> bool {
    photos_package_available()
        || [".jpg", ".png", ".mp4", ".mp3"]
            .iter()
            .any(|extension| default_handler_is_photos(extension))
}

#[cfg(target_os = "windows")]
fn find_paint_executable() -> Option<String> {
    find_executable(Vec::new(), "mspaint.exe")
}

#[cfg(target_os = "windows")]
fn find_vlc_executable() -> Option<String> {
    let mut candidates = Vec::new();
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\VideoLAN\VLC\vlc.exe"));
    }
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\VideoLAN\VLC\vlc.exe"));
    }
    find_executable(candidates, "vlc.exe")
}

#[cfg(target_os = "windows")]
fn find_spotify_executable() -> Option<String> {
    let mut candidates = Vec::new();
    if let Some(roaming) = roaming_appdata_dir() {
        candidates.push(format!(r"{roaming}\Spotify\Spotify.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Spotify\Spotify.exe"));
        candidates.push(format!(r"{local}\Programs\Spotify\Spotify.exe"));
        candidates.push(format!(r"{local}\Microsoft\WindowsApps\Spotify.exe"));
    }
    find_executable(candidates, "Spotify.exe")
}

#[cfg(target_os = "windows")]
fn find_irfanview_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\IrfanView\i_view64.exe"));
        candidates.push(format!(r"{root}\IrfanView\i_view32.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\IrfanView\i_view64.exe"));
        candidates.push(format!(r"{local}\Programs\IrfanView\i_view32.exe"));
    }
    find_executable(candidates, "i_view64.exe")
}

#[cfg(target_os = "windows")]
fn find_imageglass_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\ImageGlass\ImageGlass.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\ImageGlass\ImageGlass.exe"));
        candidates.push(format!(r"{local}\ImageGlass\ImageGlass.exe"));
    }
    find_executable(candidates, "ImageGlass.exe")
}

#[cfg(target_os = "windows")]
fn find_photoshop_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        let adobe = Path::new(&root).join("Adobe");
        if let Some(found) = find_file_recursive(&adobe, "Photoshop.exe", 3) {
            candidates.push(found);
        }
    }
    find_executable(candidates, "Photoshop.exe")
}

#[cfg(target_os = "windows")]
fn find_gimp_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\GIMP 3\bin\gimp-3.0.exe"));
        candidates.push(format!(r"{root}\GIMP 2\bin\gimp-2.10.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(
            r"{local}\Programs\GIMP 3\bin\gimp-3.0.exe"
        ));
        candidates.push(format!(
            r"{local}\Programs\GIMP 2\bin\gimp-2.10.exe"
        ));
    }
    find_executable(candidates, "gimp-3.0.exe")
}

#[cfg(target_os = "windows")]
fn find_mpv_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\mpv\mpv.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\mpv\mpv.exe"));
        candidates.push(format!(r"{local}\mpv\mpv.exe"));
    }
    find_executable(candidates, "mpv.exe")
}

#[cfg(target_os = "windows")]
fn find_mpchc_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\MPC-HC\mpc-hc64.exe"));
        candidates.push(format!(r"{root}\MPC-HC\mpc-hc.exe"));
        candidates.push(format!(r"{root}\MPC-HC64\mpc-hc64.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\MPC-HC\mpc-hc64.exe"));
    }
    find_executable(candidates, "mpc-hc64.exe")
}

#[cfg(target_os = "windows")]
fn find_davinci_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(
            r"{root}\Blackmagic Design\DaVinci Resolve\Resolve.exe"
        ));
    }
    find_executable(candidates, "Resolve.exe")
}

#[cfg(target_os = "windows")]
fn find_capcut_executable() -> Option<String> {
    let mut roots = Vec::new();
    if let Some(local) = local_appdata_dir() {
        roots.push(PathBuf::from(&local).join("CapCut"));
        roots.push(PathBuf::from(&local).join("Programs").join("CapCut"));
    }
    for root in program_files_dirs() {
        roots.push(PathBuf::from(root).join("CapCut"));
    }
    for root in roots {
        if let Some(found) = find_file_recursive(&root, "CapCut.exe", 5) {
            return Some(found);
        }
    }
    find_executable(Vec::new(), "CapCut.exe")
}

#[cfg(target_os = "windows")]
fn find_shotcut_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\Shotcut\shotcut.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\Shotcut\shotcut.exe"));
    }
    find_executable(candidates, "shotcut.exe")
}

#[cfg(target_os = "windows")]
fn find_foobar2000_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\foobar2000\foobar2000.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\foobar2000\foobar2000.exe"));
    }
    find_executable(candidates, "foobar2000.exe")
}

#[cfg(target_os = "windows")]
fn find_audacity_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\Audacity\Audacity.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\Audacity\Audacity.exe"));
    }
    find_executable(candidates, "Audacity.exe")
}

#[cfg(target_os = "windows")]
fn find_audition_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        let adobe = Path::new(&root).join("Adobe");
        if let Some(found) = find_file_recursive(&adobe, "Adobe Audition.exe", 3) {
            candidates.push(found);
        }
    }
    find_executable(candidates, "Adobe Audition.exe")
}

#[cfg(target_os = "windows")]
fn find_ocenaudio_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\ocenaudio\ocenaudio.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\ocenaudio\ocenaudio.exe"));
    }
    find_executable(candidates, "ocenaudio.exe")
}

#[cfg(target_os = "windows")]
fn find_foxit_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(
            r"{root}\Foxit Software\Foxit PDF Reader\FoxitPDFReader.exe"
        ));
        candidates.push(format!(
            r"{root}\Foxit Software\Foxit Reader\FoxitReader.exe"
        ));
    }
    find_executable(candidates, "FoxitPDFReader.exe")
}

#[cfg(target_os = "windows")]
fn find_xnviewmp_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\XnViewMP\xnviewmp.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\XnViewMP\xnviewmp.exe"));
    }
    find_executable(candidates, "xnviewmp.exe")
}

#[cfg(target_os = "windows")]
fn find_krita_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\Krita (x64)\bin\krita.exe"));
        candidates.push(format!(r"{root}\Krita\bin\krita.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\Krita\bin\krita.exe"));
    }
    find_executable(candidates, "krita.exe")
}

#[cfg(target_os = "windows")]
fn find_openshot_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(
            r"{root}\OpenShot Video Editor\openshot-qt.exe"
        ));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(
            r"{local}\Programs\OpenShot Video Editor\openshot-qt.exe"
        ));
    }
    find_executable(candidates, "openshot-qt.exe")
}

#[cfg(target_os = "windows")]
fn find_wavepad_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\NCH Software\WavePad\wavepad.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(
            r"{local}\Programs\NCH Software\WavePad\wavepad.exe"
        ));
    }
    find_executable(candidates, "wavepad.exe")
}

#[cfg(target_os = "windows")]
fn find_pdfxchange_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(
            r"{root}\Tracker Software\PDF Editor\PDFXEdit.exe"
        ));
    }
    find_executable(candidates, "PDFXEdit.exe")
}

#[cfg(target_os = "windows")]
fn find_peazip_executable() -> Option<String> {
    let mut candidates = Vec::new();
    for root in program_files_dirs() {
        candidates.push(format!(r"{root}\PeaZip\PeaZip.exe"));
    }
    if let Some(local) = local_appdata_dir() {
        candidates.push(format!(r"{local}\Programs\PeaZip\PeaZip.exe"));
    }
    find_executable(candidates, "PeaZip.exe")
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportAppChoices {
    pub primary: Option<String>,
    pub secondary: Option<String>,
    pub mail_client: Option<String>,
}

const IMAGE_VIEWERS: &[&str] = &["photos", "irfanview", "imageglass", "xnviewmp"];
const IMAGE_EDITORS: &[&str] = &["photoshop", "gimp", "krita", "paint"];
const VIDEO_PLAYERS: &[&str] = &["vlc", "mpv", "mpchc", "photos"];
const VIDEO_EDITORS: &[&str] = &["davinci", "capcut", "shotcut", "openshot"];
const AUDIO_PLAYERS: &[&str] = &["spotify", "vlc", "foobar2000", "photos"];
const AUDIO_EDITORS: &[&str] = &["audacity", "audition", "ocenaudio", "wavepad"];
const PDF_VIEWERS: &[&str] = &["acrobat", "sumatrapdf", "foxit", "pdfxchange"];
const PDF_EDITORS: &[&str] = &["word", "libreoffice", "onlyoffice", "wps"];
const COMIC_READERS: &[&str] = &["yacreader", "cdisplayex", "sumatrapdf", "comicrack"];
const COMIC_ARCHIVERS: &[&str] = &["7zip", "winrar", "nanazip", "peazip"];

#[cfg(target_os = "windows")]
fn app_executable(app: &str) -> Option<String> {
    match app {
        "irfanview" => find_irfanview_executable(),
        "imageglass" => find_imageglass_executable(),
        "xnviewmp" => find_xnviewmp_executable(),
        "photoshop" => find_photoshop_executable(),
        "gimp" => find_gimp_executable(),
        "krita" => find_krita_executable(),
        "paint" => find_paint_executable(),
        "vlc" => find_vlc_executable(),
        "mpv" => find_mpv_executable(),
        "mpchc" => find_mpchc_executable(),
        "davinci" => find_davinci_executable(),
        "capcut" => find_capcut_executable(),
        "shotcut" => find_shotcut_executable(),
        "openshot" => find_openshot_executable(),
        "spotify" => find_spotify_executable(),
        "foobar2000" => find_foobar2000_executable(),
        "audacity" => find_audacity_executable(),
        "audition" => find_audition_executable(),
        "ocenaudio" => find_ocenaudio_executable(),
        "wavepad" => find_wavepad_executable(),
        "acrobat" => find_acrobat_executable(),
        "sumatrapdf" => find_sumatra_executable(),
        "foxit" => find_foxit_executable(),
        "pdfxchange" => find_pdfxchange_executable(),
        "word" => find_word_executable(),
        "libreoffice" => find_libreoffice_executable(),
        "onlyoffice" => find_onlyoffice_executable(),
        "wps" => find_wps_executable(),
        "yacreader" => find_yacreader_executable(),
        "cdisplayex" => find_cdisplayex_executable(),
        "comicrack" => find_comicrack_executable(),
        "7zip" => find_7zip_executable(),
        "winrar" => find_winrar_executable(),
        "nanazip" => find_nanazip_executable(),
        "peazip" => find_peazip_executable(),
        _ => None,
    }
}

#[cfg(target_os = "windows")]
fn spotify_protocol_available() -> bool {
    registry_default_string(
        windows::Win32::System::Registry::HKEY_CLASSES_ROOT,
        r"spotify\shell\open\command",
    )
    .is_some()
}

#[cfg(target_os = "windows")]
fn is_app_available(app: &str) -> bool {
    if app == "photos" {
        return photos_available();
    }
    if app == "spotify" {
        return find_spotify_executable().is_some() || spotify_protocol_available();
    }
    app_executable(app).is_some()
}

#[cfg(target_os = "windows")]
fn app_install_info(app: &str) -> Option<(&'static str, &'static str)> {
    Some(match app {
        "irfanview" => ("IrfanView", "https://www.irfanview.com/"),
        "imageglass" => ("ImageGlass", "https://imageglass.org/"),
        "xnviewmp" => ("XnView MP", "https://www.xnview.com/en/xnviewmp/"),
        "photoshop" => ("Photoshop", "https://www.adobe.com/products/photoshop.html"),
        "gimp" => ("GIMP", "https://www.gimp.org/downloads/"),
        "krita" => ("Krita", "https://krita.org/en/download/"),
        "paint" => ("Paint", "https://apps.microsoft.com/detail/9pcfs5b6t72h"),
        "vlc" => ("VLC", "https://www.videolan.org/vlc/"),
        "mpv" => ("MPV", "https://mpv.io/installation/"),
        "mpchc" => ("MPC-HC", "https://github.com/clsid2/mpc-hc/releases"),
        "davinci" => (
            "DaVinci Resolve",
            "https://www.blackmagicdesign.com/products/davinciresolve",
        ),
        "capcut" => ("CapCut", "https://www.capcut.com/download"),
        "shotcut" => ("Shotcut", "https://shotcut.org/download/"),
        "openshot" => ("OpenShot", "https://www.openshot.org/download/"),
        "spotify" => ("Spotify", "https://www.spotify.com/download/"),
        "foobar2000" => ("foobar2000", "https://www.foobar2000.org/download"),
        "audacity" => ("Audacity", "https://www.audacityteam.org/download/"),
        "audition" => ("Adobe Audition", "https://www.adobe.com/products/audition.html"),
        "ocenaudio" => ("ocenaudio", "https://www.ocenaudio.com/en/download"),
        "wavepad" => ("WavePad", "https://www.nch.com.au/wavepad/"),
        "acrobat" => ("Acrobat", "https://get.adobe.com/reader/"),
        "sumatrapdf" => (
            "SumatraPDF",
            "https://www.sumatrapdfreader.org/download-free-pdf-viewer",
        ),
        "foxit" => ("Foxit Reader", "https://www.foxit.com/pdf-reader/"),
        "pdfxchange" => (
            "PDF-XChange Editor",
            "https://www.pdf-xchange.com/product/pdf-xchange-editor",
        ),
        "word" => ("Word", "https://www.microsoft.com/microsoft-365/word"),
        "libreoffice" => ("LibreOffice", "https://www.libreoffice.org/download/"),
        "onlyoffice" => (
            "OnlyOffice",
            "https://www.onlyoffice.com/download-desktop.aspx",
        ),
        "wps" => ("WPS Office", "https://www.wps.com/download/"),
        "yacreader" => ("YACReader", "https://www.yacreader.com/"),
        "cdisplayex" => ("CDisplayEx", "https://www.cdisplayex.com/"),
        "comicrack" => ("ComicRack", "https://comicrack.cyolito.com/"),
        "7zip" => ("7-Zip", "https://www.7-zip.org/download.html"),
        "winrar" => ("WinRAR", "https://www.win-rar.com/download.html"),
        "nanazip" => ("NanaZip", "https://github.com/M2Team/NanaZip/releases"),
        "peazip" => ("PeaZip", "https://peazip.github.io/"),
        _ => return None,
    })
}

#[tauri::command]
pub async fn detect_export_apps(kind: String) -> Result<ExportAppChoices, String> {
    tauri::async_runtime::spawn_blocking(move || detect_export_apps_sync(kind))
        .await
        .map_err(|e| format!("Thread join error: {e}"))
}

fn detect_export_apps_sync(kind: String) -> ExportAppChoices {
    #[cfg(target_os = "windows")]
    {
        let (primary_ids, secondary_ids) = match kind.as_str() {
            "image" => (IMAGE_VIEWERS, IMAGE_EDITORS),
            "video" => (VIDEO_PLAYERS, VIDEO_EDITORS),
            "audio" => (AUDIO_PLAYERS, AUDIO_EDITORS),
            "pdf" => (PDF_VIEWERS, PDF_EDITORS),
            "comic" => (COMIC_READERS, COMIC_ARCHIVERS),
            _ => (&[][..], &[][..]),
        };
        let primary = primary_ids
            .iter()
            .find(|id| is_app_available(id))
            .map(|id| id.to_string());
        let secondary = secondary_ids
            .iter()
            .find(|id| is_app_available(id))
            .map(|id| id.to_string());
        ExportAppChoices {
            primary,
            secondary,
            mail_client: default_mail_client(),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        ExportAppChoices {
            primary: None,
            secondary: None,
            mail_client: None,
        }
    }
}

#[cfg(target_os = "windows")]
fn launch_with_file(executable: &str, path: &str, app_label: &str) -> Result<(), String> {
    Command::new(executable)
        .creation_flags(CREATE_NO_WINDOW)
        .arg(path)
        .spawn()
        .map_err(|e| format!("Failed to launch {app_label}: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn open_in_document_app(path: String, app: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    ensure_allowed_external_extension(&p)?;
    #[cfg(target_os = "windows")]
    {
        match app.as_str() {
            "photos" => return open_in_default_app(path),
            "spotify" => return open_in_spotify_sync(path, None),
            "paint" => return open_in_paint(path, None),
            "vlc" => return open_in_vlc(path, None),
            "comic_reader" => {
                let (label, exe) = comic_reader_app().ok_or_else(|| {
                    "APP_NOT_FOUND:Comic reader:https://www.sumatrapdfreader.org/download-free-pdf-viewer"
                        .to_string()
                })?;
                launch_with_file(&exe, &path, label)?;
                return Ok(());
            }
            "archiver" => {
                let (label, exe) = archiver_app().ok_or_else(|| {
                    "APP_NOT_FOUND:Archiver:https://www.7-zip.org/download.html".to_string()
                })?;
                launch_with_file(&exe, &path, label)?;
                return Ok(());
            }
            _ => {}
        }
        let (label, url) =
            app_install_info(&app).ok_or_else(|| format!("Unknown app: {app}"))?;
        let exe = app_executable(&app).ok_or_else(|| format!("APP_NOT_FOUND:{label}:{url}"))?;
        launch_with_file(&exe, &path, label)?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        return Err("Opening documents is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn is_vyu_executable(path: String) -> bool {
    let Ok(current) = std::env::current_exe() else {
        return false;
    };
    let Ok(current) = std::fs::canonicalize(current) else {
        return false;
    };
    let Ok(candidate) = std::fs::canonicalize(path) else {
        return false;
    };
    candidate
        .to_string_lossy()
        .eq_ignore_ascii_case(&current.to_string_lossy())
}

#[tauri::command]
pub fn open_in_custom_app(path: String, executable: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    ensure_allowed_external_extension(&p)?;
    #[cfg(target_os = "windows")]
    {
        let exe = PathBuf::from(&executable);
        if !exe.is_file() {
            return Err("Custom app not found".into());
        }
        let label = exe
            .file_stem()
            .and_then(|name| name.to_str())
            .unwrap_or("App")
            .to_string();
        let exe_path = exe.to_string_lossy().into_owned();
        launch_with_file(&exe_path, &path, &label)?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = executable;
        return Err("Opening in a custom app is only supported on Windows.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn open_with_dialog(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File does not exist".into());
    }
    ensure_allowed_external_extension(&p)?;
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

fn exif_text(exif: &exif::Exif, tag: exif::Tag) -> Option<String> {
    exif.get_field(tag, exif::In::PRIMARY)
        .map(|field| field.display_value().with_unit(exif).to_string())
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn read_exif_info(path: &Path) -> Option<crate::types::ExifInfo> {
    let file = fs::File::open(path).ok()?;
    let mut reader = std::io::BufReader::new(file);
    let exif = exif::Reader::new()
        .read_from_container(&mut reader)
        .ok()?;

    let camera = match (
        exif_text(&exif, exif::Tag::Make),
        exif_text(&exif, exif::Tag::Model),
    ) {
        (Some(make), Some(model)) => {
            if model.to_lowercase().contains(&make.to_lowercase()) {
                Some(model)
            } else {
                Some(format!("{make} {model}"))
            }
        }
        (Some(make), None) => Some(make),
        (None, model) => model,
    };
    let gps = match (
        exif_text(&exif, exif::Tag::GPSLatitude),
        exif_text(&exif, exif::Tag::GPSLongitude),
    ) {
        (Some(lat), Some(lon)) => {
            let lat_ref = exif_text(&exif, exif::Tag::GPSLatitudeRef)
                .map(|value| format!(" {value}"))
                .unwrap_or_default();
            let lon_ref = exif_text(&exif, exif::Tag::GPSLongitudeRef)
                .map(|value| format!(" {value}"))
                .unwrap_or_default();
            Some(format!("{lat}{lat_ref}, {lon}{lon_ref}"))
        }
        _ => None,
    };

    let info = crate::types::ExifInfo {
        camera,
        lens: exif_text(&exif, exif::Tag::LensModel),
        iso: exif_text(&exif, exif::Tag::PhotographicSensitivity),
        aperture: exif_text(&exif, exif::Tag::FNumber),
        shutter: exif_text(&exif, exif::Tag::ExposureTime),
        focal_length: exif_text(&exif, exif::Tag::FocalLength),
        date_taken: exif_text(&exif, exif::Tag::DateTimeOriginal)
            .or_else(|| exif_text(&exif, exif::Tag::DateTime)),
        gps,
    };

    if info.camera.is_none()
        && info.lens.is_none()
        && info.iso.is_none()
        && info.aperture.is_none()
        && info.shutter.is_none()
        && info.focal_length.is_none()
        && info.date_taken.is_none()
        && info.gps.is_none()
    {
        None
    } else {
        Some(info)
    }
}

fn tag_value(tags: Option<&serde_json::Value>, key: &str) -> Option<String> {
    tags.and_then(|tags| tags.as_object())
        .and_then(|tags| {
            tags.iter()
                .find(|(name, _)| name.eq_ignore_ascii_case(key))
                .and_then(|(_, value)| value.as_str())
        })
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

#[tauri::command]
pub async fn get_audio_tags(path: String) -> Result<crate::types::AudioTagInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !Path::new(&path).is_file() {
            return Err("File does not exist".into());
        }

        let output = ffprobe_command()
            .args([
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                &path,
            ])
            .output()
            .map_err(|e| format!("ffprobe not available: {e}"))?;

        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }

        let value: serde_json::Value = serde_json::from_slice(&output.stdout)
            .map_err(|e| format!("Invalid ffprobe output: {e}"))?;
        let format_tags = value.get("format").and_then(|format| format.get("tags"));
        let stream_tags = value
            .get("streams")
            .and_then(|streams| streams.as_array())
            .and_then(|streams| {
                streams.iter().find(|stream| {
                    stream.get("codec_type").and_then(|kind| kind.as_str()) == Some("audio")
                })
            })
            .and_then(|stream| stream.get("tags"));
        let pick = |key: &str| {
            tag_value(format_tags, key).or_else(|| tag_value(stream_tags, key))
        };

        Ok(crate::types::AudioTagInfo {
            title: pick("title"),
            artist: pick("artist").or_else(|| pick("album_artist")),
            album: pick("album"),
            year: pick("date")
                .or_else(|| pick("year"))
                .map(|value| value.chars().take(4).collect::<String>())
                .filter(|value| !value.is_empty()),
            genre: pick("genre"),
            track: pick("track")
                .map(|value| value.split('/').next().unwrap_or("").trim().to_string())
                .filter(|value| !value.is_empty()),
        })
    })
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

    let ext = p
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let exif = if IMAGE_EXTS_RUST.contains(&ext.as_str()) {
        read_exif_info(&p)
    } else {
        None
    };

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
        bit_rate: value
            .get("format")
            .and_then(|f| f.get("bit_rate"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        sample_rate: audio_stream
            .and_then(|s| s.get("sample_rate"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        channels: audio_stream
            .and_then(|s| s.get("channels"))
            .and_then(|n| n.as_u64())
            .map(|n| n.to_string()),
        channel_layout: audio_stream
            .and_then(|s| s.get("channel_layout"))
            .and_then(|n| n.as_str())
            .map(|s| s.to_string()),
        exif,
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

#[cfg(test)]
mod tests {
    use super::{ensure_allowed_external_extension, ensure_audio_extension};
    use std::path::Path;

    #[test]
    fn external_allowlist_permits_media_docs_comics_and_playlists() {
        for name in [
            "photo.jpg",
            "vector.svg",
            "clip.mp4",
            "song.flac",
            "doc.pdf",
            "issue.cbz",
            "queue.m3u8",
        ] {
            assert!(
                ensure_allowed_external_extension(Path::new(name)).is_ok(),
                "{name} should be allowed"
            );
        }
    }

    #[test]
    fn external_allowlist_rejects_executables_and_scripts() {
        for name in [
            "run.exe",
            "run.bat",
            "run.cmd",
            "run.ps1",
            "link.lnk",
            "script.vbs",
            "page.html",
            "noext",
        ] {
            assert!(
                ensure_allowed_external_extension(Path::new(name)).is_err(),
                "{name} should be rejected"
            );
        }
    }

    #[test]
    fn spotify_check_allows_audio_only() {
        assert!(ensure_audio_extension(Path::new("track.mp3")).is_ok());
        assert!(ensure_audio_extension(Path::new("track.FLAC")).is_ok());
        assert!(ensure_audio_extension(Path::new("movie.mp4")).is_err());
        assert!(ensure_audio_extension(Path::new("run.exe")).is_err());
    }
}
