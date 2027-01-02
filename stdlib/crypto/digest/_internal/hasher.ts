/**
 * Pure-TypeScript managed hasher and digest function factories shared by all
 * `ttunlov:crypto/digest/*` families. Not part of the public API surface.
 *
 * @module ttunlov:crypto/digest/_internal/hasher
 * @internal
 */

import type {
  DigestFunction,
  DigestInput,
  Hasher,
  HasherFactory,
  SyncDigestFunction,
  SyncDigestInput,
} from "ttunlov:crypto/digest/types";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import { streamBytesTo } from "ttunlov:crypto/_internal/streams";

/**
 * Algorithm metadata attached directly to callable {@link DigestFunction} and
 * {@link SyncDigestFunction} exports.
 */
export interface DigestMetadata {
  readonly name: string;
  readonly byteLength: number;
  readonly blockByteLength: number;
  readonly isNative: boolean;
}

/**
 * Low-level hooks implemented by a digest algorithm for {@link createManagedHasher}.
 */
export interface ManagedHasherCallbacks {
  readonly update: (bytes: Readonly<Uint8Array>) => void;
  readonly finalize: () => Uint8Array;
  readonly dispose?: () => void;
}

function isSyncDigestInput(input: unknown): input is SyncDigestInput {
  return typeof input === "string" || input instanceof Uint8Array || input instanceof ArrayBuffer;
}

function attachDigestMetadata(target: object, metadata: DigestMetadata): void {
  Object.defineProperty(target, "name", {
    value: metadata.name,
    writable: false,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(target, "byteLength", {
    value: metadata.byteLength,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  Object.defineProperty(target, "blockByteLength", {
    value: metadata.blockByteLength,
    writable: false,
    enumerable: true,
    configurable: false,
  });
  Object.defineProperty(target, "isNative", {
    value: metadata.isNative,
    writable: false,
    enumerable: true,
    configurable: false,
  });
}

/**
 * Wraps low-level update/finalize/dispose hooks in a disposable {@link Hasher}
 * with uniform lifecycle guards and method chaining.
 */
export function createManagedHasher(byteLength: number, callbacks: ManagedHasherCallbacks): Hasher {
  let isDisposed = false;
  const hasher: Hasher = {
    byteLength,
    get disposed(): boolean {
      return isDisposed;
    },
    update(chunk: SyncDigestInput): Hasher {
      if (isDisposed) {
        throw new TypeError("Hasher has already been disposed");
      }
      if (!isSyncDigestInput(chunk)) {
        throw new TypeError("Expected Uint8Array, ArrayBuffer, or string");
      }
      const chunkBytes = bytesFromSource(chunk);
      if (chunkBytes.byteLength > 0) {
        callbacks.update(chunkBytes);
      }
      return hasher;
    },
    finalize(): Uint8Array {
      if (isDisposed) {
        throw new TypeError("Hasher has already been disposed");
      }
      isDisposed = true;
      return callbacks.finalize();
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      callbacks.dispose?.();
    },
  };
  return hasher;
}

async function digestReadableStream(
  createHasher: HasherFactory,
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> {
  using hasher = createHasher();
  await streamBytesTo(stream, (chunk) => {
    hasher.update(chunk);
  });
  return hasher.finalize();
}

/**
 * Builds a synchronous one-shot {@link SyncDigestFunction} with attached
 * algorithm metadata.
 */
export function createSyncDigestFunction(
  metadata: DigestMetadata,
  digestBytes: (bytes: Readonly<Uint8Array>) => Uint8Array,
): SyncDigestFunction {
  const syncDigest = (input: SyncDigestInput): Uint8Array => {
    if (!isSyncDigestInput(input)) {
      throw new TypeError("Expected Uint8Array, ArrayBuffer, or string");
    }
    return digestBytes(bytesFromSource(input));
  };
  attachDigestMetadata(syncDigest, metadata);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- callable metadata properties defined via Object.defineProperty
  return syncDigest as SyncDigestFunction;
}

/**
 * Builds an asynchronous one-shot {@link DigestFunction} supporting in-memory
 * inputs, `Blob`, and `ReadableStream<Uint8Array>`.
 */
export function createDigestFunction(
  metadata: DigestMetadata,
  createHasher: HasherFactory,
  digestBytes: (bytes: Readonly<Uint8Array>) => Uint8Array,
): DigestFunction {
  const asyncDigest = (input: DigestInput): Promise<Uint8Array> => {
    try {
      if (typeof ReadableStream !== "undefined" && input instanceof ReadableStream) {
        return digestReadableStream(createHasher, input);
      }
      if (typeof Blob !== "undefined" && input instanceof Blob) {
        return digestReadableStream(createHasher, input.stream());
      }
      if (isSyncDigestInput(input)) {
        return Promise.resolve(digestBytes(bytesFromSource(input)));
      }
      throw new TypeError("Expected Uint8Array, ArrayBuffer, string, Blob, or ReadableStream");
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };
  attachDigestMetadata(asyncDigest, metadata);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- callable metadata properties defined via Object.defineProperty
  return asyncDigest as DigestFunction;
}
