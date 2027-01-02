/**
 * System capabilities and OS integrations on `globalThis.navigator`, including clipboard, permissions, wake locks, battery status, share sheets, and app badging.
 *
 * @module globalThis/navigator
 * @category Globals
 */

/**
 * Supported wake lock resource type.
 *
 * @example
 * ```ts
 * const lockType: WakeLockType = "screen";
 * const sentinel = await navigator.wakeLock.request(lockType);
 * await sentinel.release();
 * ```
 */
type WakeLockType = "screen";

/**
 * Battery charging status and level. On desktops without a battery, resolves with
 * `charging: true`, `chargingTime: 0`, `dischargingTime: Infinity`, and `level: 1.0`.
 *
 * @example
 * ```ts
 * const battery = await navigator.getBattery();
 * console.log(`Battery: ${Math.round(battery.level * 100)}% (charging=${battery.charging})`);
 *
 * battery.addEventListener("levelchange", () => {
 *   console.log(`Updated battery level: ${Math.round(battery.level * 100)}%`);
 * });
 * ```
 */
interface BatteryManager extends EventTarget {
  /** `true` if the device is currently charging. */
  readonly charging: boolean;
  /** Seconds remaining until fully charged (`0` if full or AC-only, `Infinity` if unknown). */
  readonly chargingTime: number;
  /** Seconds remaining until empty (`Infinity` if charging or AC-only). */
  readonly dischargingTime: number;
  /** Normalized battery charge level between `0.0` and `1.0`. */
  readonly level: number;
  /** Event handler invoked when `charging` changes. */
  onchargingchange: ((this: BatteryManager, ev: Event) => unknown) | null;
  /** Event handler invoked when `chargingTime` changes. */
  onchargingtimechange: ((this: BatteryManager, ev: Event) => unknown) | null;
  /** Event handler invoked when `dischargingTime` changes. */
  ondischargingtimechange: ((this: BatteryManager, ev: Event) => unknown) | null;
  /** Event handler invoked when `level` changes. */
  onlevelchange: ((this: BatteryManager, ev: Event) => unknown) | null;
}

/**
 * Async plain-text access to the OS clipboard.
 *
 * @example
 * ```ts
 * await navigator.clipboard.writeText("Copied from ttunlov");
 * const text = await navigator.clipboard.readText();
 * console.log(`Clipboard text: ${text}`);
 * ```
 */
interface Clipboard extends EventTarget {
  /**
   * Reads plain text from the system clipboard.
   *
   * @returns Promise resolving to the clipboard text (empty string if no text is present).
   * @throws `DOMException` When clipboard access is denied by the platform (`"NotAllowedError"`).
   */
  readText(): Promise<string>;
  /**
   * Writes `data` as plain text to the system clipboard.
   *
   * @param data Text string to copy to the clipboard.
   * @returns Promise resolving once the clipboard is updated.
   */
  writeText(data: string): Promise<void>;
}

/**
 * Queries permission state for named capabilities.
 *
 * @example
 * ```ts
 * const status = await navigator.permissions.query({ name: "notifications" });
 * console.log(`Permission ${status.name}: ${status.state}`);
 * ```
 */
interface Permissions {
  /**
   * Queries the permission state for `permissionDesc.name`, resolving to a `PermissionStatus`
   * with `state: "granted"`.
   *
   * @param permissionDesc Descriptor object with a `name` string.
   * @returns Promise resolving to the `PermissionStatus`.
   */
  query(permissionDesc: { readonly name: string }): Promise<PermissionStatus>;
}

/**
 * State of a queried permission.
 *
 * @example
 * ```ts
 * const status = await navigator.permissions.query({ name: "clipboard-read" });
 * status.addEventListener("change", () => {
 *   console.log(`Permission state changed to: ${status.state}`);
 * });
 * console.log(status.state);
 * ```
 */
interface PermissionStatus extends EventTarget {
  /** Name of the queried permission. */
  readonly name: string;
  /** Event handler invoked if the permission state changes. */
  onchange: ((this: PermissionStatus, ev: Event) => unknown) | null;
  /** Permission state (`"granted"`, `"denied"`, or `"prompt"`). */
  readonly state: PermissionState;
}

/**
 * Payload for `navigator.share()` and `navigator.canShare()`.
 *
 * @example
 * ```ts
 * const sharePayload: ShareData = {
 *   title: "Release Notes",
 *   url: "https://example.com/releases/1.0",
 * };
 * console.log(navigator.canShare(sharePayload));
 * ```
 */
interface ShareData {
  /** Files to share. */
  readonly files?: readonly File[];
  /** Plain text body. */
  readonly text?: string;
  /** Share sheet title. */
  readonly title?: string;
  /** URL string to share. */
  readonly url?: string;
}

/**
 * Prevents the device screen from dimming or sleeping while a lock is held.
 *
 * @example
 * ```ts
 * const sentinel = await navigator.wakeLock.request("screen");
 * console.log(`Wake lock active: ${!sentinel.released}`);
 * await sentinel.release();
 * ```
 */
interface WakeLock {
  /**
   * Acquires a screen wake lock and returns a `WakeLockSentinel`.
   *
   * @param type Wake lock type (`"screen"`, which is the default).
   * @returns Promise resolving to the active `WakeLockSentinel`.
   * @throws `DOMException` When the OS denies the wake lock request (`"NotAllowedError"`).
   */
  request(type?: WakeLockType): Promise<WakeLockSentinel>;
}

/**
 * Active wake lock from `navigator.wakeLock.request()`.
 *
 * @example
 * ```ts
 * const sentinel = await navigator.wakeLock.request("screen");
 * sentinel.addEventListener("release", () => {
 *   console.log("Screen wake lock released");
 * });
 * await sentinel.release();
 * ```
 */
interface WakeLockSentinel extends EventTarget {
  /** Event handler invoked when the sentinel is released (programmatically or by the OS). */
  onrelease: ((this: WakeLockSentinel, ev: Event) => unknown) | null;
  /** `true` once the wake lock has been released. */
  readonly released: boolean;
  /** Wake lock type, always `"screen"`. */
  readonly type: WakeLockType;
  /**
   * Releases the wake lock and sets `released` to `true`.
   *
   * @returns Promise resolving once the lock is released.
   */
  release(): Promise<void>;
}

/**
 * Ambient interface exposed at `globalThis.navigator`.
 *
 * @example
 * ```ts
 * console.log(
 *   `Cores: ${navigator.hardwareConcurrency}, Locale: ${navigator.language}, Online: ${navigator.onLine}`,
 * );
 *
 * const payload: ShareData = {
 *   title: "Status Report",
 *   text: "All checks passed.",
 * };
 *
 * if (navigator.canShare(payload)) {
 *   await navigator.share(payload);
 * }
 *
 * await navigator.setAppBadge(3);
 * await navigator.clearAppBadge();
 * ```
 */
interface Navigator {
  /** Plain-text OS clipboard interface. */
  readonly clipboard: Clipboard;
  /** Number of logical CPU cores available on the host device. */
  readonly hardwareConcurrency: number;
  /**
   * Primary locale tag from the OS settings. Synchronized with `"languagechange"`
   * events on `globalThis`.
   */
  readonly language: string;
  /** Ordered list of preferred locale tags. */
  readonly languages: readonly string[];
  /**
   * Current OS network reachability state. Synchronized with `"online"` and `"offline"`
   * events on `globalThis`.
   */
  readonly onLine: boolean;
  /** Permission query interface. */
  readonly permissions: Permissions;
  /** Screen wake lock manager. */
  readonly wakeLock: WakeLock;
  /**
   * Validates whether `data` is acceptable for `navigator.share()`.
   *
   * @param data Optional `ShareData` payload to validate.
   * @returns `true` if `data` contains at least one valid shareable field and valid URLs, `false` otherwise.
   */
  canShare(data?: ShareData): boolean;
  /**
   * Clears the dock, taskbar, or launcher badge where supported. Does nothing elsewhere.
   *
   * @returns Promise resolving once cleared.
   */
  clearAppBadge(): Promise<void>;
  /**
   * Retrieves the `BatteryManager` for the host device.
   *
   * @returns Promise resolving to the `BatteryManager`.
   */
  getBattery(): Promise<BatteryManager>;
  /**
   * Sets the dock, taskbar, or launcher badge count where supported. Does nothing elsewhere.
   *
   * @param contents Non-negative integer badge count (displays a generic indicator dot when omitted).
   * @returns Promise resolving once updated.
   */
  setAppBadge(contents?: number): Promise<void>;
  /**
   * Opens the native share sheet. Does nothing on unsupported platforms or when unavailable.
   *
   * @param data Payload to share (`title`, `text`, `url`, `files`).
   * @returns Promise resolving when sharing finishes.
   * @throws `DOMException` When the user cancels the share sheet (`"AbortError"`).
   * @throws `TypeError` When `data` is invalid.
   */
  share(data?: ShareData): Promise<void>;
}
