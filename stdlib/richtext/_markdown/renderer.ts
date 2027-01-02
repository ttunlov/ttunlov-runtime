/**
 * `ttunlov:richtext/_markdown/renderer`: HTML and plain-text renderers over
 * parsed Markdown documents for `stdlib/richtext/markdown.ts`. Not part of the
 * public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type {
  BlockNode,
  BlockQuoteBlock,
  CodeBlock,
  FootnoteDefinitionBlock,
  HTMLBlock,
  HTMLRenderState,
  InlineToken,
  LinkToken,
  ListBlock,
  ListItemBlock,
  ParsedDocument,
  PlainTextRenderState,
  TableAlignment,
  TableBlock,
} from "ttunlov:richtext/_markdown/types";
import { parseInlines } from "ttunlov:richtext/_markdown/inlines";
import {
  escapeHTMLAttribute,
  escapeHTMLBodyText,
  escapeHref,
} from "ttunlov:richtext/_markdown/text";
import { CODE_LF, CODE_SPACE, CODE_TAB } from "ttunlov:richtext/_markdown/types";

// ---------------------------------------------------------------------------
// Top-level document renderers
// ---------------------------------------------------------------------------

/** Renders a parsed Markdown document to HTML. */
export function renderDocumentToHTML(
  parsed: ParsedDocument,
  allowRawHTML: boolean,
  inline: boolean,
  renderCodeBlock?: (code: string, language: string) => string,
): string {
  const state: HTMLRenderState = {
    allowRawHTML,
    endNewline: true,
    footnoteNumbers: new Map<string, number>(),
    output: [],
    references: parsed.references,
    renderCodeBlock,
  };
  const firstBlock = parsed.blocks[0];
  if (
    inline &&
    parsed.blocks.length === 1 &&
    firstBlock !== undefined &&
    firstBlock.type === "paragraph"
  ) {
    const tokens = parseInlines(firstBlock.content, parsed.references);
    renderInlineTokensToHTML(tokens, state);
    return state.output.join("");
  }
  renderBlocksToHTML(parsed.blocks, state);
  return state.output.join("");
}

/** Renders a parsed Markdown document to plain text. */
export function renderDocumentToPlainText(parsed: ParsedDocument): string {
  const state: PlainTextRenderState = {
    lastChar: "",
    output: [],
    pendingSeparator: undefined,
    references: parsed.references,
  };
  renderBlocksToPlainText(parsed.blocks, state);
  return state.output.join("").trim();
}

// ---------------------------------------------------------------------------
// HTML renderer
// ---------------------------------------------------------------------------

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends HTML chunks and updates endNewline on render state in place
function writeHTML(state: HTMLRenderState, text: string): void {
  state.output.push(text);
  if (text.length > 0) {
    state.endNewline = text.charCodeAt(text.length - 1) === CODE_LF;
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends newline chunk and updates endNewline on render state in place
function ensureHTMLNewline(state: HTMLRenderState): void {
  if (!state.endNewline) {
    state.output.push("\n");
    state.endNewline = true;
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- assigns and caches footnote numbers in render state map in place
function getFootnoteNumber(state: HTMLRenderState, label: string): number {
  const existing = state.footnoteNumbers.get(label);
  if (existing !== undefined) {
    return existing;
  }
  const nextNumber = state.footnoteNumbers.size + 1;
  state.footnoteNumbers.set(label, nextNumber);
  return nextNumber;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends rendered block HTML into render state output buffer in place
function renderBlocksToHTML(blocks: readonly BlockNode[], state: HTMLRenderState): void {
  for (const block of blocks) {
    renderBlockToHTML(block, state);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends rendered block HTML into render state output buffer in place
function renderBlockToHTML(block: BlockNode, state: HTMLRenderState): void {
  switch (block.type) {
    case "paragraph": {
      ensureHTMLNewline(state);
      writeHTML(state, "<p>");
      renderInlineTokensToHTML(parseInlines(block.content, state.references), state);
      writeHTML(state, "</p>\n");
      break;
    }
    case "heading": {
      ensureHTMLNewline(state);
      writeHTML(state, `<h${block.level}>`);
      renderInlineTokensToHTML(parseInlines(block.content, state.references), state);
      writeHTML(state, `</h${block.level}>\n`);
      break;
    }
    case "thematicBreak": {
      ensureHTMLNewline(state);
      writeHTML(state, "<hr />\n");
      break;
    }
    case "codeBlock": {
      renderCodeBlockToHTML(block, state);
      break;
    }
    case "htmlBlock": {
      renderHTMLBlockToHTML(block, state);
      break;
    }
    case "blockQuote": {
      renderBlockQuoteToHTML(block, state);
      break;
    }
    case "list": {
      renderListToHTML(block, state);
      break;
    }
    case "table": {
      renderTableToHTML(block, state);
      break;
    }
    case "footnoteDefinition": {
      renderFootnoteDefinitionToHTML(block, state);
      break;
    }
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends raw or escaped HTML into render state output buffer in place
function writeRawOrEscapedHTML(state: HTMLRenderState, html: string): void {
  if (state.allowRawHTML) {
    writeHTML(state, html);
    return;
  }
  escapeHTMLBodyText(html, state.output);
  state.endNewline = html.endsWith("\n");
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends HTML block into render state output buffer in place
function renderHTMLBlockToHTML(block: HTMLBlock, state: HTMLRenderState): void {
  writeRawOrEscapedHTML(state, block.content);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends blockquote HTML into render state output buffer in place
function renderBlockQuoteToHTML(block: BlockQuoteBlock, state: HTMLRenderState): void {
  ensureHTMLNewline(state);
  const classAttribute = block.alertClass === undefined ? "" : ` class="${block.alertClass}"`;
  writeHTML(state, `<blockquote${classAttribute}>\n`);
  renderBlocksToHTML(block.children, state);
  writeHTML(state, "</blockquote>\n");
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends code block HTML into render state output buffer in place
function renderCodeBlockToHTML(block: CodeBlock, state: HTMLRenderState): void {
  ensureHTMLNewline(state);
  const language = block.isFenced ? extractCodeLanguage(block.info) : "";
  if (state.renderCodeBlock !== undefined) {
    const customHTML = state.renderCodeBlock(block.content, language);
    writeHTML(state, customHTML.endsWith("\n") ? customHTML : `${customHTML}\n`);
    return;
  }
  if (language.length > 0) {
    state.output.push('<pre><code class="language-');
    escapeHTMLAttribute(language, state.output);
    state.output.push('">');
  } else {
    state.output.push("<pre><code>");
  }
  escapeHTMLBodyText(block.content, state.output);
  writeHTML(state, "</code></pre>\n");
}

function extractCodeLanguage(info: string): string {
  for (let index = 0; index < info.length; index++) {
    const code = info.charCodeAt(index);
    if (code === CODE_SPACE || code === CODE_TAB) {
      return info.slice(0, index);
    }
  }
  return info;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends list HTML into render state output buffer in place
function renderListToHTML(block: ListBlock, state: HTMLRenderState): void {
  ensureHTMLNewline(state);
  if (block.isOrdered) {
    const startAttr = block.start === 1 ? "" : ` start="${block.start}"`;
    writeHTML(state, `<ol${startAttr}>\n`);
  } else {
    writeHTML(state, "<ul>\n");
  }
  for (const item of block.items) {
    ensureHTMLNewline(state);
    writeHTML(state, "<li>");
    renderListItemChildrenToHTML(item, block.isTight, state);
    writeHTML(state, "</li>\n");
  }
  writeHTML(state, block.isOrdered ? "</ol>\n" : "</ul>\n");
}

function renderListItemChildrenToHTML(
  item: ListItemBlock,
  isTight: boolean,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends list item HTML into render state output buffer in place
  state: HTMLRenderState,
): void {
  let checkboxPending = item.taskChecked;
  for (const child of item.children) {
    if (isTight && child.type === "paragraph") {
      if (checkboxPending !== undefined) {
        writeTaskCheckboxHTML(checkboxPending, state);
        checkboxPending = undefined;
      }
      renderInlineTokensToHTML(parseInlines(child.content, state.references), state);
    } else if (!isTight && child.type === "paragraph" && checkboxPending !== undefined) {
      ensureHTMLNewline(state);
      writeHTML(state, "<p>");
      writeTaskCheckboxHTML(checkboxPending, state);
      checkboxPending = undefined;
      renderInlineTokensToHTML(parseInlines(child.content, state.references), state);
      writeHTML(state, "</p>\n");
    } else {
      renderBlockToHTML(child, state);
    }
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends task checkbox HTML into render state output buffer in place
function writeTaskCheckboxHTML(checked: boolean, state: HTMLRenderState): void {
  if (checked) {
    writeHTML(state, '<input disabled="" type="checkbox" checked=""/>\n');
  } else {
    writeHTML(state, '<input disabled="" type="checkbox"/>\n');
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends table HTML into render state output buffer in place
function renderTableToHTML(block: TableBlock, state: HTMLRenderState): void {
  state.output.push("<table><thead><tr>");
  for (let col = 0; col < block.headerCells.length; col++) {
    writeTableCellOpen("th", block.alignments[col] ?? "none", state);
    renderInlineTokensToHTML(parseInlines(block.headerCells[col] ?? "", state.references), state);
    state.output.push("</th>");
  }
  writeHTML(state, "</tr></thead><tbody>\n");
  for (const row of block.rows) {
    state.output.push("<tr>");
    for (let col = 0; col < row.length; col++) {
      writeTableCellOpen("td", block.alignments[col] ?? "none", state);
      renderInlineTokensToHTML(parseInlines(row[col] ?? "", state.references), state);
      state.output.push("</td>");
    }
    writeHTML(state, "</tr>\n");
  }
  writeHTML(state, "</tbody></table>\n");
}

function writeTableCellOpen(
  tag: "td" | "th",
  alignment: TableAlignment,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends table cell tag into render state output buffer in place
  state: HTMLRenderState,
): void {
  if (alignment === "none") {
    state.output.push(`<${tag}>`);
  } else {
    state.output.push(`<${tag} style="text-align: ${alignment}">`);
  }
}

function renderFootnoteDefinitionToHTML(
  block: FootnoteDefinitionBlock,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends footnote definition HTML and registers footnote number in place
  state: HTMLRenderState,
): void {
  ensureHTMLNewline(state);
  state.output.push('<div class="footnote-definition" id="');
  escapeHTMLAttribute(block.label, state.output);
  const number = getFootnoteNumber(state, block.label);
  writeHTML(state, `"><sup class="footnote-definition-label">${number}</sup>`);
  renderBlocksToHTML(block.children, state);
  writeHTML(state, "</div>\n");
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends rendered inline HTML into render state output buffer in place
function renderInlineTokensToHTML(tokens: readonly InlineToken[], state: HTMLRenderState): void {
  for (const token of tokens) {
    renderInlineTokenToHTML(token, state);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends rendered inline token HTML into render state output buffer in place
function renderInlineTokenToHTML(token: InlineToken, state: HTMLRenderState): void {
  switch (token.type) {
    case "text": {
      escapeHTMLBodyText(token.text, state.output);
      if (token.text.length > 0) {
        state.endNewline = token.text.charCodeAt(token.text.length - 1) === CODE_LF;
      }
      break;
    }
    case "code": {
      state.output.push("<code>");
      escapeHTMLBodyText(token.text, state.output);
      writeHTML(state, "</code>");
      break;
    }
    case "inlineHTML": {
      writeRawOrEscapedHTML(state, token.html);
      break;
    }
    case "break": {
      writeHTML(state, token.isHard ? "<br />\n" : "\n");
      break;
    }
    case "emphasis": {
      state.output.push(`<${token.tag}>`);
      renderInlineTokensToHTML(token.children, state);
      writeHTML(state, `</${token.tag}>`);
      break;
    }
    case "link": {
      renderLinkOrImageToHTML(token, state);
      break;
    }
    case "footnoteReference": {
      const number = getFootnoteNumber(state, token.label);
      state.output.push('<sup class="footnote-reference"><a href="#');
      escapeHTMLAttribute(token.label, state.output);
      writeHTML(state, `">${number}</a></sup>`);
      break;
    }
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends link or image HTML into render state output buffer in place
function renderLinkOrImageToHTML(token: LinkToken, state: HTMLRenderState): void {
  if (token.isImage) {
    state.output.push('<img src="');
    escapeHref(token.destination, state.output);
    state.output.push('" alt="');
    renderTokensAsAltAttribute(token.children, state);
    if (token.title.length > 0) {
      state.output.push('" title="');
      escapeHTMLAttribute(token.title, state.output);
    }
    writeHTML(state, '" />');
    return;
  }
  state.output.push(token.isEmail ? '<a href="mailto:' : '<a href="');
  escapeHref(token.destination, state.output);
  if (token.title.length > 0) {
    state.output.push('" title="');
    escapeHTMLAttribute(token.title, state.output);
  }
  state.output.push('">');
  renderInlineTokensToHTML(token.children, state);
  writeHTML(state, "</a>");
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends escaped alt attribute chunks into render state output buffer in place
function renderTokensAsAltAttribute(tokens: readonly InlineToken[], state: HTMLRenderState): void {
  for (const token of tokens) {
    switch (token.type) {
      case "text":
      case "code": {
        escapeHTMLAttribute(token.text, state.output);
        break;
      }
      case "inlineHTML": {
        escapeHTMLAttribute(token.html, state.output);
        break;
      }
      case "break": {
        state.output.push(" ");
        break;
      }
      case "emphasis":
      case "link": {
        renderTokensAsAltAttribute(token.children, state);
        break;
      }
      case "footnoteReference": {
        const number = getFootnoteNumber(state, token.label);
        state.output.push(`[${number}]`);
        break;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Plain-text renderer
// ---------------------------------------------------------------------------

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends plain text chunks and updates separator state in place
function appendPlainText(state: PlainTextRenderState, text: string): void {
  if (text.length === 0) {
    return;
  }
  if (state.pendingSeparator !== undefined && state.output.length > 0) {
    state.output.push(state.pendingSeparator);
    state.lastChar = state.pendingSeparator.at(-1) ?? "";
  }
  state.pendingSeparator = undefined;
  state.output.push(text);
  state.lastChar = text.at(-1) ?? "";
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends plain text for blocks into render state output buffer in place
function renderBlocksToPlainText(blocks: readonly BlockNode[], state: PlainTextRenderState): void {
  for (const block of blocks) {
    renderBlockToPlainText(block, state);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends plain text for block into render state output buffer in place
function renderBlockToPlainText(block: BlockNode, state: PlainTextRenderState): void {
  switch (block.type) {
    case "paragraph":
    case "heading": {
      renderInlineTokensToPlainText(parseInlines(block.content, state.references), state);
      state.pendingSeparator = "\n\n";
      break;
    }
    case "thematicBreak": {
      state.pendingSeparator = "\n\n";
      break;
    }
    case "codeBlock": {
      appendPlainText(state, block.content);
      state.pendingSeparator = "\n\n";
      break;
    }
    case "htmlBlock": {
      break;
    }
    case "blockQuote": {
      renderBlocksToPlainText(block.children, state);
      state.pendingSeparator = "\n\n";
      break;
    }
    case "list": {
      renderListToPlainText(block, state);
      state.pendingSeparator = "\n\n";
      break;
    }
    case "table": {
      renderTableToPlainText(block, state);
      state.pendingSeparator = "\n\n";
      break;
    }
    case "footnoteDefinition": {
      renderBlocksToPlainText(block.children, state);
      break;
    }
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends plain text for list into render state output buffer in place
function renderListToPlainText(block: ListBlock, state: PlainTextRenderState): void {
  for (const item of block.items) {
    for (const child of item.children) {
      if (block.isTight && child.type === "paragraph") {
        renderInlineTokensToPlainText(parseInlines(child.content, state.references), state);
      } else {
        renderBlockToPlainText(child, state);
      }
    }
    state.pendingSeparator ??= "\n";
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends plain text for table into render state output buffer in place
function renderTableToPlainText(block: TableBlock, state: PlainTextRenderState): void {
  for (const row of [block.headerCells, ...block.rows]) {
    for (const cell of row) {
      renderInlineTokensToPlainText(parseInlines(cell, state.references), state);
      state.pendingSeparator ??= " ";
    }
    state.pendingSeparator ??= "\n";
  }
}

function renderInlineTokensToPlainText(
  tokens: readonly InlineToken[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends plain text for inline tokens into render state output buffer in place
  state: PlainTextRenderState,
): void {
  for (const token of tokens) {
    switch (token.type) {
      case "text":
      case "code": {
        appendPlainText(state, token.text);
        break;
      }
      case "break": {
        if (token.isHard) {
          state.output.push("\n");
          state.lastChar = "\n";
        } else if (state.output.length > 0 && state.lastChar !== " " && state.lastChar !== "\n") {
          state.output.push(" ");
          state.lastChar = " ";
        }
        break;
      }
      case "emphasis":
      case "link": {
        renderInlineTokensToPlainText(token.children, state);
        break;
      }
      case "inlineHTML":
      case "footnoteReference": {
        break;
      }
    }
  }
}
