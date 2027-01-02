import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/hex";
import { runByteCodecContractTests } from "ttunlov:test/_internal/contracts";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/hex", () => {
  runByteCodecContractTests({
    createDecodeStream,
    createEncodeStream,
    decodeBytes,
    decodeText,
    encodeBytes,
    encodeText,
    formatName: "Hex",
    invalidInputError: SyntaxError,
    invalidInputs: ["abc", "zz", "1g"],
    vectors: [["hi", "6869"]],
  });

  test("round-trips lowercase and uppercase binary hex", () => {
    const sample = new Uint8Array([0x00, 0x0a, 0xde, 0xad, 0xbe, 0xef]);
    expect(encodeBytes(sample)).toBe("000adeadbeef");
    expect(Array.from(decodeBytes("000ADEADBEEF"))).toEqual(Array.from(sample));
  });

  test("createEncodeStream and createDecodeStream handle split nibbles and reject trailing odd nibbles", async () => {
    const encoded = await collectStreamStrings(
      createChunkStream<Uint8Array | string>([new Uint8Array([0x00, 0xfe]), "ok"]).pipeThrough(
        createEncodeStream(),
      ),
    );
    expect(encoded).toBe("00fe6f6b");

    const decoded = await readStreamBytes(
      createChunkStream<string>(["0", "0F", "e6f6", "B"]).pipeThrough(createDecodeStream()),
    );
    expect(Array.from(decoded)).toEqual([0x00, 0xfe, 0x6f, 0x6b]);

    await assertRejects(
      () => readStreamBytes(createChunkStream<string>(["abc"]).pipeThrough(createDecodeStream())),
      SyntaxError,
    );
  });
});
