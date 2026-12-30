/**
 * Unit tests for `ttunlov:richtext/html`.
 */
import { escapeHTML } from "ttunlov:richtext/html";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:richtext/html", () => {
  test("escapes HTML special characters and leaves plain text untouched", () => {
    expect(escapeHTML("hello world 123")).toBe("hello world 123");
    expect(escapeHTML("<script>alert(\"x\" & 'y' / z)</script>")).toBe(
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39; &#x2F; z)&lt;&#x2F;script&gt;",
    );
    expect(escapeHTML("")).toBe("");
  });
});
