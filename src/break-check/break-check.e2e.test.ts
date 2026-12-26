// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every run is of a made-up repository's own small runner; the only scopes ended are the ones these tests start
/** HEY-439: `break-check` over a made-up repository, whose faults never end */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { liveDependencies } from "../ticket-mode/jobserver/budget-host.ts";
import type { Files } from "./break-check.e2e.test.types.ts";
import type { CanScope } from "./index.types.ts";
import { breakCheck } from "./command.ts";
import { scopeProperties } from "./limited-run.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));
const made: string[] = [];
after(() => {
  for (const directory of made) rmSync(directory, { recursive: true, force: true });
});

/** The selector of the made-up repository: every file is reached by the one check, which its runner imports. */
const SELECTOR = `const files = process.argv.slice(3);
console.log(JSON.stringify({ command: [process.execPath, "runner.mjs"], bailArguments: [], reportName: "REPORT",
  files: Object.fromEntries(files.map((file) => [file, [{ test: "check.mjs", distance: 1 }]])) }));`;
const RUNNER = `import { writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
const tests = [];
for (const file of process.argv.slice(2)) {
  const { check } = await import("./" + file);
  await sleep(Number(process.env.CHECK_MS ?? 400));
  let status = "pass";
  try { await check(); } catch { status = "fail"; }
  tests.push({ testPath: file, fullName: "settles", status });
}
writeFileSync(process.env.REPORT, JSON.stringify({ tests }));`;
/** What a loop does: it takes 10 MB a turn and stops at 1 GB, so a limit that fails cannot fill the host; or it says where it is, once. */
const SUPPORT = `import { writeFileSync } from "node:fs";
const kept = [];
export const hoard = () => { if (kept.length < 100) kept.push(Buffer.alloc(10_000_000, 1)); };
export const hang = () => { if (process.env.MARK) writeFileSync(process.env.MARK, String(process.pid)); };`;
const CHECK = `import { loops } from "./src/loops.ts";
import { hoards } from "./src/hoards.ts";
export const check = () => { loops(); hoards(); };`;

/** The source of `name`, a loop of `turn` that never runs, until the one fault of its file makes it run for ever. */
const looping = (name: string, turn: string): string => `import { ${turn} } from "../support.mjs";
export function ${name}(): void {
  const isDone = true;
  while (!isDone) ${turn}();
}
`;

const written = (root: string, files: Files): void => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};

/** A repository whose committed files are `base`, with `changed` written over them and not committed. */
function repository(base: Files, changed: Files): string {
  const root = mkdtempSync(join(tmpdir(), "break-check-repository-"));
  made.push(root);
  written(root, { "scripts/tests-reaching.ts": SELECTOR, "runner.mjs": RUNNER, "support.mjs": SUPPORT, "check.mjs": CHECK, ...base });
  fixtureGit(root, "init", "--quiet");
  fixtureGit(root, "add", "--all");
  fixtureGit(root, "commit", "--quiet", "--message=base");
  written(root, changed);
  return root;
}

const EMPTY = { "src/loops.ts": "export function loops(): void {}\n", "src/hoards.ts": "export function hoards(): void {}\n" };
const ENDLESS = { "src/loops.ts": looping("loops", "hang"), "src/hoards.ts": looping("hoards", "hoard") };

const copiesLeft = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith("atomaut-break-check-"));
const isRunning = (pid: number): boolean => existsSync(`/proc/${pid}`) && !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8"));
/** The processes whose command or working directory is in a copy of a run of this test's temporary directory. */
const processesInCopies = (): string[] => readdirSync("/proc").filter((name) => /^\d+$/.test(name)).filter((name) => {
  try {
    return isRunning(Number(name)) && readFileSync(`/proc/${name}/environ`, "utf8").includes(`${tmpdir()}/atomaut-break-check-`);
  } catch {
    return false;
  }
});

/** Run break-check in `root` with `canScope` and check the answer for both endless faults and that nothing of them is left. */
async function assertBothStopped(root: string, canScope: CanScope): Promise<string> {
  const lines: string[] = [];
  const print = (text: string): void => void lines.push(text);
  const dependencies = { cwd: root, environment: { ATOMAUT_BUDGET_JOBS: "1" }, print, complain: print, canScope, control: { systemctl: liveDependencies().systemctl } };
  const before = fixtureGit(root, "status", "--porcelain");
  assert.equal(await breakCheck(["--base", "HEAD", "--memory", "300M"], dependencies), 0);
  const report = lines.join("\n");
  assert.match(report, /\| src\/loops\.ts:3 \| `true` to `false` in `isDone = true` \| caught \(time limit, [\d.]+ s\) \|/);
  assert.match(report, /\| src\/hoards\.ts:3 \| `true` to `false` in `isDone = true` \| caught \(memory limit, 0\.3 GB\) \|/);
  assert.match(report, /2 faults, 2 tried, 2 caught, 0 not caught, 0 not reached\./);
  assert.equal(fixtureGit(root, "status", "--porcelain"), before, "the working tree is as it was");
  assert.equal(readFileSync(join(root, "src/loops.ts"), "utf8"), ENDLESS["src/loops.ts"]);
  assert.deepEqual(copiesLeft(), []);
  if (process.platform === "linux") assert.deepEqual(processesInCopies(), [], "no process of either fault is left");
  return report;
}

test("HEY-439: two faults that never end are each stopped by their own limit and caught, with no scope to hold them", async () => {
  const report = await assertBothStopped(repository(EMPTY, ENDLESS), async () => false);
  assert.match(report, /No systemd scope can be made here/);
});

const hasScopes = await liveDependencies().canScope(scopeProperties({ memoryBytes: 300 * 1024 * 1024, timeLimitMs: 60_000 }));

test("HEY-439: the same two faults are stopped by their scopes", { skip: !hasScopes && "no systemd scope can be made here" }, async () => {
  const report = await assertBothStopped(repository(EMPTY, ENDLESS), liveDependencies().canScope);
  assert.doesNotMatch(report, /No systemd scope/);
});

test("HEY-439: a stopped run leaves no copy and no process", async () => {
  const root = repository(EMPTY, ENDLESS);
  const mark = join(root, "..", `${root.split("/").at(-1)}.pid`);
  made.push(mark);
  const environment = { ...process.env, ATOMAUT_BUDGET_JOBS: "1", MARK: mark, CHECK_MS: "4000" };
  const child = spawn(process.execPath, [BIN, "break-check", "--base", "HEAD"], { cwd: root, env: environment, stdio: "ignore" });
  const exit = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  while (!existsSync(mark)) {
    assert.equal(child.exitCode, null, "break-check ended before its endless fault ran");
    await sleep(100);
  }
  child.kill("SIGTERM");
  assert.equal(await exit, 130);
  const endless = Number(readFileSync(mark, "utf8"));
  assert.equal(isRunning(endless), false);
  assert.deepEqual(copiesLeft(), []);
  assert.equal(readFileSync(join(root, "src/loops.ts"), "utf8"), ENDLESS["src/loops.ts"]);
});

test("HEY-439: a change of only types, comments or a moved file asks for no copy, share or test run", async () => {
  const value = "export const value = (given: number): number => given + 1;\n";
  const changes: Files[] = [
    { "src/value.ts": "export const value = (given: number | bigint): unknown => (given as number) + 1;\n" },
    { "src/value.ts": `// said\n${value}` },
  ];
  const typesAndComments = changes.map((changed) => repository({ "src/value.ts": value }, changed));
  const moved = repository({ "src/value.ts": value }, {});
  fixtureGit(moved, "mv", "src/value.ts", "src/moved.ts");
  for (const root of [...typesAndComments, moved]) await assertNothingAsked(root);
});

/** Run break-check in `root` and check that it has nothing to try and asks for nothing. */
async function assertNothingAsked(root: string): Promise<void> {
  const lines: string[] = [];
  const unasked = (): never => assert.fail("nothing is asked for");
  const print = (text: string): void => void lines.push(text);
  const dependencies = { cwd: root, environment: {}, print, complain: unasked, canScope: unasked, control: { systemctl: unasked } };
  assert.equal(await breakCheck(["--base", "HEAD"], dependencies), 0);
  assert.deepEqual(lines, ["break-check: no fault to try in what changed since HEAD, so nothing was run."]);
}

test("HEY-439: wrong arguments, no merge base and no selector exit 2", async () => {
  const root = repository({ "src/value.ts": "export const value = 1;\n" }, { "src/value.ts": "export const value = 2;\n" });
  const said: string[] = [];
  const complain = (text: string): void => void said.push(text);
  const dependencies = { cwd: root, environment: {}, print: complain, complain, canScope: async () => false, control: { systemctl: async () => "" } };
  assert.equal(await breakCheck(["--minutes", "0"], dependencies), 2);
  assert.equal(await breakCheck(["--base", "no-such-ref"], dependencies), 2);
  assert.equal(await breakCheck(["--base", "HEAD", "--selector", "none.ts"], dependencies), 2);
  assert.match(said.join("\n"), /--minutes must be a number above 0[\s\S]*no merge base with no-such-ref[\s\S]*none\.ts is missing/);
});
