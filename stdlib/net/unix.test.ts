/**
 * Tests for `ttunlov:net/unix` covering Unix domain socket serve/connect, bidirectional
 * streaming, file permissions, socket cleanup on dispose, abort signals, and error handling.
 */
import type { UnixConnection } from "ttunlov:net/unix";
import { readStreamText } from "ttunlov:bytes/buffer";
import { createTemporaryDirectory, exists, getPermissions } from "ttunlov:io/filesystem";
import { connect, serve, UnixBindError, UnixConnectError } from "ttunlov:net/unix";
import { join } from "ttunlov:platform/path";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const utf8Encoder = new TextEncoder();

describe("ttunlov:net/unix", () => {
  test("serves, streams bidirectionally, applies permissions, and cleans up socket file", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-unix-",
    });
    const socketPath = join(temporaryDirectory.path, "ipc.sock");

    const server = await serve({
      path: socketPath,
      permissions: 0o600,
      async onConnection(connection: UnixConnection): Promise<void> {
        await using activeConnection = connection;
        const incoming = await readStreamText(activeConnection.readable);
        const writer = activeConnection.writable.getWriter();
        await writer.write(utf8Encoder.encode(`unix-echo:${incoming}`));
        await writer.close();
      },
    });

    try {
      expect(server.disposed).toBe(false);
      expect(server.path).toBe(socketPath);
      expect(await exists(socketPath)).toBe(true);

      const permissions = await getPermissions(socketPath);
      expect(permissions & 0o777).toBe(0o600);

      await using client = await connect({ path: server.path });
      expect(client.disposed).toBe(false);
      expect(client.path).toBe(socketPath);

      const writer = client.writable.getWriter();
      await writer.write(utf8Encoder.encode("hello-ipc"));
      await writer.close();

      expect(await readStreamText(client.readable)).toBe("unix-echo:hello-ipc");
    } finally {
      await server[Symbol.asyncDispose]();
    }

    expect(server.disposed).toBe(true);
    expect(await exists(socketPath)).toBe(false);
  });

  test("disposes active server when AbortSignal fires", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-unix-abort-",
    });
    const socketPath = join(temporaryDirectory.path, "abort.sock");
    const abortController = new AbortController();

    const server = await serve({
      path: socketPath,
      signal: abortController.signal,
      onConnection(): void {},
    });

    expect(server.disposed).toBe(false);
    abortController.abort();
    expect(server.disposed).toBe(true);
  });

  test("rejects with AbortError when signal is already aborted", async () => {
    const abortController = new AbortController();
    abortController.abort();

    await assertRejects(
      () =>
        serve({
          path: "/tmp/ttunlov-should-not-bind.sock",
          signal: abortController.signal,
          onConnection(): void {},
        }),
      DOMException,
    );

    await assertRejects(
      () =>
        connect({
          path: "/tmp/ttunlov-should-not-connect.sock",
          signal: abortController.signal,
        }),
      DOMException,
    );
  });

  test("rejects with UnixBindError for nonexistent parent directory", async () => {
    await assertRejects(
      () =>
        serve({
          path: "/nonexistent-ttunlov-directory/missing.sock",
          onConnection(): void {},
        }),
      UnixBindError,
    );
  });

  test("rejects with UnixConnectError for missing socket path", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-unix-missing-",
    });
    const missingSocketPath = join(temporaryDirectory.path, "does-not-exist.sock");

    await assertRejects(() => connect({ path: missingSocketPath }), UnixConnectError);
  });
});
