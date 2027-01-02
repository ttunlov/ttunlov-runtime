import { createChaCha12Engine } from "ttunlov:random/chacha12";
import {
  createCollectionRandom,
  pop,
  sample,
  shuffle,
  take,
  toShuffled,
} from "ttunlov:random/collections";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:random/collections", () => {
  test("shuffles deterministically in-place and non-mutating via toShuffled", () => {
    const first = createCollectionRandom(createChaCha12Engine({ seed: 2026 }));
    const second = createCollectionRandom(createChaCha12Engine({ seed: 2026 }));

    const source = [1, 2, 3, 4, 5, 6, 7, 8];
    const clonedCopy = first.toShuffled(source);
    expect(source).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(clonedCopy.toSorted((left, right) => left - right)).toEqual(source);

    const mutable = source.slice();
    const returned = second.shuffle(mutable);
    expect(returned).toBe(mutable);
    expect(mutable).toEqual(clonedCopy);
  });

  test("supports uniform, weighted, and counted sample and take", () => {
    const collections = createCollectionRandom(createChaCha12Engine({ seed: 42 }));

    const onlyWeighted = collections.sample(["zero", "only", "also-zero"], {
      weights: [0, 5, 0],
    });
    expect(onlyWeighted).toBe("only");

    const takenWithoutReplacement = collections.take(["a", "b", "c", "d"], 3);
    expect(takenWithoutReplacement.length).toBe(3);
    expect(new Set(takenWithoutReplacement).size).toBe(3);

    const takenWithCounts = collections.take(["x", "y"], 3, { counts: [2, 1] });
    expect(takenWithCounts.length).toBe(3);
    expect(takenWithCounts.filter((item) => item === "x").length).toBe(2);
    expect(takenWithCounts.filter((item) => item === "y").length).toBe(1);

    const takenWithReplacement = collections.take(["a", "b"], 5, {
      replace: true,
      weights: [1, 0],
    });
    expect(takenWithReplacement).toEqual(["a", "a", "a", "a", "a"]);
    expect(collections.take(["a", "b"], 0)).toEqual([]);
  });

  test("pops random entries from Array, Set, and Map", () => {
    const collections = createCollectionRandom(createChaCha12Engine({ seed: 7 }));

    const array = [10, 20, 30];
    const poppedFromArray = collections.pop(array);
    expect([10, 20, 30]).toContain(poppedFromArray);
    expect(array.length).toBe(2);
    expect(array).not.toContain(poppedFromArray);

    const set = new Set(["alpha", "beta", "gamma"]);
    const poppedFromSet = collections.pop(set);
    expect(["alpha", "beta", "gamma"]).toContain(poppedFromSet);
    expect(set.size).toBe(2);
    expect(set.has(poppedFromSet)).toBe(false);

    const map = new Map<string, number>([
      ["one", 1],
      ["two", 2],
    ]);
    const poppedEntry = collections.pop(map);
    expect(map.size).toBe(1);
    expect(map.has(poppedEntry[0])).toBe(false);
  });

  test("exposes top-level defaults and throws on empty or invalid calls", () => {
    expect(toShuffled([1, 2, 3]).length).toBe(3);
    expect(shuffle([1, 2, 3]).length).toBe(3);
    expect(["a", "b"]).toContain(sample(["a", "b"]));
    expect(take([1, 2, 3], 2).length).toBe(2);
    expect([1, 2]).toContain(pop([1, 2]));

    expect(() => sample([])).toThrow(RangeError);
    expect(() => sample(["a"], { weights: [0] })).toThrow(RangeError);
    expect(() => take(["a", "b"], 3)).toThrow(RangeError);
    expect(() => take(["a"], -1)).toThrow(RangeError);
    expect(() => pop([])).toThrow(RangeError);
    expect(() => pop(new Set<number>())).toThrow(RangeError);
    expect(() => pop(new Map())).toThrow(RangeError);
  });
});
