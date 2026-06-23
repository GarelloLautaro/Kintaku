use std::fs;
use serde::{Deserialize, Serialize};
use tauri::Manager;
use base64::{Engine as _, engine::general_purpose};

#[derive(Serialize, Deserialize, Default, Clone)]
struct Config {
    #[serde(default)]
    api_key: String,
    #[serde(default)]
    gemini_key: String,
    #[serde(default)]
    output_dir: Option<String>,
    #[serde(default)]
    kindle_email: Option<String>,
    #[serde(default)]
    smtp_email: Option<String>,
    #[serde(default)]
    smtp_password: Option<String>,
}

fn config_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_data_dir().ok().map(|p| p.join("config.json"))
}

fn load_config(app: &tauri::AppHandle) -> Config {
    config_path(app)
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_config_to_disk(app: &tauri::AppHandle, config: &Config) -> Result<(), String> {
    let path = config_path(app).ok_or("No app data dir")?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, serde_json::to_string(config).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize)]
struct ApiMessage {
    role: String,
    content: String,
}

#[derive(Serialize, Deserialize)]
struct ApiRequest {
    model: String,
    max_tokens: u32,
    messages: Vec<ApiMessage>,
}

// ── API Claude ─────────────────────────────────────────────────────────────

#[tauri::command]
async fn call_claude(app: tauri::AppHandle, prompt: String) -> Result<String, String> {
    let config = load_config(&app);
    let api_key = if let Ok(k) = std::env::var("ANTHROPIC_API_KEY") {
        if !k.is_empty() { k } else { config.api_key }
    } else {
        config.api_key
    };
    if api_key.is_empty() {
        return Err("API key no configurada".to_string());
    }

    let client = reqwest::Client::new();
    let body = ApiRequest {
        model: "claude-sonnet-4-20250514".to_string(),
        max_tokens: 8192,
        messages: vec![ApiMessage { role: "user".to_string(), content: prompt }],
    };

    let resp = client
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", &api_key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        return Err(format!("API error: {}", resp.status()));
    }

    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(data["content"][0]["text"].as_str().unwrap_or("[]").to_string())
}

#[tauri::command]
async fn call_gemini(app: tauri::AppHandle, prompt: String) -> Result<String, String> {
    let config = load_config(&app);
    let api_key = config.gemini_key;
    if api_key.is_empty() {
        return Err("Gemini key no configurada".to_string());
    }

    let client = reqwest::Client::new();
    let body = serde_json::json!({
        "contents": [{ "parts": [{ "text": prompt }] }],
        "generationConfig": { "maxOutputTokens": 8192 }
    });

    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={}",
        api_key
    );

    let resp = client
        .post(&url)
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(format!("Gemini API error {}: {}", status, text));
    }

    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(data["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .unwrap_or("[]")
        .to_string())
}

#[tauri::command]
async fn get_api_key_status(app: tauri::AppHandle) -> bool {
    let config = load_config(&app);
    !config.api_key.is_empty()
        || std::env::var("ANTHROPIC_API_KEY").map(|k| !k.is_empty()).unwrap_or(false)
}

#[tauri::command]
async fn save_api_key(app: tauri::AppHandle, key: String) -> Result<(), String> {
    let mut config = load_config(&app);
    config.api_key = key;
    save_config_to_disk(&app, &config)
}

// ── Config general ──────────────────────────────────────────────────────────

#[tauri::command]
async fn save_full_config(
    app: tauri::AppHandle,
    api_key: String,
    gemini_key: Option<String>,
    kindle_email: Option<String>,
    smtp_email: Option<String>,
    smtp_password: Option<String>,
) -> Result<(), String> {
    let mut config = load_config(&app);
    if !api_key.is_empty() {
        config.api_key = api_key;
    }
    if let Some(gk) = gemini_key {
        if !gk.is_empty() {
            config.gemini_key = gk;
        }
    }
    config.kindle_email = kindle_email.filter(|s| !s.is_empty());
    config.smtp_email = smtp_email.filter(|s| !s.is_empty());
    if let Some(pw) = smtp_password {
        if !pw.is_empty() {
            config.smtp_password = Some(pw);
        }
    }
    save_config_to_disk(&app, &config)
}

#[tauri::command]
async fn get_config(app: tauri::AppHandle) -> serde_json::Value {
    let c = load_config(&app);
    serde_json::json!({
        "output_dir": c.output_dir,
        "kindle_email": c.kindle_email,
        "smtp_email": c.smtp_email,
        "has_smtp_password": c.smtp_password.is_some(),
        "has_gemini_key": !c.gemini_key.is_empty(),
    })
}

#[tauri::command]
async fn set_output_dir(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let mut config = load_config(&app);
    config.output_dir = if path.is_empty() { None } else { Some(path) };
    save_config_to_disk(&app, &config)
}

// ── Guardar EPUB ────────────────────────────────────────────────────────────

fn resolve_output_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    let config = load_config(app);
    let dir = if let Some(d) = config.output_dir {
        std::path::PathBuf::from(d)
    } else {
        app.path().document_dir().map_err(|e| e.to_string())?.join("Kintaku")
    };
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn safe_epub_name(filename: &str) -> String {
    let name = if filename.to_lowercase().ends_with(".epub") {
        filename.to_string()
    } else {
        format!("{}.epub", filename)
    };
    // Quitar caracteres inválidos en Windows
    name.chars().map(|c| match c {
        '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
        c => c,
    }).collect()
}

#[tauri::command]
async fn save_epub_from_temp(app: tauri::AppHandle, temp_name: String, filename: String) -> Result<String, String> {
    let temp_dir = app.path().temp_dir().map_err(|e| e.to_string())?;
    let src = temp_dir.join(&temp_name);
    let output_dir = resolve_output_dir(&app)?;
    let dest = output_dir.join(safe_epub_name(&filename));
    fs::copy(&src, &dest).map_err(|e| format!("No se pudo guardar: {}", e))?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
async fn save_epub(app: tauri::AppHandle, filename: String, bytes: Vec<u8>) -> Result<String, String> {
    let output_dir = resolve_output_dir(&app)?;
    let file_path = output_dir.join(safe_epub_name(&filename));
    fs::write(&file_path, &bytes).map_err(|e| e.to_string())?;
    Ok(file_path.to_string_lossy().to_string())
}

// ── Ventana ─────────────────────────────────────────────────────────────────

#[tauri::command]
async fn close_splashscreen(app: tauri::AppHandle) {
    if let Some(splash) = app.get_webview_window("splashscreen") {
        let _ = splash.close();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.set_focus();
    }
}

// ── Sidecar PyMuPDF ─────────────────────────────────────────────────────────

fn find_python_script() -> Result<std::path::PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_dir = exe.parent().ok_or_else(|| "No exe dir".to_string())?;

    let candidates = [
        exe_dir.join("kintaku-pdf.py"),
        exe_dir.join("resources").join("kintaku-pdf.py"),
    ];
    for path in &candidates {
        if path.exists() {
            return Ok(path.clone());
        }
    }

    let mut dir = exe_dir.to_path_buf();
    for _ in 0..8 {
        let p1 = dir.join("resources").join("kintaku-pdf.py");
        if p1.exists() { return Ok(p1); }
        let p2 = dir.join("src-tauri").join("resources").join("kintaku-pdf.py");
        if p2.exists() { return Ok(p2); }
        if !dir.pop() { break; }
    }

    Err("kintaku-pdf.py no encontrado".to_string())
}

#[tauri::command]
async fn extract_pdf_sidecar(
    app: tauri::AppHandle,
    filename: String,
    mode: String,
) -> Result<String, String> {
    let temp_dir = app.path().temp_dir().map_err(|e| e.to_string())?;
    let pdf_path = temp_dir.join(&filename);

    if !pdf_path.exists() {
        return Err(format!("Archivo temporal no encontrado: {}", pdf_path.display()));
    }

    let script = find_python_script()?;
    let python_cmds = ["python", "python3", "py"];
    let mut output = None;
    let mut last_err = String::new();

    for cmd in &python_cmds {
        let mut command = std::process::Command::new(cmd);
        command.arg(&script).arg(&pdf_path).arg(&mode);
        if mode == "ocr-images" {
            command.arg(&temp_dir);
        }
        if mode == "easyocr-rich" {
            command.arg(temp_dir.join("kintaku_easyocr_progress.json"));
        }
        match command
            .env("PYTHONIOENCODING", "utf-8")
            .env("PYTHONUTF8", "1")
            .output()
        {
            Ok(o) => { output = Some(o); break; }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                last_err = format!("{} no encontrado", cmd);
            }
            Err(e) => { last_err = e.to_string(); }
        }
    }

    let output = output.ok_or_else(|| {
        format!("Python no está instalado o no está en el PATH ({})", last_err)
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Error PyMuPDF: {}", stderr));
    }

    // MuPDF puede imprimir warnings en stdout antes del JSON — buscar primer { o [
    let raw = String::from_utf8_lossy(&output.stdout);
    let json_start = raw.find(|c: char| c == '{' || c == '[').unwrap_or(0);
    Ok(raw[json_start..].to_string())
}

// ── Drag & drop nativo ──────────────────────────────────────────────────────

#[tauri::command]
async fn copy_to_temp(app: tauri::AppHandle, source_path: String) -> Result<String, String> {
    let source = std::path::Path::new(&source_path);
    let ext = source.extension().and_then(|e| e.to_str()).unwrap_or("tmp");
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let filename = format!("kintaku_drop_{}.{}", ts, ext);
    let temp_dir = app.path().temp_dir().map_err(|e| e.to_string())?;
    let dest = temp_dir.join(&filename);
    fs::copy(&source_path, &dest).map_err(|e| format!("No se pudo copiar '{}': {}", source_path, e))?;
    Ok(filename)
}

// ── Send to Kindle ──────────────────────────────────────────────────────────

fn find_kindle_app() -> Option<String> {
    let candidates = [
        r"C:\Program Files\Amazon\Send to Kindle\SendToKindle.exe",
        r"C:\Program Files (x86)\Amazon\Send to Kindle\SendToKindle.exe",
    ];
    for path in &candidates {
        if std::path::Path::new(path).exists() {
            return Some(path.to_string());
        }
    }
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let path = format!(r"{}\Amazon\Send to Kindle\SendToKindle.exe", local);
        if std::path::Path::new(&path).exists() {
            return Some(path);
        }
    }
    None
}

fn send_via_smtp(epub_path: &str, kindle_email: &str, smtp_email: &str, smtp_password: &str) -> Result<(), String> {
    use lettre::{
        Message, SmtpTransport, Transport,
        message::{header::ContentType, Attachment, MultiPart, SinglePart},
        transport::smtp::authentication::Credentials,
    };

    let epub_filename = std::path::Path::new(epub_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("book.epub")
        .to_string();

    let epub_bytes = fs::read(epub_path).map_err(|e| e.to_string())?;
    let content_type = ContentType::parse("application/epub+zip").map_err(|e| e.to_string())?;

    let email = Message::builder()
        .from(smtp_email.parse().map_err(|e: lettre::address::AddressError| e.to_string())?)
        .to(kindle_email.parse().map_err(|e: lettre::address::AddressError| e.to_string())?)
        .subject("convert")
        .multipart(
            MultiPart::mixed()
                .singlepart(
                    SinglePart::builder()
                        .header(ContentType::TEXT_PLAIN)
                        .body("Enviado desde Kintaku".to_string()),
                )
                .singlepart(
                    Attachment::new(epub_filename).body(epub_bytes, content_type),
                ),
        )
        .map_err(|e| e.to_string())?;

    let creds = Credentials::new(smtp_email.to_string(), smtp_password.to_string());
    let domain = smtp_email.split('@').nth(1).unwrap_or("gmail.com");
    let smtp_server = match domain {
        "gmail.com" | "googlemail.com" => "smtp.gmail.com",
        "outlook.com" | "hotmail.com" | "live.com" => "smtp-mail.outlook.com",
        "yahoo.com" => "smtp.mail.yahoo.com",
        _ => "smtp.gmail.com",
    };

    let mailer = SmtpTransport::starttls_relay(smtp_server)
        .map_err(|e| e.to_string())?
        .credentials(creds)
        .build();

    mailer.send(&email).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn send_to_kindle(app: tauri::AppHandle, epub_path: String) -> Result<String, String> {
    if let Some(app_path) = find_kindle_app() {
        std::process::Command::new(&app_path)
            .arg(&epub_path)
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok("app".to_string());
    }

    let config = load_config(&app);
    let kindle_email = config.kindle_email.ok_or(
        "Email de Kindle no configurado. Abrí ⚙ Configuración y completá la sección Kindle."
    )?;
    let smtp_email = config.smtp_email.ok_or("Email remitente no configurado")?;
    let smtp_password = config.smtp_password.ok_or("Contraseña de app no configurada")?;

    tauri::async_runtime::spawn_blocking(move || {
        send_via_smtp(&epub_path, &kindle_email, &smtp_email, &smtp_password)
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok("email".to_string())
}

// ── OCR con Claude Vision ────────────────────────────────────────────────────

#[tauri::command]
async fn call_claude_vision_file(
    app: tauri::AppHandle,
    image_path: String,
    page_num: u32,
) -> Result<String, String> {
    let config = load_config(&app);
    let api_key = if let Ok(k) = std::env::var("ANTHROPIC_API_KEY") {
        if !k.is_empty() { k } else { config.api_key }
    } else {
        config.api_key
    };
    if api_key.is_empty() {
        return Err("API key no configurada".to_string());
    }

    let img_bytes = fs::read(&image_path)
        .map_err(|e| format!("No se pudo leer imagen: {}", e))?;
    let img_b64 = general_purpose::STANDARD.encode(&img_bytes);

    let prompt = format!(
        "Página {} de un libro escaneado. \
        Transcribí el texto exactamente como aparece, preservando párrafos y saltos de línea. \
        Solo el texto transcripto, sin comentarios ni explicaciones adicionales.",
        page_num
    );

    let client = reqwest::Client::new();
    let body = serde_json::json!({
        "model": "claude-haiku-4-5-20251001",
        "max_tokens": 8192,
        "messages": [{
            "role": "user",
            "content": [
                {
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": "image/jpeg",
                        "data": img_b64
                    }
                },
                {
                    "type": "text",
                    "text": prompt
                }
            ]
        }]
    });

    let resp = client
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", &api_key)
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !resp.status().is_success() {
        let status = resp.status();
        let err_body = resp.text().await.unwrap_or_default();
        return Err(format!("API error {}: {}", status, err_body));
    }

    let data: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(data["content"][0]["text"].as_str().unwrap_or("").to_string())
}

#[tauri::command]
async fn delete_file(path: String) -> Result<(), String> {
    fs::remove_file(&path).map_err(|e| e.to_string())
}

// ── Bootstrap ───────────────────────────────────────────────────────────────

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            call_claude,
            call_gemini,
            get_api_key_status,
            save_api_key,
            save_full_config,
            get_config,
            set_output_dir,
            save_epub,
            save_epub_from_temp,
            close_splashscreen,
            extract_pdf_sidecar,
            copy_to_temp,
            send_to_kindle,
            call_claude_vision_file,
            delete_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
