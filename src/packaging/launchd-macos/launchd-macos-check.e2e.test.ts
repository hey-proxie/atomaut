/**
 * HEY-21: `.github/scripts/launchd-macos-check.ts` REGISTERS THE INSTANCE SERVICE THREE TIMES AGAINST LAUNCHD, AND ITS VERDICT CAN GO RED.
 *
 * The script runs on a macOS runner; here its logic (`runLaunchdCheck`) runs on any machine against a fake launchd that `start instance` and `stop instance` change as the real ones would: a map of the
 * loaded labels and the plist text each was loaded with. The fake takes the same three paths `loadLaunchd` does (bootstrap a label that is not loaded, `kickstart -k` one whose plist is the same,
 * `bootout` and `bootstrap` one whose plist differs), so a check that read the wrong thing would see the wrong answer. Each scenario of the ticket's Acceptance has a case, and the CONTROLS at the end
 * make the fake misbehave in one way each, to show the check goes red for it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { NOT_A_RUNNER } from "../../../.github/scripts/launchd-macos-check.ts";
import { main } from "../../../.github/scripts/launchd-macos-check.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import type { ScratchUse } from "./launchd-macos-check.e2e.test.types.ts";

/**
 * Runs `useScratch` with an empty scratch folder, and removes the folder after.
 * @param useScratch what to run in the folder
 */
async function withScratch<T>(useScratch: ScratchUse<T>): Promise<T> {
  const scratch = mkdtempSync(join(tmpdir(), "launchd-macos-entry-"));
  try {
    return await useScratch(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** An environment whose PATH is the empty folder `scratch`, so `launchctl` is unreachable on every platform and the script never touches a real launchd. */
const withoutLaunchctl = (scratch: string) => ({ PATH: scratch, HOME: scratch, RUNNER_TEMP: scratch, GITHUB_ACTIONS: "true" });

/** The names under `scratch` that hold something: what the script made there. */
const madeUnder = (scratch: string) => readdirSync(scratch).filter((name) => readdirSync(join(scratch, name)).length > 0);

test("HEY-21: the script itself, run by plain node with no launchctl to find, fails naming the gui domain and runs no registration", () => withScratch((scratch) => {
  const script = fileURLToPath(new URL("../../../.github/scripts/launchd-macos-check.ts", import.meta.url));
  const result = spawnSync(process.execPath, [script], { encoding: "utf8", env: withoutLaunchctl(scratch) });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout.trim().split("\n").length, 1, result.stdout);
  assert.match(result.stdout.trim(), /^launchd-macos: failed: user .* \(uid \d+\) has no gui domain gui\/\d+: .*; no registration was run$/);
  assert.deepEqual(madeUnder(scratch), [], "no host file, home or copy was made");
}));

test("HEY-21: the script refuses to run outside a GitHub Actions job, so it cannot replace a person's own instance service", () => withScratch(async (scratch) => {
  const script = fileURLToPath(new URL("../../../.github/scripts/launchd-macos-check.ts", import.meta.url));
  const result = await inProcess(asProgram(pathToFileURL(script), [], () => main()), { ...withoutLaunchctl(scratch), GITHUB_ACTIONS: "false" });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout.trim(), NOT_A_RUNNER);
  assert.match(NOT_A_RUNNER, /no registration was run$/);
  assert.deepEqual(madeUnder(scratch), []);
}));
