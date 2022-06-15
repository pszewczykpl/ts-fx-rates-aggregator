import * as path from "path";
import { RateAggregator } from "./aggregator/rateAggregator";
import { WebhookDispatcher } from "./alerts/webhookDispatcher";
import { ResilientHttpClient } from "./http/resilientClient";
import { CoinGeckoProvider } from "./providers/coinGeckoProvider";
import { FrankfurterProvider } from "./providers/frankfurterProvider";
import { NbpProvider } from "./providers/nbpProvider";
import { createApiServer } from "./server/apiServer";
import { SnapshotStore } from "./storage/snapshotStore";

const port = Number(process.env.PORT ?? "8080");
const dataDir = process.env.DATA_DIR ?? path.join(process.cwd(), "data");

const client = new ResilientHttpClient({ timeoutMs: 4000, maxRetries: 2, baseDelayMs: 100 });
const aggregator = new RateAggregator([
  new NbpProvider(client),
  new FrankfurterProvider(client),
  new CoinGeckoProvider(client),
]);
const store = new SnapshotStore(dataDir);
const dispatcher = new WebhookDispatcher(client);

const server = createApiServer({ aggregator, store, dispatcher });
server.listen(port, () => {
  console.log("ts-fx-rates-aggregator listening on http://127.0.0.1:" + port);
});
