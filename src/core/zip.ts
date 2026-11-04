import { unzipSync, zipSync } from "fflate";

const MEDIA_DIR = "media/";
const MEDIA_INDEX = "media/mediaInfo.dat";
const INTERNAL_MEDIA = /\.spi$/i;
const UNSAFE_NAME = /[\p{Cc}\\]|(^|\/)\.\.?(\/|$)/u;
const MAX_NOTE_DATA_BYTES = 256 * 1024 * 1024;
const MAX_ATTACHMENT_BYTES = 512 * 1024 * 1024;

export const isMediaEntry = (name: string): boolean => name.startsWith(MEDIA_DIR) && name !== MEDIA_INDEX;

export const isAttachmentEntry = (name: string): boolean =>
  isMediaEntry(name) && !name.endsWith("/") && !INTERNAL_MEDIA.test(name) && !UNSAFE_NAME.test(name.slice(MEDIA_DIR.length));

// fflate allocates what each entry says it unpacks to, and never more, so checking the declared sizes caps memory
// for crafted notes.
function checkSize(size: number, max: number): void {
  if (size > max) throw new Error(`This note is too large to open (over ${max / 1024 / 1024} MB unpacked).`);
}

export function stripMedia(sdocx: Uint8Array): Uint8Array {
  let total = 0;
  const kept = unzipSync(sdocx, {
    filter: (file) => {
      if (isMediaEntry(file.name) || file.name.endsWith("/")) return false;
      total += file.originalSize;
      checkSize(total, MAX_NOTE_DATA_BYTES);
      return true;
    },
  });
  return zipSync(kept, { level: 0 });
}

export function listZipAttachments(sdocx: Uint8Array): { name: string; size: number }[] {
  const found: { name: string; size: number }[] = [];
  unzipSync(sdocx, {
    filter: (file) => {
      if (isAttachmentEntry(file.name)) found.push({ name: file.name.slice(MEDIA_DIR.length), size: file.originalSize });
      return false;
    },
  });
  return found;
}

export function readZipAttachment(sdocx: Uint8Array, file: string): Uint8Array | undefined {
  const name = MEDIA_DIR + file;
  if (!isAttachmentEntry(name)) return undefined;
  return unzipSync(sdocx, {
    filter: (entry) => {
      if (entry.name !== name) return false;
      checkSize(entry.originalSize, MAX_ATTACHMENT_BYTES);
      return true;
    },
  })[name];
}

export function readSmallEntry(sdocx: Uint8Array, name: string, maxBytes: number): Uint8Array | undefined {
  return unzipSync(sdocx, { filter: (entry) => entry.name === name && entry.originalSize <= maxBytes })[name];
}
