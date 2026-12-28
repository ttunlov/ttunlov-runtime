/* oxlint-disable max-classes-per-file */
/**
 * Encoding transform streams (`TextEncoderStream` and
 * `TextDecoderStream`) layered on top of `TextEncoder`, `TextDecoder`, and
 * `TransformStream`.
 *
 * @module
 * @internal
 */

interface EncodingStreamsGlobalTarget {
  TextDecoderStream: unknown;
  TextEncoderStream: unknown;
}

class TextEncoderStream {
  readonly encoding: "utf-8";
  readonly readable: ReadableStream<Uint8Array<ArrayBuffer>>;
  readonly writable: WritableStream<string>;

  constructor() {
    const encoder = new TextEncoder();
    const transformStream = new TransformStream<string, Uint8Array<ArrayBuffer>>({
      transform: function (
        chunk: string,
        controller: TransformStreamDefaultController<Uint8Array<ArrayBuffer>>,
      ): void {
        const encodedBytes = encoder.encode(String(chunk));
        if (encodedBytes.byteLength > 0) {
          controller.enqueue(encodedBytes);
        }
      },
    });
    this.encoding = "utf-8";
    this.readable = transformStream.readable;
    this.writable = transformStream.writable;
  }
}

class TextDecoderStream {
  readonly encoding: string;
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;
  readonly readable: ReadableStream<string>;
  readonly writable: WritableStream<ArrayBuffer | ArrayBufferView>;

  constructor(label?: string, options?: TextDecoderOptions) {
    const decoder = new TextDecoder(label, options);
    const transformStream = new TransformStream<ArrayBuffer | ArrayBufferView, string>({
      transform: function (
        chunk: ArrayBuffer | ArrayBufferView,
        controller: TransformStreamDefaultController<string>,
      ): void {
        const decodedText = decoder.decode(chunk, { stream: true });
        if (decodedText.length > 0) {
          controller.enqueue(decodedText);
        }
      },
      flush: function (controller: TransformStreamDefaultController<string>): void {
        const remainingText = decoder.decode();
        if (remainingText.length > 0) {
          controller.enqueue(remainingText);
        }
      },
    });
    this.encoding = decoder.encoding;
    this.fatal = decoder.fatal;
    this.ignoreBOM = decoder.ignoreBOM;
    this.readable = transformStream.readable;
    this.writable = transformStream.writable;
  }
}

/**
 * Installs `TextEncoderStream` and `TextDecoderStream` onto `globalThis`.
 */
export function installEncodingStreams(): void {
  const globalTarget = globalThis as unknown as EncodingStreamsGlobalTarget;
  globalTarget.TextEncoderStream = TextEncoderStream;
  globalTarget.TextDecoderStream = TextDecoderStream;
}
