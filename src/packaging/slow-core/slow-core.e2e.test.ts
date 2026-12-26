// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs the slow-core command on a small checkout of its own; no network, no `gh`
/** HEY-441: the command on a small checkout whose test files depend on speed, or do not. */
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runFiles } from "../../../scripts/slow-core/run.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const CLI = join(REPOSITORY, "scripts", "slow-core", "slow-core.ts");
const fromRepository = (path: string): string => JSON.stringify(join(REPOSITORY, path));

const config = (root: string): string => `export default {
  root: ${JSON.stringify(root)}, include: ["src/**/*.test.ts"], testEnvironment: "node", pool: { type: "forks" },
  globalSetup: [${fromRepository("src/test-host/private-temporary.ts")}, ${fromRepository("src/test-host/test-spawn-limit.ts")}],
  setupFiles: [${fromRepository("src/test-host/test-spawn-count-setup.ts")}],
};`;

/** Ends a program that starts another every 250 ms as soon as it has started one, so ending it late starts more. */
const COUNTS_ON_SPEED = `import { test } from "@rstest/core";
import { spawn } from "node:child_process";
import { once } from "node:events";
const LOOP = "const { spawn } = require('node:child_process'); const start = () => spawn('true'); start(); console.log('up'); setInterval(start, 250);";
test("a board that goes on working until it is stopped", async () => {
  const child = spawn(process.execPath, ["-e", LOOP], { stdio: ["ignore", "pipe", "inherit"] });
  await once(child.stdout, "data");
  const exited = once(child, "exit");
  child.kill();
  await exited;
});`;

/** Fails only where it has one core and a busy process beside it. */
const FAILS_ON_A_SLOW_CORE = `import { test, expect } from "@rstest/core";
import { readdirSync, readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
const commandOf = (pid) => { try { return readFileSync("/proc/" + pid + "/cmdline", "utf8"); } catch { return ""; } };
test("is not starved", () => {
  const busy = readdirSync("/proc").some((pid) => commandOf(pid).includes("turn % " + "1e7"));
  expect(availableParallelism() === 1 && busy).toBe(false);
});`;

const STEADY = `import { test } from "@rstest/core";\nimport { spawnSync } from "node:child_process";\ntest("starts one program", () => { spawnSync("true"); });`;

function checkoutWith(files: Record<string, string>): string {
  const root = temporaryDirectory("slow-core-checkout-");
  const written = Object.entries({ "scripts/rstest/rstest.config.ts": config(root), "package.json": "{ \"type\": \"module\" }", ...files });
  for (const [path, text] of written) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  symlinkSync(join(REPOSITORY, "node_modules"), join(root, "node_modules"));
  return root;
}

const command = (root: string, arguments_: string[]) => runNode({ env: process.env } as Parameters<typeof runNode>[0], root, [CLI, "--root", root, ...arguments_]);

test("a file whose count moves with speed and a file that fails only when slow are named with both readings, and the check is red", () => {
  const root = checkoutWith({ "src/counts.e2e.test.ts": COUNTS_ON_SPEED, "src/starved.e2e.test.ts": FAILS_ON_A_SLOW_CORE });
  const { status, output } = command(root, ["--files", "src/counts.e2e.test.ts,src/starved.e2e.test.ts"]);
  assert.equal(status, 1, output);
  assert.match(output, /::error::src\/counts\.e2e\.test\.ts: started \d+ programs in the normal run and \d+ in the run with programs ended late/);
  assert.match(output, /::error::src\/starved\.e2e\.test\.ts: passed in the normal run and failed in the run on a slow core/);
});

test("a steady file is green, and so is one that opts out of the late end its count depends on", () => {
  const optedOut = `// slow-core: no-late-end -- its subject is how quickly the board is ended\n${COUNTS_ON_SPEED}`;
  const root = checkoutWith({ "src/steady.e2e.test.ts": STEADY, "src/ends.e2e.test.ts": optedOut });
  const { status, output } = command(root, ["--files", "src/steady.e2e.test.ts,src/ends.e2e.test.ts"]);
  assert.equal(status, 0, output);
  assert.match(output, /::notice::src\/ends\.e2e\.test\.ts: opts out of the late end/);
  assert.match(output, /steady\.e2e\.test\.ts -- normal: 1 programs, pass; late end: 1 programs, pass; slow core: 1 programs, pass/);
});

test("a run that is not over at its deadline is ended and says nothing of its files", async () => {
  const root = checkoutWith({ "src/steady.e2e.test.ts": STEADY });
  assert.equal(await runFiles({ root, mode: "normal", files: ["src/steady.e2e.test.ts"], core: 0, deadline: Date.now() }), null);
});

test("the files of a change are chosen from git, and a change to no module chooses none", () => {
  const root = checkoutWith({ "src/a.e2e.test.ts": "import \"./a.test.support.ts\";", "src/a.test.support.ts": "export {};", "README.md": "" });
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  fixtureGit(root, "init", "-q");
  fixtureGit(root, "add", "-A");
  fixtureGit(root, "commit", "-qm", "base");
  writeFileSync(join(root, "README.md"), "changed\n");
  const chooses = () => command(root, ["--base", "HEAD", "--choose-only"]).output.trim();
  assert.equal(chooses(), "");
  assert.match(command(root, ["--base", "HEAD"]).output, /affects no end-to-end test file/);
  writeFileSync(join(root, "src/a.test.support.ts"), "export const changed = 1;\n");
  assert.equal(chooses(), "src/a.e2e.test.ts");
});
