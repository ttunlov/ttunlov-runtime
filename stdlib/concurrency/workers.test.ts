/**
 * Tests for `ttunlov:concurrency/workers` main-runtime guardrails (`isWorker`,
 * `onMessage`, and `postMessage` throwing `NotInWorkerError` outside a worker).
 */
import { NotInWorkerError } from "ttunlov:concurrency/errors";
import { isWorker, onMessage, postMessage } from "ttunlov:concurrency/workers";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:concurrency/workers", () => {
  test("reports isWorker as false on the main runtime and throws NotInWorkerError", () => {
    expect(isWorker).toBe(false);
    expect(() => onMessage(() => {})).toThrow(NotInWorkerError);
    expect(() => {
      postMessage({ ping: true });
    }).toThrow(NotInWorkerError);
  });
});
