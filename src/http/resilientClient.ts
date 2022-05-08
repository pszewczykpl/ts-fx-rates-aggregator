import * as http from "http";
import * as https from "https";
import { URL } from "url";

export interface HttpRequestOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  cacheTtlMs?: number;
}

export interface HttpResponseData {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  fromCache: boolean;
}

interface CacheEntry {
  body: string;
  headers: Record<string, string>;
  etag?: string;
  expiresAt: number;
}

export class HttpClientError extends Error {
  public readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = "HttpClientError";
    this.statusCode = statusCode;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ResilientHttpClient {
  private readonly defaultTimeoutMs: number;
  private readonly defaultMaxRetries: number;
  private readonly defaultBaseDelayMs: number;
  private readonly defaultCacheTtlMs: number;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(opts?: {
    timeoutMs?: number;
    maxRetries?: number;
    baseDelayMs?: number;
    cacheTtlMs?: number;
  }) {
    this.defaultTimeoutMs = opts?.timeoutMs ?? 4000;
    this.defaultMaxRetries = opts?.maxRetries ?? 3;
    this.defaultBaseDelayMs = opts?.baseDelayMs ?? 50;
    this.defaultCacheTtlMs = opts?.cacheTtlMs ?? 0;
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public async request(urlStr: string, opts: HttpRequestOptions = {}): Promise<HttpResponseData> {
    const method = opts.method ?? "GET";
    const timeoutMs = opts.timeoutMs ?? this.defaultTimeoutMs;
    const maxRetries = opts.maxRetries ?? this.defaultMaxRetries;
    const baseDelayMs = opts.baseDelayMs ?? this.defaultBaseDelayMs;
    const cacheTtlMs = opts.cacheTtlMs ?? this.defaultCacheTtlMs;

    const now = Date.now();
    const cached = method === "GET" ? this.cache.get(urlStr) : undefined;
    if (cached && cached.expiresAt > now) {
      return {
        statusCode: 200,
        headers: { ...cached.headers },
        body: cached.body,
        fromCache: true,
      };
    }

    const reqHeaders: Record<string, string> = { ...(opts.headers ?? {}) };
    if (method === "GET" && cached?.etag) {
      reqHeaders["If-None-Match"] = cached.etag;
    }

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const res = await this.rawRequest(urlStr, method, reqHeaders, opts.body, timeoutMs);

        if (res.statusCode === 304 && cached) {
          cached.expiresAt = Date.now() + cacheTtlMs;
          return {
            statusCode: 200,
            headers: { ...cached.headers, ...res.headers },
            body: cached.body,
            fromCache: true,
          };
        }

        if (this.isRetryableStatus(res.statusCode) && attempt < maxRetries) {
          const retryAfterMs = this.parseRetryAfterMs(res.headers["retry-after"]);
          const delay = retryAfterMs ?? this.computeBackoff(attempt, baseDelayMs);
          await sleep(delay);
          continue;
        }

        if (method === "GET" && res.statusCode === 200 && (cacheTtlMs > 0 || res.headers["etag"])) {
          this.cache.set(urlStr, {
            body: res.body,
            headers: res.headers,
            etag: res.headers["etag"],
            expiresAt: Date.now() + cacheTtlMs,
          });
        }

        return {
          statusCode: res.statusCode,
          headers: res.headers,
          body: res.body,
          fromCache: false,
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxRetries) {
          await sleep(this.computeBackoff(attempt, baseDelayMs));
          continue;
        }
      }
    }

    throw lastError ?? new HttpClientError("HTTP request failed after retries");
  }

  private isRetryableStatus(status: number): boolean {
    return status === 429 || status === 502 || status === 503 || status === 504;
  }

  private parseRetryAfterMs(headerVal: string | undefined): number | null {
    if (!headerVal) return null;
    const secs = Number(headerVal);
    if (!Number.isNaN(secs) && secs >= 0) {
      return Math.min(secs * 1000, 2000);
    }
    return null;
  }

  private computeBackoff(attempt: number, baseDelayMs: number): number {
    const exp = baseDelayMs * Math.pow(2, attempt);
    const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(exp * 0.25)));
    return exp + jitter;
  }

  private rawRequest(
    urlStr: string,
    method: "GET" | "POST",
    headers: Record<string, string>,
    body: string | undefined,
    timeoutMs: number
  ): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> {
    return new Promise((resolve, reject) => {
      const parsed = new URL(urlStr);
      const transport = parsed.protocol === "https:" ? https : http;
      const reqHeaders: Record<string, string> = { ...headers };
      if (body !== undefined) {
        reqHeaders["Content-Length"] = String(Buffer.byteLength(body, "utf8"));
      }

      const req = transport.request(
        {
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || undefined,
          path: parsed.pathname + parsed.search,
          method,
          headers: reqHeaders,
          timeout: timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer | string) => {
            chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
          });
          res.on("end", () => {
            const normalizedHeaders: Record<string, string> = {};
            for (const [k, v] of Object.entries(res.headers)) {
              if (typeof v === "string") {
                normalizedHeaders[k.toLowerCase()] = v;
              } else if (Array.isArray(v)) {
                normalizedHeaders[k.toLowerCase()] = v.join(", ");
              }
            }
            resolve({
              statusCode: res.statusCode ?? 0,
              headers: normalizedHeaders,
              body: Buffer.concat(chunks).toString("utf8"),
            });
          });
        }
      );

      req.on("timeout", () => {
        req.destroy(new HttpClientError("Request timed out after " + timeoutMs + "ms"));
      });
      req.on("error", (err) => reject(err));

      if (body !== undefined) {
        req.write(body);
      }
      req.end();
    });
  }
}
