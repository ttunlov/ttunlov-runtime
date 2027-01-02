import {
  IS_DEBUG,
  IS_RELEASE,
  TARGET_ARCHITECTURE,
  TARGET_OPERATING_SYSTEM,
  TARGET_TRIPLE,
  TTUNLOV_BUILD_DATE,
  TTUNLOV_REPOSITORY_URL,
  TTUNLOV_TEMPLATES,
  TTUNLOV_VERSION,
} from "ttunlov:platform/build";
import {
  ARCHITECTURE,
  getArchitecture,
  getOperatingSystem,
  OPERATING_SYSTEM,
} from "ttunlov:platform/operating-system";
import { assertArray } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("platform/build", () => {
  test("exports a non-empty version or commit hash string", () => {
    expect(TTUNLOV_VERSION).toMatch(/^(?:\d+\.\d+\.\d+(?:[-+].+)?|[0-9a-f]{7,40})$/u);
  });

  test("exports a valid UTC compact ISO build date integer (YYYYMMDD)", () => {
    expect(typeof TTUNLOV_BUILD_DATE).toBe("number");
    expect(Number.isInteger(TTUNLOV_BUILD_DATE)).toBe(true);
    expect(String(TTUNLOV_BUILD_DATE)).toMatch(/^\d{8}$/u);
    const year = Math.floor(TTUNLOV_BUILD_DATE / 10_000);
    const month = Math.floor((TTUNLOV_BUILD_DATE % 10_000) / 100);
    const day = TTUNLOV_BUILD_DATE % 100;
    expect(year).toBeGreaterThanOrEqual(2025);
    expect(month).toBeGreaterThanOrEqual(1);
    expect(month).toBeLessThanOrEqual(12);
    expect(day).toBeGreaterThanOrEqual(1);
    expect(day).toBeLessThanOrEqual(31);
  });

  test("exports target triple, architecture, and operating system matching the host on native runs", () => {
    expect(TARGET_TRIPLE.length).toBeGreaterThan(0);
    expect(TARGET_TRIPLE).toContain("-");
    expect(Object.values(ARCHITECTURE)).toContain(TARGET_ARCHITECTURE);
    expect(TARGET_ARCHITECTURE).toBe(getArchitecture());
    expect(Object.values(OPERATING_SYSTEM)).toContain(TARGET_OPERATING_SYSTEM);
    expect(TARGET_OPERATING_SYSTEM).toBe(getOperatingSystem());
  });

  test("exports mutually exclusive IS_DEBUG and IS_RELEASE flags", () => {
    expect(typeof IS_DEBUG).toBe("boolean");
    expect(typeof IS_RELEASE).toBe("boolean");
    expect(IS_DEBUG).toBe(!IS_RELEASE);
  });

  test("exports a non-empty repository URL and templates array", () => {
    expect(TTUNLOV_REPOSITORY_URL).toMatch(/^https?:\/\/.+/u);
    assertArray(TTUNLOV_TEMPLATES);
    for (const template of TTUNLOV_TEMPLATES) {
      expect(Object.values(OPERATING_SYSTEM)).toContain(template.platform);
      expect(Object.values(ARCHITECTURE)).toContain(template.architecture);
      expect(template.triple).toContain("-");
      expect(template.archive).toEndWith(".tar.zst");
      expect(template.sha256).toMatch(/^[0-9a-f]{64}$/u);
    }
  });
});
