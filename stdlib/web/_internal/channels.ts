/**
 * `ttunlov:web/_internal/channels`: Shared host-channel contracts, event
 * draining, and RPC payload compaction helpers for `stdlib/web/*` shims.
 *
 * @module
 * @internal
 */

/**
 * Minimal structural host-channel contract used by `stdlib/web/*` shims
 * without leaking internal ambient `__Ttunlov*` types in `.d.ts` declarations.
 */
export interface WebHostChannel {
  call<Response>(operation: string, payload?: Readonly<Record<string, unknown>>): Response;
}

/**
 * Asserts that a lazily initialized native Web host channel is available.
 */
export function requireWebChannel<Channel>(channel: Channel | null, label: string): Channel {
  if (channel === null) {
    throw new TypeError(`${label} host channel is not initialized`);
  }
  return channel;
}

/**
 * Drains queued host events via `operation` (default `"drain_events"`) and
 * forwards each event record to `onEvent`.
 */
export function drainChannelEvents<EventRecord>(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- WebHostChannel has generic method signature
  channel: WebHostChannel | null,
  onEvent: (event: EventRecord) => void,
  operation = "drain_events",
): void {
  if (channel === null) {
    return;
  }
  const response = channel.call<
    readonly EventRecord[] | { readonly events?: readonly EventRecord[] }
  >(operation, {});
  const events = Array.isArray(response)
    ? response
    : // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- non-array branch is object with optional events field
      (response as { readonly events?: readonly EventRecord[] }).events;
  if (!Array.isArray(events)) {
    return;
  }
  const eventList: readonly EventRecord[] = events;
  for (let index = 0; index < eventList.length; index += 1) {
    const record = eventList[index];
    if (record !== undefined) {
      onEvent(record);
    }
  }
}

/**
 * Copies entries from `record` whose values are not `undefined` into a new object.
 */
export function compactPayload(record: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const compacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) {
      compacted[key] = value;
    }
  }
  return compacted;
}
