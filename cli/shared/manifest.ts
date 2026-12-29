import type { OptionLoader, OptionLoaderContext } from "ttunlov:cli/types";
import { exists, readText, realPath, stat } from "ttunlov:io/filesystem";
import { basename, dirname, isAbsolute, join } from "ttunlov:platform/path";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { parse as parseTOML } from "ttunlov:serialize/toml";

import type { TargetArchitecture, TargetPlatform } from "./targets.ts";
import { sha256Hex } from "./native-build.ts";
import { TARGET_ARCHITECTURES, TARGET_PLATFORMS } from "./targets.ts";

export type ApiReferenceOutputFormat = "html" | "markdown" | "json";

export interface CacheCommandConfiguration {
  readonly noCache?: boolean;
  readonly rebuildCache?: boolean;
}

export interface ApiReferenceCommandConfiguration {
  readonly outputDirectory?: string;
  readonly outputFile?: string;
  readonly outputFormat?: ApiReferenceOutputFormat;
}

export interface BundleCommandConfiguration {
  readonly outputDeclarations?: boolean;
  readonly outputFile?: string;
}

export interface CompileCommandConfiguration extends CacheCommandConfiguration {
  readonly embedDirectory?: string;
  readonly output?: string;
  readonly release?: boolean;
  readonly targetArchitecture?: TargetArchitecture;
  readonly targetPlatform?: TargetPlatform;
}

export interface FormatCommandConfiguration {
  readonly write?: boolean;
}

export interface RunCommandConfiguration extends CacheCommandConfiguration {
  readonly embedDirectory?: string;
  readonly hotReload?: boolean;
}

export interface SymbolicateCommandConfiguration {
  readonly map?: string;
}

export interface TestCommandConfiguration extends CacheCommandConfiguration {
  readonly concurrency?: number;
  readonly filter?: string;
  readonly verbose?: boolean;
}

export interface ProjectCommandConfigurations {
  readonly apiReference: ApiReferenceCommandConfiguration;
  readonly bundle: BundleCommandConfiguration;
  readonly compile: CompileCommandConfiguration;
  readonly format: FormatCommandConfiguration;
  readonly run: RunCommandConfiguration;
  readonly symbolicate: SymbolicateCommandConfiguration;
  readonly test: TestCommandConfiguration;
}

export interface ProjectManifest {
  readonly applicationName: string;
  readonly projectID: string;
  readonly projectRoot: string;
  readonly version?: string;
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
  "lint",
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

const EMPTY_COMMAND_CONFIGURATIONS: ProjectCommandConfigurations = {
  apiReference: {},
  bundle: {},
  compile: {},
  format: {},
  run: {},
  symbolicate: {},
  test: {},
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

async function sha256HexPrefix(input: string, hexLength: number): Promise<string> {
  return (await sha256Hex(input)).slice(0, hexLength);
}

async function findProjectRoot(startDirectory: string): Promise<string> {
  let current = startDirectory;
  for (;;) {
    if (
      (await exists(join(current, "ttunlov.toml"))) ||
      (await exists(join(current, "importmap.json")))
    ) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return startDirectory;
    }
    current = parent;
  }
}

function readTableSection(
  root: Record<string, unknown>,
  sectionName: string,
  allowedKeys: readonly string[],
): Record<string, unknown> | undefined {
  const rawSection = root[sectionName];
  if (rawSection === undefined) {
    return undefined;
  }
  if (typeof rawSection !== "object" || rawSection === null || Array.isArray(rawSection)) {
    throw new Error(`ttunlov.toml: [${sectionName}] must be a table`);
  }
  const sectionRecord = rawSection as Record<string, unknown>;
  const allowedSet = new Set(allowedKeys);
  for (const key of Object.keys(sectionRecord)) {
    if (!allowedSet.has(key)) {
      throw new Error(`ttunlov.toml: unknown key '${sectionName}.${key}'`);
    }
  }
  return sectionRecord;
}

function readOptionalString(
  section: Record<string, unknown> | undefined,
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
  section: Record<string, unknown> | undefined,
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
  section: Record<string, unknown> | undefined,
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

function readOptionalChoice<ChoiceType extends string>(
  section: Record<string, unknown> | undefined,
  sectionName: string,
  key: string,
  allowedValues: ReadonlySet<string>,
): ChoiceType | undefined {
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
  return raw as ChoiceType;
}

function readCacheSection(
  section: Record<string, unknown> | undefined,
  sectionName: string,
): CacheCommandConfiguration {
  const noCache = readOptionalBoolean(section, sectionName, "no_cache");
  const rebuildCache = readOptionalBoolean(section, sectionName, "rebuild_cache");
  if (noCache === true && rebuildCache === true) {
    throw new Error(
      `ttunlov.toml: '${sectionName}.no_cache' and '${sectionName}.rebuild_cache' cannot both be true`,
    );
  }
  return {
    ...(noCache !== undefined ? { noCache } : {}),
    ...(rebuildCache !== undefined ? { rebuildCache } : {}),
  };
}

function parseApiReferenceSection(
  root: Record<string, unknown>,
  projectRoot: string,
): ApiReferenceCommandConfiguration {
  const section = readTableSection(root, "api_reference", [
    "output_format",
    "output_directory",
    "output_file",
  ]);
  if (section === undefined) {
    return {};
  }
  const outputFormat = readOptionalChoice<ApiReferenceOutputFormat>(
    section,
    "api_reference",
    "output_format",
    API_REFERENCE_FORMATS,
  );
  const outputDirectory = readOptionalPath(
    section,
    "api_reference",
    "output_directory",
    projectRoot,
  );
  const outputFile = readOptionalPath(section, "api_reference", "output_file", projectRoot);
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
  return {
    ...(outputFormat !== undefined ? { outputFormat } : {}),
    ...(outputDirectory !== undefined ? { outputDirectory } : {}),
    ...(outputFile !== undefined ? { outputFile } : {}),
  };
}

function parseBundleSection(
  root: Record<string, unknown>,
  projectRoot: string,
): BundleCommandConfiguration {
  const section = readTableSection(root, "bundle", ["output_file", "output_declarations"]);
  if (section === undefined) {
    return {};
  }
  const outputFile = readOptionalPath(section, "bundle", "output_file", projectRoot);
  const outputDeclarations = readOptionalBoolean(section, "bundle", "output_declarations");
  return {
    ...(outputFile !== undefined ? { outputFile } : {}),
    ...(outputDeclarations !== undefined ? { outputDeclarations } : {}),
  };
}

function parseCompileSection(
  root: Record<string, unknown>,
  projectRoot: string,
): CompileCommandConfiguration {
  const section = readTableSection(root, "compile", [
    "output",
    "embed_directory",
    "release",
    "target_platform",
    "target_architecture",
    "no_cache",
    "rebuild_cache",
  ]);
  if (section === undefined) {
    return {};
  }
  const output = readOptionalPath(section, "compile", "output", projectRoot);
  const embedDirectory = readOptionalPath(section, "compile", "embed_directory", projectRoot);
  const release = readOptionalBoolean(section, "compile", "release");
  const targetPlatform = readOptionalChoice<TargetPlatform>(
    section,
    "compile",
    "target_platform",
    VALID_TARGET_PLATFORMS,
  );
  const targetArchitecture = readOptionalChoice<TargetArchitecture>(
    section,
    "compile",
    "target_architecture",
    VALID_TARGET_ARCHITECTURES,
  );
  return {
    ...(output !== undefined ? { output } : {}),
    ...(embedDirectory !== undefined ? { embedDirectory } : {}),
    ...(release !== undefined ? { release } : {}),
    ...(targetPlatform !== undefined ? { targetPlatform } : {}),
    ...(targetArchitecture !== undefined ? { targetArchitecture } : {}),
    ...readCacheSection(section, "compile"),
  };
}

function parseFormatSection(root: Record<string, unknown>): FormatCommandConfiguration {
  const section = readTableSection(root, "format", ["write"]);
  if (section === undefined) {
    return {};
  }
  const write = readOptionalBoolean(section, "format", "write");
  return write !== undefined ? { write } : {};
}

function parseRunSection(
  root: Record<string, unknown>,
  projectRoot: string,
): RunCommandConfiguration {
  const section = readTableSection(root, "run", [
    "embed_directory",
    "hot_reload",
    "no_cache",
    "rebuild_cache",
  ]);
  if (section === undefined) {
    return {};
  }
  const embedDirectory = readOptionalPath(section, "run", "embed_directory", projectRoot);
  const hotReload = readOptionalBoolean(section, "run", "hot_reload");
  return {
    ...(embedDirectory !== undefined ? { embedDirectory } : {}),
    ...(hotReload !== undefined ? { hotReload } : {}),
    ...readCacheSection(section, "run"),
  };
}

function parseSymbolicateSection(
  root: Record<string, unknown>,
  projectRoot: string,
): SymbolicateCommandConfiguration {
  const section = readTableSection(root, "symbolicate", ["map"]);
  if (section === undefined) {
    return {};
  }
  const map = readOptionalPath(section, "symbolicate", "map", projectRoot);
  return map !== undefined ? { map } : {};
}

function readOptionalPositiveInteger(
  section: Record<string, unknown> | undefined,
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

function parseTestSection(root: Record<string, unknown>): TestCommandConfiguration {
  const section = readTableSection(root, "test", [
    "concurrency",
    "filter",
    "verbose",
    "no_cache",
    "rebuild_cache",
  ]);
  if (section === undefined) {
    return {};
  }
  const concurrency = readOptionalPositiveInteger(section, "test", "concurrency");
  const filter = readOptionalString(section, "test", "filter");
  const verbose = readOptionalBoolean(section, "test", "verbose");
  return {
    ...(concurrency !== undefined ? { concurrency } : {}),
    ...(filter !== undefined ? { filter } : {}),
    ...(verbose !== undefined ? { verbose } : {}),
    ...readCacheSection(section, "test"),
  };
}

interface ParsedManifestFile {
  readonly commands: ProjectCommandConfigurations;
  readonly projectID?: string;
  readonly version?: string;
}

async function parseManifestFile(projectRoot: string): Promise<ParsedManifestFile> {
  const manifestPath = join(projectRoot, "ttunlov.toml");
  if (!(await exists(manifestPath))) {
    return { commands: EMPTY_COMMAND_CONFIGURATIONS };
  }

  const rawTOML = await readText(manifestPath);
  const parsed = parseTOML(rawTOML) as Record<string, unknown>;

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

  readTableSection(parsed, "check", []);
  readTableSection(parsed, "lint", []);

  return {
    ...(projectID !== undefined ? { projectID } : {}),
    ...(version !== undefined ? { version } : {}),
    commands: {
      apiReference: parseApiReferenceSection(parsed, projectRoot),
      bundle: parseBundleSection(parsed, projectRoot),
      compile: parseCompileSection(parsed, projectRoot),
      format: parseFormatSection(parsed),
      run: parseRunSection(parsed, projectRoot),
      symbolicate: parseSymbolicateSection(parsed, projectRoot),
      test: parseTestSection(parsed),
    },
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

    switch (subcommand) {
      case "api-reference":
        return parsed.commands.apiReference as Readonly<Record<string, unknown>>;
      case "bundle":
        return parsed.commands.bundle as Readonly<Record<string, unknown>>;
      case "compile":
        return parsed.commands.compile as Readonly<Record<string, unknown>>;
      case "format":
        return parsed.commands.format as Readonly<Record<string, unknown>>;
      case "run":
        return parsed.commands.run as Readonly<Record<string, unknown>>;
      case "symbolicate":
        return parsed.commands.symbolicate as Readonly<Record<string, unknown>>;
      case "test":
        return parsed.commands.test as Readonly<Record<string, unknown>>;
      default:
        return undefined;
    }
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
      ...(parsed.version !== undefined ? { version: parsed.version } : {}),
    };
  }

  const hashPrefix = await sha256HexPrefix(projectRoot, 8);
  return {
    projectRoot,
    projectID: `ttunlov.${sanitizedBase}.h${hashPrefix}`,
    applicationName: sanitizedBase,
    ...(parsed.version !== undefined ? { version: parsed.version } : {}),
  };
}
