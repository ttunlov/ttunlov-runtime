/**
 * Installs global native OS file and directory pickers (`showOpenFilePicker`,
 * `showSaveFilePicker`, `showDirectoryPicker`) backed by `$ttunlov_app_pickers_bridge`.
 *
 * @module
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
  if (cachedPickersChannel === undefined) {
    cachedPickersChannel = $ttunlov_create_host_channel($ttunlov_app_pickers_bridge, {
      defaultErrorName: "UnknownError",
    });
  }
  return cachedPickersChannel;
}

function serializeStartIn(
  startIn: WellKnownDirectory | FileSystemHandle | undefined,
): string | unknown | undefined {
  if (startIn === undefined) {
    return undefined;
  }
  if (typeof startIn === "string") {
    return startIn;
  }
  return (startIn as unknown as { handleDescriptor?: unknown }).handleDescriptor;
}

function serializePickerOptions(
  options: object | undefined,
  optionKeys: readonly string[],
): Record<string, unknown> {
  if (options === undefined) {
    return {};
  }
  const source = options as Record<string, unknown>;
  const payload: Record<string, unknown> = {};
  for (let index = 0; index < optionKeys.length; index += 1) {
    const key = optionKeys[index];
    if (key !== undefined && source[key] !== undefined) {
      payload[key] = source[key];
    }
  }
  const serializedStartIn = serializeStartIn(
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
        wrapHandle(buildDiskHandleDescriptor("file", absolutePath)) as FileSystemFileHandle,
      );
    }
  }
  return wrappedHandles;
}

function createPickerMethod<OptionsType extends object | undefined, ResponseType, ResultType>(
  operation: string,
  optionKeys: readonly string[],
  mapResponse: (response: ResponseType) => ResultType,
): (options?: OptionsType) => Promise<ResultType> {
  return (options?: OptionsType): Promise<ResultType> =>
    getPickersChannel()
      .callAsync<ResponseType>(operation, serializePickerOptions(options, optionKeys))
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
  _native: WebPickersNativeBridge,
  wrapHandle: (descriptor: unknown) => unknown,
): void {
  const globalTarget = globalThis as unknown as PickerGlobalTarget;

  globalTarget.showOpenFilePicker = createPickerMethod<
    OpenFilePickerOptions | undefined,
    PickerPathsResponse,
    FileSystemFileHandle[]
  >("show_open_file_picker", OPEN_PICKER_OPTION_KEYS, (response) =>
    wrapPathList(response.paths, wrapHandle),
  );

  globalTarget.showSaveFilePicker = createPickerMethod<
    SaveFilePickerOptions | undefined,
    PickerPathResponse,
    FileSystemFileHandle
  >(
    "show_save_file_picker",
    SAVE_PICKER_OPTION_KEYS,
    (response) =>
      wrapHandle(buildDiskHandleDescriptor("file", response.path)) as FileSystemFileHandle,
  );

  globalTarget.showDirectoryPicker = createPickerMethod<
    DirectoryPickerOptions | undefined,
    PickerPathResponse,
    FileSystemDirectoryHandle
  >(
    "show_directory_picker",
    DIRECTORY_PICKER_OPTION_KEYS,
    (response) =>
      wrapHandle(
        buildDiskHandleDescriptor("directory", response.path),
      ) as FileSystemDirectoryHandle,
  );
}
