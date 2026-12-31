/**
 * Unit tests for `ttunlov:rpc/errors`.
 */
import {
  RPCDisposedError,
  RPCError,
  RPCMethodNotFoundError,
  RPCRemoteError,
  RPCSerializationError,
  RPCTransportError,
} from "ttunlov:rpc/errors";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:rpc/errors", () => {
  test("preserves Error inheritance, names, messages, and causes across subclasses", () => {
    const cause = new Error("socket closed");
    const transportError = new RPCTransportError("Connection dropped", { cause });
    const serializationError = new RPCSerializationError("Malformed payload");
    const notFoundError = new RPCMethodNotFoundError("Missing method");
    const disposedError = new RPCDisposedError("Stub disposed");

    expect(transportError).toBeInstanceOf(Error);
    expect(transportError).toBeInstanceOf(RPCError);
    expect(transportError.name).toBe("RPCTransportError");
    expect(transportError.cause).toBe(cause);

    expect(serializationError).toBeInstanceOf(RPCError);
    expect(serializationError.name).toBe("RPCSerializationError");

    expect(notFoundError).toBeInstanceOf(RPCError);
    expect(notFoundError.name).toBe("RPCMethodNotFoundError");

    expect(disposedError).toBeInstanceOf(RPCError);
    expect(disposedError.name).toBe("RPCDisposedError");
  });

  test("RPCRemoteError stores remoteName with default fallback and no remoteStack", () => {
    const custom = new RPCRemoteError("Not enough balance", {
      remoteName: "InsufficientFundsError",
    });
    expect(custom).toBeInstanceOf(RPCError);
    expect(custom.name).toBe("RPCRemoteError");
    expect(custom.remoteName).toBe("InsufficientFundsError");
    expect(custom.message).toBe("Not enough balance");
    expect("remoteStack" in custom).toBe(false);

    const fallback = new RPCRemoteError("Unknown failure");
    expect(fallback.remoteName).toBe("Error");
  });
});
