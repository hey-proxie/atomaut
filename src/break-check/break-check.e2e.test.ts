// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every run is of a made-up repository's own small runner; the only scopes ended are the ones these tests start
/** HEY-439: `break-check` over a made-up repository, whose faults never end: stopped by the watch, and stopped from outside */
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appears, assertBothStopped, copiesLeft, EMPTY, ENDLESS, listening, processesInCopies, repository, startedBreakCheck } from "./break-check.e2e.test.support.ts";
import { breakCheck } from "./command.ts";
import { canSandbox } from "./isolation.ts";

/** A check that fails when a run can start a unit, or is told where the user's manager or the ssh agent is. */
const PROBE = `import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
export const check = () => {
  assert.equal(spawnSync("systemd-run", ["--user", "--scope", "true"]).status, 1);
  for (const name of ["DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "SSH_AUTH_SOCK"]) assert.equal(process.env[name], undefined);
};`;

test("HEY-439: two faults that never end are each stopped by their own limit and caught, with no scope to hold them", async () => {
  const report = await assertBothStopped(repository(EMPTY, ENDLESS), async () => false);
  assert.match(report, /No systemd scope can be made here/);
});

test("HEY-439: a stopped run leaves no copy and no process", async () => {
  const root = repository(EMPTY, ENDLESS);
  const child = startedBreakCheck(root);
  const exit = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  await appears(child);
  child.kill("SIGTERM");
  assert.equal(await exit, 130);
  if (process.platform === "linux") assert.deepEqual(processesInCopies(), []);
  assert.deepEqual(copiesLeft(), []);
  assert.equal(readFileSync(join(root, "src/loops.ts"), "utf8"), ENDLESS["src/loops.ts"]);
});

test("HEY-439: a run of the tests starts no unit, and is not told where the user's manager is", async () => {
  const root = repository({ "src/value.ts": "export const value = 1;\n", "check.mjs": PROBE }, { "src/value.ts": "export const value = 2;\n" });
  const { lines, print } = listening();
  const dependencies = { cwd: root, environment: { ATOMAUT_BUDGET_JOBS: "1" }, print, complain: print, canScope: async () => false, control: { systemctl: async () => "" }, canSandbox };
  assert.equal(await breakCheck(["--base", "HEAD"], dependencies), 0);
  assert.match(lines.join("\n"), /0 caught, 0 not caught|1 faults, 1 tried, 0 caught, 1 not caught/);
});

const isSandboxed = await canSandbox();

test("HEY-439: a fault that writes to the real home fails to", { skip: !isSandboxed && "no bubblewrap sandbox can be made here" }, async () => {
  const target = join(userInfo().homedir, `.break-check-probe-${process.pid}`);
  const source = `import { writeFileSync } from "node:fs";\nexport function writes(): void {\n  const isDone = true;\n  if (!isDone) writeFileSync(${JSON.stringify(target)}, "written");\n}\n`;
  const check = `import { writes } from "./src/writes.ts";\nexport const check = () => writes();`;
  const root = repository({ "src/writes.ts": "export function writes(): void {}\n", "check.mjs": check }, { "src/writes.ts": source });
  const { lines, print } = listening();
  const dependencies = { cwd: root, environment: { ATOMAUT_BUDGET_JOBS: "1" }, print, complain: print, canScope: async () => false, control: { systemctl: async () => "" }, canSandbox };
  await breakCheck(["--base", "HEAD"], dependencies);
  const isWritten = existsSync(target);
  rmSync(target, { force: true });
  assert.equal(isWritten, false);
  assert.match(lines.join("\n"), /faults, \d+ tried, [1-9]\d* caught/);
});
