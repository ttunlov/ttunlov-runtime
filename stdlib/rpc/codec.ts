/**
 * `ttunlov:rpc/codec`: Encoding level constants, pluggable `RPCCodec`
 * interface, and built-in `JSON_RPC_CODEC` for `ttunlov:rpc/*`.
 *
 * @module
 */
import { decodeBytes as decodeUTF8 } from "ttunlov:encoding/utf8";
import { RPCSerializationError } from "ttunlov:rpc/errors";

/**
 * Supported RPC transport encoding levels.
 *
 * - `"json"`: JSON-compatible values (`Uint8Array` base64-encoded, rich JS types tagged).
 * - `"binary"`: Binary wire format where `Uint8Array` passes through raw for CBOR or MsgPack codecs.
 * - `"structured"`: Structured-clone values pass through untouched and only targets, functions, and promises are rewritten.
 *
 * @example
 * ```ts
 * import { RPC_ENCODING } from "ttunlov:rpc/codec";
 *
 * console.log(RPC_ENCODING.json, RPC_ENCODING.binary, RPC_ENCODING.structured);
 * ```
 */
export const RPC_ENCODING: {
  readonly binary: "binary";
  readonly json: "json";
  readonly structured: "structured";
} = {
  binary: "binary",
  json: "json",
  structured: "structured",
} as const;

/**
 * Union of all RPC transport encoding levels derived from `RPC_ENCODING`.
 *
 * @example
 * ```ts
 * import type { RPCEncoding } from "ttunlov:rpc/codec";
 * import { RPC_ENCODING } from "ttunlov:rpc/codec";
 *
 * const encoding: RPCEncoding = RPC_ENCODING.structured;
 * console.log(encoding);
 * ```
 */
export type RPCEncoding = (typeof RPC_ENCODING)[keyof typeof RPC_ENCODING];

/**
 * Narrowed encoding union supported by wire-level `RPCCodec` implementations
 * (`"json"` or `"binary"`).
 *
 * @example
 * ```ts
 * import type { RPCWireEncoding } from "ttunlov:rpc/codec";
 * import { RPC_ENCODING } from "ttunlov:rpc/codec";
 *
 * const wireEncoding: RPCWireEncoding = RPC_ENCODING.json;
 * console.log(wireEncoding);
 * ```
 */
export type RPCWireEncoding = typeof RPC_ENCODING.binary | typeof RPC_ENCODING.json;

/**
 * Pluggable wire serializer accepted by byte and text RPC transports.
 *
 * @example
 * ```ts
 * import type { RPCCodec } from "ttunlov:rpc/codec";
 * import { JSON_RPC_CODEC } from "ttunlov:rpc/codec";
 *
 * const codec: RPCCodec = JSON_RPC_CODEC;
 * const encoded = codec.encode(["push", 42]);
 * console.log(codec.decode(encoded));
 * ```
 */
export interface RPCCodec {
  /** MIME content type advertised by HTTP or negotiated transports. */
  readonly contentType: string;
  /** Wire encoding level expected from `createRPCSession()`. */
  readonly encoding: RPCWireEncoding;
  /** Serializes a logical RPC protocol message into a string or byte buffer. */
  readonly encode: (message: unknown) => string | Uint8Array;
  /** Deserializes a wire string or byte buffer back into a logical RPC protocol message. */
  readonly decode: (payload: string | Readonly<Uint8Array>) => unknown;
}

/**
 * Built-in default JSON wire codec (`contentType: "application/json"`,
 * `encoding: "json"`).
 *
 * @example
 * ```ts
 * import { JSON_RPC_CODEC } from "ttunlov:rpc/codec";
 *
 * const wire = JSON_RPC_CODEC.encode(["pull", 1]);
 * console.log(JSON_RPC_CODEC.decode(wire));
 * ```
 */
export const JSON_RPC_CODEC: RPCCodec = {
  contentType: "application/json",
  encoding: RPC_ENCODING.json,
  encode(message: unknown): string {
    try {
      const encoded = JSON.stringify(message);
      if (encoded === undefined) {
        throw new RPCSerializationError("RPC message serialized to undefined");
      }
      return encoded;
    } catch (error: unknown) {
      if (error instanceof RPCSerializationError) {
        throw error;
      }
      throw new RPCSerializationError("Failed to encode RPC message as JSON", { cause: error });
    }
  },
  decode(payload: string | Readonly<Uint8Array>): unknown {
    try {
      const text = typeof payload === "string" ? payload : decodeUTF8(payload);
      return JSON.parse(text) as unknown;
    } catch (error: unknown) {
      throw new RPCSerializationError("Failed to decode JSON RPC message", { cause: error });
    }
  },
};
