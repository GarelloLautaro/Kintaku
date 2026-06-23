import JSZip from 'jszip';

// ── Helpers ──────────────────────────────────────────────────────────────────

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function inlineMD(s) {
  return esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}

function mdLinesToXhtml(lines) {
  return lines.join('\n')
    .split(/\n{2,}/)
    .map(block => {
      block = block.trim();
      if (!block) return '';
      const h3 = block.match(/^#{3,} (.+)/);
      if (h3) return `<h2>${esc(h3[1])}</h2>`;
      if (/^[-*] /m.test(block)) {
        const items = block.split('\n')
          .filter(l => /^[-*] /.test(l))
          .map(l => `<li>${inlineMD(l.replace(/^[-*] /, ''))}</li>`);
        return `<ul>${items.join('')}</ul>`;
      }
      return `<p>${inlineMD(block.replace(/\n/g, ' '))}</p>`;
    })
    .filter(Boolean)
    .join('\n');
}

// ── TXT ──────────────────────────────────────────────────────────────────────

export async function extractFromTXT(file) {
  const text = await file.text();
  const title = file.name.replace(/\.txt$/i, '');
  return [{ title, content: text.trim() }];
}

// ── Markdown ──────────────────────────────────────────────────────────────────

export async function extractFromMD(file) {
  const text = await file.text();
  const fallback = file.name.replace(/\.md$/i, '');
  const lines = text.split('\n');
  const chapters = [];
  let title = null;
  let buf = [];

  const flush = () => {
    if (buf.some(l => l.trim())) {
      chapters.push({ title: title || fallback, contentHtml: mdLinesToXhtml(buf) });
    }
    buf = [];
  };

  for (const line of lines) {
    const m = line.match(/^#{1,2} (.+)/);
    if (m) { flush(); title = m[1].trim(); }
    else buf.push(line);
  }
  flush();

  return chapters.length ? chapters : [{ title: fallback, contentHtml: mdLinesToXhtml(lines) }];
}

// Extraer texto plano de MD (para el flujo con IA)
export async function extractPlainTextFromMD(file) {
  const text = await file.text();
  return text
    .replace(/^#{1,6} /gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/`(.+?)`/g, '$1')
    .replace(/^[-*] /gm, '')
    .trim();
}

// ── DOCX ──────────────────────────────────────────────────────────────────────

export async function extractFromDOCX(file) {
  const { default: mammoth } = await import('mammoth');
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  const title = file.name.replace(/\.docx$/i, '');
  return [{ title, content: result.value.trim() }];
}

// ── EPUB ──────────────────────────────────────────────────────────────────────

export async function extractFromEPUB(file) {
  const zip = await JSZip.loadAsync(file);
  const parser = new DOMParser();

  // OPF path desde container.xml
  const containerXml = await zip.file('META-INF/container.xml').async('string');
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const opfPath = containerDoc.querySelector('rootfile')?.getAttribute('full-path');
  if (!opfPath) throw new Error('EPUB inválido: no se encontró el OPF');
  const opfDir = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : '';

  // Parsear OPF
  const opfXml = await zip.file(opfPath).async('string');
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const title = opfDoc.querySelector('title')?.textContent?.trim() || file.name.replace(/\.epub$/i, '');
  const author = opfDoc.querySelector('creator')?.textContent?.trim() || '';

  // Manifest
  const manifest = {};
  opfDoc.querySelectorAll('manifest > item').forEach(item => {
    manifest[item.getAttribute('id')] = {
      href: item.getAttribute('href'),
      mediaType: item.getAttribute('media-type') || '',
      properties: item.getAttribute('properties') || '',
    };
  });

  // Portada original
  let coverBytes = null;
  let coverMime = 'image/jpeg';
  const coverMetaId = opfDoc.querySelector('meta[name="cover"]')?.getAttribute('content');
  const coverItemId = coverMetaId
    || Object.entries(manifest).find(([, v]) => v.properties.includes('cover-image'))?.[0];
  if (coverItemId && manifest[coverItemId]) {
    const coverFile = zip.file(opfDir + manifest[coverItemId].href);
    if (coverFile) {
      coverBytes = await coverFile.async('arraybuffer');
      coverMime = manifest[coverItemId].mediaType || 'image/jpeg';
    }
  }

  // Capítulos en orden del spine
  const spineIds = [...opfDoc.querySelectorAll('spine > itemref')].map(el => el.getAttribute('idref'));
  const chapters = [];

  for (const id of spineIds) {
    const item = manifest[id];
    if (!item || !item.mediaType.includes('xhtml')) continue;

    const chFile = zip.file(opfDir + item.href);
    if (!chFile) continue;

    const xhtml = await chFile.async('string');
    const doc = parser.parseFromString(xhtml, 'application/xhtml+xml');

    const headingEl = doc.querySelector('h1, h2');
    const chTitle = headingEl?.textContent?.trim() || '';
    headingEl?.remove();

    const body = doc.querySelector('body');
    if (!body) continue;

    // Preservar párrafos
    const pEls = body.querySelectorAll('p');
    const content = pEls.length > 0
      ? [...pEls].map(p => p.textContent.trim()).filter(Boolean).join('\n\n')
      : body.textContent.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

    if (content.length > 30) {
      chapters.push({ title: chTitle || `Capítulo ${chapters.length + 1}`, content });
    }
  }

  return { chapters, title, author, coverBytes, coverMime };
}

// ── CBZ ───────────────────────────────────────────────────────────────────────

export async function extractFromCBZ(file) {
  const zip = await JSZip.loadAsync(file);
  const names = Object.keys(zip.files)
    .filter(n => !zip.files[n].dir && /\.(jpe?g|png|gif|webp)$/i.test(n))
    .sort();
  if (!names.length) throw new Error(`No se encontraron imágenes en "${file.name}"`);
  const pages = await Promise.all(names.map(n => zip.files[n].async('arraybuffer')));
  return pages;
}
