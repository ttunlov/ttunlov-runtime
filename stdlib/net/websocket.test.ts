/**
 * Loopback tests for `ttunlov:net/websocket` covering upgrade validation, subprotocol
 * negotiation, text/binary frames, close codes, and `WebSocketStream` round-trips.
 */
import { serve } from "ttunlov:net/http";
import { upgradeWebSocket, WebSocketUpgradeError } from "ttunlov:net/websocket";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:net/websocket", () => {
  test("throws WebSocketUpgradeError for requests outside ttunlov:net/http", () => {
    const syntheticRequest = new Request("http://127.0.0.1/ws");
    assertThrows(() => upgradeWebSocket(syntheticRequest), WebSocketUpgradeError);
  });

  test("rejects non-upgrade HTTP requests with WebSocketUpgradeError", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      onRequest(request: Request): Response {
        try {
          const { response } = upgradeWebSocket(request);
          return response;
        } catch (error: unknown) {
          if (error instanceof WebSocketUpgradeError) {
            return new Response(error.message, { status: 426 });
          }
          throw error;
        }
      },
    });

    const response = await fetch(`http://${server.hostname}:${server.port}/ws`);
    expect(response.status).toBe(426);
  });

  test("upgrades, negotiates subprotocol, echoes text and binary frames, and exchanges close code", async () => {
    const serverClosePromise = Promise.withResolvers<{
      readonly code: number;
      readonly reason: string;
    }>();

    await using server = await serve({
      hostname: "127.0.0.1",
      onRequest(request: Request): Response {
        const { socket, response } = upgradeWebSocket(request, { protocol: "v1.echo" });
        socket.binaryType = "arraybuffer";
        socket.addEventListener("message", (event: Readonly<MessageEvent>) => {
          if (typeof event.data === "string") {
            socket.send(`echo:${event.data}`);
          } else if (event.data instanceof ArrayBuffer) {
            const incomingBytes = new Uint8Array(event.data);
            const reversed = new Uint8Array(incomingBytes.length);
            for (let index = 0; index < incomingBytes.length; index += 1) {
              reversed[index] = incomingBytes[incomingBytes.length - 1 - index] ?? 0;
            }
            socket.send(reversed);
          }
        });
        socket.addEventListener("close", (event: Readonly<CloseEvent>) => {
          serverClosePromise.resolve({ code: event.code, reason: event.reason });
        });
        return response;
      },
    });

    const client = new WebSocket(`ws://${server.hostname}:${server.port}/ws`, ["v1.echo"]);
    client.binaryType = "arraybuffer";

    const openedPromise = Promise.withResolvers<void>();
    const textReplyPromise = Promise.withResolvers<string>();
    const binaryReplyPromise = Promise.withResolvers<Uint8Array>();
    const clientClosePromise = Promise.withResolvers<{
      readonly code: number;
      readonly reason: string;
    }>();

    client.addEventListener("open", () => {
      openedPromise.resolve();
    });
    client.addEventListener("message", (event: Readonly<MessageEvent>) => {
      if (typeof event.data === "string") {
        textReplyPromise.resolve(event.data);
      } else if (event.data instanceof ArrayBuffer) {
        binaryReplyPromise.resolve(new Uint8Array(event.data));
      }
    });
    client.addEventListener("close", (event: Readonly<CloseEvent>) => {
      clientClosePromise.resolve({ code: event.code, reason: event.reason });
    });

    await openedPromise.promise;
    expect(client.protocol).toBe("v1.echo");

    client.send("ping");
    expect(await textReplyPromise.promise).toBe("echo:ping");

    client.send(new Uint8Array([1, 2, 3, 4]));
    expect(Array.from(await binaryReplyPromise.promise)).toEqual([4, 3, 2, 1]);

    client.close(1000, "test-complete");
    const [clientClose, serverClose] = await Promise.all([
      clientClosePromise.promise,
      serverClosePromise.promise,
    ]);
    expect(clientClose.code).toBe(1000);
    expect(clientClose.reason).toBe("test-complete");
    expect(serverClose.code).toBe(1000);
    expect(serverClose.reason).toBe("test-complete");
  });

  test("round-trips messages through WebSocketStream", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      onRequest(request: Request): Response {
        const { socket, response } = upgradeWebSocket(request, { protocol: "stream.echo" });
        socket.addEventListener("message", (event: Readonly<MessageEvent>) => {
          if (typeof event.data === "string") {
            socket.send(`stream:${event.data}`);
          } else if (event.data instanceof ArrayBuffer) {
            socket.send(event.data);
          } else if (event.data instanceof Blob) {
            void event.data.arrayBuffer().then((buffer) => {
              socket.send(buffer);
              return buffer;
            });
          }
        });
        return response;
      },
    });

    const streamClient = new WebSocketStream(`ws://${server.hostname}:${server.port}/ws-stream`, {
      protocols: ["stream.echo"],
    });
    const openedInfo = await streamClient.opened;
    expect(openedInfo.protocol).toBe("stream.echo");

    const writer = openedInfo.writable.getWriter();
    const reader = openedInfo.readable.getReader();
    try {
      await writer.write("first");
      const firstMessage = await reader.read();
      expect(firstMessage.done).toBe(false);
      expect(firstMessage.value).toBe("stream:first");

      await writer.write(new Uint8Array([9, 8, 7]));
      const secondMessage = await reader.read();
      expect(secondMessage.done).toBe(false);
      expect(secondMessage.value).toBeInstanceOf(Uint8Array);
      if (secondMessage.value instanceof Uint8Array) {
        expect(Array.from(secondMessage.value)).toEqual([9, 8, 7]);
      }
    } finally {
      reader.releaseLock();
      writer.releaseLock();
      streamClient.close({ closeCode: 1000, reason: "stream-done" });
    }

    const closedInfo = await streamClient.closed;
    expect(closedInfo.closeCode).toBe(1000);
    expect(closedInfo.reason).toBe("stream-done");
  });
});
