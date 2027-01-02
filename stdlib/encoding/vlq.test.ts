import {
  createDecodeStream,
  createEncodeStream,
  decode,
  decodeValue,
  encode,
  encodeValue,
} from "ttunlov:encoding/vlq";
import {
  collectStreamChunks,
  collectStreamStrings,
  createChunkStream,
} from "ttunlov:test/_internal/streams";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/vlq", () => {
  test("encodes and decodes individual signed Base64-VLQ values", () => {
    expect(encodeValue(0)).toBe("A");
    expect(encodeValue(1)).toBe("C");
    expect(encodeValue(-1)).toBe("D");
    expect(encodeValue(15)).toBe("e");
    expect(encodeValue(16)).toBe("gB");
    expect(encodeValue(-16)).toBe("hB");
    expect(encodeValue(123456)).toBe("gkxH");

    expect(decodeValue("A")).toEqual({ nextIndex: 1, value: 0 });
    expect(decodeValue("gB")).toEqual({ nextIndex: 2, value: 16 });
    expect(decodeValue("hB")).toEqual({ nextIndex: 2, value: -16 });
    expect(decodeValue("AAgBC", 2)).toEqual({ nextIndex: 4, value: 16 });

    expect(() => encodeValue(1.5)).toThrow(RangeError);
    expect(() => decodeValue("!")).toThrow(SyntaxError);
    expect(() => decodeValue("g")).toThrow(SyntaxError);
    expect(() => decodeValue("gggggggg")).toThrow(SyntaxError);
  });

  test("encodes and decodes concatenated integer arrays", () => {
    const sample = [0, 0, 16, 1, -1, -16, 123456, -123456];
    const encoded = encode(sample);
    expect(encoded).toBe("AAgBCDhBgkxHhkxH");
    expect(decode(encoded)).toEqual(sample);
    expect(decode("")).toEqual([]);
  });

  test("streams encode and decode across split multi-character VLQ boundaries", async () => {
    const encoded = await collectStreamStrings(
      createChunkStream<readonly number[] | number>([[0, 0], 16, [1, -16]]).pipeThrough(
        createEncodeStream(),
      ),
    );
    expect(encoded).toBe("AAgBChB");

    const chunks = await collectStreamChunks(
      createChunkStream<string>(["AAg", "BCh", "B"]).pipeThrough(createDecodeStream()),
    );
    expect(chunks.flat()).toEqual([0, 0, 16, 1, -16]);
  });
});
