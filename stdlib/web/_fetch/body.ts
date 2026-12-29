/** Implements fetch body normalization, `Request`, `Response`, and request streaming.
 *
 * @module
 * @internal
 */
/* oxlint-disable max-classes-per-file */

import { readStreamBytes } from "ttunlov:bytes/buffer";
import { bytesFromSource } from "ttunlov:bytes/codec";
import { requireWebChannel } from "ttunlov:web/_internal";

import { HeadersImplementation } from "./headers.ts";
import {
  bytesToArrayBuffer,
  copyToOwnedBytes,
  fetchRuntimeState,
  fetchTextDecoder,
  fetchTextEncoder,
} from "./types.ts";

function createSingleChunkStream(
  source: Uint8Array | (() => Promise<Uint8Array>),
): ReadableStream<Uint8Array> {
  if (typeof source === "function") {
    return new ReadableStream<Uint8Array>({
      async start(controller): Promise<void> {
        const bytes = await source();
        if (bytes.byteLength > 0) {
          controller.enqueue(bytes);
        }
        controller.close();
      },
    });
  }
  return new ReadableStream<Uint8Array>({
    start(controller): void {
      if (source.byteLength > 0) {
        controller.enqueue(source);
      }
      controller.close();
    },
  });
}

function normalizeBodyInit(
  body: BodyInit | null | undefined,
  headers: HeadersImplementation,
): {
  readonly staticBytes: Uint8Array<ArrayBuffer> | null;
  readonly stream: ReadableStream<Uint8Array> | null;
} {
  if (body === undefined || body === null) {
    return { stream: null, staticBytes: null };
  }
  if (typeof body === "string") {
    if (!headers.has("content-type")) {
      headers.set("content-type", "text/plain;charset=UTF-8");
    }
    const copy = copyToOwnedBytes(fetchTextEncoder.encode(body));
    return { stream: createSingleChunkStream(copy), staticBytes: copy };
  }
  if (body instanceof ReadableStream) {
    return { stream: body, staticBytes: null };
  }
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    const copy = copyToOwnedBytes(bytesFromSource(body));
    return { stream: createSingleChunkStream(copy), staticBytes: copy };
  }
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) {
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/x-www-form-urlencoded;charset=UTF-8");
    }
    const copy = copyToOwnedBytes(fetchTextEncoder.encode(body.toString()));
    return { stream: createSingleChunkStream(copy), staticBytes: copy };
  }
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const params = new URLSearchParams();
    body.forEach((value, key) => {
      params.append(key, typeof value === "string" ? value : value.name);
    });
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/x-www-form-urlencoded;charset=UTF-8");
    }
    const copy = copyToOwnedBytes(fetchTextEncoder.encode(params.toString()));
    return { stream: createSingleChunkStream(copy), staticBytes: copy };
  }
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    if (!headers.has("content-type") && body.type.length > 0) {
      headers.set("content-type", body.type);
    }
    const blobRef = body;
    return {
      stream: createSingleChunkStream(async () => new Uint8Array(await blobRef.arrayBuffer())),
      staticBytes: null,
    };
  }
  const copy = copyToOwnedBytes(fetchTextEncoder.encode(String(body)));
  return { stream: createSingleChunkStream(copy), staticBytes: copy };
}

/** Shared body consumption base class for `Request` and `Response`. */
export class FetchBodyBase {
  readonly body: ReadableStream<Uint8Array> | null;
  bodyUsed = false;
  readonly headers: HeadersImplementation;
  readonly staticBytes: Uint8Array<ArrayBuffer> | null;

  constructor(
    headers: HeadersImplementation,
    body: ReadableStream<Uint8Array> | null,
    staticBytes: Uint8Array<ArrayBuffer> | null,
  ) {
    this.headers = headers;
    this.body = body;
    this.staticBytes = staticBytes;
  }

  protected prepareCloneBody(): BodyInit | null {
    if (this.staticBytes !== null) {
      return new Uint8Array(bytesToArrayBuffer(this.staticBytes));
    }
    if (this.body !== null) {
      const teed = this.body.tee();
      (this as { body: ReadableStream<Uint8Array> | null }).body = teed[0];
      return teed[1];
    }
    return null;
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    if (this.bodyUsed) {
      throw new TypeError("Body has already been consumed");
    }
    this.bodyUsed = true;
    if (this.staticBytes !== null) {
      return bytesToArrayBuffer(this.staticBytes);
    }
    return (await readStreamBytes(this.body)).buffer;
  }

  async blob(): Promise<Blob> {
    const buffer = await this.arrayBuffer();
    return new Blob([buffer], { type: this.headers.get("content-type") ?? "" });
  }

  async formData(): Promise<FormData> {
    const result = new FormData();
    new URLSearchParams(await this.text()).forEach((value, key) => {
      result.append(key, value);
    });
    return result;
  }

  async json(): Promise<unknown> {
    return JSON.parse(await this.text());
  }

  async text(): Promise<string> {
    const buffer = await this.arrayBuffer();
    return fetchTextDecoder.decode(new Uint8Array(buffer));
  }
}

/** Internal implementation of the global `Request` class. */
export class RequestImplementation extends FetchBodyBase {
  readonly cache: RequestCache;
  readonly credentials: RequestCredentials;
  readonly destination: RequestDestination = "";
  readonly integrity: string;
  readonly keepalive: boolean;
  readonly method: string;
  readonly mode: RequestMode;
  readonly redirect: RequestRedirect;
  readonly referrer: string;
  readonly referrerPolicy: ReferrerPolicy;
  readonly signal: AbortSignal;
  readonly url: string;

  constructor(input: RequestInfo, init?: RequestInit) {
    const isRequest = input instanceof RequestImplementation;
    const headers = new HeadersImplementation(
      init?.headers ?? (isRequest ? (input.headers as unknown as Headers) : undefined),
    );
    const normalized =
      isRequest && init?.body === undefined
        ? { stream: input.body, staticBytes: input.staticBytes }
        : normalizeBodyInit(init?.body, headers);
    super(headers, normalized.stream, normalized.staticBytes);

    if (isRequest) {
      this.url = input.url;
      this.method = (init?.method ?? input.method).toUpperCase();
      this.cache = init?.cache ?? input.cache;
      this.credentials = init?.credentials ?? input.credentials;
      this.integrity = init?.integrity ?? input.integrity;
      this.keepalive = init?.keepalive ?? input.keepalive;
      this.mode = init?.mode ?? input.mode;
      this.redirect = init?.redirect ?? input.redirect;
      this.referrer = init?.referrer ?? input.referrer;
      this.referrerPolicy = init?.referrerPolicy ?? input.referrerPolicy;
      this.signal = init?.signal ?? input.signal;
      return;
    }
    this.url = String(input);
    this.method = (init?.method ?? "GET").toUpperCase();
    this.cache = init?.cache ?? "default";
    this.credentials = init?.credentials ?? "same-origin";
    this.integrity = init?.integrity ?? "";
    this.keepalive = init?.keepalive ?? false;
    this.mode = init?.mode ?? "cors";
    this.redirect = init?.redirect ?? "follow";
    this.referrer = init?.referrer ?? "about:client";
    this.referrerPolicy = init?.referrerPolicy ?? "";
    this.signal = init?.signal ?? new AbortController().signal;
  }

  clone(): Request {
    return new RequestImplementation(this.url, {
      method: this.method,
      headers: this.headers as unknown as Headers,
      body: this.prepareCloneBody(),
      cache: this.cache,
      credentials: this.credentials,
      integrity: this.integrity,
      keepalive: this.keepalive,
      mode: this.mode,
      redirect: this.redirect,
      referrer: this.referrer,
      referrerPolicy: this.referrerPolicy,
      signal: this.signal,
    }) as unknown as Request;
  }
}

/** Internal implementation of the global `Response` class. */
export class ResponseImplementation extends FetchBodyBase {
  readonly ok: boolean;
  readonly redirected: boolean = false;
  readonly status: number;
  readonly statusText: string;
  readonly type: ResponseType = "default";
  readonly url: string = "";

  constructor(body?: BodyInit | null, init?: ResponseInit) {
    const headers = new HeadersImplementation(init?.headers);
    const normalized = normalizeBodyInit(body, headers);
    super(headers, normalized.stream, normalized.staticBytes);
    this.status = init?.status ?? 200;
    this.statusText = init?.statusText ?? "";
    this.ok = this.status >= 200 && this.status < 300;
  }

  clone(): Response {
    const cloned = new ResponseImplementation(this.prepareCloneBody(), {
      status: this.status,
      statusText: this.statusText,
      headers: this.headers as unknown as Headers,
    });
    (cloned as { url: string }).url = this.url;
    (cloned as { redirected: boolean }).redirected = this.redirected;
    return cloned as unknown as Response;
  }

  static error(): Response {
    const response = new ResponseImplementation(null, { status: 0, statusText: "" });
    (response as { type: ResponseType }).type = "error";
    return response as unknown as Response;
  }

  static json(data: unknown, init?: ResponseInit): Response {
    const headers = new HeadersImplementation(init?.headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return new ResponseImplementation(JSON.stringify(data), {
      status: init?.status ?? 200,
      statusText: init?.statusText ?? "",
      headers: headers as unknown as Headers,
    }) as unknown as Response;
  }

  static redirect(url: string | URL, status = 302): Response {
    const headers = new HeadersImplementation({ location: String(url) });
    return new ResponseImplementation(null, {
      status,
      statusText: "",
      headers: headers as unknown as Headers,
    }) as unknown as Response;
  }
}

/** Streams chunks from a request body readable stream to the native host bridge. */
export async function streamRequestBodyToNative(
  body: ReadableStream<Uint8Array>,
  fetchId: number,
): Promise<void> {
  const fetchChannel = requireWebChannel(fetchRuntimeState.activeFetchChannel, "Fetch");
  try {
    for await (const chunk of body) {
      if (chunk !== undefined && chunk.byteLength > 0) {
        fetchChannel.callBinary("fetch_body_chunk", { fetchId }, chunk);
      }
    }
    fetchChannel.call<unknown>("fetch_body_end", { fetchId });
  } catch {
    fetchChannel.call<unknown>("abort_fetch", { fetchId });
  }
}
