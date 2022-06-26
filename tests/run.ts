import { runSuite } from "./harness";
import { integrationTests } from "./integration.test";
import { resilienceTests } from "./resilience.test";

async function main(): Promise<void> {
  await runSuite("resilience", resilienceTests);
  await runSuite("integration", integrationTests);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
