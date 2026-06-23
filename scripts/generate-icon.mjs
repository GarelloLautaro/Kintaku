import sharp from 'sharp';
import { writeFileSync } from 'fs';
import { mkdirSync } from 'fs';

const SIZE = 1024;

// SVG del ícono: fondo dorado oscuro + kanji 金 en oro brillante
// Yu Gothic y MS Gothic son fuentes CJK disponibles en Windows
const svg = `
<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" style="stop-color:#1A1000"/>
      <stop offset="100%" style="stop-color:#3D2800"/>
    </linearGradient>
    <linearGradient id="gold" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" style="stop-color:#FFE066"/>
      <stop offset="100%" style="stop-color:#CC9900"/>
    </linearGradient>
  </defs>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#bg)"/>
  <text
    x="512"
    y="580"
    text-anchor="middle"
    dominant-baseline="middle"
    font-family="Yu Gothic, MS Gothic, Noto Sans CJK JP, serif"
    font-size="700"
    font-weight="bold"
    fill="url(#gold)"
  >金</text>
</svg>
`.trim();

mkdirSync('scripts', { recursive: true });

const outputPath = 'icon-source.png';

await sharp(Buffer.from(svg))
  .png()
  .toFile(outputPath);

console.log(`Ícono generado: ${outputPath} (${SIZE}x${SIZE})`);
