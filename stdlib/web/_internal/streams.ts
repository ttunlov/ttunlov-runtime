/**
 * `ttunlov:web/_internal/streams`: Shared `ReadableStream` controller capture
 * and safe-close helpers for `stdlib/web/*` shims.
 *
 * @module
 * @internal
 */

/**
 * Paired `ReadableStream` and lazy controller accessor returned by {@link createControllerStream}.
 */
export interface ControllerStreamChannel<Chunk> {
  readonly stream: ReadableStream<Chunk>;
  readonly getController: () => ReadableStreamDefaultController<Chunk> | null;
}

/**
 * Creates a `ReadableStream<Chunk>` paired with its captured controller.
 */
export function createControllerStream<Chunk>(): ControllerStreamChannel<Chunk> {
  let capturedController: ReadableStreamDefaultController<Chunk> | null = null;
  const stream = new ReadableStream<Chunk>({
    start(controller) {
      capturedController = controller;
    },
  });
  return {
    stream,
    getController: () => capturedController,
  };
}

/**
 * Closes a `ReadableStreamDefaultController` if non-null, ignoring already-closed errors.
 */
export function safeCloseController<Chunk>(
  controller: ReadableStreamDefaultController<Chunk> | null,
): void {
  if (controller === null) {
    return;
  }
  try {
    controller.close();
  } catch {
    // Controller is already closed or errored.
  }
}
