/**
 * `ttunlov:random/_internal/defaults`: Lazily initialized default random
 * engines shared by top-level exports across `ttunlov:random/*` and
 * `ttunlov:identifiers/*`. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { RandomEngine, SeededRandomEngine } from "ttunlov:random/types";
import { createChaCha12Engine } from "ttunlov:random/chacha12";
import { createCSPRNGEngine } from "ttunlov:random/csprng";

let cachedDefaultChaCha12Engine: SeededRandomEngine | null = null;

function getDefaultChaCha12Engine(): SeededRandomEngine {
  cachedDefaultChaCha12Engine ??= createChaCha12Engine();
  return cachedDefaultChaCha12Engine;
}

/**
 * Lazily auto-seeded default ChaCha12 engine shared by top-level exports across
 * `ttunlov:random/*`.
 */
export const DEFAULT_CHACHA12_ENGINE: SeededRandomEngine = /* #__PURE__ */ {
  algorithm: "chacha12",
  seedByteLength: 32,
  stateByteLength: 112,
  nextUint32(): number {
    return getDefaultChaCha12Engine().nextUint32();
  },
  nextUint64(): bigint {
    return getDefaultChaCha12Engine().nextUint64();
  },
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  fillBytes(target: Uint8Array): Uint8Array {
    return getDefaultChaCha12Engine().fillBytes(target);
  },
  getState(): Uint8Array {
    return getDefaultChaCha12Engine().getState();
  },
  setState(state: Readonly<Uint8Array>): void {
    getDefaultChaCha12Engine().setState(state);
  },
  clone(): SeededRandomEngine {
    return getDefaultChaCha12Engine().clone();
  },
  fork(): SeededRandomEngine {
    return getDefaultChaCha12Engine().fork();
  },
};

let cachedDefaultCSPRNGEngine: RandomEngine | null = null;

function getDefaultCSPRNGEngine(): RandomEngine {
  cachedDefaultCSPRNGEngine ??= createCSPRNGEngine();
  return cachedDefaultCSPRNGEngine;
}

/**
 * Lazily initialized default OS CSPRNG engine for `ttunlov:random/*`.
 */
export const DEFAULT_CSPRNG_ENGINE: RandomEngine = /* #__PURE__ */ {
  algorithm: "csprng",
  nextUint32(): number {
    return getDefaultCSPRNGEngine().nextUint32();
  },
  nextUint64(): bigint {
    return getDefaultCSPRNGEngine().nextUint64();
  },
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
  fillBytes(target: Uint8Array): Uint8Array {
    return getDefaultCSPRNGEngine().fillBytes(target);
  },
};
