import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  getContentType,
  getExtension,
  getMediaType,
  isTextMediaType,
} from "ttunlov:text/media-types";

describe("ttunlov:text/media-types", () => {
  test("getMediaType resolves paths, filenames, dotted and bare extensions case-insensitively", () => {
    expect(getMediaType("/assets/scripts/app.js")).toBe("text/javascript");
    expect(getMediaType("C:\\site\\styles\\main.CSS")).toBe("text/css");
    expect(getMediaType("index.html")).toBe("text/html");
    expect(getMediaType(".PNG")).toBe("image/png");
    expect(getMediaType("wasm")).toBe("application/wasm");
    expect(getMediaType("archive.tar.gz")).toBe("application/gzip");
    expect(getMediaType("/v1.2/Makefile")).toBeUndefined();
    expect(getMediaType("Makefile")).toBeUndefined();
    expect(getMediaType(".unknownext")).toBeUndefined();
    expect(getMediaType("")).toBeUndefined();
  });

  test("getContentType appends utf-8 charset for textual types and leaves binary types bare", () => {
    expect(getContentType("index.html")).toBe("text/html; charset=utf-8");
    expect(getContentType(".js")).toBe("text/javascript; charset=utf-8");
    expect(getContentType("data.json")).toBe("application/json; charset=utf-8");
    expect(getContentType("icon.svg")).toBe("image/svg+xml; charset=utf-8");
    expect(getContentType("config.toml")).toBe("text/x-toml; charset=utf-8");
    expect(getContentType("photo.webp")).toBe("image/webp");
    expect(getContentType("app.wasm")).toBe("application/wasm");
    expect(getContentType("font.woff2")).toBe("font/woff2");
    expect(getContentType("text/plain")).toBe("text/plain; charset=utf-8");
    expect(getContentType("application/octet-stream")).toBe("application/octet-stream");
    expect(getContentType("application/vnd.api+json")).toBe(
      "application/vnd.api+json; charset=utf-8",
    );
    expect(getContentType(".unknownext")).toBeUndefined();
  });

  test("getExtension resolves bare media types and parameterized headers", () => {
    expect(getExtension("text/html; charset=utf-8")).toBe(".htm");
    expect(getExtension("TEXT/JAVASCRIPT")).toBe(".ecma");
    expect(getExtension("application/javascript")).toBe(".mjs");
    expect(getExtension("image/jpeg")).toBe(".jfif");
    expect(getExtension("application/wasm")).toBe(".wasm");
    expect(getExtension("application/x-unknown")).toBeUndefined();
  });

  test("isTextMediaType classifies text, structured +json/+xml, and binary types", () => {
    expect(isTextMediaType("text/plain; charset=utf-8")).toBe(true);
    expect(isTextMediaType("application/json")).toBe(true);
    expect(isTextMediaType("application/problem+json")).toBe(true);
    expect(isTextMediaType("application/atom+xml")).toBe(true);
    expect(isTextMediaType("image/svg+xml")).toBe(true);
    expect(isTextMediaType("image/png")).toBe(false);
    expect(isTextMediaType("application/wasm")).toBe(false);
    expect(isTextMediaType("font/woff2")).toBe(false);
  });

  test("resolves full mime_guess database entries", () => {
    expect(getMediaType("app.apk")).toBe("application/vnd.android.package-archive");
    expect(getMediaType("book.epub")).toBe("application/epub+zip");
    expect(getMediaType("archive.xz")).toBe("application/x-xz");
    expect(getMediaType("video.3gp")).toBe("video/3gpp");
    expect(getMediaType("interface.xul")).toBe("application/vnd.mozilla.xul+xml");
    expect(getContentType("interface.xul")).toBe("application/vnd.mozilla.xul+xml; charset=utf-8");
    expect(getExtension("application/vnd.android.package-archive")).toBe(".apk");
    expect(getExtension("application/epub+zip")).toBe(".epub");
    expect(getMediaType("config.yaml")).toBe("text/x-yaml");
  });
});
