//! Legal AI Pro T — غلاف Tauri 2 حول نفس هب Node ونفس المخزن.
//! القاعدة: الواجهة زي ما هي، والهب زي ما هو، واللي بيتغير الغلاف بس.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const HUB_PORT: u16 = 3000;
const DISPLAY_VERSION: &str = concat!(env!("CARGO_PKG_VERSION"), "T");

struct HubProcess(Mutex<Option<Child>>);

/// مجلد بيانات المكتب: نفس مسار إلكترون بالحرف، عشان المخزن ما يتنقلش.
fn data_dir() -> PathBuf {
    let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let dir = PathBuf::from(base).join("LegalAIPro-Main");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// ملفات الهب: في التطوير من الشجرة، وفي المثبت من مجلد الموارد.
fn resolve_server(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("dist").join("server.cjs"));
        candidates.push(dir.join("resources").join("dist").join("server.cjs"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("dist").join("server.cjs"));
        }
    }
    candidates.push(PathBuf::from("../office/dist/server.cjs"));
    candidates.into_iter().find(|p| p.exists())
}

/// مجلد الواجهة (index.html) اللي الهب بيخدمه. من غيره الهب بيخدم فاضي
/// والنافذة بتفتح على 404 — وده اللي بيخلي الشاشة فاضية والبيانات على القرص.
fn resolve_web_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("dist"));
        candidates.push(dir.join("resources").join("dist"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("dist"));
            candidates.push(parent.join("resources").join("dist"));
        }
    }
    candidates.push(PathBuf::from("../office/dist"));
    candidates.into_iter().find(|p| p.join("index.html").exists())
}

fn resolve_node(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            let sidecar = parent.join(if cfg!(windows) { "node.exe" } else { "node" });
            if sidecar.exists() {
                return sidecar;
            }
        }
    }
    if let Ok(dir) = app.path().resource_dir() {
        let sidecar = dir.join(if cfg!(windows) { "node.exe" } else { "node" });
        if sidecar.exists() {
            return sidecar;
        }
    }
    PathBuf::from("node")
}

fn port_open(port: u16) -> bool {
    let addr = format!("127.0.0.1:{}", port);
    match addr.parse() {
        Ok(sock) => TcpStream::connect_timeout(&sock, Duration::from_millis(300)).is_ok(),
        Err(_) => false,
    }
}

/// الهب بيكتب ملف السر أول ما يوصل له أول طلب على /api. عشان الغلاف مايفضلش
/// مستني على الفاضي (والواجهة تفتح على «دخول الأجهزة»)، بنبعت الطلب بنفسنا
/// مرة واحدة بعد ما المنفذ يفتح.
fn poke_hub() {
    if let Ok(mut stream) = TcpStream::connect(("127.0.0.1", HUB_PORT)) {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let _ = stream
            .write_all(b"GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
        let _ = stream.flush();
        let mut buf = [0u8; 512];
        let _ = stream.read(&mut buf);
    }
}

fn is_secret(value: &str) -> bool {
    value.len() == 48 && value.chars().all(|c| c.is_ascii_hexdigit())
}

fn office_secret_wait(dir: &Path, secs: u64) -> String {
    let file = dir.join(".office_ui_secret");
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(secs) {
        if let Ok(value) = std::fs::read_to_string(&file) {
            let trimmed = value.trim().to_string();
            if is_secret(&trimmed) {
                return trimmed;
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    String::new()
}

/// الواجهة بتنده الدالة دي أول ما الهوية تبقى جاهزة وأول شاشة ترسم.
/// النافذة بتفضل مستخبية لحد ساعتها، عشان مايبانش وميض شاشة «دخول الأجهزة»
/// في أول نص ثانية قبل ما السر يوصل.
#[tauri::command]
fn ui_ready(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn now_iso() -> String {
    match std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        Ok(d) => format!("{}", d.as_millis()),
        Err(_) => String::from("0"),
    }
}

fn append_hub_log(dir: &Path, line: &str) {
    let file = dir.join("hub.log");
    if let Ok(meta) = std::fs::metadata(&file) {
        if meta.len() > 5 * 1024 * 1024 {
            let _ = std::fs::rename(&file, dir.join("hub.log.1"));
        }
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&file) {
        let _ = writeln!(f, "[{}] {}", now_iso(), line);
    }
}

/// الجسر: نفس الشكل اللي الواجهة بتستدعيه، فالواجهة ما تتغيرش.
fn bridge_script(secret: &str, version: &str) -> String {
    format!(
        r#"(function () {{
  if (window !== window.top || location.origin !== 'http://localhost:{port}' || window.electronAPI) return;
  const baked = {secret:?};
  const setCookie = (value) => {{
    try {{
      if (!value) return;
      document.cookie = 'legalai_office_ui=' + value + '; path=/; max-age=' + (180 * 24 * 3600) + '; samesite=lax';
    }} catch (e) {{}}
  }};
  setCookie(baked);
  const invoke = (window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke)
    || (window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke);
  const readSecret = async () => baked;
  let reported = false;
  const reportReady = async () => {{
    if (reported) return;
    try {{
      // نستنى أول ما الهوية تبقى موجودة وأول هيكل يترسم، وبعدها نبلّغ الغلاف.
      const started = Date.now();
      while (Date.now() - started < 15000) {{
        const hasShell = Boolean(document.querySelector('footer') || document.querySelector('nav'));
        if (hasShell) break;
        await new Promise((r) => setTimeout(r, 120));
      }}
      await readSecret();
      await new Promise((r) => setTimeout(r, 400));
      reported = true;
      if (invoke) await invoke('ui_ready');
    }} catch (e) {{}}
  }};
  reportReady();
  window.electronAPI = {{
    isElectron: true,
    platform: 'win32',
    edition: 'main',
    getOfficeUiSecret: () => readSecret(),
    getAppVersion: () => Promise.resolve({version:?}),
    getPorts: () => Promise.resolve({{ hub: {port}, ui: {port} }}),
    // الأجهزة المربوطة: في إلكترون بتيجي من IPC، وهنا من نفس الهب —
    // عشان شريط الحالة يقول «مفيش أجهزة مربوطة» أو العدد زي إلكترون بالحرف.
    p2p: {{
      getDevices: async () => {{
        try {{
          const value = await readSecret();
          const res = await fetch('/api/mesh/devices', {{
            headers: value ? {{ 'x-legalai-office-ui': value }} : {{}},
          }});
          const json = await res.json().catch(() => ({{}}));
          const list = Array.isArray(json)
            ? json
            : (json && (json.devices || (json.data && json.data.devices) || json.data)) || [];
          // نفس معنى قائمة إلكترون: الأجهزة المربوطة (التليفونات)، مش جهاز المكتب
          // نفسه. صف المكتب في الهب دوره general_manager، فبيتشال من العدّاد.
          let selfId = '';
          try {{ selfId = String(localStorage.getItem('legalai_device_id') || ''); }} catch (e) {{}}
          const paired = (Array.isArray(list) ? list : []).filter((d) => {{
            if (!d) return false;
            const id = String(d.deviceId || d.device_id || '');
            if (selfId && id === selfId) return false;
            const role = String(d.role || d.roleProfile || '');
            if (role === 'general_manager') return false;
            return true;
          }});
          return {{ success: true, devices: paired }};
        }} catch (e) {{
          return {{ success: false, devices: [] }};
        }}
      }},
    }},
  }};
}})();"#,
        secret = secret,
        version = version,
        port = HUB_PORT
    )
}

fn start_hub(app: &tauri::AppHandle) -> Option<(Child, mpsc::Receiver<()>)> {
    let server = resolve_server(app)?;
    let node = resolve_node(app);
    let dir = data_dir();
    let web_dir = resolve_web_dir(app)?;
    append_hub_log(
        &dir,
        &format!(
            "starting hub from {} (requested port {})",
            server.display(),
            HUB_PORT
        ),
    );
    append_hub_log(&dir, &format!("web dir {}", web_dir.display()));
    let mut cmd = Command::new(node);
    cmd.arg(server)
        .current_dir(&dir)
        .env("PORT", HUB_PORT.to_string())
        .env("NODE_ENV", "production")
        .env("LEGALAI_DATA_DIR", &dir)
        .env("LEGALAI_APP_VERSION", DISPLAY_VERSION)
        .env("LEGALAI_WEB_DIR", web_dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let corpus = app
        .path()
        .resource_dir()
        .map(|d| {
            d.join("resources")
                .join("data")
                .join("assistant-corpus.json.gz")
        })
        .ok()
        .filter(|p| p.exists());
    if let Some(corpus) = corpus {
        cmd.env("LEGALAI_ASSISTANT_CORPUS", corpus);
    }
    let mut child = cmd.spawn().ok()?;
    let (ready_tx, ready_rx) = mpsc::channel();
    // نفس اللي إلكترون بيعمله: كل اللي الهب بيقوله بيتكتب في hub.log،
    // وإلا اللوج يبقى فيه سطور الغلاف بس وأسطر [sync] تضيع.
    if let Some(stdout) = child.stdout.take() {
        let log_dir = dir.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if line == format!("Server running on http://0.0.0.0:{} (Mesh VPN API)", HUB_PORT) {
                    let _ = ready_tx.send(());
                }
                append_hub_log(&log_dir, &line);
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let log_dir = dir.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                append_hub_log(&log_dir, &format!("[err] {}", line));
            }
        });
    }
    Some((child, ready_rx))
}

/// نفس مقاس نافذة إلكترون (1360x860)، ومقصوص على مساحة الشاشة الفعلية:
/// نافذة أكبر من الشاشة بتخفي الشريط السفلي (العدادات وسطر المكتب الرئيسي)
/// واللي بيشوفها المستخدم كأنها «مش موجودة».
fn window_size(app: &tauri::AppHandle) -> (f64, f64) {
    let mut width: f64 = 1360.0;
    let mut height: f64 = 860.0;
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor();
        let size = monitor.size().to_logical::<f64>(scale);
        if size.width < width {
            width = size.width;
        }
        let usable = size.height - 48.0;
        if usable < height {
            height = usable.max(600.0);
        }
    }
    (width, height)
}

fn open_office(app: &tauri::AppHandle, secret: &str) {
    // نفتح على أصل الهب نفسه (localhost:PORT) — نفس أصل إلكترون بالحرف،
    // لأن الـlocalStorage والكوكي مربوطين بالأصل.
    let url = format!("http://localhost:{}", HUB_PORT);
    let script = bridge_script(secret, DISPLAY_VERSION);
    let mut builder =
        WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse().unwrap()))
            .title("إدارة مكاتب المحاماة الرقمية")
            .visible(false)
            .inner_size(window_size(app).0, window_size(app).1)
            .min_inner_size(1024.0, 700.0)
            .initialization_script(&script);
    // منفذ التصحيح بيتفتح بس لما يتطلب صريح من البيئة (قياس/تشخيص)،
    // عشان النسخة اللي بتتسلم مايكونش فيها قناة تحكم مفتوحة على الجهاز.
    if let Some(args) = proof_browser_args() {
        builder = builder.additional_browser_args(&args);
    }
    let _ = builder.build();
    // شبكة أمان: لو الواجهة ما بلّغتش (عطل مثلًا)، النافذة تبان بعد ٢٠ ثانية
    // بدل ما البرنامج يفضل مخفي ومحدش شايف حاجة.
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(20));
        if let Some(window) = handle.get_webview_window("main") {
            if !window.is_visible().unwrap_or(true) {
                let _ = window.show();
            }
        }
    });
}

fn proof_browser_args() -> Option<String> {
    let port = std::env::var("LEGALAI_TAURI_DEBUG_PORT").ok()?.parse::<u16>().ok()?;
    if port == 0 { return None; }
    Some(format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={}", port))
}

fn open_startup_problem(app: &tauri::AppHandle, reason: &str) -> Result<(), Box<dyn std::error::Error>> {
    let mut builder = WebviewWindowBuilder::new(app, "startup-problem", WebviewUrl::App(format!("index.html?reason={}", reason).into()))
        .title("تعذّر فتح المكتب")
        .inner_size(660.0, 380.0);
    if let Some(args) = proof_browser_args() {
        builder = builder.additional_browser_args(&args);
    }
    builder.build()?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main").or_else(|| app.get_webview_window("startup-problem")) {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .manage(HubProcess(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![ui_ready])
        .setup(|app| {
            let boot = Instant::now();
            let handle = app.handle().clone();
            let dir = data_dir();
            if port_open(HUB_PORT) {
                append_hub_log(&dir, "startup blocked: office port already in use");
                return open_startup_problem(&handle, "port");
            }
            if dir.join("LegalAIPro_MasterStorage").join("legal_office_database.json").exists() {
                append_hub_log(&dir, "startup blocked: legacy desktop store requires migration");
                return open_startup_problem(&handle, "legacy");
            }
            let Some((mut child, ready_signal)) = start_hub(&handle) else {
                return open_startup_problem(&handle, "hub");
            };
            let ready = ready_signal.recv_timeout(Duration::from_secs(30)).is_ok();
            append_hub_log(&dir, &format!("hub ready {} +{}ms", ready, boot.elapsed().as_millis()));
            if ready { poke_hub(); }
            let secret = if ready { office_secret_wait(&dir, 8) } else { String::new() };
            if secret.is_empty() {
                let _ = child.kill();
                let _ = child.wait();
                append_hub_log(&dir, "startup blocked: own hub or office identity not ready");
                return open_startup_problem(&handle, "hub");
            }
            append_hub_log(&dir, &format!("office ui secret ready +{}ms", boot.elapsed().as_millis()));
            if let Some(state) = app.try_state::<HubProcess>() {
                if let Ok(mut slot) = state.0.lock() { *slot = Some(child); }
            }
            append_hub_log(&dir, &format!("opening window +{}ms", boot.elapsed().as_millis()));
            open_office(&handle, &secret);

            let open_item = MenuItem::with_id(app, "open", "افتح المكتب", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "خروج نهائي", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &quit_item])?;
            TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" { return; }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // زي إلكترون: القفل بيخفي في التري، والخروج النهائي من القائمة.
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("failed to build the Tauri app")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<HubProcess>() {
                    if let Ok(mut slot) = state.0.lock() {
                        if let Some(mut child) = slot.take() {
                            let _ = child.kill();
                        }
                    }
                }
            }
        });
}
