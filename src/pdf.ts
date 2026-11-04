import { PDFiumLibrary, type PDFiumDocument, type PDFiumPage } from "@hyzyla/pdfium";
import { describeError, NoteError } from "./errors.js";
import { attachmentParts, encodeJpeg, IMAGE_WIDTH, imageForClaude } from "./images.js";
import type { PdfPageRenderer } from "./core/note.js";
import { partBand } from "./core/svg.js";

const MIN_TEXT_CHARS = 20;
export const PDF_BUDGET_BYTES = 850_000;
const MAX_RENDER_PIXELS = 50_000_000;
const MAX_PAPER_WIDTH = 2 * IMAGE_WIDTH;

export interface PdfPage {
  number: number;
  text: string;
  image?: Uint8Array;
  parts?: number;
}

let library: Promise<PDFiumLibrary> | undefined;

const pdfiumLibrary = (): Promise<PDFiumLibrary> =>
  (library ??= PDFiumLibrary.init().catch((err: unknown) => {
    library = undefined;
    throw err;
  }));

// PDFium allocates a page's whole bitmap at once, and a crafted PDF can give a page any shape.
function renderHeight(page: PDFiumPage, width: number, number: number): number {
  const { originalWidth, originalHeight } = page.getOriginalSize();
  const height = Math.round((width * originalHeight) / originalWidth);
  if (!(height >= 1) || width * height > MAX_RENDER_PIXELS) {
    throw new NoteError(`Page ${number} is too tall or too thin to draw (${originalWidth}×${originalHeight} pt).`);
  }
  return height;
}

export async function readPdf(
  bytes: Uint8Array,
  pageNumbers: number[],
  alwaysRender: boolean,
  budget = PDF_BUDGET_BYTES,
  part = 1,
): Promise<{ pageCount: number; pages: PdfPage[] }> {
  const pdfium = await pdfiumLibrary();
  let document: PDFiumDocument;
  try {
    document = await pdfium.loadDocument(bytes);
  } catch (err) {
    throw new NoteError(`This PDF can't be opened (${describeError(err)}). It may be password-protected or damaged.`);
  }
  try {
    const pageCount = document.getPageCount();
    const pages: PdfPage[] = [];
    let used = 0;
    for (const number of pageNumbers.filter((n) => n >= 1 && n <= pageCount)) {
      const page = document.getPage(number - 1);
      const text = page.getText().trim();
      const rendered = !alwaysRender && text.length >= MIN_TEXT_CHARS ? undefined : await renderJpeg(page, number, part);
      const size = Buffer.byteLength(text) + (rendered ? Math.ceil(rendered.image.length / 3) * 4 : 0);
      if (pages.length > 0 && used + size > budget) break;
      used += size;
      pages.push(rendered ? { number, text, ...rendered } : { number, text });
    }
    return { pageCount, pages };
  } finally {
    document.destroy();
  }
}

export const renderPdfPage: PdfPageRenderer = async (pdf, pageIndex, pixelWidth) => {
  const pdfium = await pdfiumLibrary();
  const document = await pdfium.loadDocument(pdf);
  try {
    const page = document.getPage(pageIndex);
    const width = Math.min(Math.max(1, Math.round(pixelWidth) || 1), MAX_PAPER_WIDTH);
    const { data } = await page.render({
      width,
      height: renderHeight(page, width, pageIndex + 1),
      render: async (bitmap: { width: number; height: number; data: Uint8Array }) => encodeJpeg(bitmap.width, bitmap.height, bitmap.data),
    });
    return `data:image/jpeg;base64,${Buffer.from(data).toString("base64")}`;
  } finally {
    document.destroy();
  }
};

async function renderJpeg(page: PDFiumPage, number: number, part: number): Promise<{ image: Uint8Array; parts: number }> {
  const height = renderHeight(page, IMAGE_WIDTH, number);
  const parts = attachmentParts(IMAGE_WIDTH, height);
  if (part > parts) throw new NoteError(`Page ${number} has ${parts} part${parts === 1 ? "" : "s"}. Use part with one page at a time: pages=[N].`);
  const band = partBand(IMAGE_WIDTH, height, part, parts);
  const { data } = await page.render({
    width: IMAGE_WIDTH,
    height,
    render: async (bitmap: { width: number; height: number; data: Uint8Array }) => {
      const row = bitmap.width * 4;
      const top = Math.round(band.top);
      return encodeJpeg(bitmap.width, band.height, bitmap.data.subarray(top * row, (top + band.height) * row));
    },
  });
  return { image: imageForClaude(data, "image/jpeg").data, parts };
}
