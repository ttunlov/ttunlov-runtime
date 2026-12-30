import type { DiscoveredLanguageFile, FileFilter } from "ttunlov:toolchain/_internal";
import {
  discoverFilesByLanguage,
  discoverTargetFiles as discoverToolchainTargetFiles,
} from "ttunlov:toolchain/_internal";

export type { DiscoveredLanguageFile, FileFilter };
export { discoverFilesByLanguage };

export function discoverTargetFiles(
  inputs: readonly string[],
  filter?: FileFilter,
  baseDirectory = ".",
): Promise<readonly string[]> {
  return discoverToolchainTargetFiles(inputs, {
    baseDirectory,
    ...(filter === undefined ? {} : { filter }),
  });
}
