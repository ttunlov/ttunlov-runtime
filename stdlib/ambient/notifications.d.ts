/**
 * Native OS `Notification` API for displaying system notifications.
 *
 * @module globalThis/notifications
 * @category Globals
 */

/**
 * Text direction hint for notification content.
 */
type NotificationDirection = "auto" | "ltr" | "rtl";

/**
 * Permission state returned by `Notification.permission` and `Notification.requestPermission()`.
 */
type NotificationPermission = "default" | "denied" | "granted";

/**
 * Optional callback signature accepted by `Notification.requestPermission()`.
 *
 * @param permission Resolved `NotificationPermission` state.
 */
type NotificationPermissionCallback = (permission: NotificationPermission) => void;

/**
 * Options for `new Notification()`.
 */
interface NotificationOptions {
  /** Body text displayed beneath `title`. */
  readonly body?: string;
  /** Arbitrary structured-cloneable metadata attached to `notification.data`. */
  readonly data?: unknown;
  /** Text direction hint (`"auto"`, `"ltr"`, or `"rtl"`). */
  readonly dir?: NotificationDirection;
  /** URL of an icon to display alongside the notification. */
  readonly icon?: string;
  /** Language tag for the notification text. */
  readonly lang?: string;
  /** Hint that the notification should remain active until the user interacts with it. */
  readonly requireInteraction?: boolean;
  /** When `true`, suppresses notification sounds and vibrations. */
  readonly silent?: boolean | null;
  /** Deduplication tag. Presenting a new notification with an existing `tag` replaces the previous one. */
  readonly tag?: string;
}

/**
 * Displays a native OS notification and dispatches `"show"`, `"click"`, `"close"`, and `"error"`
 * events on itself. Inherits `addEventListener()`, `removeEventListener()`, and `dispatchEvent()`
 * from `EventTarget`.
 *
 * @example
 * ```ts
 * const permission = await Notification.requestPermission();
 * console.log(`Notification permission: ${permission}`);
 *
 * if (permission === "granted") {
 *   const note = new Notification("Build Complete", {
 *     body: "Release binary packaged successfully.",
 *     tag: "build-status",
 *     silent: false,
 *     data: { buildId: 42 },
 *   });
 *
 *   note.onshow = () => {
 *     console.log(`Shown notification: ${note.title}`);
 *   };
 *
 *   note.onclick = () => {
 *     console.log("User clicked notification", note.data);
 *     note.close();
 *   };
 *
 *   note.onclose = () => {
 *     console.log("Notification closed.");
 *   };
 * }
 * ```
 */
declare class Notification extends EventTarget {
  /** Current notification permission state (`"granted"`). */
  static readonly permission: NotificationPermission;

  /** Secondary body text passed via `options.body` (defaults to `""`). */
  readonly body: string;
  /** Structured-cloned copy of `options.data` (defaults to `null`). */
  readonly data: unknown;
  /** Text direction (`"auto"`, `"ltr"`, or `"rtl"`). */
  readonly dir: NotificationDirection;
  /** Icon URL passed via `options.icon` (defaults to `""`). */
  readonly icon: string;
  /** Language tag passed via `options.lang` (defaults to `""`). */
  readonly lang: string;
  /** Event handler invoked when the user activates the notification. */
  onclick: ((this: Notification, ev: Event) => unknown) | null;
  /** Event handler invoked when the notification is closed or dismissed. */
  onclose: ((this: Notification, ev: Event) => unknown) | null;
  /** Event handler invoked if presenting the notification fails. */
  onerror: ((this: Notification, ev: Event) => unknown) | null;
  /** Event handler invoked when the notification is displayed. */
  onshow: ((this: Notification, ev: Event) => unknown) | null;
  /** Whether the notification should remain visible until dismissed by the user (defaults to `false`). */
  readonly requireInteraction: boolean;
  /** Whether the notification suppresses OS sound/vibration (defaults to `null`). */
  readonly silent: boolean | null;
  /** Identifier used to group or replace notifications with the same tag (defaults to `""`). */
  readonly tag: string;
  /** Primary heading text passed to the constructor. */
  readonly title: string;

  /**
   * Creates and immediately schedules a native OS notification.
   *
   * @param title Primary heading text of the notification.
   * @param options Optional body text, icon URL, grouping `tag`, and metadata.
   * @throws `TypeError` When `title` is missing or `options` is malformed.
   */
  constructor(title: string, options?: NotificationOptions);

  /**
   * Dismisses the notification if displayed.
   *
   * @returns `void`.
   */
  close(): void;
  /**
   * Queries or requests permission to display notifications and resolves to `"granted"`.
   *
   * @param deprecatedCallback Optional callback invoked with the resolved permission.
   * @returns Promise resolving to the `NotificationPermission`.
   */
  static requestPermission(
    deprecatedCallback?: NotificationPermissionCallback,
  ): Promise<NotificationPermission>;
}
