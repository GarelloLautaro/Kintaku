const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const CHUNK_SIZE = 12000;

function splitIntoChunks(text) {
  if (text.length <= CHUNK_SIZE) return [text];
  const chunks = [];
  let remaining = text;
  while (remaining.length > 0) {
    if (remaining.length <= CHUNK_SIZE) { chunks.push(remaining); break; }
    let cut = remaining.lastIndexOf('\n\n', CHUNK_SIZE);
    if (cut < CHUNK_SIZE / 2) cut = remaining.lastIndexOf('\n', CHUNK_SIZE);
    if (cut < CHUNK_SIZE / 2) cut = CHUNK_SIZE;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  return chunks;
}

async function callClaude(prompt) {
  if (isTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    try {
      return await invoke('call_claude', { prompt });
    } catch (e) {
      throw new Error(String(e));
    }
  }
  const API_KEY = import.meta.env.VITE_ANTHROPIC_API_KEY ?? '';
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': API_KEY,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 8192,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!response.ok) throw new Error(`API error: ${response.status}`);
  const data = await response.json();
  return data.content.find(b => b.type === 'text')?.text ?? '';
}

// async function callGemini(prompt) { /* DESHABILITADO */ }

// onProgress(chapterIndex, totalChapters, chunkIndex, totalChunks)
export async function correctWithAI(chapters, filename, onProgress) {
  const callAI = callClaude;
  const corrected = [];

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const chunks = splitIntoChunks(ch.content);
    const correctedChunks = [];

    for (let j = 0; j < chunks.length; j++) {
      if (onProgress) onProgress(i + 1, chapters.length, j + 1, chunks.length);
      const prompt = `Eres un corrector editorial. Texto del capítulo "${ch.title}" del libro "${filename}".
Tarea: corregir errores ortográficos, gramaticales y de puntuación. Mejorar levemente la fluidez sin cambiar el estilo ni el contenido del autor.
Preservar exactamente la estructura de párrafos (doble salto de línea entre párrafos).
Responder SOLO con el texto corregido, sin comentarios ni explicaciones.

TEXTO:
${chunks[j]}`;
      correctedChunks.push(await callAI(prompt));
    }

    corrected.push({ title: ch.title, content: correctedChunks.join('\n\n') });
  }

  return corrected;
}

// onProgress(chunkIndex, totalChunks)
export async function improveWithAI(rawText, filename, onProgress, bookTitle) {
  const callAI = callClaude;
  const cleaned = rawText
    .replace(/\[PAGE\s*\d+\]/gi, '')
    .replace(/^\s*page\s+\d+\s*$/gim, '')
    .replace(/([^\n])\n([^\n])/g, '$1 $2')   // colapsa saltos de línea de columna PDF → espacio
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const chunks = splitIntoChunks(cleaned);
  const allChapters = [];
  const baseName = bookTitle || filename.replace(/\.pdf$/i, '');

  for (let i = 0; i < chunks.length; i++) {
    if (onProgress) onProgress(i + 1, chunks.length);
    const prompt = `Eres un editor que limpia texto extraído de un PDF llamado "${filename}".

REGLAS CRÍTICAS:
1. UNIR líneas del mismo párrafo en texto continuo. Un salto de línea simple en el PDF NO es un nuevo párrafo — es solo el ancho de columna. Las oraciones deben fluir juntas separadas por espacio.
2. Separar párrafos SOLO cuando hay un salto de línea en blanco evidente o un cambio claro de idea. Usar \\n\\n entre párrafos.
3. Limpiar artefactos: palabras cor-tadas con guión al final de línea (unirlas), números de página aislados, encabezados/pies repetidos.
4. Detectar títulos de capítulo o sección para separar el contenido. Si no hay títulos, usar un bloque llamado "${baseName}".
5. NO omitir, resumir ni agregar contenido. Todo el texto original debe estar presente.
6. Responder SOLO con JSON válido, sin markdown, sin backticks:
[
  {"title": "Título", "content": "Párrafo uno completo con todas sus oraciones seguidas.\\n\\nPárrafo dos completo."},
  ...
]

TEXTO DEL PDF:
${chunks[i]}`;

    let rawReply;
    try {
      rawReply = await callAI(prompt);
    } catch {
      allChapters.push({ title: baseName, content: chunks[i] });
      continue;
    }

    try {
      const parsed = JSON.parse(rawReply.replace(/```json|```/g, '').trim());
      allChapters.push(...parsed);
    } catch {
      allChapters.push({ title: baseName, content: chunks[i] });
    }
  }

  return allChapters.length ? allChapters : [{ title: baseName, content: rawText }];
}
