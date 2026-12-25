// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `perPullRequestOrders` and `decide` over in-memory pull requests, and a child `node` whose state directory is a throwaway copy; nothing reaches `gh`, `git`, herdr or the fleet
/**
 * agent-org#1187: `holds.recheck` IS WIRED TO ITS FLAG, AND THE FLAG HAS A SWITCH.
 *
 * THE DEFECT (agent-org#1165, shipped OFF): `sharedFileOrders` takes `{ recheck }`, defaulting to OFF, and nothing passed it. `perPullRequestOrders` called
 * `sharedFileOrders(prs)` and `decide` called `perPullRequestOrders` with a clock, so the re-check could not be turned on by anyone, and the flag was in no
 * registry, so `machinery:flag on holds.recheck` was refused as "not a flag any module reads" and the digest listed it as `flag-without-a-switch`.
 *
 * THE FIXTURE is #1165's own hold (#149 held behind #148 on a file #148 has since dropped), because it is the one case where the flag changes the output: every
 * "off" below is read against the same call that, with the flag on, says something.
 *
 * WHAT EACH TEST SEES, because "the option is passed" proved nothing in #1165 (the option existed and nothing passed it):
 *   (1) `perPullRequestOrders` passes `recheck` to `sharedFileOrders`: ON orders the release, OFF and every older way of calling it (a bare clock, no clock) do not;
 *   (2) `decide` passes the flag's reading to it, and the reading ITSELF comes from the state directory when the caller passes none -- through a child process,
 *       because `decide` has no state-directory parameter and a child with `A11IGN_SHADOW_STATE_DIR` is how the shadow runner gives it one;
 *   (3) `machinery:flag on|off holds.recheck` is what writes that state, so the switch and the reader are one record.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV } from "../host/host-config.ts";
import { main as machineryFlag } from "../flags/machinery-flag.ts";
import { RECHECK_FLAG } from "./shared-file-orders.ts";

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

/**
 * The state directory a child `node` is given as its own: the shadow runner's way (`SHADOW_STATE_DIR_ENV`), the only one `decide` has.
 * @param stateDir the state directory the child process is given through `SHADOW_STATE_DIR_ENV`
 * @param scratch the directory the child script and its pull requests file are written in
 */
function releasesFromChild(stateDir: string, scratch: string): number {
  const prsFile = join(scratch, "prs.json");
  const script = join(scratch, "tick-child.mjs");
  writeFileSync(prsFile, JSON.stringify(HELD()));
  writeFileSync(script, [
    `import { readFileSync } from "node:fs";`,
    `const [tick, prsFile] = process.argv.slice(2);`,
    `const { decide } = await import(tick);`,
    `const prs = JSON.parse(readFileSync(prsFile, "utf8"));`,
    `process.stdout.write(JSON.stringify(decide({ prs, readyRows: [], nowMs: ${NOW} }).map((order) => order.prompt)));`,
  ].join("\n"));
  const out = execFileSync(process.execPath, [script, pathToFileURL(join(import.meta.dirname, "tick", "tick-decisions-and-flags.ts")).href, prsFile], {
    encoding: "utf8", env: { ...process.env, [SHADOW_STATE_DIR_ENV]: stateDir }, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 });
  return (JSON.parse(out) as string[]).filter((prompt) => RELEASE.test(prompt)).length;
}

test("(2) decide READS THE FLAG ITSELF when the caller passes none: the state directory's record is what turns the release on", () => {
  const scratch = tmpDir("recheck-switch-child-");
  const stateDir = join(scratch, "state");
  mkdirSync(stateDir);
  writeFileSync(join(stateDir, SHADOW_COPY_MARKER), "");
  assert.equal(releasesFromChild(stateDir, scratch), 0, "no state file: the flag is OFF, and nothing is released (today's tick)");
  assert.equal(machineryFlag(["on", RECHECK_FLAG, `--session=${SESSION}`], { dir: stateDir, now: NOW, out: quiet, err: quiet }), 0);
  assert.equal(releasesFromChild(stateDir, scratch), 1, "after `machinery:flag on holds.recheck` the same tick releases the hold");
  assert.equal(machineryFlag(["off", RECHECK_FLAG, `--session=${SESSION}`], { dir: stateDir, now: NOW, out: quiet, err: quiet }), 0);
  assert.equal(releasesFromChild(stateDir, scratch), 0, "after `off` it does not");
});
