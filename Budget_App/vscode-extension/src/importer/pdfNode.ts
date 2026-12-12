import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PdfAssets } from './pdf';

export function resolveNodePdfAssets(assetsDir: string): PdfAssets {
  const workerCandidates = [
    path.join(assetsDir, 'pdf.worker.mjs'),
    path.join(assetsDir, 'legacy', 'build', 'pdf.worker.mjs'),
    path.join(assetsDir, 'legacy', 'build', 'pdf.worker.min.mjs'),
  ];
  const workerPath = workerCandidates.find((candidate) => existsSync(candidate));
  if (!workerPath) {
    throw new Error(`Worker PDF.js mancante in ${assetsDir}.`);
  }
  const cMapDir = [
    path.join(assetsDir, 'pdfjs', 'cmaps'),
    path.join(assetsDir, 'cmaps'),
  ].find((candidate) => existsSync(candidate));
  const fontDir = [
    path.join(assetsDir, 'pdfjs', 'standard_fonts'),
    path.join(assetsDir, 'standard_fonts'),
  ].find((candidate) => existsSync(candidate));
  return {
    workerSrc: pathToFileURL(workerPath).href,
    cMapUrl: cMapDir ? `${cMapDir}${path.sep}` : undefined,
    standardFontDataUrl: fontDir ? `${fontDir}${path.sep}` : undefined,
  };
}
