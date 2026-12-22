// Optical disc support. Audio CDs are read as raw CDDA sectors and streamed as
// a virtual WAV through the existing loopback HTTP server, so tracks start
// immediately and can be seeked without ripping them to disk. DVD-Video titles
// are stitched with FFmpeg into a browser-playable MP4 in the display cache;
// Blu-ray titles use the session temp folder because a stream copy can be much
// larger than the cache bound. Both open through the normal local playback
// pipeline.
//
// Disc entries are exposed as stable `vyu-disc://<drive>/<kind>/<id>.<ext>`
// paths. The rest of the frontend can therefore use its existing navigation,
// queue, resume and media-session code without special cases.

use std::ffi::c_void;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, UNIX_EPOCH};

use serde::Serialize;

use crate::commands::display::{display_cache_dir, record_display_cache_write};
use crate::commands::network::NetworkState;
use crate::constants::{AUDIO_EXTS_RUST, VIDEO_EXTS_RUST};
use crate::util::{ffmpeg_command, ffprobe_command, hash_path_xxh3};

#[cfg(target_os = "windows")]
use windows::core::HSTRING;
#[cfg(target_os = "windows")]
use windows::Win32::Devices::Cdrom::{
    CDROM_TOC, CDDA, IOCTL_CDROM_RAW_READ, IOCTL_CDROM_READ_TOC, RAW_READ_INFO,
};
#[cfg(target_os = "windows")]
use windows::Win32::Foundation::{CloseHandle, GENERIC_READ, HANDLE};
#[cfg(target_os = "windows")]
use windows::Win32::Storage::FileSystem::{
    CreateFileW, GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW, FILE_ATTRIBUTE_NORMAL,
    FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
};
#[cfg(target_os = "windows")]
use windows::Win32::System::IO::DeviceIoControl;

const DRIVE_CDROM: u32 = 5;
const CD_SECTOR_BYTES: u64 = 2352;
const CD_SECTORS_PER_SECOND: u64 = 75;
const WAV_HEADER_BYTES: u64 = 44;
const CDDA_CHUNK_SECTORS: u32 = 64;
const BD_STREAM_ID_BASE: u32 = 1_000_000;
const MAX_DATA_DISC_ENTRIES: usize = 200;
const MAX_DATA_SCAN_DEPTH: usize = 3;

static PREPARE_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct DiscPath {
    pub letter: char,
    pub kind: String,
    pub id: u32,
    pub ext: String,
}

/// A single audio-CD track streamed by the loopback server.
#[derive(Clone)]
pub(crate) struct CddaTrack {
    pub letter: char,
    pub start_lba: u32,
    pub sectors: u32,
    pub track_number: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpticalDriveInfo {
    pub path: String,
    pub letter: String,
    pub label: String,
    pub has_media: bool,
    pub kind: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpticalEntry {
    pub path: String,
    pub media_kind: String,
    pub number: u32,
    pub label: String,
    pub duration_secs: Option<f64>,
    pub size_bytes: Option<u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpticalDisc {
    pub drive: String,
    pub letter: String,
    pub label: String,
    pub kind: String,
    pub encrypted: bool,
    pub entries: Vec<OpticalEntry>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpticalSource {
    /// `url` for streamed audio CD tracks, `file` for prepared video titles.
    pub kind: String,
    pub url: Option<String>,
    pub path: Option<String>,
}

struct VolumeInfo {
    label: String,
    serial: u32,
}

struct AudioTrackInfo {
    number: u32,
    start_lba: u32,
    sectors: u32,
}

struct DvdTitle {
    vts: u32,
    size: u64,
    duration: Option<f64>,
}

struct BdTitle {
    playlist_id: u32,
    size: u64,
    duration: Option<f64>,
}

#[derive(Debug, PartialEq)]
struct PlayItem {
    clip: u32,
    in_time: u32,
    out_time: u32,
}

// ── Pseudo paths ──

fn disc_entry_path(letter: char, kind: &str, id: u32, ext: &str) -> String {
    format!("vyu-disc://{letter}/{kind}/{id}.{ext}")
}

pub(crate) fn parse_disc_path(raw: &str) -> Result<DiscPath, String> {
    let rest = raw
        .strip_prefix("vyu-disc://")
        .ok_or_else(|| "Not an optical disc path".to_string())?;
    let (drive, rest) = rest
        .split_once('/')
        .ok_or_else(|| "Optical disc path is missing a drive".to_string())?;
    if drive.len() != 1 {
        return Err("Optical disc path has an invalid drive".to_string());
    }
    let letter = drive
        .chars()
        .next()
        .filter(|c| c.is_ascii_alphabetic())
        .ok_or_else(|| "Optical disc path has an invalid drive".to_string())?
        .to_ascii_uppercase();

    let (kind, rest) = rest
        .split_once('/')
        .ok_or_else(|| "Optical disc path is missing a disc type".to_string())?;
    if !matches!(kind, "dvd" | "bd" | "cd") {
        return Err("Optical disc path has an unknown disc type".to_string());
    }
    let (stem, ext) = rest
        .rsplit_once('.')
        .ok_or_else(|| "Optical disc path is missing an extension".to_string())?;
    let ext = ext.to_ascii_lowercase();
    let expected = if kind == "cd" { "wav" } else { "m2ts" };
    if ext != expected {
        return Err("Optical disc path has an unexpected extension".to_string());
    }
    let id: u32 = stem
        .parse()
        .map_err(|_| "Optical disc path has an invalid title".to_string())?;
    if id == 0 {
        return Err("Optical disc path has an invalid title".to_string());
    }
    Ok(DiscPath {
        letter,
        kind: kind.to_string(),
        id,
        ext,
    })
}

fn normalize_letter(value: &str) -> Result<char, String> {
    let trimmed = value.trim();
    let rest = trimmed
        .strip_prefix("\\\\.\\")
        .or_else(|| trimmed.strip_prefix("//./"))
        .unwrap_or(trimmed);
    let mut chars = rest.chars();
    let letter = chars
        .next()
        .filter(|c| c.is_ascii_alphabetic())
        .ok_or_else(|| "Enter an optical drive letter".to_string())?
        .to_ascii_uppercase();
    let suffix: String = chars.collect();
    if !matches!(suffix.as_str(), "" | ":" | "\\" | ":\\" | "/" | ":/") {
        return Err("Enter an optical drive letter".to_string());
    }
    Ok(letter)
}

fn drive_root(letter: char) -> String {
    format!("{letter}:\\")
}

fn drive_device(letter: char) -> String {
    format!("\\\\.\\{letter}:")
}

// ── Drive and media inspection ──

fn drive_type(letter: char) -> u32 {
    #[cfg(target_os = "windows")]
    unsafe {
        let root = HSTRING::from(drive_root(letter));
        return GetDriveTypeW(&root);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = letter;
        0
    }
}

fn volume_info(letter: char) -> Option<VolumeInfo> {
    #[cfg(target_os = "windows")]
    unsafe {
        let root = HSTRING::from(drive_root(letter));
        let mut label = [0u16; 256];
        let mut serial = 0u32;
        if GetVolumeInformationW(
            &root,
            Some(&mut label),
            Some(&mut serial),
            None,
            None,
            None,
        )
        .is_err()
        {
            return None;
        }
        let len = label.iter().position(|&c| c == 0).unwrap_or(label.len());
        return Some(VolumeInfo {
            label: String::from_utf16_lossy(&label[..len])
                .trim()
                .to_string(),
            serial,
        });
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = letter;
        None
    }
}

fn volume_label(letter: char) -> String {
    volume_info(letter)
        .map(|info| info.label)
        .unwrap_or_default()
}

fn volume_serial(letter: char) -> u32 {
    volume_info(letter).map(|info| info.serial).unwrap_or(0)
}

fn open_drive(letter: char) -> Result<DriveHandle, String> {
    #[cfg(target_os = "windows")]
    unsafe {
        let device = HSTRING::from(drive_device(letter));
        return CreateFileW(
            &device,
            GENERIC_READ.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE,
            None,
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL,
            None,
        )
        .map(DriveHandle)
        .map_err(|e| format!("Could not open drive {letter}: {e}"));
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = letter;
        Err("Optical drives are only supported on Windows".to_string())
    }
}

struct DriveHandle(HANDLE);

impl Drop for DriveHandle {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

fn read_toc(letter: char) -> Result<CDROM_TOC, String> {
    let handle = open_drive(letter)?;
    let mut toc = CDROM_TOC::default();
    let mut returned = 0u32;
    unsafe {
        DeviceIoControl(
            handle.0,
            IOCTL_CDROM_READ_TOC,
            None,
            0,
            Some(&mut toc as *mut _ as *mut c_void),
            std::mem::size_of::<CDROM_TOC>() as u32,
            Some(&mut returned),
            None,
        )
    }
    .map_err(|e| format!("Could not read the disc table of contents: {e}"))?;
    Ok(toc)
}

fn msf_to_lba(address: [u8; 4]) -> u32 {
    let minutes = address[1] as u32;
    let seconds = address[2] as u32;
    let frames = address[3] as u32;
    (minutes * 60 + seconds) * 75 + frames
}

fn audio_tracks(toc: &CDROM_TOC) -> Vec<AudioTrackInfo> {
    let mut entries: Vec<(u32, u32, bool)> = toc
        .TrackData
        .iter()
        .filter(|track| track.TrackNumber != 0)
        .map(|track| {
            let lba = msf_to_lba(track.Address).saturating_sub(150);
            // Control bit 2 marks a data track.
            let is_data = track._bitfield & 0x04 != 0;
            (track.TrackNumber as u32, lba, is_data)
        })
        .collect();
    entries.sort_by_key(|(number, _, _)| *number);

    let mut tracks = Vec::new();
    for (index, &(number, start_lba, is_data)) in entries.iter().enumerate() {
        if number == 0xAA || is_data {
            continue;
        }
        let end_lba = entries
            .get(index + 1)
            .map(|(_, lba, _)| *lba)
            .unwrap_or(start_lba);
        let sectors = end_lba.saturating_sub(start_lba);
        if sectors == 0 {
            continue;
        }
        tracks.push(AudioTrackInfo {
            number,
            start_lba,
            sectors,
        });
    }
    tracks
}

fn has_dvd_video(root: &str) -> bool {
    let video_ts = Path::new(root).join("VIDEO_TS");
    video_ts.join("VIDEO_TS.IFO").is_file() || video_ts.is_dir()
}

fn has_bluray_video(root: &str) -> bool {
    let bdmv = Path::new(root).join("BDMV");
    bdmv.join("index.bdmv").is_file() || bdmv.join("PLAYLIST").is_dir()
}

fn disc_kind(letter: char, root: &str) -> String {
    if has_bluray_video(root) {
        "blu-ray".to_string()
    } else if has_dvd_video(root) {
        "dvd".to_string()
    } else if read_toc(letter)
        .map(|toc| !audio_tracks(&toc).is_empty())
        .unwrap_or(false)
    {
        "audio-cd".to_string()
    } else if volume_info(letter).is_some() {
        "data".to_string()
    } else {
        "empty".to_string()
    }
}

fn list_drives() -> Vec<OpticalDriveInfo> {
    let mask = unsafe { GetLogicalDrives() };
    let mut drives = Vec::new();
    for index in 0..26u32 {
        if mask & (1 << index) == 0 {
            continue;
        }
        let letter = (b'A' + index as u8) as char;
        if drive_type(letter) != DRIVE_CDROM {
            continue;
        }
        let root = drive_root(letter);
        let kind = disc_kind(letter, &root);
        let has_media = kind != "empty";
        let label = volume_label(letter);
        drives.push(OpticalDriveInfo {
            path: root,
            letter: letter.to_string(),
            label,
            has_media,
            kind,
        });
    }
    drives
}

// ── Audio CD streaming ──

fn wav_header(data_len: u32) -> [u8; 44] {
    let mut header = [0u8; 44];
    header[0..4].copy_from_slice(b"RIFF");
    header[4..8].copy_from_slice(&(36u32.saturating_add(data_len)).to_le_bytes());
    header[8..12].copy_from_slice(b"WAVE");
    header[12..16].copy_from_slice(b"fmt ");
    header[16..20].copy_from_slice(&16u32.to_le_bytes());
    header[20..22].copy_from_slice(&1u16.to_le_bytes());
    header[22..24].copy_from_slice(&2u16.to_le_bytes());
    header[24..28].copy_from_slice(&44100u32.to_le_bytes());
    header[28..32].copy_from_slice(&176400u32.to_le_bytes());
    header[32..34].copy_from_slice(&4u16.to_le_bytes());
    header[34..36].copy_from_slice(&16u16.to_le_bytes());
    header[36..40].copy_from_slice(b"data");
    header[40..44].copy_from_slice(&data_len.to_le_bytes());
    header
}

pub(crate) fn cdda_wav_len(track: &CddaTrack) -> u64 {
    WAV_HEADER_BYTES + track.sectors as u64 * CD_SECTOR_BYTES
}

fn read_cdda_sectors(
    handle: &DriveHandle,
    letter: char,
    start_lba: u32,
    count: u32,
) -> Result<Vec<u8>, String> {
    if count == 0 {
        return Ok(Vec::new());
    }
    let info = RAW_READ_INFO {
        DiskOffset: start_lba as i64 * CD_SECTOR_BYTES as i64,
        SectorCount: count,
        TrackMode: CDDA,
    };
    let mut buffer = vec![0u8; count as usize * CD_SECTOR_BYTES as usize];
    let mut returned = 0u32;
    unsafe {
        DeviceIoControl(
            handle.0,
            IOCTL_CDROM_RAW_READ,
            Some(&info as *const _ as *const c_void),
            std::mem::size_of::<RAW_READ_INFO>() as u32,
            Some(buffer.as_mut_ptr() as *mut c_void),
            buffer.len() as u32,
            Some(&mut returned),
            None,
        )
    }
    .map_err(|e| format!("Could not read audio from drive {letter}: {e}"))?;
    buffer.truncate(returned.min(buffer.len() as u32) as usize);
    Ok(buffer)
}

fn read_cdda_sectors_retry(
    handle: &DriveHandle,
    letter: char,
    start_lba: u32,
    count: u32,
) -> Result<Vec<u8>, String> {
    let mut last_error = String::new();
    for _ in 0..3 {
        match read_cdda_sectors(handle, letter, start_lba, count) {
            Ok(data) => return Ok(data),
            Err(error) => {
                last_error = error;
                std::thread::sleep(Duration::from_millis(60));
            }
        }
    }
    Err(last_error)
}

/// Writes a byte range of the virtual WAV for a CDDA track. Byte zero is the
/// 44-byte WAV header; the remainder is raw 16-bit/44.1kHz stereo PCM.
pub(crate) fn write_cdda_wav_range(
    track: &CddaTrack,
    start: u64,
    length: u64,
    out: &mut impl Write,
) -> io::Result<()> {
    let data_len = u32::try_from(track.sectors as u64 * CD_SECTOR_BYTES)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "CDDA track exceeds WAV size limit"))?;
    let header = wav_header(data_len);
    let mut remaining = length;
    let mut offset = start;

    if offset < WAV_HEADER_BYTES && remaining > 0 {
        let header_end = WAV_HEADER_BYTES.min(offset + remaining);
        out.write_all(&header[offset as usize..header_end as usize])?;
        remaining -= header_end - offset;
        offset = header_end;
    }

    if remaining == 0 {
        return Ok(());
    }

    let mut data_offset = offset.saturating_sub(WAV_HEADER_BYTES);
    let mut skip = (data_offset % CD_SECTOR_BYTES) as usize;
    data_offset -= skip as u64;
    let mut sector = track.start_lba + (data_offset / CD_SECTOR_BYTES) as u32;
    let track_end = track.start_lba.saturating_add(track.sectors);

    let mut data_left = remaining;
    let handle = open_drive(track.letter)
        .map_err(|error| io::Error::new(io::ErrorKind::Other, error))?;
    while data_left > 0 && sector < track_end {
        let want_sectors = ((data_left + skip as u64 + CD_SECTOR_BYTES - 1) / CD_SECTOR_BYTES)
            .min(CDDA_CHUNK_SECTORS as u64) as u32;
        let want_sectors = want_sectors.min(track_end - sector).max(1);
        let data = read_cdda_sectors_retry(&handle, track.letter, sector, want_sectors)
            .map_err(|error| io::Error::new(io::ErrorKind::Other, error))?;
        if data.is_empty() {
            break;
        }
        let available = data.len().saturating_sub(skip);
        let take = available.min(data_left as usize);
        if take == 0 {
            break;
        }
        out.write_all(&data[skip..skip + take])?;
        data_left -= take as u64;
        sector += want_sectors;
        skip = 0;
    }
    Ok(())
}

// ── DVD-Video titles ──

fn parse_vob_name(name: &str) -> Option<(u32, u32)> {
    let upper = name.to_ascii_uppercase();
    let rest = upper.strip_prefix("VTS_")?;
    let (vts, rest) = rest.split_once('_')?;
    let part = rest.strip_suffix(".VOB")?;
    let vts = vts.parse::<u32>().ok()?;
    let part = part.parse::<u32>().ok()?;
    Some((vts, part))
}

fn dvd_titles(root: &str) -> Vec<DvdTitle> {
    let video_ts = Path::new(root).join("VIDEO_TS");
    let Ok(entries) = fs::read_dir(&video_ts) else {
        return Vec::new();
    };
    let mut groups: Vec<(u32, Vec<(u32, PathBuf)>)> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let Some((vts, part)) = parse_vob_name(&name) else {
            continue;
        };
        if part == 0 {
            // VTS_XX_0.VOB is the title-set menu, not the title itself.
            continue;
        }
        let path = entry.path();
        if let Some(group) = groups.iter_mut().find(|(number, _)| *number == vts) {
            group.1.push((part, path));
        } else {
            groups.push((vts, vec![(part, path)]));
        }
    }

    let mut titles = Vec::new();
    for (vts, mut parts) in groups {
        parts.sort_by_key(|(part, _)| *part);
        let files: Vec<PathBuf> = parts.into_iter().map(|(_, path)| path).collect();
        let size = files
            .iter()
            .filter_map(|file| fs::metadata(file).ok())
            .map(|meta| meta.len())
            .sum();
        if size == 0 {
            continue;
        }
        let durations: Option<Vec<f64>> = files.iter().map(|file| file_duration(file)).collect();
        let duration = durations.map(|values| values.iter().sum());
        titles.push(DvdTitle {
            vts,
            size,
            duration,
        });
    }
    titles.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.vts.cmp(&b.vts)));
    titles
}

fn dvd_title_files(root: &str, vts: u32) -> Result<Vec<PathBuf>, String> {
    let video_ts = Path::new(root).join("VIDEO_TS");
    let entries = fs::read_dir(&video_ts)
        .map_err(|e| format!("Could not open the DVD VIDEO_TS folder: {e}"))?;
    let mut parts = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if let Some((found_vts, part)) = parse_vob_name(&name) {
            if found_vts == vts && part > 0 {
                parts.push((part, entry.path()));
            }
        }
    }
    parts.sort_by_key(|(part, _)| *part);
    let files: Vec<PathBuf> = parts.into_iter().map(|(_, path)| path).collect();
    if files.is_empty() {
        return Err("That DVD title is no longer on the disc".to_string());
    }
    Ok(files)
}

// ── Blu-ray titles ──

fn parse_mpls(data: &[u8]) -> Option<Vec<PlayItem>> {
    if data.len() < 40 || &data[0..4] != b"MPLS" {
        return None;
    }
    let read_u32 = |offset: usize| -> Option<u32> {
        let bytes = data.get(offset..offset + 4)?;
        Some(u32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
    };
    let playlist_start = read_u32(8)? as usize;
    let Some(mut offset) = playlist_start.checked_add(10) else {
        return None;
    };
    if offset > data.len() {
        return None;
    }
    let item_count =
        u16::from_be_bytes([data[playlist_start + 6], data[playlist_start + 7]]) as usize;
    let mut items = Vec::new();
    for _ in 0..item_count {
        if offset + 2 > data.len() {
            return None;
        }
        let item_len = u16::from_be_bytes([data[offset], data[offset + 1]]) as usize;
        let body = offset + 2;
        if item_len < 19 || body + item_len > data.len() {
            return None;
        }
        let clip = std::str::from_utf8(&data[body..body + 5])
            .ok()?
            .parse::<u32>()
            .ok()?;
        let in_time = u32::from_be_bytes([
            data[body + 11],
            data[body + 12],
            data[body + 13],
            data[body + 14],
        ]);
        let out_time = u32::from_be_bytes([
            data[body + 15],
            data[body + 16],
            data[body + 17],
            data[body + 18],
        ]);
        items.push(PlayItem {
            clip,
            in_time,
            out_time,
        });
        offset = body + item_len;
    }
    Some(items)
}

fn playlist_id(name: &str) -> Option<u32> {
    let stem = name.to_ascii_lowercase();
    let stem = stem.strip_suffix(".mpls")?;
    stem.parse::<u32>().ok()
}

fn stream_id(name: &str) -> Option<u32> {
    let stem = name.to_ascii_lowercase();
    let stem = stem.strip_suffix(".m2ts")?;
    stem.parse::<u32>().ok()
}

fn bluray_title_files(root: &str, id: u32) -> Result<Vec<PathBuf>, String> {
    let bdmv = Path::new(root).join("BDMV");
    if id >= BD_STREAM_ID_BASE {
        let stream = bdmv
            .join("STREAM")
            .join(format!("{:05}.m2ts", id - BD_STREAM_ID_BASE));
        if stream.is_file() {
            return Ok(vec![stream]);
        }
        return Err("That Blu-ray title is no longer on the disc".to_string());
    }
    let playlist = bdmv.join("PLAYLIST").join(format!("{id:05}.mpls"));
    if let Ok(data) = fs::read(&playlist) {
        if let Some(items) = parse_mpls(&data) {
            let files: Vec<PathBuf> = items
                .iter()
                .filter_map(|item| {
                    let path = bdmv
                        .join("STREAM")
                        .join(format!("{:05}.m2ts", item.clip));
                    path.is_file().then_some(path)
                })
                .collect();
            if !files.is_empty() {
                return Ok(files);
            }
        }
    }
    let stream = bdmv.join("STREAM").join(format!("{id:05}.m2ts"));
    if stream.is_file() {
        return Ok(vec![stream]);
    }
    Err("That Blu-ray title is no longer on the disc".to_string())
}

fn bluray_titles(root: &str) -> Vec<BdTitle> {
    let bdmv = Path::new(root).join("BDMV");
    let mut titles = Vec::new();
    let mut seen = std::collections::HashSet::new();

    if let Ok(entries) = fs::read_dir(bdmv.join("PLAYLIST")) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let Some(id) = playlist_id(&name) else {
                continue;
            };
            let Ok(data) = fs::read(entry.path()) else {
                continue;
            };
            let Some(items) = parse_mpls(&data) else {
                continue;
            };
            if items.is_empty() {
                continue;
            }
            let clips: Vec<PathBuf> = items
                .iter()
                .filter_map(|item| {
                    let path = bdmv
                        .join("STREAM")
                        .join(format!("{:05}.m2ts", item.clip));
                    path.is_file().then_some(path)
                })
                .collect();
            if clips.is_empty() {
                continue;
            }
            let duration = items
                .iter()
                .map(|item| {
                    item.out_time.saturating_sub(item.in_time) as f64 / 45_000.0
                })
                .sum::<f64>();
            if duration < 30.0 {
                continue;
            }
            let signature = format!(
                "{}:{:.1}",
                items
                    .iter()
                    .map(|item| item.clip)
                    .map(|clip| clip.to_string())
                    .collect::<Vec<_>>()
                    .join(","),
                duration
            );
            if !seen.insert(signature) {
                continue;
            }
            let size = clips
                .iter()
                .filter_map(|file| fs::metadata(file).ok())
                .map(|meta| meta.len())
                .sum();
            titles.push(BdTitle {
                playlist_id: id,
                size,
                duration: Some(duration),
            });
        }
    }

    if titles.is_empty() {
        if let Ok(entries) = fs::read_dir(bdmv.join("STREAM")) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                let Some(id) = stream_id(&name) else {
                    continue;
                };
                let path = entry.path();
                let size = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
                if size == 0 {
                    continue;
                }
                titles.push(BdTitle {
                    playlist_id: BD_STREAM_ID_BASE + id,
                    size,
                    duration: file_duration(&path),
                });
            }
        }
    }

    titles.sort_by(|a, b| {
        b.duration
            .unwrap_or(0.0)
            .partial_cmp(&a.duration.unwrap_or(0.0))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.size.cmp(&a.size))
            .then_with(|| a.playlist_id.cmp(&b.playlist_id))
    });
    titles.truncate(100);
    titles
}

// ── Data discs ──

fn is_media_file(name: &str) -> Option<&'static str> {
    let ext = name
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .unwrap_or_default();
    if VIDEO_EXTS_RUST.contains(&ext.as_str()) {
        Some("video")
    } else if AUDIO_EXTS_RUST.contains(&ext.as_str()) {
        Some("audio")
    } else {
        None
    }
}

fn data_entries(root: &str) -> Vec<OpticalEntry> {
    fn walk(dir: &Path, depth: usize, out: &mut Vec<OpticalEntry>) {
        if depth > MAX_DATA_SCAN_DEPTH || out.len() >= MAX_DATA_DISC_ENTRIES {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            if out.len() >= MAX_DATA_DISC_ENTRIES {
                return;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let path = entry.path();
            if path.is_dir() {
                walk(&path, depth + 1, out);
            } else if let Some(kind) = is_media_file(&name) {
                let size = entry.metadata().ok().map(|meta| meta.len());
                out.push(OpticalEntry {
                    path: path.to_string_lossy().to_string(),
                    media_kind: kind.to_string(),
                    number: out.len() as u32 + 1,
                    label: name,
                    duration_secs: None,
                    size_bytes: size,
                });
            }
        }
    }

    let mut entries = Vec::new();
    walk(Path::new(root), 0, &mut entries);
    entries.sort_by(|a, b| a.path.to_lowercase().cmp(&b.path.to_lowercase()));
    for (index, entry) in entries.iter_mut().enumerate() {
        entry.number = index as u32 + 1;
    }
    entries
}

// ── Disc enumeration ──

fn read_disc(drive: &str) -> Result<OpticalDisc, String> {
    let letter = normalize_letter(drive)?;
    let root = drive_root(letter);
    let kind = disc_kind(letter, &root);
    if kind == "empty" {
        return Err(format!("No disc found in drive {letter}:"));
    }
    let label = volume_label(letter);
    let mut entries = Vec::new();

    match kind.as_str() {
        "audio-cd" => {
            let toc = read_toc(letter)?;
            for track in audio_tracks(&toc) {
                entries.push(OpticalEntry {
                    path: disc_entry_path(letter, "cd", track.number, "wav"),
                    media_kind: "audio".to_string(),
                    number: track.number,
                    label: String::new(),
                    duration_secs: Some(
                        track.sectors as f64 / CD_SECTORS_PER_SECOND as f64,
                    ),
                    size_bytes: Some(track.sectors as u64 * CD_SECTOR_BYTES),
                });
            }
        }
        "dvd" => {
            for (index, title) in dvd_titles(&root).into_iter().enumerate() {
                entries.push(OpticalEntry {
                    path: disc_entry_path(letter, "dvd", title.vts, "m2ts"),
                    media_kind: "video".to_string(),
                    number: index as u32 + 1,
                    label: format!("VTS {:02}", title.vts),
                    duration_secs: title.duration,
                    size_bytes: Some(title.size),
                });
            }
        }
        "blu-ray" => {
            for (index, title) in bluray_titles(&root).into_iter().enumerate() {
                let label_id = if title.playlist_id >= BD_STREAM_ID_BASE {
                    title.playlist_id - BD_STREAM_ID_BASE
                } else {
                    title.playlist_id
                };
                entries.push(OpticalEntry {
                    path: disc_entry_path(letter, "bd", title.playlist_id, "m2ts"),
                    media_kind: "video".to_string(),
                    number: index as u32 + 1,
                    label: format!("{label_id:05}"),
                    duration_secs: title.duration,
                    size_bytes: Some(title.size),
                });
            }
        }
        "data" => {
            entries = data_entries(&root);
        }
        _ => {}
    }

    // Unusual or authored discs may have no VOB/playlist titles we can group;
    // fall back to the raw media files so the disc is still usable.
    if entries.is_empty() && matches!(kind.as_str(), "dvd" | "blu-ray") {
        entries = data_entries(&root);
    }

    let encrypted = kind == "blu-ray" && Path::new(&root).join("BDMV").join("AACS").is_dir();
    Ok(OpticalDisc {
        drive: root,
        letter: letter.to_string(),
        label,
        kind,
        encrypted,
        entries,
    })
}

// ── Title preparation ──

fn file_duration(path: &Path) -> Option<f64> {
    let output = ffprobe_command()
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=nw=1:nk=1",
        ])
        .arg(path)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout)
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|value| value.is_finite() && *value > 0.0)
}

#[derive(Default)]
struct CodecInfo {
    has_video: bool,
    has_audio: bool,
    copy_video: bool,
    copy_audio: bool,
}

fn probe_codecs(path: &Path) -> CodecInfo {
    let output = ffprobe_command()
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_type,codec_name",
            "-of",
            "json",
        ])
        .arg(path)
        .output();
    let Ok(output) = output else {
        return CodecInfo::default();
    };
    if !output.status.success() {
        return CodecInfo::default();
    }
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&output.stdout) else {
        return CodecInfo::default();
    };
    let mut info = CodecInfo::default();
    if let Some(streams) = value.get("streams").and_then(|value| value.as_array()) {
        for stream in streams {
            let kind = stream.get("codec_type").and_then(|value| value.as_str());
            let codec = stream.get("codec_name").and_then(|value| value.as_str());
            match kind {
                Some("video") => {
                    info.has_video = true;
                    info.copy_video = matches!(codec, Some("h264"));
                }
                Some("audio") => {
                    info.has_audio = true;
                    info.copy_audio = matches!(codec, Some("aac") | Some("mp3"));
                }
                _ => {}
            }
        }
    }
    info
}

fn escape_concat_path(path: &Path) -> String {
    path.to_string_lossy()
        .replace('\\', "/")
        .replace('\'', "'\\''")
}

fn title_fingerprint(letter: char, disc: &DiscPath, files: &[PathBuf]) -> String {
    let mut fingerprint = format!(
        "{}:{}:{}:{}",
        letter,
        disc.kind,
        disc.id,
        volume_serial(letter)
    );
    for file in files {
        let size = fs::metadata(file).map(|meta| meta.len()).unwrap_or(0);
        let modified = fs::metadata(file)
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_nanos())
            .unwrap_or(0);
        fingerprint.push_str(&format!("|{}:{size}:{modified}", file.display()));
    }
    hash_path_xxh3(&fingerprint)
}

fn run_title_ffmpeg(
    files: &[PathBuf],
    output: &Path,
    copy_video: bool,
    copy_audio: bool,
    concat_list: Option<&Path>,
) -> Result<Option<String>, String> {
    let mut command = ffmpeg_command();
    command.args(["-y", "-hide_banner", "-loglevel", "error"]);
    if let Some(list) = concat_list {
        command
            .args(["-f", "concat", "-safe", "0", "-i"])
            .arg(list);
    } else if let Some(file) = files.first() {
        command.arg("-i").arg(file);
    } else {
        return Ok(Some("No video files were found for this disc title".into()));
    }

    command.args(["-map", "0:v:0?", "-map", "0:a:0?"]);
    if copy_video {
        command.args(["-c:v", "copy"]);
    } else {
        command.args([
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-vf",
            "yadif=mode=send_frame:deint=interlaced,scale=trunc(iw/2)*2:trunc(ih/2)*2",
        ]);
    }
    if copy_audio {
        command.args(["-c:a", "copy"]);
    } else {
        command.args(["-c:a", "aac", "-b:a", "192k", "-ac", "2"]);
    }
    command.args([
        "-sn",
        "-dn",
        "-movflags",
        "+faststart",
        "-f",
        "mp4",
    ]);
    command.arg(output);
    command.stdout(Stdio::null()).stderr(Stdio::piped());

    let output_result = command
        .output()
        .map_err(|error| format!("Could not start FFmpeg for the disc title: {error}"))?;
    if output_result.status.success()
        && output.metadata().map(|meta| meta.len() > 0).unwrap_or(false)
    {
        return Ok(None);
    }
    let _ = fs::remove_file(output);
    let detail = String::from_utf8_lossy(&output_result.stderr);
    let detail = detail.trim();
    let detail: String = detail
        .chars()
        .rev()
        .take(500)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    Ok(Some(if detail.is_empty() {
        "FFmpeg could not read this disc title".to_string()
    } else {
        detail
    }))
}

fn prepare_title(app: &tauri::AppHandle, disc: &DiscPath) -> Result<PathBuf, String> {
    let root = drive_root(disc.letter);
    let files = match disc.kind.as_str() {
        "dvd" => dvd_title_files(&root, disc.id)?,
        "bd" => bluray_title_files(&root, disc.id)?,
        _ => return Err("Only video titles can be prepared".to_string()),
    };
    if files.is_empty() {
        return Err("That disc title has no video files".to_string());
    }

    let cache_dir = if disc.kind == "bd" {
        // Blu-ray video is usually stream-copied and can be much larger than
        // the bounded display cache. Keep it for the session under the temp
        // folder, which is cleaned on close and at startup.
        let dir = std::env::temp_dir().join("Vyu-temp").join("disc");
        fs::create_dir_all(&dir)
            .map_err(|error| format!("Could not create the disc temp folder: {error}"))?;
        dir
    } else {
        display_cache_dir(app)
    };
    let record_cache = disc.kind == "dvd";
    let fingerprint = title_fingerprint(disc.letter, disc, &files);
    let cached = cache_dir.join(format!("{fingerprint}.mp4"));
    if cached
        .metadata()
        .map(|meta| meta.len() > 0)
        .unwrap_or(false)
    {
        return Ok(cached);
    }

    let unique = PREPARE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let codecs = probe_codecs(&files[0]);
    if !codecs.has_video {
        return Err(
            "Could not read this disc title. The disc may be copy-protected (CSS/AACS) or damaged."
                .to_string(),
        );
    }
    let temp = cache_dir.join(format!(
        "{fingerprint}.tmp-{}-{unique}.mp4",
        std::process::id()
    ));
    let concat_list = if files.len() > 1 {
        let list = cache_dir.join(format!(
            "{fingerprint}.tmp-{}-{unique}.txt",
            std::process::id()
        ));
        let mut text = String::from("ffconcat version 1.0\n");
        for file in &files {
            text.push_str(&format!("file '{}'\n", escape_concat_path(file)));
        }
        fs::write(&list, text)
            .map_err(|error| format!("Could not prepare the disc title playlist: {error}"))?;
        Some(list)
    } else {
        None
    };

    let force_transcode = disc.kind == "dvd";
    let copy_video = codecs.copy_video && !force_transcode;
    let mut copy_audio = codecs.copy_audio && !force_transcode;
    if !codecs.has_audio {
        copy_audio = true;
    }

    let mut result = run_title_ffmpeg(
        &files,
        &temp,
        copy_video,
        copy_audio,
        concat_list.as_deref(),
    );
    // Stream copy can fail when a later clip uses a different codec. Retry as a
    // full transcode before surfacing the error.
    if let Ok(Some(_)) = &result {
        if copy_video || copy_audio {
            let _ = fs::remove_file(&temp);
            result = run_title_ffmpeg(&files, &temp, false, false, concat_list.as_deref());
        }
    }
    if let Some(list) = &concat_list {
        let _ = fs::remove_file(list);
    }
    if let Some(error) = result? {
        let _ = fs::remove_file(&temp);
        return Err(format!(
            "Could not prepare this disc title. The disc may be copy-protected (CSS/AACS) or damaged. {error}"
        ));
    }

    if let Err(error) = fs::rename(&temp, &cached) {
        let _ = fs::remove_file(&temp);
        if cached
            .metadata()
            .map(|meta| meta.len() > 0)
            .unwrap_or(false)
        {
            return Ok(cached);
        }
        return Err(format!("Could not store the prepared disc title: {error}"));
    }
    if let Ok(metadata) = fs::metadata(&cached) {
        if record_cache {
            record_display_cache_write(metadata.len(), &cache_dir);
        }
    }
    Ok(cached)
}

// ── Tauri commands ──

#[tauri::command]
pub async fn list_optical_drives() -> Result<Vec<OpticalDriveInfo>, String> {
    tauri::async_runtime::spawn_blocking(list_drives)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn read_optical_disc(drive: String) -> Result<OpticalDisc, String> {
    tauri::async_runtime::spawn_blocking(move || read_disc(&drive))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn resolve_optical_entry(
    app: tauri::AppHandle,
    state: tauri::State<'_, NetworkState>,
    path: String,
) -> Result<OpticalSource, String> {
    let disc = parse_disc_path(&path)?;
    if disc.kind == "cd" {
        let toc = read_toc(disc.letter)?;
        let track = audio_tracks(&toc)
            .into_iter()
            .find(|track| track.number == disc.id)
            .ok_or_else(|| "That CD track is no longer available".to_string())?;
        let url = state.cdda_file_url(CddaTrack {
            letter: disc.letter,
            start_lba: track.start_lba,
            sectors: track.sectors,
            track_number: track.number,
        })?;
        return Ok(OpticalSource {
            kind: "url".to_string(),
            url: Some(url),
            path: None,
        });
    }

    let cached = tauri::async_runtime::spawn_blocking(move || prepare_title(&app, &disc))
        .await
        .map_err(|error| error.to_string())??;
    Ok(OpticalSource {
        kind: "file".to_string(),
        url: None,
        path: Some(cached.to_string_lossy().to_string()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msf(minutes: u8, seconds: u8, frames: u8) -> [u8; 4] {
        [0, minutes, seconds, frames]
    }

    #[test]
    fn parses_and_formats_disc_paths() {
        let path = disc_entry_path('e', "dvd", 7, "m2ts");
        assert_eq!(path, "vyu-disc://e/dvd/7.m2ts");
        let parsed = parse_disc_path(&path).unwrap();
        assert_eq!(parsed.letter, 'E');
        assert_eq!(parsed.kind, "dvd");
        assert_eq!(parsed.id, 7);
        assert_eq!(parsed.ext, "m2ts");
    }

    #[test]
    fn rejects_invalid_disc_paths() {
        assert!(parse_disc_path("C:\\movie.mkv").is_err());
        assert!(parse_disc_path("vyu-disc://E/dvd/0.m2ts").is_err());
        assert!(parse_disc_path("vyu-disc://E/cd/1.mp3").is_err());
        assert!(parse_disc_path("vyu-disc://EE/dvd/1.m2ts").is_err());
    }

    #[test]
    fn normalizes_drive_letters() {
        assert_eq!(normalize_letter("e:").unwrap(), 'E');
        assert_eq!(normalize_letter("E:\\").unwrap(), 'E');
        assert_eq!(normalize_letter("\\\\.\\E:").unwrap(), 'E');
        assert!(normalize_letter("").is_err());
        assert!(normalize_letter("E:\\folder").is_err());
    }

    #[test]
    fn converts_msf_to_lba_with_two_second_offset() {
        assert_eq!(msf_to_lba(msf(0, 2, 0)), 150);
        assert_eq!(msf_to_lba(msf(0, 2, 0)).saturating_sub(150), 0);
        assert_eq!(msf_to_lba(msf(0, 4, 0)).saturating_sub(150), 150);
    }

    #[test]
    fn lists_audio_tracks_from_toc() {
        let mut toc = CDROM_TOC::default();
        toc.TrackData[0].TrackNumber = 1;
        toc.TrackData[0].Address = msf(0, 2, 0);
        toc.TrackData[1].TrackNumber = 2;
        toc.TrackData[1].Address = msf(0, 4, 0);
        toc.TrackData[2].TrackNumber = 0xAA;
        toc.TrackData[2].Address = msf(0, 6, 0);
        let tracks = audio_tracks(&toc);
        assert_eq!(tracks.len(), 2);
        assert_eq!(tracks[0].number, 1);
        assert_eq!(tracks[0].start_lba, 0);
        assert_eq!(tracks[0].sectors, 150);
        assert_eq!(tracks[1].start_lba, 150);
        assert_eq!(tracks[1].sectors, 150);
    }

    #[test]
    fn skips_data_tracks_in_toc() {
        let mut toc = CDROM_TOC::default();
        toc.TrackData[0].TrackNumber = 1;
        toc.TrackData[0].Address = msf(0, 2, 0);
        toc.TrackData[0]._bitfield = 0x04;
        toc.TrackData[1].TrackNumber = 2;
        toc.TrackData[1].Address = msf(0, 4, 0);
        toc.TrackData[2].TrackNumber = 0xAA;
        toc.TrackData[2].Address = msf(0, 6, 0);
        let tracks = audio_tracks(&toc);
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].number, 2);
    }

    #[test]
    fn builds_a_valid_wav_header() {
        let header = wav_header(2352);
        assert_eq!(&header[0..4], b"RIFF");
        assert_eq!(u32::from_le_bytes(header[4..8].try_into().unwrap()), 36 + 2352);
        assert_eq!(&header[8..12], b"WAVE");
        assert_eq!(u16::from_le_bytes(header[22..24].try_into().unwrap()), 2);
        assert_eq!(u32::from_le_bytes(header[24..28].try_into().unwrap()), 44100);
        assert_eq!(u32::from_le_bytes(header[28..32].try_into().unwrap()), 176400);
        assert_eq!(&header[36..40], b"data");
        assert_eq!(u32::from_le_bytes(header[40..44].try_into().unwrap()), 2352);
    }

    #[test]
    fn parses_minimal_mpls_playlist() {
        let mut data = vec![0u8; 64];
        data[0..4].copy_from_slice(b"MPLS");
        data[8..12].copy_from_slice(&20u32.to_be_bytes());
        // PlayList at offset 20: length, reserved, item count, subpath count.
        data[20..24].copy_from_slice(&30u32.to_be_bytes());
        data[26..28].copy_from_slice(&1u16.to_be_bytes());
        data[30..32].copy_from_slice(&22u16.to_be_bytes());
        data[32..37].copy_from_slice(b"00001");
        data[37..41].copy_from_slice(b"M2TS");
        data[43..47].copy_from_slice(&1234u32.to_be_bytes());
        data[47..51].copy_from_slice(&46234u32.to_be_bytes());
        let items = parse_mpls(&data).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].clip, 1);
        assert_eq!(items[0].in_time, 1234);
        assert_eq!(items[0].out_time, 46234);
    }

    #[test]
    fn parses_dvd_vob_names() {
        assert_eq!(parse_vob_name("VTS_01_1.VOB"), Some((1, 1)));
        assert_eq!(parse_vob_name("vts_12_3.vob"), Some((12, 3)));
        assert_eq!(parse_vob_name("VTS_01_0.VOB"), Some((1, 0)));
        assert_eq!(parse_vob_name("movie.mkv"), None);
    }

    #[test]
    fn escapes_concat_paths() {
        assert_eq!(
            escape_concat_path(Path::new("C:\\Movies\\It's Here\\VTS_01_1.VOB")),
            "C:/Movies/It'\\''s Here/VTS_01_1.VOB"
        );
    }
}
