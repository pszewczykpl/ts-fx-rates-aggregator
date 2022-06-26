import * as assert from "assert";
import * as fs from "fs";
import * as http from "http";
import * as os from "os";
import * as path from "path";
import { AddressInfo } from "net";
import { RateAggregator } from "../src/aggregator/rateAggregator";
import { verifyWebhookSignature, WebhookDispatcher } from "../src/alerts/webhookDispatcher";
import { ResilientHttpClient } from "../src/http/resilientClient";
import { CoinGeckoProvider } from "../src/providers/coinGeckoProvider";
import { FrankfurterProvider } from "../src/providers/frankfurterProvider";
import { NbpProvider } from "../src/providers/nbpProvider";
import { createApiServer } from "../src/server/apiServer";
import { SnapshotStore } from "../src/storage/snapshotStore";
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

export const integrationTests: TestCase[] = [
  {
    name: "aggregates NBP and Frankfurter EUR/PLN consensus rate and persists snapshot",
    fn: async () => {
      const nbpMock = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            table: "A",
            currency: "euro",
            code: "EUR",
            rates: [{ no: "120/A/NBP/2022", effectiveDate: "2022-06-24", mid: 4.7 }],
          })
        );
      });
      const ecbMock = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            amount: 1,
            base: "EUR",
            date: "2022-06-24",
            rates: { PLN: 4.74 },
          })
        );
      });

      const nbpUrl = await listen(nbpMock);
      const ecbUrl = await listen(ecbMock);
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fx-agg-"));

      try {
        const client = new ResilientHttpClient({ maxRetries: 1, baseDelayMs: 10 });
        const aggregator = new RateAggregator([
          new NbpProvider(client, nbpUrl, 0),
          new FrankfurterProvider(client, ecbUrl, 0),
        ]);
        const store = new SnapshotStore(tmpDir);
        const dispatcher = new WebhookDispatcher(client);
        const api = createApiServer({ aggregator, store, dispatcher });
        const apiUrl = await listen(api);

        try {
          const rateRes = await client.request(apiUrl + "/rates/EUR/PLN");
          assert.strictEqual(rateRes.statusCode, 200);
          const body = JSON.parse(rateRes.body);
          assert.strictEqual(body.rate.consensusRate, 4.72);
          assert.strictEqual(body.rate.quotes.length, 2);

          const histRes = await client.request(apiUrl + "/history?base=EUR&quote=PLN");
          assert.strictEqual(histRes.statusCode, 200);
          const hist = JSON.parse(histRes.body);
          assert.strictEqual(hist.count, 1);
          assert.strictEqual(hist.items[0].consensusRate, 4.72);
        } finally {
          await close(api);
        }
      } finally {
        await close(nbpMock);
        await close(ecbMock);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  },
  {
    name: "fails over when one provider circuit opens and dispatches signed HMAC webhook",
    fn: async () => {
      const brokenNbp = http.createServer((_req, res) => {
        res.writeHead(503);
        res.end("down");
      });
      const healthyEcb = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ amount: 1, base: "EUR", date: "2022-06-24", rates: { PLN: 4.82 } }));
      });
      const cgMock = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ bitcoin: { usd: 21450.5 } }));
      });

      const receivedWebhooks: Array<{ sig: string; ts: string; body: string }> = [];
      const webhookMock = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          receivedWebhooks.push({
            sig: String(req.headers["x-signature-256"] ?? ""),
            ts: String(req.headers["x-timestamp"] ?? ""),
            body: Buffer.concat(chunks).toString("utf8"),
          });
          res.writeHead(202);
          res.end("accepted");
        });
      });

      const nbpUrl = await listen(brokenNbp);
      const ecbUrl = await listen(healthyEcb);
      const cgUrl = await listen(cgMock);
      const whUrl = await listen(webhookMock);
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fx-failover-"));

      try {
        const client = new ResilientHttpClient({ maxRetries: 0, baseDelayMs: 5 });
        const aggregator = new RateAggregator(
          [
            new NbpProvider(client, nbpUrl, 0),
            new FrankfurterProvider(client, ecbUrl, 0),
            new CoinGeckoProvider(client, cgUrl, 0),
          ],
          { failureThreshold: 1, cooldownMs: 60000 }
        );
        const store = new SnapshotStore(tmpDir);
        const dispatcher = new WebhookDispatcher(client);
        store.saveAlertRule({
          id: "eur-high",
          base: "EUR",
          quote: "PLN",
          operator: "gt",
          threshold: 4.75,
          webhookUrl: whUrl + "/hook",
          secret: "super-secret-2022",
        });

        const rate = await aggregator.getRate("EUR", "PLN");
        assert.strictEqual(rate.consensusRate, 4.82);
        assert.deepStrictEqual(rate.failedProviders, ["nbp"]);
        assert.strictEqual(aggregator.getCircuitState("nbp"), "OPEN");

        const deliveries = await dispatcher.evaluateAndDispatch(store.listAlertRules(), rate);
        assert.strictEqual(deliveries.length, 1);
        assert.strictEqual(deliveries[0].statusCode, 202);
        assert.strictEqual(receivedWebhooks.length, 1);
        assert.strictEqual(
          verifyWebhookSignature(
            "super-secret-2022",
            receivedWebhooks[0].ts,
            receivedWebhooks[0].body,
            receivedWebhooks[0].sig
          ),
          true
        );

        const btcRate = await aggregator.getRate("BTC", "USD");
        assert.strictEqual(btcRate.consensusRate, 21450.5);
      } finally {
        await close(brokenNbp);
        await close(healthyEcb);
        await close(cgMock);
        await close(webhookMock);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  },
];
