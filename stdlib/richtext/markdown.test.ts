import type { RenderToHTMLOptions } from "ttunlov:richtext/markdown";
import { renderToHTML, renderToPlainText } from "ttunlov:richtext/markdown";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("Markdown renderToHTML basics", () => {
  test("returns an empty string for empty input", () => {
    expect(renderToHTML("")).toBe("");
    expect(renderToHTML("", { inline: true })).toBe("");
  });

  test("normalizes CRLF, CR, and NUL characters", () => {
    expect(renderToHTML("a\r\nb\rc")).toBe("<p>a\nb\nc</p>\n");
    expect(renderToHTML("a\0b", { inline: true })).toBe("a\uFFFDb");
  });

  test("preserves unicode text accurately", () => {
    const html = renderToHTML("Bonjour café 日本語 🚀", { inline: true });
    expect(html).toBe("Bonjour café 日本語 🚀");
  });

  test("omits wrapping paragraph tag only for single paragraph in inline mode", () => {
    expect(renderToHTML("Click **here**")).toBe("<p>Click <strong>here</strong></p>\n");
    expect(renderToHTML("Click **here**", { inline: true })).toBe("Click <strong>here</strong>");
    expect(renderToHTML("First\n\nSecond", { inline: true })).toBe("<p>First</p>\n<p>Second</p>\n");
    expect(renderToHTML("# Heading", { inline: true })).toBe("<h1>Heading</h1>\n");
  });
});

describe("Markdown headings and thematic breaks", () => {
  test("renders ATX headings h1 through h6 and strips closing hashes", () => {
    expect(renderToHTML("# H1")).toBe("<h1>H1</h1>\n");
    expect(renderToHTML("## H2 ##")).toBe("<h2>H2</h2>\n");
    expect(renderToHTML("###### H6 ###")).toBe("<h6>H6</h6>\n");
    expect(renderToHTML("####### Not heading")).toBe("<p>####### Not heading</p>\n");
    expect(renderToHTML("#NoSpace")).toBe("<p>#NoSpace</p>\n");
  });

  test("renders Setext headings", () => {
    expect(renderToHTML("Title\n===")).toBe("<h1>Title</h1>\n");
    expect(renderToHTML("Subtitle\n---")).toBe("<h2>Subtitle</h2>\n");
    expect(renderToHTML("Line 1\nLine 2\n---")).toBe("<h2>Line 1\nLine 2</h2>\n");
  });

  test("renders thematic breaks", () => {
    expect(renderToHTML("---")).toBe("<hr />\n");
    expect(renderToHTML("***")).toBe("<hr />\n");
    expect(renderToHTML("___")).toBe("<hr />\n");
    expect(renderToHTML(" - - - ")).toBe("<hr />\n");
  });
});

describe("Markdown code blocks", () => {
  test("renders fenced code blocks with and without language classes", () => {
    expect(renderToHTML("```ts\nconst x = 1 < 2;\n```")).toBe(
      '<pre><code class="language-ts">const x = 1 &lt; 2;\n</code></pre>\n',
    );
    expect(renderToHTML("```js extra info\nalert(1)\n```")).toBe(
      '<pre><code class="language-js">alert(1)\n</code></pre>\n',
    );
    expect(renderToHTML("~~~\nplain\n~~~")).toBe("<pre><code>plain\n</code></pre>\n");
    expect(renderToHTML("````\n```\ninside\n```\n````")).toBe(
      "<pre><code>```\ninside\n```\n</code></pre>\n",
    );
  });

  test("renders indented code blocks", () => {
    const markdown = "    line 1\n\n    line 2\n";
    expect(renderToHTML(markdown)).toBe("<pre><code>line 1\n\nline 2\n</code></pre>\n");
  });

  test("delegates code blocks to options.renderCodeBlock when provided", () => {
    const html = renderToHTML("```ts\nconst x = 1;\n```\n\n    indented\n", {
      renderCodeBlock(code, language) {
        return `<figure data-lang="${language}">${code.trim()}</figure>`;
      },
    });
    expect(html).toBe(
      '<figure data-lang="ts">const x = 1;</figure>\n<figure data-lang="">indented</figure>\n',
    );
  });
});

describe("Markdown blockquotes and lists", () => {
  test("renders blockquotes, nested blockquotes, and GFM alerts", () => {
    expect(renderToHTML("> hello\n> > nested")).toBe(
      "<blockquote>\n<p>hello</p>\n<blockquote>\n<p>nested</p>\n</blockquote>\n</blockquote>\n",
    );
    expect(renderToHTML("> [!NOTE]\n> Important detail")).toBe(
      '<blockquote class="markdown-alert-note">\n<p>Important detail</p>\n</blockquote>\n',
    );
    expect(renderToHTML("> [!WARNING]\n> Watch out")).toBe(
      '<blockquote class="markdown-alert-warning">\n<p>Watch out</p>\n</blockquote>\n',
    );
  });

  test("renders tight and loose unordered and ordered lists", () => {
    expect(renderToHTML("- one\n- two")).toBe("<ul>\n<li>one</li>\n<li>two</li>\n</ul>\n");
    expect(renderToHTML("- one\n\n- two")).toBe(
      "<ul>\n<li>\n<p>one</p>\n</li>\n<li>\n<p>two</p>\n</li>\n</ul>\n",
    );
    expect(renderToHTML("3. third\n4. fourth")).toBe(
      '<ol start="3">\n<li>third</li>\n<li>fourth</li>\n</ol>\n',
    );
  });

  test("renders nested lists and GFM task lists", () => {
    const nested = "- outer\n  - inner";
    expect(renderToHTML(nested)).toBe(
      "<ul>\n<li>outer\n<ul>\n<li>inner</li>\n</ul>\n</li>\n</ul>\n",
    );
    const tasks = "- [x] done\n- [X] also done\n- [ ] pending";
    const html = renderToHTML(tasks);
    expect(html).toContain('<input disabled="" type="checkbox" checked=""/>\ndone');
    expect(html).toContain('<input disabled="" type="checkbox" checked=""/>\nalso done');
    expect(html).toContain('<input disabled="" type="checkbox"/>\npending');
  });
});

describe("Markdown GFM tables and footnotes", () => {
  test("renders GFM tables with alignments and escaped pipes", () => {
    const markdown = [
      "| Left | Center | Right | Default |",
      "| :--- | :----: | ----: | ------- |",
      "| a\\|b | **c**  | 1     | x       |",
    ].join("\n");
    const html = renderToHTML(markdown);
    expect(html).toContain('<th style="text-align: left">Left</th>');
    expect(html).toContain('<th style="text-align: center">Center</th>');
    expect(html).toContain('<th style="text-align: right">Right</th>');
    expect(html).toContain("<th>Default</th>");
    expect(html).toContain('<td style="text-align: left">a|b</td>');
    expect(html).toContain('<td style="text-align: center"><strong>c</strong></td>');
    expect(html).toContain('<td style="text-align: right">1</td>');
  });

  test("renders GFM footnote references and definitions", () => {
    const markdown =
      "Hello[^first] and[^second].\n\n[^first]: First note.\n\n[^second]: Second note.";
    const html = renderToHTML(markdown);
    expect(html).toContain('<sup class="footnote-reference"><a href="#first">1</a></sup>');
    expect(html).toContain('<sup class="footnote-reference"><a href="#second">2</a></sup>');
    expect(html).toContain(
      '<div class="footnote-definition" id="first"><sup class="footnote-definition-label">1</sup>',
    );
    expect(html).toContain("First note.");
    expect(html).toContain("Second note.");
  });
});

describe("Markdown inline formatting", () => {
  test("renders emphasis, strong, combined delimiters, and intraword rules", () => {
    expect(renderToHTML("*em* **strong** ***both***", { inline: true })).toBe(
      "<em>em</em> <strong>strong</strong> <em><strong>both</strong></em>",
    );
    expect(renderToHTML("_em_ __strong__", { inline: true })).toBe(
      "<em>em</em> <strong>strong</strong>",
    );
    expect(renderToHTML("foo_bar_baz foo*bar*baz", { inline: true })).toBe(
      "foo_bar_baz foo<em>bar</em>baz",
    );
  });

  test("renders GFM strikethrough and inline code spans", () => {
    expect(renderToHTML("~~removed~~ and ~also~", { inline: true })).toBe(
      "<del>removed</del> and <del>also</del>",
    );
    expect(renderToHTML("`code` and `` `nested` `` and ` a `", { inline: true })).toBe(
      "<code>code</code> and <code>`nested`</code> and <code>a</code>",
    );
    expect(renderToHTML("`<tag>&`", { inline: true })).toBe("<code>&lt;tag&gt;&amp;</code>");
  });

  test("renders hard breaks, soft breaks, escapes, and HTML5 entities", () => {
    expect(renderToHTML("line1  \nline2", { inline: true })).toBe("line1<br />\nline2");
    expect(renderToHTML("line1\\\nline2", { inline: true })).toBe("line1<br />\nline2");
    expect(renderToHTML("line1\nline2", { inline: true })).toBe("line1\nline2");
    expect(renderToHTML("\\*literal\\* &mdash; &#x1F680; &copy;", { inline: true })).toBe(
      "*literal* — 🚀 ©",
    );
  });
});

describe("Markdown links, images, and raw HTML", () => {
  test("renders inline links, images, and autolinks", () => {
    expect(renderToHTML('[link](https://example.com "Title")', { inline: true })).toBe(
      '<a href="https://example.com" title="Title">link</a>',
    );
    expect(renderToHTML('![**alt** text](img.png "Pic")', { inline: true })).toBe(
      '<img src="img.png" alt="alt text" title="Pic" />',
    );
    expect(renderToHTML("<https://example.com> <a@b.com>", { inline: true })).toBe(
      '<a href="https://example.com">https://example.com</a> <a href="mailto:a@b.com">a@b.com</a>',
    );
  });

  test("renders reference-style links and images", () => {
    const markdown = [
      "[full][ref], [ref][], [ref], ![logo][img]",
      "",
      '[REF]: https://example.com "Ex"',
      "[img]: /logo.svg",
    ].join("\n");
    const html = renderToHTML(markdown, { inline: true });
    expect(html).toContain('<a href="https://example.com" title="Ex">full</a>');
    expect(html).toContain('<a href="https://example.com" title="Ex">ref</a>');
    expect(html).toContain('<img src="/logo.svg" alt="logo" />');
  });

  test("escapes raw HTML by default and allows it when allowRawHTML is true", () => {
    const inlineSource = "Before <script>alert(1)</script> after";
    expect(renderToHTML(inlineSource)).toBe(
      "<p>Before &lt;script&gt;alert(1)&lt;/script&gt; after</p>\n",
    );
    const options: RenderToHTMLOptions = { allowRawHTML: true };
    expect(renderToHTML(inlineSource, options)).toBe(
      "<p>Before <script>alert(1)</script> after</p>\n",
    );
    expect(renderToHTML("<div>\nblock\n</div>\n")).toBe("&lt;div&gt;\nblock\n&lt;/div&gt;\n");
    expect(renderToHTML("<div>\nblock\n</div>\n", options)).toBe("<div>\nblock\n</div>\n");
  });
});

describe("Markdown renderToPlainText and resilience", () => {
  test("returns an empty string for empty input", () => {
    expect(renderToPlainText("")).toBe("");
  });

  test("strips Markdown syntax and raw HTML while preserving readable structure", () => {
    const source =
      "# Heading\n\nHello **world** with `code` and [link](https://example.com) <em>tag</em>.\n\n- One\n- Two";
    expect(renderToPlainText(source)).toBe(
      "Heading\n\nHello world with code and link tag.\n\nOne\nTwo",
    );
    expect(renderToPlainText("Hello **日本語** 🌍")).toBe("Hello 日本語 🌍");
  });

  test("handles repeated pathological delimiters without quadratic backtracking", () => {
    const asterisks = "* ".repeat(5000);
    const brackets = "[".repeat(5000);
    const backticks = "`a ".repeat(5000);
    expect(renderToHTML(asterisks, { inline: true }).length).toBeGreaterThan(0);
    expect(renderToHTML(brackets, { inline: true }).length).toBe(5000);
    expect(renderToHTML(backticks, { inline: true }).length).toBeGreaterThan(0);
  });
});
