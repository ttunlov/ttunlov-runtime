/**
 * Shared dialog host channel, error class, constants, and public option types.
 *
 * @module
 * @internal
 */

import type { Window } from "ttunlov:app/window";
import type { RGBColor } from "ttunlov:shared/types";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

interface DialogsHostBridge {
  call(operation: string, payloadJSON: string): string;
}

/**
 * Minimal structural interface for invoking asynchronous native dialog operations.
 */
export interface DialogsHostChannel {
  /** Invokes an asynchronous host dialog operation and resolves with the parsed response. */
  callAsync<Response>(
    operation: string,
    payload?: Readonly<Record<string, unknown>>,
  ): Promise<Response>;
}

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_ui_dialogs_bridge: DialogsHostBridge;

/**
 * Rejected by `alert()`, `confirm()`, `ask()`, and `askCancelable()` if the
 * native backend cannot present (such as headless environments), if the parent
 * `Window` is already disposed, or if called from a worker thread.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"DialogError"`.
 *
 * @example
 * ```ts
 * import { DialogError, alert } from "ttunlov:app/dialogs";
 *
 * try {
 *   await alert("Your project has been exported.", { title: "Export Complete" });
 * } catch (error: unknown) {
 *   if (error instanceof DialogError) {
 *     console.error(`Dialog failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class DialogError extends Error {
  /**
   * Creates a new `DialogError`.
   *
   * @param message Dialog failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DialogError";
  }
}

/**
 * Visual severity icon presets for native modal dialogs.
 *
 * @example
 * ```ts
 * import { DIALOG_LEVEL, alert } from "ttunlov:app/dialogs";
 *
 * await alert("Export completed cleanly.", {
 *   title: "Done",
 *   level: DIALOG_LEVEL.info,
 * });
 * ```
 */
export const DIALOG_LEVEL: {
  /** Error icon. */
  readonly error: "error";
  /** Informational icon. */
  readonly info: "info";
  /** Warning icon. */
  readonly warning: "warning";
} = {
  error: "error",
  info: "info",
  warning: "warning",
} as const;

/**
 * Union of valid visual severity icon levels (`"info"`, `"warning"`, `"error"`).
 *
 * @example
 * ```ts
 * import type { DialogLevel } from "ttunlov:app/dialogs";
 * import { DIALOG_LEVEL, alert } from "ttunlov:app/dialogs";
 *
 * const level: DialogLevel = DIALOG_LEVEL.error;
 * await alert("Could not write file.", { title: "Disk Full", level });
 * ```
 */
export type DialogLevel = (typeof DIALOG_LEVEL)[keyof typeof DIALOG_LEVEL];

/**
 * Optional configuration accepted by `alert()`, `confirm()`, `ask()`, and
 * `askCancelable()`.
 *
 * @example
 * ```ts
 * import type { DialogOptions } from "ttunlov:app/dialogs";
 * import { DIALOG_LEVEL, confirm } from "ttunlov:app/dialogs";
 *
 * const options: DialogOptions = {
 *   title: "Overwrite File",
 *   detail: "The existing file contents will be replaced.",
 *   level: DIALOG_LEVEL.warning,
 * };
 * const confirmed = await confirm("Replace report.json?", options);
 * console.log(confirmed);
 * ```
 */
export interface DialogOptions {
  /** Secondary explanatory text rendered below the primary message. */
  readonly detail?: string;
  /**
   * Visual severity icon level.
   *
   * @default `DIALOG_LEVEL.info`
   */
  readonly level?: DialogLevel;
  /**
   * Optional parent `Window` to attach the modal dialog to. Rejects with
   * `DialogError` if already disposed.
   */
  readonly parent?: Window;
  /** Dialog window title. Defaults to a dialog-specific title when omitted. */
  readonly title?: string;
}

/**
 * File type filter group displayed in native OS open and save file pickers.
 */
export interface FilePickerFilter {
  /** Human-readable label for this filter group. */
  readonly description?: string;
  /** File extensions included in this filter group (for example `[".png", ".jpg"]` or `["png", "jpg"]`). */
  readonly extensions: readonly string[];
  /** Optional MIME types associated with the extensions. */
  readonly mimeTypes?: readonly string[];
}

/**
 * Well-known OS directory presets accepted by file and directory pickers.
 */
export type WellKnownPickerDirectory =
  | "desktop"
  | "documents"
  | "downloads"
  | "music"
  | "pictures"
  | "videos";

/**
 * Optional configuration accepted by `pickOpenFile()`.
 */
export interface OpenFilePickerOptions {
  /** When `true`, omits the default "All Files" filter entry. */
  readonly excludeAllFilesFilter?: boolean;
  /** Accepted file type filters. */
  readonly filters?: readonly FilePickerFilter[];
  /** Optional identifier used by the host to remember the last visited directory. */
  readonly id?: string;
  /** Starting directory preset or filesystem path. */
  readonly startingDirectory?: WellKnownPickerDirectory | string;
}

/**
 * Optional configuration accepted by `pickOpenFiles()`.
 */
export type OpenFilesPickerOptions = OpenFilePickerOptions;

/**
 * Optional configuration accepted by `pickSaveFile()`.
 */
export interface SaveFilePickerOptions {
  /** When `true`, omits the default "All Files" filter entry. */
  readonly excludeAllFilesFilter?: boolean;
  /** Accepted file type filters. */
  readonly filters?: readonly FilePickerFilter[];
  /** Optional identifier used by the host to remember the last visited directory. */
  readonly id?: string;
  /** Starting directory preset or filesystem path. */
  readonly startingDirectory?: WellKnownPickerDirectory | string;
  /** Default filename pre-filled in the save dialog. */
  readonly suggestedName?: string;
}

/**
 * Optional configuration accepted by `pickDirectory()`.
 */
export interface DirectoryPickerOptions {
  /** Optional identifier used by the host to remember the last visited directory. */
  readonly id?: string;
  /** Starting directory preset or filesystem path. */
  readonly startingDirectory?: WellKnownPickerDirectory | string;
}

/**
 * Optional configuration accepted by `prompt()`, `promptMultiline()`, and
 * `promptPassword()`.
 */
export interface PromptOptions {
  /** Initial input value pre-filled in the dialog. Defaults to `""`. */
  readonly defaultValue?: string;
  /** Optional parent `Window` to attach the modal dialog to. */
  readonly parent?: Window;
  /** Dialog window title. */
  readonly title?: string;
}

/**
 * Optional configuration accepted by `pickColor()`.
 */
export interface ColorPickerOptions {
  /** Initial selected RGB color. Defaults to `{ red: 255, green: 255, blue: 255 }`. */
  readonly initialColor?: RGBColor;
  /** Optional parent `Window` to attach the modal dialog to. */
  readonly parent?: Window;
  /** Dialog window title. Defaults to `"Pick a Color"`. */
  readonly title?: string;
}

/**
 * Single shared host channel for all native dialog and picker operations.
 */
export const dialogsChannel: DialogsHostChannel = __ttunlov_create_host_channel(
  __ttunlov_ui_dialogs_bridge,
  {
    defaultErrorName: "DialogError",
    errorConstructors: { DialogError, UnsupportedPlatformError },
  },
);
