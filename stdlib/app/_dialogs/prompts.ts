/**
 * Native OS modal alert, confirmation, text input prompt, and color picker dialog operations.
 *
 * @module
 * @internal
 */

import type {
  ColorPickerOptions,
  DialogOptions,
  DialogsHostChannel,
  PromptOptions,
} from "ttunlov:app/_dialogs/types";
import type { Window } from "ttunlov:app/window";
import type { RGBColor } from "ttunlov:shared/types";
import { DIALOG_LEVEL, DialogError } from "ttunlov:app/_dialogs/types";
import { clampUint8 } from "ttunlov:math/clamp";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

interface DialogsHostBridge {
  call(operation: string, payloadJSON: string): string;
}

declare const $ttunlov_app_dialogs_bridge: DialogsHostBridge;

const dialogsChannel: DialogsHostChannel = $ttunlov_create_host_channel(
  $ttunlov_app_dialogs_bridge,
  {
    defaultErrorName: "DialogError",
    errorConstructors: { DialogError, UnsupportedPlatformError },
  },
);

type InternalDialogButtons = "ok" | "okCancel" | "yesNo" | "yesNoCancel";
type InternalDialogResult = "ok" | "cancel" | "yes" | "no";

function buildDialogPayload(
  base: Readonly<Record<string, unknown>>,
  options: { readonly title?: string; readonly parent?: Window } | undefined,
  defaultTitle: string,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    title: options?.title ?? defaultTitle,
    ...base,
  };
  if (options?.parent !== undefined) {
    payload["parentWindowId"] = options.parent.id;
  }
  return payload;
}

function isAffirmativeDialogResult(result: InternalDialogResult): boolean {
  return result === "ok" || result === "yes";
}

function invokeDialog(
  message: string,
  defaultTitle: string,
  buttons: InternalDialogButtons,
  options?: DialogOptions,
): Promise<InternalDialogResult> {
  const payload = buildDialogPayload(
    {
      message: String(message),
      level: options?.level ?? DIALOG_LEVEL.info,
      buttons,
    },
    options,
    defaultTitle,
  );
  if (options?.detail !== undefined) {
    payload["detail"] = String(options.detail);
  }

  return dialogsChannel
    .callAsync<{ readonly result: InternalDialogResult }>("show_message_dialog", payload)
    .then((parsed) => parsed.result);
}

/**
 * Displays a native OS modal alert dialog with a single OK button.
 *
 * @param message Primary dialog body text.
 * @param options Optional title, detail text, severity icon, and parent window.
 * @returns Promise resolving once the user dismisses the dialog.
 * @throws `DialogError` When no native display server is available, the parent window is disposed, or called from a worker thread.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { DIALOG_LEVEL, alert } from "ttunlov:app/dialogs";
 *
 * await alert("Build finished cleanly.", {
 *   title: "Build Complete",
 *   level: DIALOG_LEVEL.info,
 * });
 * ```
 */
export async function alert(message: string, options?: DialogOptions): Promise<void> {
  await invokeDialog(message, "Alert", "ok", options);
}

/**
 * Displays a native OS modal confirmation dialog with OK and Cancel buttons.
 *
 * @param message Primary dialog body text.
 * @param options Optional title, detail text, severity icon, and parent window.
 * @returns Promise resolving to `true` when the user chooses OK, or `false` when cancelled or dismissed.
 * @throws `DialogError` When no native display server is available, the parent window is disposed, or called from a worker thread.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { DIALOG_LEVEL, confirm } from "ttunlov:app/dialogs";
 *
 * if (await confirm("Overwrite existing output?", { title: "Confirm", level: DIALOG_LEVEL.warning })) {
 *   console.log("Proceeding");
 * }
 * ```
 */
export function confirm(message: string, options?: DialogOptions): Promise<boolean> {
  return invokeDialog(message, "Confirm", "okCancel", options).then(isAffirmativeDialogResult);
}

/**
 * Displays a native OS modal confirmation dialog with Yes and No buttons.
 *
 * @param message Primary dialog body text.
 * @param options Optional title, detail text, severity icon, and parent window.
 * @returns Promise resolving to `true` when the user chooses Yes, or `false` when choosing No or dismissing.
 * @throws `DialogError` When no native display server is available, the parent window is disposed, or called from a worker thread.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { DIALOG_LEVEL, ask } from "ttunlov:app/dialogs";
 *
 * const shouldDelete = await ask("Delete this project?", {
 *   title: "Delete Project",
 *   level: DIALOG_LEVEL.warning,
 * });
 * console.log(shouldDelete);
 * ```
 */
export function ask(message: string, options?: DialogOptions): Promise<boolean> {
  return invokeDialog(message, "Confirm", "yesNo", options).then(isAffirmativeDialogResult);
}

/**
 * Displays a native OS modal three-way dialog with Yes, No, and Cancel buttons.
 *
 * @param message Primary dialog body text.
 * @param options Optional title, detail text, severity icon, and parent window.
 * @returns Promise resolving to `true` for Yes, `false` for No, or `null` for Cancel or dismissal.
 * @throws `DialogError` When no native display server is available, the parent window is disposed, or called from a worker thread.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { DIALOG_LEVEL, askCancelable } from "ttunlov:app/dialogs";
 *
 * const decision = await askCancelable("Save changes before closing?", {
 *   title: "Unsaved Changes",
 *   level: DIALOG_LEVEL.warning,
 * });
 * if (decision === true) {
 *   console.log("Saving");
 * } else if (decision === false) {
 *   console.log("Discarding");
 * } else {
 *   console.log("Cancelled");
 * }
 * ```
 */
export function askCancelable(message: string, options?: DialogOptions): Promise<boolean | null> {
  return invokeDialog(message, "Confirm", "yesNoCancel", options).then((result) => {
    if (isAffirmativeDialogResult(result)) {
      return true;
    }
    if (result === "no") {
      return false;
    }
    return null;
  });
}

type InternalTextInputMode = "singleLine" | "multiLine" | "password";

function invokeTextInput(
  message: string,
  defaultTitle: string,
  mode: InternalTextInputMode,
  options?: PromptOptions,
): Promise<string | null> {
  const payload = buildDialogPayload(
    {
      message: String(message),
      value: options?.defaultValue ?? "",
      mode,
    },
    options,
    defaultTitle,
  );

  return dialogsChannel
    .callAsync<{ readonly value: string | null }>("show_text_input", payload)
    .then((parsed) => parsed.value);
}

/**
 * Displays a native OS single-line text input dialog.
 *
 * @param message Prompt message text.
 * @param options Optional title, initial value, and parent window.
 * @returns Promise resolving to the entered string, or `null` if cancelled.
 * @throws `DialogError` When no native display server is available, the parent window is disposed, or called from a worker thread.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { prompt } from "ttunlov:app/dialogs";
 *
 * const name = await prompt("Enter your name:", { title: "User Name", defaultValue: "Ada" });
 * console.log(name);
 * ```
 */
export function prompt(message: string, options?: PromptOptions): Promise<string | null> {
  return invokeTextInput(message, "Input", "singleLine", options);
}

/**
 * Displays a native OS multi-line text input dialog.
 *
 * @param message Prompt message text.
 * @param options Optional title, initial value, and parent window.
 * @returns Promise resolving to the entered text, or `null` if cancelled.
 * @throws `DialogError` When no native display server is available, the parent window is disposed, or called from a worker thread.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { promptMultiline } from "ttunlov:app/dialogs";
 *
 * const notes = await promptMultiline("Release notes:", { title: "Notes" });
 * console.log(notes);
 * ```
 */
export function promptMultiline(message: string, options?: PromptOptions): Promise<string | null> {
  return invokeTextInput(message, "Input", "multiLine", options);
}

/**
 * Displays a native OS masked password input dialog.
 *
 * @param message Prompt message text.
 * @param options Optional title, initial value, and parent window.
 * @returns Promise resolving to the entered secret, or `null` if cancelled.
 * @throws `DialogError` When no native display server is available, the parent window is disposed, or called from a worker thread.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { promptPassword } from "ttunlov:app/dialogs";
 *
 * const secret = await promptPassword("Enter API token:", { title: "Authentication" });
 * console.log(secret !== null);
 * ```
 */
export function promptPassword(message: string, options?: PromptOptions): Promise<string | null> {
  return invokeTextInput(message, "Password", "password", options);
}

/**
 * Displays a native OS color picker dialog.
 *
 * @param options Optional title, initial color, and parent window.
 * @returns Promise resolving to the selected `RGBColor`, or `null` if cancelled.
 * @throws `DialogError` When no native display server is available, the parent window is disposed, or called from a worker thread.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { pickColor } from "ttunlov:app/dialogs";
 *
 * const color = await pickColor({
 *   title: "Accent Color",
 *   initialColor: { red: 79, green: 70, blue: 229 },
 * });
 * console.log(color);
 * ```
 */
export function pickColor(options?: ColorPickerOptions): Promise<RGBColor | null> {
  const initial = options?.initialColor;
  const payload = buildDialogPayload(
    {
      red: initial === undefined ? 255 : clampUint8(initial.red),
      green: initial === undefined ? 255 : clampUint8(initial.green),
      blue: initial === undefined ? 255 : clampUint8(initial.blue),
    },
    options,
    "Pick a Color",
  );

  return dialogsChannel
    .callAsync<{ readonly color: RGBColor | null }>("show_color_picker", payload)
    .then((parsed) => parsed.color);
}
