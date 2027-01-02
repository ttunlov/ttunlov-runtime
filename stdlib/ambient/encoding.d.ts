/**
 * UTF-8 and text encoding and decoding (`TextEncoder`, `TextDecoder`, `TextEncoderStream`, `TextDecoderStream`).
 *
 * @module globalThis/encoding
 * @category Globals
 */

/**
 * Return value of `TextEncoder.prototype.encodeInto()`.
 */
interface TextEncoderEncodeIntoResult {
  /** Number of UTF-16 code units read from `source`. */
  readonly read: number;
  /** Number of UTF-8 bytes written into `destination`. */
  readonly written: number;
}

/**
 * Encodes UTF-16 JavaScript strings into UTF-8 `Uint8Array` byte sequences.
 *
 * @example
 * ```ts
 * const encoder = new TextEncoder();
 * const encoded = encoder.encode("Hello UTF-8");
 * console.log("Encoded length:", encoded.byteLength);
 *
 * const target = new Uint8Array(5);
 * const stats = encoder.encodeInto("Hello UTF-8", target);
 * console.log(`Read ${stats.read} code units, wrote ${stats.written} bytes`);
 * ```
 */
interface TextEncoder {
  /** Canonical encoding name, always `"utf-8"`. */
  readonly encoding: string;

  /**
   * Encodes `input` (defaults to `""`) into a newly allocated UTF-8
   * `Uint8Array`.
   *
   * @param input String to encode (defaults to `""`).
   * @returns Newly allocated `Uint8Array` containing the UTF-8 bytes.
   */
  encode(input?: string): Uint8Array<ArrayBuffer>;

  /**
   * Encodes `source` directly into `destination` without allocating.
   *
   * @param source UTF-16 string to encode.
   * @param destination Target `Uint8Array` buffer to write UTF-8 bytes into.
   * @returns Object reporting `{ read, written }` counts.
   */
  encodeInto(source: string, destination: Uint8Array): TextEncoderEncodeIntoResult;
}

/**
 * Constructor interface for `TextEncoder`.
 */
interface TextEncoderConstructor {
  /** Prototype object for `TextEncoder` instances. */
  readonly prototype: TextEncoder;
  /** Creates a new UTF-8 `TextEncoder`. */
  new (): TextEncoder;
}

/**
 * Options for `new TextDecoder()` and `new TextDecoderStream()`.
 */
interface TextDecoderOptions {
  /**
   * Throw/error on malformed input instead of emitting the replacement
   * character `U+FFFD`. Defaults to `false`.
   */
  fatal?: boolean;
  /**
   * Preserve a leading byte-order mark (BOM) instead of stripping it. Defaults
   * to `false`.
   */
  ignoreBOM?: boolean;
}

/**
 * Options for `TextDecoder.prototype.decode()`.
 */
interface TextDecodeOptions {
  /**
   * Set to `true` when additional byte chunks will follow in subsequent
   * `decode()` calls.
   */
  stream?: boolean;
}

/**
 * Decodes binary `BufferSource` bytes into JavaScript strings using a recognized
 * encoding label.
 *
 * @example
 * ```ts
 * const decoder = new TextDecoder("utf-8", { fatal: true });
 * const bytes = new Uint8Array([0x48, 0x69, 0x21]);
 * console.log(decoder.decode(bytes)); // "Hi!"
 * ```
 */
interface TextDecoder {
  /** Canonical lowercase name of the decoder's encoding (e.g., `"utf-8"`). */
  readonly encoding: string;
  /**
   * `true` if invalid byte sequences throw `TypeError`, otherwise `false`
   * (replaces invalid sequences with `U+FFFD`).
   */
  readonly fatal: boolean;
  /** `true` if a leading byte-order mark is preserved rather than stripped. */
  readonly ignoreBOM: boolean;

  /**
   * Decodes `input` to a string. Pass `{ stream: true }` when decoding chunked
   * multi-byte input across multiple calls, followed by a final `decode()`
   * call without `{ stream: true }`.
   *
   * @param input Optional binary buffer or view to decode.
   * @param options Optional streaming decode options.
   * @returns Decoded JavaScript string.
   * @throws `TypeError` When invalid byte sequences are encountered and `fatal` is `true`.
   */
  decode(input?: ArrayBuffer | ArrayBufferView, options?: TextDecodeOptions): string;
}

/**
 * Constructor interface for `TextDecoder`.
 */
interface TextDecoderConstructor {
  /** Prototype object for `TextDecoder` instances. */
  readonly prototype: TextDecoder;
  /**
   * Creates a decoder for `label` (defaults to `"utf-8"`).
   *
   * @param label Text encoding label (defaults to `"utf-8"`).
   * @param options Optional decoder configuration (`fatal`, `ignoreBOM`).
   * @throws `RangeError` When `label` is not a recognized text encoding label.
   */
  new (label?: string, options?: TextDecoderOptions): TextDecoder;
}

/** Global `TextEncoder` constructor. */
declare const TextEncoder: TextEncoderConstructor;
/** Global `TextDecoder` constructor. */
declare const TextDecoder: TextDecoderConstructor;

/**
 * A `TransformStream` that encodes a stream of strings into a
 * `ReadableStream<Uint8Array>` of UTF-8 bytes.
 *
 * @example
 * ```ts
 * const input = new ReadableStream<string>({
 *   start(controller) {
 *     controller.enqueue("Hello ");
 *     controller.enqueue("stream!");
 *     controller.close();
 *   },
 * });
 *
 * const bytes = await new Response(input.pipeThrough(new TextEncoderStream())).arrayBuffer();
 * console.log("Total UTF-8 bytes:", bytes.byteLength);
 * ```
 */
declare class TextEncoderStream implements GenericTransformStream {
  /** Canonical encoding name, always `"utf-8"`. */
  readonly encoding: "utf-8";
  /** Readable side yielding UTF-8 `Uint8Array` chunks. */
  readonly readable: ReadableStream<Uint8Array<ArrayBuffer>>;
  /** Writable side accepting string chunks. */
  readonly writable: WritableStream<string>;
  /** Creates a streaming UTF-8 encoder. */
  constructor();
}

/**
 * A `TransformStream` that decodes a stream of `BufferSource` chunks into a
 * `ReadableStream<string>`.
 *
 * @example
 * ```ts
 * const byteStream = new Blob(["Streaming UTF-8 text"]).stream();
 * const textStream = byteStream.pipeThrough(new TextDecoderStream());
 *
 * for await (const chunk of textStream) {
 *   console.log("Decoded chunk:", chunk);
 * }
 * ```
 */
declare class TextDecoderStream implements GenericTransformStream {
  /** Canonical lowercase encoding name. */
  readonly encoding: string;
  /** Whether invalid byte sequences error the stream instead of emitting `U+FFFD`. */
  readonly fatal: boolean;
  /** Whether leading byte-order marks (BOMs) are preserved rather than stripped. */
  readonly ignoreBOM: boolean;
  /** Readable side yielding decoded string chunks. */
  readonly readable: ReadableStream<string>;
  /** Writable side accepting binary chunks. */
  readonly writable: WritableStream<ArrayBuffer | ArrayBufferView>;

  /**
   * Creates a streaming decoder with the same label and option semantics as
   * `TextDecoder`.
   *
   * @param label Text encoding label (defaults to `"utf-8"`).
   * @param options Optional decoder configuration (`fatal`, `ignoreBOM`).
   * @throws `RangeError` When `label` is not a recognized text encoding label.
   */
  constructor(label?: string, options?: TextDecoderOptions);
}
