/**
 * Tests for `ttunlov:app/display` covering display enumeration, primary display lookup,
 * descriptor shape validation, and passive display-change listener disposal.
 */
import { getDisplays, getPrimaryDisplay, onDisplayChange } from "ttunlov:app/display";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:app/display", () => {
  test("getDisplays returns at least one display with valid geometry", async () => {
    const displays = await getDisplays();
    expect(displays.length).toBeGreaterThan(0);

    for (const display of displays) {
      expect(typeof display.id).toBe("string");
      expect(display.id.length).toBeGreaterThan(0);
      expect(typeof display.isPrimary).toBe("boolean");
      expect(display.scaleFactor).toBeGreaterThan(0);
      expect(display.bounds.width).toBeGreaterThan(0);
      expect(display.bounds.height).toBeGreaterThan(0);
      expect(display.workArea.width).toBeGreaterThan(0);
      expect(display.workArea.height).toBeGreaterThan(0);
      expect(display.safeAreaInsets.top).toBeGreaterThanOrEqual(0);
      expect(display.safeAreaInsets.right).toBeGreaterThanOrEqual(0);
      expect(display.safeAreaInsets.bottom).toBeGreaterThanOrEqual(0);
      expect(display.safeAreaInsets.left).toBeGreaterThanOrEqual(0);
      expect(display.name === undefined || typeof display.name === "string").toBe(true);
      expect(
        display.refreshRateHz === undefined ||
          (typeof display.refreshRateHz === "number" && display.refreshRateHz > 0),
      ).toBe(true);
    }
  });

  test("getPrimaryDisplay returns a primary display matching getDisplays", async () => {
    const [displays, primary] = await Promise.all([getDisplays(), getPrimaryDisplay()]);
    expect(primary.isPrimary).toBe(true);

    const matchingDisplay = displays.find((candidate) => candidate.id === primary.id);
    expect(matchingDisplay).toBeDefined();
    expect(matchingDisplay?.bounds).toEqual(primary.bounds);
    expect(matchingDisplay?.scaleFactor).toBe(primary.scaleFactor);
  });

  test("onDisplayChange supports subscribe, idempotent disposal, and multiple listeners", () => {
    const firstSubscription = onDisplayChange(() => {
      // Listener registered to verify subscription lifecycle.
    });
    const secondSubscription = onDisplayChange(() => {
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
