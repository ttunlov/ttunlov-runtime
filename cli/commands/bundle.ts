import { createCommand, flag, positional, stringOption } from "ttunlov:cli/command";
import { ensureDirectory, realPath, writeText } from "ttunlov:io/filesystem";
import { dirname, format, parse } from "ttunlov:platform/path";
import { createBundler } from "ttunlov:toolchain/bundling";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";

export const bundleCommand = createCommand({
  name: "bundle",
  description: "Bundle a TypeScript library into an ES module",
  arguments: {
    entryPoint: positional({
      valueName: "ENTRY",
      description: "Entry point path",
    }),
  },
  options: {
    outputFile: stringOption({
      valueName: "PATH",
      description: "Output ES module path",
      isRequired: true,
    }),
    outputDeclarations: flag({
      description: "Emit a bundled .d.ts file",
    }),
  },
  async run({ arguments: parsedArguments, options }) {
    const canonicalEntry = await realPath(parsedArguments.entryPoint);

    const bundler = createBundler({
      project: createProjectDirectories(dirname(canonicalEntry)),
      shouldUseCache: false,
    });
    const result = await bundler.bundleLibrary({
      entryPath: canonicalEntry,
      declarations: options.outputDeclarations,
      sourceMap: true,
    });

    await ensureDirectory(dirname(options.outputFile));
    await writeText(options.outputFile, result.code);
    if (result.sourceMap !== undefined) {
      await writeText(`${options.outputFile}.map`, result.sourceMap);
    }
    if (result.declarations !== undefined) {
      const parsedOutput = parse(options.outputFile);
      const declarationPath = format({
        directory: parsedOutput.directory,
        name: parsedOutput.name,
        extension: ".d.ts",
      });
      await writeText(declarationPath, result.declarations);
    }
  },
});
