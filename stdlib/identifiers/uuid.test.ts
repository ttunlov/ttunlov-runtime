import { concatBytes } from "ttunlov:bytes/buffer";
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
import { decodeBytes as decodeHexBytes } from "ttunlov:encoding/hex";
import {
  MAX_UUID,
  NIL_UUID,
  UUID_DCE_DOMAINS,
  UUID_NAMESPACES,
  UUID_VARIANTS,
  compareUUID,
  convertUUIDv1ToV6,
  convertUUIDv6ToV1,
  createUUIDGenerator,
  formatUUID,
  inspectUUID,
  isUUID,
  parseUUID,
  uuidv1,
  uuidv2,
  uuidv3,
  uuidv4,
  uuidv5,
  uuidv6,
  uuidv7,
  uuidv8,
} from "ttunlov:identifiers/uuid";
import { createChaCha12Engine } from "ttunlov:random/chacha12";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:identifiers/uuid", () => {
  test("matches RFC 9562 Appendix A.1, A.2, A.4, A.5, and B.2 test vectors", () => {
    const timestamp = 1_645_557_742_000;
    const node = decodeHexBytes("9f6bdeced846");
    const clockSequence = 0x33c8;

    // Appendix A.1: UUIDv1
    const v1 = uuidv1({ timestamp, clockSequence, node });
    expect(v1).toBe("c232ab00-9414-11ec-b3c8-9f6bdeced846");
    expect(inspectUUID(v1)).toEqual({
      variant: UUID_VARIANTS.rfc9562,
      version: 1,
      isNil: false,
      isMax: false,
      timestampMilliseconds: timestamp,
    });

    // Appendix A.5: UUIDv6 and lossless v1 <-> v6 conversion
    const v6 = uuidv6({ timestamp, clockSequence, node });
    expect(v6).toBe("1ec9414c-232a-6b00-b3c8-9f6bdeced846");
    expect(convertUUIDv1ToV6(v1)).toBe(v6);
    expect(convertUUIDv6ToV1(v6)).toBe(v1);
    expect(inspectUUID(v6).timestampMilliseconds).toBe(timestamp);

    // Appendix A.2: UUIDv3 (MD5)
    expect(uuidv3(UUID_NAMESPACES.dns, "www.example.com")).toBe(
      "5df41881-3aed-3515-88a7-2f4a814cf09e",
    );

    // Appendix A.4: UUIDv5 (SHA-1)
    expect(uuidv5(UUID_NAMESPACES.dns, "www.example.com")).toBe(
      "2ed6657d-e927-568b-95e1-2665a8aea6a2",
    );

    // Appendix B.2: UUIDv8 (SHA-256 name-based illustrative example)
    const sha256Payload = digestSync(
      DIGEST_ALGORITHMS.sha256,
      concatBytes([parseUUID(UUID_NAMESPACES.dns), new TextEncoder().encode("www.example.com")]),
    );
    expect(uuidv8(sha256Payload.subarray(0, 16))).toBe("5c146b14-3c52-8afd-938a-375d0df1fbf6");
  });

  test("generates valid UUIDv2, UUIDv4, and monotonic UUIDv7 with seeded engines and defaults", () => {
    const v2 = uuidv2({
      domain: UUID_DCE_DOMAINS.person,
      localIdentifier: 1000,
      timestamp: 1_700_000_000_000,
    });
    const v2Info = inspectUUID(v2);
    expect(v2Info.version).toBe(2);
    expect(v2Info.variant).toBe(UUID_VARIANTS.rfc9562);
    expect(parseUUID(v2)[9]).toBe(UUID_DCE_DOMAINS.person);

    const generatorA = createUUIDGenerator({ engine: createChaCha12Engine({ seed: 42 }) });
    const generatorB = createUUIDGenerator({ engine: createChaCha12Engine({ seed: 42 }) });
    const deterministicV4 = generatorA.v4();
    expect(deterministicV4).toBe(generatorB.v4());
    expect(inspectUUID(deterministicV4).version).toBe(4);
    expect(inspectUUID(uuidv4()).version).toBe(4);

    // Same-millisecond monotonic UUIDv7 ordering
    const fixedTimestamp = 1_700_000_000_000;
    const firstV7 = generatorA.v7({ timestamp: fixedTimestamp });
    const secondV7 = generatorA.v7({ timestamp: fixedTimestamp });
    const thirdV7 = generatorA.v7({ timestamp: fixedTimestamp });
    expect(compareUUID(firstV7, secondV7)).toBe(-1);
    expect(compareUUID(secondV7, thirdV7)).toBe(-1);
    expect(inspectUUID(firstV7).version).toBe(7);
    expect(inspectUUID(firstV7).timestampMilliseconds).toBe(fixedTimestamp);
    expect(inspectUUID(uuidv7()).version).toBe(7);
  });

  test("validates Nil, Max, parsing, formatting, and error cases", () => {
    expect(isUUID(NIL_UUID)).toBe(true);
    expect(isUUID(MAX_UUID)).toBe(true);
    expect(isUUID("not-a-uuid")).toBe(false);
    expect(formatUUID(parseUUID(UUID_NAMESPACES.url))).toBe(UUID_NAMESPACES.url);

    expect(inspectUUID(NIL_UUID)).toEqual({
      variant: UUID_VARIANTS.ncs,
      version: null,
      isNil: true,
      isMax: false,
      timestampMilliseconds: null,
    });
    expect(inspectUUID(MAX_UUID)).toEqual({
      variant: UUID_VARIANTS.future,
      version: null,
      isNil: false,
      isMax: true,
      timestampMilliseconds: null,
    });
    expect(compareUUID(NIL_UUID, MAX_UUID)).toBe(-1);
    expect(compareUUID(MAX_UUID, NIL_UUID)).toBe(1);
    expect(compareUUID(NIL_UUID, NIL_UUID)).toBe(0);

    expect(() => parseUUID("invalid")).toThrow(SyntaxError);
    expect(() => formatUUID(new Uint8Array(15))).toThrow(RangeError);
    expect(() => convertUUIDv1ToV6(uuidv4())).toThrow(RangeError);
    expect(() => convertUUIDv6ToV1(uuidv4())).toThrow(RangeError);
  });
});
