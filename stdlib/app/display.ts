/**
 * `ttunlov:app/display`: Queries display metrics and observes monitor topology, rotation, DPI, and safe-area changes.
 */
import type { Disposable } from "ttunlov:shared/types";
import { createListenerRegistry } from "ttunlov:shared/listeners";

declare const $ttunlov_ui_display_bridge: __TtunlovHostChannelBridge;

/**
 * Rectangle in logical CSS pixels.
 *
 * @example
 * ```ts
 * import type { DisplayBounds } from "ttunlov:app/display";
 * import { getPrimaryDisplay } from "ttunlov:app/display";
 *
 * const { workArea }: { readonly workArea: DisplayBounds } = await getPrimaryDisplay();
 * console.log(
 *   `Work area origin=(${workArea.x}, ${workArea.y}), size=${workArea.width}x${workArea.height}`,
 * );
 * ```
 */
export interface DisplayBounds {
  /** Height in logical CSS pixels. */
  readonly height: number;
  /** Width in logical CSS pixels. */
  readonly width: number;
  /** Left coordinate in logical CSS pixels. */
  readonly x: number;
  /** Top coordinate in logical CSS pixels. */
  readonly y: number;
}

/**
 * Edge insets in logical CSS pixels avoiding OS-reserved UI (cutouts, status bars, home indicators).
 *
 * @example
 * ```ts
 * import type { SafeAreaInsets } from "ttunlov:app/display";
 * import { getPrimaryDisplay } from "ttunlov:app/display";
 *
 * const { safeAreaInsets }: { readonly safeAreaInsets: SafeAreaInsets } = await getPrimaryDisplay();
 * console.log(
 *   `Safe insets: top=${safeAreaInsets.top}, right=${safeAreaInsets.right}, bottom=${safeAreaInsets.bottom}, left=${safeAreaInsets.left}`,
 * );
 * ```
 */
export interface SafeAreaInsets {
  /** Bottom inset in logical CSS pixels. */
  readonly bottom: number;
  /** Left inset in logical CSS pixels. */
  readonly left: number;
  /** Right inset in logical CSS pixels. */
  readonly right: number;
  /** Top inset in logical CSS pixels. */
  readonly top: number;
}

/**
 * Connected monitor or screen with logical geometry.
 *
 * @example
 * ```ts
 * import type { Display } from "ttunlov:app/display";
 * import { getPrimaryDisplay } from "ttunlov:app/display";
 *
 * const primary: Display = await getPrimaryDisplay();
 * console.log(
 *   `Primary (${primary.name ?? primary.id}): ${primary.workArea.width}x${primary.workArea.height} @ ${primary.scaleFactor}x`,
 * );
 * ```
 */
export interface Display {
  /** Full bounds in logical CSS pixels. */
  readonly bounds: DisplayBounds;
  /** Stable display identifier. */
  readonly id: string;
  /** `true` for the primary display. */
  readonly isPrimary: boolean;
  /** OS monitor name, if exposed. */
  readonly name: string | undefined;
  /** Refresh rate in Hz, if exposed. */
  readonly refreshRateHz: number | undefined;
  /** Insets for notches, bars, or home indicators (`0` on rectangular desktops). */
  readonly safeAreaInsets: SafeAreaInsets;
  /** Physical pixels per logical CSS pixel. */
  readonly scaleFactor: number;
  /** Usable area excluding taskbars, docks, and menu bars. */
  readonly workArea: DisplayBounds;
}

interface RawDisplayDescriptor {
  readonly bounds: DisplayBounds;
  readonly id: string;
  readonly isPrimary: boolean;
  readonly name: string | null;
  readonly refreshRateHz: number | null;
  readonly safeAreaInsets: SafeAreaInsets;
  readonly scaleFactor: number;
  readonly workArea: DisplayBounds;
}

interface DisplayEventRecord {
  readonly displays?: readonly RawDisplayDescriptor[];
  readonly type: string;
}

function normalizeDisplay(raw: RawDisplayDescriptor): Display {
  return {
    id: raw.id,
    name: raw.name === null ? undefined : raw.name,
    isPrimary: raw.isPrimary,
    bounds: raw.bounds,
    workArea: raw.workArea,
    safeAreaInsets: raw.safeAreaInsets,
    scaleFactor: raw.scaleFactor,
    refreshRateHz: raw.refreshRateHz === null ? undefined : raw.refreshRateHz,
  };
}

const displayChannel = $ttunlov_create_host_channel($ttunlov_ui_display_bridge, {
  defaultErrorName: "DisplayError",
  drainOperation: "drain_events",
});

const listenerRegistry = createListenerRegistry<
  (displays: readonly Display[]) => void | Promise<void>
>(() => {
  displayChannel.call("subscribe_display_change");
  return () => {
    displayChannel.call("unsubscribe_display_change");
  };
});

displayChannel.onEvents<DisplayEventRecord>((eventRecord) => {
  if (eventRecord.type !== "display_change") {
    return;
  }
  listenerRegistry.notify(
    (eventRecord.displays ?? []).map((descriptor) => normalizeDisplay(descriptor)),
  );
});

/**
 * Returns all connected displays.
 *
 * @returns Promise resolving to a snapshot of all connected displays.
 * @supports native
 *
 * @example
 * ```ts
 * import { getDisplays } from "ttunlov:app/display";
 *
 * const displays = await getDisplays();
 * for (const display of displays) {
 *   console.log(
 *     `${display.id}: ${display.bounds.width}x${display.bounds.height} (primary=${display.isPrimary})`,
 *   );
 * }
 * ```
 */
export function getDisplays(): Promise<readonly Display[]> {
  return displayChannel
    .callAsync<readonly RawDisplayDescriptor[]>("get_displays")
    .then((rawList) => rawList.map((descriptor) => normalizeDisplay(descriptor)));
}

/**
 * Returns the primary display.
 *
 * @returns Promise resolving to the primary `Display`.
 * @supports native
 *
 * @example
 * ```ts
 * import { getPrimaryDisplay } from "ttunlov:app/display";
 *
 * const primary = await getPrimaryDisplay();
 * console.log(`Primary refresh rate: ${primary.refreshRateHz ?? "unknown"} Hz`);
 * ```
 */
export function getPrimaryDisplay(): Promise<Display> {
  return displayChannel
    .callAsync<RawDisplayDescriptor>("get_primary_display")
    .then(normalizeDisplay);
}

/**
 * Subscribes to connect, disconnect, rotation, scale-factor, and safe-area updates.
 * Passive, so it does not keep the event loop alive.
 *
 * @param handler Invoked with the updated display list.
 * @returns `Disposable` subscription.
 * @supports native
 *
 * @example
 * ```ts
 * import type { Display } from "ttunlov:app/display";
 * import { onDisplayChange } from "ttunlov:app/display";
 *
 * using sub = onDisplayChange((displays: readonly Display[]) => {
 *   console.log(`Display update: ${displays.length} active display(s)`);
 * });
 * console.log(`Display listener active: ${!sub.disposed}`);
 * ```
 */
export function onDisplayChange(
  handler: (displays: readonly Display[]) => void | Promise<void>,
): Disposable {
  return listenerRegistry.add(handler);
}
