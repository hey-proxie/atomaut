/** HEY-439: a made-up repository for `break-check`, whose faults never end, and what its tests check of a run */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { liveDependencies } from "../ticket-mode/jobserver/budget-host.ts";
import type { Files } from "./break-check.e2e.test.types.ts";
import type { CanScope } from "./index.types.ts";
import { breakCheck } from "./command.ts";
import { canSandbox } from "./isolation.ts";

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
export const hang = () => { if (process.env.MARK) writeFileSync("mark", "looping"); };`;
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

export const written = (root: string, files: Files): void => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};

/** A repository whose committed files are `base`, with `changed` written over them and not committed. */
export function repository(base: Files, changed: Files): string {
  const root = temporaryDirectory("break-check-repository-");
  written(root, { "scripts/tests-reaching.ts": SELECTOR, "runner.mjs": RUNNER, "support.mjs": SUPPORT, "check.mjs": CHECK, ...base });
  fixtureGit(root, "init", "--quiet");
  fixtureGit(root, "add", "--all");
  fixtureGit(root, "commit", "--quiet", "--message=base");
  written(root, changed);
  return root;
}

export const EMPTY = { "src/loops.ts": "export function loops(): void {}\n", "src/hoards.ts": "export function hoards(): void {}\n" };
export const ENDLESS = { "src/loops.ts": looping("loops", "hang"), "src/hoards.ts": looping("hoards", "hoard") };

export const copiesLeft = (): string[] => readdirSync(tmpdir()).filter((name) => name.startsWith("atomaut-break-check-"));
export const isRunning = (pid: number): boolean => existsSync(`/proc/${pid}`) && !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8"));
/** The processes whose command or working directory is in a copy of a run of this test's temporary directory. */
export const processesInCopies = (): string[] => readdirSync("/proc").filter((name) => /^\d+$/.test(name)).filter((name) => {
  try {
    return isRunning(Number(name)) && readFileSync(`/proc/${name}/environ`, "utf8").includes(`${tmpdir()}/atomaut-break-check-`);
  } catch {
    return false;
  }
});

/** Run break-check in `root` with `canScope` and check the answer for both endless faults and that nothing of them is left. */
export async function assertBothStopped(root: string, canScope: CanScope): Promise<string> {
  const { lines, print } = listening();
  const dependencies = { cwd: root, environment: { ATOMAUT_BUDGET_JOBS: "1" }, print, complain: print, canScope, control: { systemctl: liveDependencies().systemctl }, canSandbox };
  const before = fixtureGit(root, "status", "--porcelain");
  assert.equal(await breakCheck(["--base", "HEAD", "--memory", "300M"], dependencies), 0);
  const report = lines.join("\n");
  assert.match(report, /\| src\/loops\.ts:3 \| `true` to `false` in `isDone = true` \| caught \(time limit, [\d.]+ s\) \|/);
  assert.match(report, /\| src\/hoards\.ts:3 \| `true` to `false` in `isDone = true` \| caught \(memory limit, 0\.3 GB\) \|/);
  assert.match(report, /2 faults, 2 tried, 2 caught, 0 not caught, 0 not reached\./);
  assertNothingLeft(root, before);
  return report;
}

/** Check that the checkout at `root` is as `before`, and that no copy or process of a fault is left. */
function assertNothingLeft(root: string, before: string): void {
  assert.equal(fixtureGit(root, "status", "--porcelain"), before, "the working tree is as it was");
  assert.equal(readFileSync(join(root, "src/loops.ts"), "utf8"), ENDLESS["src/loops.ts"]);
  assert.deepEqual(copiesLeft(), []);
  if (process.platform === "linux") assert.deepEqual(processesInCopies(), [], "no process of either fault is left");
}

/** The failed units of the user's manager that are break-check's, started by the process `pid`. */
export async function failedScopesOf(pid: number): Promise<string[]> {
  const listed = await liveDependencies().systemctl(["list-units", "--state=failed", "--plain", "--no-legend", "*break-check*.scope"]);
  return listed.split("\n").filter((line) => line.includes(String(pid)));
}

/** A printer, and the lines it was given. */
export function listening() {
  const lines: string[] = [];
  return { lines, print: (text: string): void => void lines.push(text) };
}

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));

/** `break-check` of its own process in `root`, whose endless fault writes the file `mark` in its copy. */
export function startedBreakCheck(root: string): ChildProcess {
  const environment = { ...process.env, ATOMAUT_BUDGET_JOBS: "1", MARK: "1", CHECK_MS: "4000" };
  return spawn(process.execPath, [BIN, "break-check", "--base", "HEAD"], { cwd: root, env: environment, stdio: "ignore" });
}

/** Wait until a copy holds the mark of the endless fault, while `child` still runs. */
export async function appears(child: ChildProcess): Promise<void> {
  while (copiesLeft().every((name) => !existsSync(join(tmpdir(), name, "copy-0", "mark")))) {
    assert.equal(child.exitCode, null, "break-check ended before its endless fault ran");
    await sleep(100);
  }
}
