/** Piping and teeing helpers for `ReadableStream`.
 *
 * @module ttunlov:web/_streams/pipe-tee
 * @internal
 */
import type { ReadableStreamDefaultController, ReadableStreamDefaultReader } from "./readable.ts";
import type {
  Deferred,
  LocalPipeOptions,
  LocalReadResult,
  WritableStreamLike,
  WritableStreamWriterLike,
} from "./types.ts";
import { ReadableStream } from "./readable.ts";
import { createDeferred } from "./types.ts";

interface TeeState {
  readonly cancelDeferred: Deferred<void>;
  firstBranchController: ReadableStreamDefaultController | null;
  firstCancelReason: unknown;
  isClosedOrErrored: boolean;
  isFirstBranchCanceled: boolean;
  isReading: boolean;
  isSecondBranchCanceled: boolean;
  readonly reader: ReadableStreamDefaultReader;
  secondBranchController: ReadableStreamDefaultController | null;
  secondCancelReason: unknown;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates teeState in place
async function pullTeeSource(teeState: TeeState): Promise<void> {
  if (teeState.isReading) {
    return;
  }
  teeState.isReading = true;
  try {
    const readResult = await teeState.reader.read();
    teeState.isReading = false;
    if (readResult.done) {
      if (!teeState.isClosedOrErrored) {
        teeState.isClosedOrErrored = true;
        if (!teeState.isFirstBranchCanceled && teeState.firstBranchController) {
          teeState.firstBranchController.close();
        }
        if (!teeState.isSecondBranchCanceled && teeState.secondBranchController) {
          teeState.secondBranchController.close();
        }
        teeState.cancelDeferred.resolve();
      }
      return;
    }
    if (!teeState.isFirstBranchCanceled && teeState.firstBranchController) {
      teeState.firstBranchController.enqueue(readResult.value);
    }
    if (!teeState.isSecondBranchCanceled && teeState.secondBranchController) {
      teeState.secondBranchController.enqueue(readResult.value);
    }
  } catch (readError: unknown) {
    teeState.isReading = false;
    if (teeState.isClosedOrErrored) {
      return;
    }
    teeState.isClosedOrErrored = true;
    if (!teeState.isFirstBranchCanceled && teeState.firstBranchController) {
      teeState.firstBranchController.error(readError);
    }
    if (!teeState.isSecondBranchCanceled && teeState.secondBranchController) {
      teeState.secondBranchController.error(readError);
    }
    teeState.cancelDeferred.resolve();
  }
}

function createTeeBranchStream(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates teeState in place
  teeState: TeeState,
  branchIndex: 1 | 2,
  pullBranch: () => Promise<void>,
): ReadableStream {
  return new ReadableStream({
    start: function (controller: unknown): void {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- default ReadableStream always passes ReadableStreamDefaultController
      const defaultController = controller as ReadableStreamDefaultController;
      if (branchIndex === 1) {
        teeState.firstBranchController = defaultController;
      } else {
        teeState.secondBranchController = defaultController;
      }
    },
    pull: pullBranch,
    cancel: function (reason?: unknown): Promise<void> {
      if (branchIndex === 1) {
        teeState.isFirstBranchCanceled = true;
        teeState.firstCancelReason = reason;
      } else {
        teeState.isSecondBranchCanceled = true;
        teeState.secondCancelReason = reason;
      }
      if (teeState.isFirstBranchCanceled && teeState.isSecondBranchCanceled) {
        teeState.reader
          .cancel([teeState.firstCancelReason, teeState.secondCancelReason])
          .then((): null => {
            teeState.cancelDeferred.resolve();
            return null;
          }, teeState.cancelDeferred.reject);
      }
      return teeState.cancelDeferred.promise;
    },
  });
}

/** Splits a readable stream into two independent branch streams. */
export function createTeeReadableStreams(
  sourceStream: ReadableStream,
): [ReadableStream, ReadableStream] {
  const teeState: TeeState = {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- getReader() without options returns ReadableStreamDefaultReader
    reader: sourceStream.getReader() as ReadableStreamDefaultReader,
    isClosedOrErrored: false,
    isReading: false,
    isFirstBranchCanceled: false,
    isSecondBranchCanceled: false,
    firstCancelReason: undefined,
    secondCancelReason: undefined,
    cancelDeferred: createDeferred<void>(),
    firstBranchController: null,
    secondBranchController: null,
  };
  const pullBranch = (): Promise<void> => pullTeeSource(teeState);
  return [
    createTeeBranchStream(teeState, 1, pullBranch),
    createTeeBranchStream(teeState, 2, pullBranch),
  ];
}

interface PipeState {
  abortListener: (() => void) | null;
  isShutDown: boolean;
  readonly pipeDeferred: Deferred<void>;
  readonly reader: ReadableStreamDefaultReader;
  readonly shouldPreventAbort: boolean;
  readonly shouldPreventCancel: boolean;
  readonly shouldPreventClose: boolean;
  readonly signal: AbortSignal | undefined;
  readonly writer: WritableStreamWriterLike;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- settles and mutates pipeState in place
function settlePipeState(pipeState: PipeState, reason: unknown): void {
  pipeState.reader.releaseLock();
  pipeState.writer.releaseLock();
  if (reason === undefined) {
    pipeState.pipeDeferred.resolve();
  } else {
    pipeState.pipeDeferred.reject(reason);
  }
}

function finishPipeState(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates pipeState shutdown flags
  pipeState: PipeState,
  reason: unknown,
  shutdownAction: () => Promise<unknown>,
): void {
  if (pipeState.isShutDown) {
    return;
  }
  pipeState.isShutDown = true;
  if (pipeState.signal && pipeState.abortListener) {
    pipeState.signal.removeEventListener("abort", pipeState.abortListener);
  }
  shutdownAction().then(
    function (): null {
      settlePipeState(pipeState, reason);
      return null;
    },
    function (): null {
      settlePipeState(pipeState, reason);
      return null;
    },
  );
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates pipeState during abort shutdown
function abortPipeState(pipeState: PipeState, abortSignal: AbortSignal): void {
  const abortReason = abortSignal.reason;
  finishPipeState(pipeState, abortReason, function (): Promise<unknown> {
    const abortPromise = pipeState.shouldPreventAbort
      ? Promise.resolve()
      : pipeState.writer.abort(abortReason);
    const cancelPromise = pipeState.shouldPreventCancel
      ? Promise.resolve()
      : pipeState.reader.cancel(abortReason);
    return Promise.all([abortPromise, cancelPromise]);
  });
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- drives and mutates pipeState pump loop
function pumpPipeState(pipeState: PipeState): void {
  if (pipeState.isShutDown) {
    return;
  }
  pipeState.writer.ready
    .then(function (): Promise<LocalReadResult> | null {
      if (pipeState.isShutDown) {
        return null;
      }
      return pipeState.reader.read();
    })
    .then(
      function (readResult: LocalReadResult | null): null {
        if (pipeState.isShutDown || !readResult) {
          return null;
        }
        if (readResult.done) {
          finishPipeState(pipeState, undefined, function (): Promise<unknown> {
            return pipeState.shouldPreventClose ? Promise.resolve() : pipeState.writer.close();
          });
          return null;
        }
        pipeState.writer.write(readResult.value).then(
          function (): null {
            pumpPipeState(pipeState);
            return null;
          },
          function (writeError: unknown): null {
            finishPipeState(pipeState, writeError, function (): Promise<unknown> {
              return pipeState.shouldPreventCancel
                ? Promise.resolve()
                : pipeState.reader.cancel(writeError);
            });
            return null;
          },
        );
        return null;
      },
      function (readError: unknown): null {
        finishPipeState(pipeState, readError, function (): Promise<unknown> {
          return pipeState.shouldPreventAbort
            ? Promise.resolve()
            : pipeState.writer.abort(readError);
        });
        return null;
      },
    );
}

/** Pipes chunks from a readable stream into a validated writable destination. */
export function pipeReadableToWritable(
  sourceStream: ReadableStream,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL WritableStream destination
  destination: WritableStreamLike,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- constructor parameter for instanceof validation
  writableStreamConstructor: abstract new (...args: never[]) => unknown,
  options?: LocalPipeOptions,
): Promise<void> {
  if (!(destination instanceof writableStreamConstructor)) {
    return Promise.reject(new TypeError("pipeTo destination must be a WritableStream"));
  }
  if (sourceStream.locked || destination.locked) {
    return Promise.reject(new TypeError("Cannot pipe a locked stream"));
  }
  const pipeOptions: LocalPipeOptions = options ?? {};
  const pipeState: PipeState = {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- getReader() without options returns ReadableStreamDefaultReader
    reader: sourceStream.getReader() as ReadableStreamDefaultReader,
    writer: destination.getWriter(),
    pipeDeferred: createDeferred<void>(),
    shouldPreventClose: Boolean(pipeOptions.preventClose),
    shouldPreventAbort: Boolean(pipeOptions.preventAbort),
    shouldPreventCancel: Boolean(pipeOptions.preventCancel),
    signal: pipeOptions.signal,
    isShutDown: false,
    abortListener: null,
  };

  if (pipeState.signal) {
    if (pipeState.signal.aborted) {
      abortPipeState(pipeState, pipeState.signal);
      return pipeState.pipeDeferred.promise;
    }
    const activeSignal = pipeState.signal;
    pipeState.abortListener = function (): void {
      abortPipeState(pipeState, activeSignal);
    };
    activeSignal.addEventListener("abort", pipeState.abortListener);
  }

  pumpPipeState(pipeState);
  return pipeState.pipeDeferred.promise;
}
