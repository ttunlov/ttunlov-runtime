/**
 * Installs global native OS file and directory pickers (`showOpenFilePicker`,
 * `showSaveFilePicker`, `showDirectoryPicker`) backed by `$ttunlov_app_pickers_bridge`.
 *
 * @module ttunlov:web/pickers
 * @internal
 */

import { basename } from "ttunlov:platform/path";

declare const $ttunlov_app_pickers_bridge: __TtunlovHostChannelBridge;

/** Native host bridge contract for native OS file and directory picker RPC calls. */
export interface WebPickersNativeBridge {
  app_pickers_call(operation: string, payloadJSON: string): string;
}

interface PickerGlobalTarget {
  showDirectoryPicker: unknown;
  showOpenFilePicker: unknown;
  showSaveFilePicker: unknown;
}

interface PickerPathResponse {
  readonly path: string;
}

interface PickerPathsResponse {
  readonly paths: readonly string[];
}

interface DiskHandleDescriptor {
  readonly kind: "file" | "directory";
  readonly name: string;
  readonly path: string;
  readonly source: "disk";
}

const OPEN_PICKER_OPTION_KEYS = ["multiple", "excludeAcceptAllOption", "id", "types"] as const;
const SAVE_PICKER_OPTION_KEYS = ["suggestedName", "excludeAcceptAllOption", "id", "types"] as const;
const DIRECTORY_PICKER_OPTION_KEYS = ["mode", "id"] as const;

let cachedPickersChannel: __TtunlovHostChannel | undefined;

function getPickersChannel(): __TtunlovHostChannel {
  cachedPickersChannel ??= $ttunlov_create_host_channel($ttunlov_app_pickers_bridge, {
    defaultErrorName: "UnknownError",
  });
  return cachedPickersChannel;
}

function serializeStartIn(startIn: WellKnownDirectory | FileSystemHandle | undefined): unknown {
  if (startIn === undefined) {
    return undefined;
  }
  if (typeof startIn === "string") {
    return startIn;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- internal handle instances carry handleDescriptor
  return (startIn as unknown as { handleDescriptor?: unknown }).handleDescriptor;
}

function serializePickerOptions(
  options: object | undefined,
  optionKeys: readonly string[],
): Record<string, unknown> {
  if (options === undefined) {
    return {};
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- copies allowlisted option keys from picker options object
  const source = options as Record<string, unknown>;
  const payload: Record<string, unknown> = {};
  for (let index = 0; index < optionKeys.length; index += 1) {
    const key = optionKeys[index];
    if (key !== undefined && source[key] !== undefined) {
      payload[key] = source[key];
    }
  }
  const serializedStartIn = serializeStartIn(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- serializeStartIn validates WellKnownDirectory vs FileSystemHandle at runtime
    source["startIn"] as WellKnownDirectory | FileSystemHandle | undefined,
  );
  if (serializedStartIn !== undefined) {
    payload["startIn"] = serializedStartIn;
  }
  return payload;
}

function normalizePickerError(error: unknown): DOMException | Error {
  if (error instanceof DOMException) {
    return error;
  }
  if (typeof error === "object" && error !== null) {
    const candidate = error as { readonly message?: unknown; readonly name?: unknown };
    const message =
      typeof candidate.message === "string" ? candidate.message : "File picker failed";
    if (typeof candidate.name === "string" && candidate.name.length > 0) {
      return new DOMException(message, candidate.name);
    }
    return new Error(message);
  }
  return new DOMException("User cancelled file picker", "AbortError");
}

function buildDiskHandleDescriptor(
  kind: "file" | "directory",
  absolutePath: string,
): DiskHandleDescriptor {
  return {
    kind,
    name: basename(absolutePath),
    path: absolutePath,
    source: "disk",
  };
}

function wrapPathList(
  paths: readonly string[],
  wrapHandle: (descriptor: unknown) => unknown,
): FileSystemFileHandle[] {
  const wrappedHandles: FileSystemFileHandle[] = [];
  for (let index = 0; index < paths.length; index += 1) {
    const absolutePath = paths[index];
    if (absolutePath !== undefined) {
      wrappedHandles.push(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wrapHandle returns FileSystemFileHandle for "file" descriptors
        wrapHandle(buildDiskHandleDescriptor("file", absolutePath)) as FileSystemFileHandle,
      );
    }
  }
  return wrappedHandles;
}

function invokePickerRPC<ResultType>(
  operation: string,
  options: object | undefined,
  optionKeys: readonly string[],
  mapResponse: (response: unknown) => ResultType,
): Promise<ResultType> {
  return getPickersChannel()
    .callAsync(operation, serializePickerOptions(options, optionKeys))
    .then(mapResponse, (error: unknown) => {
      throw normalizePickerError(error);
    });
}

/**
 * Installs `showOpenFilePicker`, `showSaveFilePicker`, and `showDirectoryPicker` onto `globalThis`.
 *
 * @param _native Native host bridge implementing `app_pickers_call`
 * @param wrapHandle Factory converting native handle descriptors to Web handle instances
 */
export function installWebPickers(
  _native: Readonly<WebPickersNativeBridge>,
  wrapHandle: (descriptor: unknown) => unknown,
): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs picker globals onto globalThis
  const globalTarget = globalThis as unknown as PickerGlobalTarget;

  globalTarget.showOpenFilePicker = (
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL OpenFilePickerOptions parameter
    options?: OpenFilePickerOptions,
  ): Promise<FileSystemFileHandle[]> =>
    invokePickerRPC("show_open_file_picker", options, OPEN_PICKER_OPTION_KEYS, (response) =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native RPC response carries paths array
      wrapPathList((response as PickerPathsResponse).paths, wrapHandle),
    );

  globalTarget.showSaveFilePicker = (
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL SaveFilePickerOptions parameter
    options?: SaveFilePickerOptions,
  ): Promise<FileSystemFileHandle> =>
    invokePickerRPC(
      "show_save_file_picker",
      options,
      SAVE_PICKER_OPTION_KEYS,
      (response) =>
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wrapHandle returns FileSystemFileHandle for "file" descriptors
        wrapHandle(
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native RPC response carries path string
          buildDiskHandleDescriptor("file", (response as PickerPathResponse).path),
        ) as FileSystemFileHandle,
    );

  globalTarget.showDirectoryPicker = (
    options?: Readonly<DirectoryPickerOptions>,
  ): Promise<FileSystemDirectoryHandle> =>
    invokePickerRPC(
      "show_directory_picker",
      options,
      DIRECTORY_PICKER_OPTION_KEYS,
      (response) =>
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wrapHandle returns FileSystemDirectoryHandle for "directory" descriptors
        wrapHandle(
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native RPC response carries path string
          buildDiskHandleDescriptor("directory", (response as PickerPathResponse).path),
        ) as FileSystemDirectoryHandle,
    );
}
