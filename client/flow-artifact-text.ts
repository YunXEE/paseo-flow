import { decode, fromUint8Array, toUint8Array } from "js-base64";

type Encoding = "utf-8" | "utf-16le" | "utf-16be";
/** Where a piecewise read stopped: the encoding, the bytes of a cut character, and the text after the last line break. */
export type TextCursor = { encoding?: Encoding; pending: Uint8Array; rest: string };
export const emptyText: TextCursor = { pending: new Uint8Array(0), rest: "" };

function join(a: Uint8Array, b: Uint8Array) {
  if (!a.length) return b;
  const bytes = new Uint8Array(a.length + b.length);
  bytes.set(a);
  bytes.set(b, a.length);
  return bytes;
}

/** The length of the prefix that ends on a whole UTF-8 character. */
function wholeUtf8(bytes: Uint8Array) {
  for (let i = bytes.length - 1; i >= 0 && i >= bytes.length - 4; i--) {
    const byte = bytes[i];
    if ((byte & 0xc0) === 0x80) continue;
    const size = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return i + size > bytes.length ? i : bytes.length;
  }
  return bytes.length;
}

// Native clients may have a TextDecoder that only supports UTF-8.
function utf16(bytes: Uint8Array, little: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: string[] = [];
  for (let offset = 0; offset + 1 < bytes.length;) {
    const units = new Uint16Array(Math.min(8192, Math.floor((bytes.length - offset) / 2)));
    for (let i = 0; i < units.length; i++, offset += 2) units[i] = view.getUint16(offset, little);
    parts.push(String.fromCharCode(...units));
  }
  return parts.join("");
}

/**
 * Decodes the next piece of a text snapshot. A character cut at the end of the piece waits for the
 * next piece, and so does the text after the last line break, so each piece ends on a whole line.
 * A piece without any line break is returned as it is. `last` returns everything that is left.
 */
export function nextText(cursor: TextCursor, chunk: string, last: boolean): { text: string; cursor: TextCursor } {
  let bytes = join(cursor.pending, toUint8Array(chunk));
  let encoding = cursor.encoding;
  if (!encoding) {
    if (bytes.length < 3 && !last) return { text: "", cursor: { ...cursor, pending: bytes } };
    if (bytes[0] === 0xff && bytes[1] === 0xfe) { encoding = "utf-16le"; bytes = bytes.subarray(2); }
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) { encoding = "utf-16be"; bytes = bytes.subarray(2); }
    else {
      encoding = "utf-8";
      if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
    }
  }
  let size: number, decoded: string;
  if (encoding === "utf-8") {
    size = last ? bytes.length : wholeUtf8(bytes);
    decoded = decode(fromUint8Array(bytes.subarray(0, size)));
  } else {
    const little = encoding === "utf-16le";
    size = bytes.length - bytes.length % 2;
    // The first half of a surrogate pair also waits for the next piece.
    if (!last && size >= 2) {
      const unit = little ? bytes[size - 2] | bytes[size - 1] << 8 : bytes[size - 2] << 8 | bytes[size - 1];
      if (unit >= 0xd800 && unit <= 0xdbff) size -= 2;
    }
    decoded = utf16(bytes.subarray(0, size), little);
    if (last && bytes.length % 2) { decoded += "\uFFFD"; size = bytes.length; }
  }
  let text = cursor.rest + decoded, rest = "";
  if (!last) {
    const end = text.lastIndexOf("\n") + 1;
    if (end > 0) { rest = text.slice(end); text = text.slice(0, end); }
  }
  return { text, cursor: { encoding, pending: bytes.slice(size), rest } };
}

/** Decodes a whole snapshot: UTF-8, or UTF-16 with a byte order mark. */
export function decodeArtifactText(base64: string): string {
  return nextText(emptyText, base64, true).text;
}
