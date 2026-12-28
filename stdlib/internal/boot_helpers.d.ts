/**
 * Internal type declarations for closure-local helpers injected inside `globalThis.__boot`.
 *
 * Included strictly during `stdlib/` strict `tsrs` checks and never injected into user
 * ambient declarations so user code cannot reference `__ttunlov_*` identifiers.
 *
 * @module
 * @internal
 */
declare function __ttunlov_bytes_from_source(source: BufferSource): Uint8Array;

declare function __ttunlov_create_disposable(onDispose: () => void): {
  readonly disposed: boolean;
  [Symbol.dispose](): void;
};

declare function __ttunlov_dispatch_event<TargetType extends EventTarget, EventType extends Event>(
  target: TargetType,
  event: EventType,
): boolean;
declare function __ttunlov_dispatch_event<TargetType extends EventTarget, EventType extends Event>(
  target: TargetType,
  handler: ((this: TargetType, event: EventType) => unknown) | null | undefined,
  event: EventType,
): boolean;

declare function __ttunlov_run_async<T>(action: () => T | PromiseLike<T>): Promise<T>;

declare function __ttunlov_define_global(target: object, name: string, value: unknown): void;

interface __TtunlovAbortSignalInternal extends EventTarget {
  isAborted: boolean;
  abortReason: unknown;
  onabort: ((this: never, event: Event) => unknown) | null;
}

declare function __ttunlov_trigger_abort(
  signal: __TtunlovAbortSignalInternal,
  reason?: unknown,
): void;

declare function __ttunlov_read_abort_reason(signal: AbortSignal): unknown;

declare function __ttunlov_race_with_abort<ValueType>(
  promise: Promise<ValueType>,
  signal: AbortSignal | undefined,
  onAbort?: (reason: unknown) => void,
): Promise<ValueType>;

interface __TtunlovEntryList<ValueType> {
  readonly size: number;
  append(name: string, value: ValueType): void;
  delete(name: string, value?: ValueType): void;
  get(name: string): ValueType | null;
  getAll(name: string): ValueType[];
  has(name: string, value?: ValueType): boolean;
  set(name: string, value: ValueType): void;
  sort(): void;
  entries(): IterableIterator<[string, ValueType]>;
  keys(): IterableIterator<string>;
  values(): IterableIterator<ValueType>;
  forEach<ParentType>(
    callbackfn: (value: ValueType, key: string, parent: ParentType) => void,
    thisArg: unknown,
    parent: ParentType,
  ): void;
  snapshot(): [string, ValueType][];
}

declare function __ttunlov_create_entry_list<ValueType>(
  onChange?: () => void,
): __TtunlovEntryList<ValueType>;

declare function __ttunlov_monotonic_ms(nativeBinding: {
  readonly web_core_monotonic_us?: () => number;
}): number;

interface __TtunlovPendingRequests<ResultType> {
  create(): { readonly requestId: number; readonly promise: Promise<ResultType> };
  resolve(requestId: number, value: ResultType): boolean;
  reject(requestId: number, error: Error): boolean;
  delete(requestId: number): boolean;
}

declare function __ttunlov_create_pending_requests<
  ResultType,
>(): __TtunlovPendingRequests<ResultType>;

declare function __ttunlov_create_pull_stream<
  EventType extends { readonly done?: boolean; readonly hex?: string },
>(
  pending: __TtunlovPendingRequests<EventType>,
  requestChunk: (
    requestId: number,
  ) => { readonly scheduled?: boolean; readonly done?: boolean } | void,
  onCancel?: () => void,
  streamConstructor?: new (
    underlyingSource: UnderlyingDefaultSource<Uint8Array>,
  ) => ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array>;

interface __TtunlovHostChannelBridge {
  call(operation: string, payloadJSON: string): string;
  callBinary?(
    operation: string,
    metaJSON: string,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): ArrayBuffer;
  setCallbackDispatcher?(handler: (payloadJSON: string) => string): void;
  setWake?(handler: (arg?: number) => void): void;
}

interface __TtunlovHostChannelErrorOptions extends ErrorOptions {
  readonly code?: string;
}

interface __TtunlovHostChannelOptions {
  readonly defaultErrorName?: string;
  readonly errorConstructors?: Readonly<
    Record<string, new (message: string, options?: __TtunlovHostChannelErrorOptions) => Error>
  >;
  readonly fallbackError?: (errorName: string, message: string, errorCode?: string) => Error;
  readonly autoSettleRequests?: boolean;
  readonly drainOperation?: string;
}

interface __TtunlovBindHostChannelOptions extends __TtunlovHostChannelOptions {
  readonly wakeProperty?: string;
}

interface __TtunlovHostChannel {
  call<ResultType = unknown>(operation: string, payload?: unknown): ResultType;
  callAsync<ResultType = unknown>(operation: string, payload?: unknown): Promise<ResultType>;
  callBinary(
    operation: string,
    payload?: unknown,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): Uint8Array<ArrayBuffer>;
  callBinaryJSON<ResultType = unknown>(
    operation: string,
    payload?: unknown,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): ResultType;
  request<ResultType = unknown>(
    operation: string,
    payload?: Record<string, unknown>,
  ): Promise<ResultType>;
  requestBinary<ResultType = unknown>(
    operation: string,
    payload?: Record<string, unknown>,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): Promise<ResultType>;
  resolveRequest(requestId: number, value: unknown): boolean;
  rejectRequest(requestId: number, errorName: string, message: string, errorCode?: string): boolean;
  setCallback<PayloadType = unknown, ResultType = unknown>(
    handler: (payload: PayloadType) => ResultType,
  ): void;
  onEvents<EventType = Record<string, unknown>>(handler?: (event: EventType) => void): void;
  reconstructError(errorName: string, message: string, errorCode?: string): Error;
}

declare function __ttunlov_create_host_channel(
  bridge: __TtunlovHostChannelBridge | undefined,
  options?: __TtunlovHostChannelOptions,
): __TtunlovHostChannel;

declare function __ttunlov_bind_host_channel(
  nativeBinding: Readonly<Record<string, unknown>> | undefined,
  prefix: string,
  options?: __TtunlovBindHostChannelOptions,
): __TtunlovHostChannel;

declare function __ttunlov_read_binary_into(
  channel: __TtunlovHostChannel,
  operation: string,
  payload: Record<string, unknown>,
  target: Uint8Array,
): number;

declare function __ttunlov_write_binary_count(
  channel: __TtunlovHostChannel,
  operation: string,
  payload: Record<string, unknown>,
  bytes: Uint8Array,
): number;

interface __TtunlovCloseableState {
  readonly isClosed?: boolean;
  readonly isDisposed?: boolean;
}

declare function __ttunlov_create_binary_readable_stream(
  channel: __TtunlovHostChannel,
  operation: string,
  payload: Record<string, unknown>,
  state?: __TtunlovCloseableState,
  onCancel?: () => void | Promise<void>,
): ReadableStream<Uint8Array>;

declare function __ttunlov_create_binary_writable_stream(
  channel: __TtunlovHostChannel,
  writeOp: string,
  closeOp: string | undefined,
  payload: Record<string, unknown>,
  state?: __TtunlovCloseableState,
  onAbort?: () => void | Promise<void>,
): WritableStream<Uint8Array>;
