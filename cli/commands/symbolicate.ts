import { readStreamText, writeStreamText } from "ttunlov:bytes/buffer";
import { createCommand, positional, stringOption } from "ttunlov:cli/command";
import { readText } from "ttunlov:io/filesystem";
import { stdin, stdout } from "ttunlov:io/shell";
import { symbolicateStackTrace } from "ttunlov:toolchain/sourcemap";

export const symbolicateCommand = createCommand({
  name: "symbolicate",
  description: "Decode crash stacks using an external .js.map",
  arguments: {
    input: positional({
      valueName: "CRASH_LOG",
      description: "Crash log file (default: stdin, or -)",
      isOptional: true,
    }),
  },
  options: {
    map: stringOption({
      valueName: "PATH",
      description: "External .js.map file path",
      isRequired: true,
    }),
  },
  async run({ arguments: parsedArguments, options }) {
    const mapText = await readText(options.map);
    const inputPath = parsedArguments.input;
    const rawLog =
      inputPath !== undefined && inputPath !== "-"
        ? await readText(inputPath)
        : await readStreamText(stdin);

    const rewritten = symbolicateStackTrace(rawLog, mapText);
    await writeStreamText(stdout, rewritten);
  },
});
