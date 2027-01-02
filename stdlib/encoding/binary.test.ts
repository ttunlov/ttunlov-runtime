/**
 * Unit tests for `ttunlov:encoding/binary`.
 */
import {
  BYTE_ORDERS,
  createBinaryReader,
  createBinaryWriter,
  readBigInt64,
  readBigUint64,
  readFloat32,
  readFloat64,
  readInt8,
  readInt16,
  readInt32,
  readUint8,
  readUint16,
  readUint32,
  writeBigInt64,
  writeBigUint64,
  writeFloat32,
  writeFloat64,
  writeInt8,
  writeInt16,
  writeInt32,
  writeUint8,
  writeUint16,
  writeUint32,
} from "ttunlov:encoding/binary";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/binary", () => {
  test("top-level read/write primitives round-trip big-endian and little-endian values", () => {
    const buffer = new Uint8Array(64);

    writeUint8(buffer, 0, 0xfe);
    writeInt8(buffer, 1, -42);
    writeUint16(buffer, 2, 0x1234, BYTE_ORDERS.bigEndian);
    writeUint16(buffer, 4, 0x1234, BYTE_ORDERS.littleEndian);
    writeInt16(buffer, 6, -12_345, BYTE_ORDERS.bigEndian);
    writeInt16(buffer, 8, -12_345, BYTE_ORDERS.littleEndian);
    writeUint32(buffer, 10, 0x89ab_cdef, BYTE_ORDERS.bigEndian);
    writeUint32(buffer, 14, 0x89ab_cdef, BYTE_ORDERS.littleEndian);
    writeInt32(buffer, 18, -1_234_567_890, BYTE_ORDERS.bigEndian);
    writeInt32(buffer, 22, -1_234_567_890, BYTE_ORDERS.littleEndian);
    writeBigUint64(buffer, 26, 0xfedc_ba98_7654_3210n, BYTE_ORDERS.bigEndian);
    writeBigUint64(buffer, 34, 0xfedc_ba98_7654_3210n, BYTE_ORDERS.littleEndian);
    writeBigInt64(buffer, 42, -9_007_199_254_740_993n, BYTE_ORDERS.bigEndian);
    writeBigInt64(buffer, 50, -9_007_199_254_740_993n, BYTE_ORDERS.littleEndian);

    expect(readUint8(buffer, 0)).toBe(0xfe);
    expect(readInt8(buffer, 1)).toBe(-42);
    expect(buffer[2]).toBe(0x12);
    expect(buffer[3]).toBe(0x34);
    expect(buffer[4]).toBe(0x34);
    expect(buffer[5]).toBe(0x12);
    expect(readUint16(buffer, 2, BYTE_ORDERS.bigEndian)).toBe(0x1234);
    expect(readUint16(buffer, 4, BYTE_ORDERS.littleEndian)).toBe(0x1234);
    expect(readInt16(buffer, 6, BYTE_ORDERS.bigEndian)).toBe(-12_345);
    expect(readInt16(buffer, 8, BYTE_ORDERS.littleEndian)).toBe(-12_345);
    expect(readUint32(buffer, 10, BYTE_ORDERS.bigEndian)).toBe(0x89ab_cdef);
    expect(readUint32(buffer, 14, BYTE_ORDERS.littleEndian)).toBe(0x89ab_cdef);
    expect(readInt32(buffer, 18, BYTE_ORDERS.bigEndian)).toBe(-1_234_567_890);
    expect(readInt32(buffer, 22, BYTE_ORDERS.littleEndian)).toBe(-1_234_567_890);
    expect(readBigUint64(buffer, 26, BYTE_ORDERS.bigEndian)).toBe(0xfedc_ba98_7654_3210n);
    expect(readBigUint64(buffer, 34, BYTE_ORDERS.littleEndian)).toBe(0xfedc_ba98_7654_3210n);
    expect(readBigInt64(buffer, 42, BYTE_ORDERS.bigEndian)).toBe(-9_007_199_254_740_993n);
    expect(readBigInt64(buffer, 50, BYTE_ORDERS.littleEndian)).toBe(-9_007_199_254_740_993n);

    const floatBuffer = new Uint8Array(24);
    writeFloat32(floatBuffer, 0, 1.5, BYTE_ORDERS.bigEndian);
    writeFloat32(floatBuffer, 4, -0.25, BYTE_ORDERS.littleEndian);
    writeFloat64(floatBuffer, 8, Math.PI, BYTE_ORDERS.bigEndian);
    writeFloat64(floatBuffer, 16, -Infinity, BYTE_ORDERS.littleEndian);

    expect(readFloat32(floatBuffer, 0, BYTE_ORDERS.bigEndian)).toBe(1.5);
    expect(readFloat32(floatBuffer, 4, BYTE_ORDERS.littleEndian)).toBe(-0.25);
    expect(readFloat64(floatBuffer, 8, BYTE_ORDERS.bigEndian)).toBe(Math.PI);
    expect(readFloat64(floatBuffer, 16, BYTE_ORDERS.littleEndian)).toBe(-Infinity);
  });

  test("top-level read/write primitives enforce bounds and integer offsets", () => {
    const buffer = new Uint8Array(4);
    expect(() => readUint8(buffer, -1)).toThrow(RangeError);
    expect(() => readUint8(buffer, 1.5)).toThrow(RangeError);
    expect(() => readUint32(buffer, 1)).toThrow(RangeError);
    expect(() => readBigUint64(buffer, 0)).toThrow(RangeError);
    expect(() => {
      writeUint16(buffer, 3, 1);
    }).toThrow(RangeError);
    expect(() => {
      writeFloat64(buffer, 0, 1);
    }).toThrow(RangeError);
  });

  test("BinaryWriter and BinaryReader round-trip all types and grow dynamically", () => {
    for (const byteOrder of [BYTE_ORDERS.bigEndian, BYTE_ORDERS.littleEndian]) {
      const writer = createBinaryWriter({ byteOrder, initialCapacityBytes: 4 });
      writer.writeUint8(0xab);
      writer.writeInt8(-12);
      writer.writeUint16(0x1234);
      writer.writeInt16(-30_000);
      writer.writeUint32(0xdead_beef);
      writer.writeInt32(-2_000_000_000);
      writer.writeBigUint64(0x0123_4567_89ab_cdefn);
      writer.writeBigInt64(-123_456_789_012_345n);
      writer.writeFloat32(1.5);
      writer.writeFloat64(Math.E);
      writer.writeBytes(new Uint8Array([9, 8, 7]));
      writer.writeUTF8("café");

      expect(writer.byteLength).toBe(50);
      const payload = writer.finish();
      expect(payload.byteLength).toBe(50);

      const reader = createBinaryReader(payload, { byteOrder });
      expect(reader.byteLength).toBe(50);
      expect(reader.offset).toBe(0);
      expect(reader.remaining).toBe(50);

      expect(reader.peekUint8()).toBe(0xab);
      expect(reader.offset).toBe(0);
      expect(reader.readUint8()).toBe(0xab);
      expect(reader.readInt8()).toBe(-12);
      expect(reader.readUint16()).toBe(0x1234);
      expect(reader.readInt16()).toBe(-30_000);
      expect(reader.readUint32()).toBe(0xdead_beef);
      expect(reader.readInt32()).toBe(-2_000_000_000);
      expect(reader.readBigUint64()).toBe(0x0123_4567_89ab_cdefn);
      expect(reader.readBigInt64()).toBe(-123_456_789_012_345n);
      expect(reader.readFloat32()).toBe(1.5);
      expect(reader.readFloat64()).toBe(Math.E);
      expect(reader.readBytes(3)).toEqual(new Uint8Array([9, 8, 7]));
      expect(reader.readUTF8(5)).toBe("café");
      expect(reader.remaining).toBe(0);
    }
  });

  test("BinaryReader supports ArrayBuffer, skip(), bounds errors, and strict UTF-8", () => {
    const buffer = new ArrayBuffer(6);
    new Uint8Array(buffer).set([0x01, 0x02, 0x03, 0xff, 0xfe, 0x04]);

    const reader = createBinaryReader(buffer);
    reader.skip(2);
    expect(reader.offset).toBe(2);
    expect(reader.readUint8()).toBe(0x03);
    expect(() => reader.readUTF8(2)).toThrow(TypeError);
    // Offset remains unchanged after invalid UTF-8 decode failure.
    expect(reader.offset).toBe(3);
    reader.skip(2);
    expect(reader.readUint8()).toBe(0x04);
    expect(() => {
      reader.skip(1);
    }).toThrow(RangeError);
    expect(() => {
      reader.skip(-1);
    }).toThrow(RangeError);
    expect(() => reader.readUint8()).toThrow(RangeError);
  });
});
