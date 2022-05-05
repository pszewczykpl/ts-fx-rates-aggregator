export interface RateQuote {
  provider: string;
  base: string;
  quote: string;
  rate: number;
  fetchedAt: string;
  fromCache: boolean;
}

export interface AggregatedRate {
  base: string;
  quote: string;
  consensusRate: number;
  quotes: RateQuote[];
  failedProviders: string[];
  stale: boolean;
  computedAt: string;
}

export type AlertOperator = "gt" | "lt";

export interface AlertRule {
  id: string;
  base: string;
  quote: string;
  operator: AlertOperator;
  threshold: number;
  webhookUrl: string;
  secret: string;
}

export interface AlertDelivery {
  ruleId: string;
  webhookUrl: string;
  statusCode: number;
  attempts: number;
  deliveredAt: string;
}
