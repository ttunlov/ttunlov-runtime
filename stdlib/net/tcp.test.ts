/**
 * Loopback tests for `ttunlov:net/tcp` covering listen/connect, bidirectional streaming,
 * half-close semantics, address metadata, and error handling.
 */
import type { TCPConnection } from "ttunlov:net/tcp";
import { readStreamText } from "ttunlov:bytes/buffer";
import { connect, serve, TCPBindError, TCPConnectError } from "ttunlov:net/tcp";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const utf8Encoder = new TextEncoder();

describe("ttunlov:net/tcp", () => {
  test("binds an ephemeral loopback port and exposes address metadata", async () => {
    const serverAddressPromise = Promise.withResolvers<{
      readonly localHostname: string;
      readonly localPort: number;
      readonly remoteHostname: string;
      readonly remotePort: number;
      readonly alpnProtocol: string | undefined;
    }>();

    await using server = await serve({
      hostname: "127.0.0.1",
      port: 0,
      async onConnection(connection: TCPConnection): Promise<void> {
        await using activeConnection = connection;
        serverAddressPromise.resolve({
          localHostname: activeConnection.localHostname,
          localPort: activeConnection.localPort,
          remoteHostname: activeConnection.remoteHostname,
          remotePort: activeConnection.remotePort,
          alpnProtocol: activeConnection.alpnProtocol,
        });
      },
    });

    expect(server.hostname).toBe("127.0.0.1");
    expect(server.port).toBeGreaterThan(0);

    await using client = await connect({
      hostname: server.hostname,
      port: server.port,
    });

    const serverSideMetadata = await serverAddressPromise.promise;

    expect(client.alpnProtocol).toBeUndefined();
    expect(client.localHostname).toBe("127.0.0.1");
    expect(client.localPort).toBeGreaterThan(0);
    expect(client.remoteHostname).toBe("127.0.0.1");
    expect(client.remotePort).toBe(server.port);

    expect(serverSideMetadata.alpnProtocol).toBeUndefined();
    expect(serverSideMetadata.localHostname).toBe("127.0.0.1");
    expect(serverSideMetadata.localPort).toBe(server.port);
    expect(serverSideMetadata.remoteHostname).toBe("127.0.0.1");
    expect(serverSideMetadata.remotePort).toBe(client.localPort);
  });

  test("streams bidirectional payloads and supports write half-close", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      async onConnection(connection: TCPConnection): Promise<void> {
        await using activeConnection = connection;
        const incoming = await readStreamText(activeConnection.readable);
        const writer = activeConnection.writable.getWriter();
        await writer.write(utf8Encoder.encode(`echo:${incoming}`));
        await writer.close();
      },
    });

    await using client = await connect({
      hostname: server.hostname,
      port: server.port,
    });

    const writer = client.writable.getWriter();
    await writer.write(utf8Encoder.encode("alpha-"));
    await writer.write(utf8Encoder.encode("beta"));
    await writer.close();

    const responseText = await readStreamText(client.readable);
    expect(responseText).toBe("echo:alpha-beta");
  });

  test("handles multiple concurrent connections cleanly", async () => {
    await using server = await serve({
      hostname: "127.0.0.1",
      async onConnection(connection: TCPConnection): Promise<void> {
        await using activeConnection = connection;
        const message = await readStreamText(activeConnection.readable);
        const writer = activeConnection.writable.getWriter();
        await writer.write(utf8Encoder.encode(message.toUpperCase()));
        await writer.close();
      },
    });

    const messages = ["first", "second", "third", "fourth"];
    const responses = await Promise.all(
      messages.map(async (payload) => {
        await using client = await connect({
          hostname: server.hostname,
          port: server.port,
        });
        const writer = client.writable.getWriter();
        await writer.write(utf8Encoder.encode(payload));
        await writer.close();
        return await readStreamText(client.readable);
      }),
    );

    expect(responses).toEqual(["FIRST", "SECOND", "THIRD", "FOURTH"]);
  });

  test("rejects with TCPBindError when port is already in use", async () => {
    await using firstServer = await serve({
      hostname: "127.0.0.1",
      onConnection(): void {},
    });

    await assertRejects(
      () =>
        serve({
          hostname: "127.0.0.1",
          port: firstServer.port,
          onConnection(): void {},
        }),
      TCPBindError,
    );
  });

  test("rejects with TCPConnectError when connecting to an unbound port", async () => {
    await using closedServer = await serve({
      hostname: "127.0.0.1",
      onConnection(): void {},
    });
    const unusedPort = closedServer.port;
    await closedServer[Symbol.asyncDispose]();

    await assertRejects(
      () =>
        connect({
          hostname: "127.0.0.1",
          port: unusedPort,
        }),
      TCPConnectError,
    );
  });

  test("exposes disposed state after asyncDispose", async () => {
    const server = await serve({
      hostname: "127.0.0.1",
      onConnection(): void {},
    });
    const serverWithDisposed = server as unknown as { readonly disposed: boolean };
    expect(serverWithDisposed.disposed).toBe(false);

    await server[Symbol.asyncDispose]();
    expect(serverWithDisposed.disposed).toBe(true);
  });
});
