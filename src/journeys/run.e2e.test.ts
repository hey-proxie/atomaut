/** `node scripts/journeys/run.ts` as a person runs it, on one journey, with and without its deliberate fault. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { Results } from "./journeys.types.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("a deliberately failed journey is visible in the report with the command that repeats it, and the same journey passes without the fault", () => {
  const out = temporaryDirectory("journeys-run-");
  const environment = { ...process.env, ATOMAUT_JOURNEY_FAULT: "J-RECOVER-05" };
  const run = (...options: string[]) => runNode({ env: environment } as Parameters<typeof runNode>[0], root, ["scripts/journeys/run.ts", "--only", "J-RECOVER-05", "--out", out, ...options]);
  const stateNow = () => (JSON.parse(readFileSync(join(out, "results.json"), "utf8")) as Results).journeys.find(({ id }) => id === "J-RECOVER-05")?.state;

  const faulted = run("--fault", "J-RECOVER-05");
  assert.equal(faulted.status, 1, faulted.output);
  assert.equal(stateNow(), "failed");
  assert.match(readFileSync(join(out, "report.md"), "utf8"), /^ {2}Repeat: `node scripts\/journeys\/run\.ts --only J-RECOVER-05 --fault J-RECOVER-05`$/m);

  const sound = run();
  assert.equal(sound.status, 0, sound.output);
  assert.equal(stateNow(), "passed");
});
