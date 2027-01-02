/**
 * Tests for `ttunlov:net/sse` covering frame formatting, validation errors, comments,
 * `Last-Event-ID`, abort handling, and HTTP streaming round-trips.
 */
import { serve } from "ttunlov:net/http";
import { createEventStream, formatServerSentEvent } from "ttunlov:net/sse";
import { assertRejects, assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:net/sse", () => {
  test("formats plain strings and multi-line data payloads", () => {
    expect(formatServerSentEvent("hello")).toBe("data: hello\n\n");
    expect(formatServerSentEvent("line-1\nline-2\r\nline-3\rline-4")).toBe(
      "data: line-1\ndata: line-2\ndata: line-3\ndata: line-4\n\n",
    );
  });

  test("formats event, id, retryMilliseconds, and data fields in order", () => {
    const frame = formatServerSentEvent({
      event: "progress",
      id: "step-7",
      retryMilliseconds: 2500,
      data: "halfway\ndone",
    });

    expect(frame).toBe("event: progress\nid: step-7\nretry: 2500\ndata: halfway\ndata: done\n\n");
  });

  test("rejects invalid event, id, and retryMilliseconds values", () => {
    assertThrows(() => formatServerSentEvent({ event: "bad\nname", data: "x" }), RangeError);
    assertThrows(() => formatServerSentEvent({ id: "bad\rid", data: "x" }), RangeError);
    assertThrows(() => formatServerSentEvent({ retryMilliseconds: -1, data: "x" }), RangeError);
    assertThrows(() => formatServerSentEvent({ retryMilliseconds: 1.5, data: "x" }), RangeError);
    assertThrows(
      () =>
        createEventStream(new Request("http://127.0.0.1/events"), {
          retryMilliseconds: -10,
        }),
      RangeError,
    );
  });

  test("preserves Last-Event-ID, sets default headers, and supports custom headers", async () => {
    const request = new Request("http://127.0.0.1/events", {
      headers: { "Last-Event-ID": "event-42" },
    });
    const { response, stream } = createEventStream(request, {
      retryMilliseconds: 1000,
      headers: { "X-Custom-Origin": "sse-test" },
    });

    expect(stream.lastEventId).toBe("event-42");
    expect(response.headers.get("Content-Type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("Cache-Control")).toBe("no-cache");
    expect(response.headers.get("X-Custom-Origin")).toBe("sse-test");

    await Promise.resolve();
    await stream.sendComment("keepalive\nline-two");
    await stream.send({ id: "event-43", event: "tick", data: "ok" });
    await stream.close();

    expect(await response.text()).toBe(
      "retry: 1000\n\n: keepalive\n: line-two\n\nevent: tick\nid: event-43\ndata: ok\n\n",
    );

    await assertRejects(() => stream.send("after-close"), Error);
    await assertRejects(() => stream.sendComment("after-close"), Error);
  });

  test("closes stream when incoming request AbortSignal fires", async () => {
    const abortController = new AbortController();
    const request = new Request("http://127.0.0.1/events", {
      signal: abortController.signal,
    });
    const { response, stream } = createEventStream(request);

    abortController.abort();
    await stream.closed;
    expect(await response.text()).toBe("");
  });

  test("streams SSE frames end-to-end over ttunlov:net/http", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      onRequest(request: Request): Response {
        const { response, stream } = createEventStream(request, { retryMilliseconds: 500 });
        queueMicrotask(() => {
          void (async (): Promise<void> => {
            await using activeStream = stream;
            await activeStream.sendComment("connected");
            await activeStream.send({
              id: "1",
              event: "greeting",
              data: `last:${activeStream.lastEventId ?? "none"}`,
            });
            await activeStream.send("goodbye");
          })();
        });
        return response;
      },
    });

    const response = await fetch(`http://${server.hostname}:${server.port}/events`, {
      headers: { "Last-Event-ID": "0" },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("text/event-stream; charset=utf-8");
    expect(await response.text()).toBe(
      "retry: 500\n\n: connected\n\nevent: greeting\nid: 1\ndata: last:0\n\ndata: goodbye\n\n",
    );
  });
});
