import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/base64url";
import { runByteCodecContractTests } from "ttunlov:test/_internal/contracts";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/base64url", () => {
  runByteCodecContractTests({
    createDecodeStream,
    createEncodeStream,
    decodeBytes,
    decodeText,
    encodeBytes,
    encodeText,
    formatName: "Base64URL",
    invalidInputError: SyntaxError,
    invalidInputs: ["AAEC+/8="],
    vectors: [["hello", "aGVsbG8"]],
  });

  test("uses URL-safe unpadded alphabet and accepts optional padding on decode", () => {
    const sample = new Uint8Array([0x00, 0x01, 0x02, 0xfb, 0xff]);
    const encoded = encodeBytes(sample);
    expect(encoded).toBe("AAEC-_8");
    expect(Array.from(decodeBytes(encoded))).toEqual(Array.from(sample));
    expect(Array.from(decodeBytes("AAEC-_8="))).toEqual(Array.from(sample));

    expect(encodeText("héllo 🌍 url-safe").includes("=")).toBe(false);
  });

  test("streams binary payloads across arbitrary chunk boundaries", async () => {
    const encoded = await collectStreamStrings(
      createChunkStream<Uint8Array | string>([
        new Uint8Array([0x00, 0x01]),
        new Uint8Array([0x02, 0xfb, 0xff]),
      ]).pipeThrough(createEncodeStream()),
    );
    expect(encoded).toBe("AAEC-_8");

    const decoded = await readStreamBytes(
      createChunkStream<string>(["AA", "EC-", "_8"]).pipeThrough(createDecodeStream()),
    );
    expect(Array.from(decoded)).toEqual([0x00, 0x01, 0x02, 0xfb, 0xff]);
  });
});
