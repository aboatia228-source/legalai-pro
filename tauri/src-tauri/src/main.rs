//! Legal AI Pro T — غلاف Tauri 2 حول نفس هب Node ونفس المخزن.
//! القاعدة: الواجهة زي ما هي، والهب زي ما هو، واللي بيتغير الغلاف بس.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

const HUB_PORT: u16 = 3000;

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

fn wait_for_hub(port: u16, timeout: Duration) -> bool {
    let started = Instant::now();
    while started.elapsed() < timeout {
        if port_open(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    false
}

fn office_secret(dir: &Path) -> String {
    // الهب بيكتب السر بعد قيامه. بنستنى بدل ما نرجّع فاضي — الجلسة من غير سر = شاشة فاضية.
    // ٣٠ ثانية مش ١٠: المنفذ بيفتح قبل ما السر يتكتب، والفرق ده كان بيخلي
    // الجسر يتولّد بسر فاضي فالنافذة تفتح على شاشة «دخول الأجهزة» والبيانات على القرص.
    let file = dir.join(".office_ui_secret");
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(30) {
        if let Ok(value) = std::fs::read_to_string(&file) {
            let trimmed = value.trim().to_string();
            if trimmed.len() == 48 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
                return trimmed;
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    String::new()
}

/// الجسر: نفس الشكل اللي الواجهة بتستدعيه، فالواجهة ما تتغيرش.
fn bridge_script(secret: &str, version: &str) -> String {
    format!(
        r#"(function () {{
  if (window.electronAPI) return;
  const secret = {secret:?};
  // نفس اللي إلكترون بيعمله بكوكي httpOnly: هوية المكتب على أصل الهب نفسه،
  // قبل أي طلب، عشان أول قراءة تكون بهوية المكتب مش جهاز غير مربوط.
  try {{
    if (secret) {{
      document.cookie = 'legalai_office_ui=' + secret + '; path=/; max-age=' + (180 * 24 * 3600) + '; samesite=lax';
    }}
  }} catch (e) {{}}
  window.electronAPI = {{
    isElectron: true,
    platform: 'win32',
    edition: 'main',
    getOfficeUiSecret: () => Promise.resolve(secret),
    getAppVersion: () => Promise.resolve({version:?}),
    getPorts: () => Promise.resolve({{ hub: {port}, ui: {port} }}),
  }};
}})();"#,
        secret = secret,
        version = version,
        port = HUB_PORT
    )
}

fn append_hub_log(dir: &Path, line: &str) {
    use std::io::Write;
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

fn now_iso() -> String {
    // طابع زمني بسيط بالشكل اللي اللوج القديم متعود عليه.
    match std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        Ok(d) => format!("{}", d.as_millis()),
        Err(_) => String::from("0"),
    }
}

fn start_hub(app: &tauri::AppHandle) -> Option<Child> {
    let server = resolve_server(app)?;
    let node = resolve_node(app);
    let dir = data_dir();
    let web_dir = resolve_web_dir(app);
    append_hub_log(
        &dir,
        &format!(
            "starting hub from {} (requested port {})",
            server.display(),
            HUB_PORT
        ),
    );
    if let Some(web) = web_dir.as_ref() {
        append_hub_log(&dir, &format!("web dir {}", web.display()));
    } else {
        append_hub_log(&dir, "web dir MISSING — the window will open empty");
    }
    let mut cmd = Command::new(node);
    cmd.arg(server)
        .current_dir(&dir)
        .env("PORT", HUB_PORT.to_string())
        .env("NODE_ENV", "production")
        .env("LEGALAI_DATA_DIR", &dir)
        .env("LEGALAI_APP_VERSION", env!("CARGO_PKG_VERSION"))
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(web) = web_dir {
        cmd.env("LEGALAI_WEB_DIR", web);
    }
    let corpus = app
        .path()
        .resource_dir()
        .map(|d| d.join("resources").join("data").join("assistant-corpus.json.gz"))
        .ok()
        .filter(|p| p.exists());
    if let Some(corpus) = corpus {
        cmd.env("LEGALAI_ASSISTANT_CORPUS", corpus);
    }
    cmd.spawn().ok()
}

fn open_office(app: &tauri::AppHandle, secret: &str) {
    let url = format!("http://localhost:{}", HUB_PORT);
    let script = bridge_script(secret, env!("CARGO_PKG_VERSION"));
    let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse().unwrap()))
        .title("إدارة مكاتب المحاماة الرقمية")
        .inner_size(1440.0, 900.0)
        .initialization_script(&script);
    // منفذ التصحيح بيتفتح بس لما يتطلب صريح من البيئة (قياس/تشخيص)،
    // عشان النسخة اللي بتتسلم مايكونش فيها قناة تحكم مفتوحة على الجهاز.
    let debug_port = std::env::var("LEGALAI_TAURI_DEBUG_PORT").unwrap_or_default();
    if !debug_port.trim().is_empty() {
        builder = builder.additional_browser_args(&format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={}",
            debug_port.trim()
        ));
    }
    let _ = builder.build();
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .manage(HubProcess(Mutex::new(None)))
        .setup(|app| {
            let handle = app.handle().clone();
            let child = start_hub(&handle);
            let ready = wait_for_hub(HUB_PORT, Duration::from_secs(30));
            let dir = data_dir();
            let secret = if ready { office_secret(&dir) } else { String::new() };
            append_hub_log(
                &dir,
                &format!(
                    "office ui secret {}",
                    if secret.is_empty() { "MISSING" } else { "ready" }
                ),
            );
            if let Some(state) = app.try_state::<HubProcess>() {
                if let Ok(mut slot) = state.0.lock() {
                    *slot = child;
                }
            }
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
