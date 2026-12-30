/**
 * a11ign/agent-org#498: IS THE TRACE STORE CURRENT, AND WHO IS TOLD WHEN IT IS NOT (chairman, a11ign/a11ign#4437, class `metrics-outage`: "a trace-freshness signal. If no
 * `turn` event lands for 10 minutes while any session is working, raise an incident to the owning seat").
 *
 * WHY A CLOCK OF ITS OWN. The transcripts reached the store only as a side effect of a `trace` command that reads it, and the one unit that runs one on a clock, the pages
 * publisher, regenerates only when a head of `main` moved or its last publication is an hour old. So the store's freshness was the cadence of merges, and a quiet hour was a
 * blind hour. `a11ign-trace-ingest.timer` runs THIS FILE every five minutes: it ingests (`trace -- --ingest`, in a child, so a failing ingest cannot stop the check that follows
 * it) and then asks the question `freshness-program/owed-turns.ts` states.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import type { LogLine } from "../index.types.ts";
import { leaseTrace } from "../reports/memory-share.ts";
import { hostEffects } from "./freshness-effects.ts";
import { transcriptRoots } from "./freshness-program/transcript-roots.ts";
import { MS_PER_MINUTE } from "./freshness-reading.ts";

/** A cold start (a lost state file) re-reads every transcript, which is minutes; the unit's own limit is above this. */
const INGEST_TIMEOUT_MS = 20 * MS_PER_MINUTE;
const TRACE = fileURLToPath(new URL("../../commands/trace/trace-cli.ts", import.meta.url));

const log: LogLine = (line) => process.stderr.write(`${line}\n`);

/** The unit (never awaited at the top level: `freshness.ts` calls it with `void`): lease, ingest, then check. The exit code is the ingest's, so a unit that cannot ingest shows FAILED; a stale store is reported by the incident and is not a failed unit, and neither is an ingest put off. */
export async function main() {
  const given = process.argv.slice(2).filter((word) => word !== "--");
  const storePath = await storePathOf(given);
  const { freshnessRun } = await import("./freshness-run.ts");
  const { said, failed } = await freshnessRun(freshnessInputs(storePath, log));
  process.stdout.write(`${said}\n`);
  if (failed === null) return;
  log(`trace freshness: ${failed}`);
  process.exitCode = 1;
}

async function storePathOf(given: string[]): Promise<string> {
  const store = given.indexOf("--store");
  const { defaultStore } = await import("../otel-receiver-program.ts");
  return store === -1 ? defaultStore() : given[store + 1];
}

function freshnessInputs(storePath: string, log: LogLine) {
  return {
    storePath, roots: transcriptRoots(), effects: hostEffects(log), lease: () => leaseTrace("trace-ingest"),
    ingest: () => spawnSync(process.execPath, [TRACE, "--", "--ingest", "--store", storePath], { stdio: "inherit", timeout: INGEST_TIMEOUT_MS }),
  };
}
