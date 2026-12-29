/**
 * Tests for `ttunlov:platform/operating-system` host metadata and constant exports.
 */
import {
  ARCHITECTURE,
  ENDIANNESS,
  getArchitecture,
  getEndianness,
  getHostname,
  getKernelRelease,
  getNetworkInterfaces,
  getOperatingSystem,
  getTargetTriple,
  getUptimeSeconds,
  getUserInfo,
  getVersion,
  IP_FAMILY,
  isApplePlatform,
  OPERATING_SYSTEM,
  OperatingSystemError,
} from "ttunlov:platform/operating-system";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:platform/operating-system", () => {
  test("operating system, architecture, endianness, and target triple are valid constants", () => {
    const operatingSystem = getOperatingSystem();
    const architecture = getArchitecture();
    const endianness = getEndianness();
    const targetTriple = getTargetTriple();

    expect(Object.values(OPERATING_SYSTEM)).toContain(operatingSystem);
    expect(Object.values(ARCHITECTURE)).toContain(architecture);
    expect(Object.values(ENDIANNESS)).toContain(endianness);
    expect(targetTriple.length).toBeGreaterThan(0);
    expect(targetTriple).toContain("-");

    // Subsequent calls return the same cached static identity.
    expect(getOperatingSystem()).toBe(operatingSystem);
    expect(getArchitecture()).toBe(architecture);
    expect(getTargetTriple()).toBe(targetTriple);
  });

  test("isApplePlatform identifies macOS and iOS", () => {
    expect(isApplePlatform(OPERATING_SYSTEM.macos)).toBe(true);
    expect(isApplePlatform(OPERATING_SYSTEM.ios)).toBe(true);
    expect(isApplePlatform(OPERATING_SYSTEM.linux)).toBe(false);
    expect(isApplePlatform(OPERATING_SYSTEM.windows)).toBe(false);
    expect(isApplePlatform(OPERATING_SYSTEM.android)).toBe(false);
  });

  test("kernel release, version, hostname, and uptime report valid host state", () => {
    const kernelRelease = getKernelRelease();
    const version = getVersion();
    const hostname = getHostname();
    const uptimeSeconds = getUptimeSeconds();

    expect(kernelRelease.length).toBeGreaterThan(0);
    expect(version.length).toBeGreaterThan(0);
    expect(hostname.length).toBeGreaterThan(0);
    expect(Number.isInteger(uptimeSeconds)).toBe(true);
    expect(uptimeSeconds).toBeGreaterThanOrEqual(0);
  });

  test("getNetworkInterfaces returns well-formed IPv4 and IPv6 descriptors", () => {
    const interfaces = getNetworkInterfaces();
    expect(interfaces.length).toBeGreaterThan(0);

    for (const addressEntry of interfaces) {
      expect(addressEntry.name.length).toBeGreaterThan(0);
      expect(Object.values(IP_FAMILY)).toContain(addressEntry.family);
      expect(addressEntry.address.length).toBeGreaterThan(0);
      expect(addressEntry.netmask.length).toBeGreaterThan(0);
      expect(addressEntry.MACAddress.length).toBeGreaterThan(0);
      expect(typeof addressEntry.isInternal).toBe("boolean");
      if (addressEntry.CIDR !== null) {
        expect(addressEntry.CIDR).toContain("/");
      }
    }

    const loopbackEntries = interfaces.filter((entry) => entry.isInternal);
    expect(loopbackEntries.length).toBeGreaterThan(0);
  });

  test("getUserInfo returns valid current user metadata", () => {
    const userInfo = getUserInfo();
    expect(userInfo.username.length).toBeGreaterThan(0);

    const operatingSystem = getOperatingSystem();
    if (operatingSystem === OPERATING_SYSTEM.linux || operatingSystem === OPERATING_SYSTEM.macos) {
      expect(typeof userInfo.UID).toBe("number");
      expect(typeof userInfo.GID).toBe("number");
    }
  });

  test("OperatingSystemError preserves name and message", () => {
    const error = new OperatingSystemError("query failed");
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(OperatingSystemError);
    expect(error.name).toBe("OperatingSystemError");
    expect(error.message).toBe("query failed");
  });
});
