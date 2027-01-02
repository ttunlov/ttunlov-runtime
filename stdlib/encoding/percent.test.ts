import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/percent";
import { runByteCodecContractTests } from "ttunlov:test/_internal/contracts";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/percent", () => {
  runByteCodecContractTests({
    createDecodeStream,
    createEncodeStream,
    decodeBytes,
    decodeText,
    encodeBytes,
    encodeText,
    formatName: "Percent",
    invalidInputError: URIError,
    invalidInputs: ["abc%", "abc%2", "abc%ZZ"],
    vectors: [
      ["AZaz09-._~", "AZaz09-._~"],
      ["hello world!+/=", "hello%20world%21%2B%2F%3D"],
      ["café 🚀 /path?a=1&b=2", "caf%C3%A9%20%F0%9F%9A%80%20%2Fpath%3Fa%3D1%26b%3D2"],
    ],
  });

  test("decodes lowercase escapes and round-trips raw bytes", () => {
    expect(decodeText("hello%20world%21%2b%2f%3d")).toBe("hello world!+/=");

    const binary = new Uint8Array([0x00, 0x20, 0x41, 0xff]);
    expect(encodeBytes(binary)).toBe("%00%20A%FF");
    expect(Array.from(decodeBytes("%00%20A%ff"))).toEqual(Array.from(binary));
  });

  test("createEncodeStream and createDecodeStream buffer split %XX escapes and reject truncated trailing escapes", async () => {
    const encoded = await collectStreamStrings(
      createChunkStream<Uint8Array | string>(["hi ", new Uint8Array([0x21, 0xff])]).pipeThrough(
        createEncodeStream(),
      ),
    );
    expect(encoded).toBe("hi%20%21%FF");

    const decoded = await readStreamBytes(
      createChunkStream<string>(["hi%", "20%2", "1%f", "f"]).pipeThrough(createDecodeStream()),
    );
    expect(Array.from(decoded)).toEqual([0x68, 0x69, 0x20, 0x21, 0xff]);

    await assertRejects(
      () => readStreamBytes(createChunkStream<string>(["ok%2"]).pipeThrough(createDecodeStream())),
      URIError,
    );
  });
});
