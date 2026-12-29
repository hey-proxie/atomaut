/** A small checkout the `slow-core` command is run on (HEY-441). */
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Check } from "./slow-core.e2e.types.ts";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
export const CLI = join(REPOSITORY, "scripts", "slow-core", "slow-core.ts");
const fromRepository = (path: string): string => JSON.stringify(join(REPOSITORY, path));

const config = (root: string): string => `export default {
  root: ${JSON.stringify(root)}, include: ["src/**/*.test.ts"], testEnvironment: "node", pool: { type: "forks", maxWorkers: 1 },
  globalSetup: [${fromRepository("src/test-host/private-temporary.ts")}, ${fromRepository("src/test-host/test-spawn-limit.ts")}],
  setupFiles: [${fromRepository("src/test-host/test-spawn-count-setup.ts")}],
};`;

/** A test file that starts one program. */
export const STEADY = `import { test } from "@rstest/core";\nimport { spawnSync } from "node:child_process";\ntest("starts one program", () => { spawnSync("true"); });`;

/** A checkout of the repository's own runner settings that holds `files`, each by its path from the root. */
export function checkoutWith(files: Record<string, string>): string {
  const root = temporaryDirectory("slow-core-checkout-");
  const written = Object.entries({ "scripts/rstest/rstest.config.ts": config(root), "package.json": "{ \"type\": \"module\" }", ...files });
  for (const [path, text] of written) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  symlinkSync(join(REPOSITORY, "node_modules"), join(root, "node_modules"));
  return root;
}

/** Look ten times a second until `isDone`. */
export async function until(isDone: Check): Promise<void> {
  while (!isDone()) await delay(100);
}
