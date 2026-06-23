import JSZip from 'jszip';

let chapters = [];
let currentChapter = 0;
let imageUrls = {};

export async function openViewer(blob) {
  chapters = [];
  currentChapter = 0;
  Object.values(imageUrls).forEach(u => URL.revokeObjectURL(u));
  imageUrls = {};

  const zip = await JSZip.loadAsync(blob);

  const containerXml = await zip.file('META-INF/container.xml').async('string');
  const opfPath = containerXml.match(/full-path="([^"]+)"/)?.[1];
  if (!opfPath) throw new Error('EPUB inválido');

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opfXml = await zip.file(opfPath).async('string');
  const parser = new DOMParser();
  const opfDoc = parser.parseFromString(opfXml, 'text/xml');

  const manifest = {};
  opfDoc.querySelectorAll('manifest item').forEach(item => {
    manifest[item.getAttribute('id')] = {
      href: item.getAttribute('href'),
      type: item.getAttribute('media-type'),
    };
  });

  // Pre-cargar imágenes (modo cómic)
  for (const item of Object.values(manifest)) {
    if (item.type === 'image/jpeg' || item.type === 'image/png') {
      const data = await zip.file(opfDir + item.href)?.async('uint8array');
      if (data) {
        imageUrls[item.href] = URL.createObjectURL(new Blob([data], { type: item.type }));
      }
    }
  }

  const spineIds = [...opfDoc.querySelectorAll('spine itemref')].map(r => r.getAttribute('idref'));

  for (const id of spineIds) {
    const item = manifest[id];
    if (!item) continue;
    const content = await zip.file(opfDir + item.href)?.async('string');
    if (!content) continue;
    const doc = parser.parseFromString(content, 'text/html');
    // Resolver src de imágenes a blob URLs
    doc.querySelectorAll('img').forEach(img => {
      const src = img.getAttribute('src') ?? '';
      const match = Object.entries(imageUrls).find(([href]) =>
        href.endsWith(src) || src.endsWith(href.split('/').pop())
      );
      if (match) img.setAttribute('src', match[1]);
    });
    chapters.push({
      title: doc.querySelector('h1')?.textContent ?? item.href,
      body: doc.querySelector('body')?.innerHTML ?? '',
    });
  }

  renderChapter();
  document.getElementById('viewer-overlay').classList.add('visible');
}

function renderChapter() {
  const ch = chapters[currentChapter];
  if (!ch) return;
  document.getElementById('viewer-chapter-title').textContent = ch.title;
  document.getElementById('viewer-count').textContent = `${currentChapter + 1} / ${chapters.length}`;
  document.getElementById('viewer-prev').disabled = currentChapter === 0;
  document.getElementById('viewer-next').disabled = currentChapter === chapters.length - 1;
  const content = document.getElementById('viewer-content');
  content.innerHTML = ch.body;
  content.scrollTop = 0;
}

export function initViewer() {
  const overlay = document.getElementById('viewer-overlay');

  document.getElementById('viewer-close').addEventListener('click', () => overlay.classList.remove('visible'));
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.classList.remove('visible'); });

  document.getElementById('viewer-prev').addEventListener('click', () => {
    if (currentChapter > 0) { currentChapter--; renderChapter(); }
  });
  document.getElementById('viewer-next').addEventListener('click', () => {
    if (currentChapter < chapters.length - 1) { currentChapter++; renderChapter(); }
  });

  document.addEventListener('keydown', e => {
    if (!overlay.classList.contains('visible')) return;
    if (e.key === 'Escape') { overlay.classList.remove('visible'); return; }
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      if (currentChapter < chapters.length - 1) { currentChapter++; renderChapter(); }
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      if (currentChapter > 0) { currentChapter--; renderChapter(); }
    }
  });
}
