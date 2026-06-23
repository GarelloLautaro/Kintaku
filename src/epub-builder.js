import JSZip from 'jszip';

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const containerXml = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:schemas:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

export async function buildTextEPUB(title, chapters, author = '', coverImageBytes = null, coverMimeType = 'image/jpeg') {
  const creatorTag = author ? `\n    <dc:creator>${escHtml(author)}</dc:creator>` : '';
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.folder('META-INF').file('container.xml', containerXml);

  const oebps = zip.folder('OEBPS');

  oebps.file('style.css', `
    body { font-family: Georgia, serif; line-height: 1.75; margin: 2em 1.5em; color: #222; }
    h1 { font-size: 1.8em; margin: 1em 0 0.5em; border-bottom: 1px solid #ddd; padding-bottom: 0.3em; }
    h2 { font-size: 1.3em; margin: 1.5em 0 0.5em; }
    p { margin: 0 0 0.8em; text-indent: 1.5em; }
    p:first-of-type { text-indent: 0; }
  `);

  // Portada con imagen o texto
  const hasCover = coverImageBytes && coverImageBytes.byteLength > 0;
  const coverExt = coverMimeType === 'image/png' ? 'png' : 'jpg';
  const coverImgPath = `images/cover.${coverExt}`;

  if (hasCover) {
    const images = oebps.folder('images');
    images.file(`cover.${coverExt}`, coverImageBytes);
    oebps.file('cover.xhtml', `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${escHtml(title)}</title></head>
<body style="margin:0;padding:0;text-align:center;background:#000;">
  <img src="${coverImgPath}" alt="Portada" style="width:100%;height:100vh;object-fit:contain;"/>
</body></html>`);
  } else {
    oebps.file('cover.xhtml', `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${escHtml(title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h1>${escHtml(title)}</h1>
  <p style="color:#888;font-style:italic">Convertido con Kintaku</p>
</body></html>`);
  }

  const images = oebps.folder('images');
  const imageItems = [];

  const chapterFiles = ['cover.xhtml'];
  chapters.forEach((ch, ci) => {
    const fname = `chapter_${ci + 1}.xhtml`;
    chapterFiles.push(fname);

    let imgTags = '';
    if (ch.images && ch.images.length > 0) {
      ch.images.forEach((img, ii) => {
        const ext = img.mime === 'image/png' ? 'png' : 'jpg';
        const imgName = `ch${ci + 1}_img${ii}.${ext}`;
        images.file(imgName, img.bytes);
        imageItems.push({ id: `img_${ci}_${ii}`, href: `images/${imgName}`, mime: img.mime });
        imgTags += `\n  <img src="images/${imgName}" alt="" style="max-width:100%;height:auto;display:block;margin:0.8em auto;"/>`;
      });
    }

    const paragraphs = ch.contentHtml
      ? ch.contentHtml
      : (ch.content || '').split(/\n{2,}/).map(p => p.trim()).filter(p => p).map(p => `<p>${escHtml(p)}</p>`).join('\n');

    oebps.file(fname, `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${escHtml(ch.title)}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h1>${escHtml(ch.title)}</h1>${imgTags}
  ${paragraphs}
</body></html>`);
  });

  const uid = `pdf-epub-${Date.now()}`;
  const coverImageItem = hasCover
    ? `\n    <item id="cover-image" href="${coverImgPath}" media-type="${coverMimeType}" properties="cover-image"/>`
    : '';
  const coverMeta = hasCover ? `\n    <meta name="cover" content="cover-image"/>` : '';

  const extraImageItems = imageItems.map(img =>
    `<item id="${img.id}" href="${img.href}" media-type="${img.mime}"/>`).join('\n    ');
  const manifestItems = chapterFiles.map((f, i) =>
    `<item id="c${i}" href="${f}" media-type="application/xhtml+xml"/>`).join('\n    ');
  const spineItems = chapterFiles.map((f, i) => `<itemref idref="c${i}"/>`).join('\n    ');

  oebps.file('content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escHtml(title)}</dc:title>
    <dc:language>es</dc:language>
    <dc:identifier id="uid">${uid}</dc:identifier>${creatorTag}${coverMeta}
  </metadata>
  <manifest>
    <item id="css" href="style.css" media-type="text/css"/>
    ${manifestItems}${coverImageItem}
    ${extraImageItems}
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  </manifest>
  <spine toc="ncx">
    ${spineItems}
  </spine>
</package>`);

  const navPoints = chapters.map((ch, i) => `
    <navPoint id="np${i + 1}" playOrder="${i + 2}">
      <navLabel><text>${escHtml(ch.title)}</text></navLabel>
      <content src="chapter_${i + 1}.xhtml"/>
    </navPoint>`).join('');

  oebps.file('toc.ncx', `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="${uid}"/></head>
  <docTitle><text>${escHtml(title)}</text></docTitle>
  <navMap>
    <navPoint id="np0" playOrder="1">
      <navLabel><text>Portada</text></navLabel>
      <content src="cover.xhtml"/>
    </navPoint>
    ${navPoints}
  </navMap>
</ncx>`);

  return await zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip', compression: 'DEFLATE' });
}

export async function buildComicEPUB(title, pageBuffers, author = '') {
  const creatorTag = author ? `\n    <dc:creator>${escHtml(author)}</dc:creator>` : '';
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.folder('META-INF').file('container.xml', containerXml);

  const oebps = zip.folder('OEBPS');
  const images = oebps.folder('images');

  oebps.file('style.css', `
    body { margin: 0; padding: 0; background: #000; text-align: center; }
    img { max-width: 100%; height: auto; display: block; margin: 0 auto; }
  `);

  const pageFiles = [];
  pageBuffers.forEach((buf, i) => {
    const padded = String(i + 1).padStart(4, '0');
    const imgName = `page_${padded}.jpg`;
    images.file(imgName, buf);

    const xhtmlName = `page_${padded}.xhtml`;
    oebps.file(xhtmlName, `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Página ${i + 1}</title>
<link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body><img src="images/${imgName}" alt="Página ${i + 1}"/></body>
</html>`);
    pageFiles.push(xhtmlName);
  });

  const uid = `comic-epub-${Date.now()}`;
  const manifestItems = [
    `<item id="css" href="style.css" media-type="text/css"/>`,
    ...pageFiles.map((f, i) => `<item id="p${i}" href="${f}" media-type="application/xhtml+xml"/>`),
    ...pageFiles.map((_, i) => `<item id="img${i}" href="images/page_${String(i + 1).padStart(4, '0')}.jpg" media-type="image/jpeg"/>`),
  ].join('\n    ');
  const spineItems = pageFiles.map((_, i) => `<itemref idref="p${i}"/>`).join('\n    ');

  oebps.file('content.opf', `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escHtml(title)}</dc:title>
    <dc:language>es</dc:language>
    <dc:identifier id="uid">${uid}</dc:identifier>${creatorTag}
  </metadata>
  <manifest>
    ${manifestItems}
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  </manifest>
  <spine toc="ncx">
    ${spineItems}
  </spine>
</package>`);

  oebps.file('toc.ncx', `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="${uid}"/></head>
  <docTitle><text>${escHtml(title)}</text></docTitle>
  <navMap>
    ${pageFiles.map((f, i) => `
    <navPoint id="np${i}" playOrder="${i + 1}">
      <navLabel><text>Página ${i + 1}</text></navLabel>
      <content src="${f}"/>
    </navPoint>`).join('')}
  </navMap>
</ncx>`);

  return await zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip', compression: 'DEFLATE' });
}
