import { createWritableMemoryFileSystem } from "ttunlov:io/memory";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createEnvironment, createTemplate } from "ttunlov:text/jinja2";
import {
  createTemplateEnvironmentMiddleware,
  defineTemplate,
  getTemplateEnvironment,
  renderTemplate,
} from "ttunlov:webapp/jinja2";
import { createCSPMiddleware, CSP_NONCE } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";
import { exportSSGWebApp, withSSG } from "ttunlov:webapp/ssg";

describe("ttunlov:webapp/jinja2", () => {
  test("renderTemplate auto-escapes inline HTML and respects status and headers", async () => {
    const response = renderTemplate(
      "<h1>{{ title }}</h1>",
      { title: "<script>alert(1)</script>" },
      { headers: { "X-Engine": "jinja2" }, status: 201 },
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("X-Engine")).toBe("jinja2");
    expect(await response.text()).toBe("<h1>&lt;script&gt;alert(1)&lt;&#x2F;script&gt;</h1>");
  });

  test("defineTemplate renders named templates via createTemplateEnvironmentMiddleware with CSP nonce and HEAD support", async () => {
    using templates = createEnvironment({
      autoEscape: true,
      templates: {
        "base.html":
          '<!DOCTYPE html><html><body>{% block content %}{% endblock %}<script nonce="{{ cspNonce }}"></script></body></html>',
        "user.html":
          '{% extends "base.html" %}{% block content %}<h1>Hello {{ user }}</h1>{% endblock %}',
      },
    });
    const compiled = createTemplate("<p>Compiled {{ count }}</p>", { autoEscape: true });
    let capturedEnvDefined = false;

    const app = createWebApp({
      middleware: [
        createCSPMiddleware({
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", CSP_NONCE],
          },
        }),
        createTemplateEnvironmentMiddleware(templates),
      ],
      router: [
        defineTemplate("/users/:name", "user.html", ({ parameters }) => {
          capturedEnvDefined = getTemplateEnvironment() === templates;
          return { user: parameters.name };
        }),
        defineTemplate("/compiled", compiled, { count: 42 }),
      ],
    });

    const getResponse = await app.fetch("https://example.test/users/Ada");
    expect(getResponse.status).toBe(200);
    expect(capturedEnvDefined).toBe(true);
    const html = await getResponse.text();
    expect(html).toContain("<h1>Hello Ada</h1>");
    expect(html).toMatch(/<script nonce="[^"]+"><\/script>/u);

    const headResponse = await app.fetch("https://example.test/users/Ada", { method: "HEAD" });
    expect(headResponse.status).toBe(200);
    expect(await headResponse.text()).toBe("");
    expect(Number(headResponse.headers.get("Content-Length"))).toBeGreaterThan(0);

    const compiledResponse = await app.fetch("https://example.test/compiled");
    expect(await compiledResponse.text()).toBe("<p>Compiled 42</p>");
  });

  test("defineTemplate composes cleanly with exportSSGWebApp", async () => {
    const memoryFS = createWritableMemoryFileSystem();
    const report = await exportSSGWebApp({
      fileSystem: memoryFS,
      outputDirectory: "dist",
      routes: [
        withSSG(true, defineTemplate("/", "<h1>Home</h1>")),
        withSSG(
          () => [{ slug: "intro" }],
          defineTemplate("/docs/:slug", "<article>{{ slug }}</article>", ({ parameters }) => ({
            slug: parameters.slug,
          })),
        ),
      ],
    });

    expect(report.files.map((entry) => entry.filePath)).toEqual([
      "index.html",
      "docs/intro/index.html",
    ]);
    expect(await memoryFS.readText("dist/docs/intro/index.html")).toBe("<article>intro</article>");
  });
});
