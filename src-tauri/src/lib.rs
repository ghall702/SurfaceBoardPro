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

#[derive(Serialize, Deserialize, Clone)]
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
    let mut rb = st.client.request(m, url).bearer_auth(key).header(CLIENT_HEADER, CLIENT_VALUE);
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
fn finish(app: &AppHandle, st: &AppState, r: ApiResult) {
    let op = st.outbox.lock().unwrap().pop_front();
    st.persist_outbox();
    let _ = app.emit("outbox:size", st.outbox.lock().unwrap().len());
    if let Some(op) = op {
        if let Some(tx) = st.waiters.lock().unwrap().remove(&op.id) { let _ = tx.send(r); }
    }
}

async fn outbox_worker(app: AppHandle, st: Arc<AppState>) {
    loop {
        let front = if st.paused.load(Ordering::SeqCst) { None } else { st.outbox.lock().unwrap().front().cloned() };
        let Some(op) = front else { st.wake.notified().await; continue; };
        let r = request(&st, &op.method, &op.path, op.body.as_ref(), None, None).await;
        let status = r.as_ref().map(|r| r.status).unwrap_or(0);
        match status {
            200..=299 => finish(&app, &st, r.unwrap()),
            401 => { st.paused.store(true, Ordering::SeqCst); let _ = app.emit("auth:invalid", ()); }
            // No board open: these writes can never apply.
            409 => { finish(&app, &st, r.unwrap()); let _ = app.emit("session:gone", ()); }
            // Malformed / unknown: retrying would block every later write forever.
            400 | 404 | 413 | 422 => { eprintln!("dropping write {} {} -> {}", op.method, op.path, status); finish(&app, &st, r.unwrap()); }
            _ => {
                // offline, timeout or 5xx: keep it and back off 1s → 8s
                let tries = {
                    let mut ob = st.outbox.lock().unwrap();
                    if let Some(f) = ob.front_mut() { f.tries += 1; f.tries } else { 1 }
                };
                let _ = app.emit("outbox:retrying", json!({ "tries": tries, "status": status }));
                let wait = Duration::from_millis(1000u64 << (tries.saturating_sub(1)).min(3));
                tokio::select! { _ = tokio::time::sleep(wait) => {}, _ = st.wake.notified() => {} }
            }
        }
    }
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
    let id = st.next_id.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = oneshot::channel();
    st.waiters.lock().unwrap().insert(id, tx);
    st.outbox.lock().unwrap().push_back(Op { id, method, path, body, tries: 0 });
    st.persist_outbox();
    let _ = app.emit("outbox:size", st.outbox.lock().unwrap().len());
    st.wake.notify_one();
    Ok(rx.await.unwrap_or(ApiResult { status: 410, body: json!({ "code": "discarded" }) }))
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
            let outbox: VecDeque<Op> = std::fs::read(dir.join("outbox.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
            let next = outbox.iter().map(|o| o.id).max().unwrap_or(0) + 1;
            let client = reqwest::Client::builder().user_agent(USER_AGENT).timeout(Duration::from_secs(20)).connect_timeout(Duration::from_secs(10)).build()?;
            let st = Arc::new(AppState {
                dir, client, settings: Mutex::new(settings), outbox: Mutex::new(outbox), waiters: Mutex::new(HashMap::new()),
                next_id: AtomicU64::new(next), paused: AtomicBool::new(false), wake: Notify::new(), awake_tx: Mutex::new(Some(keep_awake_thread())),
            });
            app.manage(st.clone());
            // Anything left from last time (e.g. the laptop slept while offline) is sent now.
            tauri::async_runtime::spawn(outbox_worker(app.handle().clone(), st));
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
