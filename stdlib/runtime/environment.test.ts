import { get as getEnvironmentVariable } from "ttunlov:platform/environment";
import { IS_HEADLESS } from "ttunlov:runtime/environment";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:runtime/environment", () => {
  test("IS_HEADLESS reflects TTUNLOV_RUNTIME_HEADLESS at module load", () => {
    expect(typeof IS_HEADLESS).toBe("boolean");
    expect(IS_HEADLESS).toBe(getEnvironmentVariable("TTUNLOV_RUNTIME_HEADLESS") === "1");
  });
});
