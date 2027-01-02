/**
 * `ttunlov:web/_internal/runtime`: Shared AsyncContext wrapping, composite
 * abort-signal wiring, and slice offset clamping helpers for `stdlib/web/*` shims.
 *
 * @module
 * @internal
 */

/**
 * Minimal structural abort-signal contract accepted by
 * {@link attachCompositeAbortListeners} so both ambient `AbortSignal` and local
 * `stdlib/web/core.ts` `AbortSignal` instances are assignable.
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason: unknown;
  readonly addEventListener: (
    type: string,
    listener: () => void,
    options?: Readonly<{ readonly once?: boolean }>,
  ) => void;
  readonly removeEventListener: (type: string, listener: () => void) => void;
}

/**
 * Wraps `callback` in the active `AsyncContext.Snapshot` when available.
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- generic callback signature preserved verbatim
export function wrapWithAsyncContext<Callback extends (...args: never[]) => unknown>(
  callback: Callback,
): Callback {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- reads optional TC39 AsyncContext.Snapshot.wrap from globalThis
  const globalObject = globalThis as unknown as {
    readonly AsyncContext?: {
      readonly Snapshot?: {
        // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- generic callback signature preserved verbatim
        readonly wrap?: <Fn extends (...args: never[]) => unknown>(fn: Fn) => Fn;
      };
    };
  };
  const wrapFunction = globalObject.AsyncContext?.Snapshot?.wrap;
  return typeof wrapFunction === "function" ? wrapFunction(callback) : callback;
}

/**
 * Attaches one-shot abort listeners across `signals` so the first aborting
 * signal invokes `onAbort` once and detaches all remaining listeners.
 */
export function attachCompositeAbortListeners(
  signals: readonly AbortSignalLike[],
  onAbort: (reason: unknown) => void,
): void {
  let isSettled = false;
  const cleanups: (() => void)[] = [];

  const cleanupAll = (): void => {
    for (let index = 0; index < cleanups.length; index += 1) {
      const cleanup = cleanups[index];
      if (cleanup !== undefined) {
        cleanup();
      }
    }
    cleanups.length = 0;
  };

  const settle = (reason: unknown): void => {
    if (isSettled) {
      return;
    }
    isSettled = true;
    cleanupAll();
    onAbort(reason);
  };

  for (let index = 0; index < signals.length; index += 1) {
    const sourceSignal = signals[index];
    if (sourceSignal === undefined) {
      continue;
    }
    if (sourceSignal.aborted) {
      settle(sourceSignal.reason);
      return;
    }
    const listener = createAbortSignalListener(sourceSignal, settle);
    sourceSignal.addEventListener("abort", listener, { once: true });
    cleanups.push(() => {
      sourceSignal.removeEventListener("abort", listener);
    });
  }
}

/**
 * Clamps a relative byte slice offset (`Blob.slice`, `File.slice`, etc.) into
 * `[0, totalLength]`.
 */
export function clampSliceOffset(
  offset: number | undefined,
  totalLength: number,
  defaultValue: number,
): number {
  if (offset === undefined) {
    return defaultValue;
  }
  const numeric = offset;
  if (Number.isNaN(numeric)) {
    return 0;
  }
  const integer = Math.trunc(numeric);
  if (integer < 0) {
    return Math.max(totalLength + integer, 0);
  }
  return Math.min(integer, totalLength);
}

function createAbortSignalListener(
  sourceSignal: AbortSignalLike,
  onSettle: (reason: unknown) => void,
): () => void {
  return (): void => {
    onSettle(sourceSignal.reason);
  };
}
