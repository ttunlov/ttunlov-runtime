/**
 * Creates hardware-accelerated native OS windows with isolated `Document` trees.
 *
 * @module ttunlov:app/window
 */

export { getWindows, openWindow } from "ttunlov:app/_window/lifecycle";
export { WINDOW_STATE, WindowError } from "ttunlov:app/_window/types";
export type {
  Window,
  WindowOptions,
  WindowPosition,
  WindowSize,
  WindowState,
} from "ttunlov:app/_window/types";
