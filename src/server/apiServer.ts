import * as http from "http";
import { URL } from "url";
import { RateAggregator } from "../aggregator/rateAggregator";
import { WebhookDispatcher } from "../alerts/webhookDispatcher";
import { SnapshotStore } from "../storage/snapshotStore";
import { AlertRule } from "../types";

export interface ApiServerDeps {
  aggregator: RateAggregator;
  store: SnapshotStore;
  dispatcher: WebhookDispatcher;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(body, "utf8")),
  });
  res.end(body);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function createApiServer(deps: ApiServerDeps): http.Server {
  return http.createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const parsed = new URL(req.url ?? "/", "http://localhost");
      const pathname = parsed.pathname;

      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, { status: "ok", timestamp: new Date().toISOString() });
        return;
      }

      const rateMatch = /^\/rates\/([A-Za-z]{3,5})\/([A-Za-z]{3,5})$/.exec(pathname);
      if (method === "GET" && rateMatch) {
        const base = rateMatch[1].toUpperCase();
        const quote = rateMatch[2].toUpperCase();
        const rate = await deps.aggregator.getRate(base, quote);
        deps.store.appendSnapshot(rate);
        const rules = deps.store.listAlertRules();
        const deliveries = await deps.dispatcher.evaluateAndDispatch(rules, rate);
        sendJson(res, 200, { rate, alertsTriggered: deliveries.length });
        return;
      }

      if (method === "GET" && pathname === "/history") {
        const base = parsed.searchParams.get("base") ?? undefined;
        const quote = parsed.searchParams.get("quote") ?? undefined;
        const limit = Number(parsed.searchParams.get("limit") ?? "50");
        const items = deps.store.readHistory(base, quote, Number.isNaN(limit) ? 50 : limit);
        sendJson(res, 200, { count: items.length, items });
        return;
      }

      if (method === "GET" && pathname === "/alerts") {
        sendJson(res, 200, { rules: deps.store.listAlertRules() });
        return;
      }

      if (method === "POST" && pathname === "/alerts") {
        const raw = await readBody(req);
        let rule: AlertRule;
        try {
          rule = JSON.parse(raw) as AlertRule;
        } catch {
          sendJson(res, 400, { error: "Malformed JSON payload" });
          return;
        }
        if (!rule.id || !rule.base || !rule.quote || !rule.webhookUrl || !rule.secret) {
          sendJson(res, 400, { error: "Missing required alert rule fields" });
          return;
        }
        const saved = deps.store.saveAlertRule(rule);
        sendJson(res, 201, { rule: saved });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Internal server error";
      sendJson(res, 502, { error: message });
    }
  });
}
