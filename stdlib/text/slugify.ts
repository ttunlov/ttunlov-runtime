/**
 * `ttunlov:text/slugify`: Converts Unicode strings into lowercase ASCII URL slugs
 * backed by the build-time generated `deunicode` transliteration table.
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

declare const $ttunlov_deunicode_pages: Readonly<Record<number, string>>;

const ASCII_MAXIMUM_CODE_POINT = 0x7f;
const ASCII_DIGIT_START = 0x30;
const ASCII_DIGIT_END = 0x39;
const ASCII_UPPERCASE_START = 0x41;
const ASCII_UPPERCASE_END = 0x5a;
const ASCII_LOWERCASE_START = 0x61;
const ASCII_LOWERCASE_END = 0x7a;
const ASCII_CASE_OFFSET = 0x20;
const DEUNICODE_PAGE_SHIFT = 8;
const DEUNICODE_PAGE_ENTRY_MASK = 0xff;
const DEUNICODE_ENTRY_DELIMITER = "\0";
const SUPPLEMENTARY_CODE_POINT_START = 0x10000;

const cachedDeunicodePages = new Map<number, readonly string[]>();

function lookupDeunicodeEntry(codePoint: number): string {
  const pageIndex = codePoint >>> DEUNICODE_PAGE_SHIFT;
  let entries = cachedDeunicodePages.get(pageIndex);

  if (entries === undefined) {
    const rawPage = $ttunlov_deunicode_pages[pageIndex];
    if (rawPage === undefined) {
      return "";
    }
    entries = rawPage.split(DEUNICODE_ENTRY_DELIMITER);
    cachedDeunicodePages.set(pageIndex, entries);
  }

  return entries[codePoint & DEUNICODE_PAGE_ENTRY_MASK] ?? "";
}

function toLowercaseSlugCharacter(characterCode: number): string | undefined {
  if (
    (characterCode >= ASCII_LOWERCASE_START && characterCode <= ASCII_LOWERCASE_END) ||
    (characterCode >= ASCII_DIGIT_START && characterCode <= ASCII_DIGIT_END)
  ) {
    return String.fromCharCode(characterCode);
  }
  if (characterCode >= ASCII_UPPERCASE_START && characterCode <= ASCII_UPPERCASE_END) {
    return String.fromCharCode(characterCode + ASCII_CASE_OFFSET);
  }
  return undefined;
}

/**
 * Converts a Unicode string into a lowercase hyphen-separated ASCII slug.
 *
 * Transliterates non-ASCII characters to ASCII, collapses runs of punctuation
 * or whitespace into single hyphens, and trims leading and trailing hyphens.
 *
 * @param text Input string to convert.
 * @returns Lowercase ASCII slug string.
 *
 * @example
 * ```ts
 * import { slugify } from "ttunlov:text/slugify";
 *
 * console.log(slugify("Café & Crème Brûlée!"));
 * ```
 */
export function slugify(text: string): string {
  const input = String(text);
  let slug = "";
  let isSeparatorPending = false;

  const pushAsciiCharacter = (characterCode: number): void => {
    const slugCharacter = toLowercaseSlugCharacter(characterCode);
    if (slugCharacter === undefined) {
      if (slug.length > 0) {
        isSeparatorPending = true;
      }
      return;
    }
    if (isSeparatorPending) {
      slug += "-";
      isSeparatorPending = false;
    }
    slug += slugCharacter;
  };

  for (let codeUnitIndex = 0; codeUnitIndex < input.length; codeUnitIndex += 1) {
    const codePoint = input.codePointAt(codeUnitIndex);
    if (codePoint === undefined) {
      break;
    }
    if (codePoint >= SUPPLEMENTARY_CODE_POINT_START) {
      codeUnitIndex += 1;
    }

    if (codePoint <= ASCII_MAXIMUM_CODE_POINT) {
      pushAsciiCharacter(codePoint);
      continue;
    }

    const transliteration = lookupDeunicodeEntry(codePoint);
    if (transliteration.length === 0) {
      // Unmapped non-ASCII code points act as separator boundaries, matching slug-rs.
      if (slug.length > 0) {
        isSeparatorPending = true;
      }
      continue;
    }

    for (
      let transliterationIndex = 0;
      transliterationIndex < transliteration.length;
      transliterationIndex += 1
    ) {
      pushAsciiCharacter(transliteration.charCodeAt(transliterationIndex));
    }
  }

  return slug;
}
