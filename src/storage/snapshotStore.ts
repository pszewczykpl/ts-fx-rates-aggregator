import * as fs from "fs";
import * as path from "path";
import { AggregatedRate, AlertRule } from "../types";

export class SnapshotStore {
  private readonly historyPath: string;
  private readonly rulesPath: string;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.historyPath = path.join(dataDir, "rates.jsonl");
    this.rulesPath = path.join(dataDir, "alerts.json");
  }

  public appendSnapshot(snapshot: AggregatedRate): void {
    const line = JSON.stringify(snapshot) + "\n";
    fs.appendFileSync(this.historyPath, line, "utf8");
  }

  public readHistory(base?: string, quote?: string, limit = 50): AggregatedRate[] {
    if (!fs.existsSync(this.historyPath)) {
      return [];
    }
    const raw = fs.readFileSync(this.historyPath, "utf8").trim();
    if (!raw) return [];
    const items: AggregatedRate[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      const parsed = JSON.parse(line) as AggregatedRate;
      if (base && parsed.base !== base.toUpperCase()) continue;
      if (quote && parsed.quote !== quote.toUpperCase()) continue;
      items.push(parsed);
    }
    return items.slice(-limit);
  }

  public listAlertRules(): AlertRule[] {
    if (!fs.existsSync(this.rulesPath)) {
      return [];
    }
    const raw = fs.readFileSync(this.rulesPath, "utf8");
    return JSON.parse(raw) as AlertRule[];
  }

  public saveAlertRule(rule: AlertRule): AlertRule {
    const rules = this.listAlertRules().filter((r) => r.id !== rule.id);
    rules.push({
      ...rule,
      base: rule.base.toUpperCase(),
      quote: rule.quote.toUpperCase(),
    });
    const tmpPath = this.rulesPath + ".tmp";
    fs.writeFileSync(tmpPath, JSON.stringify(rules, null, 2), "utf8");
    fs.renameSync(tmpPath, this.rulesPath);
    return rule;
  }
}
