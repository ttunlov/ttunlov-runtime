/**
 * `ttunlov:async/retry`: Reusable asynchronous retry policy with exponential
 * backoff, configurable jitter, `AbortScope` cancellation, `NonRetryableError`,
 * and `RetryExhaustedError`.
 *
 * @module
 */
import type { AbortOptions, AbortScope } from "ttunlov:async/abort";
import {
  validateNonNegativeMilliseconds,
  validatePositiveInteger,
} from "ttunlov:async/_internal/validation";
import { createAbortScope } from "ttunlov:async/abort";

const DEFAULT_MAXIMUM_ATTEMPTS = 3;
const DEFAULT_INITIAL_DELAY_MILLISECONDS = 100;
const DEFAULT_MAXIMUM_DELAY_MILLISECONDS = 30_000;
const DEFAULT_BACKOFF_MULTIPLIER = 2;

/**
 * Supported jitter strategies applied to computed backoff delays.
 *
 * @example
 * ```ts
 * import { RETRY_JITTER } from "ttunlov:async/retry";
 *
 * console.log(RETRY_JITTER.full, RETRY_JITTER.equal, RETRY_JITTER.none);
 * ```
 */
export const RETRY_JITTER = {
  none: "none",
  full: "full",
  equal: "equal",
} as const;

/**
 * Union of supported retry jitter strategy values.
 *
 * @example
 * ```ts
 * import { RETRY_JITTER, type RetryJitterMode } from "ttunlov:async/retry";
 *
 * const jitter: RetryJitterMode = RETRY_JITTER.equal;
 * console.log(jitter);
 * ```
 */
export type RetryJitterMode = (typeof RETRY_JITTER)[keyof typeof RETRY_JITTER];

/**
 * Error raised inside a retried callback to stop further retries immediately
 * regardless of `shouldRetry` or remaining attempts.
 *
 * @example
 * ```ts
 * import { NonRetryableError } from "ttunlov:async/retry";
 *
 * throw new NonRetryableError("Invalid credentials");
 * ```
 */
export class NonRetryableError extends Error {
  public constructor(
    message = "Operation failed with a non-retryable error",
    options?: Readonly<ErrorOptions>,
  ) {
    super(message, options);
    this.name = "NonRetryableError";
  }
}

/**
 * Error raised when all configured retry attempts are exhausted. The last
 * failure is preserved on `error.cause`.
 *
 * @example
 * ```ts
 * import { RetryExhaustedError } from "ttunlov:async/retry";
 *
 * const error = new RetryExhaustedError(3, { cause: new Error("timeout") });
 * console.log(error.attempts);
 * ```
 */
export class RetryExhaustedError extends Error {
  /** Total number of attempts executed before giving up. */
  public readonly attempts: number;

  public constructor(attempts: number, options?: Readonly<ErrorOptions>) {
    super(`Operation failed after ${attempts} attempt(s)`, options);
    this.name = "RetryExhaustedError";
    this.attempts = attempts;
  }
}

/**
 * Per-attempt context passed to `RetryPolicy.run()` callbacks.
 *
 * @example
 * ```ts
 * import type { RetryAttemptContext } from "ttunlov:async/retry";
 *
 * function logAttempt(context: RetryAttemptContext): void {
 *   console.log(context.attempt, context.signal.aborted);
 * }
 * ```
 */
export interface RetryAttemptContext {
  /** 1-based attempt number (`1` for the initial try, `2` for the first retry). */
  readonly attempt: number;
  /** `AbortSignal` linked to both policy-level and per-call cancellation signals. */
  readonly signal: AbortSignal;
}

/**
 * Configuration options for `createRetryPolicy()`.
 *
 * @example
 * ```ts
 * import { RETRY_JITTER, type RetryPolicyOptions } from "ttunlov:async/retry";
 *
 * const options: RetryPolicyOptions = {
 *   maximumAttempts: 5,
 *   initialDelayMilliseconds: 50,
 *   jitter: RETRY_JITTER.equal,
 * };
 * ```
 */
export interface RetryPolicyOptions {
  /**
   * Total attempts including the initial try.
   *
   * @default `3`
   */
  readonly maximumAttempts?: number | undefined;
  /**
   * Delay before the first retry in milliseconds.
   *
   * @default `100`
   */
  readonly initialDelayMilliseconds?: number | undefined;
  /**
   * Maximum computed backoff delay in milliseconds.
   *
   * @default `30_000`
   */
  readonly maximumDelayMilliseconds?: number | undefined;
  /**
   * Exponential growth factor applied per retry.
   *
   * @default `2`
   */
  readonly backoffMultiplier?: number | undefined;
  /**
   * Jitter strategy applied to computed backoff delays.
   *
   * @default `RETRY_JITTER.full`
   */
  readonly jitter?: RetryJitterMode | undefined;
  /** Optional policy-wide `AbortSignal` cancelling active attempts and backoff waits. */
  readonly signal?: AbortSignal | undefined;
  /** Optional predicate stopping retries and rethrowing immediately when it returns `false`. */
  readonly shouldRetry?: ((error: unknown, attempt: number) => boolean) | undefined;
  /** Optional hook invoked right before sleeping for the next retry. */
  readonly onRetry?:
    | ((error: unknown, attempt: number, delayMilliseconds: number) => void)
    | undefined;
}

/**
 * Per-call cancellation options for `RetryPolicy.run()`.
 *
 * @example
 * ```ts
 * import type { RetryPolicyRunOptions } from "ttunlov:async/retry";
 *
 * const controller = new AbortController();
 * const options: RetryPolicyRunOptions = { signal: controller.signal };
 * ```
 */
export type RetryPolicyRunOptions = AbortOptions;

/**
 * Reusable retry policy that executes callbacks under bounded backoff and
 * structured abort cancellation.
 *
 * @example
 * ```ts
 * import { createRetryPolicy } from "ttunlov:async/retry";
 *
 * const policy = createRetryPolicy({ maximumAttempts: 3 });
 * const value = await policy.run(async ({ attempt }) => `attempt-${attempt}`);
 * console.log(value);
 * ```
 */
export interface RetryPolicy {
  /**
   * Executes `work` with retries according to this policy.
   *
   * @param work Async or sync callback invoked on each attempt.
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with the first successful attempt result.
   * @throws `NonRetryableError` when `work` throws a `NonRetryableError`.
   * @throws `RetryExhaustedError` when all configured attempts fail.
   */
  run<ValueType>(
    work: (context: RetryAttemptContext) => Promise<ValueType> | ValueType,
    options?: RetryPolicyRunOptions,
  ): Promise<ValueType>;
}

interface ResolvedRetryPolicy {
  readonly maximumAttempts: number;
  readonly initialDelayMilliseconds: number;
  readonly maximumDelayMilliseconds: number;
  readonly backoffMultiplier: number;
  readonly jitter: RetryJitterMode;
  readonly signal: AbortSignal | undefined;
  readonly shouldRetry: ((error: unknown, attempt: number) => boolean) | undefined;
  readonly onRetry:
    | ((error: unknown, attempt: number, delayMilliseconds: number) => void)
    | undefined;
}

function validateRetryOptions(options: RetryPolicyOptions | undefined): ResolvedRetryPolicy {
  const maximumAttempts = validatePositiveInteger(
    "maximumAttempts",
    options?.maximumAttempts ?? DEFAULT_MAXIMUM_ATTEMPTS,
  );
  const initialDelayMilliseconds =
    options?.initialDelayMilliseconds ?? DEFAULT_INITIAL_DELAY_MILLISECONDS;
  validateNonNegativeMilliseconds("initialDelayMilliseconds", initialDelayMilliseconds);

  const maximumDelayMilliseconds =
    options?.maximumDelayMilliseconds ?? DEFAULT_MAXIMUM_DELAY_MILLISECONDS;
  validateNonNegativeMilliseconds("maximumDelayMilliseconds", maximumDelayMilliseconds);

  const backoffMultiplier = options?.backoffMultiplier ?? DEFAULT_BACKOFF_MULTIPLIER;
  if (
    typeof backoffMultiplier !== "number" ||
    !Number.isFinite(backoffMultiplier) ||
    backoffMultiplier <= 0
  ) {
    throw new RangeError("backoffMultiplier must be a finite positive number");
  }

  const jitter = options?.jitter ?? RETRY_JITTER.full;
  if (
    jitter !== RETRY_JITTER.none &&
    jitter !== RETRY_JITTER.full &&
    jitter !== RETRY_JITTER.equal
  ) {
    throw new RangeError(`Unsupported retry jitter mode: ${String(jitter)}`);
  }

  return {
    maximumAttempts,
    initialDelayMilliseconds,
    maximumDelayMilliseconds,
    backoffMultiplier,
    jitter,
    signal: options?.signal,
    shouldRetry: options?.shouldRetry,
    onRetry: options?.onRetry,
  };
}

function computeBackoffMilliseconds(policy: ResolvedRetryPolicy, attempt: number): number {
  const rawDelay = policy.initialDelayMilliseconds * policy.backoffMultiplier ** (attempt - 1);
  const cappedDelay = Math.min(policy.maximumDelayMilliseconds, rawDelay);
  if (cappedDelay <= 0 || policy.jitter === RETRY_JITTER.none) {
    return cappedDelay;
  }
  if (policy.jitter === RETRY_JITTER.equal) {
    const halfDelay = cappedDelay / 2;
    return halfDelay + Math.random() * halfDelay;
  }
  return Math.random() * cappedDelay;
}

async function waitForBackoff(
  scope: Readonly<AbortScope>,
  delayMilliseconds: number,
): Promise<void> {
  if (delayMilliseconds <= 0) {
    scope.throwIfAborted();
    return;
  }
  const deferred = Promise.withResolvers<void>();
  const timerId = setTimeout(() => {
    deferred.resolve();
  }, delayMilliseconds);
  try {
    await scope.race(deferred.promise);
  } finally {
    clearTimeout(timerId);
  }
}

async function executeAttempt<ValueType>(
  policy: ResolvedRetryPolicy,
  scope: Readonly<AbortScope>,
  work: (context: RetryAttemptContext) => Promise<ValueType> | ValueType,
  attempt: number,
): Promise<ValueType> {
  scope.throwIfAborted();

  try {
    return await work({ attempt, signal: scope.signal });
  } catch (error: unknown) {
    scope.throwIfAborted();
    if (error instanceof NonRetryableError) {
      throw error;
    }
    if (policy.shouldRetry !== undefined && !policy.shouldRetry(error, attempt)) {
      throw error;
    }
    if (attempt >= policy.maximumAttempts) {
      throw new RetryExhaustedError(attempt, { cause: error });
    }

    const delayMilliseconds = computeBackoffMilliseconds(policy, attempt);
    policy.onRetry?.(error, attempt, delayMilliseconds);
    await waitForBackoff(scope, delayMilliseconds);
    return executeAttempt(policy, scope, work, attempt + 1);
  }
}

/**
 * Creates a reusable `RetryPolicy` that runs callbacks with bounded
 * exponential backoff, jitter, and abort cancellation.
 *
 * @param options Optional attempt limit, backoff timing, jitter mode, `signal`, and hooks.
 * @returns A new `RetryPolicy` instance.
 * @throws `RangeError` when attempt count, delay, multiplier, or jitter options are invalid.
 *
 * @example
 * ```ts
 * import { createRetryPolicy, RETRY_JITTER } from "ttunlov:async/retry";
 *
 * const policy = createRetryPolicy({
 *   maximumAttempts: 4,
 *   initialDelayMilliseconds: 100,
 *   jitter: RETRY_JITTER.full,
 * });
 *
 * const value = await policy.run(async ({ attempt }) => `ok-${attempt}`);
 * console.log(value);
 * ```
 */
export function createRetryPolicy(options?: RetryPolicyOptions): RetryPolicy {
  const policy = validateRetryOptions(options);

  return {
    async run<ValueType>(
      work: (context: RetryAttemptContext) => Promise<ValueType> | ValueType,
      runOptions?: RetryPolicyRunOptions,
    ): Promise<ValueType> {
      using runScope = createAbortScope({ signal: [policy.signal, runOptions?.signal] });
      return await executeAttempt(policy, runScope, work, 1);
    },
  };
}
