/**
 * `ttunlov:toolchain/templating`: Lists, downloads, verifies, installs,
 * removes, and prunes cached export templates for cross-platform compilation.
 *
 * @module
 */
export {
  createTemplateStore,
  installTemplate,
  listTemplates,
  pruneTemplates,
  removeTemplate,
} from "ttunlov:toolchain/_templating/store";
export {
  parseTemplateTarget,
  resolveTemplateDownloadURL,
} from "ttunlov:toolchain/_templating/target";
export {
  TEMPLATE_INSTALL_STATUSES,
  TemplateChecksumError,
  TemplateError,
  TemplateNotFoundError,
} from "ttunlov:toolchain/_templating/types";
export type {
  InstalledTemplate,
  InstallTemplateOptions,
  ListTemplatesOptions,
  PruneTemplatesOptions,
  RemoveTemplateOptions,
  TemplateEntry,
  TemplateInstallStatus,
  TemplateStore,
  TemplateStoreInstallOptions,
  TemplateStoreListOptions,
  TemplateStoreOptions,
  TemplateStorePruneOptions,
  TemplateStoreRemoveOptions,
} from "ttunlov:toolchain/_templating/types";
