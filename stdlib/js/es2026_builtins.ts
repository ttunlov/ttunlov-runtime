/**
 * Installs JavaScript built-ins not yet natively provided by Static Hermes:
 * `Uint8Array` Base64/Hex helpers, Float16 (`Math.f16round`, `DataView`,
 * `Float16Array`), Iterator helpers, Set algebra methods, `Object.groupBy`,
 * `Map.groupBy`, `Promise.withResolvers`, `Promise.try`, `RegExp.escape`,
 * `Error.isError`, and `Math.sumPrecise`.
 *
 * @module
 * @internal
 */
import type { ES2026Global } from "./_es2026/shared";
import { installFloat16 } from "./_es2026/float16";
import { installIteratorHelpers } from "./_es2026/iterator-helpers";
import { installMiscES2026Builtins } from "./_es2026/misc";
import { installSetAlgebraMethods } from "./_es2026/set-methods";
import { installUint8ArrayEncoding } from "./_es2026/uint8array-encoding";

/**
 * Installs JavaScript built-in polyfills on the global object when not already provided natively.
 */
export function installES2026Builtins(): void {
  const globalObject = globalThis as unknown as ES2026Global;
  installUint8ArrayEncoding();
  installFloat16(globalObject);
  installIteratorHelpers(globalObject);
  installSetAlgebraMethods();
  installMiscES2026Builtins();
}
