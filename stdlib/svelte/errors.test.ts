/**
 * Tests for `ttunlov:svelte/errors` covering `SvelteContextError` construction and narrowing.
 */
import { SvelteContextError } from "ttunlov:svelte/errors";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:svelte/errors", () => {
  test("constructs default SvelteContextError with proper prototype and name", () => {
    const error = new SvelteContextError();
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(SvelteContextError);
    expect(error.name).toBe("SvelteContextError");
    expect(error.message).toBe("");
    expect(error.cause).toBeUndefined();
    expect(typeof error.stack).toBe("string");
  });

  test("preserves message and cause options", () => {
    const rootCause = new ReferenceError("no component");
    const error = new SvelteContextError("Outside Svelte component tree", { cause: rootCause });
    expect(error.name).toBe("SvelteContextError");
    expect(error.message).toBe("Outside Svelte component tree");
    expect(error.cause).toBe(rootCause);
  });
});
