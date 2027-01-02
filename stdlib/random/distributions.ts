/**
 * Samples non-uniform probability
 * distributions (`normal`, `logNormal`, `vonMises`, `triangular`,
 * `exponential`, `binomial`, `geometric`, `hypergeometric`, `beta`, `gamma`,
 * `pareto`, `weibull`) using any {@link RandomEngine}.
 *
 * @module ttunlov:random/distributions
 */

import type { RandomEngine } from "ttunlov:random/types";
import type { UniformRandom } from "ttunlov:random/uniform";
import { DEFAULT_CHACHA12_ENGINE } from "ttunlov:random/_internal/defaults";
import { createUniformRandom } from "ttunlov:random/uniform";

const TWO_PI = Math.PI * 2;

/**
 * Non-uniform probability distribution samplers bound to a {@link RandomEngine}.
 *
 * @example
 * ```ts
 * import type { DistributionRandom } from "ttunlov:random/distributions";
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 * import { createDistributionRandom } from "ttunlov:random/distributions";
 *
 * const distributions: DistributionRandom = createDistributionRandom(
 *   createChaCha12Engine({ seed: 42 }),
 * );
 * const value = distributions.normal(0, 1);
 * ```
 */
export interface DistributionRandom {
  /** Underlying raw bit engine. */
  readonly engine: Readonly<RandomEngine>;
  /** Gaussian / normal distribution (defaults: `mean = 0`, `standardDeviation = 1`). */
  normal(mean?: number, standardDeviation?: number): number;
  /** Log-normal distribution (defaults: `mean = 0`, `standardDeviation = 1`). */
  logNormal(mean?: number, standardDeviation?: number): number;
  /** Circular von Mises distribution (defaults: `mean = 0`, `kappa = 0`). */
  vonMises(mean?: number, kappa?: number): number;
  /** Triangular distribution over `[minimum, maximum]` with peak `mode`. */
  triangular(minimum?: number, maximum?: number, mode?: number): number;
  /** Exponential distribution with rate `lambda > 0` (defaults to `1`). */
  exponential(lambda?: number): number;
  /** Binomial distribution: number of successes in `trials` with probability `probability`. */
  binomial(trials: number, probability?: number): number;
  /** Geometric distribution: number of failures before first success with probability `probability`. */
  geometric(probability?: number): number;
  /** Hypergeometric distribution: successes in `sampleSize` draws without replacement. */
  hypergeometric(sampleSize: number, populationSize: number, successCount: number): number;
  /** Beta distribution with shape parameters `alpha > 0` and `beta > 0`. */
  beta(alpha: number, beta: number): number;
  /** Gamma distribution with shape `alpha > 0` and scale `beta > 0`. */
  gamma(alpha: number, beta: number): number;
  /** Pareto distribution with shape `alpha > 0` (returns values `>= 1`). */
  pareto(alpha: number): number;
  /** Weibull distribution with shape `alpha > 0` and scale `beta > 0`. */
  weibull(alpha: number, beta: number): number;
}

function sampleOpenUnit(uniform: Readonly<UniformRandom>): number {
  let value = uniform.random();
  while (value === 0) {
    value = uniform.random();
  }
  return value;
}

function sampleVonMises(uniform: Readonly<UniformRandom>, mean: number, kappa: number): number {
  if (!Number.isFinite(mean) || !Number.isFinite(kappa) || kappa < 0) {
    throw new RangeError("Expected finite mean and non-negative kappa");
  }
  if (kappa <= 1e-6) {
    return TWO_PI * uniform.random();
  }
  // Best & Fisher (1979) algorithm.
  const tau = 1 + Math.sqrt(1 + 4 * kappa * kappa);
  const rho = (tau - Math.sqrt(2 * tau)) / (2 * kappa);
  const ratio = (1 + rho * rho) / (2 * rho);

  while (true) {
    const uniformA = uniform.random();
    const cosine = Math.cos(Math.PI * uniformA);
    const candidate = (1 + ratio * cosine) / (ratio + cosine);
    const acceptance = kappa * (ratio - candidate);
    const uniformB = uniform.random();
    if (
      acceptance * (2 - acceptance) - uniformB > 0 ||
      Math.log(acceptance / uniformB) + 1 - acceptance >= 0
    ) {
      const sign = uniform.random() > 0.5 ? 1 : -1;
      const angle = (mean + sign * Math.acos(Math.max(-1, Math.min(1, candidate)))) % TWO_PI;
      return angle < 0 ? angle + TWO_PI : angle;
    }
  }
}

function sampleTriangular(
  uniform: Readonly<UniformRandom>,
  minimum: number,
  maximum: number,
  mode?: number,
): number {
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum > maximum) {
    throw new RangeError("Expected finite minimum <= maximum");
  }
  const peak = mode ?? (minimum + maximum) / 2;
  if (!Number.isFinite(peak) || peak < minimum || peak > maximum) {
    throw new RangeError("Expected mode within [minimum, maximum]");
  }
  if (minimum === maximum) {
    return minimum;
  }
  const unit = uniform.random();
  const split = (peak - minimum) / (maximum - minimum);
  if (unit < split) {
    return minimum + Math.sqrt(unit * (maximum - minimum) * (peak - minimum));
  }
  return maximum - Math.sqrt((1 - unit) * (maximum - minimum) * (maximum - peak));
}

function sampleBinomial(
  uniform: Readonly<UniformRandom>,
  trials: number,
  probability: number,
): number {
  if (!Number.isInteger(trials) || trials < 0) {
    throw new RangeError("Expected non-negative integer trials");
  }
  if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
    throw new RangeError("Expected probability in [0, 1]");
  }
  let successes = 0;
  for (let index = 0; index < trials; index += 1) {
    if (uniform.random() < probability) {
      successes += 1;
    }
  }
  return successes;
}

function sampleHypergeometric(
  uniform: Readonly<UniformRandom>,
  sampleSize: number,
  populationSize: number,
  successCount: number,
): number {
  if (
    !Number.isInteger(sampleSize) ||
    !Number.isInteger(populationSize) ||
    !Number.isInteger(successCount) ||
    populationSize < 0 ||
    successCount < 0 ||
    successCount > populationSize ||
    sampleSize < 0 ||
    sampleSize > populationSize
  ) {
    throw new RangeError("Invalid hypergeometric parameters");
  }
  let remainingPopulation = populationSize;
  let remainingSuccesses = successCount;
  let drawnSuccesses = 0;
  for (let draw = 0; draw < sampleSize && remainingSuccesses > 0; draw += 1) {
    if (uniform.random() * remainingPopulation < remainingSuccesses) {
      drawnSuccesses += 1;
      remainingSuccesses -= 1;
    }
    remainingPopulation -= 1;
  }
  return drawnSuccesses;
}

function sampleGamma(
  uniform: Readonly<UniformRandom>,
  standardNormal: () => number,
  alpha: number,
  betaParameter: number,
): number {
  if (
    !Number.isFinite(alpha) ||
    alpha <= 0 ||
    !Number.isFinite(betaParameter) ||
    betaParameter <= 0
  ) {
    throw new RangeError("Expected positive finite alpha and beta");
  }
  // Marsaglia & Tsang (2000) method.
  if (alpha < 1) {
    return (
      sampleGamma(uniform, standardNormal, alpha + 1, betaParameter) *
      sampleOpenUnit(uniform) ** (1 / alpha)
    );
  }
  const shapeD = alpha - 1 / 3;
  const shapeC = 1 / Math.sqrt(9 * shapeD);
  while (true) {
    let normalSample = standardNormal();
    let cubicFactor = 1 + shapeC * normalSample;
    while (cubicFactor <= 0) {
      normalSample = standardNormal();
      cubicFactor = 1 + shapeC * normalSample;
    }
    const cubed = cubicFactor * cubicFactor * cubicFactor;
    const unit = sampleOpenUnit(uniform);
    if (
      unit < 1 - 0.0331 * normalSample * normalSample * normalSample * normalSample ||
      Math.log(unit) < 0.5 * normalSample * normalSample + shapeD * (1 - cubed + Math.log(cubed))
    ) {
      return shapeD * cubed * betaParameter;
    }
  }
}

function sampleWeibull(
  uniform: Readonly<UniformRandom>,
  alpha: number,
  betaParameter: number,
): number {
  if (
    !Number.isFinite(alpha) ||
    alpha <= 0 ||
    !Number.isFinite(betaParameter) ||
    betaParameter <= 0
  ) {
    throw new RangeError("Expected positive finite alpha and beta");
  }
  return betaParameter * (-Math.log(sampleOpenUnit(uniform))) ** (1 / alpha);
}

/**
 * Creates a {@link DistributionRandom} sampler bound to `engine`.
 *
 * Defaults to a shared auto-seeded ChaCha12 engine when `engine` is omitted.
 *
 * @param engine Optional {@link RandomEngine} providing raw bits.
 * @returns A {@link DistributionRandom} handle.
 *
 * @example
 * ```ts
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 * import { createDistributionRandom } from "ttunlov:random/distributions";
 *
 * const distributions = createDistributionRandom(createChaCha12Engine({ seed: 7 }));
 * const sample = distributions.normal(100, 15);
 * ```
 */
export function createDistributionRandom(
  engine: Readonly<RandomEngine> = DEFAULT_CHACHA12_ENGINE,
): DistributionRandom {
  const uniform = createUniformRandom(engine);
  let spareNormal: number | null = null;

  function standardNormal(): number {
    if (spareNormal !== null) {
      const cached = spareNormal;
      spareNormal = null;
      return cached;
    }
    while (true) {
      const coordinateX = uniform.random() * 2 - 1;
      const coordinateY = uniform.random() * 2 - 1;
      const radiusSquared = coordinateX * coordinateX + coordinateY * coordinateY;
      if (radiusSquared > 0 && radiusSquared < 1) {
        const multiplier = Math.sqrt((-2 * Math.log(radiusSquared)) / radiusSquared);
        spareNormal = coordinateY * multiplier;
        return coordinateX * multiplier;
      }
    }
  }

  function normal(mean = 0, standardDeviation = 1): number {
    if (!Number.isFinite(mean) || !Number.isFinite(standardDeviation) || standardDeviation < 0) {
      throw new RangeError("Expected finite mean and non-negative standardDeviation");
    }
    return mean + standardDeviation * standardNormal();
  }

  function logNormal(mean = 0, standardDeviation = 1): number {
    return Math.exp(normal(mean, standardDeviation));
  }

  function vonMises(mean = 0, kappa = 0): number {
    return sampleVonMises(uniform, mean, kappa);
  }

  function triangular(minimum = 0, maximum = 1, mode?: number): number {
    return sampleTriangular(uniform, minimum, maximum, mode);
  }

  function exponential(lambda = 1): number {
    if (!Number.isFinite(lambda) || lambda <= 0) {
      throw new RangeError("Expected positive finite lambda");
    }
    return -Math.log(sampleOpenUnit(uniform)) / lambda;
  }

  function binomial(trials: number, probability = 0.5): number {
    return sampleBinomial(uniform, trials, probability);
  }

  function geometric(probability = 0.5): number {
    if (!Number.isFinite(probability) || probability <= 0 || probability > 1) {
      throw new RangeError("Expected probability in (0, 1]");
    }
    if (probability === 1) {
      return 0;
    }
    return Math.floor(Math.log(sampleOpenUnit(uniform)) / Math.log(1 - probability));
  }

  function hypergeometric(
    sampleSize: number,
    populationSize: number,
    successCount: number,
  ): number {
    return sampleHypergeometric(uniform, sampleSize, populationSize, successCount);
  }

  function gamma(alpha: number, betaParameter: number): number {
    return sampleGamma(uniform, standardNormal, alpha, betaParameter);
  }

  function beta(alpha: number, betaParameter: number): number {
    const sampleX = gamma(alpha, 1);
    const sampleY = gamma(betaParameter, 1);
    return sampleX / (sampleX + sampleY);
  }

  function pareto(alpha: number): number {
    if (!Number.isFinite(alpha) || alpha <= 0) {
      throw new RangeError("Expected positive finite alpha");
    }
    return sampleOpenUnit(uniform) ** (-1 / alpha);
  }

  function weibull(alpha: number, betaParameter: number): number {
    return sampleWeibull(uniform, alpha, betaParameter);
  }

  return {
    engine,
    normal,
    logNormal,
    vonMises,
    triangular,
    exponential,
    binomial,
    geometric,
    hypergeometric,
    beta,
    gamma,
    pareto,
    weibull,
  };
}

const defaultDistributionRandom: DistributionRandom =
  /* #__PURE__ */ createDistributionRandom(DEFAULT_CHACHA12_ENGINE);

/**
 * Samples a normal / Gaussian distribution using the default ChaCha12 engine.
 *
 * @param mean Distribution mean.
 * @param standardDeviation Non-negative standard deviation.
 * @returns Sampled finite number.
 *
 * @example
 * ```ts
 * import { normal } from "ttunlov:random/distributions";
 *
 * const value = normal(0, 1);
 * ```
 */
export const normal: DistributionRandom["normal"] = (mean, standardDeviation) =>
  defaultDistributionRandom.normal(mean, standardDeviation);

/**
 * Samples a log-normal distribution using the default ChaCha12 engine.
 *
 * @param mean Mean of the underlying normal distribution.
 * @param standardDeviation Non-negative standard deviation of the underlying normal distribution.
 * @returns Sampled positive number.
 *
 * @example
 * ```ts
 * import { logNormal } from "ttunlov:random/distributions";
 *
 * const value = logNormal(0, 1);
 * ```
 */
export const logNormal: DistributionRandom["logNormal"] = (mean, standardDeviation) =>
  defaultDistributionRandom.logNormal(mean, standardDeviation);

/**
 * Samples a circular von Mises distribution using the default ChaCha12 engine.
 *
 * @param mean Mean angle in radians.
 * @param kappa Non-negative concentration parameter.
 * @returns Sampled angle in radians.
 *
 * @example
 * ```ts
 * import { vonMises } from "ttunlov:random/distributions";
 *
 * const angle = vonMises(0, 2);
 * ```
 */
export const vonMises: DistributionRandom["vonMises"] = (mean, kappa) =>
  defaultDistributionRandom.vonMises(mean, kappa);

/**
 * Samples a triangular distribution using the default ChaCha12 engine.
 *
 * @param low Lower bound.
 * @param high Upper bound.
 * @param mode Optional peak value within `[low, high]`.
 * @returns Sampled number within `[low, high]`.
 *
 * @example
 * ```ts
 * import { triangular } from "ttunlov:random/distributions";
 *
 * const value = triangular(0, 10, 3);
 * ```
 */
export const triangular: DistributionRandom["triangular"] = (low, high, mode) =>
  defaultDistributionRandom.triangular(low, high, mode);

/**
 * Samples an exponential distribution using the default ChaCha12 engine.
 *
 * @param lambda Positive rate parameter.
 * @returns Sampled non-negative number.
 *
 * @example
 * ```ts
 * import { exponential } from "ttunlov:random/distributions";
 *
 * const delay = exponential(1.5);
 * ```
 */
export const exponential: DistributionRandom["exponential"] = (lambda) =>
  defaultDistributionRandom.exponential(lambda);

/**
 * Samples a binomial distribution using the default ChaCha12 engine.
 *
 * @param trials Non-negative integer number of trials.
 * @param probability Success probability in `[0, 1]`.
 * @returns Sampled success count.
 *
 * @example
 * ```ts
 * import { binomial } from "ttunlov:random/distributions";
 *
 * const hits = binomial(10, 0.5);
 * ```
 */
export const binomial: DistributionRandom["binomial"] = (trials, probability) =>
  defaultDistributionRandom.binomial(trials, probability);

/**
 * Samples a geometric distribution using the default ChaCha12 engine.
 *
 * @param probability Success probability in `(0, 1]`.
 * @returns Sampled number of trials until the first success.
 *
 * @example
 * ```ts
 * import { geometric } from "ttunlov:random/distributions";
 *
 * const failures = geometric(0.25);
 * ```
 */
export const geometric: DistributionRandom["geometric"] = (probability) =>
  defaultDistributionRandom.geometric(probability);

/**
 * Samples a hypergeometric distribution using the default ChaCha12 engine.
 *
 * @param sampleSize Number of draws without replacement.
 * @param populationSize Total population size.
 * @param successCount Number of success items in the population.
 * @returns Sampled count of successes in the draw.
 *
 * @example
 * ```ts
 * import { hypergeometric } from "ttunlov:random/distributions";
 *
 * const aces = hypergeometric(5, 52, 4);
 * ```
 */
export const hypergeometric: DistributionRandom["hypergeometric"] = (
  sampleSize,
  populationSize,
  successCount,
) => defaultDistributionRandom.hypergeometric(sampleSize, populationSize, successCount);

/**
 * Samples a beta distribution using the default ChaCha12 engine.
 *
 * @param alpha Positive shape parameter.
 * @param beta Positive shape parameter.
 * @returns Sampled number in `[0, 1]`.
 *
 * @example
 * ```ts
 * import { beta } from "ttunlov:random/distributions";
 *
 * const value = beta(2, 5);
 * ```
 */
export const beta: DistributionRandom["beta"] = (alpha, betaParam) =>
  defaultDistributionRandom.beta(alpha, betaParam);

/**
 * Samples a gamma distribution using the default ChaCha12 engine.
 *
 * @param alpha Positive shape parameter.
 * @param beta Positive scale parameter.
 * @returns Sampled positive number.
 *
 * @example
 * ```ts
 * import { gamma } from "ttunlov:random/distributions";
 *
 * const value = gamma(2, 1);
 * ```
 */
export const gamma: DistributionRandom["gamma"] = (alpha, betaParam) =>
  defaultDistributionRandom.gamma(alpha, betaParam);

/**
 * Samples a Pareto distribution using the default ChaCha12 engine.
 *
 * @param alpha Positive shape parameter.
 * @returns Sampled number greater than or equal to `1`.
 *
 * @example
 * ```ts
 * import { pareto } from "ttunlov:random/distributions";
 *
 * const value = pareto(2);
 * ```
 */
export const pareto: DistributionRandom["pareto"] = (alpha) =>
  defaultDistributionRandom.pareto(alpha);

/**
 * Samples a Weibull distribution using the default ChaCha12 engine.
 *
 * @param alpha Positive shape parameter.
 * @param beta Positive scale parameter.
 * @returns Sampled non-negative number.
 *
 * @example
 * ```ts
 * import { weibull } from "ttunlov:random/distributions";
 *
 * const value = weibull(1.5, 1);
 * ```
 */
export const weibull: DistributionRandom["weibull"] = (alpha, betaParam) =>
  defaultDistributionRandom.weibull(alpha, betaParam);
