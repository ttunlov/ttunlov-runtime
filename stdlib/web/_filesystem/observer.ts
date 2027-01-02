/**
 * FileSystemObserver implementation backed by native filesystem watch notifications.
 *
 * @module ttunlov:web/_filesystem/observer
 * @internal
 */
import { takeObserverRecords } from "ttunlov:io/_internal/observers";

import type { FilesystemRuntimeState } from "./blob-backing.ts";
import { readDescriptor, requireFilesystemState } from "./blob-backing.ts";

/**
 * Observes changes under registered file and directory handles.
 */
export class FileSystemObserverImplementation {
  readonly #callback: FileSystemObserverCallback;
  #isDisconnected = false;
  readonly #observedRoots = new Map<string, FileSystemHandle>();
  readonly #observerId: number;
  readonly #state: FilesystemRuntimeState;

  constructor(callback: FileSystemObserverCallback) {
    if (typeof callback !== "function") {
      throw new TypeError("FileSystemObserver callback must be a function");
    }
    const state = requireFilesystemState();
    this.#state = state;
    this.#callback = callback;
    const response = state.callIORPC<{ readonly observerId: number }>("observer_create", {});
    this.#observerId = response.observerId;
    state.activeObserversById.set(this.#observerId, (): void => {
      this.#pollChanges();
    });
  }

  #pollChanges(): void {
    if (this.#isDisconnected) {
      return;
    }
    const rawRecords = takeObserverRecords(this.#state.callIORPC, this.#observerId);
    if (rawRecords.length === 0) {
      return;
    }
    const records: FileSystemChangeRecord[] = [];
    for (let recordIndex = 0; recordIndex < rawRecords.length; recordIndex += 1) {
      const entry = rawRecords[recordIndex];
      if (entry === undefined) {
        continue;
      }
      const rootHandle = this.#observedRoots.get(entry.rootPath);
      if (rootHandle === undefined) {
        continue;
      }
      const changedHandle =
        entry.changedKind !== null && entry.changedName !== null && entry.changedPath !== null
          ? this.#state.wrapHandle({
              kind: entry.changedKind,
              name: entry.changedName,
              source: "disk",
              path: entry.changedPath,
            })
          : null;
      records.push({
        root: rootHandle,
        changedHandle,
        relativePathComponents: entry.relativePathComponents,
        relativePathMovedFrom: entry.relativePathMovedFrom,
        type: entry.type,
      });
    }
    if (records.length > 0) {
      // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- FileSystemObserverImplementation backs ambient FileSystemObserver
      this.#callback(records, this);
    }
  }

  disconnect(): void {
    if (this.#isDisconnected) {
      return;
    }
    this.#isDisconnected = true;
    this.#state.activeObserversById.delete(this.#observerId);
    this.#observedRoots.clear();
    this.#state.callIORPC<unknown>("observer_disconnect", {
      observerId: this.#observerId,
    });
  }

  observe(
    handle: FileSystemFileHandle | FileSystemDirectoryHandle,
    options?: FileSystemObserverObserveOptions,
  ): Promise<void> {
    return $ttunlov_run_async(() => {
      const descriptor = readDescriptor(handle);
      this.#state.callIORPC<unknown>("observer_observe", {
        observerId: this.#observerId,
        path: descriptor.path,
        recursive: options?.recursive ?? false,
      });
      this.#observedRoots.set(descriptor.path, handle);
    });
  }

  unobserve(handle: FileSystemHandle): void {
    const descriptor = readDescriptor(handle);
    if (!this.#observedRoots.delete(descriptor.path) || this.#isDisconnected) {
      return;
    }
    this.#state.callIORPC<unknown>("observer_unobserve", {
      observerId: this.#observerId,
      path: descriptor.path,
    });
  }
}
