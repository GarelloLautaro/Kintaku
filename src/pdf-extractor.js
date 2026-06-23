import * as pdfjsLib from 'pdfjs-dist';
import PDFWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = PDFWorkerUrl;

export async function extractTextFromPDF(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = '';
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const pageText = content.items.map(i => i.str).join(' ');
    fullText += `\n\n[PAGE ${p}]\n${pageText}`;
  }
  return fullText.trim();
}

// Devuelve { content, scanned, pages, cleanup }.
// cleanup() elimina el archivo temp — el caller DEBE llamarlo cuando termine.
export async function extractTextWithSidecar(file) {
  const { invoke } = await import('@tauri-apps/api/core');
  const { writeFile, remove, BaseDirectory } = await import('@tauri-apps/plugin-fs');

  const bytes = new Uint8Array(await file.arrayBuffer());
  const tempName = `kintaku_${Date.now()}.pdf`;
  const cleanup = () => remove(tempName, { baseDir: BaseDirectory.Temp }).catch(() => {});

  await writeFile(tempName, bytes, { baseDir: BaseDirectory.Temp });

  try {
    const resultStr = await invoke('extract_pdf_sidecar', { filename: tempName, mode: 'text' });
    const result = JSON.parse(resultStr);
    if (result.error) throw new Error(result.error);
    return {
      content: result.content,
      scanned: result.scanned === true,
      pages: result.pages,
      rich_pages: result.rich_pages || null,
      _tempName: tempName,
      cleanup,
    };
  } catch (e) {
    cleanup();
    throw e;
  }
}

// OCR con Claude Vision. Acepta el _tempName ya escrito para no re-escribir el PDF.
export async function extractTextWithVisionOCR(tempNameOrFile, pages, onProgress) {
  const { invoke } = await import('@tauri-apps/api/core');
  const { writeFile, remove, BaseDirectory } = await import('@tauri-apps/plugin-fs');

  let tempName;
  let ownsTempFile = false;

  if (typeof tempNameOrFile === 'string') {
    tempName = tempNameOrFile;
  } else {
    // recibió un File object: lo escribe al temp
    const bytes = new Uint8Array(await tempNameOrFile.arrayBuffer());
    tempName = `kintaku_${Date.now()}.pdf`;
    await writeFile(tempName, bytes, { baseDir: BaseDirectory.Temp });
    ownsTempFile = true;
  }

  try {
    const resultStr = await invoke('extract_pdf_sidecar', { filename: tempName, mode: 'ocr-images' });
    const result = JSON.parse(resultStr);
    if (result.error) throw new Error(result.error);

    const { paths } = result;
    const pageTexts = [];

    for (let i = 0; i < paths.length; i++) {
      if (onProgress) onProgress(i + 1, paths.length);
      const text = await invoke('call_claude_vision_file', {
        imagePath: paths[i],
        pageNum: i + 1,
      });
      pageTexts.push(text.trim());
      invoke('delete_file', { path: paths[i] }).catch(() => {});
    }

    return pageTexts.join('\n\n');
  } finally {
    if (ownsTempFile) {
      remove(tempName, { baseDir: BaseDirectory.Temp }).catch(() => {});
    }
  }
}

// Vision con IA: transcribe texto de PDFs escaneados página por página.
// Devuelve array de capítulos { title, content } listos para buildTextEPUB.
export async function extractRichWithVision(tempName, totalPages, onProgress) {
  const { invoke } = await import('@tauri-apps/api/core');

  const resultStr = await invoke('extract_pdf_sidecar', { filename: tempName, mode: 'ocr-images' });
  const result = JSON.parse(resultStr);
  if (result.error) throw new Error(result.error);
  const paths = result.paths || [];

  const chapters = [];
  for (let i = 0; i < paths.length; i++) {
    if (onProgress) onProgress(i + 1, paths.length);
    const text = await invoke('call_claude_vision_file', { imagePath: paths[i], pageNum: i + 1 });
    invoke('delete_file', { path: paths[i] }).catch(() => {});
    if (text.trim()) {
      chapters.push({ title: `Página ${i + 1}`, content: text.trim() });
    }
  }
  return chapters;
}

// OCR offline con EasyOCR. Devuelve el texto o lanza error si no está instalado.
export async function extractTextWithEasyOCR(tempNameOrFile) {
  const { invoke } = await import('@tauri-apps/api/core');
  const { writeFile, remove, BaseDirectory } = await import('@tauri-apps/plugin-fs');

  let tempName;
  let ownsTempFile = false;

  if (typeof tempNameOrFile === 'string') {
    tempName = tempNameOrFile;
  } else {
    const bytes = new Uint8Array(await tempNameOrFile.arrayBuffer());
    tempName = `kintaku_${Date.now()}.pdf`;
    await writeFile(tempName, bytes, { baseDir: BaseDirectory.Temp });
    ownsTempFile = true;
  }

  try {
    const resultStr = await invoke('extract_pdf_sidecar', { filename: tempName, mode: 'easyocr' });
    const result = JSON.parse(resultStr);
    if (result.error) {
      if (result.error === 'easyocr_not_installed') {
        throw new Error('easyocr_not_installed');
      }
      throw new Error(result.error);
    }
    return result.content;
  } finally {
    if (ownsTempFile) {
      remove(tempName, { baseDir: BaseDirectory.Temp }).catch(() => {});
    }
  }
}

export async function renderPDFPagesAsImages(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const viewport = page.getViewport({ scale: 1.5 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85));
    const arrayBuf = await blob.arrayBuffer();
    pages.push(arrayBuf);
  }
  return { pages, numPages: pdf.numPages };
}
