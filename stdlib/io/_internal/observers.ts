/**
 * `ttunlov:io/_internal/observers`: Internal filesystem observer RPC types and
 * record-draining helpers shared across `ttunlov:io/*` and `ttunlov:web/filesystem`.
 *
 * @module
 * @internal
 */

/**
 * Raw filesystem observer change record returned by the host
 * `observer_take_records` RPC operation.
 */
export interface RawObserverRecord {
  readonly changedKind: "file" | "directory" | null;
  readonly changedName: string | null;
  readonly changedPath: string | null;
  readonly relativePathComponents: readonly string[];
  readonly relativePathMovedFrom: readonly string[] | null;
  readonly rootPath: string;
  readonly type: FileSystemChangeType;
}

/**
 * Synchronous JSON-RPC invocation function used by filesystem observer helpers.
 */
export type ObserverRPCCaller = <ResponseType>(
  operation: string,
  payload: Readonly<Record<string, unknown>>,
) => ResponseType;

/**
 * Drains queued {@link RawObserverRecord} entries for `observerId` from the host bridge.
 *
 * @param callRPC Synchronous filesystem RPC caller.
 * @param observerId Host-assigned observer identifier.
 * @returns Queued observer records in arrival order.
 */
export function takeObserverRecords(
  callRPC: ObserverRPCCaller,
  observerId: number,
): readonly RawObserverRecord[] {
  return callRPC<{ readonly records: readonly RawObserverRecord[] }>("observer_take_records", {
    observerId,
  }).records;
}
