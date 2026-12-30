/**
 * Unit tests for `ttunlov:bytes/codec`.
 */
import { bytesFromSource, createBinaryReader, createBinaryWriter } from "ttunlov:bytes/codec";
import { encodeText as encodeUTF8 } from "ttunlov:encoding/utf8";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:bytes/codec", () => {
  describe("bytesFromSource", () => {
    test("returns a Uint8Array view over ArrayBuffer and typed array subranges", () => {
      const buffer = new ArrayBuffer(8);
      const byteView = new Uint8Array(buffer);
      byteView.set([10, 20, 30, 40, 50, 60, 70, 80]);

      const fromBuffer = bytesFromSource(buffer);
      expect(fromBuffer.byteLength).toBe(8);
      expect(fromBuffer[0]).toBe(10);

      const subView = new Uint16Array(buffer, 2, 2);
      const fromSubView = bytesFromSource(subView);
      expect(fromSubView.byteLength).toBe(4);
      expect(fromSubView).toEqual(new Uint8Array([30, 40, 50, 60]));
    });
  });

  describe("createBinaryWriter and createBinaryReader", () => {
    test("round-trips big-endian primitives, floats, raw bytes, and UTF-8 strings", () => {
      const writer = createBinaryWriter(4);
      const utf8Payload = encodeUTF8("café 🚀");
      writer.writeUint8(0xab);
      writer.writeUint16(0x1234);
      writer.writeUint32(0xdead_beef);
      writer.writeFloat32(1.5);
      writer.writeFloat64(Math.PI);
      writer.writeBytes(new Uint8Array(0));
      writer.writeBytes(new Uint8Array([7, 8, 9]));
      writer.writeUint16(utf8Payload.byteLength);
      writer.writeBytes(utf8Payload);

      const encoded = writer.finish();
      const reader = createBinaryReader(encoded);

      expect(reader.offset).toBe(0);
      expect(reader.byteLength).toBe(encoded.byteLength);
      expect(reader.remaining).toBe(encoded.byteLength);

      expect(reader.peekUint8()).toBe(0xab);
      expect(reader.offset).toBe(0);
      expect(reader.readUint8()).toBe(0xab);
      expect(reader.readUint16()).toBe(0x1234);
      expect(reader.readUint32()).toBe(0xdead_beef);
      expect(reader.readFloat32()).toBe(1.5);
      expect(reader.readFloat64()).toBe(Math.PI);
      expect(reader.readBytes(3)).toEqual(new Uint8Array([7, 8, 9]));

      const stringLength = reader.readUint16();
      expect(reader.readUTF8(stringLength)).toBe("café 🚀");
      expect(reader.remaining).toBe(0);
      expect(reader.offset).toBe(encoded.byteLength);
    });

    test("uses default capacity when initialCapacity is omitted or non-positive", () => {
      const defaultWriter = createBinaryWriter();
      defaultWriter.writeUint16(0x0102);
      expect(defaultWriter.finish()).toEqual(new Uint8Array([0x01, 0x02]));

      const nonPositiveWriter = createBinaryWriter(0);
      nonPositiveWriter.writeUint8(0xff);
      expect(nonPositiveWriter.finish()).toEqual(new Uint8Array([0xff]));
    });

    test("accepts ArrayBuffer and non-zero-offset Uint8Array subarrays", () => {
      const backing = new Uint8Array([0, 0, 0x12, 0x34, 0x56, 0]);
      const slice = backing.subarray(2, 5);
      const sliceReader = createBinaryReader(slice);
      expect(sliceReader.readUint16()).toBe(0x1234);
      expect(sliceReader.readUint8()).toBe(0x56);

      const arrayBuffer = new Uint8Array([0x0a, 0x0b]).buffer;
      const bufferReader = createBinaryReader(arrayBuffer);
      expect(bufferReader.readUint16()).toBe(0x0a0b);
    });

    test("grows dynamically across multiple doublings for large payloads", () => {
      const writer = createBinaryWriter(2);
      const largeBytes = new Uint8Array(500);
      for (let index = 0; index < largeBytes.byteLength; index += 1) {
        largeBytes[index] = index % 256;
      }
      writer.writeBytes(largeBytes);
      const output = writer.finish();
      expect(output).toEqual(largeBytes);
    });

    test("throws RangeError on out-of-bounds or invalid byte counts", () => {
      const reader = createBinaryReader(new Uint8Array([1, 2]));
      assertThrows(() => reader.readBytes(-1), RangeError);
      assertThrows(() => reader.readBytes(1.5), RangeError);
      assertThrows(() => reader.readUint32(), RangeError);
      assertThrows(() => reader.readFloat32(), RangeError);
      assertThrows(() => reader.readFloat64(), RangeError);

      expect(reader.readUint16()).toBe(0x0102);
      assertThrows(() => reader.peekUint8(), RangeError);
      assertThrows(() => reader.readUint8(), RangeError);
      assertThrows(() => reader.readBytes(1), RangeError);
      assertThrows(() => reader.readUTF8(1), RangeError);
    });
  });
});
