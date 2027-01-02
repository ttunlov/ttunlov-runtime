import type { ExtractedSymbol, ModuleSymbols } from "ttunlov:toolchain/symbols";

import type { TSDocLinkContext, TSDocLinkIndex } from "./tsdoc.ts";
import {
  firstParagraphSummary,
  groupMembersByKind,
  groupModulesBySection,
  groupSymbolsByKind,
  moduleOutputRelativePath,
  stripRedundantModulePrefix,
  symbolAnchors,
  symbolKindSingularLabel,
} from "./grouping.ts";
import { createTSDocLinkContext, createTSDocLinkIndex, resolveTSDocInlineTags } from "./tsdoc.ts";

export function renderIndexMarkdown(
  modules: readonly ModuleSymbols[],
  linkIndex?: TSDocLinkIndex,
): string {
  const lines: string[] = ["# API Reference", ""];
  if (modules.length === 0) {
    lines.push("No exported symbols were found.", "");
    return lines.join("\n");
  }

  const resolvedIndex = linkIndex ?? createTSDocLinkIndex(modules, "md");
  const indexContext = createTSDocLinkContext(resolvedIndex);

  for (const section of groupModulesBySection(modules)) {
    lines.push(`## ${section.title}`, "");
    for (const moduleDoc of section.modules) {
      const href = moduleOutputRelativePath(moduleDoc.path, "md");
      const supportsSuffix =
        moduleDoc.supports !== undefined && moduleDoc.supports.length > 0
          ? ` (${moduleDoc.supports.join(", ")})`
          : "";
      const summary = resolveTSDocInlineTags(
        firstParagraphSummary(moduleDoc.path, moduleDoc.summary),
        indexContext,
      );
      const summarySuffix = summary.length > 0 ? ` — ${summary.replaceAll("\n", " ")}` : "";
      lines.push(`- [\`${moduleDoc.path}\`](./${href})${supportsSuffix}${summarySuffix}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function renderExampleMarkdownLines(
  examples: readonly string[],
  headingPrefix: string,
  linkContext: TSDocLinkContext,
): readonly string[] {
  const lines: string[] = [
    examples.length > 1 ? `${headingPrefix} Examples` : `${headingPrefix} Example`,
    "",
  ];
  for (const example of examples) {
    const trimmed = example.trim();
    if (trimmed.startsWith("```")) {
      lines.push(resolveTSDocInlineTags(trimmed, linkContext), "");
    } else {
      lines.push("```ts", trimmed, "```", "");
    }
  }
  return lines;
}

function renderMemberMarkdownLine(
  member: NonNullable<ExtractedSymbol["members"]>[number],
  linkContext: TSDocLinkContext,
): string {
  const parts: string[] = [];
  if (member.isBindable === true) {
    parts.push("_bindable_");
  }
  if (member.deprecated !== undefined) {
    const note =
      member.deprecated.length > 0
        ? `: ${resolveTSDocInlineTags(member.deprecated, linkContext)}`
        : "";
    parts.push(`_Deprecated${note}_`);
  }
  if (member.docs.summary !== undefined && member.docs.summary.length > 0) {
    parts.push(resolveTSDocInlineTags(member.docs.summary, linkContext).replaceAll("\n", " "));
  }
  if (member.docs.defaultValue !== undefined && member.docs.defaultValue.length > 0) {
    parts.push(
      `Default: ${resolveTSDocInlineTags(member.docs.defaultValue, linkContext).replaceAll("\n", " ")}`,
    );
  }
  if (member.docs.returns !== undefined && member.docs.returns.length > 0) {
    parts.push(
      `Returns: ${resolveTSDocInlineTags(member.docs.returns, linkContext).replaceAll("\n", " ")}`,
    );
  }
  if (member.docs.throws !== undefined && member.docs.throws.length > 0) {
    const throwsText = member.docs.throws
      .map((entry) => resolveTSDocInlineTags(entry, linkContext).replaceAll("\n", " "))
      .join("; ");
    parts.push(`Throws: ${throwsText}`);
  }
  const memberDetail = parts.length > 0 ? ` — ${parts.join(" · ")}` : "";
  return `- \`${member.signature}\`${memberDetail}`;
}

function renderSymbolMarkdownLines(
  symbol: ExtractedSymbol,
  linkContext: TSDocLinkContext,
): readonly string[] {
  const lines: string[] = [`### \`${symbol.name}\``, ""];
  const badges = [
    symbolKindSingularLabel(symbol.kind),
    ...(symbol.isDefaultExport === true ? ["default"] : []),
    ...(symbol.isAsync === true ? ["async"] : []),
    ...(symbol.isAbstract === true ? ["abstract"] : []),
    ...(symbol.docs.releaseStage !== undefined && symbol.docs.releaseStage !== "public"
      ? [symbol.docs.releaseStage]
      : []),
    ...(symbol.docs.since === undefined ? [] : [`since ${symbol.docs.since}`]),
    ...(symbol.docs.supports ?? []),
  ];
  lines.push(
    `_${symbol.source.file}:${symbol.source.line}_ · ${badges.map((badge) => `\`${badge}\``).join(" ")}`,
    "",
  );
  if (symbol.deprecated !== undefined) {
    const note =
      symbol.deprecated.length > 0
        ? `: ${resolveTSDocInlineTags(symbol.deprecated, linkContext)}`
        : "";
    lines.push(`> **Deprecated**${note}`, "");
  }
  if (symbol.signature.length > 0) {
    lines.push("```ts", symbol.signature, "```", "");
  }
  if (symbol.docs.summary !== undefined && symbol.docs.summary.length > 0) {
    lines.push(resolveTSDocInlineTags(symbol.docs.summary, linkContext), "");
  }
  if (symbol.docs.remarks !== undefined && symbol.docs.remarks.length > 0) {
    lines.push("#### Remarks", "", resolveTSDocInlineTags(symbol.docs.remarks, linkContext), "");
  }
  if (symbol.docs.defaultValue !== undefined && symbol.docs.defaultValue.length > 0) {
    lines.push(
      "#### Default",
      "",
      resolveTSDocInlineTags(symbol.docs.defaultValue, linkContext),
      "",
    );
  }
  if (symbol.docs.typeParams !== undefined && symbol.docs.typeParams.length > 0) {
    lines.push("#### Type Parameters", "", "| Type Parameter | Description |", "| --- | --- |");
    for (const typeParameter of symbol.docs.typeParams) {
      const description = resolveTSDocInlineTags(typeParameter.description, linkContext)
        .replaceAll("\n", " ")
        .replaceAll("|", "\\|");
      lines.push(`| \`${typeParameter.name}\` | ${description} |`);
    }
    lines.push("");
  }
  if (symbol.parameters !== undefined && symbol.parameters.length > 0) {
    lines.push("#### Parameters", "", "| Parameter | Type | Description |", "| --- | --- | --- |");
    for (const parameter of symbol.parameters) {
      const name = `${parameter.isRest === true ? "..." : ""}${parameter.name}${parameter.isOptional === true ? "?" : ""}`;
      const typeText = (parameter.typeAnnotation ?? "unknown").replaceAll("|", "\\|");
      const description = resolveTSDocInlineTags(parameter.description ?? "", linkContext)
        .replaceAll("\n", " ")
        .replaceAll("|", "\\|");
      lines.push(`| \`${name}\` | \`${typeText}\` | ${description} |`);
    }
    lines.push("");
  }
  if (symbol.docs.returns !== undefined && symbol.docs.returns.length > 0) {
    lines.push("#### Returns", "", resolveTSDocInlineTags(symbol.docs.returns, linkContext), "");
  }
  if (symbol.docs.throws !== undefined && symbol.docs.throws.length > 0) {
    lines.push("#### Throws", "");
    for (const note of symbol.docs.throws) {
      lines.push(`- ${resolveTSDocInlineTags(note, linkContext)}`);
    }
    lines.push("");
  }
  if (symbol.members !== undefined && symbol.members.length > 0) {
    lines.push("#### Members", "");
    for (const memberGroup of groupMembersByKind(symbol.members)) {
      lines.push(`##### ${memberGroup.heading}`, "");
      for (const member of memberGroup.members) {
        lines.push(renderMemberMarkdownLine(member, linkContext));
      }
      lines.push("");
    }
  }
  if (symbol.docs.examples !== undefined && symbol.docs.examples.length > 0) {
    lines.push(...renderExampleMarkdownLines(symbol.docs.examples, "####", linkContext));
  }
  if (symbol.docs.see !== undefined && symbol.docs.see.length > 0) {
    lines.push("#### See Also", "");
    for (const reference of symbol.docs.see) {
      lines.push(`- ${resolveTSDocInlineTags(reference, linkContext)}`);
    }
    lines.push("");
  }
  return lines;
}

export function renderModuleMarkdown(moduleDoc: ModuleSymbols, linkIndex?: TSDocLinkIndex): string {
  const resolvedIndex = linkIndex ?? createTSDocLinkIndex([moduleDoc], "md");
  const linkContext = createTSDocLinkContext(resolvedIndex, moduleDoc.path);
  const lines: string[] = [`# \`${moduleDoc.path}\``, ""];

  const headerMetadata: string[] = [];
  if (moduleDoc.releaseStage !== undefined && moduleDoc.releaseStage !== "public") {
    headerMetadata.push(`**Stage:** \`${moduleDoc.releaseStage}\``);
  }
  if (moduleDoc.since !== undefined) {
    headerMetadata.push(`**Since:** \`${moduleDoc.since}\``);
  }
  if (moduleDoc.supports !== undefined && moduleDoc.supports.length > 0) {
    headerMetadata.push(
      `**Supports:** ${moduleDoc.supports.map((platform) => `\`${platform}\``).join(" · ")}`,
    );
  }
  if (headerMetadata.length > 0) {
    lines.push(headerMetadata.join(" · "), "");
  }
  if (moduleDoc.deprecated !== undefined) {
    const note =
      moduleDoc.deprecated.length > 0
        ? `: ${resolveTSDocInlineTags(moduleDoc.deprecated, linkContext)}`
        : "";
    lines.push(`> **Deprecated**${note}`, "");
  }
  if (moduleDoc.summary !== undefined && moduleDoc.summary.length > 0) {
    lines.push(
      resolveTSDocInlineTags(
        stripRedundantModulePrefix(moduleDoc.path, moduleDoc.summary),
        linkContext,
      ),
      "",
    );
  }
  if (moduleDoc.remarks !== undefined && moduleDoc.remarks.length > 0) {
    lines.push("## Remarks", "", resolveTSDocInlineTags(moduleDoc.remarks, linkContext), "");
  }
  if (moduleDoc.examples !== undefined && moduleDoc.examples.length > 0) {
    lines.push(...renderExampleMarkdownLines(moduleDoc.examples, "##", linkContext));
  }
  if (moduleDoc.see !== undefined && moduleDoc.see.length > 0) {
    lines.push("## See Also", "");
    for (const reference of moduleDoc.see) {
      lines.push(`- ${resolveTSDocInlineTags(reference, linkContext)}`);
    }
    lines.push("");
  }

  const anchors = symbolAnchors(moduleDoc.symbols);
  const grouped = groupSymbolsByKind(moduleDoc.symbols, anchors);
  if (grouped.length === 0) {
    lines.push("_No exported symbols._", "");
    return lines.join("\n");
  }

  lines.push("## Table of Contents", "");
  for (const group of grouped) {
    lines.push(`- [${group.heading}](#${group.anchor})`);
    for (const item of group.symbols) {
      lines.push(`  - [\`${item.symbol.name}\`](#${item.anchor})`);
    }
  }
  lines.push("");

  for (const group of grouped) {
    lines.push(`## ${group.heading}`, "");
    for (const { symbol } of group.symbols) {
      lines.push(...renderSymbolMarkdownLines(symbol, linkContext));
    }
  }

  return lines.join("\n");
}
