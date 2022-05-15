import { HttpClientError, ResilientHttpClient } from "../http/resilientClient";
import { RateQuote } from "../types";
import { RateProvider } from "./provider";

interface NbpRateResponse {
  table: string;
  currency: string;
  code: string;
  rates: Array<{ no: string; effectiveDate: string; mid: number }>;
}

export class NbpProvider implements RateProvider {
  public readonly name = "nbp";
  private readonly baseUrl: string;
  private readonly client: ResilientHttpClient;
  private readonly cacheTtlMs: number;

  constructor(client: ResilientHttpClient, baseUrl = "https://api.nbp.pl", cacheTtlMs = 30000) {
    this.client = client;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.cacheTtlMs = cacheTtlMs;
  }

  public supportsPair(base: string, quote: string): boolean {
    const b = base.toUpperCase();
    const q = quote.toUpperCase();
    return (b !== "PLN" && q === "PLN") || (b === "PLN" && q !== "PLN");
  }

  public async fetchRate(base: string, quote: string): Promise<RateQuote> {
    const b = base.toUpperCase();
    const q = quote.toUpperCase();
    if (!this.supportsPair(b, q)) {
      throw new Error("NBP provider only supports pairs against PLN");
    }

    const foreign = b === "PLN" ? q : b;
    const url = this.baseUrl + "/api/exchangerates/rates/a/" + encodeURIComponent(foreign) + "/?format=json";
    const res = await this.client.request(url, {
      headers: { Accept: "application/json" },
      cacheTtlMs: this.cacheTtlMs,
    });

    if (res.statusCode !== 200) {
      throw new HttpClientError("NBP returned HTTP " + res.statusCode, res.statusCode);
    }

    const payload = JSON.parse(res.body) as NbpRateResponse;
    const mid = payload.rates?.[0]?.mid;
    if (typeof mid !== "number" || mid <= 0) {
      throw new Error("Invalid NBP rate payload");
    }

    const rate = b === "PLN" ? 1 / mid : mid;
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
