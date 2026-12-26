// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the only programs run are Node stand-ins and a name that is not on the PATH
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { withoutTestSupport } from "../../lib/source-reading/test-support-files.ts";
import { runBounded } from "./bounded-install.test.support.ts";

/** Long enough for Node to start and print on a busy runner, which a stopped run's output depends on. */
const LIMIT_MS = 3_000;

/**
 * A stand-in for `pnpm add`, run by Node from a script.
 * @param script what the stand-in does
 */
const standIn = (script: string) => runBounded({ name: "pnpm add", program: process.execPath, args: ["-e", script], cwd: process.cwd(), env: process.env, limitMs: LIMIT_MS });

test("a program that does not end, and ignores SIGTERM, is stopped at the limit and the report says so before its output", () => {
  const run = standIn(`process.on("SIGTERM", () => {}); console.log("resolved 1"); console.error("still working"); setInterval(() => {}, 1000);`);
  assert.equal(run.stopped, true);
  assert.equal(run.status, null);
  assert.ok(run.report.startsWith("pnpm add was stopped after 3 s\n"), run.report);
  assert.match(run.report, /resolved 1/);
  assert.match(run.report, /still working/);
});

test("a program that fails by itself is not called stopped, and the report is its own output", () => {
  const run = standIn(`console.error("no such package"); process.exit(1);`);
  assert.equal(run.stopped, false);
  assert.equal(run.status, 1);
  assert.equal(run.report, "no such package\n");
});

test("a program killed by a signal that is not the limit's also has no status, and is not called stopped", () => {
  const run = standIn(`process.kill(process.pid, "SIGKILL");`);
  assert.equal(run.status, null);
  assert.equal(run.stopped, false);
  assert.doesNotMatch(run.report, /was stopped/);
});

test("a program that cannot be started is reported by the reason, not by an empty output", () => {
  const run = runBounded({ name: "pnpm add", program: "no-such-program-hey-362", args: [], cwd: process.cwd(), env: process.env, limitMs: LIMIT_MS });
  assert.equal(run.stopped, false);
  assert.match(run.report, /ENOENT/);
});

test("the helper is named as test support, so the scans of the product leave it out", () => {
  const supportFile = fileURLToPath(new URL("./bounded-install.test.support.ts", import.meta.url));
  assert.deepEqual(withoutTestSupport([supportFile]), []);
});
