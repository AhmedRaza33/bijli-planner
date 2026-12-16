// Which files can be read: PDF, JPG and PNG, checked by their first bytes as well as their name,
// so a renamed file is caught before anything tries to open it.

export type BillFileKind = "pdf" | "jpeg" | "png";

export const MAX_BYTES = 15 * 1024 * 1024;
export const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

const BY_EXTENSION: Record<string, BillFileKind> = { pdf: "pdf", jpg: "jpeg", jpeg: "jpeg", png: "png" };
const BY_TYPE: Record<string, BillFileKind> = { "application/pdf": "pdf", "image/jpeg": "jpeg", "image/jpg": "jpeg", "image/png": "png" };

/** What the file says it is, by its name or its type. */
export function claimedKind(name: string, type: string): BillFileKind | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return BY_EXTENSION[ext] ?? BY_TYPE[type.toLowerCase()] ?? null;
}

/** What the file is, by its first bytes. */
export function sniffKind(head: Uint8Array): BillFileKind | null {
  if (head.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b)) return "png";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  // A PDF's "%PDF-" may come after a little junk; readers allow up to 1024 bytes.
  const limit = Math.min(head.length - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) return "pdf";
  }
  return null;
}

export type FileCheck = { ok: true; kind: BillFileKind } | { ok: false; error: string };

export function checkBillFile(file: { name: string; type: string; size: number }, head: Uint8Array): FileCheck {
  if (file.size === 0) return { ok: false, error: "This file is empty." };
  if (file.size > MAX_BYTES) return { ok: false, error: `This file is ${(file.size / 1024 / 1024).toFixed(1)} MB. Bills up to 15 MB can be read: try a smaller scan, or a photo of the page.` };
  const claimed = claimedKind(file.name, file.type);
  const actual = sniffKind(head);
  if (!claimed) {
    const heic = /\.(heic|heif)$/i.test(file.name) || /heic|heif/i.test(file.type);
    return { ok: false, error: heic ? "This is a HEIC photo. Save it as JPG (most phones can share a photo as JPG) and try again." : "Only PDF, JPG and PNG files can be read." };
  }
  if (!actual) return { ok: false, error: `This file is named as a ${claimed.toUpperCase()} but isn't one inside. Try the original file.` };
  return { ok: true, kind: actual };
}
