import { runSuite } from "./harness";
import { resilienceTests } from "./resilience.test";

async function main(): Promise<void> {
  await runSuite("resilience", resilienceTests);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
