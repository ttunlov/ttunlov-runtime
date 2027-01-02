/**
 * Tests for `ttunlov:runtime/process` identity, arguments, working directory, priority, and umask.
 */
import { createTemporaryDirectory } from "ttunlov:io/filesystem";
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import { isAbsolute } from "ttunlov:platform/path";
import {
  getArguments,
  getExecutablePath,
  getPID,
  getPPID,
  getPriority,
  getUmask,
  getWorkingDirectory,
  PROCESS_PRIORITY,
  ProcessError,
  setPriority,
  setUmask,
  setWorkingDirectory,
} from "ttunlov:runtime/process";
import type { TestContext } from "ttunlov:test/runner";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const isPOSIX =
  getOperatingSystem() === OPERATING_SYSTEM.linux ||
  getOperatingSystem() === OPERATING_SYSTEM.macos;

describe.sequential("ttunlov:runtime/process", () => {
  test("getPID, getPPID, getExecutablePath, and getArguments return valid process metadata", () => {
    const processID = getPID();
    const parentProcessID = getPPID();
    const executablePath = getExecutablePath();
    const startupArguments = getArguments();

    expect(Number.isInteger(processID)).toBe(true);
    expect(processID).toBeGreaterThan(0);
    expect(Number.isInteger(parentProcessID)).toBe(true);
    expect(parentProcessID).toBeGreaterThanOrEqual(0);
    expect(executablePath.length).toBeGreaterThan(0);
    expect(isAbsolute(executablePath)).toBe(true);
    expect(Array.isArray(startupArguments)).toBe(true);
    expect(Object.isFrozen(startupArguments)).toBe(true);
  });

  test("getWorkingDirectory and setWorkingDirectory change and restore directory", async () => {
    const originalDirectory = getWorkingDirectory();
    expect(isAbsolute(originalDirectory)).toBe(true);

    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-process-cwd-",
    });

    try {
      setWorkingDirectory(temporaryDirectory.path);
      expect(getWorkingDirectory()).toBe(temporaryDirectory.path);
    } finally {
      setWorkingDirectory(originalDirectory);
    }

    expect(getWorkingDirectory()).toBe(originalDirectory);
    assertThrows(() => {
      setWorkingDirectory("");
    }, ProcessError);
    assertThrows(() => {
      setWorkingDirectory("/nonexistent/ttunlov-missing-directory-path");
    }, ProcessError);
  });

  test("PROCESS_PRIORITY presets and getPriority/setPriority validation", () => {
    expect(PROCESS_PRIORITY.low).toBe(19);
    expect(PROCESS_PRIORITY.belowNormal).toBe(10);
    expect(PROCESS_PRIORITY.normal).toBe(0);
    expect(PROCESS_PRIORITY.aboveNormal).toBe(-7);
    expect(PROCESS_PRIORITY.high).toBe(-14);
    expect(PROCESS_PRIORITY.highest).toBe(-20);

    const currentPriority = getPriority();
    expect(Number.isInteger(currentPriority)).toBe(true);
    expect(currentPriority).toBeGreaterThanOrEqual(-20);
    expect(currentPriority).toBeLessThanOrEqual(19);

    assertThrows(() => {
      setPriority(999);
    }, ProcessError);
  });

  test("getUmask and setUmask round-trip POSIX mask and reject out-of-range values", async (context: Readonly<TestContext>) => {
    if (!isPOSIX) {
      return;
    }

    const originalMask = getUmask();
    expect(originalMask).toBeGreaterThanOrEqual(0);
    expect(originalMask).toBeLessThanOrEqual(0o777);

    try {
      const previousMask = setUmask(0o027);
      expect(previousMask).toBe(originalMask);
      expect(getUmask()).toBe(0o027);
    } finally {
      setUmask(originalMask);
    }

    expect(getUmask()).toBe(originalMask);
    await context.step("rejects mask > 0o777", () => {
      assertThrows(() => setUmask(0o1000), ProcessError);
    });
    await context.step("rejects negative mask", () => {
      assertThrows(() => setUmask(-1), TypeError);
    });
  });
});
