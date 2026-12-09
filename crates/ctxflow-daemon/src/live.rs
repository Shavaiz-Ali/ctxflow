use ctxflow_ipc::{ErrorCode, EventNotice, Response, ResultBody, WatchParams};
use rusqlite::{OptionalExtension, params};
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::watch;
use uuid::Uuid;

use crate::{State, database, read_sequence};

pub struct WakeMarker(PathBuf);

impl WakeMarker {
    pub fn create(directory: &Path) -> io::Result<Self> {
        let path = directory.join("sync.signal");
        let mut options = fs::OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&path) {
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
        crate::private_file(&path)?;
        if fs::metadata(&path)?.len() > 1 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Invalid synchronization marker.",
            ));
        }
        Ok(Self(path))
    }
}

impl Drop for WakeMarker {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

type Checkout = (Option<String>, Option<String>);

struct NoticePage {
    scope: Checkout,
    events: Vec<EventNotice>,
    gap: bool,
}

fn page(path: &Path, query: &WatchParams) -> rusqlite::Result<Option<NoticePage>> {
    let connection = database(path)?;
    let conn = connection.unchecked_transaction()?;
    let project = query.project_id.to_string();
    let session = query.session_id.to_string();
    let scope: Option<Checkout> = conn
        .query_row(
            "SELECT l.branch_id,l.worktree_id FROM live_sessions l
         JOIN agent_sessions a ON a.id=l.session_id AND a.project_id=l.project_id
         WHERE l.project_id=?1 AND l.session_id=?2 AND a.status='active'
           AND l.lease_until > strftime('%Y-%m-%dT%H:%M:%fZ','now')",
            params![project, session],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    let Some(scope) = scope else {
        return Ok(None);
    };
    let floor: u64 = conn.query_row(
        "SELECT sequence FROM live_event_refs WHERE project_id=?1 ORDER BY sequence DESC LIMIT 1 OFFSET 5000",
        [&project], |row| read_sequence(row, 0),
    ).optional()?.unwrap_or(0);
    // The transport returns event IDs only. TypeScript resolves payload
    // evidence and owns acknowledgement and replay cursors.
    let mut statement = conn.prepare(
        "SELECT e.id,e.sequence,e.event_type FROM live_event_refs e
         WHERE e.project_id=?1 AND e.sequence>?2 AND (e.session_id IS NOT ?3 OR e.event_type='context.deleted') AND (
           e.scope='project' OR (e.branch_id IS NULL AND e.scope IS NULL AND e.session_id IS NULL)
           OR (e.branch_id IS ?4 AND e.branch_id IS NOT NULL AND e.scope IS NOT 'session')
         ) ORDER BY e.sequence LIMIT 12",
    )?;
    // A cursor beyond SQLite's largest sequence is already ahead of every row.
    let after = i64::try_from(query.after.max(floor)).unwrap_or(i64::MAX);
    let rows = statement.query_map(params![project, after, session, scope.0], |row| {
        let id: String = row.get(0)?;
        Ok((id, read_sequence(row, 1)?, row.get::<_, String>(2)?))
    })?;
    let mut events = Vec::new();
    for row in rows {
        let (id, sequence, kind) = row?;
        if let Ok(id) = Uuid::parse_str(&id) {
            events.push(EventNotice { id, sequence, kind });
        }
    }
    Ok(Some(NoticePage {
        scope,
        events,
        gap: query.after < floor,
    }))
}

struct Subscription<'a> {
    project: Uuid,
    counts: &'a Mutex<HashMap<Uuid, usize>>,
}

impl Drop for Subscription<'_> {
    fn drop(&mut self) {
        if let Ok(mut counts) = self.counts.lock()
            && let Some(count) = counts.get_mut(&self.project)
        {
            *count -= 1;
            if *count == 0 {
                counts.remove(&self.project);
            }
        }
    }
}

pub async fn read(state: &Arc<State>, id: Uuid, query: Arc<WatchParams>) -> Response {
    let counts = &state.subscribers;
    if let Ok(mut counts) = counts.lock() {
        *counts.entry(query.project_id).or_default() += 1;
    } else {
        return Response::error(
            Some(id),
            ErrorCode::Unavailable,
            "Live registry unavailable.",
        );
    }
    let _subscription = Subscription {
        project: query.project_id,
        counts,
    };
    let mut changes = state.pulse.subscribe();
    let deadline = tokio::time::sleep(Duration::from_millis(1400));
    tokio::pin!(deadline);
    let mut final_read = false;
    let mut original = None;

    loop {
        let state = Arc::clone(state);
        let request = Arc::clone(&query);
        match tokio::task::spawn_blocking(move || page(&state.database, &request)).await {
            Ok(Ok(Some(NoticePage { scope, events, gap })))
                if original.as_ref().is_none_or(|checked| *checked == scope) =>
            {
                if !events.is_empty() || gap || final_read {
                    return Response::ok(id, ResultBody::Watch { events, gap });
                }
                original = Some(scope);
            }
            Ok(Ok(_)) => {
                return Response::error(
                    Some(id),
                    ErrorCode::NotFound,
                    "Active session unavailable or its scope changed.",
                );
            }
            _ => {
                return Response::error(
                    Some(id),
                    ErrorCode::Unavailable,
                    "Live event stream unavailable.",
                );
            }
        }
        tokio::select! {
            _ = &mut deadline => final_read = true,
            result = changes.changed() => {
                if result.is_err() { final_read = true; }
                else { tokio::time::sleep(Duration::from_millis(35)).await; }
            }
        }
    }
}

pub fn watcher(
    directory: &Path,
    pulse: watch::Sender<u64>,
) -> notify::Result<impl notify::Watcher> {
    use notify::Watcher;
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        if let Ok(event) = result
            && event.paths.iter().any(|path| {
                path.file_name().is_some_and(|name| {
                    name == "context.sqlite-wal"
                        || name == "context.sqlite"
                        || name == "sync.signal"
                })
            })
        {
            pulse.send_modify(|revision| *revision = revision.wrapping_add(1));
        }
    })?;
    watcher.watch(directory, notify::RecursiveMode::NonRecursive)?;
    Ok(watcher)
}
