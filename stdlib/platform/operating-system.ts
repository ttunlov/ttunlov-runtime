/**
 * `ttunlov:platform/operating-system`: Reads host operating system identity, kernel release,
 * version, hostname, uptime, network interfaces, and current user metadata.
 */

declare const $ttunlov_platform_operating_system_bridge: __TtunlovHostChannelBridge;

/**
 * Thrown when a host operating system metadata query fails.
 *
 * @example
 * ```ts
 * import { getHostname, OperatingSystemError } from "ttunlov:platform/operating-system";
 *
 * try {
 *   console.log(getHostname());
 * } catch (error: unknown) {
 *   if (error instanceof OperatingSystemError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class OperatingSystemError extends Error {
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "OperatingSystemError";
  }
}

/**
 * Supported target operating system identifiers.
 *
 * @example
 * ```ts
 * import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
 *
 * console.log(getOperatingSystem() === OPERATING_SYSTEM.macos);
 * ```
 */
export const OPERATING_SYSTEM = {
  android: "android",
  ios: "ios",
  linux: "linux",
  macos: "macos",
  windows: "windows",
} as const;

/**
 * Normalized operating system identifier.
 *
 * @example
 * ```ts
 * import type { OperatingSystem } from "ttunlov:platform/operating-system";
 * import { getOperatingSystem } from "ttunlov:platform/operating-system";
 *
 * const currentOS: OperatingSystem = getOperatingSystem();
 * console.log(currentOS);
 * ```
 */
export type OperatingSystem = (typeof OPERATING_SYSTEM)[keyof typeof OPERATING_SYSTEM];

/**
 * Supported target CPU architecture identifiers.
 *
 * @example
 * ```ts
 * import { ARCHITECTURE, getArchitecture } from "ttunlov:platform/operating-system";
 *
 * console.log(getArchitecture() === ARCHITECTURE.arm64);
 * ```
 */
export const ARCHITECTURE = {
  arm32: "arm32",
  arm64: "arm64",
  x86: "x86",
  x86_64: "x86-64",
} as const;

/**
 * Normalized CPU architecture identifier.
 *
 * @example
 * ```ts
 * import type { Architecture } from "ttunlov:platform/operating-system";
 * import { getArchitecture } from "ttunlov:platform/operating-system";
 *
 * const currentArchitecture: Architecture = getArchitecture();
 * console.log(currentArchitecture);
 * ```
 */
export type Architecture = (typeof ARCHITECTURE)[keyof typeof ARCHITECTURE];

/**
 * Native CPU byte-order identifiers.
 *
 * @example
 * ```ts
 * import { ENDIANNESS, getEndianness } from "ttunlov:platform/operating-system";
 *
 * console.log(getEndianness() === ENDIANNESS.little);
 * ```
 */
export const ENDIANNESS = {
  big: "big",
  little: "little",
} as const;

/**
 * Native CPU byte order.
 *
 * @example
 * ```ts
 * import type { Endianness } from "ttunlov:platform/operating-system";
 * import { getEndianness } from "ttunlov:platform/operating-system";
 *
 * const byteOrder: Endianness = getEndianness();
 * console.log(byteOrder);
 * ```
 */
export type Endianness = (typeof ENDIANNESS)[keyof typeof ENDIANNESS];

/**
 * Network interface IP address family identifiers.
 *
 * @example
 * ```ts
 * import { getNetworkInterfaces, IP_FAMILY } from "ttunlov:platform/operating-system";
 *
 * const ipv4Entries = getNetworkInterfaces().filter((entry) => entry.family === IP_FAMILY.IPv4);
 * console.log(ipv4Entries.length);
 * ```
 */
export const IP_FAMILY = {
  IPv4: "IPv4",
  IPv6: "IPv6",
} as const;

/**
 * Network interface IP address family.
 *
 * @example
 * ```ts
 * import type { IPFamily } from "ttunlov:platform/operating-system";
 * import { IP_FAMILY } from "ttunlov:platform/operating-system";
 *
 * const family: IPFamily = IP_FAMILY.IPv6;
 * console.log(family);
 * ```
 */
export type IPFamily = (typeof IP_FAMILY)[keyof typeof IP_FAMILY];

/**
 * Assigned IP address entry on a host network interface.
 *
 * @example
 * ```ts
 * import type { NetworkInterfaceAddress } from "ttunlov:platform/operating-system";
 * import { getNetworkInterfaces } from "ttunlov:platform/operating-system";
 *
 * const addresses: NetworkInterfaceAddress[] = getNetworkInterfaces();
 * console.log(addresses.length);
 * ```
 */
export interface NetworkInterfaceAddress {
  /** Formatted IP address string. */
  readonly address: string;
  /** CIDR notation (`"<address>/<prefix>"`), or `null` if unavailable. */
  readonly CIDR: string | null;
  /** IP address family (`"IPv4"` or `"IPv6"`). */
  readonly family: IPFamily;
  /** Whether the interface is a loopback interface. */
  readonly isInternal: boolean;
  /** Lowercase colon-separated MAC address (`"00:00:00:00:00:00"` when unavailable). */
  readonly MACAddress: string;
  /** Interface name such as `"lo"`, `"eth0"`, or `"en0"`. */
  readonly name: string;
  /** Formatted subnet mask string. */
  readonly netmask: string;
  /**
   * Optional IPv6 scope identifier.
   *
   * @default `undefined`
   */
  readonly scopeID?: number;
}

/**
 * Identity metadata for the current operating system user.
 *
 * @example
 * ```ts
 * import type { UserInfo } from "ttunlov:platform/operating-system";
 * import { getUserInfo } from "ttunlov:platform/operating-system";
 *
 * const currentUser: UserInfo = getUserInfo();
 * console.log(currentUser.username);
 * ```
 */
export interface UserInfo {
  /** Numeric primary group ID, or `null` when unavailable on the host platform. */
  readonly GID: number | null;
  /** Home directory path, or `null` when unavailable. */
  readonly homeDirectory: string | null;
  /** Login shell path, or `null` when unavailable on the host platform. */
  readonly shell: string | null;
  /** Numeric user ID, or `null` when unavailable on the host platform. */
  readonly UID: number | null;
  /** Current login username. */
  readonly username: string;
}

interface StaticOperatingSystemInfo {
  readonly architecture: Architecture;
  readonly kernelRelease: string;
  readonly operatingSystem: OperatingSystem;
  readonly targetTriple: string;
  readonly version: string;
}

const HOST_ENDIANNESS: Endianness =
  new Uint8Array(new Uint16Array([0x0102]).buffer)[0] === 0x02 ? ENDIANNESS.little : ENDIANNESS.big;

let cachedPlatformOperatingSystemChannel: __TtunlovHostChannel | null = null;

function getPlatformOperatingSystemChannel(): __TtunlovHostChannel {
  if (cachedPlatformOperatingSystemChannel === null) {
    cachedPlatformOperatingSystemChannel = $ttunlov_create_host_channel(
      $ttunlov_platform_operating_system_bridge,
      {
        defaultErrorName: "OperatingSystemError",
        errorConstructors: {
          Error,
          OperatingSystemError,
          TypeError,
        },
      },
    );
  }
  return cachedPlatformOperatingSystemChannel;
}

let cachedStaticInfo: StaticOperatingSystemInfo | null = null;

function readStaticInfo(): StaticOperatingSystemInfo {
  if (cachedStaticInfo === null) {
    cachedStaticInfo = getPlatformOperatingSystemChannel().call<StaticOperatingSystemInfo>(
      "static_info",
      {},
    );
  }
  return cachedStaticInfo;
}

/**
 * Returns the normalized host operating system identifier.
 *
 * @returns One of `"linux"`, `"macos"`, `"windows"`, `"android"`, or `"ios"`.
 * @supports native
 *
 * @example
 * ```ts
 * import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
 *
 * if (getOperatingSystem() === OPERATING_SYSTEM.linux) {
 *   console.log("Running on Linux");
 * }
 * ```
 */
export function getOperatingSystem(): OperatingSystem {
  return readStaticInfo().operatingSystem;
}

/**
 * Returns `true` when `operatingSystem` is an Apple operating system (`"macos"` or `"ios"`).
 *
 * @param operatingSystem Normalized operating system identifier.
 * @returns `true` for `"macos"` or `"ios"`, otherwise `false`.
 *
 * @example
 * ```ts
 * import { isApplePlatform, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
 *
 * console.log(isApplePlatform(OPERATING_SYSTEM.macos));
 * ```
 */
export function isApplePlatform(operatingSystem: OperatingSystem): boolean {
  return operatingSystem === OPERATING_SYSTEM.macos || operatingSystem === OPERATING_SYSTEM.ios;
}

/**
 * Returns the normalized host CPU architecture identifier.
 *
 * @returns One of `"x86-64"`, `"x86"`, `"arm64"`, or `"arm32"`.
 * @supports native
 *
 * @example
 * ```ts
 * import { getArchitecture } from "ttunlov:platform/operating-system";
 *
 * console.log(getArchitecture());
 * ```
 */
export function getArchitecture(): Architecture {
  return readStaticInfo().architecture;
}

/**
 * Returns the native CPU byte order of the host platform.
 *
 * @returns Either `"little"` or `"big"`.
 *
 * @example
 * ```ts
 * import { getEndianness } from "ttunlov:platform/operating-system";
 *
 * console.log(getEndianness());
 * ```
 */
export function getEndianness(): Endianness {
  return HOST_ENDIANNESS;
}

/**
 * Returns the compile-time target triple for this executable.
 *
 * @returns Target triple string such as `"x86_64-unknown-linux-gnu"`.
 * @supports native
 *
 * @example
 * ```ts
 * import { getTargetTriple } from "ttunlov:platform/operating-system";
 *
 * console.log(getTargetTriple());
 * ```
 */
export function getTargetTriple(): string {
  return readStaticInfo().targetTriple;
}

/**
 * Returns the host kernel release string.
 *
 * @returns Kernel or NT release string such as `"6.12.5-200.fc41.x86_64"` or `"24.2.0"`.
 * @throws `OperatingSystemError` When the kernel release query fails.
 * @supports native
 *
 * @example
 * ```ts
 * import { getKernelRelease } from "ttunlov:platform/operating-system";
 *
 * console.log(getKernelRelease());
 * ```
 */
export function getKernelRelease(): string {
  return readStaticInfo().kernelRelease;
}

/**
 * Returns a human-readable operating system product version string.
 *
 * @returns OS product name and version such as `"Fedora Linux 41 (Workstation Edition)"`.
 * @throws `OperatingSystemError` When the operating system version query fails.
 * @supports native
 *
 * @example
 * ```ts
 * import { getVersion } from "ttunlov:platform/operating-system";
 *
 * console.log(getVersion());
 * ```
 */
export function getVersion(): string {
  return readStaticInfo().version;
}

/**
 * Returns the host machine network hostname.
 *
 * @returns Hostname string.
 * @throws `OperatingSystemError` When the hostname cannot be determined.
 * @supports native
 *
 * @example
 * ```ts
 * import { getHostname } from "ttunlov:platform/operating-system";
 *
 * console.log(getHostname());
 * ```
 */
export function getHostname(): string {
  const response = getPlatformOperatingSystemChannel().call<{ readonly hostname: string }>(
    "hostname",
    {},
  );
  return response.hostname;
}

/**
 * Returns the number of whole seconds elapsed since the host operating system booted.
 *
 * @returns System uptime in whole seconds.
 * @throws `OperatingSystemError` When system uptime cannot be queried.
 * @supports native
 *
 * @example
 * ```ts
 * import { getUptimeSeconds } from "ttunlov:platform/operating-system";
 *
 * console.log(`Uptime: ${getUptimeSeconds()}s`);
 * ```
 */
export function getUptimeSeconds(): number {
  const response = getPlatformOperatingSystemChannel().call<{ readonly uptimeSeconds: number }>(
    "uptime_seconds",
    {},
  );
  return response.uptimeSeconds;
}

/**
 * Returns a flat array of assigned IPv4 and IPv6 addresses across all host network interfaces.
 *
 * @returns Array of network interface address descriptors.
 * @throws `OperatingSystemError` When interface enumeration fails.
 * @supports native
 *
 * @example
 * ```ts
 * import { getNetworkInterfaces } from "ttunlov:platform/operating-system";
 *
 * for (const iface of getNetworkInterfaces()) {
 *   console.log(iface.name, iface.family, iface.address);
 * }
 * ```
 */
export function getNetworkInterfaces(): readonly NetworkInterfaceAddress[] {
  const response = getPlatformOperatingSystemChannel().call<{
    readonly interfaces: readonly NetworkInterfaceAddress[];
  }>("network_interfaces", {});
  return response.interfaces;
}

/**
 * Returns identity metadata for the current operating system user.
 *
 * @returns Current user metadata (`shell`, `UID`, and `GID` may be `null` when unavailable on the host platform).
 * @supports native
 *
 * @example
 * ```ts
 * import { getUserInfo } from "ttunlov:platform/operating-system";
 *
 * const user = getUserInfo();
 * console.log(user.username, user.homeDirectory);
 * ```
 */
export function getUserInfo(): UserInfo {
  const response = getPlatformOperatingSystemChannel().call<{ readonly user: UserInfo }>(
    "user_info",
    {},
  );
  return response.user;
}
