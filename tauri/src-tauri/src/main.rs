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

const HUB_PORT_FIRST: u16 = 3000;
const HUB_PORT_LAST: u16 = 3099;
/// هوية إصدار واحدة: نفس الرقم في الحزمة والشاشة واسم المثبّت والإصدار.
/// قبل كده كان الغلاف بيقول 1.0.2T والشجرة بتقول 1.2.56 — رقمان مختلفان
/// لنفس النسخة، وده أول حاجة المستخدم بيشوفها.
// الرقم الرقمي والرقم المعروض بييجوا من office/package.json عن طريق build.rs.
// المصدر واحد، واللي بيتعرض مشتق منه (M-1.1.0) مش مكتوب بإيد في أي ملف تاني.
const NUMERIC_VERSION: &str = env!("LEGALAI_APP_VERSION");
const DISPLAY_VERSION: &str = env!("LEGALAI_DISPLAY_VERSION");
/// سجل إعداد المكتب: بيتكتب مرة واحدة على الجهاز ده، وبيحمل اسم المكتب
/// وبياناته. وجوده معناه إن التنصيب ده اتظبط ومبقى مكتب مستقل.
const SETUP_FILE: &str = ".office_setup.json";

struct HubProcess(Mutex<Option<Child>>);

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

/// سكربت النسخة الاحتياطية: نفس ملف إلكترون (`backupChild.cjs`)، بيتشحن في
/// الحزمة تحت `resources/electron`. في التطوير بنجيبه من الشجرة.
fn resolve_backup_child(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("electron").join("backupChild.cjs"));
        candidates.push(dir.join("resources").join("electron").join("backupChild.cjs"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("electron").join("backupChild.cjs"));
            candidates.push(parent.join("resources").join("electron").join("backupChild.cjs"));
        }
    }
    candidates.push(PathBuf::from("../office/electron/backupChild.cjs"));
    candidates.into_iter().find(|p| p.exists())
}

/// تشغيل النسخة الاحتياطية: بنكتب الـjob على stdin وبنجمع اللي السكربت
/// بيطبعه (سطر JSON لكل خطوة، وآخر سطر هو النتيجة). مفيش تفسير هنا —
/// السكربت هو اللي بيقرر، والغلاف بينقل.
fn run_backup_child(node: &Path, script: &Path, job: &str) -> Result<String, String> {
    let mut backup_cmd = Command::new(node);
    backup_cmd
        .arg(script)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("ELECTRON_RUN_AS_NODE", "1");
    hidden(&mut backup_cmd);
    let mut child = backup_cmd
        .spawn()
        .map_err(|err| format!("مش قادر أشغّل عملية النسخة الاحتياطية: {err}"))?;
    if let Some(stdin) = child.stdin.as_mut() {
        stdin
            .write_all(job.as_bytes())
            .map_err(|err| format!("مش قادر أبعت طلب النسخة الاحتياطية: {err}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|err| format!("عملية النسخة الاحتياطية ما خلصتش: {err}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let last = stdout
        .lines()
        .filter(|line| !line.trim().is_empty())
        .last()
        .unwrap_or("")
        .to_string();
    if last.is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("النسخة الاحتياطية ما رجعتش نتيجة: {}", stderr.trim()));
    }
    Ok(last)
}

#[tauri::command]
async fn backup_snapshot(app: tauri::AppHandle, job: String) -> Result<String, String> {
    let node = resolve_node(&app);
    let script = resolve_backup_child(&app)
        .ok_or_else(|| "سكربت النسخة الاحتياطية مش موجود في الحزمة (resources/electron/backupChild.cjs).".to_string())?;
    tauri::async_runtime::spawn_blocking(move || run_backup_child(&node, &script, &job))
        .await
        .map_err(|err| format!("خيط النسخة الاحتياطية فشل: {err}"))?
}

/// نفس بحث سكربت النسخة، بس لأي سكربت في resources/electron.
/// بيحط مسار بيانات المكتب في الطلب لو الشاشة ما بعتتهوش.
fn with_data_dir(job: &str) -> Result<String, String> {
    let mut value: serde_json::Value = serde_json::from_str(job).map_err(|e| format!("طلب غير صالح: {e}"))?;
    let needs_dir = value.get("dataDir").map(|v| v.as_str().unwrap_or("").is_empty()).unwrap_or(true);
    if needs_dir {
        let office = load_office().ok_or_else(|| "مفيش مكتب مسجّل على الجهاز ده.".to_string())?;
        value["dataDir"] = serde_json::Value::String(office.dir.display().to_string());
    }
    serde_json::to_string(&value).map_err(|e| format!("طلب غير صالح: {e}"))
}

fn resolve_electron_script(app: &tauri::AppHandle, name: &str) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join("electron").join(name));
        candidates.push(dir.join("resources").join("electron").join(name));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("electron").join(name));
            candidates.push(parent.join("resources").join("electron").join(name));
        }
    }
    candidates.push(PathBuf::from("../office/electron").join(name));
    candidates.into_iter().find(|p| p.exists())
}

/// النسخة الاحتياطية بعبارة مرور: العملية نفسها في tauriBackupHost.cjs،
/// والعبارة بتيجي في الطلب وبتفضل في الذاكرة — مفيش كتابة ليها في أي مكان.
#[tauri::command]
async fn backup_job(app: tauri::AppHandle, job: String) -> Result<String, String> {
    let node = resolve_node(&app);
    // مسار بيانات المكتب بيتحدد هنا في الغلاف، مش من الشاشة: الواجهة ما تقررش
    // على أي مجلد بتشتغل النسخة.
    let job = with_data_dir(&job)?;
    let script = resolve_electron_script(&app, "tauriBackupHost.cjs")
        .ok_or_else(|| "سكربت النسخة الاحتياطية مش موجود في الحزمة (resources/electron/tauriBackupHost.cjs).".to_string())?;
    tauri::async_runtime::spawn_blocking(move || run_backup_child(&node, &script, &job))
        .await
        .map_err(|err| format!("خيط النسخة الاحتياطية فشل: {err}"))?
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
fn poke_hub(port: u16) {
    if let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) {
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let _ = stream
            .write_all(b"GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
        let _ = stream.flush();
        let mut buf = [0u8; 512];
        let _ = stream.read(&mut buf);
    }
}

/// جسم /api/health كنص، بقراءة واحدة على الاتصال المحلي — مفيش عميل HTTP جديد.
fn hub_health_body(port: u16, read_timeout_secs: u64) -> Option<String> {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(read_timeout_secs)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    stream
        .write_all(b"GET /api/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
        .ok()?;
    stream.flush().ok()?;
    let mut raw = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                raw.extend_from_slice(&buf[..n]);
                if raw.len() > 1_000_000 {
                    break;
                }
            }
            Err(_) => break,
        }
    }
    let text = String::from_utf8_lossy(&raw).to_string();
    let body = text.split("\r\n\r\n").nth(1)?.to_string();
    Some(body)
}

/// المخزن جاهز = الهب ردّ على /api/health وفي ردّه مسار مخزن ومصدره مش فشل.
fn hub_store_ready(port: u16) -> bool {
    let Some(body) = hub_health_body(port, 12) else {
        return false;
    };
    match serde_json::from_str::<serde_json::Value>(&body) {
        Ok(json) => {
            let store = json.get("store");
            let path = store.and_then(|s| s.get("path")).and_then(|v| v.as_str()).unwrap_or("");
            let source = store.and_then(|s| s.get("source")).and_then(|v| v.as_str()).unwrap_or("");
            !path.is_empty() && source != "failed"
        }
        // لو الجسم اتقطّع (chunked أو قراءة ناقصة) بنعتبره مش جاهز ونعيد،
        // مش بنفتح النافذة على شك.
        Err(_) => false,
    }
}

fn wait_hub_store_ready(port: u16, secs: u64) -> bool {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(secs) {
        if hub_store_ready(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    false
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

/// إلغاء الإعداد: مفيش مكتب اتفتح، فمفيش سبب إن البرنامج يفضل شغال. بنسيب
/// الرسالة تبان لحظة وبعدها بنقفل.
#[tauri::command]
fn abandon_distribution_setup(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        app.exit(0);
    });
}

/// الواجهة بتنده الدالة دي أول ما الهوية تبقى جاهزة وأول شاشة ترسم.
/// النافذة بتفضل مستخبية لحد ساعتها، عشان مايبانش وميض شاشة «دخول الأجهزة»
/// في أول نص ثانية قبل ما السر يوصل.
/// فتح البوابة الحكومية في نافذة مستقلة — نفس اللي بيعمله غلاف إلكترون.
///
/// النافذة بتتبني على الخيط الرئيسي: بناء نافذة من خيط أمر بيفشل على ويندوز.
/// اسم النافذة ثابت، فلو هي مفتوحة بنجيبها للمقدمة بدل ما نفتح نسخة تانية.
#[tauri::command]
fn open_gov_window(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let parsed = url
        .trim()
        .parse::<tauri::Url>()
        .map_err(|err| format!("عنوان غير صالح: {err}"))?;
    if let Some(existing) = app.get_webview_window("gov") {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let mut builder = WebviewWindowBuilder::new(&handle, "gov", WebviewUrl::External(parsed))
            .title("البوابة الحكومية")
            .inner_size(1200.0, 820.0);
        if let Some(args) = proof_browser_args() {
            builder = builder.additional_browser_args(&args);
        }
        if let Err(err) = builder.build() {
            append_hub_log(&offices_root(), &format!("gov window failed: {err}"));
        }
    })
    .map_err(|err| format!("النافذة ما اتفتحتش: {err}"))?;
    Ok(())
}

/// من غير العلم ده ويندوز بيفتح نافذة كونسول سوداء مع كل عملية بنشغّلها من
/// الغلاف (الهب والنسخة الاحتياطية). نفس اللي مستخدم تحت في open_external:
/// العملية بتشتغل مخفية، ومخرجاتها بتتقرا من الـpipe زي ما هي، فالسجل ما بيخسرش حاجة.
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

/// فتح رابط في البرنامج الافتراضي للجهاز (واتساب، بريد، صفحة).
/// الأوامر المسموحة بس — مفيش تمرير نص خام للـshell.
#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("مفيش رابط".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let allowed = ["http://", "https://", "whatsapp:", "tel:", "mailto:"];
    if !allowed.iter().any(|prefix| lower.starts_with(prefix)) {
        return Err("الرابط ده مش مسموح".to_string());
    }
    if lower.contains('"') || lower.contains('\n') || lower.contains('\r') {
        return Err("الرابط فيه حروف مش مسموحة".to_string());
    }
    let mut command = std::process::Command::new("cmd");
    command.args(["/C", "start", "", trimmed]);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
        .spawn()
        .map_err(|err| format!("الرابط ما اتفتحش: {err}"))?;
    Ok(())
}

/// اختيار مجلد النسخة الاحتياطية: مربّع ويندوز نفسه، مش مسار بيتكتب بالإيد.
/// الصلاحية المفتوحة للمربع ده بس (dialog:allow-open) — مفيش أي وصول عام للملفات.
#[tauri::command]
fn pick_backup_folder(app: tauri::AppHandle, suggested: Option<String>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = app.dialog().file();
    dialog = dialog.set_title("اختار مجلد النسخ الاحتياطية");
    if let Some(dir) = suggested.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        dialog = dialog.set_directory(dir);
    }
    match dialog.blocking_pick_folder() {
        Some(path) => Ok(path.into_path().ok().map(|p| p.display().to_string())),
        None => Ok(None),
    }
}

#[tauri::command]
fn ui_ready(app: tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    // المكتب رسم: نافذة الإعداد ونافذة «جاري التشغيل» خلصوا شغلهم.
    if let Some(setup) = app.get_webview_window("setup") {
        let _ = setup.close();
    }
    close_starting(&app);
}

// ---------- المكتب على الجهاز: مجلد لكل مكتب، ومنفذ بيتحدد وقت الإعداد ----------

/// جذر مكاتب الجهاز: كل مكتب بياخد مجلد جواه باسم مفتاحه، فمكتبين على نفس
/// حساب ويندوز ما يتشاركوش مخزن ولا سجلات.
fn offices_root() -> PathBuf {
    let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let dir = PathBuf::from(base).join("LegalAIPro-Offices");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// مكتب على الجهاز ده، مقروء من سجل إعداده.
struct Office {
    key: String,
    dir: PathBuf,
    name: String,
    port: u16,
}

/// بيانات الإعداد اللي كتبها صاحب المكتب على الجهاز ده.
fn setup_record(dir: &Path) -> Option<serde_json::Value> {
    let raw = std::fs::read_to_string(dir.join(SETUP_FILE)).ok()?;
    serde_json::from_str::<serde_json::Value>(&raw).ok()
}

fn record_text(value: &serde_json::Value, key: &str) -> String {
    value
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

fn office_from_dir(dir: PathBuf) -> Option<Office> {
    let record = setup_record(&dir)?;
    let name = record_text(&record, "officeName");
    let key = record_text(&record, "officeKey");
    let port = record.get("hubPort").and_then(|v| v.as_u64()).unwrap_or(0);
    if name.is_empty() || key.is_empty() || port == 0 || port > u16::MAX as u64 {
        return None;
    }
    Some(Office { key, dir, name, port: port as u16 })
}

/// المكتب اللي البرنامج بيفتحه: اللي سجل الإعداد بيقول إنه الأخير المستخدم.
fn load_office() -> Option<Office> {
    let root = offices_root();
    let key = std::fs::read_to_string(root.join("active-office"))
        .map(|value| value.trim().to_string())
        .unwrap_or_default();
    if !key.is_empty() {
        if let Some(office) = office_from_dir(root.join(&key)) {
            return Some(office);
        }
    }
    // مؤشر المكتب الأخير ضاع (قفل مفاجئ مثلًا): لو فيه مكتب واحد مسجّل على
    // الجهاز، هو المكتب. أكتر من واحد من غير مؤشر = مش هنختار بالنيابة عن حد.
    let mut found = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            if let Some(office) = office_from_dir(dir) {
                found.push(office);
            }
        }
    }
    if found.len() == 1 {
        return found.pop();
    }
    None
}

/// أقل منفذ فاضي من 3000 وطالع. المنفذ جزء من إعداد المكتب، مش ثابت في البناء:
/// مكتب تاني شغال على الجهاز (أو نسخة قديمة) مايمنعش المكتب الجديد من الفتح.
fn free_port() -> Option<u16> {
    for port in HUB_PORT_FIRST..=HUB_PORT_LAST {
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return Some(port);
        }
    }
    None
}

/// مكتب قديم في المسار المشترك القديم (نسخة اتعملت قبل التوزيع).
/// لو موجود، التنصيب الجديد ما يفتحش مكتب جديد جنبه من غير ما حد يقرر.
/// عدد المكاتب المسجّلة على الجهاز.
fn office_count(root: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(root) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .filter(|entry| entry.path().join(SETUP_FILE).exists())
        .count()
}

/// مخزن النسخة القديمة (إلكترون) في المسار المشترك `%APPDATA%\\LegalAIPro-Main`.
/// بنقراه بالاسم بس — مش بنفتحه ولا بنكتب فيه.
fn legacy_store_present() -> bool {
    let base = std::env::var("APPDATA").unwrap_or_else(|_| ".".to_string());
    let legacy = PathBuf::from(base).join("LegalAIPro-Main");
    [
        legacy.join(".office_sync_db.json"),
        legacy.join(".office_sync_db.json.bak"),
        legacy.join("LegalAIPro_MasterStorage").join("legal_office_database.json"),
    ]
    .iter()
    .any(|p| p.exists())
}

/// إشعار مرة واحدة: فيه بيانات نسخة قديمة على الجهاز، البرنامج فتح مكتب جديد،
/// والبيانات القديمة زي ما هي. القرار فيها لصاحب المكتب مش للبرنامج.
fn maybe_show_legacy_notice(app: &tauri::AppHandle) {
    use tauri_plugin_dialog::DialogExt;
    if !legacy_store_present() {
        return;
    }
    let root = offices_root();
    let marker = root.join(".legacy-notice-shown");
    if marker.exists() {
        return;
    }
    append_hub_log(&root, "legacy store present: notice shown, old folder untouched");
    app.dialog()
        .message("فيه بيانات نسخة قديمة على الجهاز في مكانها زي ما هي — البرنامج ما فتحهاش ولا استخدمها ولا مسحها. البرنامج فتح مكتب جديد. القرار في البيانات القديمة ليك انت.")
        .title("بيانات نسخة قديمة")
        .kind(tauri_plugin_dialog::MessageDialogKind::Info)
        .show(move |_| {
            let _ = std::fs::write(&marker, b"1");
        });
}

/// هل فيه مخزن على الجهاز من غير سجل إعداد؟ يبقى مش بتاعنا، وما نلمسوش.
fn foreign_store_present(dir: &Path) -> bool {
    let candidates = [
        dir.join(".office_sync_db.json"),
        dir.join(".office_sync_db.json.bak"),
        dir.join("LegalAIPro_MasterStorage").join("legal_office_database.json"),
    ];
    candidates.iter().any(|p| p.exists())
}

/// نافذة «جاري تشغيل سيرفر المكتب»: بتظهر على طول قبل ما الهب يقوم، عشان
/// المستخدم ما يشوفش شاشة «مش واصل» ولا يحتاج يفتح البرنامج مرتين.
fn open_starting(app: &tauri::AppHandle) {
    if app.get_webview_window("starting").is_some() {
        return;
    }
    // نفس قاعدة open_office بالحرف: الطلب بيتبعت من خيط تاني. أمر الإعداد نفسه
    // بيشتغل على الخيط الرئيسي، وطلب نافذة من نفس الخيط وهو مشغول بيتأجل بلا
    // نهاية — ده اللي كان بيوقّف الإعداد بعد «setup saved» من غير أي سطر بعده.
    let handle = app.clone();
    let spawned = std::thread::spawn(move || {
    let queued = handle.clone().run_on_main_thread(move || {
        let mut builder = WebviewWindowBuilder::new(&handle, "starting", WebviewUrl::App("starting.html".into()))
            .title("جاري تشغيل سيرفر المكتب")
            .inner_size(560.0, 260.0)
            .resizable(false);
        if let Some(args) = proof_browser_args() {
            builder = builder.additional_browser_args(&args);
        }
        if let Err(err) = builder.build() {
            append_hub_log(&offices_root(), &format!("starting window failed: {err}"));
        }
    });
    if let Err(err) = queued {
        append_hub_log(&offices_root(), &format!("starting window could not be queued: {err}"));
    }
    });
    let _ = spawned;
}

fn close_starting(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("starting") {
        let _ = window.close();
    }
}

fn open_setup(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let mut builder = WebviewWindowBuilder::new(
        app,
        "setup",
        WebviewUrl::App("setup-office.html".into()),
    )
    .title("إعداد المكتب")
    .inner_size(1024.0, 720.0)
    .min_inner_size(880.0, 620.0);
    if let Some(args) = proof_browser_args() {
        builder = builder.additional_browser_args(&args);
    }
    builder.build()?;
    Ok(())
}

fn field_text(fields: &serde_json::Value, key: &str, max: usize) -> String {
    fields
        .get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .chars()
        .take(max)
        .collect::<String>()
        .trim()
        .to_string()
}

/// تثبيت هوية المكتب من مسار المكتب المعلن (POST /api/office/identity) بعد
/// الإعداد بالظبط. الهب نفسه ما بيخترعش هوية في أي مسار تاني، عشان مكتب
/// مسترجَع من نسخة ناقصة ما ياخدش هوية جديدة بدل هويته.
fn mint_office_identity(port: u16, dir: &Path) {
    let Ok(mut stream) = TcpStream::connect(("127.0.0.1", port)) else {
        append_hub_log(dir, "identity mint: hub not reachable");
        return;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    let request = "POST /api/office/identity HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    if stream.write_all(request.as_bytes()).is_err() || stream.flush().is_err() {
        append_hub_log(dir, "identity mint: request not sent");
        return;
    }
    let mut response = String::new();
    let _ = stream.read_to_string(&mut response);
    let status = response.lines().next().unwrap_or("").trim().to_string();
    let body = response
        .split("\r\n\r\n")
        .nth(1)
        .unwrap_or("")
        .trim()
        .chars()
        .take(200)
        .collect::<String>();
    append_hub_log(dir, &format!("identity mint: {} {}", status, body));
}

/// يبدأ الهب ويفتح نافذة المكتب. بيرجّع سبب الفشل بدل ما يفتح مكتب نصّ نص.
fn launch_office(app: &tauri::AppHandle, office: &Office, mint_identity: bool) -> Result<(), String> {
    open_starting(app);
    // مكتب واحد لكل حساب ويندوز ومنفذ واحد محفوظ في سجله: الهب التاني ما يقدرش
    // يسمع على نفس المنفذ، والغلاف بيرفض يفتح بدل ما يفتح مكتب نصّه شغال.
    if port_open(office.port) {
        append_hub_log(&office.dir, "startup blocked: office port already in use");
        close_starting(app);
        return Err("port".into());
    }
    let Some((mut child, ready_signal)) = start_hub(app, office) else {
        append_hub_log(&office.dir, "startup blocked: hub could not start");
        close_starting(app);
        return Err("hub".into());
    };
    let ready = ready_signal.recv_timeout(Duration::from_secs(30)).is_ok();
    append_hub_log(&office.dir, &format!("hub ready {}", ready));
    if ready {
        poke_hub(office.port);
    }
    let secret = if ready {
        office_secret_wait(&office.dir, 8)
    } else {
        String::new()
    };
    if secret.is_empty() {
        let _ = child.kill();
        let _ = child.wait();
        append_hub_log(&office.dir, "startup blocked: own hub or office identity not ready");
        close_starting(app);
        return Err("hub".into());
    }
    // الهب بيطبع سطر الجاهزية أول ما يسمع، قبل أي شغل على المخزن. النافذة كانت
    // بتتفتح على مخزن لسه بيتفتح، فأول طلبات الواجهة ترجع فاضية والشاشة تقعد
    // «مش واصل» لحد ما المستخدم يقفل البرنامج ويفتحه تاني. بنستنى المخزن يقول
    // إنه جاهز قبل ما نفتح النافذة خالص.
    if !wait_hub_store_ready(office.port, 60) {
        let _ = child.kill();
        let _ = child.wait();
        append_hub_log(&office.dir, "startup blocked: hub is listening but the store never reported ready");
        close_starting(app);
        return Err("store".into());
    }
    append_hub_log(&office.dir, "hub store ready");
    if let Some(state) = app.try_state::<HubProcess>() {
        if let Ok(mut slot) = state.0.lock() {
            *slot = Some(child);
        }
    }
    if mint_identity {
        mint_office_identity(office.port, &office.dir);
    }
    append_hub_log(&office.dir, "opening office window");
    open_office(app, &secret, office.port, office.dir.clone());
    Ok(())
}

/// حفظ إعداد المكتب: كتابة ذرّية، وبعدها بس يبدأ المكتب. لو الفتح فشل
/// بنشيل سجل الإعداد، فالتشغيل الجاي يرجع لشاشة الإعداد مش لمكتب نصّه مفتوح.
#[tauri::command]
fn finish_distribution_setup(
    app: tauri::AppHandle,
    fields: serde_json::Value,
) -> Result<(), String> {
    let name = field_text(&fields, "officeName", 100);
    if name.is_empty() {
        return Err("OFFICE_NAME_REQUIRED".into());
    }
    let root = offices_root();
    let key = format!("office-{}", now_iso());
    let dir = root.join(&key);
    if dir.exists() || setup_record(&dir).is_some() || office_count(&root) > 0 {
        return Err("SETUP_ALREADY_DONE".into());
    }
    // مخزن قديم في مسار مش بتاعنا: ما نفتحوش وما نكتبش فيه.
    if foreign_store_present(&root) {
        append_hub_log(&root, "setup refused: a store already exists without a setup record");
        return Err("FOREIGN_STORE".into());
    }
    let Some(port) = free_port() else {
        append_hub_log(&root, "setup refused: no free local port");
        return Err("NO_FREE_PORT".into());
    };
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let record = serde_json::json!({
        "officeKey": key.clone(),
        "officeName": name,
        "branch": field_text(&fields, "branch", 100),
        "phone": field_text(&fields, "phone", 45),
        "address": field_text(&fields, "address", 250),
        "hubPort": port,
        "createdAt": now_iso(),
        "formatVersion": 1,
    });
    let marker = dir.join(SETUP_FILE);
    let tmp = dir.join(format!("{}.tmp", SETUP_FILE));
    std::fs::write(&tmp, serde_json::to_vec_pretty(&record).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &marker).map_err(|e| e.to_string())?;
    std::fs::write(root.join("active-office"), &key).map_err(|e| e.to_string())?;
    append_hub_log(&dir, &format!("setup saved for office: {} on port {}", name, port));
    let office = Office { key, dir: dir.clone(), name, port };
    if let Err(reason) = launch_office(&app, &office, true) {
        let _ = std::fs::remove_file(&marker);
        let _ = std::fs::remove_file(root.join("active-office"));
        append_hub_log(&dir, &format!("setup rolled back: {}", reason));
        return Err(reason);
    }
    maybe_show_legacy_notice(&app);
    // مش بنقفل نافذة الإعداد هنا: لو قفلناها قبل ما نافذة المكتب تتبني، البرنامج
    // بيقفل نفسه (آخر نافذة اتقفلت) والطلب اللي فاضي يبني المكتب ما بيتنفذش.
    // الإعداد بيتقفل من ui_ready بعد ما المكتب يرسم.
    Ok(())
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
fn bridge_script(secret: &str, version: &str, port: u16) -> String {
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
  // الاسم الحقيقي للجسر: hostApi. الاسم القديم electronAPI بيفضل موجود كاسم
  // تاني لنفس الكائن لحد ما كل الواجهة تتحوّل، عشان مفيش حاجة تتكسر.
  window.hostApi = window.electronAPI = {{
    isElectron: true,
    platform: 'win32',
    edition: 'main',
    // النسخة الاحتياطية: نفس سكربت إلكترون بنفس الـjob، والغلاف بينقل النتيجة.
    // (ده الجزء الأول بس — سطح النسخ والاستعادة في الإعدادات لسه مش موصول.)
    backupSnapshot: async (job) => {{
      if (!invoke) throw new Error('الغلاف مش جاهز');
      return invoke('backup_snapshot', {{ job: typeof job === 'string' ? job : JSON.stringify(job) }});
    }},
    // النسخة الاحتياطية: العبارة بتتكتب في الشاشة وبتتبعت للطلب بس.
    backup: {{
      chooseFolder: async (suggested) => {{
        if (!invoke) throw new Error('الغلاف مش جاهز');
        return invoke('pick_backup_folder', {{ suggested: String(suggested || '') }});
      }},
      state: async (folder) => {{
        if (!invoke) throw new Error('الغلاف مش جاهز');
        return JSON.parse(await invoke('backup_job', {{ job: JSON.stringify({{ op: 'state', folder: folder || '' }}) }}));
      }},
      // نفس اللي الشاشة بتناديه للنسخة الكاملة: العبارة بتيجي مع الطلب.
      runPortable: async (job) => {{
        if (!invoke) throw new Error('الغلاف مش جاهز');
        return JSON.parse(await invoke('backup_job', {{ job: JSON.stringify({{ op: 'runPortable', ...(job || {{}}) }}) }}));
      }},
      // الغلاف مش بيحفظ عبارة مرور — النداء ده مقفول بالاسم مش بالنسيان.
      passphrase: async () => ({{ ok: false, error: 'النسخة دي مش بتحفظ عبارة المرور.' }}),
      inspect: async (job) => {{
        if (!invoke) throw new Error('الغلاف مش جاهز');
        return JSON.parse(await invoke('backup_job', {{ job: JSON.stringify({{ op: 'inspect', ...(job || {{}}) }}) }}));
      }},
      restore: async (job) => {{
        if (!invoke) throw new Error('الغلاف مش جاهز');
        return JSON.parse(await invoke('backup_job', {{ job: JSON.stringify({{ op: 'restore', ...(job || {{}}) }}) }}));
      }},
    }},
    // فتح رابط/واتساب في البرنامج الافتراضي: أمر في الغلاف.
    openExternal: async (target) => {{
      if (!invoke) throw new Error('الغلاف مش جاهز');
      return invoke('open_external', {{ url: String(target || '') }});
    }},
    // البوابة في نافذة مستقلة: أمر في الغلاف، ومفيش بديل في المتصفح.
    openGovWindow: async (target) => {{
      if (!invoke) throw new Error('الغلاف مش جاهز');
      return invoke('open_gov_window', {{ url: String(target || '') }});
    }},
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
        port = port
    )
}

/// مفتاح قفل المخزن: بيتعمل مرة واحدة على الجهاز، ومقفول بمفتاح ويندوز
/// (DPAPI) مربوط بحساب المستخدم — فنسخة المجلد على جهاز تاني مش بتفتح.
/// المفتاح بيتفك وقت التشغيل وبيروح للهب في الذاكرة بس، مش على القرص.
///
/// النداءات على crypt32 مباشرة بالـFFI: مفيش مكتبة إضافية ولا إصدار بيتغيّر
/// تحتنا، واللي بيتنادى هو نفس اللي إلكترون بيستخدمه (DPAPI للمستخدم).
#[cfg(target_os = "windows")]
mod dpapi {
    use std::ffi::c_void;

    #[repr(C)]
    pub struct DataBlob {
        pub cb_data: u32,
        pub pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            description: *const u16,
            entropy: *const DataBlob,
            reserved: *const c_void,
            prompt: *const c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            data_in: *const DataBlob,
            description: *mut *mut u16,
            entropy: *const DataBlob,
            reserved: *const c_void,
            prompt: *const c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(mem: *mut c_void) -> *mut c_void;
    }

    fn take(out: &DataBlob) -> Vec<u8> {
        let slice = unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) };
        let bytes = slice.to_vec();
        unsafe {
            let _ = LocalFree(out.pb_data as *mut c_void);
        }
        bytes
    }

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
        let input = DataBlob { cb_data: plain.len() as u32, pb_data: plain.as_ptr() as *mut u8 };
        let mut out = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
        let ok = unsafe {
            CryptProtectData(&input, std::ptr::null(), std::ptr::null(), std::ptr::null(), std::ptr::null(), 0, &mut out)
        };
        if ok == 0 {
            return Err(format!("قفل مفتاح المخزن فشل ({})", std::io::Error::last_os_error()));
        }
        Ok(take(&out))
    }

    pub fn unprotect(sealed: &[u8]) -> Result<Vec<u8>, String> {
        let input = DataBlob { cb_data: sealed.len() as u32, pb_data: sealed.as_ptr() as *mut u8 };
        let mut out = DataBlob { cb_data: 0, pb_data: std::ptr::null_mut() };
        let mut description: *mut u16 = std::ptr::null_mut();
        let ok = unsafe {
            CryptUnprotectData(
                &input,
                &mut description,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                0,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(format!(
                "فك قفل مفتاح المخزن فشل — المفتاح مش بتاع الحساب ده ({})",
                std::io::Error::last_os_error()
            ));
        }
        if !description.is_null() {
            unsafe {
                let _ = LocalFree(description as *mut c_void);
            }
        }
        Ok(take(&out))
    }
}

#[cfg(target_os = "windows")]
fn store_seal_key(dir: &Path) -> Result<String, String> {
    let key_path = dir.join("store.key.dpapi");
    if key_path.exists() {
        let sealed = std::fs::read(&key_path).map_err(|e| format!("قراءة مفتاح المخزن: {e}"))?;
        let plain = dpapi::unprotect(&sealed)?;
        return Ok(hex_encode(&plain));
    }
    let mut raw = [0u8; 32];
    getrandom::getrandom(&mut raw).map_err(|e| format!("توليد مفتاح المخزن: {e}"))?;
    let sealed = dpapi::protect(&raw)?;
    if let Some(parent) = key_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&key_path, &sealed).map_err(|e| format!("حفظ مفتاح المخزن: {e}"))?;
    Ok(hex_encode(&raw))
}

#[cfg(target_os = "windows")]
fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{:02x}", b));
    }
    out
}

#[cfg(not(target_os = "windows"))]
fn store_seal_key(_dir: &Path) -> Result<String, String> {
    Err("قفل المخزن مبني على ويندوز".to_string())
}

/// محرك الذكاء المحلي في نسخة Tauri: بيشغّل سكربت node اللي بينزّل الموديل
/// ويشغّل llama-server. الفشل هنا مش بيوقف الهب — البرنامج بيفتح، والشريط في
/// الواجهة بيقول الحالة من ai-runtime-state.json.
fn start_ai_runtime(app: &tauri::AppHandle, data_dir: &Path) {
    let node = match resolve_node(app) {
        Some(path) => path,
        None => {
            append_hub_log(data_dir, "ai runtime not started: node sidecar missing");
            return;
        }
    };
    let script = match app
        .path()
        .resource_dir()
        .map(|d| d.join("resources").join("electron").join("aiRuntimeCli.cjs"))
        .ok()
        .filter(|p| p.exists())
    {
        Some(path) => path,
        None => {
            append_hub_log(data_dir, "ai runtime not started: aiRuntimeCli.cjs missing from the package");
            return;
        }
    };
    let engine = app
        .path()
        .resource_dir()
        .map(|d| d.join("resources").join("ai-runtime"))
        .ok();
    let mut cmd = Command::new(node);
    cmd.arg(script)
        .env("LEGALAI_DATA_DIR", data_dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(engine) = engine {
        cmd.env("LEGALAI_AI_RUNTIME_DIR", engine);
    }
    hidden(&mut cmd);
    match cmd.spawn() {
        Ok(_) => append_hub_log(data_dir, "ai runtime started (model download/launch in background)"),
        Err(err) => append_hub_log(data_dir, &format!("ai runtime failed to start: {err}")),
    }
}

fn start_hub(app: &tauri::AppHandle, office: &Office) -> Option<(Child, mpsc::Receiver<()>)> {
    // الفشل هنا كان بيطلع «خدمة المكتب ما بدأتش» من غير سطر يقول السبب:
    // ملفات الهب بتتدوّر، ولو واحدة مش موجودة بنقول أي واحدة بالاسم.
    let root_log = offices_root();
    let server = match resolve_server(app) {
        Some(path) => path,
        None => {
            append_hub_log(&root_log, "hub not started: server script (dist/server.cjs) not found in the package");
            return None;
        }
    };
    let node = resolve_node(app);
    let dir = office.dir.clone();
    let web_dir = match resolve_web_dir(app) {
        Some(path) => path,
        None => {
            append_hub_log(&root_log, "hub not started: web dir (dist) not found in the package");
            return None;
        }
    };
    append_hub_log(
        &dir,
        &format!(
            "starting hub from {} (requested port {})",
            server.display(),
            office.port
        ),
    );
    append_hub_log(&dir, &format!("web dir {}", web_dir.display()));
    let mut cmd = Command::new(node);
    cmd.arg(server).current_dir(&dir);
    // اسم المكتب والمنفذ من إعداد صاحب المكتب، مش قيم متحوّلة في البناء.
    cmd.env("LEGALAI_OFFICE_NAME", &office.name);
    cmd.env("LEGALAI_OFFICE_KEY", &office.key);
    // المخزن مقفول على القرص بمفتاح ويندوز: الهب ما يفتحش مخزن مكشوف.
    // نتيجة مفتاح القفل بتتكتب في سجل المكاتب (المسار الثابت) قبل أي حاجة،
    // عشان لو القفل هو اللي منع الهب يبان السبب في أول ملف بنبص عليه.
    let root_log = offices_root();
    match store_seal_key(&dir) {
        Ok(key) => {
            append_hub_log(&root_log, &format!("store key ready for {}", dir.display()));
            cmd.env("LEGALAI_STORE_KEY", key);
            cmd.env("LEGALAI_REQUIRE_SEALED_STORE", "1");
        }
        Err(err) => {
            append_hub_log(&root_log, &format!("store key FAILED for {}: {err}", dir.display()));
            append_hub_log(&dir, &format!("store key unavailable: {err}"));
            return None;
        }
    }
    cmd.env("PORT", office.port.to_string())
        .env("NODE_ENV", "production")
        .env("LEGALAI_DATA_DIR", &dir)
        .env("LEGALAI_APP_VERSION", NUMERIC_VERSION)
        .env("LEGALAI_APP_DISPLAY_VERSION", DISPLAY_VERSION)
        .env("LEGALAI_WEB_DIR", web_dir)
        .env("LEGALAI_AI_PROVIDER", "openai")
        .env("LEGALAI_AI_BASE_URL", "http://127.0.0.1:11435")
        .env("LEGALAI_AI_MODEL", "jais3-3.7b")
        .env("LEGALAI_AI_MANAGED", "1")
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
    hidden(&mut cmd);
    // المحرك بيتشغّل قبل الهب: بيبدأ التنزيل في الخلفية، والهب بيعرض حالته
    // من الملف زي ما غلاف إلكترون بيعمل.
    start_ai_runtime(app, &dir);
    let mut child = cmd.spawn().ok()?;
    let (ready_tx, ready_rx) = mpsc::channel();
    // نفس اللي إلكترون بيعمله: كل اللي الهب بيقوله بيتكتب في hub.log،
    // وإلا اللوج يبقى فيه سطور الغلاف بس وأسطر [sync] تضيع.
    if let Some(stdout) = child.stdout.take() {
        let log_dir = dir.clone();
        let ready_line = format!("Server running on http://0.0.0.0:{} (Mesh VPN API)", office.port);
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if line == ready_line {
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

fn open_office(app: &tauri::AppHandle, secret: &str, port: u16, log_dir: PathBuf) {
    // نفتح على أصل الهب نفسه (localhost:PORT) — نفس أصل إلكترون بالحرف،
    // لأن الـlocalStorage والكوكي مربوطين بالأصل.
    let url = format!("http://localhost:{}", port);
    let script = bridge_script(secret, DISPLAY_VERSION, port);
    let handle = app.clone();
    // النافذة بتتبني على الخيط الرئيسي دايمًا. من مسار الإعداد الطلب بييجي من
    // خيط أمر مش الخيط الرئيسي، وبناء نافذة من خيط تاني بيفشل.
    let log_dir_for_build = log_dir.clone();
    // الطلب بيتبعت من خيط تاني: أمر الإعداد نفسه بيشتغل على الخيط الرئيسي،
    // وطلب نافذة من نفس الخيط وهو مشغول بيتأجل بلا نهاية — وده اللي كان بيخلي
    // «opening office window» يتكتب ومافيش نافذة ولا سطر نجاح ولا فشل.
    let queued_log_dir = log_dir.clone();
    let spawned = std::thread::spawn(move || {
      let handle_for_queue = handle.clone();
      let log_dir_inner = log_dir_for_build.clone();
      let result = handle_for_queue.run_on_main_thread(move || {
        append_hub_log(&log_dir_inner, &format!("office window building on port {}", port));
        let mut builder =
            WebviewWindowBuilder::new(&handle, "main", WebviewUrl::External(url.parse().unwrap()))
                .title(format!("إدارة مكاتب المحاماة الرقمية — {}", DISPLAY_VERSION))
                .visible(false)
                // النافذة بتفتح مكبّرة على طول: اللاب 1366x768 والشاشة الأكبر
                // كلها بتاخد عرضها. الحجم اللي تحت هو حجم الرجوع بس.
                .inner_size(window_size(&handle).0, window_size(&handle).1)
                .maximized(true)
                .min_inner_size(1024.0, 700.0)
                .initialization_script(&script);
        // منفذ التصحيح بيتفتح بس لما يتطلب صريح من البيئة (قياس/تشخيص).
        if let Some(args) = proof_browser_args() {
            builder = builder.additional_browser_args(&args);
        }
        match builder.build() {
            Ok(_) => append_hub_log(&log_dir_inner, &format!("office window built on port {}", port)),
            Err(err) => append_hub_log(
                &log_dir_inner,
                &format!("office window failed on port {}: {}", port, err),
            ),
        }
      });
      if let Err(err) = result {
        append_hub_log(
          &queued_log_dir,
          &format!("office window could not be queued on the main thread: {}", err),
        );
      } else {
        append_hub_log(&queued_log_dir, &format!("office window queued for port {}", port));
      }
    });
    let _ = spawned;
    // شبكة أمان: لو الواجهة ما بلّغتش (عطل مثلًا)، النافذة تبان بعد ٢٠ ثانية
    // بدل ما البرنامج يفضل مخفي ومحدش شايف حاجة.
    let fallback = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(20));
        if let Some(window) = fallback.get_webview_window("main") {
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
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![pick_backup_folder, ui_ready, finish_distribution_setup, abandon_distribution_setup, open_gov_window, backup_snapshot, open_external, backup_job])
        .setup(|app| {
            let boot = Instant::now();
            let handle = app.handle().clone();
            let root = offices_root();
            let Some(office) = load_office() else {
                // أول تشغيل على الجهاز ده: مفيش مكتب مسجّل. لو لقينا مخزن موجود
                // بالفعل — هنا أو في المسار القديم — يبقى مش بتاعنا، وما نفتحوش.
                if foreign_store_present(&root) {
                    append_hub_log(&root, "startup blocked: a store exists but this install has no setup record");
                    return open_startup_problem(&handle, "foreign-store");
                }
                // أكتر من مكتب على نفس حساب ويندوز: مش هنختار بالنيابة عن حد.
                if office_count(&root) > 1 {
                    append_hub_log(&root, "startup blocked: more than one office on this account");
                    return open_startup_problem(&handle, "many-offices");
                }
                append_hub_log(&root, "first run: no office setup record, opening office setup");
                open_setup(&handle)?;
                return Ok(());
            };
            append_hub_log(&office.dir, &format!("office setup found: {} port {}", office.name, office.port));
            if let Err(reason) = launch_office(&handle, &office, false) {
                return open_startup_problem(&handle, &reason);
            }
            append_hub_log(&office.dir, &format!("office window opened +{}ms", boot.elapsed().as_millis()));
            maybe_show_legacy_notice(&handle);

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
                if window.label() == "main" {
                    // زي إلكترون: القفل بيخفي في التري، والخروج النهائي من القائمة.
                    api.prevent_close();
                    let _ = window.hide();
                    return;
                }
                if window.label() == "setup" || window.label() == "starting" {
                    // إلغاء الإعداد: مفيش مكتب اتفتح، فما ينفعش البرنامج يفضل شغال
                    // من غير نافذة. اللي اتصرف كله بيضيع، والمرة الجاية تبدأ من الأول.
                    let app = window.app_handle();
                    if app.get_webview_window("main").is_none() {
                        app.exit(0);
                    }
                }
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
