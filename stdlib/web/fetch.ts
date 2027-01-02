/**
 * Implements `Headers`, `Request`, `Response`, streaming `fetch()`, `EventSource`,
 * and persistent `CacheStorage`/`Cache`/`caches` backed by `__native.web_fetch_call`
 * and push wake callback `__dispatch_web_fetch_event`.
 *
 * @module
 * @internal
 */

import { resolveURL } from "ttunlov:platform/url";
import { requireWebChannel } from "ttunlov:web/_internal";

import type {
  FetchEventRecord,
  FetchGlobalTarget,
  FetchPendingRequests,
  WebFetchNativeBridge,
} from "./_fetch/types.ts";
import { lookupAltSvc, parseFetchUrlParts, recordAltSvcHeaders } from "./_fetch/alt-svc.ts";
import {
  RequestImplementation,
  ResponseImplementation,
  streamRequestBodyToNative,
} from "./_fetch/body.ts";
import { CacheStorageImplementation } from "./_fetch/cache.ts";
import { EventSourceImplementation } from "./_fetch/event-source.ts";
import {
  appendHeaderPairs,
  findHeaderValue,
  HeadersImplementation,
  headersToPairs,
} from "./_fetch/headers.ts";
import { drainFetchEvents, fetchRuntimeState } from "./_fetch/types.ts";

export type { WebFetchNativeBridge };

const MAXIMUM_REDIRECT_COUNT = 20;

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function buildFetchResponse(
  fetchId: number,
  requestUrl: string,
  headerEvent: FetchEventRecord,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates pendingRequests in place
  pendingRequests: FetchPendingRequests,
  redirected: boolean,
): Response {
  const responseHeaders = appendHeaderPairs(new HeadersImplementation(), headerEvent.headers ?? []);
  const fetchChannel = requireWebChannel(fetchRuntimeState.activeFetchChannel, "Fetch");
  const responseBody = $ttunlov_create_pull_stream(
    pendingRequests,
    (chunkRequestId) =>
      fetchChannel.call<{ readonly scheduled?: boolean; readonly done?: boolean }>(
        "fetch_read_chunk",
        { fetchId, requestId: chunkRequestId },
      ),
    () => {
      fetchChannel.call("abort_fetch", { fetchId });
    },
  );
  const response = new ResponseImplementation(responseBody, {
    status: headerEvent.status ?? 200,
    statusText: headerEvent.statusText ?? "",
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges HeadersImplementation to ambient Headers
    headers: responseHeaders as unknown as Headers,
  });
  (response as { url: string }).url = headerEvent.url ?? requestUrl;
  (response as { redirected: boolean }).redirected = redirected;
  // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- ResponseImplementation backs ambient Response
  return response;
}

function fetchImplementation(input: RequestInfo, init?: RequestInit): Promise<Response> {
  const request = new RequestImplementation(input, init);
  const signal = request.signal;
  if (signal.aborted) {
    throw new DOMException("The operation was aborted", "AbortError");
  }

  const fetchChannel = requireWebChannel(fetchRuntimeState.activeFetchChannel, "Fetch");
  const pendingRequests = fetchRuntimeState.activeFetchPendingRequests;
  if (pendingRequests === null) {
    throw new TypeError("Fetch native bridge is not initialized");
  }
  const activePendingRequests = pendingRequests;
  const requestHeaders = headersToPairs(request.headers);
  let currentUrl = request.url;
  let currentMethod = request.method;
  let currentStaticBytes = request.staticBytes;
  let currentStreamBody =
    request.body !== null && request.staticBytes === null ? request.body : null;
  let redirected = false;
  let redirectCount = 0;

  async function executeFetchHop(): Promise<Response> {
    if (signal.aborted) {
      throw new DOMException("The operation was aborted", "AbortError");
    }

    const parsedUrl = parseFetchUrlParts(currentUrl);
    const altSvcEntry = parsedUrl.isTls ? lookupAltSvc(parsedUrl.originKey) : null;
    const pendingHeader = activePendingRequests.create();
    const requestId = pendingHeader.requestId;
    const shouldStreamBody = currentStreamBody !== null;

    const startBytes = fetchChannel.callBinary(
      "start_fetch",
      {
        requestId,
        url: parsedUrl.url,
        host: parsedUrl.host,
        port: parsedUrl.port,
        isTls: parsedUrl.isTls,
        hostHeader: parsedUrl.hostHeader,
        method: currentMethod,
        headers: requestHeaders,
        streamBody: shouldStreamBody,
        altSvcHost: altSvcEntry?.host ?? undefined,
        altSvcPort: altSvcEntry?.port,
      },
      currentStaticBytes ?? undefined,
    );
    const startView = new DataView(startBytes.buffer, startBytes.byteOffset, startBytes.byteLength);
    const fetchId = startView.getUint32(0, true) + startView.getUint32(4, true) * 4_294_967_296;

    const onAbort = (): void => {
      fetchChannel.call("abort_fetch", { fetchId });
      activePendingRequests.reject(
        requestId,
        new DOMException("The operation was aborted", "AbortError"),
      );
    };
    signal.addEventListener("abort", onAbort, { once: true });

    if (shouldStreamBody && currentStreamBody !== null) {
      const streamToSend = currentStreamBody;
      currentStreamBody = null;
      void streamRequestBodyToNative(streamToSend, fetchId);
    }

    const headerEvent = await pendingHeader.promise;
    signal.removeEventListener("abort", onAbort);

    if (parsedUrl.isTls && headerEvent.headers !== undefined) {
      recordAltSvcHeaders(parsedUrl.originKey, headerEvent.headers);
    }

    const status = headerEvent.status ?? 200;
    const location = findHeaderValue(headerEvent.headers, "location");
    if (isRedirectStatus(status) && location !== null) {
      if (request.redirect === "error") {
        fetchChannel.call("abort_fetch", { fetchId });
        throw new TypeError("Unexpected redirect in error mode");
      }
      if (request.redirect === "follow") {
        fetchChannel.call("abort_fetch", { fetchId });
        redirectCount += 1;
        if (redirectCount > MAXIMUM_REDIRECT_COUNT) {
          throw new TypeError("Too many redirects");
        }
        currentUrl = resolveURL(location, parsedUrl.url).href;
        redirected = true;
        if ((status === 303 || status === 301 || status === 302) && currentMethod !== "HEAD") {
          currentMethod = "GET";
          currentStaticBytes = null;
          currentStreamBody = null;
        }
        return executeFetchHop();
      }
    }

    return buildFetchResponse(fetchId, currentUrl, headerEvent, activePendingRequests, redirected);
  }

  return executeFetchHop();
}

/**
 * Installs `Headers`, `Request`, `Response`, `fetch`, `EventSource`, and `caches` onto `globalThis`.
 *
 * @param __native Native host bridge implementing `web_fetch_call` and `web_fetch_binary_call`
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- installFetch attaches __dispatch_web_fetch_event onto native bridge
export function installFetch(__native: WebFetchNativeBridge): void {
  fetchRuntimeState.activeFetchChannel = $ttunlov_bind_host_channel(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges typed WebFetchNativeBridge to generic host channel binding
    __native as unknown as Readonly<Record<string, unknown>>,
    "web_fetch",
    { defaultErrorName: "TypeError" },
  );
  fetchRuntimeState.activeCacheChannel = $ttunlov_bind_host_channel(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges typed WebFetchNativeBridge to generic host channel binding
    __native as unknown as Readonly<Record<string, unknown>>,
    "web_cache",
    { defaultErrorName: "TypeError" },
  );
  fetchRuntimeState.activeFetchPendingRequests =
    $ttunlov_create_pending_requests<FetchEventRecord>();
  fetchRuntimeState.executeFetch = fetchImplementation;

  Reflect.set(__native, "__dispatch_web_fetch_event", drainFetchEvents);

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs Fetch globals onto globalThis
  const globalTarget = globalThis as unknown as FetchGlobalTarget;
  globalTarget.Headers = HeadersImplementation;
  globalTarget.Request = RequestImplementation;
  globalTarget.Response = ResponseImplementation;
  globalTarget.fetch = fetchImplementation;
  globalTarget.EventSource = EventSourceImplementation;
  globalTarget.caches = new CacheStorageImplementation();
}
