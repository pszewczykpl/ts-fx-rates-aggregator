import { HttpClientError, ResilientHttpClient } from "../http/resilientClient";
import { RateQuote } from "../types";
import { RateProvider } from "./provider";

interface FrankfurterResponse {
  amount: number;
  base: string;
  date: string;
  rates: Record<string, number>;
}

export class FrankfurterProvider implements RateProvider {
  public readonly name = "frankfurter";
  private readonly baseUrl: string;
  private readonly client: ResilientHttpClient;
  private readonly cacheTtlMs: number;

  constructor(client: ResilientHttpClient, baseUrl = "https://api.frankfurter.app", cacheTtlMs = 30000) {
    this.client = client;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.cacheTtlMs = cacheTtlMs;
  }

  public supportsPair(base: string, quote: string): boolean {
    const crypto = new Set(["BTC", "ETH", "SOL"]);
    return !crypto.has(base.toUpperCase()) && !crypto.has(quote.toUpperCase());
  }

  public async fetchRate(base: string, quote: string): Promise<RateQuote> {
    const b = base.toUpperCase();
    const q = quote.toUpperCase();
    const url =
      this.baseUrl +
      "/latest?from=" +
      encodeURIComponent(b) +
      "&to=" +
      encodeURIComponent(q);

    const res = await this.client.request(url, {
      headers: { Accept: "application/json" },
      cacheTtlMs: this.cacheTtlMs,
    });

    if (res.statusCode !== 200) {
      throw new HttpClientError("Frankfurter returned HTTP " + res.statusCode, res.statusCode);
    }

    const payload = JSON.parse(res.body) as FrankfurterResponse;
    const rate = payload.rates?.[q];
    if (typeof rate !== "number" || rate <= 0) {
      throw new Error("Invalid Frankfurter rate payload");
    }

    return {
      provider: this.name,
      base: b,
      quote: q,
      rate,
      fetchedAt: new Date().toISOString(),
      fromCache: res.fromCache,
    };
  }
}
