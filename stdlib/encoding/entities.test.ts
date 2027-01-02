import {
  createDecodeStream,
  createEncodeStream,
  decodeText,
  encodeText,
} from "ttunlov:encoding/entities";
import { collectStreamStrings } from "ttunlov:test/_internal/streams";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/entities", () => {
  test("encodeText escapes the five core HTML special characters", () => {
    expect(encodeText("plain text")).toBe("plain text");
    expect(encodeText(`<a href="x" data-k='y'>A & B</a>`)).toBe(
      "&lt;a href=&quot;x&quot; data-k=&#39;y&#39;&gt;A &amp; B&lt;/a&gt;",
    );
  });

  test("decodeText decodes full WHATWG named entities, numeric/hex references, and preserves unknown entities", () => {
    expect(decodeText("&lt;div&gt;A &amp; B &quot;ok&quot; &#39;hi&#39;&lt;/div&gt;")).toBe(
      `<div>A & B "ok" 'hi'</div>`,
    );
    expect(decodeText("&copy; 2026 &mdash; &nbsp; &rarr; &CounterClockwiseContourIntegral;")).toBe(
      "© 2026 — \u00A0 → \u2233",
    );
    // Multi-code-point named entity:
    expect(decodeText("&NotNestedGreaterGreater;")).toBe("\u2AA2\u0338");
    // Decimal and hexadecimal numeric references + Windows-1252 & invalid code points:
    expect(decodeText("&#128640; &#x1F680; &#128; &#0; &#xD800; &#x110000;")).toBe(
      "🚀 🚀 € \uFFFD \uFFFD \uFFFD",
    );
    // Unknown entities and prototype property names pass through untouched:
    expect(decodeText("&notARealEntity; &constructor; &toString;")).toBe(
      "&notARealEntity; &constructor; &toString;",
    );
  });

  test("createEncodeStream and createDecodeStream buffer entities split across chunk boundaries", async () => {
    const encodeInput = new ReadableStream<string>({
      start(controller: ReadableStreamDefaultController<string>) {
        controller.enqueue("<p>");
        controller.enqueue('A & "B"');
        controller.enqueue("</p>");
        controller.close();
      },
    });
    const encoded = await collectStreamStrings(encodeInput.pipeThrough(createEncodeStream()));
    expect(encoded).toBe("&lt;p&gt;A &amp; &quot;B&quot;&lt;/p&gt;");

    const decodeInput = new ReadableStream<string>({
      start(controller: ReadableStreamDefaultController<string>) {
        controller.enqueue("Hello &md");
        controller.enqueue("ash; &#x1F");
        controller.enqueue("680; &amp");
        controller.enqueue("; tail &unclosed");
        controller.close();
      },
    });
    const decoded = await collectStreamStrings(decodeInput.pipeThrough(createDecodeStream()));
    expect(decoded).toBe("Hello — 🚀 & tail &unclosed");
  });
});
