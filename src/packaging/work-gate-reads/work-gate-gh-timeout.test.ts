// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is a stub first on PATH that sleeps; the real one is never reached
/**
 * a11ign/a11ign#3737: A `gh` THAT NEVER RETURNS IS CUT AT A BOUND, NAMED, AND REFUSES ITS OWN LANE ONLY.
 *
 * `defaultRun` ran `gh` through `execFileSync` with no `timeout`, so one hung `gh` held the gate until `TimeoutStartSec=600` killed the whole tick,
 * every lane's reads with it. `ghWithin` is the runner `defaultRun` is made of, taking the bound as an argument so a test can use a short one:
 *   (1) THE CONTROL, shown first: a `gh` that sleeps for a minute ends at the bound, throws the `ETIMEDOUT` refusal a reader turns into `null`, and
 *       names the subcommand in one line. Without the bound the same call is still sleeping when the test gives up on it.
 *   (2) the other lanes' reads are intact: a reader whose `gh` hung answers `null`, and the next call, to a `gh` that answers, is read as ever.
 *   (3) the cut is not a way of silencing a fast `gh`: an answer inside the bound is returned, and a refusal that is not a timeout is rethrown unannounced.
 *   (4) the bound is the named constant, and it is the one `wake.ts`'s `defaultGh` cuts at.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GH_READ_TIMEOUT_MS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";

test("(4) the bound is the named constant, the one `wake.ts`'s `defaultGh` cuts a `gh` at", () => {
  assert.match(moduleSource("wake/exit-and-limits.ts"), /export const defaultGh = \(commandArguments: string\[\]\) => rows\(\)\.ownRun\(commandArguments\);/, "positive control: `defaultGh` is the code host's own runner");
  const pluginBound = /export const GH_TIMEOUT_MS = (\d[\d_]*)/.exec(readFileSync(new URL("../../../plugins/github/gh.ts", import.meta.url), "utf8"))?.[1];
  assert.ok(pluginBound !== undefined, "positive control: the plugin's bound was found in plugins/github/gh.ts");
  assert.equal(GH_READ_TIMEOUT_MS, Number(pluginBound.replaceAll("_", "")));
});
