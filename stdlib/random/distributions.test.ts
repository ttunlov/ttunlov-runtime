import { createChaCha12Engine } from "ttunlov:random/chacha12";
import {
  beta,
  binomial,
  createDistributionRandom,
  exponential,
  gamma,
  geometric,
  hypergeometric,
  logNormal,
  normal,
  pareto,
  triangular,
  vonMises,
  weibull,
} from "ttunlov:random/distributions";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const TWO_PI = Math.PI * 2;

describe("ttunlov:random/distributions", () => {
  test("samples all 12 distributions reproducibly within their mathematical domains", () => {
    const first = createDistributionRandom(createChaCha12Engine({ seed: 314159 }));
    const second = createDistributionRandom(createChaCha12Engine({ seed: 314159 }));

    for (let iteration = 0; iteration < 20; iteration += 1) {
      const normalValue = first.normal(10, 2);
      expect(Number.isFinite(normalValue)).toBe(true);
      expect(normalValue).toBe(second.normal(10, 2));

      const logNormalValue = first.logNormal(0, 0.5);
      expect(logNormalValue).toBeGreaterThan(0);
      expect(logNormalValue).toBe(second.logNormal(0, 0.5));

      const vonMisesValue = first.vonMises(1.0, 2.5);
      expect(vonMisesValue).toBeGreaterThanOrEqual(0);
      expect(vonMisesValue).toBeLessThan(TWO_PI);
      expect(vonMisesValue).toBe(second.vonMises(1.0, 2.5));

      const triangularValue = first.triangular(2, 8, 4);
      expect(triangularValue).toBeGreaterThanOrEqual(2);
      expect(triangularValue).toBeLessThanOrEqual(8);
      expect(triangularValue).toBe(second.triangular(2, 8, 4));

      const exponentialValue = first.exponential(1.5);
      expect(exponentialValue).toBeGreaterThanOrEqual(0);
      expect(exponentialValue).toBe(second.exponential(1.5));

      const binomialValue = first.binomial(12, 0.4);
      expect(Number.isInteger(binomialValue)).toBe(true);
      expect(binomialValue).toBeGreaterThanOrEqual(0);
      expect(binomialValue).toBeLessThanOrEqual(12);
      expect(binomialValue).toBe(second.binomial(12, 0.4));

      const geometricValue = first.geometric(0.3);
      expect(Number.isInteger(geometricValue)).toBe(true);
      expect(geometricValue).toBeGreaterThanOrEqual(0);
      expect(geometricValue).toBe(second.geometric(0.3));

      const hypergeometricValue = first.hypergeometric(5, 52, 4);
      expect(Number.isInteger(hypergeometricValue)).toBe(true);
      expect(hypergeometricValue).toBeGreaterThanOrEqual(0);
      expect(hypergeometricValue).toBeLessThanOrEqual(4);
      expect(hypergeometricValue).toBe(second.hypergeometric(5, 52, 4));

      const betaValue = first.beta(0.5, 2.5);
      expect(betaValue).toBeGreaterThanOrEqual(0);
      expect(betaValue).toBeLessThanOrEqual(1);
      expect(betaValue).toBe(second.beta(0.5, 2.5));

      const gammaValue = first.gamma(2.5, 1.5);
      expect(gammaValue).toBeGreaterThan(0);
      expect(gammaValue).toBe(second.gamma(2.5, 1.5));

      const paretoValue = first.pareto(2);
      expect(paretoValue).toBeGreaterThanOrEqual(1);
      expect(paretoValue).toBe(second.pareto(2));

      const weibullValue = first.weibull(1.5, 2);
      expect(weibullValue).toBeGreaterThanOrEqual(0);
      expect(weibullValue).toBe(second.weibull(1.5, 2));
    }
  });

  test("exposes top-level defaults and validates invalid parameters", () => {
    expect(Number.isFinite(normal())).toBe(true);
    expect(logNormal()).toBeGreaterThan(0);
    expect(vonMises()).toBeGreaterThanOrEqual(0);
    expect(triangular(0, 1)).toBeGreaterThanOrEqual(0);
    expect(exponential()).toBeGreaterThanOrEqual(0);
    expect(binomial(5, 0.5)).toBeGreaterThanOrEqual(0);
    expect(geometric(1)).toBe(0);
    expect(hypergeometric(3, 10, 4)).toBeGreaterThanOrEqual(0);
    expect(beta(2, 2)).toBeGreaterThanOrEqual(0);
    expect(gamma(1, 1)).toBeGreaterThan(0);
    expect(pareto(3)).toBeGreaterThanOrEqual(1);
    expect(weibull(1, 1)).toBeGreaterThanOrEqual(0);

    expect(() => normal(0, -1)).toThrow(RangeError);
    expect(() => vonMises(0, -1)).toThrow(RangeError);
    expect(() => triangular(5, 2)).toThrow(RangeError);
    expect(() => triangular(0, 10, 12)).toThrow(RangeError);
    expect(() => exponential(0)).toThrow(RangeError);
    expect(() => binomial(-1, 0.5)).toThrow(RangeError);
    expect(() => geometric(0)).toThrow(RangeError);
    expect(() => hypergeometric(11, 10, 4)).toThrow(RangeError);
    expect(() => gamma(0, 1)).toThrow(RangeError);
    expect(() => pareto(0)).toThrow(RangeError);
    expect(() => weibull(1, 0)).toThrow(RangeError);
  });
});
