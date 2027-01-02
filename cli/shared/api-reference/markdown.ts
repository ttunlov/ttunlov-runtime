import type { ExtractedSymbol, ModuleSymbols } from "ttunlov:toolchain/symbols";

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

export function renderIndexMarkdown(modules: readonly ModuleSymbols[]): string {
  const lines: string[] = ["# API Reference", ""];
  if (modules.length === 0) {
    lines.push("No exported symbols were found.", "");
    return lines.join("\n");
  }

  for (const section of groupModulesBySection(modules)) {
    lines.push(`## ${section.title}`, "");
    for (const moduleDoc of section.modules) {
      const href = moduleOutputRelativePath(moduleDoc.path, "md");
      const supportsSuffix =
        moduleDoc.supports !== undefined && moduleDoc.supports.length > 0
          ? ` (${moduleDoc.supports.join(", ")})`
          : "";
      const summary = firstParagraphSummary(moduleDoc.path, moduleDoc.summary);
      const summarySuffix = summary.length > 0 ? ` — ${summary.replaceAll("\n", " ")}` : "";
      lines.push(`- [\`${moduleDoc.path}\`](./${href})${supportsSuffix}${summarySuffix}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

function renderSymbolMarkdownLines(symbol: ExtractedSymbol): readonly string[] {
  const lines: string[] = [`### \`${symbol.name}\``, ""];
  const badges = [
    symbolKindSingularLabel(symbol.kind),
    ...(symbol.isDefaultExport === true ? ["default"] : []),
    ...(symbol.isAsync === true ? ["async"] : []),
    ...(symbol.isAbstract === true ? ["abstract"] : []),
    ...(symbol.docs.supports ?? []),
  ];
  lines.push(
    `_${symbol.source.file}:${symbol.source.line}_ · ${badges.map((badge) => `\`${badge}\``).join(" ")}`,
    "",
  );
  if (symbol.deprecated !== undefined) {
    const note = symbol.deprecated.length > 0 ? `: ${symbol.deprecated}` : "";
    lines.push(`> **Deprecated**${note}`, "");
  }
  if (symbol.signature.length > 0) {
    lines.push("```ts", symbol.signature, "```", "");
  }
  if (symbol.docs.summary !== undefined && symbol.docs.summary.length > 0) {
    lines.push(symbol.docs.summary, "");
  }
  if (symbol.parameters !== undefined && symbol.parameters.length > 0) {
    lines.push("#### Parameters", "", "| Parameter | Type | Description |", "| --- | --- | --- |");
    for (const parameter of symbol.parameters) {
      const name = `${parameter.isRest === true ? "..." : ""}${parameter.name}${parameter.isOptional === true ? "?" : ""}`;
      const typeText = (parameter.typeAnnotation ?? "unknown").replaceAll("|", "\\|");
      const description = (parameter.description ?? "")
        .replaceAll("\n", " ")
        .replaceAll("|", "\\|");
      lines.push(`| \`${name}\` | \`${typeText}\` | ${description} |`);
    }
    lines.push("");
  }
  if (symbol.docs.returns !== undefined && symbol.docs.returns.length > 0) {
    lines.push("#### Returns", "", symbol.docs.returns, "");
  }
  if (symbol.docs.throws !== undefined && symbol.docs.throws.length > 0) {
    lines.push("#### Throws", "");
    for (const note of symbol.docs.throws) {
      lines.push(`- ${note}`);
    }
    lines.push("");
  }
  if (symbol.members !== undefined && symbol.members.length > 0) {
    lines.push("#### Members", "");
    for (const memberGroup of groupMembersByKind(symbol.members)) {
      lines.push(`##### ${memberGroup.heading}`, "");
      for (const member of memberGroup.members) {
        const memberSummary =
          member.docs.summary !== undefined && member.docs.summary.length > 0
            ? ` — ${member.docs.summary.replaceAll("\n", " ")}`
            : "";
        lines.push(`- \`${member.signature}\`${memberSummary}`);
      }
      lines.push("");
    }
  }
  if (symbol.docs.examples !== undefined && symbol.docs.examples.length > 0) {
    lines.push(symbol.docs.examples.length > 1 ? "#### Examples" : "#### Example", "");
    for (const example of symbol.docs.examples) {
      const trimmed = example.trim();
      if (trimmed.startsWith("```")) {
        lines.push(trimmed, "");
      } else {
        lines.push("```ts", trimmed, "```", "");
      }
    }
  }
  if (symbol.docs.see !== undefined && symbol.docs.see.length > 0) {
    lines.push("#### See Also", "");
    for (const reference of symbol.docs.see) {
      lines.push(`- ${reference}`);
    }
    lines.push("");
  }
  return lines;
}

export function renderModuleMarkdown(moduleDoc: ModuleSymbols): string {
  const lines: string[] = [`# \`${moduleDoc.path}\``, ""];
  if (moduleDoc.supports !== undefined && moduleDoc.supports.length > 0) {
    lines.push(
      `**Supports:** ${moduleDoc.supports.map((platform) => `\`${platform}\``).join(" · ")}`,
      "",
    );
  }
  if (moduleDoc.summary !== undefined && moduleDoc.summary.length > 0) {
    lines.push(stripRedundantModulePrefix(moduleDoc.path, moduleDoc.summary), "");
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
      lines.push(...renderSymbolMarkdownLines(symbol));
    }
  }

  return lines.join("\n");
}
