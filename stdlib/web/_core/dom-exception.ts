/**
 * DOMException implementation and legacy numeric error constants.
 *
 * @module
 * @internal
 */
const DOM_EXCEPTION_ENTRIES: readonly (readonly [string, string, number])[] = [
  ["IndexSizeError", "INDEX_SIZE_ERR", 1],
  ["DOMStringSizeError", "DOMSTRING_SIZE_ERR", 2],
  ["HierarchyRequestError", "HIERARCHY_REQUEST_ERR", 3],
  ["WrongDocumentError", "WRONG_DOCUMENT_ERR", 4],
  ["InvalidCharacterError", "INVALID_CHARACTER_ERR", 5],
  ["NoDataAllowedError", "NO_DATA_ALLOWED_ERR", 6],
  ["NoModificationAllowedError", "NO_MODIFICATION_ALLOWED_ERR", 7],
  ["NotFoundError", "NOT_FOUND_ERR", 8],
  ["NotSupportedError", "NOT_SUPPORTED_ERR", 9],
  ["InUseAttributeError", "INUSE_ATTRIBUTE_ERR", 10],
  ["InvalidStateError", "INVALID_STATE_ERR", 11],
  ["SyntaxError", "SYNTAX_ERR", 12],
  ["InvalidModificationError", "INVALID_MODIFICATION_ERR", 13],
  ["NamespaceError", "NAMESPACE_ERR", 14],
  ["InvalidAccessError", "INVALID_ACCESS_ERR", 15],
  ["ValidationError", "VALIDATION_ERR", 16],
  ["TypeMismatchError", "TYPE_MISMATCH_ERR", 17],
  ["SecurityError", "SECURITY_ERR", 18],
  ["NetworkError", "NETWORK_ERR", 19],
  ["AbortError", "ABORT_ERR", 20],
  ["URLMismatchError", "URL_MISMATCH_ERR", 21],
  ["QuotaExceededError", "QUOTA_EXCEEDED_ERR", 22],
  ["TimeoutError", "TIMEOUT_ERR", 23],
  ["InvalidNodeTypeError", "INVALID_NODE_TYPE_ERR", 24],
  ["DataCloneError", "DATA_CLONE_ERR", 25],
];

const DOM_EXCEPTION_CODES: Record<string, number> = {};
for (let entryIndex = 0; entryIndex < DOM_EXCEPTION_ENTRIES.length; entryIndex += 1) {
  const entry = DOM_EXCEPTION_ENTRIES[entryIndex];
  if (entry !== undefined) {
    DOM_EXCEPTION_CODES[entry[0]] = entry[2];
  }
}

/**
 * Web `DOMException` error class with legacy numeric error code mappings.
 */
export class DOMException extends Error {
  readonly code: number;
  override readonly message: string;
  override readonly name: string;

  constructor(message?: string, name?: string) {
    const normalizedMessage = message === undefined ? "" : String(message);
    const exceptionName = name === undefined ? "Error" : String(name);
    super(normalizedMessage);
    this.name = exceptionName;
    this.message = normalizedMessage;
    this.code = Object.prototype.hasOwnProperty.call(DOM_EXCEPTION_CODES, exceptionName)
      ? (DOM_EXCEPTION_CODES[exceptionName] ?? 0)
      : 0;
  }
}

for (let entryIndex = 0; entryIndex < DOM_EXCEPTION_ENTRIES.length; entryIndex += 1) {
  const entry = DOM_EXCEPTION_ENTRIES[entryIndex];
  if (entry !== undefined) {
    Object.defineProperty(DOMException, entry[1], {
      value: entry[2],
      writable: false,
      enumerable: true,
      configurable: false,
    });
  }
}
