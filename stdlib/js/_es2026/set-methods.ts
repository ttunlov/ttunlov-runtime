/** Installs Set algebra prototype methods such as union and intersection.
 *
 * @module
 * @internal
 */
import type { AnyIterator } from "./shared.ts";
import { closeIterator, installMissing } from "./shared.ts";

interface SetRecord {
  set: object;
  size: number;
  has: (this: object, value: unknown) => unknown;
  keys: (this: object) => AnyIterator;
}

function readSetRecord(candidate: unknown): SetRecord {
  if (candidate === null || typeof candidate !== "object") {
    throw new TypeError("Set operation argument must be an object");
  }
  const candidateRecord = candidate as Record<string, unknown>;
  const size = Number(candidateRecord["size"]);
  if (Number.isNaN(size) || size < 0) {
    throw new TypeError("Set-like object must have a non-negative numeric size");
  }
  if (
    typeof candidateRecord["has"] !== "function" ||
    typeof candidateRecord["keys"] !== "function"
  ) {
    throw new TypeError("Set-like object must provide has() and keys()");
  }
  return {
    set: candidate,
    size,
    has: candidateRecord["has"] as (this: object, value: unknown) => unknown,
    keys: candidateRecord["keys"] as (this: object) => AnyIterator,
  };
}

function forEachSetKey(otherSet: SetRecord, visitor: (value: unknown) => boolean | void): void {
  const keyIterator = otherSet.keys.call(otherSet.set);
  while (true) {
    const step = keyIterator.next();
    if (step.done) {
      return;
    }
    if (visitor(step.value) === false) {
      closeIterator(keyIterator);
      return;
    }
  }
}

function setUnion(this: Set<unknown>, other: unknown): Set<unknown> {
  const otherSet = readSetRecord(other);
  const unionSet = new Set<unknown>(this);
  forEachSetKey(otherSet, (member) => {
    unionSet.add(member);
  });
  return unionSet;
}

function setIntersection(this: Set<unknown>, other: unknown): Set<unknown> {
  const otherSet = readSetRecord(other);
  const intersectionSet = new Set<unknown>();
  if (this.size <= otherSet.size) {
    for (const member of this) {
      if (otherSet.has.call(otherSet.set, member)) {
        intersectionSet.add(member);
      }
    }
  } else {
    forEachSetKey(otherSet, (member) => {
      if (this.has(member)) {
        intersectionSet.add(member);
      }
    });
  }
  return intersectionSet;
}

function setDifference(this: Set<unknown>, other: unknown): Set<unknown> {
  const otherSet = readSetRecord(other);
  const differenceSet = new Set<unknown>(this);
  if (this.size <= otherSet.size) {
    for (const member of differenceSet) {
      if (otherSet.has.call(otherSet.set, member)) {
        differenceSet.delete(member);
      }
    }
  } else {
    forEachSetKey(otherSet, (member) => {
      differenceSet.delete(member);
    });
  }
  return differenceSet;
}

function setSymmetricDifference(this: Set<unknown>, other: unknown): Set<unknown> {
  const otherSet = readSetRecord(other);
  const symmetricDifferenceSet = new Set<unknown>(this);
  forEachSetKey(otherSet, (member) => {
    if (this.has(member)) {
      symmetricDifferenceSet.delete(member);
    } else {
      symmetricDifferenceSet.add(member);
    }
  });
  return symmetricDifferenceSet;
}

function setIsSubsetOf(this: Set<unknown>, other: unknown): boolean {
  const otherSet = readSetRecord(other);
  if (this.size > otherSet.size) return false;
  for (const member of this) {
    if (!otherSet.has.call(otherSet.set, member)) return false;
  }
  return true;
}

function setIsSupersetOf(this: Set<unknown>, other: unknown): boolean {
  const otherSet = readSetRecord(other);
  if (this.size < otherSet.size) return false;
  let isSuperset = true;
  forEachSetKey(otherSet, (member) => {
    if (!this.has(member)) {
      isSuperset = false;
      return false;
    }
    return true;
  });
  return isSuperset;
}

function setIsDisjointFrom(this: Set<unknown>, other: unknown): boolean {
  const otherSet = readSetRecord(other);
  if (this.size <= otherSet.size) {
    for (const member of this) {
      if (otherSet.has.call(otherSet.set, member)) return false;
    }
    return true;
  }
  let isDisjoint = true;
  forEachSetKey(otherSet, (member) => {
    if (this.has(member)) {
      isDisjoint = false;
      return false;
    }
    return true;
  });
  return isDisjoint;
}

/**
 * Installs missing Set algebra methods on Set.prototype.
 */
export function installSetAlgebraMethods(): void {
  installMissing(Set.prototype, {
    union: setUnion,
    intersection: setIntersection,
    difference: setDifference,
    symmetricDifference: setSymmetricDifference,
    isSubsetOf: setIsSubsetOf,
    isSupersetOf: setIsSupersetOf,
    isDisjointFrom: setIsDisjointFrom,
  });
}
