/**
 * Static and in-memory file routing directives
 * (`defineConstantFile`, `defineStaticFile`, `defineStaticDirectory`).
 *
 * @module ttunlov:webapp/vfs
 */

import type { FileSystemMetadata, ReadableFileSystem } from "ttunlov:io/types";
import type { Route } from "ttunlov:webapp/router";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import {
  FileSystemIsDirectoryError,
  FileSystemNotDirectoryError,
  FileSystemNotFoundError,
  FileSystemPathEscapeError,
} from "ttunlov:io/errors";
import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";
import { createReadableVirtualFileSystem } from "ttunlov:io/vfs";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { test as testGlob } from "ttunlov:text/glob";
import { getContentType } from "ttunlov:text/media-types";
import { createHeadersFromInput, STATIC_DIRECTORY_SOURCE } from "ttunlov:webapp/_internal/shared";
import { defineEndpoint } from "ttunlov:webapp/router";

/**
 * Configuration options for `defineConstantFile()`.
 *
 * @example
 * ```ts
 * import type { ConstantFileOptions } from "ttunlov:webapp/vfs";
 *
 * const options: ConstantFileOptions = {
 *   content: "User-agent: *\nAllow: /\n",
 * };
 * ```
 */
export interface ConstantFileOptions {
  /** Static response payload served on every `GET` request. */
  readonly content: BodyInit;
  /**
   * Optional explicit `Content-Type` header.
   *
   * @default media type inferred from route `path`
   */
  readonly contentType?: string;
  /** Optional extra HTTP headers applied to the response. */
  readonly headers?:
    | Headers
    | Readonly<Record<string, string>>
    | readonly (readonly [string, string])[];
}

/**
 * Configuration options for `defineStaticDirectory()`.
 *
 * @example
 * ```ts
 * import * as EMBEDDED_FILE_SYSTEM from "ttunlov:io/embedded";
 * import type { StaticDirectoryOptions } from "ttunlov:webapp/vfs";
 *
 * const options: StaticDirectoryOptions = {
 *   directoryPath: "public/assets",
 *   fileSystem: EMBEDDED_FILE_SYSTEM,
 *   glob: "**\/*.{js,css,woff2}",
 * };
 * ```
 */
export interface StaticDirectoryOptions {
  /** Optional subdirectory inside `fileSystem` to confine this route to. */
  readonly directoryPath?: string;
  /** Backing `ReadableFileSystem` (automatically path-confined via `createReadableVirtualFileSystem()`). */
  readonly fileSystem: ReadableFileSystem;
  /** Optional glob pattern restricting which relative file paths may be served. */
  readonly glob?: string;
  /** Optional extra HTTP headers applied to every served file response. */
  readonly headers?:
    | Headers
    | Readonly<Record<string, string>>
    | readonly (readonly [string, string])[];
  /** Optional index filename (for example `"index.html"`) served when a request targets the root or a subdirectory. */
  readonly indexFile?: string;
}

/**
 * Configuration options for `defineStaticFile()`.
 *
 * @example
 * ```ts
 * import * as EMBEDDED_FILE_SYSTEM from "ttunlov:io/embedded";
 * import type { StaticFileOptions } from "ttunlov:webapp/vfs";
 *
 * const options: StaticFileOptions = {
 *   filePath: "public/favicon.ico",
 *   fileSystem: EMBEDDED_FILE_SYSTEM,
 * };
 * ```
 */
export interface StaticFileOptions {
  /**
   * Optional explicit `Content-Type` header.
   *
   * @default media type inferred from `filePath` or route `path`
   */
  readonly contentType?: string;
  /** File path resolved inside `fileSystem`. */
  readonly filePath: string;
  /** Backing `ReadableFileSystem` (such as `ttunlov:io/embedded`, `ttunlov:io/filesystem`, `ttunlov:io/memory`, or `ttunlov:io/vfs`). */
  readonly fileSystem: ReadableFileSystem;
  /** Optional extra HTTP headers applied to the response. */
  readonly headers?:
    | Headers
    | Readonly<Record<string, string>>
    | readonly (readonly [string, string])[];
}

const DEFAULT_CONTENT_TYPE = "application/octet-stream";

function determineContentLength(content: BodyInit): number | undefined {
  if (typeof content === "string") {
    return encodeUTF8Text(content).byteLength;
  }
  if (content instanceof ArrayBuffer || ArrayBuffer.isView(content)) {
    return content.byteLength;
  }
  if (typeof Blob !== "undefined" && content instanceof Blob) {
    return content.size;
  }
  if (typeof URLSearchParams !== "undefined" && content instanceof URLSearchParams) {
    return encodeUTF8Text(content.toString()).byteLength;
  }
  return undefined;
}

function buildStaticHeaders(
  contentType: string,
  contentLength: number | undefined,
  extraHeaders?:
    | Headers
    | Readonly<Record<string, string>>
    | readonly (readonly [string, string])[],
): Headers {
  const headers = createHeadersFromInput(extraHeaders);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", contentType);
  }
  if (contentLength !== undefined && !headers.has("Content-Length")) {
    headers.set("Content-Length", contentLength.toString());
  }
  return headers;
}

function isIgnorableLookupError(error: unknown): boolean {
  return (
    error instanceof FileSystemNotFoundError ||
    error instanceof FileSystemPathEscapeError ||
    error instanceof FileSystemIsDirectoryError ||
    error instanceof FileSystemNotDirectoryError
  );
}

async function statOrUndefined(
  fileSystem: ReadableFileSystem,
  filePath: string,
): Promise<FileSystemMetadata | undefined> {
  try {
    return await fileSystem.stat(filePath);
  } catch (thrownError) {
    if (isIgnorableLookupError(thrownError)) {
      return undefined;
    }
    throw thrownError;
  }
}

function normalizeRelativeFilePath(rawPath: string): string {
  return rawPath.replaceAll(/^\/+|\/+$/gu, "");
}

function buildDirectoryRoutePattern(basePath: string): string {
  const trimmed = normalizeRelativeFilePath(basePath);
  return trimmed.length === 0 ? "/*" : `/${trimmed}{/*}?`;
}

function buildStaticResponse(
  method: string,
  headers: Headers,
  createBody: () => BodyInit,
): Response {
  return new Response(method === HTTP_METHOD.head ? null : createBody(), { headers });
}

/**
 * Defines a `GET`/`HEAD` route that serves an in-memory constant payload with
 * inferred `Content-Type` and `Content-Length` headers.
 *
 * @param path Pathname pattern (for example `"/robots.txt"`).
 * @param options Constant payload, optional `contentType`, and optional `headers`.
 * @returns Compiled `Route` entry.
 *
 * @example
 * ```ts
 * import { defineConstantFile } from "ttunlov:webapp/vfs";
 *
 * const robotsRoute = defineConstantFile("/robots.txt", {
 *   content: "User-agent: *\nAllow: /\n",
 * });
 * ```
 */
export function defineConstantFile<const Path extends string>(
  path: Path,
  options: ConstantFileOptions,
): Route<Path> {
  const contentType = options.contentType ?? getContentType(path) ?? DEFAULT_CONTENT_TYPE;
  const contentLength = determineContentLength(options.content);

  return defineEndpoint(path, ({ request }): Response | undefined => {
    if (request.method !== HTTP_METHOD.get && request.method !== HTTP_METHOD.head) {
      return undefined;
    }
    const headers = buildStaticHeaders(contentType, contentLength, options.headers);
    return buildStaticResponse(request.method, headers, () => options.content);
  });
}

/**
 * Defines a `GET`/`HEAD` route that streams static files from a directory
 * inside a `ReadableFileSystem`. Automatically wraps `options.fileSystem` in a
 * path-confined `ReadableVirtualFileSystem` to block `..` directory traversal,
 * supports optional `glob` filtering and `indexFile` resolution, and falls
 * through (`undefined`) on missing, disallowed, or escaped paths.
 *
 * @param basePath URL pathname prefix (for example `"/assets"` or `"/"`).
 * @param options Backing `fileSystem`, optional `directoryPath`, `glob`, `indexFile`, and `headers`.
 * @returns Compiled `Route` entry.
 *
 * @example
 * ```ts
 * import * as EMBEDDED_FILE_SYSTEM from "ttunlov:io/embedded";
 * import { defineStaticDirectory } from "ttunlov:webapp/vfs";
 *
 * const assetsRoute = defineStaticDirectory("/assets", {
 *   directoryPath: "public/assets",
 *   fileSystem: EMBEDDED_FILE_SYSTEM,
 *   glob: "**\/*.{js,css,woff2}",
 * });
 * ```
 */
export function defineStaticDirectory(basePath: string, options: StaticDirectoryOptions): Route {
  const routePattern = buildDirectoryRoutePattern(basePath);
  const confinedVFS = createReadableVirtualFileSystem({
    fileSystem: options.fileSystem,
    ...(options.directoryPath === undefined ? {} : { path: options.directoryPath }),
  });

  const route = defineEndpoint(
    routePattern,
    async ({ match, request }): Promise<Response | undefined> => {
      if (request.method !== HTTP_METHOD.get && request.method !== HTTP_METHOD.head) {
        return undefined;
      }

      const rawCaptured = match.pathname.groups["0"] ?? "";
      let decodedRelative: string;
      try {
        decodedRelative = decodeURIComponent(rawCaptured);
      } catch {
        return undefined;
      }

      const isDirectoryRequest = decodedRelative.length === 0 || decodedRelative.endsWith("/");
      const normalizedPath = normalizeRelativeFilePath(decodedRelative);
      let targetPath = normalizedPath;
      let metadata = isDirectoryRequest
        ? undefined
        : await statOrUndefined(confinedVFS, targetPath);

      if (isDirectoryRequest || metadata?.kind === FILE_SYSTEM_ENTRY_KIND.directory) {
        if (options.indexFile === undefined) {
          return undefined;
        }
        targetPath =
          normalizedPath.length === 0
            ? options.indexFile
            : `${normalizedPath}/${options.indexFile}`;
        metadata = await statOrUndefined(confinedVFS, targetPath);
      }

      if (metadata?.kind !== FILE_SYSTEM_ENTRY_KIND.file) {
        return undefined;
      }

      if (options.glob !== undefined && !testGlob(options.glob, targetPath)) {
        return undefined;
      }

      const contentType = getContentType(targetPath) ?? DEFAULT_CONTENT_TYPE;
      const headers = buildStaticHeaders(contentType, metadata.sizeBytes, options.headers);
      return buildStaticResponse(request.method, headers, () =>
        confinedVFS.openReadStream(targetPath),
      );
    },
  );

  return {
    ...route,
    [STATIC_DIRECTORY_SOURCE]: {
      fileSystem: confinedVFS,
      ...(options.glob === undefined ? {} : { glob: options.glob }),
    },
  } as Route;
}

/**
 * Defines a `GET`/`HEAD` route that streams a single file from a
 * `ReadableFileSystem` with inferred `Content-Type` and `Content-Length`.
 * Falls through (`undefined`) when the file is missing or is a directory.
 *
 * @param path Pathname pattern (for example `"/favicon.ico"`).
 * @param options Backing `fileSystem`, target `filePath`, and optional headers.
 * @returns Compiled `Route` entry.
 *
 * @example
 * ```ts
 * import * as EMBEDDED_FILE_SYSTEM from "ttunlov:io/embedded";
 * import { defineStaticFile } from "ttunlov:webapp/vfs";
 *
 * const faviconRoute = defineStaticFile("/favicon.ico", {
 *   filePath: "public/favicon.ico",
 *   fileSystem: EMBEDDED_FILE_SYSTEM,
 * });
 * ```
 */
export function defineStaticFile<const Path extends string>(
  path: Path,
  options: StaticFileOptions,
): Route<Path> {
  const contentType =
    options.contentType ??
    getContentType(options.filePath) ??
    getContentType(path) ??
    DEFAULT_CONTENT_TYPE;

  return defineEndpoint(path, async ({ request }): Promise<Response | undefined> => {
    if (request.method !== HTTP_METHOD.get && request.method !== HTTP_METHOD.head) {
      return undefined;
    }

    const metadata = await statOrUndefined(options.fileSystem, options.filePath);
    if (metadata?.kind !== FILE_SYSTEM_ENTRY_KIND.file) {
      return undefined;
    }

    const headers = buildStaticHeaders(contentType, metadata.sizeBytes, options.headers);
    return buildStaticResponse(request.method, headers, () =>
      options.fileSystem.openReadStream(options.filePath),
    );
  });
}
