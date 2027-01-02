import type { HotReloadEvent } from "ttunlov:platform/hot-reload";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  createLiveReloadMiddleware,
  defineLiveReloadChannel,
  renderLiveReloadScript,
  withLiveReload,
} from "ttunlov:webapp/hot-reload";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createCSPMiddleware, CSP_NONCE } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";

async function readNextSSEChunk(reader: {
  readonly read: () => Promise<{ readonly value?: Readonly<Uint8Array> | undefined }>;
}): Promise<string> {
  const { value } = await reader.read();
  return value === undefined ? "" : new TextDecoder().decode(value);
}

describe("ttunlov:webapp/hot-reload", () => {
  test("renderLiveReloadScript includes EventSource path and optional CSP nonce", () => {
    const script = renderLiveReloadScript({
      nonce: "nonce-xyz",
      reloadPath: "/__dev_sse",
    });

    expect(script).toContain('<script type="module" nonce="nonce-xyz">');
    expect(script).toContain('new EventSource("/__dev_sse")');
    expect(script).toContain('addEventListener("connected"');
    expect(script).toContain('addEventListener("css"');
    expect(script).toContain('addEventListener("reload"');
    expect(script).toContain('addEventListener("error"');
  });

  test("withLiveReload and createLiveReloadMiddleware inject script into HTML responses with CSP nonce and skips JSON", async () => {
    const app = createWebApp({
      router: defineRouter(
        useMiddleware(
          [
            createCSPMiddleware({
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'", CSP_NONCE],
              },
            }),
            withLiveReload,
          ],
          defineEndpoint(
            "/page",
            () =>
              new Response("<!DOCTYPE html><html><body><h1>Hi</h1></body></html>", {
                headers: { "Content-Type": "text/html; charset=utf-8" },
              }),
          ),
          defineEndpoint("/api", () => Response.json({ ok: true })),
        ),
        useMiddleware(
          [createLiveReloadMiddleware({ reloadPath: "/__custom_reload" })],
          defineEndpoint(
            "/custom",
            () =>
              new Response("<!DOCTYPE html><html><body><h1>Custom</h1></body></html>", {
                headers: { "Content-Type": "text/html; charset=utf-8" },
              }),
          ),
        ),
      ),
    });

    const htmlResponse = await app.fetch(new Request("http://localhost/page"));
    expect(htmlResponse.status).toBe(200);
    const htmlBody = await htmlResponse.text();
    expect(htmlBody).toContain("<h1>Hi</h1>");
    expect(htmlBody).toMatch(/<script type="module" nonce="[^"]+">/u);
    expect(htmlBody).toContain('new EventSource("/__ttunlov_reload")');

    const customHTML = await (await app.fetch(new Request("http://localhost/custom"))).text();
    expect(customHTML).toContain('new EventSource("/__custom_reload")');

    const jsonResponse = await app.fetch(new Request("http://localhost/api"));
    expect(await jsonResponse.json()).toEqual({ ok: true });
  });

  test("defineLiveReloadChannel streams connected, css, and reload events from platform hot-reload", async () => {
    const app = createWebApp({
      router: defineRouter(defineLiveReloadChannel("/__ttunlov_reload")),
    });

    const abortController = new AbortController();
    const response = await app.fetch(
      new Request("http://localhost/__ttunlov_reload", { signal: abortController.signal }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/event-stream");
    expect(response.body).not.toBeNull();
    if (response.body === null) {
      return;
    }

    const reader = response.body.getReader();
    try {
      const connectedChunk = await readNextSSEChunk(reader);
      expect(connectedChunk).toContain("event: connected");
      expect(connectedChunk).toContain('"instanceID":"');

      const dispatch: unknown = Reflect.get(globalThis, "__ttunlov_dispatch_hot_reload");
      if (typeof dispatch !== "function") {
        throw new TypeError("Expected __ttunlov_dispatch_hot_reload to be a function");
      }
      const dispatchHotReload = (event: HotReloadEvent): void => {
        Reflect.apply(dispatch, undefined, [event]);
      };
      dispatchHotReload({
        paths: ["src/styles.css"],
        stylesheets: ["body { color: rebeccapurple; }"],
        type: "css",
      });
      const cssChunk = await readNextSSEChunk(reader);
      expect(cssChunk).toContain("event: css");
      expect(cssChunk).toContain("rebeccapurple");

      dispatchHotReload({
        message: "Syntax error in App.svelte",
        type: "error",
      });
      const errorChunk = await readNextSSEChunk(reader);
      expect(errorChunk).toContain("event: error");
      expect(errorChunk).toContain("Syntax error in App.svelte");

      dispatchHotReload({ paths: ["src/App.svelte"], type: "reload" });
      const reloadChunk = await readNextSSEChunk(reader);
      expect(reloadChunk).toContain("event: reload");
    } finally {
      abortController.abort();
      await reader.cancel();
    }
  });
});
