/**
 * HTML5 character reference encoding and decoding
 * (`encodeText`, `decodeText`, `createEncodeStream`, `createDecodeStream`).
 *
 * @module ttunlov:encoding/entities
 */

declare const $ttunlov_html_entities: Readonly<Record<string, string>>;

const HTML_ENCODE_PATTERN = /[&<>"']/gu;
const HTML_ENTITY_PATTERN = /&(?:#([0-9]+)|#[xX]([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]*));/gu;
const MAX_ENTITY_LOOKBACK_CHARS = 34;

const HTML_ESCAPE_REPLACEMENTS: Readonly<Record<string, string>> = {
  '"': "&quot;",
  "&": "&amp;",
  "'": "&#39;",
  "<": "&lt;",
  ">": "&gt;",
};

// HTML5 numeric character reference replacement table for 0x80..0x9F (Windows-1252).
const WINDOWS_1252_REPLACEMENTS: Readonly<Record<number, number>> = {
  0x80: 0x20ac,
  0x82: 0x201a,
  0x83: 0x0192,
  0x84: 0x201e,
  0x85: 0x2026,
  0x86: 0x2020,
  0x87: 0x2021,
  0x88: 0x02c6,
  0x89: 0x2030,
  0x8a: 0x0160,
  0x8b: 0x2039,
  0x8c: 0x0152,
  0x8e: 0x017d,
  0x91: 0x2018,
  0x92: 0x2019,
  0x93: 0x201c,
  0x94: 0x201d,
  0x95: 0x2022,
  0x96: 0x2013,
  0x97: 0x2014,
  0x98: 0x02dc,
  0x99: 0x2122,
  0x9a: 0x0161,
  0x9b: 0x203a,
  0x9c: 0x0153,
  0x9e: 0x017e,
  0x9f: 0x0178,
};

function decodeNumericCodePoint(codePoint: number): string {
  if (
    !Number.isFinite(codePoint) ||
    codePoint === 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return "\uFFFD";
  }
  const mapped = WINDOWS_1252_REPLACEMENTS[codePoint];
  return String.fromCodePoint(mapped ?? codePoint);
}

/**
 * Escapes the five core HTML special characters (`&`, `<`, `>`, `"`, `'`) into
 * HTML character references.
 *
 * @param text Plain text to escape for safe HTML text or attribute insertion.
 * @returns HTML-escaped string.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/entities";
 *
 * const escaped = encodeText('<a href="x">A & B</a>');
 * ```
 */
export function encodeText(text: string): string {
  return text.replaceAll(
    HTML_ENCODE_PATTERN,
    (character) => HTML_ESCAPE_REPLACEMENTS[character] ?? character,
  );
}

/**
 * Decodes HTML5 named character references, decimal numeric
 * references (`&#39;`), and hexadecimal numeric references (`&#x1F680;`).
 * Unknown entities pass through unchanged.
 *
 * @param encoded HTML string containing character references.
 * @returns Decoded plain text string.
 *
 * @example
 * ```ts
 * import { decodeText } from "ttunlov:encoding/entities";
 *
 * const decoded = decodeText("A &amp; B &mdash; &#x1F680;");
 * ```
 */
export function decodeText(encoded: string): string {
  if (!encoded.includes("&")) {
    return encoded;
  }
  return encoded.replaceAll(
    HTML_ENTITY_PATTERN,
    (fullMatch, decimalDigits?: string, hexDigits?: string, namedEntity?: string) => {
      if (decimalDigits !== undefined) {
        return decodeNumericCodePoint(Math.trunc(Number(decimalDigits)));
      }
      if (hexDigits !== undefined) {
        return decodeNumericCodePoint(Number.parseInt(hexDigits, 16));
      }
      if (namedEntity !== undefined && Object.hasOwn($ttunlov_html_entities, namedEntity)) {
        const decoded = $ttunlov_html_entities[namedEntity];
        if (decoded !== undefined) {
          return decoded;
        }
      }
      return fullMatch;
    },
  );
}

/**
 * Creates a `TransformStream` that incrementally escapes HTML special
 * characters in text chunks.
 *
 * @returns `TransformStream` escaping HTML entities in string chunks.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/entities";
 *
 * const stream = createEncodeStream();
 * ```
 */
export function createEncodeStream(): TransformStream<string, string> {
  return new TransformStream<string, string>({
    transform(chunk, controller: TransformStreamDefaultController<string>) {
      if (chunk.length > 0) {
        controller.enqueue(encodeText(chunk));
      }
    },
  });
}

/**
 * Creates a `TransformStream` that incrementally decodes HTML5 character
 * references across chunk boundaries, buffering any trailing incomplete `&...`
 * sequence until the next chunk or stream flush.
 *
 * @returns `TransformStream` decoding HTML5 entities in string chunks.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/entities";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, string> {
  let pendingTail = "";

  return new TransformStream<string, string>({
    transform(chunk, controller: TransformStreamDefaultController<string>) {
      if (chunk.length === 0) {
        return;
      }
      const combined = pendingTail + chunk;
      const lastAmpersandIndex = combined.lastIndexOf("&");
      let splitIndex = combined.length;

      if (
        lastAmpersandIndex !== -1 &&
        combined.length - lastAmpersandIndex <= MAX_ENTITY_LOOKBACK_CHARS &&
        !combined.slice(lastAmpersandIndex).includes(";")
      ) {
        splitIndex = lastAmpersandIndex;
      }

      if (splitIndex > 0) {
        controller.enqueue(decodeText(combined.slice(0, splitIndex)));
      }
      pendingTail = combined.slice(splitIndex);
    },
    flush(controller: TransformStreamDefaultController<string>) {
      if (pendingTail.length > 0) {
        const trailing = pendingTail;
        pendingTail = "";
        controller.enqueue(decodeText(trailing));
      }
    },
  });
}
