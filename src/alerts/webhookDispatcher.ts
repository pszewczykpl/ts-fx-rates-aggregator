import * as crypto from "crypto";
import { ResilientHttpClient } from "../http/resilientClient";
import { AggregatedRate, AlertDelivery, AlertRule } from "../types";

export function signWebhookPayload(secret: string, timestamp: string, payload: string): string {
  const mac = crypto.createHmac("sha256", secret).update(timestamp + "." + payload).digest("hex");
  return "sha256=" + mac;
}

export function verifyWebhookSignature(
  secret: string,
  timestamp: string,
  payload: string,
  signature: string
): boolean {
  const expected = signWebhookPayload(secret, timestamp, payload);
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signature, "utf8");
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export class WebhookDispatcher {
  private readonly client: ResilientHttpClient;

  constructor(client: ResilientHttpClient) {
    this.client = client;
  }

  public isTriggered(rule: AlertRule, rate: AggregatedRate): boolean {
    if (rule.base.toUpperCase() !== rate.base || rule.quote.toUpperCase() !== rate.quote) {
      return false;
    }
    return rule.operator === "gt"
      ? rate.consensusRate > rule.threshold
      : rate.consensusRate < rule.threshold;
  }

  public async evaluateAndDispatch(
    rules: AlertRule[],
    rate: AggregatedRate
  ): Promise<AlertDelivery[]> {
    const deliveries: AlertDelivery[] = [];
    for (const rule of rules) {
      if (!this.isTriggered(rule, rate)) {
        continue;
      }
      const delivery = await this.deliver(rule, rate);
      deliveries.push(delivery);
    }
    return deliveries;
  }

  private async deliver(rule: AlertRule, rate: AggregatedRate): Promise<AlertDelivery> {
    const body = JSON.stringify({
      event: "rate.threshold_crossed",
      ruleId: rule.id,
      base: rate.base,
      quote: rate.quote,
      consensusRate: rate.consensusRate,
      threshold: rule.threshold,
      operator: rule.operator,
      computedAt: rate.computedAt,
    });

    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = signWebhookPayload(rule.secret, timestamp, body);

    let attempts = 0;
    let statusCode = 0;
    for (let i = 0; i < 3; i += 1) {
      attempts += 1;
      const res = await this.client.request(rule.webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Timestamp": timestamp,
          "X-Signature-256": signature,
        },
        body,
        maxRetries: 0,
      });
      statusCode = res.statusCode;
      if (statusCode >= 200 && statusCode < 300) {
        break;
      }
    }

    return {
      ruleId: rule.id,
      webhookUrl: rule.webhookUrl,
      statusCode,
      attempts,
      deliveredAt: new Date().toISOString(),
    };
  }
}
