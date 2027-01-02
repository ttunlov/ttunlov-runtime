/**
 * Shared dialog error class, constants, and public option types.
 *
 * @module ttunlov:app/_dialogs/types
 * @internal
 */

import type { Window } from "ttunlov:app/window";
import type { RGBColor } from "ttunlov:shared/types";

/**
 * Minimal structural interface for invoking asynchronous native dialog operations.
 */
export interface DialogsHostChannel {
  /** Invokes an asynchronous host dialog operation and resolves with the parsed response. */
  readonly callAsync: <Response>(
    operation: string,
    payload?: Readonly<Record<string, unknown>>,
  ) => Promise<Response>;
}

/**
 * Rejected by `alert()`, `confirm()`, `ask()`, and `askCancelable()` when the
 * dialog cannot be presented (such as in headless environments), when the parent
 * `Window` is already disposed, or when called from a worker thread.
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
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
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
  readonly parent?: Pick<Window, "id">;
  /**
   * Dialog window title. Uses a dialog-specific title when omitted.
   *
   * @default `undefined`
   */
  readonly title?: string;
}

/**
 * File type filter group displayed in native OS open and save file pickers.
 *
 * @example
 * ```ts
 * import type { FilePickerFilter } from "ttunlov:app/dialogs";
 * import { pickOpenFile } from "ttunlov:app/dialogs";
 *
 * const imageFilter: FilePickerFilter = {
 *   description: "Images",
 *   extensions: [".png", ".jpg"],
 *   mimeTypes: ["image/png", "image/jpeg"],
 * };
 * const path = await pickOpenFile({ filters: [imageFilter] });
 * console.log(path);
 * ```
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
 *
 * @example
 * ```ts
 * import type { WellKnownPickerDirectory } from "ttunlov:app/dialogs";
 * import { pickDirectory } from "ttunlov:app/dialogs";
 *
 * const startingDirectory: WellKnownPickerDirectory = "documents";
 * const path = await pickDirectory({ startingDirectory });
 * console.log(path);
 * ```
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
 *
 * @example
 * ```ts
 * import type { OpenFilePickerOptions } from "ttunlov:app/dialogs";
 * import { pickOpenFile } from "ttunlov:app/dialogs";
 *
 * const options: OpenFilePickerOptions = {
 *   startingDirectory: "documents",
 *   excludeAllFilesFilter: true,
 *   filters: [{ description: "Markdown", extensions: [".md"] }],
 * };
 * const path = await pickOpenFile(options);
 * console.log(path);
 * ```
 */
export interface OpenFilePickerOptions {
  /**
   * When `true`, omits the default "All Files" filter entry.
   *
   * @default `false`
   */
  readonly excludeAllFilesFilter?: boolean;
  /** Accepted file type filters. */
  readonly filters?: readonly FilePickerFilter[];
  /** Optional identifier used by the host to remember the last visited directory. */
  readonly id?: string;
  /** Starting directory preset or filesystem path. */
  readonly startingDirectory?: string;
}

/**
 * Optional configuration accepted by `pickOpenFiles()`.
 *
 * @example
 * ```ts
 * import type { OpenFilesPickerOptions } from "ttunlov:app/dialogs";
 * import { pickOpenFiles } from "ttunlov:app/dialogs";
 *
 * const options: OpenFilesPickerOptions = {
 *   startingDirectory: "downloads",
 *   filters: [{ description: "Archives", extensions: [".zip", ".tar"] }],
 * };
 * const paths = await pickOpenFiles(options);
 * console.log(paths.length);
 * ```
 */
export type OpenFilesPickerOptions = OpenFilePickerOptions;

/**
 * Optional configuration accepted by `pickSaveFile()`.
 *
 * @example
 * ```ts
 * import type { SaveFilePickerOptions } from "ttunlov:app/dialogs";
 * import { pickSaveFile } from "ttunlov:app/dialogs";
 *
 * const options: SaveFilePickerOptions = {
 *   startingDirectory: "documents",
 *   suggestedName: "notes.txt",
 *   excludeAllFilesFilter: false,
 * };
 * const path = await pickSaveFile(options);
 * console.log(path);
 * ```
 */
export interface SaveFilePickerOptions {
  /**
   * When `true`, omits the default "All Files" filter entry.
   *
   * @default `false`
   */
  readonly excludeAllFilesFilter?: boolean;
  /** Accepted file type filters. */
  readonly filters?: readonly FilePickerFilter[];
  /** Optional identifier used by the host to remember the last visited directory. */
  readonly id?: string;
  /** Starting directory preset or filesystem path. */
  readonly startingDirectory?: string;
  /** Default filename pre-filled in the save dialog. */
  readonly suggestedName?: string;
}

/**
 * Optional configuration accepted by `pickDirectory()`.
 *
 * @example
 * ```ts
 * import type { DirectoryPickerOptions } from "ttunlov:app/dialogs";
 * import { pickDirectory } from "ttunlov:app/dialogs";
 *
 * const options: DirectoryPickerOptions = {
 *   id: "workspace-folder",
 *   startingDirectory: "documents",
 * };
 * const path = await pickDirectory(options);
 * console.log(path);
 * ```
 */
export interface DirectoryPickerOptions {
  /** Optional identifier used by the host to remember the last visited directory. */
  readonly id?: string;
  /** Starting directory preset or filesystem path. */
  readonly startingDirectory?: string;
}

/**
 * Optional configuration accepted by `prompt()`, `promptMultiline()`, and
 * `promptPassword()`.
 *
 * @example
 * ```ts
 * import type { PromptOptions } from "ttunlov:app/dialogs";
 * import { prompt } from "ttunlov:app/dialogs";
 *
 * const options: PromptOptions = {
 *   title: "Rename File",
 *   defaultValue: "untitled.txt",
 * };
 * const name = await prompt("Enter a new filename:", options);
 * console.log(name);
 * ```
 */
export interface PromptOptions {
  /**
   * Initial input value pre-filled in the dialog.
   *
   * @default `""`
   */
  readonly defaultValue?: string;
  /** Optional parent `Window` to attach the modal dialog to. */
  readonly parent?: Pick<Window, "id">;
  /** Dialog window title. */
  readonly title?: string;
}

/**
 * Optional configuration accepted by `pickColor()`.
 *
 * @example
 * ```ts
 * import type { ColorPickerOptions } from "ttunlov:app/dialogs";
 * import { pickColor } from "ttunlov:app/dialogs";
 *
 * const options: ColorPickerOptions = {
 *   title: "Accent Color",
 *   initialColor: { red: 64, green: 128, blue: 255 },
 * };
 * const color = await pickColor(options);
 * console.log(color);
 * ```
 */
export interface ColorPickerOptions {
  /**
   * Initial selected RGB color.
   *
   * @default `{ red: 255, green: 255, blue: 255 }`
   */
  readonly initialColor?: RGBColor;
  /** Optional parent `Window` to attach the modal dialog to. */
  readonly parent?: Pick<Window, "id">;
  /**
   * Dialog window title.
   *
   * @default `"Pick a Color"`
   */
  readonly title?: string;
}
