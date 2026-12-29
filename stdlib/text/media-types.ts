/**
 * `ttunlov:text/media-types`: Constant-time media-type, `Content-Type`,
 * and file-extension lookups (`getMediaType`, `getContentType`,
 * `getExtension`, `isTextMediaType`) backed by the build-time `mime_guess`
 * database.
 */

declare const $ttunlov_mime_guess_entries: readonly (readonly [string, readonly string[]])[];

const EXTENSION_TO_MEDIA_TYPE: ReadonlyMap<string, string> = (() => {
  const table = new Map<string, string>();
  for (let index = 0; index < $ttunlov_mime_guess_entries.length; index += 1) {
    const entry = $ttunlov_mime_guess_entries[index];
    if (entry === undefined) {
      continue;
    }
    const [extension, mediaTypes] = entry;
    const primaryMediaType = mediaTypes[0];
    if (primaryMediaType !== undefined) {
      table.set(extension, primaryMediaType);
    }
  }
  return table;
})();

const MEDIA_TYPE_TO_EXTENSION: ReadonlyMap<string, string> = (() => {
  const table = new Map<string, string>();
  for (let index = 0; index < $ttunlov_mime_guess_entries.length; index += 1) {
    const entry = $ttunlov_mime_guess_entries[index];
    if (entry === undefined) {
      continue;
    }
    const [extension, mediaTypes] = entry;
    const dottedExtension = `.${extension}`;
    for (let typeIndex = 0; typeIndex < mediaTypes.length; typeIndex += 1) {
      const mediaType = mediaTypes[typeIndex];
      if (mediaType !== undefined && !table.has(mediaType)) {
        table.set(mediaType, dottedExtension);
      }
    }
  }
  return table;
})();

function extractEssence(mediaType: string): string {
  const semicolonIndex = mediaType.indexOf(";");
  const rawEssence = semicolonIndex === -1 ? mediaType : mediaType.slice(0, semicolonIndex);
  return rawEssence.trim().toLowerCase();
}

function isMediaTypeEssence(candidate: string): boolean {
  const slashIndex = candidate.indexOf("/");
  if (slashIndex <= 0 || slashIndex === candidate.length - 1) {
    return false;
  }
  return candidate.indexOf("/", slashIndex + 1) === -1 && candidate.indexOf("\\") === -1;
}

function extractNormalizedExtension(pathOrExtension: string): string | undefined {
  const trimmed = pathOrExtension.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const lastForwardSlash = trimmed.lastIndexOf("/");
  const lastBackSlash = trimmed.lastIndexOf("\\");
  const lastSeparator = lastForwardSlash > lastBackSlash ? lastForwardSlash : lastBackSlash;
  const basename = lastSeparator === -1 ? trimmed : trimmed.slice(lastSeparator + 1);

  if (basename.length === 0) {
    return undefined;
  }

  const lastDot = basename.lastIndexOf(".");
  if (lastDot !== -1) {
    if (lastDot === basename.length - 1) {
      return undefined;
    }
    return basename.slice(lastDot + 1).toLowerCase();
  }

  if (lastSeparator !== -1) {
    return undefined;
  }

  return basename.toLowerCase();
}

/**
 * Returns `true` when `mediaType` is a UTF-8 textual media type (`text/*`,
 * JSON, XML, or `+json` / `+xml` structured suffixes) in constant time.
 *
 * @param mediaType Bare media type or full `Content-Type` header value.
 * @returns `true` for textual media types, `false` for binary types.
 *
 * @example
 * ```ts
 * import { isTextMediaType } from "ttunlov:text/media-types";
 *
 * console.log(isTextMediaType("application/json")); // true
 * console.log(isTextMediaType("image/png"));        // false
 * ```
 */
export function isTextMediaType(mediaType: string): boolean {
  const essence = extractEssence(mediaType);
  return (
    essence.startsWith("text/") ||
    essence.endsWith("/json") ||
    essence.endsWith("+json") ||
    essence.endsWith("/xml") ||
    essence.endsWith("+xml")
  );
}

/**
 * Resolves a file path, filename, dotted extension, or bare extension to its
 * bare media-type essence in constant time, returning `undefined` when
 * unrecognized.
 *
 * @param pathOrExtension File path, filename, `.ext`, or bare extension.
 * @returns Bare media type (without parameters), or `undefined`.
 *
 * @example
 * ```ts
 * import { getMediaType } from "ttunlov:text/media-types";
 *
 * console.log(getMediaType("/assets/app.js")); // "text/javascript"
 * console.log(getMediaType(".wasm"));          // "application/wasm"
 * ```
 */
export function getMediaType(pathOrExtension: string): string | undefined {
  const extension = extractNormalizedExtension(pathOrExtension);
  if (extension === undefined) {
    return undefined;
  }
  return EXTENSION_TO_MEDIA_TYPE.get(extension);
}

/**
 * Resolves a file path, filename, extension, or bare media type to a full HTTP
 * `Content-Type` header value in constant time, appending `; charset=utf-8`
 * for textual media types. Returns `undefined` when unrecognized.
 *
 * @param pathOrExtensionOrMediaType Path, filename, extension, or media type.
 * @returns HTTP `Content-Type` header value, or `undefined`.
 *
 * @example
 * ```ts
 * import { getContentType } from "ttunlov:text/media-types";
 *
 * console.log(getContentType("index.html")); // "text/html; charset=utf-8"
 * console.log(getContentType("logo.png"));   // "image/png"
 * ```
 */
export function getContentType(pathOrExtensionOrMediaType: string): string | undefined {
  const fromPath = getMediaType(pathOrExtensionOrMediaType);
  if (fromPath !== undefined) {
    return isTextMediaType(fromPath) ? `${fromPath}; charset=utf-8` : fromPath;
  }

  const essence = extractEssence(pathOrExtensionOrMediaType);
  if (!isMediaTypeEssence(essence)) {
    return undefined;
  }
  return isTextMediaType(essence) ? `${essence}; charset=utf-8` : essence;
}

/**
 * Resolves a bare media type or parameterized `Content-Type` header value to
 * its canonical dotted file extension in constant time, returning `undefined`
 * when unrecognized.
 *
 * @param mediaType Bare media type or `Content-Type` header value.
 * @returns Canonical dotted extension (for example `".htm"`), or `undefined`.
 *
 * @example
 * ```ts
 * import { getExtension } from "ttunlov:text/media-types";
 *
 * console.log(getExtension("text/html; charset=utf-8")); // ".htm"
 * console.log(getExtension("application/wasm"));         // ".wasm"
 * ```
 */
export function getExtension(mediaType: string): string | undefined {
  const essence = extractEssence(mediaType);
  return MEDIA_TYPE_TO_EXTENSION.get(essence);
}
