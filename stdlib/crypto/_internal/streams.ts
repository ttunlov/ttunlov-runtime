/**
 * Shared stream consumption and digest
 * input materialization helpers for `ttunlov:crypto/*` modules. Not part of
 * the public API surface.
 *
 * @module ttunlov:crypto/_internal/streams
 * @internal
 */

import type { DigestInput } from "ttunlov:crypto/digest/types";
import { bytesFromSource, concatBytes } from "ttunlov:bytes/buffer";

/**
 * Consumes a `ReadableStream<Uint8Array>` and forwards each non-empty chunk to
 * `onChunk`.
 */
export async function streamBytesTo(
  stream: ReadableStream<Uint8Array>,
  onChunk: (chunk: Readonly<Uint8Array>) => void,
): Promise<void> {
  await stream.pipeTo(
    new WritableStream<Uint8Array>({
      write(chunk): void {
        if (chunk.byteLength > 0) {
          onChunk(chunk);
        }
      },
    }),
  );
}

/**
 * Materializes any {@link DigestInput} into a contiguous `Uint8Array<ArrayBuffer>`.
 */
export async function readDigestInputBytes(input: DigestInput): Promise<Uint8Array> {
  if (typeof ReadableStream !== "undefined" && input instanceof ReadableStream) {
    const chunks: Uint8Array[] = [];
    await streamBytesTo(input, (chunk) => {
      chunks.push(chunk.slice());
    });
    return concatBytes(chunks);
  }
  if (typeof Blob !== "undefined" && input instanceof Blob) {
    return new Uint8Array(await input.arrayBuffer());
  }
  if (typeof input === "string" || input instanceof Uint8Array || input instanceof ArrayBuffer) {
    const view = bytesFromSource(input);
    return view.buffer instanceof ArrayBuffer &&
      view.byteOffset === 0 &&
      view.byteLength === view.buffer.byteLength
      ? view
      : view.slice();
  }
  throw new TypeError("Expected Uint8Array, ArrayBuffer, string, Blob, or ReadableStream");
}
