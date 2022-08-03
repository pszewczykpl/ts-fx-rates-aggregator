# ts-fx-rates-aggregator

A resilient, zero-runtime-dependency multi-provider FX & crypto exchange-rate aggregator written in **TypeScript 4.7** for **Node.js 16 LTS**.

It fans out requests concurrently across **NBP (Table A)**, **ECB / Frankfurter**, and **CoinGecko**, computes a median consensus rate, protects each upstream with a per-provider circuit breaker, caches responses with conditional `ETag` (`If-None-Match` / `304 Not Modified`) + TTL, persists snapshots to JSONL, and dispatches **HMAC-SHA256** signed webhook alerts.

## Architecture

```
                     +----------------------------+
                     |    REST API Server         |
                     | /health /rates /history    |
                     | /alerts                    |
                     +-------------+--------------+
                                   |
          +------------------------+------------------------+
          v                        v                        v
+-------------------+   +---------------------+   +--------------------+
| RateAggregator    |   | SnapshotStore       |   | WebhookDispatcher  |
| - fan-out         |   | - rates.jsonl       |   | - threshold rules  |
| - median rate     |   | - atomic alerts.json|   | - HMAC-SHA256 sign |
+---------+---------+   +---------------------+   +--------------------+
          |
          +---> CircuitBreaker(nbp)         ---> NbpProvider
          +---> CircuitBreaker(frankfurter) ---> FrankfurterProvider
          +---> CircuitBreaker(coingecko)   ---> CoinGeckoProvider
                                                      |
                                                      v
                                          +-----------------------+
                                          | ResilientHttpClient   |
                                          | - per-req timeout     |
                                          | - exp backoff+jitter  |
                                          | - Retry-After         |
                                          | - ETag / TTL cache    |
                                          +-----------------------+
```

## Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Service health check |
| `GET` | `/rates/:base/:quote` | Fetch consensus rate, persist snapshot, evaluate alerts |
| `GET` | `/history?base=EUR&quote=PLN&limit=50` | Query recent historical snapshots |
| `GET` | `/alerts` | List configured threshold alert rules |
| `POST` | `/alerts` | Create or update an alert rule with webhook secret |

## Quickstart

```bash
npm install
npm test
npm start
```

All unit and mock-server integration tests run 100% offline with local `http.createServer` upstream mocks — no live API keys required.

## License

MIT
