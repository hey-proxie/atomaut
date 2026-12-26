// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every run is of a made-up repository's own small runner; the only scopes ended are the ones these tests start
/** HEY-439: `break-check` over a made-up repository, whose faults never end: stopped by the watch, and stopped from outside */
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { appears, assertBothStopped, copiesLeft, EMPTY, ENDLESS, isRunning, listening, repository, startedBreakCheck } from "./break-check.e2e.test.support.ts";
import { breakCheck } from "./command.ts";

/** A check that writes to `seen` what a test of a run can do with the user's manager. */
const PROBE = (seen: string): string => `import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
export const check = () => {
  const { status } = spawnSync("systemd-run", ["--user", "--scope", "true"]);
  writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ status, bus: process.env.DBUS_SESSION_BUS_ADDRESS ?? null, runtime: process.env.XDG_RUNTIME_DIR ?? null }));
};`;

test("HEY-439: two faults that never end are each stopped by their own limit and caught, with no scope to hold them", async () => {
  const report = await assertBothStopped(repository(EMPTY, ENDLESS), async () => false);
  assert.match(report, /No systemd scope can be made here/);
});

test("HEY-439: a stopped run leaves no copy and no process", async () => {
  const root = repository(EMPTY, ENDLESS);
  const mark = join(root, "..", `${root.split("/").at(-1)}.pid`);
  const child = startedBreakCheck(root, mark);
  const exit = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  await appears(mark, child);
  child.kill("SIGTERM");
  assert.equal(await exit, 130);
  const endless = Number(readFileSync(mark, "utf8"));
  assert.equal(isRunning(endless), false);
  assert.deepEqual(copiesLeft(), []);
  assert.equal(readFileSync(join(root, "src/loops.ts"), "utf8"), ENDLESS["src/loops.ts"]);
  rmSync(mark);
});

test("HEY-439: a run of the tests starts no unit, and is not told where the user's manager is", async () => {
  const seen = join(temporaryDirectory("break-check-seen-"), "seen.json");
  const root = repository({ "src/value.ts": "export const value = 1;\n", "check.mjs": PROBE(seen) }, { "src/value.ts": "export const value = 2;\n" });
  const { print } = listening();
  const dependencies = { cwd: root, environment: { ATOMAUT_BUDGET_JOBS: "1" }, print, complain: print, canScope: async () => false, control: { systemctl: async () => "" } };
  assert.equal(await breakCheck(["--base", "HEAD"], dependencies), 0);
  assert.deepEqual(JSON.parse(readFileSync(seen, "utf8")), { status: 1, bus: null, runtime: null });
});
