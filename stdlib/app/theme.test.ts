/**
 * Tests for `ttunlov:app/theme` covering theme constants, system theme snapshot shape,
 * hex accent color normalization, and passive theme-change listener disposal.
 */
import {
  COLOR_SCHEME,
  CONTRAST_PREFERENCE,
  getSystemTheme,
  onSystemThemeChange,
} from "ttunlov:app/theme";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:app/theme", () => {
  test("exports expected color scheme and contrast preference constants", () => {
    expect(COLOR_SCHEME).toEqual({
      light: "light",
      dark: "dark",
    });
    expect(CONTRAST_PREFERENCE).toEqual({
      standard: "standard",
      high: "high",
    });
  });

  test("getSystemTheme returns a valid SystemTheme snapshot", () => {
    const theme = getSystemTheme();
    expect(
      theme.colorScheme === COLOR_SCHEME.light || theme.colorScheme === COLOR_SCHEME.dark,
    ).toBe(true);
    expect(
      theme.contrast === CONTRAST_PREFERENCE.standard ||
        theme.contrast === CONTRAST_PREFERENCE.high,
    ).toBe(true);
    expect(typeof theme.reducedMotion).toBe("boolean");

    if (theme.accentColor !== undefined) {
      expect(theme.accentColor).toMatch(/^#[0-9a-f]{6}$/u);
    }
  });

  test("onSystemThemeChange supports subscribe, idempotent disposal, and multiple listeners", () => {
    const firstSubscription = onSystemThemeChange(() => {
      // Listener registered to verify subscription lifecycle.
    });
    const secondSubscription = onSystemThemeChange(() => {
      // Second listener registered while first is active.
    });

    expect(firstSubscription.disposed).toBe(false);
    expect(secondSubscription.disposed).toBe(false);

    firstSubscription[Symbol.dispose]();
    expect(firstSubscription.disposed).toBe(true);
    expect(secondSubscription.disposed).toBe(false);

    firstSubscription[Symbol.dispose]();
    expect(firstSubscription.disposed).toBe(true);

    secondSubscription[Symbol.dispose]();
    expect(secondSubscription.disposed).toBe(true);
  });
});
