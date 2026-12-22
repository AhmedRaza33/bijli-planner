// Reading the online bill box by box. Each box is cut from a sharp drawing of the page, given a
// white margin (text recognition reads better with one), and read on its own: one line or a block,
// with only the characters that box can hold. Words come back in the page's own units, so the
// online-bill reader sees them where they are on the page.

import { ZONE_KEYS, ZONES, zoneBox, type Placement, type ZoneChars, type ZoneKey } from "@/lib/domain/bill-reading/online-bill";
import type { Token } from "@/lib/domain/bill-reading/types";

/** The parts of a 2D canvas this needs: the browser's and @napi-rs/canvas's both have them. */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(kind: "2d"): {
    fillStyle: string | CanvasGradient | CanvasPattern;
    fillRect(x: number, y: number, w: number, h: number): void;
    imageSmoothingQuality: ImageSmoothingQuality;
    drawImage(image: never, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  } | null;
}

/** What it needs from a Tesseract worker. */
export interface ZoneWorker {
  setParameters(params: Record<string, string>): Promise<unknown>;
  recognize(image: never, options: object, output: { blocks: true; text: false }): Promise<{ data: { blocks: { paragraphs: { lines: { bbox: { y0: number; y1: number }; words: { text: string; confidence: number; bbox: { x0: number; x1: number } }[] }[] }[] }[] | null } }>;
}

const WHITELIST: Record<ZoneChars, string> = {
  digits: "0123456789,.-",
  date: "0123456789ABCDEFGJLMNOPRSTUVY -",
  any: "",
};

/** Page-segmentation modes, as Tesseract numbers them. */
const PSM_LINE = "7";
const PSM_BLOCK = "6";
const MARGIN = 24;

/**
 * Read every box. `source` is the page drawn `factor` times larger than the units `placement` is
 * in; `make` makes a blank canvas, and `input` turns one into what the worker reads.
 */
export async function recogniseZones<C extends CanvasLike>(
  worker: ZoneWorker,
  placement: Placement,
  source: C,
  factor: number,
  make: (w: number, h: number) => C,
  input: (canvas: C) => unknown | Promise<unknown>,
  onZone?: (done: number, total: number) => void,
  aborted?: () => void,
): Promise<Record<ZoneKey, Token[]>> {
  const out = {} as Record<ZoneKey, Token[]>;
  let done = 0;
  for (const key of ZONE_KEYS) {
    aborted?.();
    const z = ZONES[key];
    const box = zoneBox(placement, key);
    const sx = Math.max(0, Math.floor(box.x * factor));
    const sy = Math.max(0, Math.floor(box.y * factor));
    const sw = Math.min(source.width - sx, Math.ceil(box.w * factor));
    const sh = Math.min(source.height - sy, Math.ceil(box.h * factor));
    out[key] = [];
    if (sw > 4 && sh > 4) {
      const crop = make(sw + 2 * MARGIN, sh + 2 * MARGIN);
      const ctx = crop.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, crop.width, crop.height);
        ctx.drawImage(source as never, sx, sy, sw, sh, MARGIN, MARGIN, sw, sh);
        await worker.setParameters({
          tessedit_pageseg_mode: z.kind === "line" ? PSM_LINE : PSM_BLOCK,
          tessedit_char_whitelist: WHITELIST[z.chars],
          preserve_interword_spaces: "1",
        });
        const { data } = await worker.recognize((await input(crop)) as never, {}, { blocks: true, text: false });
        for (const block of data.blocks ?? []) {
          for (const para of block.paragraphs) {
            for (const line of para.lines) {
              for (const word of line.words) {
                if (!word.text.trim()) continue;
                out[key].push({
                  text: word.text,
                  x: (sx + word.bbox.x0 - MARGIN) / factor,
                  y: (sy + line.bbox.y0 - MARGIN) / factor,
                  w: Math.max(1, word.bbox.x1 - word.bbox.x0) / factor,
                  h: Math.max(1, line.bbox.y1 - line.bbox.y0) / factor,
                  page: placement.page,
                  conf: Math.max(0, Math.min(1, word.confidence / 100)),
                });
              }
            }
          }
        }
      }
    }
    onZone?.(++done, ZONE_KEYS.length);
  }
  return out;
}
