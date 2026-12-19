use std::fs;
use std::path::Path;

/// رقم النسخة مصدره واحد: office/package.json.
/// البناء بيقراه وبيديه للكود، وtauri.conf.json بيقراه من نفس الملف،
/// فتبديل الرقم بيبقى تعديل واحد ومستحيل ينزل نصه.
/// قراءة حقل نصي بسيط من package.json من غير مكتبات زيادة.
fn read_field(raw: &str, name: &str) -> String {
    let needle = format!("\"{}\"", name);
    for line in raw.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix(&needle) {
            let rest = rest.trim_start().trim_start_matches(':').trim();
            let value = rest.trim_end_matches(',').trim().trim_matches('"');
            if !value.is_empty() {
                return value.to_string();
            }
        }
    }
    String::new()
}

fn main() {
    let pkg = Path::new("../../office/package.json");
    println!("cargo:rerun-if-changed={}", pkg.display());
    let raw = fs::read_to_string(pkg).expect("office/package.json مش موجود");
    let version = read_field(&raw, "version");
    assert!(!version.is_empty(), "مفيش version في office/package.json");
    // Cargo لازم يكون فيه رقم، وبيتسجل في خصائص ملف exe. بنرفض البناء لو
    // اختلف عن المصدر بدل ما رقمين يعيشوا جنب بعض.
    let cargo = fs::read_to_string("Cargo.toml").unwrap_or_default();
    let cargo_version = cargo
        .lines()
        .find_map(|l| l.trim().strip_prefix("version = "))
        .map(|v| v.trim().trim_matches('"').to_string())
        .unwrap_or_default();
    assert_eq!(
        cargo_version, version,
        "رقم Cargo.toml ({}) مش زي office/package.json ({}) — عدّل الاتنين مع بعض",
        cargo_version, version
    );
    println!("cargo:rustc-env=LEGALAI_APP_VERSION={}", version);
    // اللي بيتعرض للمستخدم مكتوب في نفس الملف (displayVersion)، وبنرفض
    // البناء لو مش «M-» + الرقم الرقمي — فالرقمين ما يبعدوش عن بعض.
    let display = read_field(&raw, "displayVersion");
    assert!(!display.is_empty(), "مفيش displayVersion في office/package.json");
    assert_eq!(
        display,
        format!("M-{}", version),
        "displayVersion ({}) مش «M-» + الرقم الرقمي ({})",
        display, version
    );
    println!("cargo:rustc-env=LEGALAI_DISPLAY_VERSION={}", display);
    tauri_build::build()
}
