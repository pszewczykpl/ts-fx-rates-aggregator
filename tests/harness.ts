export interface TestCase {
  name: string;
  fn: () => Promise<void> | void;
}

export async function runSuite(suiteName: string, tests: TestCase[]): Promise<void> {
  let passed = 0;
  for (const tc of tests) {
    await tc.fn();
    passed += 1;
    console.log("[PASS] " + suiteName + " :: " + tc.name);
  }
  console.log("Suite " + suiteName + ": " + passed + "/" + tests.length + " passed");
}
