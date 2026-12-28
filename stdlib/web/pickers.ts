/**
 * Installs global native OS file and directory pickers (`showOpenFilePicker`,
 * `showSaveFilePicker`, `showDirectoryPicker`) backed by `__ttunlov_ui_dialogs_bridge`.
 *
 * @module
 * @internal
 */

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_ui_dialogs_bridge: __TtunlovHostChannelBridge;

/** Native host bridge contract for native OS file and directory picker RPC calls. */
export interface WebPickersNativeBridge {
  ui_dialogs_call(operation: string, payloadJSON: string): string;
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

let cachedDialogsChannel: __TtunlovHostChannel | undefined;

function getDialogsChannel(): __TtunlovHostChannel {
  if (cachedDialogsChannel === undefined) {
    cachedDialogsChannel = __ttunlov_create_host_channel(__ttunlov_ui_dialogs_bridge, {
      defaultErrorName: "UnknownError",
    });
  }
  return cachedDialogsChannel;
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

function extractPathBasename(absolutePath: string): string {
  let endIndex = absolutePath.length;
  while (
    endIndex > 0 &&
    (absolutePath[endIndex - 1] === "/" || absolutePath[endIndex - 1] === "\\")
  ) {
    endIndex -= 1;
  }
  if (endIndex === 0) {
    return "";
  }
  const trimmedPath = absolutePath.slice(0, endIndex);
  const separatorIndex = Math.max(trimmedPath.lastIndexOf("/"), trimmedPath.lastIndexOf("\\"));
  return separatorIndex === -1 ? trimmedPath : trimmedPath.slice(separatorIndex + 1);
}

function buildDiskHandleDescriptor(
  kind: "file" | "directory",
  absolutePath: string,
): DiskHandleDescriptor {
  return {
    kind,
    name: extractPathBasename(absolutePath),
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
    getDialogsChannel()
      .callAsync<ResponseType>(operation, serializePickerOptions(options, optionKeys))
      .then(mapResponse, (error: unknown) => {
        throw normalizePickerError(error);
      });
}

/**
 * Installs `showOpenFilePicker`, `showSaveFilePicker`, and `showDirectoryPicker` onto `globalThis`.
 *
 * @param _native Native host bridge implementing `ui_dialogs_call`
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
