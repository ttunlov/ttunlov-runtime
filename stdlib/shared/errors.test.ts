import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("UnsupportedPlatformError", () => {
  test("constructs with default empty message and expected name", () => {
    const error = new UnsupportedPlatformError();
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(UnsupportedPlatformError);
    expect(error.name).toBe("UnsupportedPlatformError");
    expect(error.message).toBe("");
    expect(error.cause).toBeUndefined();
  });

  test("preserves diagnostic message and underlying cause", () => {
    const rootCause = new Error("syscall unavailable");
    const error = new UnsupportedPlatformError("setUmask unsupported on this OS", {
      cause: rootCause,
    });
    expect(error.name).toBe("UnsupportedPlatformError");
    expect(error.message).toBe("setUmask unsupported on this OS");
    expect(error.cause).toBe(rootCause);
  });
});
