/**
 * Unit tests for `ttunlov:rpc/codec`.
 */
import { encodeText } from "ttunlov:encoding/utf8";
import { JSON_RPC_CODEC, RPC_ENCODING } from "ttunlov:rpc/codec";
import { RPCSerializationError } from "ttunlov:rpc/errors";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:rpc/codec", () => {
  test("exports RPC_ENCODING constants and round-trips JSON wire messages", () => {
    expect(RPC_ENCODING.json).toBe("json");
    expect(RPC_ENCODING.binary).toBe("binary");
    expect(RPC_ENCODING.structured).toBe("structured");

    expect(JSON_RPC_CODEC.contentType).toBe("application/json");
    expect(JSON_RPC_CODEC.encoding).toBe("json");

    const message = ["push", ["pipeline", 0, ["users", "list"], [[{ limit: 5 }]]]];
    const encoded = JSON_RPC_CODEC.encode(message);
    expect(typeof encoded).toBe("string");
    expect(JSON_RPC_CODEC.decode(encoded)).toEqual(message);

    if (typeof encoded === "string") {
      const asBytes = encodeText(encoded);
      expect(JSON_RPC_CODEC.decode(asBytes)).toEqual(message);
    }
  });

  test("throws RPCSerializationError on malformed JSON or unencodable input", () => {
    assertThrows(() => JSON_RPC_CODEC.decode("{not-json"), RPCSerializationError);
    assertThrows(() => JSON_RPC_CODEC.encode(undefined), RPCSerializationError);
  });
});
