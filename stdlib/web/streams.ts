/**
 * Streams bootstrap entrypoint installing `ReadableStream` (default and BYOB
 * byte streams), `WritableStream`, `TransformStream`, and queuing strategies.
 *
 * @module ttunlov:web/streams
 * @internal
 */
import type { StreamsGlobalTarget } from "./_streams/types.ts";
import { createTeeReadableStreams, pipeReadableToWritable } from "./_streams/pipe-tee.ts";
import {
  ReadableByteStreamController,
  ReadableStream,
  ReadableStreamBYOBReader,
  ReadableStreamBYOBRequest,
  ReadableStreamDefaultController,
  ReadableStreamDefaultReader,
  registerReadableStreamComposition,
} from "./_streams/readable.ts";
import { TransformStream, TransformStreamDefaultController } from "./_streams/transform.ts";
import { ByteLengthQueuingStrategy, CountQueuingStrategy } from "./_streams/types.ts";
import {
  WritableStream,
  WritableStreamDefaultController,
  WritableStreamDefaultWriter,
} from "./_streams/writable.ts";

registerReadableStreamComposition(
  (sourceStream, destination, options): Promise<void> =>
    pipeReadableToWritable(sourceStream, destination, WritableStream, options),
  createTeeReadableStreams,
);

/**
 * Installs the Streams constructors onto `globalThis`.
 */
export function installStreams(): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs Streams globals onto globalThis
  const globalTarget = globalThis as unknown as StreamsGlobalTarget;
  globalTarget.ByteLengthQueuingStrategy = ByteLengthQueuingStrategy;
  globalTarget.CountQueuingStrategy = CountQueuingStrategy;
  globalTarget.ReadableStream = ReadableStream;
  globalTarget.ReadableStreamDefaultReader = ReadableStreamDefaultReader;
  globalTarget.ReadableStreamBYOBReader = ReadableStreamBYOBReader;
  globalTarget.ReadableStreamDefaultController = ReadableStreamDefaultController;
  globalTarget.ReadableByteStreamController = ReadableByteStreamController;
  globalTarget.ReadableStreamBYOBRequest = ReadableStreamBYOBRequest;
  globalTarget.WritableStream = WritableStream;
  globalTarget.WritableStreamDefaultWriter = WritableStreamDefaultWriter;
  globalTarget.WritableStreamDefaultController = WritableStreamDefaultController;
  globalTarget.TransformStream = TransformStream;
  globalTarget.TransformStreamDefaultController = TransformStreamDefaultController;
}
