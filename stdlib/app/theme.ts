/**
 * `ttunlov:app/theme`: Reads and observes OS color scheme, contrast, reduced-motion, and accent color preferences.
 */
import type { Disposable } from "ttunlov:shared/types";
import { createListenerRegistry } from "ttunlov:shared/listeners";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_ui_theme_bridge: __TtunlovHostChannelBridge;

/**
 * Frozen lookup for `light` and `dark`.
 *
 * @example
 * ```ts
 * import { COLOR_SCHEME, getSystemTheme } from "ttunlov:app/theme";
 *
 * if (getSystemTheme().colorScheme === COLOR_SCHEME.dark) {
 *   console.log("Using dark palette.");
 * }
 * ```
 */
export const COLOR_SCHEME = {
  light: "light",
  dark: "dark",
} as const;

/**
 * Frozen lookup for `standard` and `high`.
 *
 * @example
 * ```ts
 * import { CONTRAST_PREFERENCE, getSystemTheme } from "ttunlov:app/theme";
 *
 * if (getSystemTheme().contrast === CONTRAST_PREFERENCE.high) {
 *   console.log("Using high-contrast borders.");
 * }
 * ```
 */
export const CONTRAST_PREFERENCE = {
  standard: "standard",
  high: "high",
} as const;

/**
 * `"light" | "dark"` OS color scheme.
 *
 * @example
 * ```ts
 * import type { ColorScheme } from "ttunlov:app/theme";
 * import { COLOR_SCHEME, getSystemTheme } from "ttunlov:app/theme";
 *
 * const scheme: ColorScheme = getSystemTheme().colorScheme;
 * console.log(`Is dark mode: ${scheme === COLOR_SCHEME.dark}`);
 * ```
 */
export type ColorScheme = (typeof COLOR_SCHEME)[keyof typeof COLOR_SCHEME];

/**
 * `"standard" | "high"` OS contrast preference.
 *
 * @example
 * ```ts
 * import type { ContrastPreference } from "ttunlov:app/theme";
 * import { CONTRAST_PREFERENCE, getSystemTheme } from "ttunlov:app/theme";
 *
 * const contrast: ContrastPreference = getSystemTheme().contrast;
 * console.log(`High contrast: ${contrast === CONTRAST_PREFERENCE.high}`);
 * ```
 */
export type ContrastPreference = (typeof CONTRAST_PREFERENCE)[keyof typeof CONTRAST_PREFERENCE];

/**
 * Current OS appearance and accessibility settings.
 *
 * @example
 * ```ts
 * import type { SystemTheme } from "ttunlov:app/theme";
 * import { COLOR_SCHEME, getSystemTheme } from "ttunlov:app/theme";
 *
 * const theme: SystemTheme = getSystemTheme();
 * const modeLabel = theme.colorScheme === COLOR_SCHEME.dark ? "dark" : "light";
 * console.log(`Theme: ${modeLabel}, accent=${theme.accentColor ?? "default"}`);
 * ```
 */
export interface SystemTheme {
  /** Lowercase `#rrggbb` hex, or `undefined` if unavailable. */
  readonly accentColor: string | undefined;
  /** `"light"` or `"dark"`. */
  readonly colorScheme: ColorScheme;
  /** `"standard"` or `"high"`. */
  readonly contrast: ContrastPreference;
  /** `true` when reduced motion is enabled. */
  readonly reducedMotion: boolean;
}

interface RawThemeSnapshot {
  readonly accentColor: string | null;
  readonly colorScheme: ColorScheme;
  readonly contrast: ContrastPreference;
  readonly reducedMotion: boolean;
}

interface ThemeEventRecord {
  readonly theme?: RawThemeSnapshot;
  readonly type: string;
}

function normalizeHexAccentColor(rawColor: string | null): string | undefined {
  if (rawColor === null) {
    return undefined;
  }
  const trimmed = rawColor.trim();
  const hexDigits = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (!/^[0-9a-fA-F]+$/.test(hexDigits)) {
    return undefined;
  }
  if (hexDigits.length === 6) {
    return `#${hexDigits.toLowerCase()}`;
  }
  if (hexDigits.length === 3) {
    const lower = hexDigits.toLowerCase();
    return `#${lower[0]}${lower[0]}${lower[1]}${lower[1]}${lower[2]}${lower[2]}`;
  }
  return undefined;
}

function normalizeTheme(raw: RawThemeSnapshot): SystemTheme {
  return {
    accentColor: normalizeHexAccentColor(raw.accentColor),
    colorScheme: raw.colorScheme,
    contrast: raw.contrast,
    reducedMotion: raw.reducedMotion,
  };
}

const themeChannel = __ttunlov_create_host_channel(__ttunlov_ui_theme_bridge, {
  defaultErrorName: "ThemeError",
  drainOperation: "drain_events",
});

const listenerRegistry = createListenerRegistry<(theme: SystemTheme) => void | Promise<void>>(
  () => {
    themeChannel.call("subscribe_theme_change");
    return () => {
      themeChannel.call("unsubscribe_theme_change");
    };
  },
);

themeChannel.onEvents<ThemeEventRecord>((eventRecord) => {
  if (eventRecord.type !== "theme_change" || eventRecord.theme === undefined) {
    return;
  }
  const normalized = normalizeTheme(eventRecord.theme);
  listenerRegistry.notify(normalized);
});

/**
 * Synchronously reads current OS theme and accessibility settings.
 *
 * @returns Current `SystemTheme`.
 * @supports native
 *
 * @example
 * ```ts
 * import type { SystemTheme } from "ttunlov:app/theme";
 * import { COLOR_SCHEME, CONTRAST_PREFERENCE, getSystemTheme } from "ttunlov:app/theme";
 *
 * function describeTheme(theme: SystemTheme): string {
 *   const mode = theme.colorScheme === COLOR_SCHEME.dark ? "dark" : "light";
 *   const contrast = theme.contrast === CONTRAST_PREFERENCE.high ? "high-contrast" : "standard";
 *   return `${mode}/${contrast}, reducedMotion=${theme.reducedMotion}, accent=${theme.accentColor ?? "none"}`;
 * }
 *
 * console.log(`Initial theme: ${describeTheme(getSystemTheme())}`);
 * ```
 */
export function getSystemTheme(): SystemTheme {
  const raw = themeChannel.call<RawThemeSnapshot>("get_system_theme");
  return normalizeTheme(raw);
}

/**
 * Subscribes to color scheme, contrast, reduced-motion, and accent color changes.
 * Passive, so it does not keep the event loop alive.
 *
 * @param handler Invoked with the updated `SystemTheme`.
 * @returns `Disposable` subscription.
 * @supports native
 *
 * @example
 * ```ts
 * import type { SystemTheme } from "ttunlov:app/theme";
 * import { onSystemThemeChange } from "ttunlov:app/theme";
 *
 * using sub = onSystemThemeChange((updated: SystemTheme) => {
 *   console.log(`Theme changed: ${updated.colorScheme}, accent=${updated.accentColor ?? "none"}`);
 * });
 * console.log(`Theme listener active: ${!sub.disposed}`);
 * ```
 */
export function onSystemThemeChange(
  handler: (theme: SystemTheme) => void | Promise<void>,
): Disposable {
  return listenerRegistry.add(handler);
}
