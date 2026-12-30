/**
 * `ttunlov:shared/values`: Pure TypeScript deep structural equality, subset matching, value
 * inspection, pretty-printing, and tabular formatting helpers.
 *
 * @module
 */
export type { PrettyPrintOptions } from "ttunlov:shared/_values/pretty-print";
export type { FormatTableOptions, TableBorderStyle } from "ttunlov:shared/_values/table";
export { deepEqual, defineOwnProperty, matchesSubset } from "ttunlov:shared/_values/equality";
export { isBlob, isPlainRecord } from "ttunlov:shared/_values/guards";
export { prettyPrint } from "ttunlov:shared/_values/pretty-print";
export { formatTable, TABLE_BORDER_STYLE } from "ttunlov:shared/_values/table";
