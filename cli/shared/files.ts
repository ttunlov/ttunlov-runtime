import type { DiscoveredLanguageFile, FileFilter } from "ttunlov:toolchain/_internal/discovery";
import { stringOption } from "ttunlov:cli/command";
import {
  discoverFilesByLanguage,
  discoverTargetFiles as discoverToolchainTargetFiles,
} from "ttunlov:toolchain/_internal/discovery";

export type { DiscoveredLanguageFile, FileFilter };
export { discoverFilesByLanguage };

export const EXCLUDE_OPTIONS = {
  exclude: stringOption({
    isMultiple: true,
    allowEmpty: false,
    valueName: "PATH",
    description: "Exclude matching files, directories, or globs (repeatable)",
  }),
} as const;

export function discoverTargetFiles(
  inputs: readonly string[],
  filter?: FileFilter,
  baseDirectory = ".",
  exclude?: readonly string[],
): Promise<readonly string[]> {
  return discoverToolchainTargetFiles(inputs, {
    baseDirectory,
    ...(exclude === undefined ? {} : { exclude }),
    ...(filter === undefined ? {} : { filter }),
  });
}
