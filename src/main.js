import { extractTextFromPDF, extractTextWithSidecar, extractTextWithVisionOCR, extractTextWithEasyOCR, extractRichWithVision, renderPDFPagesAsImages } from './pdf-extractor.js';
import { buildTextEPUB, buildComicEPUB } from './epub-builder.js';
import { improveWithAI, correctWithAI } from './api.js';
import { openViewer, initViewer } from './epub-viewer.js';
import { extractFromTXT, extractFromMD, extractPlainTextFromMD, extractFromDOCX, extractFromCBZ, extractFromEPUB } from './format-extractor.js';

const ACCEPTED_EXTS = ['pdf', 'docx', 'txt', 'md', 'cbz', 'epub'];
const FILE_ICONS    = { pdf: '📄', docx: '📝', txt: '📃', md: '📋', cbz: '🎨', epub: '📖' };

function getExt(file) {
  return file.name.split('.').pop().toLowerCase();
}

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

let lastEpubBlob = null;
let lastSavedPath = null;
let coverImageFile = null;
let coverImageBytes = null;
let coverMimeType = 'image/jpeg';

initViewer();

// ── Configuración / Modal ────────────────────────────────────────────────────

const modalOverlay   = document.getElementById('modal-overlay');
const apiKeyInput    = document.getElementById('api-key-input');
const modalStatus    = document.getElementById('modal-status');
const settingsBtn    = document.getElementById('settings-btn');
const geminiKeyInput = document.getElementById('gemini-key-input');
const kindleEmailIn  = document.getElementById('kindle-email-input');
const smtpEmailIn    = document.getElementById('smtp-email-input');
const smtpPassIn     = document.getElementById('smtp-pass-input');
const outputDisplay  = document.getElementById('output-dir-display');

function setModalStatus(msg, type = '') {
  modalStatus.textContent = msg;
  modalStatus.className = 'modal-status' + (type ? ' ' + type : '');
}

async function openModal() {
  modalOverlay.classList.add('visible');
  apiKeyInput.value = '';
  setModalStatus('');
  if (isTauri) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const cfg = await invoke('get_config');
      outputDisplay.textContent = cfg.output_dir ? `📁 ${cfg.output_dir}` : '📁 Documentos/Kintaku';
      if (cfg.has_gemini_key) geminiKeyInput.placeholder = '••••••••••••••••';
      if (cfg.kindle_email) kindleEmailIn.value = cfg.kindle_email;
      if (cfg.smtp_email)   smtpEmailIn.value = cfg.smtp_email;
      if (cfg.has_smtp_password) smtpPassIn.placeholder = '••••••••••••••••';
    } catch {}
  }
  apiKeyInput.focus();
}

function closeModal() { modalOverlay.classList.remove('visible'); }

settingsBtn.addEventListener('click', openModal);
document.getElementById('modal-cancel').addEventListener('click', closeModal);
modalOverlay.addEventListener('click', e => { if (e.target === modalOverlay) closeModal(); });

document.getElementById('modal-save').addEventListener('click', async () => {
  if (!isTauri) {
    setModalStatus('Solo disponible en la app de escritorio', 'err');
    return;
  }
  const key = apiKeyInput.value.trim();
  if (key && !key.startsWith('sk-ant-')) {
    setModalStatus('La key debe empezar con sk-ant-', 'err');
    return;
  }
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('save_full_config', {
      apiKey: key,
      geminiKey: geminiKeyInput.value.trim() || null,
      kindleEmail: kindleEmailIn.value.trim() || null,
      smtpEmail: smtpEmailIn.value.trim() || null,
      smtpPassword: smtpPassIn.value || null,
    });
    setModalStatus('✓ Guardado correctamente', 'ok');
    setTimeout(closeModal, 1000);
  } catch (err) {
    setModalStatus('Error: ' + err, 'err');
  }
});

// Cambiar carpeta de salida
document.getElementById('change-dir-btn').addEventListener('click', async () => {
  if (!isTauri) return;
  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const folder = await open({ directory: true, title: 'Elegí la carpeta de salida' });
    if (!folder) return;
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_output_dir', { path: folder });
    outputDisplay.textContent = `📁 ${folder}`;
    setModalStatus('✓ Carpeta actualizada', 'ok');
  } catch (err) {
    setModalStatus('Error: ' + err, 'err');
  }
});

// ── Portada ──────────────────────────────────────────────────────────────────

const coverDrop    = document.getElementById('cover-drop');
const coverInput   = document.getElementById('cover-input');
const coverPreview = document.getElementById('cover-preview');
const coverImg     = document.getElementById('cover-img');

coverDrop.addEventListener('click', () => coverInput.click());
coverDrop.addEventListener('dragover', e => { e.preventDefault(); coverDrop.classList.add('drag-over'); });
coverDrop.addEventListener('dragleave', () => coverDrop.classList.remove('drag-over'));
coverDrop.addEventListener('drop', e => {
  e.preventDefault();
  coverDrop.classList.remove('drag-over');
  const file = [...e.dataTransfer.files].find(f => f.type.startsWith('image/'));
  if (file) setCoverImage(file);
});
coverInput.addEventListener('change', () => {
  if (coverInput.files[0]) setCoverImage(coverInput.files[0]);
});
document.getElementById('cover-remove').addEventListener('click', clearCoverImage);

async function setCoverImage(file) {
  coverImageFile = file;
  coverMimeType = file.type || 'image/jpeg';
  const buf = await file.arrayBuffer();
  coverImageBytes = buf;
  coverImg.src = URL.createObjectURL(file);
  coverDrop.style.display = 'none';
  coverPreview.style.display = 'flex';
}

function clearCoverImage() {
  coverImageFile = null;
  coverImageBytes = null;
  if (coverImg.src) URL.revokeObjectURL(coverImg.src);
  coverImg.src = '';
  coverDrop.style.display = 'flex';
  coverPreview.style.display = 'none';
  coverInput.value = '';
}

// ── Chequeo inicial Tauri ───────────────────────────────────────────────────

if (isTauri) {
  (async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();

    document.getElementById('close-btn').addEventListener('click', () => win.close());
    document.getElementById('drag-btn').addEventListener('mousedown', () => win.startDragging());

    const hasKey = await invoke('get_api_key_status');
    if (!hasKey) openModal();

    await invoke('close_splashscreen');

    // Mostrar botón Kindle siempre en Tauri
    document.getElementById('kindle-btn').style.display = 'inline-block';

    // Drag & drop nativo desde el Explorador de Windows
    const { readFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
    win.listen('tauri://drag-drop', async (event) => {
      const payload = event.payload;
      if (payload.type === 'drop') {
        dropZone.classList.remove('drag-over');
        const newFiles = [];
        for (const path of (payload.paths || [])) {
          const ext = path.split('.').pop().toLowerCase();
          if (!ACCEPTED_EXTS.includes(ext)) continue;
          try {
            const tempName = await invoke('copy_to_temp', { sourcePath: path });
            const bytes = await readFile(tempName, { baseDir: BaseDirectory.Temp });
            const filename = path.replace(/\\/g, '/').split('/').pop();
            newFiles.push(new File([bytes], filename));
          } catch (e) {
            console.warn('No se pudo leer:', path, e);
          }
        }
        if (newFiles.length > 0) addFiles(newFiles);
      } else if (payload.type === 'enter' || payload.type === 'over') {
        dropZone.classList.add('drag-over');
      } else if (payload.type === 'leave') {
        dropZone.classList.remove('drag-over');
      }
    });
  })();
}

// ── Archivos ─────────────────────────────────────────────────────────────────

let files = [];
let currentMode = 'text';

const dropZone    = document.getElementById('drop-zone');
const fileInput   = document.getElementById('file-input');
const fileList    = document.getElementById('file-list');
const convertArea = document.getElementById('convert-area');
const logEl       = document.getElementById('log');
const progressBar = document.getElementById('progress-bar');
const progressFill= document.getElementById('progress-fill');
const downloadArea= document.getElementById('download-area');
const downloadBtn = document.getElementById('download-btn');
const downloadSub = document.getElementById('download-sub');
const metaTitle   = document.getElementById('meta-title');
const metaAuthor  = document.getElementById('meta-author');
const kindleBtn   = document.getElementById('kindle-btn');
const kindleStatus= document.getElementById('kindle-status');

function getMeta(fallbackTitle) {
  return {
    title: metaTitle.value.trim() || fallbackTitle,
    author: metaAuthor.value.trim(),
  };
}

document.querySelectorAll('input[name="mode"]').forEach(radio => {
  radio.addEventListener('change', e => {
    currentMode = e.target.value;
    document.getElementById('mode-text-card').classList.toggle('selected', currentMode === 'text');
    document.getElementById('mode-comic-card').classList.toggle('selected', currentMode === 'comic');
    renderConvertArea();
  });
});
document.querySelectorAll('.option-card').forEach(card => {
  card.addEventListener('click', () => {
    const radio = card.querySelector('input[type="radio"]');
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
  });
});

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  addFiles([...e.dataTransfer.files]);
});
fileInput.addEventListener('change', () => addFiles([...fileInput.files]));

function addFiles(newFiles) {
  const wasEmpty = files.length === 0;
  newFiles
    .filter(f => ACCEPTED_EXTS.includes(getExt(f)))
    .forEach(f => { if (!files.find(x => x.name === f.name)) files.push(f); });
  if (wasEmpty && files.length > 0 && !metaTitle.value.trim()) {
    const ext = getExt(files[0]);
    metaTitle.value = files[0].name.replace(new RegExp(`\\.${ext}$`, 'i'), '');
  }
  renderFileList();
}

function renderFileList() {
  fileList.innerHTML = '';
  files.forEach((f, i) => {
    const div = document.createElement('div');
    div.className = 'file-item';
    div.innerHTML = `
      <span class="file-icon">${FILE_ICONS[getExt(f)] ?? '📄'}</span>
      <span class="file-name">${f.name}</span>
      <span class="file-size">${(f.size / 1024 / 1024).toFixed(1)} MB</span>
      <button class="file-remove" data-i="${i}">✕</button>
    `;
    fileList.appendChild(div);
  });
  fileList.querySelectorAll('.file-remove').forEach(btn => {
    btn.addEventListener('click', () => { files.splice(+btn.dataset.i, 1); renderFileList(); });
  });
  renderConvertArea();
}

function renderConvertArea() {
  const hasFiles = files.length > 0;
  const label = hasFiles
    ? `Convertir ${files.length} archivo${files.length > 1 ? 's' : ''} a EPUB`
    : 'Seleccioná un archivo para convertir';

  if (currentMode === 'text' && hasFiles) {
    convertArea.innerHTML = `
      <button class="convert-btn-plain" id="convert-btn-plain">⚡ Sin IA</button>
      <button class="convert-btn" id="convert-btn">✨ Con IA · ${label}</button>
    `;
    document.getElementById('convert-btn').addEventListener('click', startConvert(true));
    document.getElementById('convert-btn-plain').addEventListener('click', startConvert(false));
  } else {
    convertArea.innerHTML = `
      <button class="convert-btn convert-btn--full" id="convert-btn" ${hasFiles ? '' : 'disabled'}>
        ${label}
      </button>
    `;
    document.getElementById('convert-btn').addEventListener('click', startConvert(currentMode !== 'comic' || false));
  }
}

// ── Log y progreso ────────────────────────────────────────────────────────────

function log(msg, type = 'info') {
  logEl.classList.add('visible');
  const span = document.createElement('span');
  span.className = `log-line ${type}`;
  span.textContent = `${new Date().toLocaleTimeString()} › ${msg}`;
  logEl.appendChild(span);
  logEl.scrollTop = logEl.scrollHeight;
}

function setProgress(pct) {
  progressBar.classList.add('visible');
  progressFill.style.width = pct + '%';
}

// ── Guardar EPUB ──────────────────────────────────────────────────────────────

async function saveEpub(blob, filename) {
  const safeName = filename.endsWith('.epub') ? filename : filename + '.epub';

  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    const { writeFile, remove, BaseDirectory } = await import('@tauri-apps/plugin-fs');

    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length === 0) throw new Error('El EPUB generado está vacío');

    // Escribir a temp primero para no pasar bytes gigantes por IPC JSON
    const tempName = `kintaku_epub_${Date.now()}.epub`;
    await writeFile(tempName, bytes, { baseDir: BaseDirectory.Temp });

    const savedPath = await invoke('save_epub_from_temp', { tempName, filename: safeName });
    remove(tempName, { baseDir: BaseDirectory.Temp }).catch(() => {});
    return savedPath;
  }

  // Fallback navegador
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.click();
  URL.revokeObjectURL(url);
  return null;
}

// ── Notificación ──────────────────────────────────────────────────────────────

async function notifyDone(filename) {
  if (!isTauri) return;
  try {
    const { sendNotification } = await import('@tauri-apps/plugin-notification');
    sendNotification({ title: 'Kintaku', body: `¡${filename} guardado exitosamente!` });
  } catch {}
}

// ── Conversión ────────────────────────────────────────────────────────────────

function startConvert(useAI) {
  return async () => {
    if (files.length === 0) return;
    convertArea.querySelectorAll('button').forEach(b => { b.disabled = true; });
    const aiBtn = document.getElementById('convert-btn');
    if (aiBtn) aiBtn.innerHTML = '<span class="spinner"></span>Convirtiendo...';
    downloadArea.classList.remove('visible');
    kindleStatus.textContent = '';
    logEl.innerHTML = '';
    setProgress(0);
    lastSavedPath = null;

    try {
      if (currentMode === 'comic') {
        await convertComics();
      } else if (useAI) {
        await convertText();
      } else {
        await convertTextBasic();
      }
    } catch (err) {
      log('Error: ' + (err?.message || String(err)), 'err');
    }

    renderConvertArea();
  };
}

async function extractPlainText(file) {
  const ext = getExt(file);
  if (ext === 'pdf') {
    if (!isTauri) return extractTextFromPDF(file);
    const result = await extractTextWithSidecar(file);
    if (result.scanned) {
      log(`PDF escaneado detectado (${result.pages} págs.) — OCR con Claude Vision...`, 'ai');
      try {
        return await extractTextWithVisionOCR(result._tempName, result.pages, (page, total) => {
          log(`OCR pág. ${page}/${total}...`, 'ai');
          setProgress(5 + Math.round((page / total) * 35));
        });
      } finally {
        result.cleanup();
      }
    }
    result.cleanup();
    return result.content;
  }
  if (ext === 'txt')  return file.text();
  if (ext === 'md')   return extractPlainTextFromMD(file);
  if (ext === 'docx') {
    const { default: mammoth } = await import('mammoth');
    const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return result.value;
  }
  return null;
}

async function buildRichChapters(richPages, filename) {
  const { readFile } = await import('@tauri-apps/plugin-fs');
  const baseName = filename.replace(/\.pdf$/i, '');
  const chapters = [];

  for (const page of richPages) {
    const images = [];
    for (const imgPath of (page.image_paths || [])) {
      try {
        const bytes = await readFile(imgPath);
        const ext = imgPath.split('.').pop().toLowerCase();
        const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
        images.push({ bytes, mime });
      } catch {}
    }

    const content = (page.text || '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (content || images.length) {
      chapters.push({ title: `${baseName} — pág. ${page.number}`, content, images });
    }
  }

  return chapters.length ? chapters : [{ title: baseName, content: '', images: [] }];
}

async function extractChapters(file) {
  const ext = getExt(file);
  if (ext === 'pdf') {
    let raw;
    if (!isTauri) {
      raw = await extractTextFromPDF(file);
    } else {
      const result = await extractTextWithSidecar(file);
      if (result.scanned) {
        log(`PDF escaneado (${result.pages} págs.) — iniciando OCR...`);
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          const { readFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');

          // Polling del progreso mientras Python procesa
          let polling = true;
          let lastPage = 0;
          (async () => {
            while (polling) {
              await new Promise(r => setTimeout(r, 1500));
              if (!polling) break;
              try {
                const bytes = await readFile('kintaku_easyocr_progress.json', { baseDir: BaseDirectory.Temp });
                const d = JSON.parse(new TextDecoder().decode(bytes));
                if (d.page !== lastPage) {
                  lastPage = d.page;
                  log(`OCR pág. ${d.page}/${d.total}...`);
                  setProgress(10 + Math.round((d.page / d.total) * 80));
                }
              } catch {}
            }
          })();

          const resultStr = await invoke('extract_pdf_sidecar', { filename: result._tempName, mode: 'easyocr-rich' });
          polling = false;
          const ocrResult = JSON.parse(resultStr);
          const chapters = await buildRichChapters(ocrResult.pages || [], file.name);
          result.cleanup();
          return chapters;
        } catch (e) {
          // EasyOCR no instalado: fallback a solo texto (comportamiento original)
          if (String(e).includes('easyocr_not_installed')) {
            log('EasyOCR no instalado, usando Claude Vision...', 'warn');
            try {
              const raw = await extractTextWithVisionOCR(result._tempName, result.pages, (page, total) => {
                log(`OCR pág. ${page}/${total}...`, 'ai');
                setProgress(10 + Math.round((page / total) * 80));
              });
              result.cleanup();
              const cleaned = raw.replace(/\[PAGE \d+\]\n?/g, '').replace(/\n{3,}/g, '\n\n').trim();
              return [{ title: file.name.replace(/\.pdf$/i, ''), content: cleaned, images: [] }];
            } catch (e2) {
              result.cleanup();
              throw e2;
            }
          }
          result.cleanup();
          throw e;
        }
      } else {
        // PDF con texto — puede tener imágenes embebidas
        if (result.rich_pages) {
          const chapters = await buildRichChapters(result.rich_pages, file.name);
          result.cleanup();
          return chapters;
        }
        raw = result.content;
        result.cleanup();
      }
    }
    const cleaned = raw
      .replace(/\[PAGE \d+\]\n?/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return [{ title: file.name.replace(/\.pdf$/i, ''), content: cleaned }];
  }
  if (ext === 'txt')  return extractFromTXT(file);
  if (ext === 'md')   return extractFromMD(file);
  if (ext === 'docx') return extractFromDOCX(file);
  return null;
}

async function convertText() {
  log('Procesando con Claude (Anthropic)...', 'ai');
  const baseName = files[0].name.replace(/\.[^.]+$/, '');
  let { title, author } = getMeta(baseName);
  const allChapters = [];
  let effectiveCoverBytes = coverImageBytes;
  let effectiveCoverMime = coverMimeType;

  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi];
    const ext = getExt(file);
    if (ext === 'cbz') { log(`"${file.name}": CBZ no compatible con modo texto — usá modo Cómic`, 'warn'); continue; }

    if (ext === 'epub') {
      log(`Extrayendo capítulos de "${file.name}"...`);
      setProgress(5 + fi * (40 / files.length));
      const epubData = await extractFromEPUB(file);
      if (!metaTitle.value.trim() && epubData.title) { title = epubData.title; metaTitle.value = epubData.title; }
      if (!metaAuthor.value.trim() && epubData.author) { author = epubData.author; metaAuthor.value = epubData.author; }
      if (!effectiveCoverBytes && epubData.coverBytes) { effectiveCoverBytes = epubData.coverBytes; effectiveCoverMime = epubData.coverMime; }
      log(`${epubData.chapters.length} capítulos extraídos. Corrigiendo con IA...`, 'ai');
      setProgress(40 + fi * (30 / files.length));
      const corrected = await correctWithAI(epubData.chapters, file.name, (cap, totalCaps, chunk, totalChunks) => {
        const chunkInfo = totalChunks > 1 ? ` (fragmento ${chunk}/${totalChunks})` : '';
        log(`Corrigiendo capítulo ${cap}/${totalCaps}${chunkInfo} con Claude...`, 'ai');
        const chapPct = ((cap - 1) + (chunk / totalChunks)) / totalCaps;
        setProgress(40 + Math.round(chapPct * 30));
      });
      log('Corrección completada ✓', 'ok');
      allChapters.push(...corrected);
      setProgress(70 + fi * (20 / files.length));
      continue;
    }

    // PDF escaneado con Con IA → Vision rica (texto + descripción de imágenes)
    if (ext === 'pdf' && isTauri) {
      const sidecar = await extractTextWithSidecar(file);
      if (sidecar.scanned) {
        log(`PDF escaneado — Claude Vision analizará texto e imágenes por página...`, 'ai');
        setProgress(5 + fi * (40 / files.length));
        const chapters = await extractRichWithVision(sidecar._tempName, sidecar.pages, (page, total) => {
          log(`Analizando pág. ${page}/${total}...`, 'ai');
          setProgress(5 + Math.round((page / total) * 85));
        });
        sidecar.cleanup();
        log(`${chapters.length} páginas procesadas ✓`, 'ok');
        allChapters.push(...chapters);
        setProgress(90 + fi * (5 / files.length));
        continue;
      }
      sidecar.cleanup();
    }

    log(`Extrayendo texto de "${file.name}"...`);
    setProgress(5 + fi * (40 / files.length));

    const text = await extractPlainText(file);
    log(`Texto extraído: ${text.length.toLocaleString()} caracteres`, 'ok');
    log('Enviando a IA para mejorar estructura...', 'ai');
    setProgress(40 + fi * (30 / files.length));

    const improved = await improveWithAI(text, file.name, (chunk, total) => {
      const chunkInfo = total > 1 ? ` (fragmento ${chunk}/${total})` : '';
      log(`Procesando con Claude${chunkInfo}...`, 'ai');
      setProgress(40 + Math.round((chunk / total) * 30));
    }, title);
    log('Estructura mejorada por IA ✓', 'ok');
    allChapters.push(...improved);
    setProgress(70 + fi * (20 / files.length));
  }

  if (!allChapters.length) { log('No hay contenido para convertir', 'err'); return; }
  log(`Generando EPUB con ${allChapters.length} capítulo(s)...`);
  const blob = await buildTextEPUB(title, allChapters, author, effectiveCoverBytes, effectiveCoverMime);
  setProgress(100);
  log('¡EPUB generado exitosamente!', 'ok');
  await showDownload(blob, title + '.epub');
}

async function convertTextBasic() {
  const baseName = files[0].name.replace(/\.[^.]+$/, '');
  let { title, author } = getMeta(baseName);
  const allChapters = [];
  let effectiveCoverBytes = coverImageBytes;
  let effectiveCoverMime = coverMimeType;

  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi];
    const ext = getExt(file);
    if (ext === 'cbz') { log(`"${file.name}": CBZ no compatible con modo texto — usá modo Cómic`, 'warn'); continue; }

    if (ext === 'epub') {
      log(`Extrayendo capítulos de "${file.name}"...`);
      setProgress(10 + fi * (80 / files.length));
      const epubData = await extractFromEPUB(file);
      if (!metaTitle.value.trim() && epubData.title) { title = epubData.title; metaTitle.value = epubData.title; }
      if (!metaAuthor.value.trim() && epubData.author) { author = epubData.author; metaAuthor.value = epubData.author; }
      if (!effectiveCoverBytes && epubData.coverBytes) { effectiveCoverBytes = epubData.coverBytes; effectiveCoverMime = epubData.coverMime; }
      log(`${epubData.chapters.length} capítulos extraídos ✓`, 'ok');
      allChapters.push(...epubData.chapters);
      setProgress(10 + (fi + 1) * (80 / files.length));
      continue;
    }

    log(`Procesando "${file.name}"...`);
    setProgress(10 + fi * (80 / files.length));

    const chapters = await extractChapters(file);
    log(`"${file.name}" procesado ✓`, 'ok');
    allChapters.push(...chapters);
    setProgress(10 + (fi + 1) * (80 / files.length));
  }

  if (!allChapters.length) { log('No hay contenido para convertir', 'err'); return; }
  log(`Generando EPUB con ${allChapters.length} sección(es)...`);
  const blob = await buildTextEPUB(title, allChapters, author, effectiveCoverBytes, effectiveCoverMime);
  setProgress(100);
  log('¡EPUB generado exitosamente!', 'ok');
  await showDownload(blob, title + '.epub');
}

async function convertComics() {
  const baseName = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') : 'Comic';
  const { title, author } = getMeta(baseName);
  log('Modo cómic/manga: extrayendo páginas como imágenes...');

  const allPages = [];
  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi];
    const ext = getExt(file);
    if (ext !== 'pdf' && ext !== 'cbz') {
      log(`"${file.name}": formato de texto no compatible con modo Cómic, saltando...`, 'warn');
      continue;
    }
    log(`Procesando "${file.name}"...`);
    if (ext === 'pdf') {
      const { pages, numPages } = await renderPDFPagesAsImages(file);
      log(`${numPages} páginas encontradas`, 'ok');
      allPages.push(...pages);
    } else {
      const pages = await extractFromCBZ(file);
      log(`${pages.length} páginas encontradas`, 'ok');
      allPages.push(...pages);
    }
    setProgress(5 + Math.round(((fi + 1) / files.length) * 75));
    log(`"${file.name}" procesado ✓`, 'ok');
  }

  if (!allPages.length) { log('No hay páginas para convertir', 'err'); return; }
  log(`Generando EPUB con ${allPages.length} páginas...`);
  setProgress(80);
  const blob = await buildComicEPUB(title, allPages, author);
  setProgress(100);
  log(`¡EPUB de cómic generado con ${allPages.length} páginas!`, 'ok');
  await showDownload(blob, title + '.epub');
}

async function showDownload(blob, filename) {
  lastEpubBlob = blob;
  downloadArea.classList.add('visible');

  document.getElementById('preview-btn').onclick = () => openViewer(blob);

  if (isTauri) {
    try {
      const savedPath = await saveEpub(blob, filename);
      lastSavedPath = savedPath;
      downloadSub.textContent = `📁 ${savedPath}`;
      downloadBtn.style.display = 'none';
      await notifyDone(filename);
    } catch (err) {
      log('No se pudo guardar en disco: ' + (err?.message || String(err)), 'warn');
      downloadSub.textContent = 'No se pudo guardar automáticamente';
      downloadBtn.style.display = '';
      downloadBtn.textContent = '⬇ Descargar EPUB';
      downloadBtn.onclick = () => saveEpub(blob, filename);
    }
  } else {
    downloadSub.textContent = 'Tu EPUB está listo';
    downloadBtn.style.display = '';
    downloadBtn.textContent = '⬇ Descargar EPUB';
    downloadBtn.onclick = () => saveEpub(blob, filename);
  }
}

// ── Send to Kindle ────────────────────────────────────────────────────────────

kindleBtn.addEventListener('click', async () => {
  if (!lastSavedPath) {
    kindleStatus.textContent = 'El archivo no fue guardado en disco todavía.';
    kindleStatus.className = 'kindle-status err';
    return;
  }
  kindleBtn.disabled = true;
  kindleStatus.textContent = 'Enviando...';
  kindleStatus.className = 'kindle-status';
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const method = await invoke('send_to_kindle', { epubPath: lastSavedPath });
    if (method === 'app') {
      kindleStatus.textContent = '✓ Abierto en la app Send to Kindle de Amazon';
    } else {
      kindleStatus.textContent = '✓ Enviado por email a tu Kindle';
    }
    kindleStatus.className = 'kindle-status ok';
  } catch (err) {
    kindleStatus.textContent = '✗ ' + err;
    kindleStatus.className = 'kindle-status err';
  } finally {
    kindleBtn.disabled = false;
  }
});
