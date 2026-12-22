use rusqlite::params;
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};

use crate::database::connection::{
    get_db_path, unavailable_error, DatabaseStatus, DatabaseStatusState, DbConnection,
};
use crate::database::models::{
    FileMetadata, FileMetadataLight, FileMetadataPosition, ResumePosition,
};

fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn db_order() -> &'static tokio::sync::Mutex<()> {
    static ORDER: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    ORDER.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// Run SQLite work on a blocking thread instead of the UI thread. The async
/// gate keeps operations in invocation order, so rapid position/setting writes
/// still land last-write-wins.
async fn with_db<T, F>(app: AppHandle, task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&mut rusqlite::Connection) -> Result<T, String> + Send + 'static,
{
    let _order = db_order().lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let db = app
            .try_state::<DbConnection>()
            .ok_or_else(unavailable_error)?;
        let mut conn =
            db.0.lock()
                .map_err(|e| format!("Failed to lock database: {e}"))?;
        task(&mut conn)
    })
    .await
    .map_err(|e| format!("Database task failed: {e}"))?
}

/// Snapshot of the database initialization state for the frontend banner.
#[tauri::command]
pub fn database_status(app: AppHandle) -> DatabaseStatus {
    app.try_state::<DatabaseStatusState>()
        .map(|state| state.snapshot())
        .unwrap_or_default()
}

/// Retry a failed database init. A successful connection makes this a no-op.
#[tauri::command]
pub async fn retry_database_init(app: AppHandle) -> DatabaseStatus {
    static RETRY_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = RETRY_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let _ = crate::database::connection::init_with_status(&app);
        app.try_state::<DatabaseStatusState>()
            .map(|state| state.snapshot())
            .unwrap_or_default()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn db_get_file_metadata(
    app: AppHandle,
    path: String,
) -> Result<Option<FileMetadata>, String> {
    with_db(app, move |conn| {
        let mut stmt = conn
            .prepare_cached(
                "SELECT path, last_position, timestamp_data, clips_data, cut_data,
                    eq_data, subtitle_data, cd_color, last_viewed, pdf_bookmarks,
                    updated_at
             FROM file_metadata
             WHERE path = ?1",
            )
            .map_err(|e| format!("Failed to prepare query: {e}"))?;

        let result = stmt.query_row(params![path], |row| {
            Ok(FileMetadata {
                path: row.get(0)?,
                last_position: row.get(1)?,
                timestamp_data: row.get(2)?,
                clips_data: row.get(3)?,
                cut_data: row.get(4)?,
                eq_data: row.get(5)?,
                subtitle_data: row.get(6)?,
                cd_color: row.get(7)?,
                last_viewed: row.get(8)?,
                pdf_bookmarks: row.get(9)?,
                updated_at: row.get(10)?,
            })
        });

        match result {
            Ok(meta) => Ok(Some(meta)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(format!("Failed to execute query: {e}")),
        }
    })
    .await
}

#[tauri::command]
pub async fn db_save_file_metadata(
    app: AppHandle,
    path: String,
    last_position: Option<f64>,
    timestamp_data: Option<String>,
    clips_data: Option<String>,
    cut_data: Option<String>,
    eq_data: Option<String>,
    subtitle_data: Option<String>,
    cd_color: Option<i32>,
    last_viewed: Option<i64>,
    pdf_bookmarks: Option<String>,
) -> Result<(), String> {
    with_db(app, move |conn| {
        let now = now_secs();

        let mut stmt = conn
            .prepare_cached(
                "INSERT INTO file_metadata
                (path, last_position, timestamp_data, clips_data, cut_data,
                 eq_data, subtitle_data, cd_color, last_viewed, pdf_bookmarks,
                 updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(path) DO UPDATE SET
                last_position = COALESCE(?2, file_metadata.last_position),
                timestamp_data = COALESCE(?3, file_metadata.timestamp_data),
                clips_data = COALESCE(?4, file_metadata.clips_data),
                cut_data = COALESCE(?5, file_metadata.cut_data),
                eq_data = COALESCE(?6, file_metadata.eq_data),
                subtitle_data = COALESCE(?7, file_metadata.subtitle_data),
                cd_color = COALESCE(?8, file_metadata.cd_color),
                last_viewed = COALESCE(?9, file_metadata.last_viewed),
                pdf_bookmarks = COALESCE(?10, file_metadata.pdf_bookmarks),
                updated_at = ?11",
            )
            .map_err(|e| format!("Failed to prepare query: {e}"))?;

        stmt.execute(params![
            path,
            last_position,
            timestamp_data,
            clips_data,
            cut_data,
            eq_data,
            subtitle_data,
            cd_color,
            last_viewed,
            pdf_bookmarks,
            now,
        ])
        .map_err(|e| format!("Failed to save file metadata: {e}"))?;

        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn db_clear_file_metadata_field(
    app: AppHandle,
    path: String,
    field: String,
) -> Result<(), String> {
    let sql = match field.as_str() {
        "last_position" => "UPDATE file_metadata SET last_position = NULL WHERE path = ?1",
        "timestamp_data" => "UPDATE file_metadata SET timestamp_data = NULL WHERE path = ?1",
        "clips_data" => "UPDATE file_metadata SET clips_data = NULL WHERE path = ?1",
        "cut_data" => "UPDATE file_metadata SET cut_data = NULL WHERE path = ?1",
        "eq_data" => "UPDATE file_metadata SET eq_data = NULL WHERE path = ?1",
        "subtitle_data" => "UPDATE file_metadata SET subtitle_data = NULL WHERE path = ?1",
        "cd_color" => "UPDATE file_metadata SET cd_color = NULL WHERE path = ?1",
        "pdf_bookmark" => "UPDATE file_metadata SET pdf_bookmark = NULL WHERE path = ?1",
        "pdf_bookmarks" => "UPDATE file_metadata SET pdf_bookmarks = NULL WHERE path = ?1",
        _ => return Err(format!("Unknown field: {field}")),
    };

    with_db(app, move |conn| {
        conn.execute(sql, params![path])
            .map_err(|e| format!("Failed to clear field: {e}"))?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn db_delete_file_metadata(app: AppHandle, path: String) -> Result<(), String> {
    with_db(app, move |conn| {
        conn.execute("DELETE FROM file_metadata WHERE path = ?1", params![path])
            .map_err(|e| format!("Failed to delete file metadata: {e}"))?;
        Ok(())
    })
    .await
}

fn folder_suffix<'a>(path: &'a str, folder: &str) -> Option<&'a str> {
    let folder = folder.trim_end_matches(['\\', '/']);
    let mut chars = path.char_indices();
    for expected in folder.chars() {
        let (_, actual) = chars.next()?;
        if !actual.eq_ignore_ascii_case(&expected) {
            return None;
        }
    }
    let offset = chars.next().map(|(index, _)| index).unwrap_or(path.len());
    let rest = &path[offset..];
    if rest.is_empty() || rest.starts_with('\\') || rest.starts_with('/') {
        Some(rest)
    } else {
        None
    }
}

#[tauri::command]
pub async fn db_migrate_file_path(
    app: AppHandle,
    old_path: String,
    new_path: String,
) -> Result<u64, String> {
    if old_path == new_path {
        return Ok(0);
    }
    with_db(app, move |conn| {
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin transaction: {e}"))?;
        // The destination file did not exist before the rename, so any row there is stale.
        tx.execute(
            "DELETE FROM file_metadata WHERE path = ?1",
            params![&new_path],
        )
        .map_err(|e| format!("Failed to clear destination metadata: {e}"))?;
        let changed = tx
            .execute(
                "UPDATE file_metadata SET path = ?1 WHERE path = ?2",
                params![&new_path, &old_path],
            )
            .map_err(|e| format!("Failed to migrate file metadata: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed to commit metadata migration: {e}"))?;
        Ok(changed as u64)
    })
    .await
}

fn migrate_folder_paths_in_conn(
    conn: &mut rusqlite::Connection,
    old_folder: &str,
    new_folder: &str,
) -> Result<u64, String> {
    let old_root = old_folder.trim_end_matches(['\\', '/']);
    let new_root = new_folder.trim_end_matches(['\\', '/']);
    if old_root == new_root {
        return Ok(0);
    }

    let mut paths: Vec<String> = {
        let mut stmt = conn
            .prepare("SELECT path FROM file_metadata")
            .map_err(|e| format!("Failed to prepare query: {e}"))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| format!("Failed to read metadata paths: {e}"))?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Failed to read metadata paths: {e}"))?
    };

    if new_root.len() >= old_root.len() {
        paths.sort_by_key(|p| std::cmp::Reverse(p.len()));
    } else {
        paths.sort_by_key(|p| p.len());
    }

    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed to begin transaction: {e}"))?;
    let mut changed = 0u64;
    let mut written = HashSet::new();
    {
        let mut delete_stmt = tx
            .prepare_cached("DELETE FROM file_metadata WHERE path = ?1")
            .map_err(|e| format!("Failed to prepare destination cleanup: {e}"))?;
        let mut update_stmt = tx
            .prepare_cached("UPDATE file_metadata SET path = ?1 WHERE path = ?2")
            .map_err(|e| format!("Failed to prepare path migration: {e}"))?;
        for path in paths {
            let Some(suffix) = folder_suffix(&path, old_root) else {
                continue;
            };
            if suffix.is_empty() {
                continue;
            }
            let new_path = format!("{new_root}{suffix}");
            if new_path == path || written.contains(&path) || written.contains(&new_path) {
                continue;
            }
            delete_stmt
                .execute(params![&new_path])
                .map_err(|e| format!("Failed to clear destination metadata: {e}"))?;
            changed += update_stmt
                .execute(params![&new_path, &path])
                .map_err(|e| format!("Failed to migrate folder metadata: {e}"))?
                as u64;
            written.insert(new_path);
        }
    }
    tx.commit()
        .map_err(|e| format!("Failed to commit metadata migration: {e}"))?;
    Ok(changed)
}

#[tauri::command]
pub async fn db_migrate_folder_paths(
    app: AppHandle,
    old_folder: String,
    new_folder: String,
) -> Result<u64, String> {
    with_db(app, move |conn| {
        migrate_folder_paths_in_conn(conn, &old_folder, &new_folder)
    })
    .await
}

#[tauri::command]
pub async fn db_get_setting(app: AppHandle, key: String) -> Result<Option<String>, String> {
    with_db(app, move |conn| {
        let mut stmt = conn
            .prepare_cached("SELECT value FROM settings WHERE key = ?1")
            .map_err(|e| format!("Failed to prepare query: {e}"))?;
        let result = stmt.query_row(params![key], |row| row.get(0));
        match result {
            Ok(val) => Ok(Some(val)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(format!("Failed to execute query: {e}")),
        }
    })
    .await
}

#[tauri::command]
pub async fn db_set_setting(app: AppHandle, key: String, value: String) -> Result<(), String> {
    with_db(app, move |conn| {
        let mut stmt = conn
            .prepare_cached(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = ?2",
            )
            .map_err(|e| format!("Failed to prepare query: {e}"))?;
        stmt.execute(params![key, value])
            .map_err(|e| format!("Failed to save setting: {e}"))?;
        Ok(())
    })
    .await
}

/// Migrate from localStorage
#[tauri::command]
pub async fn db_batch_upsert_file_metadata(
    app: AppHandle,
    entries: Vec<FileMetadataBatchEntry>,
) -> Result<(), String> {
    with_db(app, move |conn| {
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin transaction: {e}"))?;

        let now = now_secs();

        {
            let mut stmt = tx
                .prepare_cached(
                    "INSERT INTO file_metadata
                (path, last_position, timestamp_data, clips_data, eq_data,
                 subtitle_data, cd_color, last_viewed, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(path) DO UPDATE SET
                last_position = COALESCE(file_metadata.last_position, ?2),
                timestamp_data = COALESCE(file_metadata.timestamp_data, ?3),
                clips_data = COALESCE(file_metadata.clips_data, ?4),
                eq_data = COALESCE(file_metadata.eq_data, ?5),
                subtitle_data = COALESCE(file_metadata.subtitle_data, ?6),
                cd_color = COALESCE(file_metadata.cd_color, ?7),
                last_viewed = COALESCE(file_metadata.last_viewed, ?8),
                updated_at = ?9",
                )
                .map_err(|e| format!("Failed to prepare batch upsert: {e}"))?;
            for entry in &entries {
                stmt.execute(params![
                    entry.path,
                    entry.last_position,
                    entry.timestamp_data,
                    entry.clips_data,
                    entry.eq_data,
                    entry.subtitle_data,
                    entry.cd_color,
                    entry.last_viewed,
                    now,
                ])
                .map_err(|e| format!("Failed to batch upsert: {e}"))?;
            }
        }

        tx.commit()
            .map_err(|e| format!("Failed to commit transaction: {e}"))?;
        Ok(())
    })
    .await
}

/// Lightweight metadata query — avoids loading eq_data and cd_color blobs
#[tauri::command]
pub async fn db_get_file_metadata_light(
    app: AppHandle,
    path: String,
) -> Result<Option<FileMetadataLight>, String> {
    with_db(app, move |conn| {
        let mut stmt = conn
            .prepare_cached(
                "SELECT path, last_position, timestamp_data, clips_data, cut_data,
                    updated_at
             FROM file_metadata
             WHERE path = ?1",
            )
            .map_err(|e| format!("Failed to prepare query: {e}"))?;

        let result = stmt.query_row(params![path], |row| {
            Ok(FileMetadataLight {
                path: row.get(0)?,
                last_position: row.get(1)?,
                timestamp_data: row.get(2)?,
                clips_data: row.get(3)?,
                cut_data: row.get(4)?,
                updated_at: row.get(5)?,
            })
        });

        match result {
            Ok(meta) => Ok(Some(meta)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(format!("Failed to execute query: {e}")),
        }
    })
    .await
}

/// Only position — for resume playback restore
#[tauri::command]
pub async fn db_get_file_metadata_position(
    app: AppHandle,
    path: String,
) -> Result<Option<FileMetadataPosition>, String> {
    with_db(app, move |conn| {
        let mut stmt = conn
            .prepare_cached(
                "SELECT path, last_position, updated_at
             FROM file_metadata
             WHERE path = ?1",
            )
            .map_err(|e| format!("Failed to prepare query: {e}"))?;

        let result = stmt.query_row(params![path], |row| {
            Ok(FileMetadataPosition {
                path: row.get(0)?,
                last_position: row.get(1)?,
            })
        });

        match result {
            Ok(meta) => Ok(Some(meta)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(format!("Failed to execute query: {e}")),
        }
    })
    .await
}

const RESUME_POSITIONS_SQL: &str = "SELECT path, last_position
     FROM file_metadata
     WHERE last_position IS NOT NULL AND last_position > 0";

/// All non-null resume positions — one query for the library badges
#[tauri::command]
pub async fn db_get_resume_positions(app: AppHandle) -> Result<Vec<ResumePosition>, String> {
    with_db(app, move |conn| {
        let mut stmt = conn
            .prepare_cached(RESUME_POSITIONS_SQL)
            .map_err(|e| format!("Failed to prepare query: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok(ResumePosition {
                    path: row.get(0)?,
                    position: row.get(1)?,
                })
            })
            .map_err(|e| format!("Failed to execute query: {e}"))?;

        let mut positions = Vec::new();
        for row in rows {
            positions.push(row.map_err(|e| format!("Failed to read row: {e}"))?);
        }
        Ok(positions)
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseStats {
    pub path: String,
    pub size_bytes: u64,
    pub wal_bytes: u64,
    pub metadata_rows: u64,
    pub settings_rows: u64,
}

fn database_paths(app: &AppHandle) -> Result<(PathBuf, PathBuf), String> {
    let path = get_db_path(app)?;
    let wal = PathBuf::from(format!("{}-wal", path.to_string_lossy()));
    Ok((path, wal))
}

fn file_size(path: &Path) -> u64 {
    fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

fn read_database_stats(app: &AppHandle) -> Result<DatabaseStats, String> {
    let (path, wal) = database_paths(app)?;
    let db = app
        .try_state::<DbConnection>()
        .ok_or_else(unavailable_error)?;
    let conn =
        db.0.lock()
            .map_err(|e| format!("Failed to lock database: {e}"))?;
    let metadata_rows: u64 = conn
        .query_row("SELECT COUNT(*) FROM file_metadata", [], |row| {
            row.get::<_, i64>(0)
        })
        .unwrap_or(0) as u64;
    let settings_rows: u64 = conn
        .query_row("SELECT COUNT(*) FROM settings", [], |row| {
            row.get::<_, i64>(0)
        })
        .unwrap_or(0) as u64;
    Ok(DatabaseStats {
        path: path.to_string_lossy().to_string(),
        size_bytes: file_size(&path),
        wal_bytes: file_size(&wal),
        metadata_rows,
        settings_rows,
    })
}

#[tauri::command]
pub async fn get_database_stats(app: AppHandle) -> Result<DatabaseStats, String> {
    let _order = db_order().lock().await;
    tauri::async_runtime::spawn_blocking(move || read_database_stats(&app))
        .await
        .map_err(|e| format!("Database task failed: {e}"))?
}

fn marker_clear_sql(mode: &str) -> Result<&'static str, String> {
    match mode {
        "timestamps" => Ok(
            "UPDATE file_metadata SET timestamp_data = NULL, updated_at = ?1 \
             WHERE timestamp_data IS NOT NULL",
        ),
        "clips" => Ok(
            "UPDATE file_metadata SET clips_data = NULL, updated_at = ?1 \
             WHERE clips_data IS NOT NULL",
        ),
        "cut" => Ok("UPDATE file_metadata SET cut_data = NULL, updated_at = ?1 \
             WHERE cut_data IS NOT NULL"),
        "all" => Ok("UPDATE file_metadata
             SET timestamp_data = NULL, clips_data = NULL, cut_data = NULL,
                 updated_at = ?1
             WHERE timestamp_data IS NOT NULL OR clips_data IS NOT NULL
                OR cut_data IS NOT NULL"),
        _ => Err(format!("Unknown marker mode: {mode}")),
    }
}

#[tauri::command]
pub async fn clear_all_markers(app: AppHandle, mode: String) -> Result<u64, String> {
    let sql = marker_clear_sql(&mode)?;
    with_db(app, move |conn| {
        conn.execute(sql, params![now_secs()])
            .map(|count| count as u64)
            .map_err(|e| format!("Failed to clear markers: {e}"))
    })
    .await
}

#[tauri::command]
pub async fn factory_reset_database(app: AppHandle) -> Result<u64, String> {
    with_db(app, |conn| {
        let tx = conn
            .transaction()
            .map_err(|e| format!("Failed to begin database reset transaction: {e}"))?;
        let deleted = tx
            .execute("DELETE FROM file_metadata", [])
            .map_err(|e| format!("Failed to clear file metadata: {e}"))? as u64;
        tx.execute("DELETE FROM settings", [])
            .map_err(|e| format!("Failed to clear database settings: {e}"))?;
        tx.execute("DELETE FROM audio_loudness", [])
            .map_err(|e| format!("Failed to clear audio loudness cache: {e}"))?;
        tx.commit()
            .map_err(|e| format!("Failed to commit database reset: {e}"))?;
        let _ = conn.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
        Ok(deleted)
    })
    .await
}

#[tauri::command]
pub async fn vacuum_database(app: AppHandle) -> Result<u64, String> {
    let _order = db_order().lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let (path, wal) = database_paths(&app)?;
        let before = file_size(&path) + file_size(&wal);
        {
            let db = app
                .try_state::<DbConnection>()
                .ok_or_else(unavailable_error)?;
            let conn =
                db.0.lock()
                    .map_err(|e| format!("Failed to lock database: {e}"))?;
            conn.execute_batch("VACUUM;")
                .map_err(|e| format!("Failed to compact database: {e}"))?;
            let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        }
        let after = file_size(&path) + file_size(&wal);
        Ok(before.saturating_sub(after))
    })
    .await
    .map_err(|e| format!("Database compact task failed: {e}"))?
}

#[derive(serde::Deserialize)]
pub struct FileMetadataBatchEntry {
    pub path: String,
    pub last_position: Option<f64>,
    pub timestamp_data: Option<String>,
    pub clips_data: Option<String>,
    pub eq_data: Option<String>,
    pub subtitle_data: Option<String>,
    pub cd_color: Option<i32>,
    pub last_viewed: Option<i64>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marker_clear_sql_validates_mode() {
        assert!(marker_clear_sql("timestamps").is_ok());
        assert!(marker_clear_sql("clips").is_ok());
        assert!(marker_clear_sql("cut").is_ok());
        assert!(marker_clear_sql("all").is_ok());
        assert!(marker_clear_sql("other").is_err());
    }

    #[test]
    fn resume_positions_query_skips_empty_positions() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE file_metadata (
                path TEXT PRIMARY KEY,
                last_position REAL
            );",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO file_metadata VALUES
                ('a', 12.5),
                ('b', NULL),
                ('c', 0),
                ('d', -2)",
            [],
        )
        .unwrap();

        let mut stmt = conn.prepare(RESUME_POSITIONS_SQL).unwrap();
        let rows = stmt
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();

        assert_eq!(rows, vec![("a".to_string(), 12.5)]);
    }

    #[test]
    fn marker_clear_sql_clears_expected_columns() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE file_metadata (
                path TEXT PRIMARY KEY,
                timestamp_data TEXT,
                clips_data TEXT,
                cut_data TEXT,
                updated_at INTEGER NOT NULL
            );",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO file_metadata VALUES
                ('a', '[]', '[]', '{\"start\":0,\"end\":10}', 0),
                ('b', NULL, NULL, NULL, 0)",
            [],
        )
        .unwrap();

        let changed = conn
            .execute(
                marker_clear_sql("timestamps").unwrap(),
                rusqlite::params![1],
            )
            .unwrap();
        assert_eq!(changed, 1);

        let clips: Option<String> = conn
            .query_row(
                "SELECT clips_data FROM file_metadata WHERE path = 'a'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(clips.as_deref(), Some("[]"));

        let changed = conn
            .execute(marker_clear_sql("all").unwrap(), rusqlite::params![2])
            .unwrap();
        assert_eq!(changed, 1);

        let (timestamps, clips, cut): (Option<String>, Option<String>, Option<String>) = conn
            .query_row(
                "SELECT timestamp_data, clips_data, cut_data
                 FROM file_metadata WHERE path = 'a'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert!(timestamps.is_none());
        assert!(clips.is_none());
        assert!(cut.is_none());
    }

    #[test]
    fn migrate_folder_paths_handles_trailing_slash_and_case_rename() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE file_metadata (
                path TEXT PRIMARY KEY,
                timestamp_data TEXT
            );",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO file_metadata VALUES
                ('C:\\Photos\\a.jpg', 'alpha'),
                ('C:\\Photos\\b.jpg', 'beta')",
            [],
        )
        .unwrap();

        // Trailing slash difference alone is a no-op.
        let noop = migrate_folder_paths_in_conn(&mut conn, "C:\\Photos", "C:\\Photos\\").unwrap();
        assert_eq!(noop, 0);

        // Case rename updates paths cleanly without deleting written rows.
        let changed = migrate_folder_paths_in_conn(&mut conn, "C:\\Photos", "C:\\photos").unwrap();
        assert_eq!(changed, 2);

        let a: String = conn
            .query_row(
                "SELECT timestamp_data FROM file_metadata WHERE path = 'C:\\photos\\a.jpg'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(a, "alpha");

        // Overlapping rename where a row already matches the target keeps the migrated row.
        conn.execute(
            "INSERT INTO file_metadata VALUES ('C:\\Photos\\a.jpg', 'new_alpha')",
            [],
        )
        .unwrap();
        let changed = migrate_folder_paths_in_conn(&mut conn, "C:\\Photos", "C:\\photos").unwrap();
        assert_eq!(changed, 1);

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM file_metadata", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 2);
        let a_after: String = conn
            .query_row(
                "SELECT timestamp_data FROM file_metadata WHERE path = 'C:\\photos\\a.jpg'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(a_after, "new_alpha");
    }

    #[test]
    fn migrate_folder_paths_handles_nested_overlap() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE file_metadata (
                path TEXT PRIMARY KEY,
                timestamp_data TEXT
            );",
        )
        .unwrap();
        conn.execute(
            "INSERT INTO file_metadata VALUES
                ('C:\\a\\1.jpg', 'outer'),
                ('C:\\a\\b\\1.jpg', 'inner')",
            [],
        )
        .unwrap();

        let changed = migrate_folder_paths_in_conn(&mut conn, "C:\\a", "C:\\a\\b").unwrap();
        assert_eq!(changed, 2);

        let outer: String = conn
            .query_row(
                "SELECT timestamp_data FROM file_metadata WHERE path = 'C:\\a\\b\\1.jpg'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let inner: String = conn
            .query_row(
                "SELECT timestamp_data FROM file_metadata WHERE path = 'C:\\a\\b\\b\\1.jpg'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(outer, "outer");
        assert_eq!(inner, "inner");
    }
}
