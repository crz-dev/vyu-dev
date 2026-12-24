use serde::Serialize;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;
use uuid::Uuid;

use crate::constants::{AUDIO_EXTS_RUST, IMAGE_EXTS_RUST, VIDEO_EXTS_RUST};

const MAX_CONCURRENT_CONNECTIONS: usize = 4;

#[derive(Default)]
pub struct PhoneShareState {
    session: Mutex<Option<PhoneSession>>,
}

struct PhoneSession {
    stop: Arc<AtomicBool>,
}

impl Drop for PhoneSession {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

struct ActiveConnection(Arc<AtomicUsize>);

impl Drop for ActiveConnection {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhoneShareInfo {
    pub url: String,
    pub qr_svg: String,
}

#[tauri::command]
pub fn start_phone_share(
    state: tauri::State<'_, PhoneShareState>,
    file_path: String,
) -> Result<PhoneShareInfo, String> {
    let path = std::fs::canonicalize(&file_path).map_err(|_| "FILE_NOT_FOUND")?;
    if !path.is_file() {
        return Err("FILE_NOT_FOUND".into());
    }
    if !share_allowed(&path) {
        return Err("FILE_TYPE_NOT_ALLOWED".into());
    }

    let ip = lan_ipv4().ok_or("NO_LAN")?;
    let listener = TcpListener::bind((ip, 0))
        .map_err(|e| format!("Could not start phone sharing: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Could not start phone sharing: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Could not start phone sharing: {e}"))?
        .port();

    // 256 bits of unguessable path. The link is the only credential.
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let url = format!("http://{ip}:{port}/{token}");
    let qr_svg = qr_svg(&url)?;

    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut session = state
            .session
            .lock()
            .map_err(|_| "Phone sharing state is unavailable".to_string())?;
        if let Some(previous) = session.take() {
            previous.stop.store(true, Ordering::Relaxed);
        }
        *session = Some(PhoneSession { stop: stop.clone() });
    }

    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let content_type = content_type(&path).to_string();
    let thread_token = token.clone();
    thread::spawn(move || {
        serve(listener, path, thread_token, file_name, content_type, stop);
    });

    Ok(PhoneShareInfo { url, qr_svg })
}

#[tauri::command]
pub fn stop_phone_share(state: tauri::State<'_, PhoneShareState>) {
    if let Ok(mut session) = state.session.lock() {
        if let Some(current) = session.take() {
            current.stop.store(true, Ordering::Relaxed);
        }
    }
}

fn lan_ipv4() -> Option<Ipv4Addr> {
    let mut private = Vec::new();

    for interface in if_addrs::get_if_addrs().ok()? {
        let if_addrs::IfAddr::V4(address) = interface.addr else {
            continue;
        };
        let ip = address.ip;
        if ip.is_loopback() || ip.is_link_local() || ip.is_unspecified() {
            continue;
        }

        if ip.is_private() || is_cgnat(ip) {
            let name = interface.name.to_ascii_lowercase();
            let virtual_adapter = [
                "vEthernet",
                "virtual",
                "vmware",
                "virtualbox",
                "hyper-v",
                "tailscale",
                "zerotier",
                "wireguard",
                "vpn",
                "loopback",
            ]
            .iter()
            .any(|needle| name.contains(&needle.to_ascii_lowercase()));
            if !virtual_adapter {
                let physical_lan = ["wi-fi", "wifi", "wlan", "ethernet", "lan"]
                    .iter()
                    .any(|needle| name.contains(needle));
                if physical_lan {
                    return Some(ip);
                }
                private.push(ip);
            }
        }
    }

    private.into_iter().next()
}

fn qr_svg(url: &str) -> Result<String, String> {
    use qrcode::render::svg;

    let code = qrcode::QrCode::with_error_correction_level(url.as_bytes(), qrcode::EcLevel::M)
        .map_err(|e| format!("Could not create QR code: {e}"))?;

    Ok(code
        .render::<svg::Color>()
        .min_dimensions(240, 240)
        .quiet_zone(true)
        .dark_color(svg::Color("#101114"))
        .light_color(svg::Color("#ffffff"))
        .build())
}

fn serve(
    listener: TcpListener,
    path: PathBuf,
    token: String,
    file_name: String,
    content_type: String,
    stop: Arc<AtomicBool>,
) {
    let expected = format!("/{token}");
    let active = Arc::new(AtomicUsize::new(0));

    while !stop.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok((stream, peer)) => {
                if !is_lan_peer(peer.ip()) {
                    let _ = respond(&stream, "404 Not Found", "Not found");
                    continue;
                }
                if active.fetch_add(1, Ordering::Relaxed) >= MAX_CONCURRENT_CONNECTIONS {
                    active.fetch_sub(1, Ordering::Relaxed);
                    let _ = respond(&stream, "503 Service Unavailable", "Busy");
                    continue;
                }

                let path = path.clone();
                let expected = expected.clone();
                let file_name = file_name.clone();
                let content_type = content_type.clone();
                let stop = stop.clone();
                let active = active.clone();
                thread::spawn(move || {
                    let _guard = ActiveConnection(active);
                    handle_connection(stream, &path, &expected, &file_name, &content_type, &stop);
                });
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(50));
            }
            Err(_) => break,
        }
    }
}

fn is_lan_peer(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => ip.is_loopback() || ip.is_private() || is_cgnat(ip),
        IpAddr::V6(ip) => ip.is_loopback(),
    }
}

fn is_cgnat(ip: Ipv4Addr) -> bool {
    let octets = ip.octets();
    octets[0] == 100 && (octets[1] & 0b1100_0000) == 64
}

fn handle_connection(
    mut stream: TcpStream,
    path: &Path,
    expected: &str,
    file_name: &str,
    content_type: &str,
    stop: &AtomicBool,
) {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));

    let mut request = Vec::new();
    let mut buffer = [0u8; 1024];
    loop {
        match stream.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => {
                request.extend_from_slice(&buffer[..read]);
                if request.windows(4).any(|window| window == b"\r\n\r\n") || request.len() > 8192 {
                    break;
                }
            }
            Err(_) => return,
        }
    }

    let request = String::from_utf8_lossy(&request);
    let mut parts = request.lines().next().unwrap_or("").split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let target_path = target.split('?').next().unwrap_or("");

    if (method != "GET" && method != "HEAD") || target_path != expected {
        let _ = respond(&stream, "404 Not Found", "Not found");
        return;
    }
    if stop.load(Ordering::Relaxed) {
        return;
    }

    let Ok(metadata) = std::fs::metadata(path) else {
        let _ = respond(&stream, "404 Not Found", "Not found");
        return;
    };
    let Ok(mut file) = std::fs::File::open(path) else {
        let _ = respond(&stream, "404 Not Found", "Not found");
        return;
    };

    let headers = format!(
        "HTTP/1.1 200 OK\r\n\
Content-Type: {content_type}\r\n\
Content-Length: {}\r\n\
Content-Disposition: {}\r\n\
Cache-Control: no-store\r\n\
X-Content-Type-Options: nosniff\r\n\
Referrer-Policy: no-referrer\r\n\
Connection: close\r\n\
\r\n",
        metadata.len(),
        content_disposition(file_name)
    );

    if stream.write_all(headers.as_bytes()).is_err() || method == "HEAD" {
        return;
    }

    let mut buffer = [0u8; 64 * 1024];
    loop {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        match file.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => {
                if stream.write_all(&buffer[..read]).is_err() {
                    break;
                }
            }
            Err(_) => break,
        }
    }
}

fn respond(mut stream: &TcpStream, status: &str, body: &str) -> std::io::Result<()> {
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let response = format!(
        "HTTP/1.1 {status}\r\n\
Content-Type: text/plain; charset=utf-8\r\n\
Content-Length: {}\r\n\
Cache-Control: no-store\r\n\
Connection: close\r\n\
\r\n{body}",
        body.len()
    );
    stream.write_all(response.as_bytes())
}

fn content_disposition(file_name: &str) -> String {
    let fallback: String = file_name
        .chars()
        .map(|character| {
            if character.is_ascii()
                && !character.is_ascii_control()
                && character != '"'
                && character != '\\'
            {
                character
            } else {
                '_'
            }
        })
        .collect();
    let encoded: String = file_name
        .bytes()
        .map(|byte| {
            if byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_' | b'~') {
                (byte as char).to_string()
            } else {
                format!("%{byte:02X}")
            }
        })
        .collect();

    format!("attachment; filename=\"{fallback}\"; filename*=UTF-8''{encoded}")
}

fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .map(|extension| extension.to_string_lossy().to_ascii_lowercase())
        .as_deref()
    {
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("flac") => "audio/flac",
        Some("m4a" | "alac") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("ogg" | "oga" | "opus") => "audio/ogg",
        Some("wma") => "audio/x-ms-wma",
        Some("aiff" | "aif") => "audio/aiff",
        Some("ape") => "audio/x-ape",
        Some("wv") => "audio/x-wavpack",
        Some("dsf") => "audio/x-dsf",
        Some("dff") => "audio/x-dff",
        Some("ac3") => "audio/ac3",
        Some("dts") => "audio/vnd.dts",
        Some("amr") => "audio/amr",
        Some("caf") => "audio/x-caf",
        Some("au") => "audio/basic",
        Some("mpc") => "audio/x-musepack",
        Some("tta") => "audio/x-tta",
        Some("mka") => "audio/x-matroska",
        Some("pdf") => "application/pdf",
        Some("jpg" | "jpeg" | "jfif") => "image/jpeg",
        Some("png") => "image/png",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("avif") => "image/avif",
        Some("tiff" | "tif") => "image/tiff",
        Some("psd") => "image/vnd.adobe.photoshop",
        Some("jxl") => "image/jxl",
        Some("heic") => "image/heic",
        Some("heif") => "image/heif",
        Some("tga") => "image/x-tga",
        Some("dds") => "image/vnd-ms.dds",
        Some("exr") => "image/x-exr",
        Some("hdr") => "image/vnd.radiance",
        Some("qoi") => "image/qoi",
        Some("jp2") => "image/jp2",
        Some("pcx") => "image/x-pcx",
        Some("ppm") => "image/x-portable-pixmap",
        Some("pgm") => "image/x-portable-graymap",
        Some("pbm") => "image/x-portable-bitmap",
        Some("mp4" | "m4v") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        Some("avi" | "divx") => "video/x-msvideo",
        Some("mov") => "video/quicktime",
        Some("wmv") => "video/x-ms-wmv",
        Some("mpeg" | "mpg") => "video/mpeg",
        Some("ts" | "m2ts" | "mts") => "video/mp2t",
        Some("flv") => "video/x-flv",
        Some("3gp") => "video/3gpp",
        Some("ogv") => "video/ogg",
        Some("mxf") => "application/mxf",
        Some("rm" | "rmvb") => "application/vnd.rn-realmedia",
        Some("asf") => "video/x-ms-asf",
        Some("vob") => "video/dvd",
        _ => "application/octet-stream",
    }
}

/// Phone sharing only serves media Vyu can open, so the allowlist mirrors the
/// supported image, video, audio, and document extensions.
fn share_allowed(path: &Path) -> bool {
    let extension = path
        .extension()
        .map(|extension| extension.to_string_lossy().to_ascii_lowercase());
    match extension.as_deref() {
        Some("pdf") => true,
        Some(extension) => {
            AUDIO_EXTS_RUST.contains(&extension)
                || IMAGE_EXTS_RUST.contains(&extension)
                || VIDEO_EXTS_RUST.contains(&extension)
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_link_token_is_long_and_hex() {
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());

        assert_eq!(token.len(), 64);
        assert!(token.chars().all(|character| character.is_ascii_hexdigit()));
    }

    #[test]
    fn the_disposition_keeps_a_plain_name() {
        assert_eq!(
            content_disposition("track.mp3"),
            "attachment; filename=\"track.mp3\"; filename*=UTF-8''track.mp3"
        );
    }

    #[test]
    fn the_disposition_encodes_non_ascii_names() {
        let disposition = content_disposition("café.mp3");

        assert!(disposition.contains("filename=\"caf_.mp3\""));
        assert!(disposition.contains("filename*=UTF-8''caf%C3%A9.mp3"));
    }

    #[test]
    fn common_audio_types_are_named() {
        assert_eq!(content_type(Path::new("song.mp3")), "audio/mpeg");
        assert_eq!(content_type(Path::new("song.flac")), "audio/flac");
        assert_eq!(content_type(Path::new("book.pdf")), "application/pdf");
        assert_eq!(content_type(Path::new("image.png")), "image/png");
        assert_eq!(content_type(Path::new("movie.mp4")), "video/mp4");
        assert_eq!(
            content_type(Path::new("track.unknown")),
            "application/octet-stream"
        );
    }

    #[test]
    fn only_supported_media_files_can_be_shared() {
        assert!(share_allowed(Path::new("song.mp3")));
        assert!(share_allowed(Path::new("SONG.FLAC")));
        assert!(share_allowed(Path::new("book.pdf")));
        assert!(share_allowed(Path::new("movie.mp4")));
        assert!(share_allowed(Path::new("clip.MKV")));
        assert!(share_allowed(Path::new("image.png")));
        assert!(share_allowed(Path::new("PHOTO.JPG")));
        assert!(!share_allowed(Path::new("script.exe")));
        assert!(!share_allowed(Path::new("README")));
    }

    #[test]
    fn the_qr_code_is_svg() {
        let url = format!("http://192.168.1.2:43210/{}", "a".repeat(64));
        let svg = qr_svg(&url).unwrap();

        assert!(svg.contains("<svg"));
        assert!(svg.contains("</svg>"));
    }

    #[test]
    fn only_the_token_path_is_served() {
        let path =
            std::env::temp_dir().join(format!("vyu-phone-test-{}.txt", Uuid::new_v4().simple()));
        std::fs::write(&path, b"served").unwrap();

        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let stop = Arc::new(AtomicBool::new(false));
        let token = "a".repeat(64);
        let thread_stop = stop.clone();
        let thread_path = path.clone();
        let thread_token = token.clone();
        thread::spawn(move || {
            serve(
                listener,
                thread_path,
                thread_token,
                "track.txt".into(),
                "text/plain".into(),
                thread_stop,
            );
        });

        let body = ureq::get(&format!("http://127.0.0.1:{port}/{token}"))
            .call()
            .unwrap()
            .into_string()
            .unwrap();
        assert_eq!(body, "served");

        let missing = ureq::get(&format!("http://127.0.0.1:{port}/wrong")).call();
        assert!(missing.is_err());

        stop.store(true, Ordering::Relaxed);
        let _ = std::fs::remove_file(path);
    }
}
