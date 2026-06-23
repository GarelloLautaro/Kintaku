# Kintaku — Plan de Acción

> Conversor PDF→EPUB con IA. App de escritorio nativa con Tauri 2 + Vite + Python sidecar.

---

## Estado actual (2026-06-04)

### ✅ Completado

**Fase 1 — Proyecto base Tauri**
- Tauri 2 + Vite 6, módulos JS separados, guardado automático en disco
- Acceso directo en Escritorio (`kintaku-dev.bat` + `Kintaku.lnk`)
- Ventana sin decoraciones, drag region, botones de control

**Fase 2 — API key segura**
- Comando Rust `call_claude` — proxy a Anthropic, key nunca expuesta al frontend
- `save_api_key` / `get_api_key_status` — config en `%APPDATA%/com.kintaku.app/config.json`
- Modal ⚙ para ingresar/cambiar API key

**Fase 3 — Sidecar Python con PyMuPDF**
- `src-tauri/resources/kintaku-pdf.py` con PyMuPDF 1.27 (Python 3.12)
- Modos: `text`, `ocr-images`, `easyocr`, `easyocr-rich`
- `extract_pdf_sidecar` en Rust — prueba python/python3/py, UTF-8 forzado
- Strip de warnings MuPDF en stdout (busca primer `{` antes de parsear JSON)

**Fase 4 — UX nativa**
- Notificaciones, portada EPUB, drag & drop nativo, carpeta de salida, Send to Kindle
- Modal ⚙ ampliado: API Key + Carpeta + Kindle SMTP

**Extras**
- Doble botón: ⚡ Sin IA / ✨ Con IA
- Visor EPUB integrado con navegación por capítulos
- Metadatos editables (Título, Autor)
- Corrección de EPUBs existentes (importar `.epub` → corregir → reempaquetar)

**Fase 5 — ⏳ Pendiente**
- `npm run tauri build` → instalador `.exe`

---

## Flujos de conversión

### Sin IA — PDF normal (texto + imágenes embebidas)
1. Python `text` mode → extrae texto + imágenes embebidas por página (`rich_pages`)
2. Filtro de tamaño: descarta imágenes > 50% del área de página (son scans de página)
3. `buildRichChapters` → capítulos con texto + imágenes inline
4. `buildTextEPUB` → EPUB con imágenes incluidas en manifest

### Sin IA — PDF escaneado
1. Detecta escaneado → Python `easyocr-rich` mode
2. EasyOCR por página → solo texto (imágenes no extraíbles de scans)
3. Python escribe progreso a `kintaku_easyocr_progress.json` en temp
4. JS hace polling cada 1.5s → log "OCR pág. X/Y"
5. Fallback si EasyOCR no instalado → Claude Vision (texto solo)

### Con IA — PDF normal
1. `extractPlainText` → texto plano
2. `improveWithAI` en chunks de 12.000 chars → capítulos estructurados

### Con IA — PDF escaneado
1. Detecta escaneado → `extractRichWithVision`
2. Python `ocr-images` → renderiza páginas como JPEG (150 DPI)
3. Claude Vision (`call_claude_vision_file`) → transcribe texto por página
4. Capítulos por página, texto limpio

### Con IA / Sin IA — EPUB
- Con IA: extrae → `correctWithAI` chunk por chunk → reempaqueta con portada original
- Sin IA: extrae → reempaqueta

---

## Arquitectura técnica

### Guardar EPUB
- JS escribe blob a temp dir (FS plugin, evita IPC de bytes grandes)
- Rust `save_epub_from_temp` mueve de temp a carpeta de salida
- `safe_epub_name()` garantiza extensión `.epub` y sanitiza chars inválidos de Windows

### Chunking sin límite
- `splitIntoChunks` corta en ~12.000 chars en límites de párrafo
- `correctWithAI` y `improveWithAI` procesan todos los chunks
- `max_tokens: 8192` en llamadas Rust a Claude

### Rust commands
`call_claude`, `call_claude_vision_file`, `save_epub`, `save_epub_from_temp`,
`extract_pdf_sidecar`, `copy_to_temp`, `send_to_kindle`, `delete_file`,
`get_api_key_status`, `save_api_key`, `save_full_config`, `get_config`,
`set_output_dir`, `close_splashscreen`

### Python modes (kintaku-pdf.py)
- `text` — texto + detección de escaneado + rich_pages si hay imágenes embebidas
- `ocr-images` — renderiza páginas como JPEG a 150 DPI
- `easyocr` — OCR completo (texto concatenado)
- `easyocr-rich` — OCR por página + progreso a archivo temp

### Capabilities FS (default.json)
`allow-write-file`, `allow-read-file`, `allow-mkdir`, `allow-remove`,
`allow-temp-read-recursive`, `scope-document-recursive`, `scope-temp-recursive`

---

## Entorno de desarrollo

- Python 3.12 en `%LOCALAPPDATA%\Programs\Python\Python312\`
- PyMuPDF 1.27, EasyOCR 1.7.2 (modelos es+en descargados, CPU)
- `CARGO_HTTP_CHECK_REVOKE=false` para SSL Windows en Cargo
- Carpeta de salida configurada: `D:\kintaku-libros`
- Config: `%APPDATA%\com.kintaku.app\config.json`

---

## Reglas de desarrollo

1. Todo cambio se aplica a AMBAS rutas: `convertText` y `convertTextBasic`
2. Siempre `PYTHONIOENCODING=utf-8` al llamar Python desde Rust
3. No introducir marcadores visibles en el EPUB (strip `[PAGE N]`)
4. Imágenes en PDFs escaneados: NO se extraen (técnicamente inviable sin CV especializado)
5. Imágenes en PDFs digitales: se extraen con filtro de tamaño (> 50% página = scan, se descarta)
