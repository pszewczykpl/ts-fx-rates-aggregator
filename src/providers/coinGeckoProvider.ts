import { HttpClientError, ResilientHttpClient } from "../http/resilientClient";
import { RateQuote } from "../types";
import { RateProvider } from "./provider";

const SYMBOL_TO_ID: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
};

export class CoinGeckoProvider implements RateProvider {
  public readonly name = "coingecko";
  private readonly baseUrl: string;
  private readonly client: ResilientHttpClient;
  private readonly cacheTtlMs: number;

  constructor(client: ResilientHttpClient, baseUrl = "https://api.coingecko.com", cacheTtlMs = 15000) {
    this.client = client;
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.cacheTtlMs = cacheTtlMs;
  }

  public supportsPair(base: string, _quote: string): boolean {
    return Object.prototype.hasOwnProperty.call(SYMBOL_TO_ID, base.toUpperCase());
  }

  public async fetchRate(base: string, quote: string): Promise<RateQuote> {
    const b = base.toUpperCase();
    const q = quote.toUpperCase();
    const coinId = SYMBOL_TO_ID[b];
    if (!coinId) {
      throw new Error("Unsupported crypto symbol: " + b);
    }

    const vsCurrency = q.toLowerCase();
    const url =
      this.baseUrl +
      "/api/v3/simple/price?ids=" +
      encodeURIComponent(coinId) +
      "&vs_currencies=" +
      encodeURIComponent(vsCurrency);

    const res = await this.client.request(url, {
      headers: { Accept: "application/json" },
      cacheTtlMs: this.cacheTtlMs,
    });

    if (res.statusCode !== 200) {
      throw new HttpClientError("CoinGecko returned HTTP " + res.statusCode, res.statusCode);
    }

    const payload = JSON.parse(res.body) as Record<string, Record<string, number>>;
    const rate = payload[coinId]?.[vsCurrency];
    if (typeof rate !== "number" || rate <= 0) {
      throw new Error("Invalid CoinGecko rate payload");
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
