/**
 * Internal HTTP helpers shared across `stdlib/webapp/*` modules.
 *
 * @module
 * @internal
 */

/** Appends `headerName` to `headers`'s `Vary` header if not already present (case-insensitive). */
export function appendVary(headers: Headers, headerName: string): void {
  const existing = headers.get("vary");
  if (existing === null || existing.length === 0) {
    headers.set("vary", headerName);
    return;
  }
  const target = headerName.toLowerCase();
  if (existing.split(",").some((token) => token.trim().toLowerCase() === target)) {
    return;
  }
  headers.set("vary", `${existing}, ${headerName}`);
}

/** Rejects ASCII control characters (`0x00–0x1F`, `0x7F`) and `;` (`0x3B`) in HTTP header values. */
export function assertSafeHeaderValue(label: string, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x3b) {
      throw new TypeError(`Invalid ${label}: "${value}"`);
    }
  }
}

/** Extracts an integer 4xx/5xx HTTP status from an unknown error, defaulting to `500`. */
export function extractErrorStatus(error: unknown): number {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { readonly status: unknown }).status;
    if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) {
      return status;
    }
  }
  return 500;
}
