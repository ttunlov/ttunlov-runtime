/** Installs Math.f16round, DataView float16 accessors, and Float16Array polyfills.
 *
 * @module ttunlov:js/_es2026/float16
 * @internal
 */
import type { ES2026Global, Float16ArrayConstructorLike } from "./shared.ts";
import { installMissing } from "./shared.ts";

const FLOAT64_SCRATCH_BUFFER = new ArrayBuffer(8);
const FLOAT64_SCRATCH_VIEW = new DataView(FLOAT64_SCRATCH_BUFFER);

function roundMantissaToEven(
  mantissa: number,
  highRemainder: number,
  halfBit: number,
  lowWord: number,
): number {
  const isExactlyHalf = highRemainder === halfBit && lowWord === 0;
  const isAboveHalf = highRemainder > halfBit || (highRemainder === halfBit && lowWord !== 0);
  return isAboveHalf || (isExactlyHalf && (mantissa & 1) === 1) ? mantissa + 1 : mantissa;
}

function encodeSubnormalFloat16(
  signBit: number,
  unbiasedExponent: number,
  highFraction: number,
  lowWord: number,
): number {
  // Shift range 1..10 for subnormal binary16.
  const subnormalShift = -14 - unbiasedExponent;
  // 21-bit significand with implicit leading 1.
  const fullHighMantissa = 0x00100000 | highFraction;
  // Total right-shift range 11..20.
  const topShift = 10 + subnormalShift;
  const mantissa = fullHighMantissa >>> topShift;
  const halfBit = 1 << (topShift - 1);
  const highRemainder = fullHighMantissa & ((1 << topShift) - 1);
  const roundedMantissa = roundMantissaToEven(mantissa, highRemainder, halfBit, lowWord);
  return signBit | (roundedMantissa & 0xffff);
}

function float64ToFloat16Bits(candidate: unknown): number {
  const numeric = Number(candidate);
  FLOAT64_SCRATCH_VIEW.setFloat64(0, numeric, false);
  const highWord = FLOAT64_SCRATCH_VIEW.getUint32(0, false);
  const lowWord = FLOAT64_SCRATCH_VIEW.getUint32(4, false);
  const signBit = (highWord >>> 16) & 0x8000;
  const biasedExponent = (highWord >>> 20) & 0x7ff;
  const highFraction = highWord & 0x000fffff;

  if (biasedExponent === 0x7ff) {
    return highFraction === 0 && lowWord === 0 ? signBit | 0x7c00 : signBit | 0x7e00;
  }

  const unbiasedExponent = biasedExponent - 1023;
  if (unbiasedExponent > 15) {
    return signBit | 0x7c00;
  }
  if (unbiasedExponent < -25) {
    return signBit;
  }
  if (unbiasedExponent === -25) {
    return highFraction !== 0 || lowWord !== 0 ? signBit | 0x0001 : signBit;
  }
  if (unbiasedExponent < -14) {
    return encodeSubnormalFloat16(signBit, unbiasedExponent, highFraction, lowWord);
  }

  const float16Exponent = unbiasedExponent + 15;
  // Top 10 bits of the 20-bit high fraction.
  const mantissa = highFraction >>> 10;
  const roundedMantissa = roundMantissaToEven(mantissa, highFraction & 0x3ff, 0x200, lowWord);
  if (roundedMantissa === 0x400) {
    const nextExponent = float16Exponent + 1;
    if (nextExponent >= 31) {
      return signBit | 0x7c00;
    }
    return signBit | (nextExponent << 10);
  }
  return signBit | (float16Exponent << 10) | roundedMantissa;
}

function float16BitsToFloat64(bits: number): number {
  const signFactor = (bits & 0x8000) === 0 ? 1 : -1;
  const biasedExponent = (bits >>> 10) & 0x1f;
  const fraction = bits & 0x03ff;
  if (biasedExponent === 0) {
    if (fraction === 0) {
      return signFactor < 0 ? -0 : 0;
    }
    return signFactor * (fraction / 1024) * Math.pow(2, -14);
  }
  if (biasedExponent === 0x1f) {
    return fraction === 0 ? signFactor * Infinity : NaN;
  }
  return signFactor * (1 + fraction / 1024) * Math.pow(2, biasedExponent - 15);
}

function parseFloat16ElementIndex(property: PropertyKey, length: number): number {
  if (typeof property !== "string") {
    return -1;
  }
  const elementIndex = Number(property);
  if (
    Number.isInteger(elementIndex) &&
    elementIndex >= 0 &&
    elementIndex < length &&
    String(elementIndex) === property
  ) {
    return elementIndex;
  }
  return -1;
}

function getFloat16ProxyProperty(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Float16Array proxy get trap exposes in-place set, fill, and bound TypedArray mutators on backing Uint16Array
  target: Uint16Array,
  property: PropertyKey,
  receiver: unknown,
): unknown {
  const elementIndex = parseFloat16ElementIndex(property, target.length);
  if (elementIndex >= 0) {
    return float16BitsToFloat64(target[elementIndex] ?? 0);
  }
  if (property === Symbol.toStringTag) return "Float16Array";
  if (property === "BYTES_PER_ELEMENT") return 2;
  if (property === "at") {
    return function at(index: number): number | undefined {
      const normalizedIndex = index < 0 ? target.length + index : index;
      if (normalizedIndex < 0 || normalizedIndex >= target.length) {
        return undefined;
      }
      return float16BitsToFloat64(target[normalizedIndex] ?? 0);
    };
  }
  if (property === "set") {
    return function set(
      source: ArrayLike<number> | Readonly<Iterable<number>>,
      offset?: number,
    ): void {
      const baseOffset = offset ?? 0;
      const sourceElements = Array.from(source);
      for (let sourceIndex = 0; sourceIndex < sourceElements.length; sourceIndex += 1) {
        target[baseOffset + sourceIndex] = float64ToFloat16Bits(sourceElements[sourceIndex]);
      }
    };
  }
  if (property === "subarray") {
    return function subarray(begin?: number, end?: number): Uint16Array {
      return wrapFloat16(target.subarray(begin, end));
    };
  }
  if (property === "slice") {
    return function slice(begin?: number, end?: number): Uint16Array {
      return wrapFloat16(target.slice(begin, end));
    };
  }
  if (property === "fill") {
    return function fill(value: number, start?: number, end?: number): unknown {
      target.fill(float64ToFloat16Bits(value), start, end);
      return receiver;
    };
  }
  if (property === Symbol.iterator || property === "values") {
    return function* values(): Generator<number, void, unknown> {
      for (let valueIndex = 0; valueIndex < target.length; valueIndex += 1) {
        yield float16BitsToFloat64(target[valueIndex] ?? 0);
      }
    };
  }
  if (property === "entries") {
    return function* entries(): Generator<[number, number], void, unknown> {
      for (let entryIndex = 0; entryIndex < target.length; entryIndex += 1) {
        yield [entryIndex, float16BitsToFloat64(target[entryIndex] ?? 0)];
      }
    };
  }
  const reflectedProperty: unknown = Reflect.get(target, property, target);
  return typeof reflectedProperty === "function"
    ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Float16Array proxy binds methods read via Reflect.get from the backing Uint16Array
      (reflectedProperty as (...callArguments: readonly unknown[]) => unknown).bind(target)
    : reflectedProperty;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- wraps mutable Uint16Array backing buffer for in-place Float16Array proxy mutations
function wrapFloat16(backing: Uint16Array): Uint16Array {
  return new Proxy(backing, {
    get: getFloat16ProxyProperty,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Float16Array proxy set trap mutates backing Uint16Array element in place
    set(target: Uint16Array, property: PropertyKey, value: unknown): boolean {
      const elementIndex = parseFloat16ElementIndex(property, target.length);
      if (elementIndex >= 0) {
        target[elementIndex] = float64ToFloat16Bits(value);
        return true;
      }
      return Reflect.set(target, property, value, target);
    },
  });
}

function buildFloat16Backing(first?: unknown, byteOffset?: number, length?: number): Uint16Array {
  if (first === undefined) {
    return new Uint16Array(0);
  }
  if (typeof first === "number") {
    return new Uint16Array(first);
  }
  if (first instanceof ArrayBuffer) {
    return length === undefined
      ? new Uint16Array(first, byteOffset ?? 0)
      : new Uint16Array(first, byteOffset ?? 0, length);
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ES Float16Array constructor delegates array-like and iterable inputs to Array.from
  const sourceElements = Array.from(first as ArrayLike<number> | Iterable<number>);
  const backing = new Uint16Array(sourceElements.length);
  for (let elementIndex = 0; elementIndex < sourceElements.length; elementIndex += 1) {
    backing[elementIndex] = float64ToFloat16Bits(sourceElements[elementIndex]);
  }
  return backing;
}

function Float16ArrayCtor(first?: unknown, byteOffset?: number, length?: number): Uint16Array {
  return wrapFloat16(buildFloat16Backing(first, byteOffset, length));
}

function installFloat16Array(globalObject: Readonly<ES2026Global>): void {
  if (typeof globalObject.Float16Array === "function") {
    return;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- polyfill attaches BYTES_PER_ELEMENT, from, and of onto the Float16Array constructor function
  const Float16ArrayConstructor = Float16ArrayCtor as unknown as {
    BYTES_PER_ELEMENT: number;
    new (first?: unknown, byteOffset?: number, length?: number): Uint16Array;
    (first?: unknown, byteOffset?: number, length?: number): Uint16Array;
    from: Float16ArrayConstructorLike["from"];
    of: Float16ArrayConstructorLike["of"];
  };
  Object.defineProperty(Float16ArrayConstructor, "name", {
    value: "Float16Array",
    configurable: true,
  });
  Float16ArrayConstructor.BYTES_PER_ELEMENT = 2;
  Float16ArrayConstructor.from = function from(
    source: ArrayLike<number> | Readonly<Iterable<number>>,
    mapFunction?: (element: number, index: number) => number,
    thisArgument?: unknown,
  ): Uint16Array {
    const sourceElements = mapFunction
      ? Array.from(source, mapFunction, thisArgument)
      : Array.from(source);
    return new Float16ArrayConstructor(sourceElements);
  };
  Float16ArrayConstructor.of = function of(...items: readonly number[]): Uint16Array {
    return new Float16ArrayConstructor(items);
  };
  Reflect.set(globalObject, "Float16Array", Float16ArrayConstructor);
}

/**
 * Installs missing Float16 math, DataView, and Float16Array built-ins.
 */
export function installFloat16(globalObject: Readonly<ES2026Global>): void {
  installMissing(Math, {
    f16round(candidate: unknown): number {
      return float16BitsToFloat64(float64ToFloat16Bits(candidate));
    },
  });
  installMissing(DataView.prototype, {
    getFloat16(this: Readonly<DataView>, byteOffset: number, littleEndian?: boolean): number {
      return float16BitsToFloat64(this.getUint16(byteOffset, Boolean(littleEndian)));
    },
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DataView.prototype.setFloat16 mutates backing buffer in place per ES2026 spec
    setFloat16(this: DataView, byteOffset: number, value: number, littleEndian?: boolean): void {
      this.setUint16(byteOffset, float64ToFloat16Bits(value), Boolean(littleEndian));
    },
  });
  installFloat16Array(globalObject);
}
