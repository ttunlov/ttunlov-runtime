import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { getRouteContext, mountSPA } from "ttunlov:webapp/client";
import { defineView } from "ttunlov:webapp/svelte";

describe("ttunlov:webapp/client", () => {
  test("getRouteContext throws outside a mounted Svelte component tree", () => {
    expect(() => getRouteContext()).toThrow();
  });

  test("mountSPA throws UnsupportedPlatformError outside a browser environment", async () => {
    const fakeTarget = {} as unknown as Element;
    await expect(
      mountSPA({
        routes: [defineView("/", () => null)],
        target: fakeTarget,
      }),
    ).rejects.toThrow(UnsupportedPlatformError);
  });
});
