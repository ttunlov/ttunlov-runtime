/**
 * Tests for `ttunlov:platform/hot-reload`.
 */
import type { HotReloadEvent } from "ttunlov:platform/hot-reload";
import { IS_HOT_RELOAD_ENABLED, onHotReload } from "ttunlov:platform/hot-reload";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("platform/hot-reload", () => {
  test("IS_HOT_RELOAD_ENABLED is false under ttunlov test", () => {
    expect(typeof IS_HOT_RELOAD_ENABLED).toBe("boolean");
    expect(IS_HOT_RELOAD_ENABLED).toBe(false);
  });

  test("onHotReload subscribes to dispatched events and unsubscribes on dispose", () => {
    const received: HotReloadEvent[] = [];
    const subscription = onHotReload((event) => {
      received.push(event);
    });

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- internal global hook used for testing hot-reload dispatch
    const dispatch = Reflect.get(globalThis, "__ttunlov_dispatch_hot_reload") as (
      event: HotReloadEvent,
    ) => void;
    expect(typeof dispatch).toBe("function");

    dispatch({
      paths: ["src/styles.css"],
      stylesheets: ["body { color: red; }"],
      type: "css",
    });
    dispatch({
      message: "Syntax error in App.svelte",
      type: "error",
    });
    dispatch({
      paths: ["src/App.svelte"],
      type: "reload",
    });

    expect(received.length).toBe(3);
    expect(received[0]).toEqual({
      paths: ["src/styles.css"],
      stylesheets: ["body { color: red; }"],
      type: "css",
    });
    expect(received[1]).toEqual({
      message: "Syntax error in App.svelte",
      type: "error",
    });
    expect(received[2]).toEqual({
      paths: ["src/App.svelte"],
      type: "reload",
    });

    subscription[Symbol.dispose]();
    expect(subscription.disposed).toBe(true);

    dispatch({ paths: ["src/App.svelte"], type: "reload" });
    expect(received.length).toBe(3);
  });

  test("onHotReload rejects non-function handlers", () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    assertThrows(() => onHotReload(null as unknown as () => void), TypeError);
  });
});
