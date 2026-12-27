/**
 * HEY-67: the throwaway instance's host passes the start-up check of the `gh` wrapper, so that its output holds no refusal to mistake for the cause of a failed start.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { parseHostConfig } from "../../host/host-config.ts";
import { startupGhWrapper } from "../../host-units/gh-wrapper-and-notes.ts";
import { createWrapper } from "../../../plugins/github/wrapper.ts";
import { throwaway } from "../../../scripts/loop-load-stand-ins.ts";

const throwawayIn = (directory: string) => throwaway({ dir: directory, port: 41001, uiPort: 41002, hold: { kind: "sleep" }, boardHold: null, quiet: false });
const wrapper = createWrapper({ exec: () => ({ status: null, stdout: "", stderr: "no program" }), readFile: (path) => readFileSync(path, "utf8"), env: {} });

test("HEY-67: the throwaway host names its primary project, and the start-up gh wrapper check passes on it and says nothing", async () => {
  const directory = temporaryDirectory("loop-load-stand-ins-");
  await throwawayIn(directory);
  const host = parseHostConfig(readFileSync(join(directory, "host.json"), "utf8"), "throwaway host.json");
  const said: string[] = [];
  const reading = startupGhWrapper({ host, wrapper, err: (line) => { said.push(line); } });
  assert.equal(host.primary, "fixture");
  assert.equal(reading.divergence, null);
  assert.deepEqual(said, []);
  assert.equal(statSync(join(directory, "bin", "gh")).mode & 0o777, 0o755, "the installed wrapper is executable");
});

test("HEY-67: the throwaway instance never sweeps its clones, which would check out and install the checkout under test", async () => {
  const { env } = await throwawayIn(temporaryDirectory("loop-load-stand-ins-sweep-"));
  assert.equal(env.ATOMAUT_CLONE_INSTALL_MS, String(2 ** 31 - 1));
});

test("the throwaway is laid again in the same folder, as a start on other ports does", async () => {
  const directory = temporaryDirectory("loop-load-stand-ins-again-");
  await throwawayIn(directory);
  await assert.doesNotReject(throwawayIn(directory));
});
