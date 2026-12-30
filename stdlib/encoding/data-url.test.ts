import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decode,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/data-url";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/data-url", () => {
  test("encodes bytes and text with default and explicit options", () => {
    const helloBytes = encodeUTF8Text("hello");
    expect(encodeBytes(helloBytes)).toBe("data:application/octet-stream;base64,aGVsbG8=");
    expect(encodeBytes(helloBytes, { mediaType: "" })).toBe(
      "data:application/octet-stream;base64,aGVsbG8=",
    );
    expect(encodeBytes(helloBytes, { mediaType: "text/plain" })).toBe(
      "data:text/plain;base64,aGVsbG8=",
    );
    expect(encodeBytes(helloBytes, { base64: false, mediaType: "text/plain" })).toBe(
      "data:text/plain,hello",
    );

    expect(encodeText("hello world!")).toBe("data:text/plain;charset=utf-8,hello%20world%21");
    expect(encodeText("hello", { base64: true })).toBe(
      "data:text/plain;charset=utf-8;base64,aGVsbG8=",
    );
  });

  test("decodes Base64, percent-encoded, and default-header RFC 2397 data URLs", () => {
    const parsedBase64 = decode("data:text/plain;base64,aGVsbG8=");
    expect(parsedBase64.mediaType).toBe("text/plain");
    expect(parsedBase64.isBase64).toBe(true);
    expect(Array.from(parsedBase64.bytes)).toEqual(Array.from(encodeUTF8Text("hello")));

    const parsedDefault = decode("data:,hello%20world");
    expect(parsedDefault.mediaType).toBe("text/plain;charset=US-ASCII");
    expect(parsedDefault.isBase64).toBe(false);
    expect(decodeText("data:,hello%20world")).toBe("hello world");

    const parsedImplicitText = decode("data:;charset=utf-8;BASE64,aGk=");
    expect(parsedImplicitText.mediaType).toBe("text/plain;charset=utf-8");
    expect(parsedImplicitText.isBase64).toBe(true);
    expect(Array.from(decodeBytes("data:;charset=utf-8;BASE64,aGk="))).toEqual([0x68, 0x69]);

    expect(() => decode("https://example.com")).toThrow(SyntaxError);
    expect(() => decode("data:text/plain;base64")).toThrow(SyntaxError);
  });

  test("streams encode and decode across arbitrary chunk boundaries", async () => {
    const encodedBase64 = await collectStreamStrings(
      createChunkStream<Uint8Array | string>([
        "h",
        "el",
        new Uint8Array([0x6c, 0x6f]),
      ]).pipeThrough(createEncodeStream({ mediaType: "text/plain" })),
    );
    expect(encodedBase64).toBe("data:text/plain;base64,aGVsbG8=");

    const decodedBase64 = await readStreamBytes(
      createChunkStream<string>(["data:text/", "plain;base64,aGV", "sbG8="]).pipeThrough(
        createDecodeStream(),
      ),
    );
    expect(new TextDecoder().decode(decodedBase64)).toBe("hello");

    const decodedPercent = await readStreamBytes(
      createChunkStream<string>(["data:text/plain,hello%", "20world%2", "1"]).pipeThrough(
        createDecodeStream(),
      ),
    );
    expect(new TextDecoder().decode(decodedPercent)).toBe("hello world!");
  });
});
