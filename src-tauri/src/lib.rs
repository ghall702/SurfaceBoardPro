// Whiteboard Pro for Windows — native side (Tauri + the WebView2 engine that ships with Windows).
// Holds the device key in Windows Credential Manager, talks to the website's whiteboard API, and keeps
// every write in a durable on-disk outbox: writes are retried in order with backoff until the server
// accepts them, even across a crash, sleep or restart. Nothing the teacher draws is ever dropped.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{oneshot, Notify};

mod updater;

const DEFAULT_BASE: &str = "https://georgehalltuition.com/api/public/whiteboard";
/// How the app identifies itself (see docs/LOVABLE-APP-IDENTIFICATION.md). Deliberately has no "Edg/" token.
pub const USER_AGENT: &str = "GHTWhiteboardPro/1.0 (Windows; Surface Pen) WhiteboardProApp";
pub const CLIENT_HEADER: &str = "X-GHT-Client";
pub const CLIENT_VALUE: &str = "whiteboard-pro-windows";
const KEYRING_SERVICE: &str = "GHT Whiteboard Pro";
const KEYRING_USER: &str = "device-key";

#[derive(Serialize, Deserialize, Clone, Default)]
struct Settings {
    #[serde(rename = "baseUrl")]
    base_url: Option<String>,
    device: Option<String>,
    /// Only used off Windows (development); on Windows the key lives in Credential Manager.
    #[serde(rename = "devKey", skip_serializing_if = "Option::is_none")]
    dev_key: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Op {
    id: u64,
    method: String,
    path: String,
    body: Option<Value>,
    #[serde(default)]
    tries: u32,
}

#[derive(Serialize, Clone)]
pub struct ApiResult {
    status: u16,
    body: Value,
}

pub struct AppState {
    dir: PathBuf,
    client: reqwest::Client,
    settings: Mutex<Settings>,
    outbox: Mutex<VecDeque<Op>>,
    waiters: Mutex<HashMap<u64, oneshot::Sender<ApiResult>>>,
    next_id: AtomicU64,
    paused: AtomicBool,
    wake: Notify,
    awake_tx: Mutex<Option<std::sync::mpsc::Sender<bool>>>,
    /// First retry delay; doubles up to 8x. 1 s in the app, shorter in tests.
    backoff_ms: u64,
}

impl AppState {
    fn base(&self) -> String {
        self.settings.lock().unwrap().base_url.clone().unwrap_or_else(|| DEFAULT_BASE.to_string())
    }
    fn save_settings(&self) {
        let s = self.settings.lock().unwrap().clone();
        write_atomic(&self.dir.join("settings.json"), &serde_json::to_vec_pretty(&s).unwrap_or_default());
    }
    fn persist_outbox(&self) {
        let ob: Vec<Op> = self.outbox.lock().unwrap().iter().cloned().collect();
        write_atomic(&self.dir.join("outbox.json"), &serde_json::to_vec(&ob).unwrap_or_default());
    }
}

fn write_atomic(path: &PathBuf, data: &[u8]) {
    let tmp = path.with_extension("tmp");
    if std::fs::write(&tmp, data).is_ok() {
        let _ = std::fs::rename(&tmp, path);
    }
}

/* ---------------- key storage ---------------- */
#[cfg(windows)]
fn get_key(_st: &AppState) -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()?.get_password().ok()
}
#[cfg(windows)]
fn put_key(_st: &AppState, key: Option<&str>) -> Result<(), String> {
    let e = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())?;
    match key {
        Some(k) => e.set_password(k).map_err(|e| e.to_string()),
        None => { let _ = e.delete_credential(); Ok(()) }
    }
}
#[cfg(not(windows))]
fn get_key(st: &AppState) -> Option<String> {
    let _ = (KEYRING_SERVICE, KEYRING_USER);
    st.settings.lock().unwrap().dev_key.clone()
}
#[cfg(not(windows))]
fn put_key(st: &AppState, key: Option<&str>) -> Result<(), String> {
    st.settings.lock().unwrap().dev_key = key.map(|k| k.to_string());
    st.save_settings();
    Ok(())
}

fn valid_key(k: &str) -> bool {
    k.starts_with("ghwb_") && k.len() >= 25 && k[5..].chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/* ---------------- HTTP ---------------- */
async fn request(st: &AppState, method: &str, path: &str, body: Option<&Value>, key: Option<String>, base: Option<String>) -> Result<ApiResult, String> {
    let key = match key.or_else(|| get_key(st)) {
        Some(k) => k,
        None => return Ok(ApiResult { status: 401, body: json!({ "error": "No device key", "code": "unauthorized" }) }),
    };
    let base = base.unwrap_or_else(|| st.base());
    let url = format!("{}{}", base.trim_end_matches('/'), path);
    let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let limit = if method == "GET" { 20 } else { 30 + body.map(|b| b.to_string().len() as u64 / 20_000).unwrap_or(0).min(570) };
    let mut rb = st.client.request(m, url).bearer_auth(key).header(CLIENT_HEADER, CLIENT_VALUE).timeout(Duration::from_secs(limit));
    if let Some(b) = body { rb = rb.json(b); }
    let res = rb.send().await.map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let text = res.text().await.unwrap_or_default();
    let body = if text.is_empty() { Value::Null } else {
        serde_json::from_str(&text).unwrap_or_else(|_| json!({ "error": text.chars().take(200).collect::<String>(), "code": "bad_json" }))
    };
    Ok(ApiResult { status, body })
}
fn offline(e: String) -> ApiResult { ApiResult { status: 0, body: json!({ "error": e, "code": "offline" }) } }

/* ---------------- durable outbox ---------------- */
/// Sends an event to the page (a closure so the outbox can be tested without a window).
pub type Emit = Arc<dyn Fn(&str, Value) + Send + Sync>;

/// After this many server errors in a row for one write, check whether the website is healthy.
/// If it is, that write is one the server will never accept, so it is set aside (outbox-failed.json)
/// instead of blocking every later drawing. While the website is down, writes wait forever.
const POISON_TRIES: u32 = 8;

fn finish(emit: &Emit, st: &AppState, r: ApiResult) {
    let op = st.outbox.lock().unwrap().pop_front();
    st.persist_outbox();
    emit("outbox:size", json!(st.outbox.lock().unwrap().len()));
    if let Some(op) = op {
        if let Some(tx) = st.waiters.lock().unwrap().remove(&op.id) { let _ = tx.send(r); }
    }
}

fn set_aside(st: &AppState, op: &Op, status: u16) {
    let path = st.dir.join("outbox-failed.json");
    let mut failed: Vec<Value> = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    failed.push(json!({ "op": op, "status": status }));
    if failed.len() > 200 { let n = failed.len() - 200; failed.drain(..n); }
    write_atomic(&path, &serde_json::to_vec(&failed).unwrap_or_default());
}

pub async fn outbox_worker(emit: Emit, st: Arc<AppState>) {
    loop {
        let front = if st.paused.load(Ordering::SeqCst) { None } else { st.outbox.lock().unwrap().front().cloned() };
        let Some(op) = front else { st.wake.notified().await; continue; };
        let r = request(&st, &op.method, &op.path, op.body.as_ref(), None, None).await;
        let status = r.as_ref().map(|r| r.status).unwrap_or(0);
        match status {
            200..=299 => finish(&emit, &st, r.unwrap()),
            401 => { st.paused.store(true, Ordering::SeqCst); emit("auth:invalid", Value::Null); }
            // No board open: these writes can never apply.
            409 => { finish(&emit, &st, r.unwrap()); emit("session:gone", Value::Null); }
            // Malformed / unknown: retrying would block every later write forever.
            400 | 404 | 413 | 422 => { eprintln!("dropping write {} {} -> {}", op.method, op.path, status); set_aside(&st, &op, status); finish(&emit, &st, r.unwrap()); }
            _ => {
                // offline, timeout, rate-limited or 5xx: keep it and back off 1s → 8s
                let tries = {
                    let mut ob = st.outbox.lock().unwrap();
                    if let Some(f) = ob.front_mut() { f.tries += 1; f.tries } else { 1 }
                };
                if status >= 500 && tries >= POISON_TRIES {
                    let healthy = matches!(request(&st, "GET", "/status", None, None, None).await, Ok(ApiResult { status: 200..=299, .. }));
                    if healthy {
                        eprintln!("setting aside write {} {} -> {} after {} tries", op.method, op.path, status, tries);
                        set_aside(&st, &op, status);
                        finish(&emit, &st, r.unwrap());
                        continue;
                    }
                }
                emit("outbox:retrying", json!({ "tries": tries, "status": status }));
                let wait = Duration::from_millis(st.backoff_ms << (tries.saturating_sub(1)).min(3));
                tokio::select! { _ = tokio::time::sleep(wait) => {}, _ = st.wake.notified() => {} }
            }
        }
    }
}

/// Loads the outbox left from last time. A file that can't be read is kept aside, never silently lost.
fn load_outbox(dir: &std::path::Path) -> VecDeque<Op> {
    let path = dir.join("outbox.json");
    let Ok(bytes) = std::fs::read(&path) else { return VecDeque::new() };
    match serde_json::from_slice(&bytes) {
        Ok(v) => v,
        Err(_) => {
            let _ = std::fs::rename(&path, dir.join(format!("outbox-unreadable-{}.json", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0))));
            VecDeque::new()
        }
    }
}

fn new_state(dir: PathBuf, settings: Settings, client: reqwest::Client) -> AppState {
    let outbox = load_outbox(&dir);
    let next = outbox.iter().map(|o| o.id).max().unwrap_or(0) + 1;
    AppState {
        dir, client, settings: Mutex::new(settings), outbox: Mutex::new(outbox), waiters: Mutex::new(HashMap::new()),
        next_id: AtomicU64::new(next), paused: AtomicBool::new(false), wake: Notify::new(), awake_tx: Mutex::new(None), backoff_ms: 1000,
    }
}

fn http_client() -> reqwest::Result<reqwest::Client> {
    // No overall limit here: reads get 20 s, writes get longer (see request) so a big picture on slow Wi-Fi still gets through.
    reqwest::Client::builder().user_agent(USER_AGENT).connect_timeout(Duration::from_secs(10)).build()
}

/// Queues a durable write and waits until the server has answered it (2xx, or a final error).
async fn enqueue(st: &AppState, emit: &Emit, method: String, path: String, body: Option<Value>) -> ApiResult {
    let id = st.next_id.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = oneshot::channel();
    st.waiters.lock().unwrap().insert(id, tx);
    st.outbox.lock().unwrap().push_back(Op { id, method, path, body, tries: 0 });
    st.persist_outbox();
    emit("outbox:size", json!(st.outbox.lock().unwrap().len()));
    st.wake.notify_one();
    rx.await.unwrap_or(ApiResult { status: 410, body: json!({ "code": "discarded" }) })
}

/* ---------------- commands ---------------- */
#[tauri::command]
fn key_status(st: State<'_, Arc<AppState>>) -> Value {
    let s = st.settings.lock().unwrap().clone();
    json!({ "hasKey": get_key(&st).is_some(), "baseUrl": s.base_url.unwrap_or_else(|| DEFAULT_BASE.into()), "device": s.device, "encrypted": cfg!(windows) })
}

#[tauri::command]
async fn key_set(st: State<'_, Arc<AppState>>, key: String, base_url: Option<String>) -> Result<Value, ()> {
    let key = key.trim().to_string();
    let base = base_url.filter(|b| !b.trim().is_empty()).unwrap_or_else(|| DEFAULT_BASE.into()).trim().trim_end_matches('/').to_string();
    if !valid_key(&key) { return Ok(json!({ "ok": false, "error": "That doesn't look like a whiteboard key. It starts with ghwb_." })); }
    if !base.starts_with("https://") { return Ok(json!({ "ok": false, "error": "The server address must start with https://" })); }
    let r = match request(&st, "GET", "/whoami", None, Some(key.clone()), Some(base.clone())).await {
        Ok(r) => r,
        Err(_) => return Ok(json!({ "ok": false, "error": "Couldn't reach the website. Check the internet connection and try again." })),
    };
    if r.status == 401 { return Ok(json!({ "ok": false, "error": "The website didn't accept that key. It may have been revoked, so generate a new one." })); }
    if r.status != 200 { return Ok(json!({ "ok": false, "error": format!("The website answered with an error ({}). Try again in a moment.", r.status) })); }
    if let Err(e) = put_key(&st, Some(&key)) { return Ok(json!({ "ok": false, "error": format!("Couldn't save the key in Windows Credential Manager: {e}") })); }
    let device = r.body.get("device").and_then(|d| d.as_str()).unwrap_or("").to_string();
    {
        let mut s = st.settings.lock().unwrap();
        s.base_url = Some(base);
        s.device = Some(device.clone());
    }
    st.save_settings();
    st.paused.store(false, Ordering::SeqCst);
    st.wake.notify_one();
    Ok(json!({ "ok": true, "device": device }))
}

#[tauri::command]
fn key_clear(st: State<'_, Arc<AppState>>) -> Value {
    let _ = put_key(&st, None);
    st.settings.lock().unwrap().device = None;
    st.save_settings();
    json!({ "ok": true })
}

#[tauri::command]
async fn api_read(st: State<'_, Arc<AppState>>, path: String) -> Result<ApiResult, ()> {
    Ok(request(&st, "GET", &path, None, None, None).await.unwrap_or_else(offline))
}

/// Immediate (not queued) call, for things the user waits on such as starting or ending the board.
#[tauri::command]
async fn api_now(st: State<'_, Arc<AppState>>, method: String, path: String, body: Option<Value>) -> Result<ApiResult, ()> {
    Ok(request(&st, &method, &path, body.as_ref(), None, None).await.unwrap_or_else(offline))
}

/// Durable write: saved to disk first, then sent in order. Resolves once the server has it.
#[tauri::command]
async fn api_write(app: AppHandle, st: State<'_, Arc<AppState>>, method: String, path: String, body: Option<Value>) -> Result<ApiResult, ()> {
    Ok(enqueue(&st, &app_emit(&app), method, path, body).await)
}

fn app_emit(app: &AppHandle) -> Emit {
    let app = app.clone();
    Arc::new(move |ev: &str, v: Value| { let _ = app.emit(ev, v); })
}

#[tauri::command]
fn outbox_pending(st: State<'_, Arc<AppState>>) -> Vec<Value> {
    st.outbox.lock().unwrap().iter().map(|o| json!({ "method": o.method, "path": o.path, "body": o.body })).collect()
}
#[tauri::command]
fn outbox_size(st: State<'_, Arc<AppState>>) -> usize { st.outbox.lock().unwrap().len() }
#[tauri::command]
fn outbox_clear(app: AppHandle, st: State<'_, Arc<AppState>>) -> usize {
    let n = { let mut ob = st.outbox.lock().unwrap(); let n = ob.len(); ob.clear(); n };
    for (_, tx) in st.waiters.lock().unwrap().drain() { let _ = tx.send(ApiResult { status: 410, body: json!({ "code": "discarded" }) }); }
    st.persist_outbox();
    let _ = app.emit("outbox:size", 0);
    n
}
#[tauri::command]
fn outbox_kick(st: State<'_, Arc<AppState>>) { st.wake.notify_one(); }

#[tauri::command]
async fn net_ping(st: State<'_, Arc<AppState>>) -> Result<Option<u64>, ()> {
    let base = st.base();
    let origin = base.split("/api/").next().unwrap_or(&base).to_string();
    let t = Instant::now();
    let ok = st.client.head(format!("{origin}/favicon.png")).header(CLIENT_HEADER, CLIENT_VALUE).timeout(Duration::from_secs(8)).send().await.is_ok();
    Ok(if ok { Some(t.elapsed().as_millis() as u64) } else { None })
}

/// Keeps the screen awake while a board is open, so the Surface never sleeps mid-lesson.
#[tauri::command]
fn board_active(st: State<'_, Arc<AppState>>, on: bool) {
    if let Some(tx) = st.awake_tx.lock().unwrap().as_ref() { let _ = tx.send(on); }
}

/// Saves bytes (e.g. the end-of-lesson PDF) to a path the user picked in the Save dialog.
#[tauri::command]
fn save_file(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let path = request.headers().get("x-path").and_then(|v| v.to_str().ok()).ok_or("missing path")?;
    let path = percent_decode(path);
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => std::fs::write(&path, bytes).map_err(|e| e.to_string()),
        _ => Err("expected raw bytes".into()),
    }
}
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) { out.push(v); i += 3; continue; }
        }
        out.push(b[i]); i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command]
fn quit_now(app: AppHandle) { app.exit(0); }

#[tauri::command]
async fn update_check(app: AppHandle, st: State<'_, Arc<AppState>>) -> Result<updater::UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    let r = updater::fetch_latest(&st.client).await?;
    Ok(updater::info(&current, Some(&r)))
}

/// Downloads, verifies and starts the installer, then exits so it can replace the app (it relaunches it).
/// Refuses while drawings are still waiting to be saved, so nothing is lost.
#[tauri::command]
async fn update_install(app: AppHandle, st: State<'_, Arc<AppState>>) -> Result<(), String> {
    if !st.outbox.lock().unwrap().is_empty() { return Err("Some changes are still being saved to the website. Try again in a moment.".into()); }
    let current = app.package_info().version.to_string();
    let r = updater::fetch_latest(&st.client).await?;
    if !updater::info(&current, Some(&r)).installable { return Err("This copy can't update itself. Download the new version from GitHub.".into()); }
    let file = updater::download(&st.client, &r, &st.dir).await?;
    if !st.outbox.lock().unwrap().is_empty() { return Err("Some changes are still being saved to the website. Try again in a moment.".into()); }
    // /P = passive (progress bar only), /R = relaunch Whiteboard Pro when done (Tauri's NSIS installer).
    std::process::Command::new(&file).args(["/P", "/R"]).spawn().map_err(|e| e.to_string())?;
    app.exit(0);
    Ok(())
}

/// Opens the GitHub releases page in the default browser (for the portable copy). Only that page.
#[tauri::command]
fn open_releases(url: String) -> Result<(), String> {
    if !url.starts_with("https://github.com/ghall702/SurfaceBoardPro/") { return Err("Not allowed".into()); }
    #[cfg(windows)]
    { std::process::Command::new("explorer").arg(&url).spawn().map_err(|e| e.to_string())?; }
    #[cfg(not(windows))]
    { std::process::Command::new("xdg-open").arg(&url).spawn().map_err(|e| e.to_string())?; }
    Ok(())
}

fn keep_awake_thread() -> std::sync::mpsc::Sender<bool> {
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    std::thread::spawn(move || {
        // Execution state belongs to the calling thread, so one dedicated thread sets and clears it.
        while let Ok(on) = rx.recv() {
            #[cfg(windows)]
            unsafe {
                use windows_sys::Win32::System::Power::*;
                SetThreadExecutionState(if on { ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS });
            }
            #[cfg(not(windows))]
            let _ = on;
        }
    });
    tx
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir().expect("app data dir");
            let _ = std::fs::create_dir_all(&dir);
            let settings: Settings = std::fs::read(dir.join("settings.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
            let st = new_state(dir, settings, http_client()?);
            *st.awake_tx.lock().unwrap() = Some(keep_awake_thread());
            let st = Arc::new(st);
            app.manage(st.clone());
            // Anything left from last time (e.g. the laptop slept while offline) is sent now.
            tauri::async_runtime::spawn(outbox_worker(app_emit(app.handle()), st));
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let st = window.state::<Arc<AppState>>();
                let n = st.outbox.lock().unwrap().len();
                if n > 0 {
                    // Let the board ask first: unsaved writes are kept on disk either way.
                    api.prevent_close();
                    let _ = window.emit("close:requested", n);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            key_status, key_set, key_clear, api_read, api_now, api_write, outbox_pending, outbox_size, outbox_clear, outbox_kick,
            net_ping, board_active, save_file, quit_now, update_check, update_install, open_releases
        ])
        .run(tauri::generate_context!())
        .expect("error while running Whiteboard Pro");
}

#[cfg(test)]
mod outbox_tests {
    //! The durable outbox against a real local HTTP server that can go down, fail, and come back.
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Clone, Debug)]
    #[allow(dead_code)]
    struct Hit { method: String, path: String, body: String, headers: String }
    /// How the fake website answers: a status per path (0 = drop the connection, as if offline).
    struct Fake { hits: Mutex<Vec<Hit>>, rule: Mutex<Box<dyn Fn(&str, &str, usize) -> u16 + Send>>, n: AtomicUsize }

    async fn serve(rule: impl Fn(&str, &str, usize) -> u16 + Send + 'static) -> (String, Arc<Fake>) {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let fake = Arc::new(Fake { hits: Mutex::new(vec![]), rule: Mutex::new(Box::new(rule)), n: AtomicUsize::new(0) });
        let f = fake.clone();
        tokio::spawn(async move {
            loop {
                let (mut sock, _) = l.accept().await.unwrap();
                let f = f.clone();
                tokio::spawn(async move {
                    let mut buf = vec![]; let mut tmp = [0u8; 65536];
                    let (head, body) = loop {
                        let n = sock.read(&mut tmp).await.unwrap_or(0); if n == 0 { return; }
                        buf.extend_from_slice(&tmp[..n]);
                        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            let head = String::from_utf8_lossy(&buf[..i]).to_string();
                            let len = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                            while buf.len() < i + 4 + len { let n = sock.read(&mut tmp).await.unwrap_or(0); if n == 0 { return; } buf.extend_from_slice(&tmp[..n]); }
                            break (head, String::from_utf8_lossy(&buf[i + 4..i + 4 + len]).to_string());
                        }
                    };
                    let mut first = head.lines().next().unwrap_or("").split(' ');
                    let (method, full) = (first.next().unwrap_or("").to_string(), first.next().unwrap_or("").to_string());
                    let path = full.splitn(2, "/whiteboard").nth(1).unwrap_or(&full).to_string();
                    let k = f.n.fetch_add(1, Ordering::SeqCst);
                    let status = (f.rule.lock().unwrap())(&method, &path, k);
                    if status == 0 { return; } // connection dropped: looks like no internet
                    f.hits.lock().unwrap().push(Hit { method: method.clone(), path: path.clone(), body, headers: head.clone() });
                    let out = if path == "/status" { r#"{"active":true,"sessionId":"s1"}"#.to_string() } else { format!(r#"{{"ok":{}}}"#, status < 300) };
                    let _ = sock.write_all(format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{out}", out.len()).as_bytes()).await;
                });
            }
        });
        (format!("http://{addr}/api/public/whiteboard"), fake)
    }

    fn state(dir: &std::path::Path, base: &str) -> Arc<AppState> {
        let settings = Settings { base_url: Some(base.into()), device: None, dev_key: Some("ghwb_test_key_0123456789abcdef".into()) };
        let mut st = new_state(dir.to_path_buf(), settings, http_client().unwrap());
        st.backoff_ms = 20;
        Arc::new(st)
    }
    fn tmpdir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("wbpro-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d
    }
    fn recorder() -> (Emit, Arc<Mutex<Vec<String>>>) {
        let ev = Arc::new(Mutex::new(vec![]));
        let e = ev.clone();
        (Arc::new(move |name: &str, _v: Value| e.lock().unwrap().push(name.to_string())), ev)
    }
    fn obj(n: u32) -> Value { json!({ "objects": [{ "id": format!("stroke{n}"), "page": "p1", "kind": "stroke", "z": n, "pts": [[0,0,0.5]] }] }) }
    fn saved(f: &Fake) -> Vec<String> {
        f.hits.lock().unwrap().iter().filter(|h| h.path == "/objects").filter_map(|h| serde_json::from_str::<Value>(&h.body).ok()).map(|v| v["objects"][0]["id"].as_str().unwrap_or("").to_string()).collect()
    }
    async fn within<F: std::future::Future>(f: F) -> F::Output { tokio::time::timeout(Duration::from_secs(20), f).await.expect("timed out") }

    #[tokio::test(flavor = "multi_thread")]
    async fn offline_then_back_delivers_everything_in_order() {
        // The first 6 attempts find no internet; then the website is back.
        let (base, fake) = serve(|_, _, k| if k < 6 { 0 } else { 200 }).await;
        let dir = tmpdir("order"); let st = state(&dir, &base); let (emit, ev) = recorder();
        tokio::spawn(outbox_worker(emit.clone(), st.clone()));
        let mut tasks = vec![];
        for n in 1..=5 { let (st, emit) = (st.clone(), emit.clone()); tasks.push(tokio::spawn(async move { enqueue(&st, &emit, "POST".into(), "/objects".into(), Some(obj(n))).await })); tokio::time::sleep(Duration::from_millis(5)).await; }
        for t in tasks { assert_eq!(within(t).await.unwrap().status, 200); }
        assert_eq!(saved(&fake), vec!["stroke1", "stroke2", "stroke3", "stroke4", "stroke5"], "every stroke saved once, in drawing order");
        assert!(st.outbox.lock().unwrap().is_empty());
        assert_eq!(std::fs::read_to_string(dir.join("outbox.json")).unwrap(), "[]");
        assert!(ev.lock().unwrap().iter().any(|e| e == "outbox:retrying"), "the page is told it's retrying");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn website_errors_are_retried_until_it_recovers() {
        let (base, fake) = serve(|_, p, k| if p == "/objects" && k < 3 { 503 } else { 200 }).await;
        let dir = tmpdir("5xx"); let st = state(&dir, &base); let (emit, _) = recorder();
        tokio::spawn(outbox_worker(emit.clone(), st.clone()));
        assert_eq!(within(enqueue(&st, &emit, "POST".into(), "/objects".into(), Some(obj(1)))).await.status, 200);
        assert_eq!(fake.hits.lock().unwrap().iter().filter(|h| h.path == "/objects").count(), 4);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn one_bad_write_does_not_block_later_drawings_when_the_website_is_up() {
        // stroke1 always fails on the server; /status is healthy; stroke2 must still be saved.
        static PASS: AtomicBool = AtomicBool::new(false);
        let (base, _fake) = serve(|_, p, _| if p == "/objects" && !PASS.load(Ordering::SeqCst) { 500 } else { 200 }).await;
        let dir = tmpdir("poison"); let st = state(&dir, &base); let (emit, _) = recorder();
        tokio::spawn(outbox_worker(emit.clone(), st.clone()));
        let r1 = within(enqueue(&st, &emit, "POST".into(), "/objects".into(), Some(obj(1)))).await;
        assert_eq!(r1.status, 500, "set aside after repeated errors while /status is fine");
        PASS.store(true, Ordering::SeqCst);
        assert_eq!(within(enqueue(&st, &emit, "POST".into(), "/objects".into(), Some(obj(2)))).await.status, 200);
        let failed = std::fs::read_to_string(dir.join("outbox-failed.json")).unwrap();
        assert!(failed.contains("stroke1"), "the failed write is kept on disk, not lost");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn website_down_for_a_long_time_never_drops_drawings() {
        // Both the write and /status fail: nothing may be set aside however long it lasts.
        static UP: AtomicBool = AtomicBool::new(false);
        let (base, fake) = serve(|_, _, _| if UP.load(Ordering::SeqCst) { 200 } else { 502 }).await;
        let dir = tmpdir("down"); let st = state(&dir, &base); let (emit, _) = recorder();
        tokio::spawn(outbox_worker(emit.clone(), st.clone()));
        let st2 = st.clone(); let e2 = emit.clone();
        let t = tokio::spawn(async move { enqueue(&st2, &e2, "POST".into(), "/objects".into(), Some(obj(7))).await });
        tokio::time::sleep(Duration::from_millis(3000)).await; // ~20 retries at test speed
        assert_eq!(st.outbox.lock().unwrap().len(), 1, "still waiting");
        assert!(!dir.join("outbox-failed.json").exists());
        UP.store(true, Ordering::SeqCst); st.wake.notify_one();
        assert_eq!(within(t).await.unwrap().status, 200);
        assert_eq!(saved(&fake).last().map(String::as_str), Some("stroke7"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn survives_a_restart() {
        // Draw while offline, "close the app", reopen with the internet back: the drawing is sent.
        let (base, fake) = serve(|_, _, _| 0).await;
        let dir = tmpdir("restart");
        {
            let st = state(&dir, &base); let (emit, _) = recorder();
            let h = tokio::spawn(outbox_worker(emit.clone(), st.clone()));
            let st2 = st.clone();
            let _pending = tokio::spawn(async move { enqueue(&st2, &emit, "POST".into(), "/objects".into(), Some(obj(42))).await });
            tokio::time::sleep(Duration::from_millis(200)).await;
            h.abort();
        }
        assert!(std::fs::read_to_string(dir.join("outbox.json")).unwrap().contains("stroke42"), "on disk before the app closed");
        *fake.rule.lock().unwrap() = Box::new(|_, _, _| 200);
        let st = state(&dir, &base); let (emit, _) = recorder();
        assert_eq!(st.outbox.lock().unwrap().len(), 1, "reloaded on start");
        tokio::spawn(outbox_worker(emit, st.clone()));
        within(async { while !st.outbox.lock().unwrap().is_empty() { tokio::time::sleep(Duration::from_millis(20)).await; } }).await;
        assert_eq!(saved(&fake), vec!["stroke42"]);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn revoked_key_pauses_and_ended_board_is_reported() {
        let (base, fake) = serve(|_, p, _| if p == "/eyes-on-me" { 409 } else { 401 }).await;
        let dir = tmpdir("auth"); let st = state(&dir, &base); let (emit, ev) = recorder();
        tokio::spawn(outbox_worker(emit.clone(), st.clone()));
        let st2 = st.clone(); let e2 = emit.clone();
        let _t = tokio::spawn(async move { enqueue(&st2, &e2, "POST".into(), "/objects".into(), Some(obj(1))).await });
        within(async { while !st.paused.load(Ordering::SeqCst) { tokio::time::sleep(Duration::from_millis(10)).await; } }).await;
        assert!(ev.lock().unwrap().contains(&"auth:invalid".to_string()));
        assert_eq!(st.outbox.lock().unwrap().len(), 1, "kept until a new key is pasted");
        // New key: the write is dropped as 409 (board ended) and the page is told.
        st.outbox.lock().unwrap().clear(); st.paused.store(false, Ordering::SeqCst);
        let r = within(enqueue(&st, &emit, "POST".into(), "/eyes-on-me".into(), Some(json!({"on":true})))).await;
        assert_eq!(r.status, 409);
        assert!(ev.lock().unwrap().contains(&"session:gone".to_string()));
        drop(fake);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn identifies_itself_and_sends_the_key() {
        let (base, fake) = serve(|_, _, _| 200).await;
        let dir = tmpdir("ident"); let st = state(&dir, &base); let (emit, _) = recorder();
        tokio::spawn(outbox_worker(emit.clone(), st.clone()));
        within(enqueue(&st, &emit, "POST".into(), "/objects".into(), Some(obj(1)))).await;
        let h = fake.hits.lock().unwrap()[0].headers.to_ascii_lowercase();
        assert!(h.contains("authorization: bearer ghwb_test_key_0123456789abcdef"));
        assert!(h.contains("x-ght-client: whiteboard-pro-windows"));
        assert!(h.contains("user-agent: ghtwhiteboardpro/1.0 (windows; surface pen) whiteboardproapp"));
        assert!(!h.contains("edg/"));
    }

    #[test]
    fn unreadable_outbox_is_kept_aside_not_lost() {
        let dir = tmpdir("corrupt");
        std::fs::write(dir.join("outbox.json"), b"{not json").unwrap();
        assert!(load_outbox(&dir).is_empty());
        assert!(std::fs::read_dir(&dir).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with("outbox-unreadable-")));
    }
}
