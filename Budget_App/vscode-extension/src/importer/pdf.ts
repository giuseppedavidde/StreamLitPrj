import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface PdfTextResult {
  text: string;
  pages: number;
}

export interface PdfAssets {
  workerSrc: string;
  cMapUrl?: string;
  standardFontDataUrl?: string;
}

export async function extractPdfText(
  data: Uint8Array,
  assets: PdfAssets,
): Promise<PdfTextResult> {
  GlobalWorkerOptions.workerSrc = assets.workerSrc;
  const loadingTask = getDocument({
    data: new Uint8Array(data),
    cMapUrl: assets.cMapUrl,
    cMapPacked: true,
    standardFontDataUrl: assets.standardFontDataUrl,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
  });

  const document = await loadingTask.promise;
  const chunks: string[] = [];
  try {
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const line: string[] = [];
      for (const item of content.items) {
        if ('str' in item && typeof item.str === 'string') {
          line.push(item.str);
          if (item.hasEOL) line.push('\n');
          else line.push(' ');
        }
      }
      chunks.push(line.join('').replace(/[ \t]+/g, ' ').trim());
    }
  } finally {
    await document.destroy();
  }

  return { text: chunks.join('\n\n'), pages: document.numPages };
}
