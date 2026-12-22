// Network and NAS sources. WebView2 cannot open RTSP/RTMP/UDP or FTP addresses,
// so live streams are relayed through the bundled FFmpeg into a local HLS
// playlist, while a loopback HTTP server exposes relay playlists and FTP/UNC
// files with byte ranges (seeking). SMB shares are addressed through normal
// Windows UNC paths and use the signed-in account (or credentials in the URL).

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
use uuid::Uuid;

use crate::constants::{
    AUDIO_EXTS_RUST, COMIC_EXTS_RUST, DOCUMENT_EXTS_RUST, IMAGE_EXTS_RUST, VIDEO_EXTS_RUST,
};
use crate::util::{ffmpeg_command, ffprobe_command};

const FTP_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const FTP_IO_TIMEOUT: Duration = Duration::from_secs(20);
const PROBE_TIMEOUT: Duration = Duration::from_secs(15);
const RELAY_START_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_DIRECTORY_ENTRIES: usize = 5000;
const MAX_FTP_LINE_BYTES: usize = 16 * 1024;
const MAX_FTP_MULTILINE_LINES: usize = 256;
const MAX_FTP_LIST_BYTES: u64 = 16 * 1024 * 1024;
const MAX_HTTP_LINE_BYTES: usize = 8 * 1024;
const MAX_HTTP_HEADERS: usize = 64;
/// The loopback server only feeds one app, so a small fixed pool is enough.
/// Excess connections are closed instead of spawning unbounded threads.
const MAX_CONCURRENT_CONNECTIONS: usize = 8;
/// Loopback file URLs stay valid while they keep being used. Once playback
/// moves on, requests stop and the token is pruned on the next lookup.
const FILE_URL_TTL: Duration = Duration::from_secs(6 * 60 * 60);
/// Webview origins allowed to reuse the loopback server.
const APP_ORIGINS: &[&str] = &[
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
];
#[cfg(debug_assertions)]
const DEV_APP_ORIGINS: &[&str] = &["http://localhost:1420", "http://127.0.0.1:1420"];
#[cfg(not(debug_assertions))]
const DEV_APP_ORIGINS: &[&str] = &[];

#[cfg(target_os = "windows")]
use windows::core::{HSTRING, PWSTR};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::NO_ERROR;
#[cfg(target_os = "windows")]
use windows::Win32::NetworkManagement::WNet::{
    WNetAddConnection2W, CONNECT_TEMPORARY, NETRESOURCEW, RESOURCETYPE_DISK,
};

#[derive(Default)]
pub struct NetworkState {
    inner: Arc<Mutex<NetworkInner>>,
}

struct ActiveConnection(Arc<AtomicUsize>);

impl Drop for ActiveConnection {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

impl NetworkState {
    /// Registers a raw audio-CD track and returns its loopback WAV URL. The
    /// track is served on demand, so no temporary audio file is created.
    pub(crate) fn cdda_file_url(
        &self,
        track: crate::commands::optical::CddaTrack,
    ) -> Result<String, String> {
        let token = register_file(&self.inner, FileSource::Cdda(track.clone()))?;
        let port = ensure_server(&self.inner)?;
        Ok(format!(
            "http://127.0.0.1:{port}/file/{token}/track-{}.wav",
            track.track_number
        ))
    }
}

#[derive(Default)]
struct NetworkInner {
    port: Option<u16>,
    files: HashMap<String, RegisteredFile>,
    /// Credentials are kept backend-side so links shown in the UI never carry
    /// a network-share login.
    credentials: Vec<StoredCredentials>,
    streams: HashMap<String, StreamSession>,
    recording: Option<RecordingSession>,
}

struct RegisteredFile {
    source: FileSource,
    expires_at: Instant,
}

struct StoredCredentials {
    scheme: String,
    host: String,
    port: Option<u16>,
    path_prefix: String,
    user: String,
    pass: String,
}

struct StreamSession {
    child: Child,
    dir: PathBuf,
}

impl Drop for StreamSession {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = fs::remove_dir_all(&self.dir);
    }
}

struct RecordingSession {
    child: Child,
}

impl Drop for RecordingSession {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Clone)]
enum FileSource {
    Local(PathBuf),
    Ftp(FtpLocation),
    Cdda(crate::commands::optical::CddaTrack),
}

#[derive(Clone)]
struct FtpLocation {
    host: String,
    port: u16,
    user: String,
    pass: String,
    path: String,
    size: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkEntry {
    pub name: String,
    pub url: String,
    pub is_dir: bool,
    pub size: Option<u64>,
    pub modified_ms: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkResolved {
    /// `path` (UNC), `url` (relay/HTTP server) or `directory`.
    pub kind: String,
    pub path: Option<String>,
    pub url: Option<String>,
    pub session_id: Option<String>,
    pub live: bool,
    pub media_kind: String,
    pub name: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MediaKind {
    Video,
    Audio,
    Image,
    Document,
    Comic,
}

impl MediaKind {
    fn as_str(self) -> &'static str {
        match self {
            MediaKind::Video => "video",
            MediaKind::Audio => "audio",
            MediaKind::Image => "image",
            MediaKind::Document => "document",
            MediaKind::Comic => "comic",
        }
    }
}

struct NetworkUrl {
    scheme: String,
    /// Raw authority, including optional userinfo and port.
    authority: String,
    /// Raw path beginning with `/`.
    path: String,
}

// ── URL helpers ──

fn split_network_url(raw: &str) -> Result<NetworkUrl, String> {
    let trimmed = raw.trim();
    let (scheme, rest) = trimmed
        .split_once("://")
        .ok_or_else(|| "Address must include a protocol".to_string())?;
    let scheme = scheme.to_ascii_lowercase();
    let (authority, path) = match rest.find('/') {
        Some(index) => (&rest[..index], &rest[index..]),
        None => (rest, "/"),
    };
    if authority.is_empty() {
        return Err("Address is missing a server name".to_string());
    }
    Ok(NetworkUrl {
        scheme,
        authority: authority.to_string(),
        path: path.to_string(),
    })
}

fn sanitized_authority(authority: &str) -> &str {
    authority
        .rsplit_once('@')
        .map(|(_, host)| host)
        .unwrap_or(authority)
}

fn join_network_url(base: &NetworkUrl, name: &str) -> String {
    let path = base.path.trim_end_matches('/');
    let encoded = encode_path_segment(name);
    let authority = sanitized_authority(&base.authority);
    if path.is_empty() {
        format!("{}://{}/{}", base.scheme, authority, encoded)
    } else {
        format!("{}://{}{}/{}", base.scheme, authority, path, encoded)
    }
}

fn trim_path_prefix(path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() {
        "/".to_string()
    } else {
        trimmed.to_string()
    }
}

fn remember_credentials(inner: &Arc<Mutex<NetworkInner>>, url: &NetworkUrl) -> Result<(), String> {
    let (credentials, host, port) = split_authority(&url.authority);
    let Some((user, pass)) = credentials else {
        return Ok(());
    };
    if user.is_empty() {
        return Ok(());
    }
    let scheme = url.scheme.clone();
    let host = host.to_ascii_lowercase();
    let path_prefix = trim_path_prefix(&url.path);
    let mut guard = inner
        .lock()
        .map_err(|_| "Network state is unavailable".to_string())?;
    guard.credentials.retain(|entry| {
        !(entry.scheme == scheme
            && entry.host == host
            && entry.port == port
            && entry.path_prefix == path_prefix)
    });
    guard.credentials.push(StoredCredentials {
        scheme,
        host,
        port,
        path_prefix,
        user,
        pass,
    });
    if guard.credentials.len() > 64 {
        guard.credentials.remove(0);
    }
    Ok(())
}

fn lookup_credentials(
    inner: &Arc<Mutex<NetworkInner>>,
    url: &NetworkUrl,
) -> Result<Option<(String, String)>, String> {
    let (_, host, port) = split_authority(&url.authority);
    let host = host.to_ascii_lowercase();
    let path = trim_path_prefix(&url.path);
    let guard = inner
        .lock()
        .map_err(|_| "Network state is unavailable".to_string())?;
    let mut best: Option<(usize, &StoredCredentials)> = None;
    for entry in &guard.credentials {
        if entry.scheme != url.scheme || entry.host != host || entry.port != port {
            continue;
        }
        let matches = entry.path_prefix == "/"
            || path == entry.path_prefix
            || path.starts_with(&format!("{}/", entry.path_prefix));
        if !matches {
            continue;
        }
        let length = entry.path_prefix.len();
        if best.map_or(true, |(best_length, _)| length >= best_length) {
            best = Some((length, entry));
        }
    }
    Ok(best.map(|(_, entry)| (entry.user.clone(), entry.pass.clone())))
}

fn last_path_segment(raw_path: &str) -> String {
    percent_decode(
        raw_path
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or(""),
    )
}

fn media_kind_for_url(raw_path: &str) -> Option<MediaKind> {
    let name = last_path_segment(raw_path).to_ascii_lowercase();
    let ext = name.rsplit_once('.').map(|(_, ext)| ext).unwrap_or("");
    if ext.is_empty() {
        return None;
    }
    if VIDEO_EXTS_RUST.contains(&ext) {
        return Some(MediaKind::Video);
    }
    if AUDIO_EXTS_RUST.contains(&ext) {
        return Some(MediaKind::Audio);
    }
    if IMAGE_EXTS_RUST.contains(&ext) || ext == "svg" {
        return Some(MediaKind::Image);
    }
    if DOCUMENT_EXTS_RUST.contains(&ext) {
        return Some(MediaKind::Document);
    }
    if COMIC_EXTS_RUST.contains(&ext) {
        return Some(MediaKind::Comic);
    }
    None
}

fn encode_path_segment(segment: &str) -> String {
    let mut out = String::with_capacity(segment.len());
    for byte in segment.bytes() {
        let keep = byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~');
        if keep {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push_str(&format!("{byte:02X}"));
        }
    }
    out
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_value(bytes[index + 1]), hex_value(bytes[index + 2]))
            {
                out.push(high * 16 + low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn split_authority(authority: &str) -> (Option<(String, String)>, String, Option<u16>) {
    let (userinfo, host_port) = match authority.rsplit_once('@') {
        Some((userinfo, host_port)) => (Some(userinfo), host_port),
        None => (None, authority),
    };
    let credentials = userinfo.map(|value| match value.split_once(':') {
        Some((user, pass)) => (percent_decode(user), percent_decode(pass)),
        None => (percent_decode(value), String::new()),
    });
    let (mut host, port) = match host_port.rsplit_once(':') {
        Some((host, port)) if !host.is_empty() && port.chars().all(|c| c.is_ascii_digit()) => {
            (host.to_string(), port.parse::<u16>().ok())
        }
        _ => (host_port.to_string(), None),
    };
    host = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_string();
    (credentials, host, port)
}

// ── SMB ──

struct SmbLocation {
    host: String,
    share: String,
    segments: Vec<String>,
    user: Option<String>,
    pass: Option<String>,
}

#[cfg(test)]
fn parse_smb(url: &NetworkUrl) -> Result<SmbLocation, String> {
    parse_smb_with(url, None)
}

fn is_safe_smb_segment(segment: &str) -> bool {
    !segment.is_empty()
        && segment != "."
        && segment != ".."
        && !segment.contains(['\\', '/', '\0'])
}

fn is_safe_hls_filename(file: &str) -> bool {
    !file.is_empty()
        && file != "."
        && file != ".."
        && file
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn validate_recording_url(raw: &str) -> Result<(), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return Err("Invalid recording stream URL".to_string());
    }
    if trimmed.bytes().any(|b| b == 0 || b == b'\r' || b == b'\n') {
        return Err("Invalid recording stream URL".to_string());
    }
    let parsed = split_network_url(trimmed)?;
    if !matches!(
        parsed.scheme.as_str(),
        "rtsp" | "rtsps" | "rtmp" | "rtmps" | "udp" | "rtp" | "http" | "https"
    ) {
        return Err(format!("Unsupported recording protocol: {}", parsed.scheme));
    }
    Ok(())
}

fn read_line_capped(reader: &mut impl BufRead, max_bytes: usize) -> io::Result<Option<String>> {
    let mut buf = Vec::new();
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            if buf.is_empty() {
                return Ok(None);
            }
            return Ok(Some(String::from_utf8_lossy(&buf).into_owned()));
        }
        if let Some(pos) = available.iter().position(|&b| b == b'\n') {
            let take = pos + 1;
            if buf.len().saturating_add(take) > max_bytes {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "line exceeds maximum allowed length",
                ));
            }
            buf.extend_from_slice(&available[..take]);
            reader.consume(take);
            return Ok(Some(String::from_utf8_lossy(&buf).into_owned()));
        }
        let len = available.len();
        if buf.len().saturating_add(len) > max_bytes {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "line exceeds maximum allowed length",
            ));
        }
        buf.extend_from_slice(available);
        reader.consume(len);
    }
}

fn parse_pasv_endpoint(text: &str) -> Result<(Ipv4Addr, u16), String> {
    let start = text
        .find('(')
        .ok_or_else(|| "FTP server sent an invalid passive response".to_string())?;
    let end = text
        .rfind(')')
        .ok_or_else(|| "FTP server sent an invalid passive response".to_string())?;
    if end <= start + 1 {
        return Err("FTP server sent an invalid passive response".to_string());
    }
    let parts: Vec<u8> = text[start + 1..end]
        .split(',')
        .map(|part| part.trim().parse::<u8>())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| "FTP server sent an invalid passive address".to_string())?;
    if parts.len() != 6 {
        return Err("FTP server sent an invalid passive address".to_string());
    }
    let ip = Ipv4Addr::new(parts[0], parts[1], parts[2], parts[3]);
    let port = (parts[4] as u16) * 256 + (parts[5] as u16);
    if port == 0 {
        return Err("FTP server sent an invalid passive port".to_string());
    }
    Ok((ip, port))
}

fn validate_pasv_peer(data_ip: Ipv4Addr, control_ip: IpAddr) -> Result<(), String> {
    match control_ip {
        IpAddr::V4(ctrl) if data_ip == ctrl => Ok(()),
        IpAddr::V6(ctrl) if ctrl.to_ipv4_mapped() == Some(data_ip) => Ok(()),
        _ => Err("FTP server passive address does not match control host".to_string()),
    }
}

fn parse_smb_with(
    url: &NetworkUrl,
    stored: Option<&(String, String)>,
) -> Result<SmbLocation, String> {
    let (credentials, host, _) = split_authority(&url.authority);
    if !is_safe_smb_segment(&host) {
        return Err("SMB address contains an invalid server name".to_string());
    }
    let segments: Vec<String> = url
        .path
        .split('/')
        .filter(|segment| !segment.is_empty())
        .map(percent_decode)
        .collect();
    if segments.iter().any(|segment| !is_safe_smb_segment(segment)) {
        return Err("SMB address contains an invalid path segment".to_string());
    }
    let share = segments
        .first()
        .cloned()
        .ok_or_else(|| "SMB addresses need a share, for example smb://server/share".to_string())?;
    let (user, pass) = match credentials.or_else(|| stored.cloned()) {
        Some((user, pass)) => (Some(user), Some(pass)),
        None => (None, None),
    };
    Ok(SmbLocation {
        host,
        share,
        segments: segments.into_iter().skip(1).collect(),
        user,
        pass,
    })
}

impl SmbLocation {
    fn unc(&self) -> String {
        let mut path = format!("\\\\{}\\{}", self.host, self.share);
        for segment in &self.segments {
            path.push('\\');
            path.push_str(segment);
        }
        path
    }
}

#[cfg(target_os = "windows")]
fn connect_smb(location: &SmbLocation) {
    let (Some(user), Some(pass)) = (&location.user, &location.pass) else {
        return;
    };
    if user.is_empty() {
        return;
    }
    let remote = HSTRING::from(format!("\\\\{}\\{}", location.host, location.share));
    let password = HSTRING::from(pass.as_str());
    // smb:// URLs commonly use DOMAIN;user; WNet wants DOMAIN\\user.
    let username = HSTRING::from(user.replace(';', "\\"));
    let resource = NETRESOURCEW {
        dwType: RESOURCETYPE_DISK,
        lpRemoteName: PWSTR(remote.as_ptr() as *mut u16),
        ..Default::default()
    };
    unsafe {
        let result = WNetAddConnection2W(&resource, &password, &username, CONNECT_TEMPORARY);
        // ERROR_SESSION_CREDENTIAL_CONFLICT (1219) means the share is already
        // connected with different credentials; the read below surfaces the
        // real access error in that case.
        let _ = result == NO_ERROR;
    }
}

#[cfg(not(target_os = "windows"))]
fn connect_smb(_location: &SmbLocation) {}

fn list_smb(
    url: &NetworkUrl,
    stored: Option<&(String, String)>,
) -> Result<Vec<NetworkEntry>, String> {
    let location = parse_smb_with(url, stored)?;
    connect_smb(&location);
    let unc = location.unc();
    let dir = Path::new(&unc);
    let entries = fs::read_dir(dir).map_err(|error| format!("Could not open {unc}: {error}"))?;

    let mut result = Vec::new();
    for entry in entries.flatten().take(MAX_DIRECTORY_ENTRIES) {
        let name = entry.file_name().to_string_lossy().to_string();
        if name == "." || name == ".." || name.is_empty() {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let metadata = entry.metadata().ok();
        let is_dir = file_type.is_dir();
        let size = if is_dir {
            None
        } else {
            metadata.as_ref().map(|meta| meta.len())
        };
        let modified_ms = metadata
            .as_ref()
            .and_then(|meta| meta.modified().ok())
            .and_then(system_time_ms);
        result.push(NetworkEntry {
            url: join_network_url(url, &name),
            name,
            is_dir,
            size,
            modified_ms,
        });
    }
    sort_entries(&mut result);
    Ok(result)
}

fn sort_entries(entries: &mut [NetworkEntry]) {
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
}

fn system_time_ms(time: SystemTime) -> Option<u64> {
    time.duration_since(UNIX_EPOCH)
        .ok()
        .map(|duration| duration.as_millis() as u64)
}

// ── FTP ──

struct FtpEntry {
    name: String,
    is_dir: bool,
    size: Option<u64>,
}

struct FtpClient {
    reader: BufReader<TcpStream>,
}

impl FtpClient {
    fn connect(location: &FtpLocation) -> Result<Self, String> {
        let address = (location.host.as_str(), location.port)
            .to_socket_addrs()
            .map_err(|error| format!("Could not resolve FTP host: {error}"))?
            .next()
            .ok_or_else(|| "Could not resolve FTP host".to_string())?;
        let stream = TcpStream::connect_timeout(&address, FTP_CONNECT_TIMEOUT)
            .map_err(|error| format!("Could not connect to FTP server: {error}"))?;
        let _ = stream.set_read_timeout(Some(FTP_IO_TIMEOUT));
        let _ = stream.set_write_timeout(Some(FTP_IO_TIMEOUT));
        let mut client = Self {
            reader: BufReader::new(stream),
        };
        let (code, _) = client.read_response()?;
        if code >= 400 {
            return Err(format!("FTP server refused the connection ({code})"));
        }
        let (code, _) = client.command(&format!("USER {}", location.user))?;
        if code == 331 {
            let (code, _) = client.command(&format!("PASS {}", location.pass))?;
            if code >= 400 {
                return Err(format!("FTP login failed ({code})"));
            }
        } else if code >= 400 {
            return Err(format!("FTP login failed ({code})"));
        }
        let (code, _) = client.command("TYPE I")?;
        if code >= 400 {
            return Err(format!("FTP server rejected binary mode ({code})"));
        }
        // Optional; old servers ignore it and use the session encoding.
        let _ = client.command("OPTS UTF8 ON");
        Ok(client)
    }

    fn command(&mut self, command: &str) -> Result<(u16, String), String> {
        if command.contains('\r') || command.contains('\n') {
            return Err("FTP command contained a line break".to_string());
        }
        let message = format!("{command}\r\n");
        self.reader
            .get_mut()
            .write_all(message.as_bytes())
            .map_err(|error| format!("FTP write failed: {error}"))?;
        self.read_response()
    }

    fn read_response(&mut self) -> Result<(u16, String), String> {
        let line = read_line_capped(&mut self.reader, MAX_FTP_LINE_BYTES)
            .map_err(|error| format!("FTP read failed: {error}"))?
            .ok_or_else(|| "FTP server sent an empty response".to_string())?;
        let bytes = line.as_bytes();
        if bytes.len() < 3 {
            return Err("FTP server sent an empty response".to_string());
        }
        let code_bytes = [bytes[0], bytes[1], bytes[2]];
        if !code_bytes.iter().all(|b| b.is_ascii_digit()) {
            return Err("FTP server sent an invalid response".to_string());
        }
        let code = ((code_bytes[0] - b'0') as u16) * 100
            + ((code_bytes[1] - b'0') as u16) * 10
            + (code_bytes[2] - b'0') as u16;
        let mut text = line.get(4..).unwrap_or("").trim_end().to_string();
        let multiline = bytes.get(3) == Some(&b'-');
        if multiline {
            let mut terminated = false;
            for _ in 0..MAX_FTP_MULTILINE_LINES {
                let Some(next) = read_line_capped(&mut self.reader, MAX_FTP_LINE_BYTES)
                    .map_err(|error| format!("FTP read failed: {error}"))?
                else {
                    terminated = true;
                    break;
                };
                let next_bytes = next.as_bytes();
                if next_bytes.len() >= 4
                    && next_bytes[3] == b' '
                    && next_bytes[..3] == code_bytes[..]
                {
                    text = next.get(4..).unwrap_or("").trim_end().to_string();
                    terminated = true;
                    break;
                }
            }
            if !terminated {
                return Err("FTP server sent too many response lines".to_string());
            }
        }
        Ok((code, text))
    }

    fn passive(&mut self) -> Result<TcpStream, String> {
        let (code, text) = self.command("PASV")?;
        if code != 227 {
            return Err(format!("FTP server rejected passive mode ({code})"));
        }
        let (ip, port) = parse_pasv_endpoint(&text)?;
        let peer_ip = self
            .reader
            .get_ref()
            .peer_addr()
            .map_err(|error| format!("Could not inspect FTP control connection: {error}"))?
            .ip();
        validate_pasv_peer(ip, peer_ip)?;
        let address = SocketAddr::from((ip, port));
        let stream = TcpStream::connect_timeout(&address, FTP_CONNECT_TIMEOUT)
            .map_err(|error| format!("Could not connect to FTP data channel: {error}"))?;
        let _ = stream.set_read_timeout(Some(FTP_IO_TIMEOUT));
        Ok(stream)
    }

    fn list_once(&mut self, path: &str) -> Result<Vec<FtpEntry>, String> {
        let data = self.passive()?;
        let command = if path.is_empty() {
            "LIST".to_string()
        } else {
            format!("LIST {path}")
        };
        let (code, _) = self.command(&command)?;
        if code != 125 && code != 150 {
            return Err(format!("FTP listing failed ({code})"));
        }
        let mut raw = Vec::new();
        data.take(MAX_FTP_LIST_BYTES)
            .read_to_end(&mut raw)
            .map_err(|error| format!("FTP listing read failed: {error}"))?;
        let _ = self.read_response();
        let text = String::from_utf8_lossy(&raw);
        Ok(text
            .lines()
            .filter_map(parse_ftp_list_line)
            .take(MAX_DIRECTORY_ENTRIES)
            .collect())
    }

    fn list(&mut self, path: &str) -> Result<Vec<FtpEntry>, String> {
        match self.list_once(path) {
            Ok(entries) => Ok(entries),
            Err(first_error) => {
                if path.is_empty() || path == "/" {
                    return Err(first_error);
                }
                let (code, _) = self.command(&format!("CWD {path}"))?;
                if code >= 400 {
                    return Err(first_error);
                }
                self.list_once("")
            }
        }
    }

    fn size(&mut self, path: &str) -> Result<u64, String> {
        let (code, text) = self.command(&format!("SIZE {path}"))?;
        if code != 213 {
            return Err(format!(
                "FTP server could not report the file size ({code})"
            ));
        }
        text.trim()
            .parse::<u64>()
            .map_err(|_| "FTP server sent an invalid file size".to_string())
    }

    fn retrieve(
        &mut self,
        path: &str,
        offset: u64,
        limit: u64,
        out: &mut impl Write,
    ) -> Result<(), String> {
        let mut data = self.passive()?;
        if offset > 0 {
            let (code, _) = self.command(&format!("REST {offset}"))?;
            if code != 350 {
                return Err(format!("FTP server rejected a range request ({code})"));
            }
        }
        let (code, _) = self.command(&format!("RETR {path}"))?;
        if code != 125 && code != 150 {
            return Err(format!("FTP download failed ({code})"));
        }
        let mut remaining = limit;
        let mut buffer = [0u8; 64 * 1024];
        while remaining > 0 {
            let want = buffer.len().min(remaining as usize);
            let read = data
                .read(&mut buffer[..want])
                .map_err(|error| format!("FTP download read failed: {error}"))?;
            if read == 0 {
                break;
            }
            out.write_all(&buffer[..read])
                .map_err(|error| format!("Could not write FTP data: {error}"))?;
            remaining -= read as u64;
        }
        drop(data);
        let _ = self.read_response();
        Ok(())
    }
}

fn parse_ftp_list_line(line: &str) -> Option<FtpEntry> {
    let line = line.trim_start().trim_end_matches('\r');
    if line.is_empty() || line.starts_with("total ") {
        return None;
    }
    let first = line.chars().next()?;
    if matches!(first, 'd' | '-' | 'l' | 'b' | 'c' | 'p' | 's') {
        return parse_unix_list_line(line);
    }
    parse_dos_list_line(line)
}

fn parse_unix_list_line(line: &str) -> Option<FtpEntry> {
    let mut index = 0;
    let bytes = line.as_bytes();
    for _ in 0..8 {
        while index < bytes.len() && bytes[index].is_ascii_whitespace() {
            index += 1;
        }
        while index < bytes.len() && !bytes[index].is_ascii_whitespace() {
            index += 1;
        }
    }
    while index < bytes.len() && bytes[index].is_ascii_whitespace() {
        index += 1;
    }
    let raw_name = line.get(index..)?.trim();
    let name = raw_name.split(" -> ").next().unwrap_or(raw_name).trim();
    if name.is_empty() || name == "." || name == ".." {
        return None;
    }
    let fields: Vec<&str> = line.split_whitespace().collect();
    let size = fields.get(4).and_then(|value| value.parse::<u64>().ok());
    Some(FtpEntry {
        name: name.to_string(),
        is_dir: line.starts_with('d'),
        size: if line.starts_with('d') { None } else { size },
    })
}

fn parse_dos_list_line(line: &str) -> Option<FtpEntry> {
    let mut index = 0;
    let bytes = line.as_bytes();
    for _ in 0..3 {
        while index < bytes.len() && bytes[index].is_ascii_whitespace() {
            index += 1;
        }
        while index < bytes.len() && !bytes[index].is_ascii_whitespace() {
            index += 1;
        }
    }
    while index < bytes.len() && bytes[index].is_ascii_whitespace() {
        index += 1;
    }
    let name = line.get(index..)?.trim();
    if name.is_empty() || name == "." || name == ".." {
        return None;
    }
    let fields: Vec<&str> = line.split_whitespace().collect();
    let marker = fields.get(2).copied().unwrap_or("");
    let is_dir = marker.eq_ignore_ascii_case("<DIR>");
    let size = if is_dir {
        None
    } else {
        marker.parse::<u64>().ok()
    };
    Some(FtpEntry {
        name: name.to_string(),
        is_dir,
        size,
    })
}

#[cfg(test)]
fn parse_ftp(url: &NetworkUrl) -> Result<FtpLocation, String> {
    parse_ftp_with(url, None)
}

fn parse_ftp_with(
    url: &NetworkUrl,
    stored: Option<&(String, String)>,
) -> Result<FtpLocation, String> {
    let (credentials, host, port) = split_authority(&url.authority);
    let (user, pass) = match credentials.or_else(|| stored.cloned()) {
        Some((user, pass)) => (user, pass),
        None => ("anonymous".to_string(), "anonymous@".to_string()),
    };
    Ok(FtpLocation {
        host,
        port: port.unwrap_or(21),
        user,
        pass,
        // FTP commands take decoded paths; the raw path is only used to build
        // child URLs in the dialog.
        path: percent_decode(&url.path),
        size: 0,
    })
}

fn list_ftp(
    url: &NetworkUrl,
    stored: Option<&(String, String)>,
) -> Result<Vec<NetworkEntry>, String> {
    let location = parse_ftp_with(url, stored)?;
    let mut client = FtpClient::connect(&location)?;
    let list_path = if location.path == "/" || location.path.is_empty() {
        ""
    } else {
        &location.path
    };
    let mut entries = client.list(list_path)?;
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries
        .into_iter()
        .map(|entry| NetworkEntry {
            url: join_network_url(url, &entry.name),
            name: entry.name,
            is_dir: entry.is_dir,
            size: entry.size,
            modified_ms: None,
        })
        .collect())
}

// ── Resolution ──

fn resolve_source(inner: &Arc<Mutex<NetworkInner>>, raw: &str) -> Result<NetworkResolved, String> {
    let url = split_network_url(raw)?;
    remember_credentials(inner, &url)?;
    let stored = lookup_credentials(inner, &url)?;
    match url.scheme.as_str() {
        "http" | "https" => Err("HTTP links are opened by the viewer directly".to_string()),
        "smb" => {
            let location = parse_smb_with(&url, stored.as_ref())?;
            let name = last_path_segment(&url.path);
            let Some(kind) = media_kind_for_url(&url.path) else {
                return Ok(directory_result(name));
            };
            connect_smb(&location);
            Ok(NetworkResolved {
                kind: "path".to_string(),
                path: Some(location.unc()),
                url: None,
                session_id: None,
                live: false,
                media_kind: kind.as_str().to_string(),
                name: if name.is_empty() {
                    location.share
                } else {
                    name
                },
            })
        }
        "ftp" => {
            let name = last_path_segment(&url.path);
            let Some(kind) = media_kind_for_url(&url.path) else {
                return Ok(directory_result(name));
            };
            if kind == MediaKind::Document || kind == MediaKind::Comic {
                return Err("Documents and comics are not supported over FTP".to_string());
            }
            let mut location = parse_ftp_with(&url, stored.as_ref())?;
            let mut client = FtpClient::connect(&location)?;
            location.size = client.size(&location.path)?;
            let token = register_file(inner, FileSource::Ftp(location))?;
            let port = ensure_server(inner)?;
            Ok(NetworkResolved {
                kind: "url".to_string(),
                path: None,
                url: Some(format!(
                    "http://127.0.0.1:{port}/file/{token}/{}",
                    encode_path_segment(&name)
                )),
                session_id: None,
                live: false,
                media_kind: kind.as_str().to_string(),
                name,
            })
        }
        "ftps" | "sftp" | "sftps" => Err("Encrypted FTP (FTPS/SFTP) is not supported".to_string()),
        "rtsp" | "rtsps" | "rtmp" | "rtmps" | "udp" | "rtp" => {
            validate_recording_url(raw)?;
            let codecs = probe_stream(raw)?;
            if !codecs.has_video && !codecs.has_audio {
                return Err("The stream has no audio or video".to_string());
            }
            // hls.js is attached through VideoView, which also handles
            // audio-only streams; AudioPlayer has no HLS path.
            let media_kind = "video";
            let name = if last_path_segment(&url.path).is_empty() {
                sanitized_authority(&url.authority).to_string()
            } else {
                last_path_segment(&url.path)
            };
            let (session_id, playback_url) = start_relay(inner, raw, &codecs)?;
            Ok(NetworkResolved {
                kind: "url".to_string(),
                path: None,
                url: Some(playback_url),
                session_id: Some(session_id),
                live: true,
                media_kind: media_kind.to_string(),
                name,
            })
        }
        other => Err(format!("Unsupported network protocol: {other}")),
    }
}

fn directory_result(name: String) -> NetworkResolved {
    NetworkResolved {
        kind: "directory".to_string(),
        path: None,
        url: None,
        session_id: None,
        live: false,
        media_kind: "directory".to_string(),
        name,
    }
}

fn list_directory(
    raw: &str,
    inner: &Arc<Mutex<NetworkInner>>,
) -> Result<Vec<NetworkEntry>, String> {
    let url = split_network_url(raw)?;
    remember_credentials(inner, &url)?;
    let stored = lookup_credentials(inner, &url)?;
    match url.scheme.as_str() {
        "smb" => list_smb(&url, stored.as_ref()),
        "ftp" => list_ftp(&url, stored.as_ref()),
        "ftps" | "sftp" | "sftps" => Err("Encrypted FTP (FTPS/SFTP) is not supported".to_string()),
        other => Err(format!("{other} is not a browseable folder")),
    }
}

// ── Stream probing ──

struct StreamCodecs {
    has_video: bool,
    has_audio: bool,
    copy_video: bool,
    copy_audio: bool,
}

#[derive(Deserialize)]
struct ProbeOutput {
    #[serde(default)]
    streams: Vec<ProbeStream>,
}

#[derive(Deserialize)]
struct ProbeStream {
    codec_type: Option<String>,
    codec_name: Option<String>,
}

fn probe_stream(raw: &str) -> Result<StreamCodecs, String> {
    let mut command = ffprobe_command();
    command.args([
        "-v",
        "error",
        "-analyzeduration",
        "5000000",
        "-probesize",
        "5000000",
        "-show_entries",
        "stream=codec_type,codec_name",
        "-of",
        "json",
    ]);
    if raw.to_ascii_lowercase().starts_with("rtsp") {
        command.args(["-rtsp_transport", "tcp"]);
    }
    command
        .arg(raw)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start ffprobe: {error}"))?;
    // Drain stdout while the probe runs. Waiting first would deadlock once the
    // child fills the OS pipe buffer with a large stream list.
    let stdout_pipe = child.stdout.take();
    let reader = std::thread::spawn(move || {
        let mut out = String::new();
        if let Some(mut pipe) = stdout_pipe {
            let _ = pipe.read_to_string(&mut out);
        }
        out
    });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > PROBE_TIMEOUT {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = reader.join();
                    return Err("Timed out while probing the network source".to_string());
                }
                std::thread::sleep(Duration::from_millis(60));
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return Err(format!("ffprobe failed: {error}"));
            }
        }
    }
    let _ = child.wait();
    let stdout = reader.join().unwrap_or_default();
    let parsed: ProbeOutput = serde_json::from_str(&stdout)
        .map_err(|_| "Could not read the stream details".to_string())?;
    let mut has_video = false;
    let mut has_audio = false;
    let mut copy_video = false;
    let mut copy_audio = false;
    for stream in parsed.streams {
        match stream.codec_type.as_deref() {
            Some("video") => {
                has_video = true;
                if stream.codec_name.as_deref() == Some("h264") {
                    copy_video = true;
                }
            }
            Some("audio") => {
                has_audio = true;
                if matches!(stream.codec_name.as_deref(), Some("aac") | Some("mp3")) {
                    copy_audio = true;
                }
            }
            _ => {}
        }
    }
    Ok(StreamCodecs {
        has_video,
        has_audio,
        copy_video,
        copy_audio,
    })
}

fn start_relay(
    inner: &Arc<Mutex<NetworkInner>>,
    raw: &str,
    codecs: &StreamCodecs,
) -> Result<(String, String), String> {
    let port = ensure_server(inner)?;
    let session_id = random_token();
    let dir = std::env::temp_dir()
        .join("Vyu-temp")
        .join("network")
        .join(&session_id);
    fs::create_dir_all(&dir).map_err(|error| format!("Could not create stream cache: {error}"))?;
    let playlist = dir.join("index.m3u8");
    let log_path = dir.join("ffmpeg.log");
    let log =
        File::create(&log_path).map_err(|error| format!("Could not create stream log: {error}"))?;

    let mut command = ffmpeg_command();
    command.args(["-hide_banner", "-nostdin", "-loglevel", "error"]);
    if raw.to_ascii_lowercase().starts_with("rtsp") {
        command.args(["-rtsp_transport", "tcp"]);
    }
    command.args(["-i", raw, "-map", "0:v:0?", "-map", "0:a:0?"]);
    if codecs.copy_video {
        command.args(["-c:v", "copy"]);
    } else {
        command.args([
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-tune",
            "zerolatency",
            "-pix_fmt",
            "yuv420p",
            "-g",
            "50",
            "-sc_threshold",
            "0",
        ]);
    }
    if codecs.copy_audio {
        command.args(["-c:a", "copy"]);
    } else if codecs.has_audio {
        command.args(["-c:a", "aac", "-b:a", "160k", "-ac", "2"]);
    } else {
        command.arg("-an");
    }
    command.args([
        "-f",
        "hls",
        "-hls_time",
        "2",
        "-hls_list_size",
        "8",
        "-hls_flags",
        "delete_segments+append_list+omit_endlist",
        "-hls_segment_filename",
    ]);
    command.arg(dir.join("seg%05d.ts"));
    command.arg(&playlist);
    command.stdout(Stdio::null()).stderr(Stdio::from(log));
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start FFmpeg: {error}"))?;

    let start = Instant::now();
    let mut ready = false;
    loop {
        if playlist
            .metadata()
            .map(|metadata| metadata.len() > 0)
            .unwrap_or(false)
        {
            ready = true;
            break;
        }
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > RELAY_START_TIMEOUT {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(_) => break,
        }
    }
    if !ready {
        let _ = child.kill();
        let _ = child.wait();
        let detail = fs::read_to_string(&log_path).unwrap_or_default();
        let _ = fs::remove_dir_all(&dir);
        let detail = detail.trim();
        let detail: String = detail.chars().take(400).collect();
        return Err(if detail.is_empty() {
            "Could not start the network stream".to_string()
        } else {
            format!("Could not start the network stream: {detail}")
        });
    }

    let session = StreamSession {
        child,
        dir: dir.clone(),
    };
    let mut guard = inner
        .lock()
        .map_err(|_| "Network state is unavailable".to_string())?;
    guard.streams.insert(session_id.clone(), session);
    drop(guard);
    let playback_url = format!("http://127.0.0.1:{port}/hls/{session_id}/index.m3u8");
    Ok((session_id, playback_url))
}

fn random_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

#[cfg(test)]
fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
}

fn stop_stream(inner: &Arc<Mutex<NetworkInner>>, session_id: &str) -> Result<(), String> {
    let session = inner
        .lock()
        .map_err(|_| "Network state is unavailable".to_string())?
        .streams
        .remove(session_id);
    if let Some(mut session) = session {
        let _ = session.child.kill();
        let _ = session.child.wait();
        let _ = fs::remove_dir_all(&session.dir);
    }
    Ok(())
}

fn stop_all_streams(inner: &Arc<Mutex<NetworkInner>>) {
    let Ok(mut guard) = inner.lock() else {
        return;
    };
    for (_, mut session) in guard.streams.drain() {
        let _ = session.child.kill();
        let _ = session.child.wait();
        let _ = fs::remove_dir_all(&session.dir);
    }
}

fn start_recording(
    inner: &Arc<Mutex<NetworkInner>>,
    url: &str,
    output: &Path,
) -> Result<(), String> {
    validate_recording_url(url)?;
    crate::util::ensure_safe_ffmpeg_output(output)?;

    let busy = inner
        .lock()
        .map_err(|_| "Network state is unavailable".to_string())?
        .recording
        .is_some();
    if busy {
        return Err("A recording is already running".to_string());
    }

    let mut command = ffmpeg_command();
    command.args(["-hide_banner", "-loglevel", "error", "-y"]);
    if url.to_ascii_lowercase().starts_with("rtsp") {
        command.args(["-rtsp_transport", "tcp"]);
    }
    command.args([
        "-i",
        url,
        "-map",
        "0:v:0?",
        "-map",
        "0:a:0?",
        "-c",
        "copy",
        "-fflags",
        "+genpts",
    ]);
    command
        .arg(output)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start FFmpeg: {error}"))?;

    // Give FFmpeg a moment to fail on a bad source before reporting success.
    std::thread::sleep(Duration::from_millis(500));
    if let Ok(Some(_)) = child.try_wait() {
        return Err("Could not record the stream".to_string());
    }

    let mut guard = match inner.lock() {
        Ok(guard) => guard,
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Network state is unavailable".to_string());
        }
    };
    if guard.recording.is_some() {
        let _ = child.kill();
        let _ = child.wait();
        return Err("A recording is already running".to_string());
    }
    guard.recording = Some(RecordingSession { child });
    Ok(())
}

fn kill_recording(inner: &Arc<Mutex<NetworkInner>>) {
    let Ok(mut guard) = inner.lock() else {
        return;
    };
    if let Some(mut session) = guard.recording.take() {
        let _ = session.child.kill();
        let _ = session.child.wait();
    }
}

fn stop_recording(inner: &Arc<Mutex<NetworkInner>>) -> Result<(), String> {
    let session = inner
        .lock()
        .map_err(|_| "Network state is unavailable".to_string())?
        .recording
        .take();
    let Some(mut session) = session else {
        return Ok(());
    };

    if let Some(mut stdin) = session.child.stdin.take() {
        let _ = stdin.write_all(b"q\n");
        let _ = stdin.flush();
    }

    let start = Instant::now();
    loop {
        match session.child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > Duration::from_secs(5) {
                    let _ = session.child.kill();
                    let _ = session.child.wait();
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(_) => {
                let _ = session.child.kill();
                let _ = session.child.wait();
                break;
            }
        }
    }
    Ok(())
}

// ── Loopback HTTP server ──

fn ensure_server(inner: &Arc<Mutex<NetworkInner>>) -> Result<u16, String> {
    let mut guard = inner
        .lock()
        .map_err(|_| "Network state is unavailable".to_string())?;
    if let Some(port) = guard.port {
        return Ok(port);
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| format!("Could not open a local port: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Could not read the local port: {error}"))?
        .port();
    guard.port = Some(port);
    let shared = inner.clone();
    std::thread::spawn(move || {
        let active = Arc::new(AtomicUsize::new(0));
        for stream in listener.incoming().flatten() {
            if active.fetch_add(1, Ordering::Relaxed) >= MAX_CONCURRENT_CONNECTIONS {
                active.fetch_sub(1, Ordering::Relaxed);
                // Drop the stream without a thread to keep the pool bounded.
                continue;
            }
            let shared = shared.clone();
            let active = active.clone();
            std::thread::spawn(move || {
                let _guard = ActiveConnection(active);
                let _ = serve_connection(stream, &shared);
            });
        }
    });
    Ok(port)
}

fn prune_expired_files(guard: &mut NetworkInner) {
    let now = Instant::now();
    guard.files.retain(|_, file| file.expires_at > now);
}

fn register_file(
    inner: &Arc<Mutex<NetworkInner>>,
    source: FileSource,
) -> Result<String, String> {
    let mut guard = inner
        .lock()
        .map_err(|_| "Network state is unavailable".to_string())?;
    prune_expired_files(&mut guard);
    let token = random_token();
    guard.files.insert(
        token.clone(),
        RegisteredFile {
            source,
            expires_at: Instant::now() + FILE_URL_TTL,
        },
    );
    Ok(token)
}

struct Request {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    allow_origin: Option<String>,
}

fn serve_connection(mut stream: TcpStream, inner: &Arc<Mutex<NetworkInner>>) -> io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
    let mut reader = BufReader::new(stream.try_clone()?);
    let Some(request_line) = read_line_capped(&mut reader, MAX_HTTP_LINE_BYTES)? else {
        return Ok(());
    };
    let mut headers = HashMap::new();
    let mut header_count = 0usize;
    loop {
        let Some(line) = read_line_capped(&mut reader, MAX_HTTP_LINE_BYTES)? else {
            break;
        };
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        header_count += 1;
        if header_count > MAX_HTTP_HEADERS {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "too many HTTP headers",
            ));
        }
        if let Some((key, value)) = trimmed.split_once(':') {
            headers.insert(key.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_ascii_uppercase();
    let target = parts.next().unwrap_or("");
    let path = target.split('?').next().unwrap_or("").to_string();
    let allow_origin = request_allow_origin(&headers);
    let request = Request {
        method,
        path,
        headers,
        allow_origin,
    };

    if !request_is_app(&request) {
        return write_head(&mut stream, &request, 403, "text/plain", 0, &[]);
    }

    if request.method == "OPTIONS" {
        return write_head(&mut stream, &request, 204, "text/plain", 0, &[]).and_then(|_| Ok(()));
    }

    let segments: Vec<&str> = request.path.trim_start_matches('/').split('/').collect();
    match segments.as_slice() {
        ["hls", session_id, file] => {
            let dir = inner.lock().ok().and_then(|guard| {
                guard
                    .streams
                    .get(*session_id)
                    .map(|session| session.dir.clone())
            });
            let Some(dir) = dir else {
                return write_head(&mut stream, &request, 404, "text/plain", 0, &[]);
            };
            if !is_safe_hls_filename(file) {
                return write_head(&mut stream, &request, 400, "text/plain", 0, &[]);
            }
            let path = dir.join(file);
            serve_local(&mut stream, &request, &path, true)
        }
        ["file", token, _name] => {
            let source = inner.lock().ok().and_then(|mut guard| {
                prune_expired_files(&mut guard);
                guard.files.get_mut(*token).map(|file| {
                    file.expires_at = Instant::now() + FILE_URL_TTL;
                    file.source.clone()
                })
            });
            match source {
                Some(FileSource::Local(path)) => serve_local(&mut stream, &request, &path, false),
                Some(FileSource::Ftp(location)) => serve_ftp(&mut stream, &request, &location),
                Some(FileSource::Cdda(track)) => serve_cdda(&mut stream, &request, &track),
                None => write_head(&mut stream, &request, 404, "text/plain", 0, &[]),
            }
        }
        _ => write_head(&mut stream, &request, 404, "text/plain", 0, &[]),
    }
}

fn is_app_origin(origin: &str) -> bool {
    APP_ORIGINS
        .iter()
        .chain(DEV_APP_ORIGINS.iter())
        .any(|allowed| origin.eq_ignore_ascii_case(allowed))
}

fn origin_from_referer(referer: &str) -> Option<&str> {
    let scheme_end = referer.find("://")? + 3;
    let rest = &referer[scheme_end..];
    let end = rest
        .find('/')
        .map(|index| scheme_end + index)
        .unwrap_or(referer.len());
    Some(&referer[..end])
}

fn request_allow_origin(headers: &HashMap<String, String>) -> Option<String> {
    headers
        .get("origin")
        .filter(|origin| is_app_origin(origin))
        .cloned()
}

fn request_is_app(request: &Request) -> bool {
    // A rebinding hostname that resolves to 127.0.0.1 must not be accepted.
    let Some(host) = request.headers.get("host") else {
        return false;
    };
    let host = host
        .rsplit_once(':')
        .map(|(host, _)| host)
        .unwrap_or(host);
    if !host.eq_ignore_ascii_case("127.0.0.1") && !host.eq_ignore_ascii_case("localhost") {
        return false;
    }
    if let Some(origin) = request.headers.get("origin") {
        return is_app_origin(origin);
    }
    if let Some(referer) = request.headers.get("referer") {
        return origin_from_referer(referer).is_some_and(is_app_origin);
    }
    // Media element requests may omit both headers; the random token is the
    // credential in that case.
    true
}

fn serve_local(
    stream: &mut TcpStream,
    request: &Request,
    path: &Path,
    no_store: bool,
) -> io::Result<()> {
    let file = match open_retry(path) {
        Ok(file) => file,
        Err(_) => return write_head(stream, request, 404, "text/plain", 0, &[]),
    };
    let length = file.metadata()?.len();
    let range_header = request.headers.get("range");
    let range = range_header.and_then(|value| parse_range(value, length));
    if range_header.is_some() && range.is_none() {
        return write_head(
            stream,
            request,
            416,
            "text/plain",
            0,
            &[("Content-Range", &format!("bytes */{length}"))],
        );
    }
    let (start, end) = range.unwrap_or((0, length.saturating_sub(1)));
    let body_length = if length == 0 { 0 } else { end - start + 1 };
    let content_type = content_type_for(path);
    let mut extra = Vec::new();
    if no_store {
        extra.push(("Cache-Control", "no-store, no-cache"));
    }
    let content_range = format!("bytes {start}-{end}/{length}");
    if range.is_some() {
        extra.push(("Content-Range", content_range.as_str()));
    }
    write_head(
        stream,
        request,
        if range.is_some() { 206 } else { 200 },
        content_type,
        body_length,
        &extra,
    )?;
    if request.method == "HEAD" || body_length == 0 {
        return Ok(());
    }
    let mut file = file;
    file.seek(SeekFrom::Start(start))?;
    io::copy(&mut file.take(body_length), stream)?;
    Ok(())
}

fn serve_ftp(stream: &mut TcpStream, request: &Request, location: &FtpLocation) -> io::Result<()> {
    let length = location.size;
    let range_header = request.headers.get("range");
    let range = range_header.and_then(|value| parse_range(value, length));
    if range_header.is_some() && range.is_none() {
        return write_head(
            stream,
            request,
            416,
            "text/plain",
            0,
            &[("Content-Range", &format!("bytes */{length}"))],
        );
    }
    let (start, end) = range.unwrap_or((0, length.saturating_sub(1)));
    let body_length = if length == 0 { 0 } else { end - start + 1 };
    let content_type = content_type_for(Path::new(&last_path_segment(&location.path)));
    let content_range = format!("bytes {start}-{end}/{length}");
    let mut extra = Vec::new();
    if range.is_some() {
        extra.push(("Content-Range", content_range.as_str()));
    }
    let client = if request.method != "HEAD" && body_length > 0 {
        match FtpClient::connect(location) {
            Ok(client) => Some(client),
            Err(_) => return write_head(stream, request, 502, "text/plain", 0, &[]),
        }
    } else {
        None
    };
    write_head(
        stream,
        request,
        if range.is_some() { 206 } else { 200 },
        content_type,
        body_length,
        &extra,
    )?;
    if let Some(mut client) = client {
        if client
            .retrieve(&location.path, start, body_length, stream)
            .is_err()
        {
            // Headers are already on the wire; closing the socket is the only
            // signal left for a mid-stream failure.
        }
    }
    Ok(())
}

fn serve_cdda(
    stream: &mut TcpStream,
    request: &Request,
    track: &crate::commands::optical::CddaTrack,
) -> io::Result<()> {
    let length = crate::commands::optical::cdda_wav_len(track);
    let range_header = request.headers.get("range");
    let range = range_header.and_then(|value| parse_range(value, length));
    if range_header.is_some() && range.is_none() {
        return write_head(
            stream,
            request,
            416,
            "text/plain",
            0,
            &[("Content-Range", &format!("bytes */{length}"))],
        );
    }
    let (start, end) = range.unwrap_or((0, length.saturating_sub(1)));
    let body_length = if length == 0 { 0 } else { end - start + 1 };
    let content_range = format!("bytes {start}-{end}/{length}");
    let mut extra = Vec::new();
    if range.is_some() {
        extra.push(("Content-Range", content_range.as_str()));
    }
    extra.push(("Cache-Control", "no-store, no-cache"));
    write_head(
        stream,
        request,
        if range.is_some() { 206 } else { 200 },
        "audio/wav",
        body_length,
        &extra,
    )?;
    if request.method == "HEAD" || body_length == 0 {
        return Ok(());
    }
    crate::commands::optical::write_cdda_wav_range(track, start, body_length, stream)
}

fn open_retry(path: &Path) -> io::Result<File> {
    let mut last_error = None;
    for attempt in 0..4 {
        match File::open(path) {
            Ok(file) => return Ok(file),
            Err(error) => {
                last_error = Some(error);
                if attempt < 3 {
                    std::thread::sleep(Duration::from_millis(40));
                }
            }
        }
    }
    Err(last_error.unwrap_or_else(|| io::Error::new(io::ErrorKind::NotFound, "not found")))
}

fn parse_range(value: &str, length: u64) -> Option<(u64, u64)> {
    if length == 0 {
        return None;
    }
    let value = value.trim();
    let value = value.strip_prefix("bytes=")?;
    if value.contains(',') {
        return None;
    }
    let (start, end) = value.split_once('-')?;
    let last = length - 1;
    if start.is_empty() {
        let suffix = end.trim().parse::<u64>().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((length.saturating_sub(suffix), last));
    }
    let start = start.trim().parse::<u64>().ok()?;
    if start >= length {
        return None;
    }
    let end = if end.trim().is_empty() {
        last
    } else {
        end.trim().parse::<u64>().ok()?.min(last)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn write_head(
    stream: &mut TcpStream,
    request: &Request,
    status: u16,
    content_type: &str,
    content_length: u64,
    extra: &[(&str, &str)],
) -> io::Result<()> {
    let reason = match status {
        200 => "OK",
        204 => "No Content",
        206 => "Partial Content",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        416 => "Range Not Satisfiable",
        502 => "Bad Gateway",
        _ => "Error",
    };
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {content_length}\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\nAccess-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: Range\r\nAccess-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\nAccept-Ranges: bytes\r\n"
    );
    if content_type == "image/svg+xml" {
        head.push_str("Content-Security-Policy: sandbox\r\n");
    }
    if let Some(origin) = &request.allow_origin {
        head.push_str(&format!(
            "Access-Control-Allow-Origin: {origin}\r\nVary: Origin\r\n"
        ));
    }
    for (key, value) in extra {
        head.push_str(&format!("{key}: {value}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())
}

fn content_type_for(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "m3u8" => "application/vnd.apple.mpegurl",
        "ts" => "video/mp2t",
        "m4s" | "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        "mp3" => "audio/mpeg",
        "m4a" | "m4b" | "aac" => "audio/mp4",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "jpg" | "jpeg" | "jfif" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

// ── Tauri commands ──

#[tauri::command]
pub async fn resolve_network_source(
    url: String,
    state: State<'_, NetworkState>,
) -> Result<NetworkResolved, String> {
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || resolve_source(&inner, &url))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn list_network_directory(
    url: String,
    state: State<'_, NetworkState>,
) -> Result<Vec<NetworkEntry>, String> {
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || list_directory(&url, &inner))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn network_file_url(
    path: String,
    state: State<'_, NetworkState>,
) -> Result<String, String> {
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let token = register_file(&inner, FileSource::Local(PathBuf::from(&path)))?;
        let port = ensure_server(&inner)?;
        Ok(format!(
            "http://127.0.0.1:{port}/file/{token}/{}",
            encode_path_segment(&last_path_segment(&path.replace('\\', "/")))
        ))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn release_network_file(
    url: String,
    state: State<'_, NetworkState>,
) -> Result<(), String> {
    let token = url
        .split("/file/")
        .nth(1)
        .and_then(|rest| rest.split(['/', '?']).next())
        .unwrap_or(url.as_str());
    let mut guard = state
        .inner
        .lock()
        .map_err(|_| "Network state is unavailable".to_string())?;
    guard.files.remove(token);
    Ok(())
}

#[tauri::command]
pub fn stop_network_stream(
    session_id: String,
    state: State<'_, NetworkState>,
) -> Result<(), String> {
    stop_stream(&state.inner, &session_id)
}

#[tauri::command]
pub fn stop_all_network_streams(state: State<'_, NetworkState>) {
    stop_all_streams(&state.inner);
}

#[tauri::command]
pub async fn start_network_recording(
    url: String,
    output_path: String,
    state: State<'_, NetworkState>,
) -> Result<(), String> {
    let inner = state.inner.clone();
    tauri::async_runtime::spawn_blocking(move || {
        start_recording(&inner, &url, Path::new(&output_path))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn stop_network_recording(state: State<'_, NetworkState>) -> Result<(), String> {
    stop_recording(&state.inner)
}

/// Called from the app exit hook; kills any FFmpeg relay still running.
pub fn shutdown(app: &tauri::AppHandle) {
    if let Some(state) = app.try_state::<NetworkState>() {
        kill_recording(&state.inner);
        stop_all_streams(&state.inner);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_network_url_with_userinfo_and_port() {
        let url = split_network_url("smb://user:pass@nas:445/media/movies").unwrap();
        assert_eq!(url.scheme, "smb");
        assert_eq!(url.authority, "user:pass@nas:445");
        assert_eq!(url.path, "/media/movies");
    }

    #[test]
    fn joins_child_url_with_encoded_name() {
        let url = split_network_url("ftp://nas/media").unwrap();
        assert_eq!(
            join_network_url(&url, "my movie.mkv"),
            "ftp://nas/media/my%20movie.mkv"
        );
    }

    #[test]
    fn child_urls_hide_network_credentials() {
        let ftp = split_network_url("ftp://user:secret@nas/media").unwrap();
        assert_eq!(
            join_network_url(&ftp, "movie.mkv"),
            "ftp://nas/media/movie.mkv"
        );
        let smb = split_network_url("smb://DOMAIN;user:secret@nas/share").unwrap();
        assert_eq!(
            join_network_url(&smb, "Clip.mkv"),
            "smb://nas/share/Clip.mkv"
        );
    }

    #[test]
    fn credentials_are_recalled_by_origin() {
        let inner = Arc::new(Mutex::new(NetworkInner::default()));
        let initial = split_network_url("ftp://user:secret@nas/media").unwrap();
        remember_credentials(&inner, &initial).unwrap();
        let child = split_network_url("ftp://nas/media/movie.mkv").unwrap();
        assert_eq!(
            lookup_credentials(&inner, &child).unwrap(),
            Some(("user".to_string(), "secret".to_string()))
        );
    }

    #[test]
    fn credentials_are_scoped_to_the_opened_path() {
        let inner = Arc::new(Mutex::new(NetworkInner::default()));
        let alice = split_network_url("ftp://alice:one@nas/a").unwrap();
        let bob = split_network_url("ftp://bob:two@nas/b").unwrap();
        remember_credentials(&inner, &alice).unwrap();
        remember_credentials(&inner, &bob).unwrap();

        let alice_child = split_network_url("ftp://nas/a/movie.mkv").unwrap();
        let bob_child = split_network_url("ftp://nas/b/movie.mkv").unwrap();
        assert_eq!(
            lookup_credentials(&inner, &alice_child).unwrap(),
            Some(("alice".to_string(), "one".to_string()))
        );
        assert_eq!(
            lookup_credentials(&inner, &bob_child).unwrap(),
            Some(("bob".to_string(), "two".to_string()))
        );
    }

    #[test]
    fn file_tokens_are_random_and_not_path_derived() {
        let inner = Arc::new(Mutex::new(NetworkInner::default()));
        let first = register_file(&inner, FileSource::Local(PathBuf::from("clip.mkv"))).unwrap();
        let second = register_file(&inner, FileSource::Local(PathBuf::from("clip.mkv"))).unwrap();
        assert_ne!(first, second);
        assert_eq!(first.len(), 64);
        assert!(first.chars().all(|character| character.is_ascii_hexdigit()));
    }

    #[test]
    fn loopback_requests_require_the_app_context() {
        let mut headers = HashMap::new();
        headers.insert("origin".to_string(), "https://evil.example".to_string());
        let request = Request {
            method: "GET".to_string(),
            path: "/file/token/clip.mkv".to_string(),
            headers,
            allow_origin: None,
        };
        assert!(!request_is_app(&request));

        let mut headers = HashMap::new();
        headers.insert("host".to_string(), "attacker.example".to_string());
        headers.insert("origin".to_string(), "http://tauri.localhost".to_string());
        let request = Request {
            method: "GET".to_string(),
            path: "/file/token/clip.mkv".to_string(),
            headers,
            allow_origin: Some("http://tauri.localhost".to_string()),
        };
        assert!(!request_is_app(&request));

        let mut headers = HashMap::new();
        headers.insert("host".to_string(), "127.0.0.1:9000".to_string());
        headers.insert("origin".to_string(), "http://tauri.localhost".to_string());
        let request = Request {
            method: "GET".to_string(),
            path: "/file/token/clip.mkv".to_string(),
            headers,
            allow_origin: Some("http://tauri.localhost".to_string()),
        };
        assert!(request_is_app(&request));
    }

    #[test]
    fn parses_unix_listing_with_spaces() {
        let entry = parse_ftp_list_line("-rw-r--r-- 1 owner group 12345 Jan 02 12:30 my movie.mkv")
            .unwrap();
        assert_eq!(entry.name, "my movie.mkv");
        assert!(!entry.is_dir);
        assert_eq!(entry.size, Some(12345));
    }

    #[test]
    fn parses_directory_listing_lines() {
        let directory =
            parse_ftp_list_line("drwxr-xr-x 2 owner group 4096 Jan 02 12:30 Movies").unwrap();
        assert!(directory.is_dir);
        assert_eq!(directory.name, "Movies");
        let dos = parse_ftp_list_line("01-02-26  03:04PM       <DIR>          Movies").unwrap();
        assert!(dos.is_dir);
        assert_eq!(dos.name, "Movies");
    }

    #[test]
    fn parses_ranges() {
        assert_eq!(parse_range("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range("bytes=500-", 1000), Some((500, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range("bytes=1000-", 1000), None);
        assert_eq!(parse_range("bytes=0-1,2-3", 1000), None);
    }

    #[test]
    fn maps_media_extensions() {
        assert_eq!(
            media_kind_for_url("/media/movie.mkv"),
            Some(MediaKind::Video)
        );
        assert_eq!(
            media_kind_for_url("/media/song.flac"),
            Some(MediaKind::Audio)
        );
        assert_eq!(
            media_kind_for_url("/media/cover.jpg"),
            Some(MediaKind::Image)
        );
        assert_eq!(media_kind_for_url("/media/notes.txt"), None);
    }

    #[test]
    fn smb_location_builds_unc_path() {
        let url = split_network_url("smb://nas/media/Movies/Clip.mkv").unwrap();
        let location = parse_smb(&url).unwrap();
        assert_eq!(location.unc(), "\\\\nas\\media\\Movies\\Clip.mkv");
    }

    #[test]
    fn smb_rejects_traversal_and_invalid_segments() {
        for bad in [
            "smb://nas/../secret/a.mkv",
            "smb://nas/share/../secret.mkv",
            "smb://nas/share/%2e%2e/secret.mkv",
            "smb://nas/share/./clip.mkv",
            "smb://nas/share/a%5cb.mkv",
            "smb://nas/share/a%2fb.mkv",
            "smb://nas/share/a%00b.mkv",
            "smb://../share/clip.mkv",
            "smb://./share/clip.mkv",
        ] {
            let url = split_network_url(bad).unwrap();
            assert!(parse_smb(&url).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn parses_and_validates_ftp_pasv_endpoints() {
        assert_eq!(
            parse_pasv_endpoint("Entering Passive Mode (192,168,1,10,195,149)").unwrap(),
            (Ipv4Addr::new(192, 168, 1, 10), 195 * 256 + 149)
        );
        for bad in [
            "no parens here",
            "inverted )( parens",
            "empty ()",
            "(1,2,3,4,5)",
            "(1,2,3,4,5,6,7)",
            "(256,0,0,1,10,20)",
            "(127,0,0,1,bad,20)",
            "(127,0,0,1,0,0)",
            "(127,bad,0,0,1,10,20)",
        ] {
            assert!(parse_pasv_endpoint(bad).is_err(), "{bad} should fail");
        }

        assert!(validate_pasv_peer(
            Ipv4Addr::new(192, 168, 1, 10),
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 10))
        )
        .is_ok());
        assert!(validate_pasv_peer(
            Ipv4Addr::new(127, 0, 0, 1),
            IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1))
        )
        .is_ok());
        assert!(validate_pasv_peer(
            Ipv4Addr::new(127, 0, 0, 1),
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 5))
        )
        .is_err());
        assert!(validate_pasv_peer(
            Ipv4Addr::new(169, 254, 169, 254),
            IpAddr::V4(Ipv4Addr::new(203, 0, 113, 5))
        )
        .is_err());
        assert!(validate_pasv_peer(
            Ipv4Addr::new(192, 168, 1, 10),
            IpAddr::V6(Ipv4Addr::new(192, 168, 1, 10).to_ipv6_mapped())
        )
        .is_ok());
    }

    #[test]
    fn validates_recording_stream_urls() {
        for good in [
            "rtsp://cam.local/stream1",
            "rtsps://cam.local/live",
            "rtmp://host/app/key",
            "rtmps://host/app/key",
            "udp://239.0.0.1:1234",
            "rtp://239.0.0.1:5004",
            "http://example.com/live.m3u8",
            "https://example.com/live.m3u8",
        ] {
            assert!(validate_recording_url(good).is_ok(), "{good} should be allowed");
        }
        for bad in [
            "",
            "-i file:///etc/passwd",
            "file:///C:/secret.mp4",
            "concat:a.mp4|b.mp4",
            "subfile://C:/secret.mp4",
            "ftp://nas/movie.mkv",
            "rtsp://cam.local/a\r\nb",
        ] {
            assert!(validate_recording_url(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn hls_filename_rejects_drive_prefix_and_traversal() {
        assert!(is_safe_hls_filename("index.m3u8"));
        assert!(is_safe_hls_filename("seg00001.ts"));
        assert!(!is_safe_hls_filename(""));
        assert!(!is_safe_hls_filename("."));
        assert!(!is_safe_hls_filename(".."));
        assert!(!is_safe_hls_filename("C:evil.ts"));
        assert!(!is_safe_hls_filename("a/b.ts"));
        assert!(!is_safe_hls_filename("a\\b.ts"));
    }

    #[test]
    fn decodes_ftp_paths_for_commands() {
        let url = split_network_url("ftp://user:pass@nas/my%20folder/movie.mkv").unwrap();
        let location = parse_ftp(&url).unwrap();
        assert_eq!(location.host, "nas");
        assert_eq!(location.user, "user");
        assert_eq!(location.pass, "pass");
        assert_eq!(location.path, "/my folder/movie.mkv");
    }

    #[test]
    fn serves_local_files_with_byte_ranges() {
        let dir = std::env::temp_dir().join(format!("vyu-net-test-{}", now_millis()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.bin");
        fs::write(&path, b"0123456789").unwrap();

        let inner = Arc::new(Mutex::new(NetworkInner::default()));
        let port = ensure_server(&inner).unwrap();
        let token = register_file(&inner, FileSource::Local(path.clone())).unwrap();

        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let request = format!(
            "GET /file/{token}/sample.bin HTTP/1.1\r\nHost: localhost\r\nRange: bytes=2-5\r\n\r\n"
        );
        stream.write_all(request.as_bytes()).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();

        assert!(response.starts_with("HTTP/1.1 206"));
        assert!(response.contains("Content-Range: bytes 2-5/10"));
        assert!(response.ends_with("2345"));
        let _ = fs::remove_dir_all(&dir);
    }
}
