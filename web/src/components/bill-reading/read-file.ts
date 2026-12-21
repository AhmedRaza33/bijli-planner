// Getting the words, with their positions, out of a bill file, in the browser. A PDF's own text is
// used when it has some; a scanned PDF or a photo goes through text recognition (Tesseract). The
// file itself never leaves the device: the libraries load their code, never the file.

import type { BillFileKind } from "@/lib/domain/bill-reading/file";
import { findOnlineBill, zonesFromWords, type ZoneKey } from "@/lib/domain/bill-reading/online-bill";
import { textAmount } from "@/lib/domain/bill-reading/read";
import type { Token } from "@/lib/domain/bill-reading/types";
import { recogniseZones } from "./zones";

export type Stage = "opening" | "reading-text" | "loading-ocr" | "recognising" | "reading-boxes";

export interface Progress {
  stage: Stage;
  page?: number;
  pages?: number;
  /** 0 to 1, when known. */
  fraction?: number;
}

export interface FileText {
  tokens: Token[];
  pages: number;
  method: "text" | "ocr";
  /** The online bill's boxes, each read on its own, when the page has that layout. */
  zones: Record<ZoneKey, Token[]> | null;
}

/** A problem with the file the person can do something about: the message says what. */
export class ReadError extends Error {}

const MAX_PAGES = 3;
/** Characters of real text that make a PDF a document rather than a scan. */
const MIN_TEXT = 40;
/** Text recognition works best with text 20–40 px tall: about this long a side for a bill page. */
const OCR_LONG_SIDE = 2400;
const OCR_MIN_LONG_SIDE = 1600;
/** The online bill's boxes are cut from a sharper drawing: 5 px to the point, within what phones allow a canvas. */
const BOX_SCALE = 5;
const BOX_MAX_PIXELS = 16_000_000;

function aborted(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Stopped", "AbortError");
}

export async function readBillFile(file: File, kind: BillFileKind, onProgress: (p: Progress) => void, signal: AbortSignal): Promise<FileText> {
  onProgress({ stage: "opening" });
  if (kind === "pdf") return readPdf(file, onProgress, signal);
  const canvas = await imageToCanvas(file);
  aborted(signal);
  // A picture of the online bill: its boxes are cut from the same picture.
  return recognise([canvas], onProgress, signal, async () => ({ canvas, factor: 1 }));
}

// --- PDF ------------------------------------------------------------------------------------------

type PdfJs = typeof import("pdfjs-dist");
let pdfjsPromise: Promise<PdfJs> | null = null;

function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
    if (!pdfjs.GlobalWorkerOptions.workerPort) {
      pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url), { type: "module" });
    }
    return pdfjs;
  });
  return pdfjsPromise;
}

/** Characters set one by one (some PDFs do) are joined back into words. */
function joinTouching(tokens: Token[]): Token[] {
  const out: Token[] = [];
  const sorted = [...tokens].sort((a, b) => a.page - b.page || Math.round(a.y + a.h) - Math.round(b.y + b.h) || a.x - b.x);
  for (const t of sorted) {
    const last = out[out.length - 1];
    if (last && last.page === t.page && Math.abs(last.y + last.h - (t.y + t.h)) < t.h * 0.2 && t.x - (last.x + last.w) < t.h * 0.12 && t.x >= last.x) {
      out[out.length - 1] = { ...last, text: last.text + t.text, w: t.x + t.w - last.x, h: Math.max(last.h, t.h) };
    } else {
      out.push(t);
    }
  }
  return out;
}

async function readPdf(file: File, onProgress: (p: Progress) => void, signal: AbortSignal): Promise<FileText> {
  let pdfjs: PdfJs;
  try {
    pdfjs = await loadPdfJs();
  } catch {
    pdfjsPromise = null;
    throw new ReadError("The PDF reader couldn't be loaded. Check your connection and try again.");
  }
  aborted(signal);
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), enableXfa: false });
  const stop = () => void task.destroy();
  signal.addEventListener("abort", stop, { once: true });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch (error) {
      aborted(signal);
      if (error instanceof Error && error.name === "PasswordException") throw new ReadError("This PDF is protected with a password. Open it, save a copy without the password, and try that.");
      throw new ReadError("This PDF couldn't be opened. It may be damaged: try downloading the bill again.");
    }
    const pages = Math.min(doc.numPages, MAX_PAGES);
    const words: Token[] = [];
    for (let n = 1; n <= pages; n++) {
      aborted(signal);
      onProgress({ stage: "reading-text", page: n, pages });
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const tx = pdfjs.Util.transform(viewport.transform, item.transform);
        const size = Math.hypot(tx[2], tx[3]);
        // Text set at an angle (stamps, side notes) isn't part of the bill's grid.
        if (!size || Math.abs(tx[1]) > size * 0.01 || Math.abs(tx[2]) > size * 0.01) continue;
        const charWidth = item.width / Math.max(1, item.str.length);
        for (const m of item.str.matchAll(/\S+/g)) {
          words.push({ text: m[0], x: tx[4] + (m.index ?? 0) * charWidth, y: tx[5] - size * 0.8, w: m[0].length * charWidth, h: size, page: n });
        }
      }
    }
    if (textAmount(words) >= MIN_TEXT) {
      const tokens = joinTouching(words);
      const placement = findOnlineBill(tokens);
      return { tokens, pages, method: "text", zones: placement ? zonesFromWords(tokens, placement) : null };
    }
    // A scan: draw each page and recognise the text in it.
    const canvases: HTMLCanvasElement[] = [];
    for (let n = 1; n <= pages; n++) {
      aborted(signal);
      onProgress({ stage: "reading-text", page: n, pages });
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: OCR_LONG_SIDE / Math.max(base.width, base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      canvases.push(canvas);
    }
    // The page with the online bill on it, drawn again more sharply for reading its boxes.
    const sharper = async (n: number) => {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(BOX_SCALE, Math.sqrt(BOX_MAX_PIXELS / (base.width * base.height)));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport }).promise;
      return { canvas, factor: canvas.width / canvases[n - 1].width };
    };
    return await recognise(canvases, onProgress, signal, sharper);
  } finally {
    signal.removeEventListener("abort", stop);
    void task.destroy();
  }
}

// --- images ---------------------------------------------------------------------------------------

async function imageToCanvas(file: File): Promise<HTMLCanvasElement> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ReadError("This image couldn't be opened. It may be damaged, or saved in a format the browser can't read.");
  }
  const long = Math.max(bitmap.width, bitmap.height);
  const scale = long > OCR_LONG_SIDE ? OCR_LONG_SIDE / long : long < OCR_MIN_LONG_SIDE ? Math.min(2.5, OCR_MIN_LONG_SIDE / long) : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new ReadError("This browser can't prepare the image for reading.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

// --- text recognition -----------------------------------------------------------------------------

async function recognise(
  canvases: HTMLCanvasElement[],
  onProgress: (p: Progress) => void,
  signal: AbortSignal,
  sharper: (page: number) => Promise<{ canvas: HTMLCanvasElement; factor: number }>,
): Promise<FileText> {
  onProgress({ stage: "loading-ocr" });
  let Tesseract: typeof import("tesseract.js");
  let worker: import("tesseract.js").Worker;
  let current = 0;
  try {
    Tesseract = await import("tesseract.js");
    worker = await Tesseract.createWorker("eng", Tesseract.OEM.LSTM_ONLY, {
      logger: (m) => {
        if (m.status === "recognizing text") onProgress({ stage: "recognising", page: current + 1, pages: canvases.length, fraction: m.progress });
      },
    });
  } catch {
    aborted(signal);
    throw new ReadError("The text reader couldn't be loaded. Check your internet connection and try again, or fill the form in yourself.");
  }
  const stop = () => void worker.terminate();
  signal.addEventListener("abort", stop, { once: true });
  try {
    aborted(signal);
    // One column of mixed sizes: unlike sparse-text mode, it keeps lone digits such as a load of "3" under its heading.
    await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SINGLE_COLUMN, preserve_interword_spaces: "1", user_defined_dpi: "300" });
    const tokens: Token[] = [];
    for (let i = 0; i < canvases.length; i++) {
      current = i;
      aborted(signal);
      onProgress({ stage: "recognising", page: i + 1, pages: canvases.length, fraction: 0 });
      const { data } = await worker.recognize(canvases[i], {}, { blocks: true, text: false });
      for (const block of data.blocks ?? []) {
        for (const para of block.paragraphs) {
          for (const line of para.lines) {
            // Words take their line's height and top, so a slightly crooked photo still reads as rows.
            const y = line.bbox.y0;
            const h = Math.max(1, line.bbox.y1 - line.bbox.y0);
            for (const word of line.words) {
              if (!word.text.trim()) continue;
              tokens.push({ text: word.text, x: word.bbox.x0, y, w: Math.max(1, word.bbox.x1 - word.bbox.x0), h, page: i + 1, conf: Math.max(0, Math.min(1, word.confidence / 100)) });
            }
          }
        }
      }
    }
    // The online bill: read again box by box, which is far more exact than the whole page.
    const placement = findOnlineBill(tokens);
    let zones: Record<ZoneKey, Token[]> | null = null;
    if (placement) {
      onProgress({ stage: "reading-boxes", fraction: 0 });
      const { canvas, factor } = await sharper(placement.page);
      aborted(signal);
      zones = await recogniseZones(
        worker,
        placement,
        canvas,
        factor,
        (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h }),
        (c) => c,
        (done, total) => onProgress({ stage: "reading-boxes", fraction: done / total }),
        () => aborted(signal),
      );
    }
    return { tokens, pages: canvases.length, method: "ocr", zones };
  } catch (error) {
    aborted(signal);
    throw error instanceof ReadError ? error : new ReadError("Text recognition stopped part-way. Try again, or try a smaller image.");
  } finally {
    signal.removeEventListener("abort", stop);
    void worker.terminate().catch(() => undefined);
  }
}
