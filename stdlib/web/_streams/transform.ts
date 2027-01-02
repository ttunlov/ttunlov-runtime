/** Transform stream and default controller implementations.
 *
 * @module ttunlov:web/_streams/transform
 * @internal
 */
import type { ReadableStreamDefaultController } from "./readable.ts";
import type {
  LocalQueuingStrategy,
  LocalTransformer,
  LocalUnderlyingSink,
  LocalUnderlyingSource,
} from "./types.ts";
import { ReadableStream } from "./readable.ts";
import { WritableStream } from "./writable.ts";

/** Controller exposed to transformer callbacks of a `TransformStream`. */
export class TransformStreamDefaultController {
  transformStream: TransformStream;

  constructor(transformStream: TransformStream) {
    this.transformStream = transformStream;
  }

  get desiredSize(): number | null {
    const readableController = this.transformStream.readableController;
    return readableController ? readableController.desiredSize : null;
  }

  enqueue(chunk?: unknown): void {
    const readableController = this.transformStream.readableController;
    if (readableController) {
      readableController.enqueue(chunk);
    }
  }

  error(reason?: unknown): void {
    const readableController = this.transformStream.readableController;
    if (readableController) {
      readableController.error(reason);
    }
    if (this.transformStream.writableStream) {
      this.transformStream.writableStream.errorStream(reason);
    }
  }

  terminate(): void {
    const readableController = this.transformStream.readableController;
    if (readableController) {
      readableController.close();
    }
    if (this.transformStream.writableStream) {
      this.transformStream.writableStream.errorStream(new TypeError("TransformStream terminated"));
    }
  }
}

function createTransformReadableSource(
  transformStream: TransformStream,
  resolvedTransformer: LocalTransformer,
): LocalUnderlyingSource {
  return {
    start: function (controller: unknown): void {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- default ReadableStream always passes ReadableStreamDefaultController
      transformStream.readableController = controller as ReadableStreamDefaultController;
    },
    cancel: function (reason?: unknown): Promise<unknown> {
      if (transformStream.writableStream) {
        transformStream.writableStream.errorStream(reason);
      }
      return resolvedTransformer.cancel
        ? Promise.resolve(resolvedTransformer.cancel(reason))
        : Promise.resolve();
    },
  };
}

function createTransformWritableSink(
  transformStream: TransformStream,
  resolvedTransformer: LocalTransformer,
): LocalUnderlyingSink {
  return {
    start: function (): unknown {
      if (resolvedTransformer.start) {
        return resolvedTransformer.start(transformStream.controller);
      }
      return undefined;
    },
    write: function (chunk: unknown): unknown {
      if (resolvedTransformer.transform) {
        return resolvedTransformer.transform(chunk, transformStream.controller);
      }
      transformStream.controller.enqueue(chunk);
      return undefined;
    },
    close: async function (): Promise<void> {
      if (resolvedTransformer.flush) {
        await resolvedTransformer.flush(transformStream.controller);
      }
      if (
        transformStream.readableStream.streamState === "readable" &&
        transformStream.readableController &&
        !transformStream.readableController.isCloseRequested
      ) {
        transformStream.readableController.close();
      }
    },
    abort: function (reason?: unknown): Promise<unknown> {
      if (
        transformStream.readableStream.streamState === "readable" &&
        transformStream.readableController
      ) {
        transformStream.readableController.error(reason);
      }
      return resolvedTransformer.cancel
        ? Promise.resolve(resolvedTransformer.cancel(reason))
        : Promise.resolve();
    },
  };
}

/** Paired writable and readable stream that transforms chunks in flight. */
export class TransformStream {
  controller: TransformStreamDefaultController;
  readableController: ReadableStreamDefaultController | null;
  readableStream: ReadableStream;
  writableStream: WritableStream | null;

  constructor(
    transformer?: LocalTransformer,
    writableStrategy?: LocalQueuingStrategy,
    readableStrategy?: LocalQueuingStrategy,
  ) {
    const resolvedTransformer: LocalTransformer = transformer ?? {};
    this.controller = new TransformStreamDefaultController(this);
    this.readableController = null;
    this.writableStream = null;
    this.readableStream = new ReadableStream(
      createTransformReadableSource(this, resolvedTransformer),
      readableStrategy,
    );
    this.writableStream = new WritableStream(
      createTransformWritableSink(this, resolvedTransformer),
      writableStrategy,
    );
  }

  get readable(): ReadableStream {
    return this.readableStream;
  }

  get writable(): WritableStream {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- constructor always initializes writableStream before returning
    return this.writableStream as WritableStream;
  }
}
