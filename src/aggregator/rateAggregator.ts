import { RateProvider } from "../providers/provider";
import { CircuitBreaker, CircuitBreakerOptions } from "../resilience/circuitBreaker";
import { AggregatedRate, RateQuote } from "../types";

export class RateAggregator {
  private readonly providers: RateProvider[];
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(providers: RateProvider[], breakerOpts?: CircuitBreakerOptions) {
    this.providers = providers;
    const opts: CircuitBreakerOptions = breakerOpts ?? {
      failureThreshold: 3,
      cooldownMs: 30000,
    };
    for (const p of providers) {
      this.breakers.set(p.name, new CircuitBreaker(p.name, opts));
    }
  }

  public getCircuitState(providerName: string): string {
    const breaker = this.breakers.get(providerName);
    return breaker ? breaker.getState() : "UNKNOWN";
  }

  public async getRate(base: string, quote: string): Promise<AggregatedRate> {
    const b = base.toUpperCase();
    const q = quote.toUpperCase();
    const eligible = this.providers.filter((p) => p.supportsPair(b, q));
    if (eligible.length === 0) {
      throw new Error("No provider supports pair " + b + "/" + q);
    }

    const quotes: RateQuote[] = [];
    const failedProviders: string[] = [];

    await Promise.all(
      eligible.map(async (provider) => {
        const breaker = this.breakers.get(provider.name)!;
        try {
          const result = await breaker.execute(() => provider.fetchRate(b, q));
          quotes.push(result);
        } catch {
          failedProviders.push(provider.name);
        }
      })
    );

    if (quotes.length === 0) {
      throw new Error("All providers failed for " + b + "/" + q + ": " + failedProviders.join(", "));
    }

    const sorted = quotes.map((item) => item.rate).sort((x, y) => x - y);
    const mid = Math.floor(sorted.length / 2);
    const rawMedian = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    const consensusRate = Math.round(rawMedian * 1e6) / 1e6;

    return {
      base: b,
      quote: q,
      consensusRate,
      quotes,
      failedProviders,
      stale: quotes.every((item) => item.fromCache),
      computedAt: new Date().toISOString(),
    };
  }
}
