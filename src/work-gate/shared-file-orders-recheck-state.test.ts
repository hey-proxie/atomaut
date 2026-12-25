import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../host/host-config.ts";

type Pr = { number: number; files: { path: string }[]; changedFiles: number; labels: { name: string }[]; body: string; comments: unknown[]; headRefName: string;
  mergeStateStatus: string; statusCheckRollup: unknown[]; reviewDecision: string | null; isDraft: boolean };

const NOW = Date.parse("2026-10-12T12:00:00Z");
const SESSION = "worker-agent-org-1187";
const quiet = () => undefined;
const RELEASE = /#149 is held behind #148 \(`Waiting-for: merged`\), but it no longer shares an open file with it/;

const prOf = (number: number, paths: string[], over: Partial<Pr> = {}): Pr => ({
  number, files: paths.map((path) => ({ path })), changedFiles: paths.length, headRefName: `agent/some-slug-${number}`, labels: [{ name: `session:worker-${number}` }],
  body: "", comments: [], mergeStateStatus: "CLEAN", statusCheckRollup: [], reviewDecision: null, isDraft: false, ...over });
/**
 * #148 dropped the shared file; #149 is still held behind it. The only fact the flag changes the reading of.
 * The fixture pull requests have no `isCrossRepository: false`, so a held one reads as outside and its release is withheld while owner routing is on. An omitted reading is the host's `prs.ownerRouting` (#1325), which is ON here, so the calls pin it OFF.
 */
const HELD = (): Pr[] => [prOf(148, ["src/a.ts"]), prOf(149, ["src/shared.ts"], { labels: [{ name: "session:worker-149" }, { name: "hold:worker-149" }], body: "Waiting-for: merged #148" })];

/** The gate reads its state directory as it loads, so this file names its own before the load: the shadow runner's way (`SHADOW_STATE_DIR_ENV`), the only one `decide` has. */
const STATE_DIR = temporaryDirectory("recheck-switch-state-");
writeFileSync(join(STATE_DIR, SHADOW_COPY_MARKER), "");
process.env[SHADOW_STATE_DIR_ENV] = STATE_DIR;
const { decide } = await import("./tick/tick-decisions-and-flags.ts");
const { main: machineryFlag } = await import("../flags/machinery-flag.ts");
const { RECHECK_FLAG } = await import("./shared-file-orders.ts");

const releases = () => decide({ prs: HELD(), readyRows: [], nowMs: NOW }).map((order) => order.prompt).filter((prompt) => RELEASE.test(prompt)).length;
const flag = (to: "on" | "off") => machineryFlag([to, RECHECK_FLAG, `--session=${SESSION}`], { dir: STATE_DIR, now: NOW, out: quiet, err: quiet });

test("(2) decide READS THE FLAG ITSELF when the caller passes none: the state directory's record is what turns the release on", () => {
  assert.equal(releases(), 0, "no state file: the flag is OFF, and nothing is released (today's tick)");
  assert.equal(flag("on"), 0);
  assert.equal(releases(), 1, "after `machinery:flag on holds.recheck` the same tick releases the hold");
  assert.equal(flag("off"), 0);
  assert.equal(releases(), 0, "after `off` it does not");
});
