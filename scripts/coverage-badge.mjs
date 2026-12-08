#!/usr/bin/env node
/**
 * Genera badges/coverage.svg a partir de coverage/coverage-summary.json
 * (generado por `npm run test:cov`). Cero dependencias: se ejecuta en CI
 * tras los tests y el resultado se commitea al repo.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const summaryPath = join(root, 'coverage', 'coverage-summary.json');

let summary;
try {
  summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
} catch {
  console.error(
    `[coverage-badge] No se encontró ${summaryPath}. Ejecuta "npm run test:cov" primero.`,
  );
  process.exit(1);
}

const pct = summary.total.lines.pct;
const label = 'coverage';
const value = `${pct.toFixed(1)}%`;

// Umbrales habituales: verde ≥80, amarillo ≥50, rojo en el resto
const color = pct >= 80 ? '#4c1' : pct >= 50 ? '#dfb317' : '#e05d44';

const labelWidth = 68;
const valueWidth = Math.max(48, value.length * 7 + 16);
const width = labelWidth + valueWidth;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="${label}: ${value}">
  <title>${label}: ${value}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r"><rect width="${width}" height="20" rx="3" fill="#fff"/></clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="20" fill="#555"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${color}"/>
    <rect width="${width}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${labelWidth / 2}" y="14" fill="#010101" fill-opacity=".3">${label}</text>
    <text x="${labelWidth / 2}" y="13">${label}</text>
    <text x="${labelWidth + valueWidth / 2}" y="14" fill="#010101" fill-opacity=".3">${value}</text>
    <text x="${labelWidth + valueWidth / 2}" y="13">${value}</text>
  </g>
</svg>
`;

const outDir = join(root, 'badges');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'coverage.svg'), svg);

console.log(`[coverage-badge] ${label}: ${value} → badges/coverage.svg`);
