/**
 * Native OS open, save, and directory picker wrappers and filter serialization helpers.
 *
 * @module
 * @internal
 */

import type {
  DirectoryPickerOptions,
  FilePickerFilter,
  OpenFilePickerOptions,
  OpenFilesPickerOptions,
  SaveFilePickerOptions,
  WellKnownPickerDirectory,
} from "ttunlov:app/_dialogs/types";
import { DialogError } from "ttunlov:app/_dialogs/types";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

declare const $ttunlov_app_pickers_bridge: __TtunlovHostChannelBridge;

const pickersChannel = $ttunlov_create_host_channel($ttunlov_app_pickers_bridge, {
  defaultErrorName: "DialogError",
  errorConstructors: { DialogError, UnsupportedPlatformError },
});

interface NativePickerPathResponse {
  readonly path?: string;
}

interface NativePickerPathsResponse {
  readonly paths?: readonly string[];
}

interface NativePickerFileType {
  readonly accept: Record<string, string[]>;
  readonly description?: string;
}

function normalizeFilterExtensions(extensions: readonly string[]): string[] {
  const normalized: string[] = [];
  for (let index = 0; index < extensions.length; index += 1) {
    const extension = extensions[index];
    if (extension !== undefined && extension.length > 0) {
      normalized.push(extension.startsWith(".") ? extension : `.${extension}`);
    }
  }
  return normalized;
}

function serializePickerFilters(filters: readonly FilePickerFilter[]): NativePickerFileType[] {
  const serialized: NativePickerFileType[] = [];
  for (let index = 0; index < filters.length; index += 1) {
    const filter = filters[index];
    if (filter === undefined) {
      continue;
    }
    const extensions = normalizeFilterExtensions(filter.extensions);
    const accept: Record<string, string[]> = {};
    if (filter.mimeTypes !== undefined && filter.mimeTypes.length > 0) {
      for (let mimeIndex = 0; mimeIndex < filter.mimeTypes.length; mimeIndex += 1) {
        const mimeType = filter.mimeTypes[mimeIndex];
        if (mimeType !== undefined && mimeType.length > 0) {
          accept[mimeType] = extensions;
        }
      }
    } else {
      accept["application/octet-stream"] = extensions;
    }
    if (filter.description === undefined) {
      serialized.push({ accept });
    } else {
      serialized.push({ description: filter.description, accept });
    }
  }
  return serialized;
}

function buildPickerPayload(
  options:
    | {
        readonly excludeAllFilesFilter?: boolean;
        readonly filters?: readonly FilePickerFilter[];
        readonly id?: string;
        readonly startingDirectory?: WellKnownPickerDirectory | string;
        readonly suggestedName?: string;
      }
    | undefined,
  extra?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...extra };
  if (options === undefined) {
    return payload;
  }
  if (options.startingDirectory !== undefined) {
    payload["startIn"] = options.startingDirectory;
  }
  if (options.filters !== undefined) {
    payload["types"] = serializePickerFilters(options.filters);
  }
  if (options.excludeAllFilesFilter !== undefined) {
    payload["excludeAcceptAllOption"] = options.excludeAllFilesFilter;
  }
  if (options.suggestedName !== undefined) {
    payload["suggestedName"] = options.suggestedName;
  }
  if (options.id !== undefined) {
    payload["id"] = options.id;
  }
  return payload;
}

function isAbortError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  return (error as { readonly name?: unknown }).name === "AbortError";
}

function toPickerDialogError(error: unknown): DialogError | UnsupportedPlatformError {
  if (error instanceof DialogError || error instanceof UnsupportedPlatformError) {
    return error;
  }
  const message =
    typeof error === "object" &&
    error !== null &&
    typeof (error as { readonly message?: unknown }).message === "string"
      ? (error as { readonly message: string }).message
      : "File picker failed";
  return new DialogError(message, { cause: error });
}

/**
 * Displays a native OS single-file open dialog.
 *
 * @param options Optional starting directory, filters, and persistence identifier.
 * @returns Promise resolving to the selected file path, or `null` if cancelled.
 * @throws `DialogError` When the native picker fails or cannot be presented.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { pickOpenFile } from "ttunlov:app/dialogs";
 *
 * const selectedPath = await pickOpenFile({
 *   startingDirectory: "documents",
 *   filters: [{ description: "JSON Files", extensions: [".json"] }],
 * });
 * if (selectedPath !== null) {
 *   console.log(`Selected: ${selectedPath}`);
 * }
 * ```
 */
export async function pickOpenFile(options?: OpenFilePickerOptions): Promise<string | null> {
  try {
    const response = await pickersChannel.callAsync<NativePickerPathsResponse>(
      "show_open_file_picker",
      buildPickerPayload(options, { multiple: false }),
    );
    const firstPath = response.paths?.[0];
    return typeof firstPath === "string" ? firstPath : null;
  } catch (error: unknown) {
    if (isAbortError(error)) {
      return null;
    }
    throw toPickerDialogError(error);
  }
}

/**
 * Displays a native OS multi-file open dialog.
 *
 * @param options Optional starting directory, filters, and persistence identifier.
 * @returns Promise resolving to the selected file paths, or an empty array if cancelled.
 * @throws `DialogError` When the native picker fails or cannot be presented.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { pickOpenFiles } from "ttunlov:app/dialogs";
 *
 * const selectedPaths = await pickOpenFiles({
 *   startingDirectory: "pictures",
 *   filters: [{ description: "Images", extensions: [".png", ".jpg"] }],
 * });
 * console.log(`Selected ${selectedPaths.length} files`);
 * ```
 */
export async function pickOpenFiles(options?: OpenFilesPickerOptions): Promise<string[]> {
  try {
    const response = await pickersChannel.callAsync<NativePickerPathsResponse>(
      "show_open_file_picker",
      buildPickerPayload(options, { multiple: true }),
    );
    return response.paths === undefined ? [] : [...response.paths];
  } catch (error: unknown) {
    if (isAbortError(error)) {
      return [];
    }
    throw toPickerDialogError(error);
  }
}

/**
 * Displays a native OS file save dialog.
 *
 * @param options Optional starting directory, filters, suggested filename, and persistence identifier.
 * @returns Promise resolving to the chosen destination path, or `null` if cancelled.
 * @throws `DialogError` When the native picker fails or cannot be presented.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { pickSaveFile } from "ttunlov:app/dialogs";
 *
 * const targetPath = await pickSaveFile({
 *   suggestedName: "report.json",
 *   filters: [{ description: "JSON Files", extensions: [".json"] }],
 * });
 * if (targetPath !== null) {
 *   console.log(`Saving to: ${targetPath}`);
 * }
 * ```
 */
export async function pickSaveFile(options?: SaveFilePickerOptions): Promise<string | null> {
  try {
    const response = await pickersChannel.callAsync<NativePickerPathResponse>(
      "show_save_file_picker",
      buildPickerPayload(options),
    );
    return typeof response.path === "string" ? response.path : null;
  } catch (error: unknown) {
    if (isAbortError(error)) {
      return null;
    }
    throw toPickerDialogError(error);
  }
}

/**
 * Displays a native OS directory selection dialog.
 *
 * @param options Optional starting directory and persistence identifier.
 * @returns Promise resolving to the selected directory path, or `null` if cancelled.
 * @throws `DialogError` When the native picker fails or cannot be presented.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { pickDirectory } from "ttunlov:app/dialogs";
 *
 * const directoryPath = await pickDirectory({
 *   startingDirectory: "documents",
 * });
 * if (directoryPath !== null) {
 *   console.log(`Selected directory: ${directoryPath}`);
 * }
 * ```
 */
export async function pickDirectory(options?: DirectoryPickerOptions): Promise<string | null> {
  try {
    const response = await pickersChannel.callAsync<NativePickerPathResponse>(
      "show_directory_picker",
      buildPickerPayload(options),
    );
    return typeof response.path === "string" ? response.path : null;
  } catch (error: unknown) {
    if (isAbortError(error)) {
      return null;
    }
    throw toPickerDialogError(error);
  }
}
