use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use uuid::Uuid;

pub const VERSION: u16 = 1;
pub const MAX_FRAME: usize = 16 * 1024;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectReference {
    pub project_id: Uuid,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionRegistration {
    pub project_id: Uuid,
    pub session_id: Uuid,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContextEventNotification {
    pub project_id: Uuid,
    pub event_id: Uuid,
    pub event_type: EventType,
}

#[derive(Debug, Deserialize, Serialize)]
pub enum EventType {
    #[serde(rename = "project.registered")]
    ProjectRegistered,
    #[serde(rename = "session.started")]
    SessionStarted,
    #[serde(rename = "session.ended")]
    SessionEnded,
    #[serde(rename = "context.created")]
    ContextCreated,
    #[serde(rename = "context.updated")]
    ContextUpdated,
    #[serde(rename = "context.deleted")]
    ContextDeleted,
    #[serde(rename = "snapshot.created")]
    SnapshotCreated,
    #[serde(rename = "handoff.created")]
    HandoffCreated,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SubscriptionRequest {
    pub project_id: Uuid,
    pub after: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WatchParams {
    pub project_id: Uuid,
    pub session_id: Uuid,
    pub after: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EventNotice {
    pub id: Uuid,
    pub sequence: u64,
    pub kind: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "method", content = "params", rename_all = "camelCase")]
pub enum Method {
    Negotiate,
    Health,
    Shutdown,
    RegisterSession(SessionRegistration),
    UnregisterSession(SessionRegistration),
    NotifyEvent(ContextEventNotification),
    Subscribe(SubscriptionRequest),
    WatchContext(WatchParams),
    LiveStatus(ProjectReference),
}

pub struct Request {
    pub id: Uuid,
    pub method: Method,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    InvalidRequest,
    UnsupportedVersion,
    NotFound,
    Unavailable,
    NotSupported,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ProtocolError {
    pub code: ErrorCode,
    pub message: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DaemonStatus {
    pub pid: u32,
    pub schema_version: u32,
    pub event_sequence: u64,
    pub active_sessions: usize,
    pub git_changes: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(untagged)]
pub enum ResultBody {
    Health(DaemonStatus),
    Negotiation { versions: [u16; 1] },
    Accepted { accepted: bool },
    Watch { events: Vec<EventNotice>, gap: bool },
    LiveStatus { subscriptions: usize },
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(untagged)]
pub enum ResponseBody {
    Success { result: ResultBody },
    Failure { error: ProtocolError },
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Response {
    pub version: u16,
    pub id: Option<Uuid>,
    #[serde(flatten)]
    pub body: ResponseBody,
}

impl Response {
    pub fn ok(id: Uuid, result: ResultBody) -> Self {
        Self {
            version: VERSION,
            id: Some(id),
            body: ResponseBody::Success { result },
        }
    }

    pub fn error(id: Option<Uuid>, code: ErrorCode, message: &str) -> Self {
        Self {
            version: VERSION,
            id,
            body: ResponseBody::Failure {
                error: ProtocolError {
                    code,
                    message: message.into(),
                },
            },
        }
    }
}

pub fn decode(bytes: &[u8]) -> Result<Request, Response> {
    let invalid = |id| Response::error(id, ErrorCode::InvalidRequest, "Invalid v1 request.");
    let mut value: serde_json::Map<String, serde_json::Value> =
        serde_json::from_slice(bytes).map_err(|_| invalid(None))?;
    let id = value
        .remove("id")
        .and_then(|id| serde_json::from_value::<Uuid>(id).ok());
    match value.remove("version").and_then(|v| v.as_u64()) {
        Some(version) if version != u64::from(VERSION) => {
            return Err(Response::error(
                id,
                ErrorCode::UnsupportedVersion,
                "Use protocol version 1.",
            ));
        }
        None => return Err(invalid(id)),
        _ => {}
    }
    let id = id.ok_or_else(|| invalid(None))?;
    let method = serde_json::from_value::<Method>(serde_json::Value::Object(value.clone()))
        .map_err(|_| invalid(Some(id)))?;
    let with_params = matches!(
        method,
        Method::RegisterSession(_)
            | Method::UnregisterSession(_)
            | Method::NotifyEvent(_)
            | Method::Subscribe(_)
            | Method::WatchContext(_)
            | Method::LiveStatus(_)
    );
    if value.len() != if with_params { 2 } else { 1 } {
        return Err(invalid(Some(id)));
    }
    let cursor = match &method {
        Method::Subscribe(request) => request.after,
        Method::WatchContext(request) => request.after,
        _ => 0,
    };
    if cursor > 9_007_199_254_740_991 {
        return Err(invalid(Some(id)));
    }
    Ok(Request { id, method })
}

pub async fn read_frame(stream: &mut (impl AsyncRead + Unpin)) -> std::io::Result<Vec<u8>> {
    let mut frame = Vec::new();
    // Bound the read before looking for the terminator, so peers cannot grow
    // the buffer without limit by sending an incomplete line.
    BufReader::new(stream)
        .take((MAX_FRAME + 1) as u64)
        .read_until(b'\n', &mut frame)
        .await?;
    if frame.len() > MAX_FRAME || frame.pop() != Some(b'\n') {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Invalid IPC frame.",
        ));
    }
    Ok(frame)
}

pub async fn write_response(
    stream: &mut (impl AsyncWrite + Unpin),
    response: &Response,
) -> std::io::Result<()> {
    let mut bytes = serde_json::to_vec(response)?;
    bytes.push(b'\n');
    if bytes.len() > MAX_FRAME {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "IPC response is too large.",
        ));
    }
    stream.write_all(&bytes).await?;
    stream.flush().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_shared_protocol_fixtures() {
        let data: serde_json::Value =
            serde_json::from_str(include_str!("../../../protocol/v1/fixtures.json")).unwrap();
        for request in data["requests"].as_array().unwrap() {
            assert!(decode(&serde_json::to_vec(request).unwrap()).is_ok());
        }
        for response in data["responses"].as_array().unwrap() {
            let result: Response = serde_json::from_value(response.clone()).unwrap();
            assert_eq!(serde_json::to_value(result).unwrap(), *response);
        }
    }

    #[test]
    fn rejects_unknown_events_and_versions() {
        for raw in [
            br#"{"version":1,"id":"be5facd7-6784-4660-aa10-7729a55a2aac","method":"health","extra":1}"#.as_slice(),
            br#"{"version":2,"id":"be5facd7-6784-4660-aa10-7729a55a2aac","method":"health"}"#.as_slice(),
        ] {
            assert!(decode(raw).is_err());
        }
    }
}
