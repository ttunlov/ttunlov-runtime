import type { OptionLoader, OptionLoaderContext } from "ttunlov:cli/types";
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
import { exists, readText, realPath, stat } from "ttunlov:io/filesystem";
import { basename, dirname, isAbsolute, join } from "ttunlov:platform/path";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { parse as parseTOML } from "ttunlov:serialize/toml";
import { isPlainRecord } from "ttunlov:shared/values";
import { TARGET_ARCHITECTURES, TARGET_PLATFORMS } from "ttunlov:toolchain/targeting";

export interface ProjectManifest {
  readonly applicationName: string;
  readonly projectID: string;
  readonly projectRoot: string;
  readonly version?: string;
}

type CommandFieldDescriptor =
  | {
      readonly kind: "boolean" | "path" | "positiveInteger" | "string" | "stringArray";
      readonly optionName: string;
    }
  | {
      readonly allowedValues: ReadonlySet<string>;
      readonly kind: "choice";
      readonly optionName: string;
    };

interface CommandSectionSchema {
  readonly fields: Readonly<Record<string, CommandFieldDescriptor>>;
  readonly hasCacheOptions?: boolean;
  readonly sectionName: string;
  readonly validate?: (values: Readonly<Record<string, unknown>>) => void;
}

const VALID_PROJECT_ID_SEGMENT = /^[a-z][a-z0-9_-]*$/u;

const ALLOWED_TOP_LEVEL_SECTIONS: ReadonlySet<string> = new Set([
  "project",
  "jsx",
  "api_reference",
  "bundle",
  "check",
  "compile",
  "format",
  "run",
  "symbolicate",
  "test",
]);

const API_REFERENCE_FORMATS: ReadonlySet<string> = new Set(["html", "markdown", "json"]);

const VALID_TARGET_PLATFORMS: ReadonlySet<string> = new Set<string>(
  Object.values(TARGET_PLATFORMS),
);

const VALID_TARGET_ARCHITECTURES: ReadonlySet<string> = new Set<string>(
  Object.values(TARGET_ARCHITECTURES),
);

const COMMAND_SECTION_SCHEMAS: Readonly<Record<string, CommandSectionSchema>> = {
  "api-reference": {
    sectionName: "api_reference",
    fields: {
      output_format: {
        kind: "choice",
        optionName: "outputFormat",
        allowedValues: API_REFERENCE_FORMATS,
      },
      output_directory: { kind: "path", optionName: "outputDirectory" },
      output_file: { kind: "path", optionName: "outputFile" },
    },
    validate(values) {
      const outputFormat =
        typeof values["outputFormat"] === "string" ? values["outputFormat"] : undefined;
      const outputDirectory =
        typeof values["outputDirectory"] === "string" ? values["outputDirectory"] : undefined;
      const outputFile =
        typeof values["outputFile"] === "string" ? values["outputFile"] : undefined;
      if (outputDirectory !== undefined && outputFile !== undefined) {
        throw new Error(
          "ttunlov.toml: 'api_reference.output_directory' and 'api_reference.output_file' cannot both be set",
        );
      }
      if (outputFormat === "json" && outputDirectory !== undefined) {
        throw new Error(
          "ttunlov.toml: 'api_reference.output_directory' cannot be used when 'api_reference.output_format' is 'json'",
        );
      }
      if (outputFormat !== undefined && outputFormat !== "json" && outputFile !== undefined) {
        throw new Error(
          `ttunlov.toml: 'api_reference.output_file' cannot be used when 'api_reference.output_format' is '${outputFormat}'`,
        );
      }
    },
  },
  bundle: {
    sectionName: "bundle",
    fields: {
      output_file: { kind: "path", optionName: "outputFile" },
      output_declarations: { kind: "boolean", optionName: "outputDeclarations" },
    },
  },
  check: {
    sectionName: "check",
    fields: {
      exclude: { kind: "stringArray", optionName: "exclude" },
    },
  },
  compile: {
    sectionName: "compile",
    hasCacheOptions: true,
    fields: {
      output: { kind: "path", optionName: "output" },
      embed_directory: { kind: "path", optionName: "embedDirectory" },
      embed_as_sidecar: { kind: "boolean", optionName: "embedAsSidecar" },
      release: { kind: "boolean", optionName: "release" },
      target_platform: {
        kind: "choice",
        optionName: "targetPlatform",
        allowedValues: VALID_TARGET_PLATFORMS,
      },
      target_architecture: {
        kind: "choice",
        optionName: "targetArchitecture",
        allowedValues: VALID_TARGET_ARCHITECTURES,
      },
    },
  },
  format: {
    sectionName: "format",
    fields: {
      exclude: { kind: "stringArray", optionName: "exclude" },
      write: { kind: "boolean", optionName: "write" },
    },
  },
  run: {
    sectionName: "run",
    hasCacheOptions: true,
    fields: {
      embed_directory: { kind: "path", optionName: "embedDirectory" },
      hot_reload: { kind: "boolean", optionName: "hotReload" },
    },
  },
  symbolicate: {
    sectionName: "symbolicate",
    fields: {
      map: { kind: "path", optionName: "map" },
    },
  },
  test: {
    sectionName: "test",
    hasCacheOptions: true,
    fields: {
      concurrency: { kind: "positiveInteger", optionName: "concurrency" },
      exclude: { kind: "stringArray", optionName: "exclude" },
      filter: { kind: "string", optionName: "filter" },
      shards: { kind: "positiveInteger", optionName: "shards" },
      verbose: { kind: "boolean", optionName: "verbose" },
    },
  },
};

function sanitizeProjectSegment(rawName: string): string {
  const cleaned = rawName.toLowerCase().replaceAll(/[^a-z0-9_-]+/gu, "");
  if (cleaned.length === 0) {
    return "app";
  }
  return /^[a-z]/u.test(cleaned) ? cleaned : `a${cleaned}`;
}

function validateProjectIdentifier(identifier: string): void {
  const segments = identifier.split(".");
  if (segments.length < 2 || segments.some((segment) => !VALID_PROJECT_ID_SEGMENT.test(segment))) {
    throw new Error(`ttunlov.toml: invalid project id '${identifier}'`);
  }
}

function findProjectRoot(startDirectory: string): Promise<string> {
  async function searchUpward(currentDirectory: string): Promise<string> {
    const [hasManifest, hasImportMap] = await Promise.all([
      exists(join(currentDirectory, "ttunlov.toml")),
      exists(join(currentDirectory, "importmap.json")),
    ]);
    if (hasManifest || hasImportMap) {
      return currentDirectory;
    }
    const parentDirectory = dirname(currentDirectory);
    if (parentDirectory === currentDirectory) {
      return startDirectory;
    }
    return searchUpward(parentDirectory);
  }
  return searchUpward(startDirectory);
}

function readTableSection(
  root: Readonly<Record<string, unknown>>,
  sectionName: string,
  allowedKeys: readonly string[],
): Readonly<Record<string, unknown>> | undefined {
  const rawSection = root[sectionName];
  if (rawSection === undefined) {
    return undefined;
  }
  if (!isPlainRecord(rawSection)) {
    throw new Error(`ttunlov.toml: [${sectionName}] must be a table`);
  }
  const allowedSet = new Set(allowedKeys);
  for (const key of Object.keys(rawSection)) {
    if (!allowedSet.has(key)) {
      throw new Error(`ttunlov.toml: unknown key '${sectionName}.${key}'`);
    }
  }
  return rawSection;
}

function readOptionalString(
  section: Readonly<Record<string, unknown>> | undefined,
  sectionName: string,
  key: string,
): string | undefined {
  const raw = section?.[key];
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== "string") {
    throw new TypeError(`ttunlov.toml: '${sectionName}.${key}' must be a string`);
  }
  return raw;
}

function readOptionalPath(
  section: Readonly<Record<string, unknown>> | undefined,
  sectionName: string,
  key: string,
  projectRoot: string,
): string | undefined {
  const raw = readOptionalString(section, sectionName, key);
  if (raw === undefined) {
    return undefined;
  }
  return isAbsolute(raw) ? raw : join(projectRoot, raw);
}

function readOptionalBoolean(
  section: Readonly<Record<string, unknown>> | undefined,
  sectionName: string,
  key: string,
): boolean | undefined {
  const raw = section?.[key];
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== "boolean") {
    throw new TypeError(`ttunlov.toml: '${sectionName}.${key}' must be a boolean`);
  }
  return raw;
}

function readOptionalChoice(
  section: Readonly<Record<string, unknown>> | undefined,
  sectionName: string,
  key: string,
  allowedValues: ReadonlySet<string>,
): string | undefined {
  const raw = readOptionalString(section, sectionName, key);
  if (raw === undefined) {
    return undefined;
  }
  if (!allowedValues.has(raw)) {
    const allowedList = Array.from(allowedValues).join(", ");
    throw new Error(
      `ttunlov.toml: invalid '${sectionName}.${key}' value '${raw}' (expected one of: ${allowedList})`,
    );
  }
  return raw;
}

function readOptionalPositiveInteger(
  section: Readonly<Record<string, unknown>> | undefined,
  sectionName: string,
  key: string,
): number | undefined {
  const raw = section?.[key];
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    throw new Error(`ttunlov.toml: '${sectionName}.${key}' must be a positive integer`);
  }
  return raw;
}

function readOptionalStringArray(
  section: Readonly<Record<string, unknown>> | undefined,
  sectionName: string,
  key: string,
): readonly string[] | undefined {
  const raw = section?.[key];
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    throw new TypeError(`ttunlov.toml: '${sectionName}.${key}' must be an array of strings`);
  }
  const values: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string" || entry.length === 0) {
      throw new TypeError(
        `ttunlov.toml: '${sectionName}.${key}' entries must be non-empty strings`,
      );
    }
    values.push(entry);
  }
  return values;
}

function readCacheSection(
  section: Readonly<Record<string, unknown>> | undefined,
  sectionName: string,
): Readonly<Record<string, unknown>> {
  const noCache = readOptionalBoolean(section, sectionName, "no_cache");
  const rebuildCache = readOptionalBoolean(section, sectionName, "rebuild_cache");
  if (noCache === true && rebuildCache === true) {
    throw new Error(
      `ttunlov.toml: '${sectionName}.no_cache' and '${sectionName}.rebuild_cache' cannot both be true`,
    );
  }
  return {
    ...(noCache === undefined ? {} : { noCache }),
    ...(rebuildCache === undefined ? {} : { rebuildCache }),
  };
}

function readDescriptorValue(
  section: Readonly<Record<string, unknown>>,
  sectionName: string,
  key: string,
  descriptor: CommandFieldDescriptor,
  projectRoot: string,
): unknown {
  switch (descriptor.kind) {
    case "string":
      return readOptionalString(section, sectionName, key);
    case "path":
      return readOptionalPath(section, sectionName, key, projectRoot);
    case "boolean":
      return readOptionalBoolean(section, sectionName, key);
    case "positiveInteger":
      return readOptionalPositiveInteger(section, sectionName, key);
    case "stringArray":
      return readOptionalStringArray(section, sectionName, key);
    case "choice":
      return readOptionalChoice(section, sectionName, key, descriptor.allowedValues);
    default: {
      const exhaustiveCheck: never = descriptor;
      return exhaustiveCheck;
    }
  }
}

function parseCommandSection(
  root: Readonly<Record<string, unknown>>,
  schema: CommandSectionSchema,
  projectRoot: string,
): Readonly<Record<string, unknown>> {
  const allowedKeys = [
    ...Object.keys(schema.fields),
    ...(schema.hasCacheOptions === true ? ["no_cache", "rebuild_cache"] : []),
  ];
  const section = readTableSection(root, schema.sectionName, allowedKeys);
  if (section === undefined) {
    return {};
  }

  const parsedValues: Record<string, unknown> = {};
  for (const [key, descriptor] of Object.entries(schema.fields)) {
    const value = readDescriptorValue(section, schema.sectionName, key, descriptor, projectRoot);
    if (value !== undefined) {
      parsedValues[descriptor.optionName] = value;
    }
  }
  if (schema.hasCacheOptions === true) {
    Object.assign(parsedValues, readCacheSection(section, schema.sectionName));
  }
  schema.validate?.(parsedValues);
  return parsedValues;
}

interface ParsedManifestFile {
  readonly commands: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly projectID?: string;
  readonly version?: string;
}

async function parseManifestFile(projectRoot: string): Promise<ParsedManifestFile> {
  const manifestPath = join(projectRoot, "ttunlov.toml");
  if (!(await exists(manifestPath))) {
    return { commands: {} };
  }

  const rawTOML = await readText(manifestPath);
  const parsed = parseTOML(rawTOML);
  if (!isPlainRecord(parsed)) {
    throw new Error("ttunlov.toml: root document must be a table");
  }

  for (const topLevelKey of Object.keys(parsed)) {
    if (!ALLOWED_TOP_LEVEL_SECTIONS.has(topLevelKey)) {
      throw new Error(`ttunlov.toml: unknown key '${topLevelKey}'`);
    }
  }

  let projectID: string | undefined;
  let version: string | undefined;
  const projectSection = readTableSection(parsed, "project", ["identifier", "version"]);
  if (projectSection !== undefined) {
    const rawIdentifier = projectSection["identifier"];
    if (rawIdentifier !== undefined) {
      if (typeof rawIdentifier !== "string") {
        throw new TypeError("ttunlov.toml: invalid project id (must be a string)");
      }
      const trimmedIdentifier = rawIdentifier.trim();
      validateProjectIdentifier(trimmedIdentifier);
      projectID = trimmedIdentifier;
    }
    const rawVersion = readOptionalString(projectSection, "project", "version");
    if (rawVersion !== undefined) {
      const trimmedVersion = rawVersion.trim();
      if (trimmedVersion.length === 0) {
        throw new Error("ttunlov.toml: 'project.version' must not be empty");
      }
      version = trimmedVersion;
    }
  }

  const jsxSection = readTableSection(parsed, "jsx", ["import_source", "factory", "fragment"]);
  if (jsxSection !== undefined) {
    const importSource = readOptionalString(jsxSection, "jsx", "import_source")?.trim();
    const factory = readOptionalString(jsxSection, "jsx", "factory")?.trim();
    const fragment = readOptionalString(jsxSection, "jsx", "fragment")?.trim();
    if (importSource === "") {
      throw new Error("ttunlov.toml: 'jsx.import_source' must not be empty");
    }
    if (factory === "") {
      throw new Error("ttunlov.toml: 'jsx.factory' must not be empty");
    }
    if (fragment === "") {
      throw new Error("ttunlov.toml: 'jsx.fragment' must not be empty");
    }
    if (importSource !== undefined && (factory !== undefined || fragment !== undefined)) {
      throw new Error(
        "ttunlov.toml: 'jsx.import_source' cannot be combined with 'jsx.factory' or 'jsx.fragment'",
      );
    }
    if (fragment !== undefined && factory === undefined) {
      throw new Error("ttunlov.toml: 'jsx.fragment' requires 'jsx.factory'");
    }
  }

  const commands: Record<string, Readonly<Record<string, unknown>>> = {};
  for (const [subcommand, schema] of Object.entries(COMMAND_SECTION_SCHEMAS)) {
    commands[subcommand] = parseCommandSection(parsed, schema, projectRoot);
  }

  return {
    ...(projectID === undefined ? {} : { projectID }),
    ...(version === undefined ? {} : { version }),
    commands,
  };
}

async function resolveStartDirectory(context: OptionLoaderContext): Promise<string> {
  const entryPoint = context.arguments["entryPoint"];
  if (typeof entryPoint === "string" && (await exists(entryPoint))) {
    return dirname(await realPath(entryPoint));
  }

  const paths = context.arguments["paths"];
  if (Array.isArray(paths) && paths.length > 0 && typeof paths[0] === "string") {
    const firstPath = paths[0];
    if (await exists(firstPath)) {
      const canonicalPath = await realPath(firstPath);
      const entryStat = await stat(canonicalPath);
      return entryStat.kind === "directory" ? canonicalPath : dirname(canonicalPath);
    }
  }

  return getWorkingDirectory();
}

export function createProjectTOMLOptionLoader(): OptionLoader {
  return async (
    context: OptionLoaderContext,
  ): Promise<Readonly<Record<string, unknown>> | undefined> => {
    const subcommand = context.commandPath[1];
    if (subcommand === undefined) {
      return undefined;
    }

    const startDirectory = await resolveStartDirectory(context);
    const projectRoot = await findProjectRoot(startDirectory);
    const parsed = await parseManifestFile(projectRoot);
    return subcommand in COMMAND_SECTION_SCHEMAS ? (parsed.commands[subcommand] ?? {}) : undefined;
  };
}

export async function resolveProjectManifest(canonicalEntryPath: string): Promise<ProjectManifest> {
  const projectRoot = await findProjectRoot(dirname(canonicalEntryPath));
  const parsed = await parseManifestFile(projectRoot);
  const directoryName = basename(projectRoot);
  const sanitizedBase = sanitizeProjectSegment(directoryName);

  if (parsed.projectID !== undefined) {
    return {
      projectRoot,
      projectID: parsed.projectID,
      applicationName: sanitizedBase,
      ...(parsed.version === undefined ? {} : { version: parsed.version }),
    };
  }

  const hashPrefix = digestSync(DIGEST_ALGORITHMS.sha256, projectRoot).toHex().slice(0, 8);
  return {
    projectRoot,
    projectID: `ttunlov.${sanitizedBase}.h${hashPrefix}`,
    applicationName: sanitizedBase,
    ...(parsed.version === undefined ? {} : { version: parsed.version }),
  };
}
