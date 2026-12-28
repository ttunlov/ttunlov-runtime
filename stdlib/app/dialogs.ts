/**
 * `ttunlov:app/dialogs`: Displays native OS modal dialogs, text inputs, and color pickers.
 *
 * @module
 */

export {
  pickDirectory,
  pickOpenFile,
  pickOpenFiles,
  pickSaveFile,
} from "ttunlov:app/_dialogs/pickers";
export {
  alert,
  ask,
  askCancelable,
  confirm,
  pickColor,
  prompt,
  promptMultiline,
  promptPassword,
} from "ttunlov:app/_dialogs/prompts";
export { DIALOG_LEVEL, DialogError } from "ttunlov:app/_dialogs/types";
export type {
  ColorPickerOptions,
  DialogLevel,
  DialogOptions,
  DirectoryPickerOptions,
  FilePickerFilter,
  OpenFilePickerOptions,
  OpenFilesPickerOptions,
  PromptOptions,
  SaveFilePickerOptions,
  WellKnownPickerDirectory,
} from "ttunlov:app/_dialogs/types";
