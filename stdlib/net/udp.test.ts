/**
 * Loopback tests for `ttunlov:net/udp` covering unconnected servers, peer-connected sockets,
 * datagram round-trips, bind conflicts, and oversized datagram errors.
 */
import type { UDPDatagram } from "ttunlov:net/udp";
import { connect, serve, UDPBindError, UDPSendError } from "ttunlov:net/udp";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

describe("ttunlov:net/udp", () => {
  test("exchanges datagrams between unconnected server and connected client", async () => {
    const serverReceivedPromise = Promise.withResolvers<UDPDatagram>();
    const clientReceivedPromise = Promise.withResolvers<UDPDatagram>();

    await using server = await serve({
      hostname: "127.0.0.1",
      port: 0,
      async onDatagram(datagram: UDPDatagram): Promise<void> {
        serverReceivedPromise.resolve(datagram);
        const text = utf8Decoder.decode(datagram.data);
        await server.send(utf8Encoder.encode(`pong:${text}`), datagram.remoteAddress);
      },
    });

    expect(server.hostname).toBe("127.0.0.1");
    expect(server.port).toBeGreaterThan(0);

    await using client = await connect({
      hostname: server.hostname,
      port: server.port,
      onDatagram(datagram: UDPDatagram): void {
        clientReceivedPromise.resolve(datagram);
      },
    });

    expect(client.localHostname).toBe("127.0.0.1");
    expect(client.localPort).toBeGreaterThan(0);
    expect(client.remoteHostname).toBe("127.0.0.1");
    expect(client.remotePort).toBe(server.port);

    await client.send(utf8Encoder.encode("ping"));

    const serverDatagram = await serverReceivedPromise.promise;
    expect(utf8Decoder.decode(serverDatagram.data)).toBe("ping");
    expect(serverDatagram.remoteAddress.hostname).toBe("127.0.0.1");
    expect(serverDatagram.remoteAddress.port).toBe(client.localPort);

    const clientDatagram = await clientReceivedPromise.promise;
    expect(utf8Decoder.decode(clientDatagram.data)).toBe("pong:ping");
    expect(clientDatagram.remoteAddress.port).toBe(server.port);
  });

  test("preserves exact binary bytes including empty datagrams", async () => {
    const receivedBytes: Uint8Array[] = [];
    const allReceivedPromise = Promise.withResolvers<void>();

    await using receiver = await serve({
      hostname: "127.0.0.1",
      onDatagram(datagram: UDPDatagram): void {
        receivedBytes.push(datagram.data);
        if (receivedBytes.length === 2) {
          allReceivedPromise.resolve();
        }
      },
    });

    await using sender = await serve({
      hostname: "127.0.0.1",
      onDatagram(): void {},
    });

    const binaryPayload = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
    const targetAddress = { hostname: receiver.hostname, port: receiver.port };

    await sender.send(binaryPayload, targetAddress);
    await sender.send(new Uint8Array(0), targetAddress);

    await allReceivedPromise.promise;
    expect(receivedBytes.length).toBe(2);
    expect(Array.from(receivedBytes[0] ?? [])).toEqual(Array.from(binaryPayload));
    expect(receivedBytes[1]?.byteLength).toBe(0);
  });

  test("rejects with UDPBindError when binding an already-bound port", async () => {
    await using firstServer = await serve({
      hostname: "127.0.0.1",
      onDatagram(): void {},
    });

    await assertRejects(
      () =>
        serve({
          hostname: "127.0.0.1",
          port: firstServer.port,
          onDatagram(): void {},
        }),
      UDPBindError,
    );
  });

  test("rejects oversized datagrams with UDPSendError", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      onDatagram(): void {},
    });

    const oversizedPayload = new Uint8Array(128 * 1024);
    await assertRejects(
      () => server.send(oversizedPayload, { hostname: "127.0.0.1", port: server.port }),
      UDPSendError,
    );
  });

  test("closes sockets cleanly on asyncDispose", async () => {
    const server = await serve({
      hostname: "127.0.0.1",
      onDatagram(): void {},
    });
    const boundPort = server.port;
    const serverWithDisposed = server as unknown as { readonly disposed: boolean };
    expect(serverWithDisposed.disposed).toBe(false);

    await server[Symbol.asyncDispose]();
    expect(serverWithDisposed.disposed).toBe(true);

    // Rebinding the same port confirms the OS socket was released.
    await using reboundServer = await serve({
      hostname: "127.0.0.1",
      port: boundPort,
      onDatagram(): void {},
    });
    expect(reboundServer.port).toBe(boundPort);
  });
});
