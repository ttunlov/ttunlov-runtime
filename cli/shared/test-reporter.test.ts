import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import { compareNamesAlphabetically } from "./test-reporter.ts";

describe("shared/test-reporter", () => {
  test("sorts suite names alphabetically (case-insensitive with exact tie-break)", () => {
    const unsorted = ["zeta", "Beta", "alpha", "beta", "Alpha"];
    expect(unsorted.toSorted(compareNamesAlphabetically)).toEqual([
      "Alpha",
      "alpha",
      "Beta",
      "beta",
      "zeta",
    ]);
  });
});
