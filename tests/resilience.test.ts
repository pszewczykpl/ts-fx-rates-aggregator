import * as assert from "assert";
import * as http from "http";
import { AddressInfo } from "net";
import { ResilientHttpClient } from "../src/http/resilientClient";
import { CircuitBreaker, CircuitOpenError } from "../src/resilience/circuitBreaker";
import { TestCase } from "./harness";

function listen(server: http.Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolve("http://127.0.0.1:" + addr.port);
    });
  });
}

function close(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

export const resilienceTests: TestCase[] = [
  {
    name: "circuit breaker opens on threshold and transitions to half-open after cooldown",
    fn: async () => {
      let now = 1000;
      const breaker = new CircuitBreaker("test-provider", {
        failureThreshold: 2,
        cooldownMs: 5000,
        now: () => now,
      });

      assert.strictEqual(breaker.getState(), "CLOSED");
      await assert.rejects(() => breaker.execute(() => Promise.reject(new Error("boom 1"))));
      assert.strictEqual(breaker.getState(), "CLOSED");
      await assert.rejects(() => breaker.execute(() => Promise.reject(new Error("boom 2"))));
      assert.strictEqual(breaker.getState(), "OPEN");

      await assert.rejects(
        () => breaker.execute(() => Promise.resolve("ignored")),
        CircuitOpenError
      );

      now += 5001;
      assert.strictEqual(breaker.getState(), "HALF_OPEN");
      const val = await breaker.execute(() => Promise.resolve("recovered"));
      assert.strictEqual(val, "recovered");
      assert.strictEqual(breaker.getState(), "CLOSED");
    },
  },
  {
    name: "resilient client retries on 429 and 503 then succeeds",
    fn: async () => {
      let calls = 0;
      const server = http.createServer((_req, res) => {
        calls += 1;
        if (calls === 1) {
          res.writeHead(429, { "Retry-After": "0" });
          res.end("rate limited");
          return;
        }
        if (calls === 2) {
          res.writeHead(503);
          res.end("unavailable");
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
      const baseUrl = await listen(server);
      try {
        const client = new ResilientHttpClient({ maxRetries: 3, baseDelayMs: 10 });
        const res = await client.request(baseUrl + "/ping");
        assert.strictEqual(res.statusCode, 200);
        assert.strictEqual(calls, 3);
      } finally {
        await close(server);
      }
    },
  },
  {
    name: "resilient client sends If-None-Match and serves cached body on 304",
    fn: async () => {
      let sawIfNoneMatch = false;
      const server = http.createServer((req, res) => {
        if (req.headers["if-none-match"] === '"v1-etag"') {
          sawIfNoneMatch = true;
          res.writeHead(304, { ETag: '"v1-etag"' });
          res.end();
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json", ETag: '"v1-etag"' });
        res.end(JSON.stringify({ rate: 4.65 }));
      });
      const baseUrl = await listen(server);
      try {
        const client = new ResilientHttpClient({ maxRetries: 1, baseDelayMs: 10 });
        const first = await client.request(baseUrl + "/rate", { cacheTtlMs: 0 });
        assert.strictEqual(first.fromCache, false);
        assert.strictEqual(JSON.parse(first.body).rate, 4.65);

        const second = await client.request(baseUrl + "/rate", { cacheTtlMs: 0 });
        assert.strictEqual(sawIfNoneMatch, true);
        assert.strictEqual(second.fromCache, true);
        assert.strictEqual(JSON.parse(second.body).rate, 4.65);
      } finally {
        await close(server);
      }
    },
  },
];
