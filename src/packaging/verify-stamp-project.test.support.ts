/**
 * The project the verify-stamp tests open from, twice: a real one (a git repository, a linked worktree and a `verify.mjs` run as a process) and
 * one held in memory, whose `git` and `spawn` answer as the real ones do. `verify-stamp-project.e2e.test.ts` runs one list of cases against both.
 * The author's tree is a linked worktree, as the gate meets it: the stamp lives in git's per-worktree file, and the gate reads one it did not write.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnvironment } from "../lib/git-env.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { readVerifyStamp, type VerifyReading } from "../specs/verify-stamp.ts";

export const STEPS = ["changed", "ts", "agentOrg"];
const ACCEPTANCE = 'Acceptance: node -e "process.exit(0)"';
const CLOSES = "Closes: none — a reason";
export const BODY = [ACCEPTANCE, CLOSES, "Mutation: none -- the fixture changes no test"].join("\n\n");
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * The project's `verify --check`: the contract `verify-stamp.ts` reads, in a script of its own so the spawn is the real one. It answers `--check` as the real one does, and the wording of its reasons is pinned by the project's own tests.
 */
const VERIFY_MJS = `
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const file = process.argv.find((arg) => arg.startsWith("--draft-body="))?.slice("--draft-body=".length);
const body = file ? readFileSync(file, "utf8") : null;
const head = git("rev-parse", "HEAD");
const path = git("rev-parse", "--path-format=absolute", "--git-path", "verify-stamp.json");
const reasons = [];
if (!existsSync(path)) reasons.push("no stamp: \`pnpm run verify\` has not run on this worktree");
else {
  const stamp = JSON.parse(readFileSync(path, "utf8"));
  if (stamp.head !== head) reasons.push(\`the stamp is for head \${stamp.head.slice(0, 9)}, this is \${head.slice(0, 9)}\`);
  if (stamp.bodyHash !== (body === null ? "none" : createHash("sha256").update(body).digest("hex"))) reasons.push("the stamp is for another body than the one now");
  for (const id of ${JSON.stringify(STEPS)}) if (stamp.steps?.[id]?.status !== "pass") reasons.push(\`step \${id}: \${stamp.steps?.[id]?.status ?? "did not run"}\`);
}
process.stdout.write(reasons.length === 0 ? "verify: GREEN\\n" : \`verify: RED\\n\${reasons.map((reason) => \`  - \${reason}\`).join("\\n")}\\n\`);
process.exit(reasons.length === 0 ? 0 : 1);
`;

export type StampOver = { body?: string, steps?: Record<string, string>, bodyHash?: string };
type Stamp = { head: string, dirty: boolean, bodyHash: string, steps: Record<string, { status: string, ms: number }> };

export type StampProject = {
  checkout: string;
  author: string;
  commit: (message: string) => string;
  head: () => string;
  stamp: (head: string, over?: StampOver) => void;
  git: (args: string[]) => string;
  read: (given: { dir: string, body: string }) => VerifyReading;
};

/**
 * A project checkout with a commit, and the author's linked worktree on a branch of its own.
 * @param options the fixture's settings
 * @param options.declares whether `package.json` has a `verify` script
 */
export function realProject({ declares = true } = {}): StampProject {
  const root = temporaryDirectory("verify-stamp-test-");
  const [checkout, author] = [join(root, "project"), join(root, "wt-author")];
  writeBaseRepository(checkout, { declares });
  realGit(["-C", checkout, "worktree", "add", "-q", "-b", "agent/x", author]);
  return realTree(checkout, author);
}

function writeBaseRepository(checkout: string, settings: Manifest): void {
  realGit(["init", "-q", "-b", "main", checkout]);
  realGit(["-C", checkout, "config", "user.email", "t@example.invalid"]);
  realGit(["-C", checkout, "config", "user.name", "t"]);
  writeManifest(checkout, settings);
  writeFileSync(join(checkout, "verify.mjs"), VERIFY_MJS);
  realGit(["-C", checkout, "add", "-A"]);
  realGit(["-C", checkout, "commit", "-q", "-m", "base"]);
}

type Manifest = { declares: boolean };

/**
 * @param dir where `package.json` is written
 * @param settings what it holds
 * @param settings.declares whether it has a `verify` script
 */
function writeManifest(dir: string, { declares }: Manifest): void {
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fixture-project", scripts: declares ? { verify: "node verify.mjs" } : {} }));
}

const realGit = (args: string[]) => execFileSync("git", args, { encoding: "utf8", env: sandboxGitEnvironment() });

function realTree(checkout: string, author: string): StampProject {
  const inAuthor = (...args: string[]) => realGit(["-C", author, ...args]).trim();
  const commit = (message: string) => {
    writeFileSync(join(author, "work.txt"), message);
    inAuthor("add", "-A");
    inAuthor("commit", "-q", "-m", message);
    return inAuthor("rev-parse", "HEAD");
  };
  const stampFile = () => inAuthor("rev-parse", "--path-format=absolute", "--git-path", "verify-stamp.json");
  const stamp = (head: string, over: StampOver = {}) => writeFileSync(stampFile(), JSON.stringify(stampOf(head, over)));
  return { checkout, author, commit, head: () => inAuthor("rev-parse", "HEAD"), stamp, git: realGit, read: (given) => readVerifyStamp(given) };
}

/**
 * The stamp `verify` writes for `head`: every step passed, unless `over` says otherwise. A step given as `""` did not run.
 * @param head the commit the stamp is written for
 * @param over the stamp's overrides
 */
function stampOf(head: string, over: StampOver): Stamp {
  const steps = Object.fromEntries(STEPS.map((id) => [id, { status: over.steps?.[id] ?? "pass", ms: 1 }]));
  for (const [id, status] of Object.entries(over.steps ?? {})) if (status === "") delete steps[id];
  return { head, dirty: false, bodyHash: over.bodyHash ?? sha256(over.body ?? BODY), steps };
}

type Memory = { heads: Map<string, string>, stamps: Map<string, Stamp> };

/**
 * The same project with no repository and no process: two folders holding a real `package.json`, and each tree's head and stamp as data.
 * @param options the fixture's settings
 * @param options.declares whether `package.json` has a `verify` script
 */
export function memoryProject({ declares = true } = {}): StampProject {
  const root = temporaryDirectory("verify-stamp-memory-");
  const [checkout, author] = [join(root, "project"), join(root, "wt-author")];
  for (const dir of [checkout, author]) {
    mkdirSync(dir);
    writeManifest(dir, { declares });
  }
  const memory: Memory = { heads: new Map([[checkout, sha1("base")], [author, sha1("base")]]), stamps: new Map() };
  return memoryTree(memory, checkout, author);
}

const sha1 = (text: string) => createHash("sha1").update(text).digest("hex");

function memoryTree(memory: Memory, checkout: string, author: string): StampProject {
  const head = () => memory.heads.get(author) as string;
  const commit = (message: string) => memory.heads.set(author, sha1(`${head()} ${message}`)).get(author) as string;
  return {
    checkout, author, head, commit,
    stamp: (at, over = {}) => { memory.stamps.set(author, stampOf(at, over)); },
    git: (args) => memoryGit(memory, checkout, args),
    read: (given) => readVerifyStamp({ ...given, spawn: (command, cwd) => memoryVerify(memory, { command, cwd }) }),
  };
}

function memoryGit({ heads }: Memory, checkout: string, args: string[]): string {
  if (args.join("\0") !== ["-C", checkout, "worktree", "list", "--porcelain"].join("\0")) throw new Error(`the in-memory git does not know: git ${args.join(" ")}`);
  return [...heads].map(([dir, head]) => `worktree ${dir}\nHEAD ${head}\n`).join("\n");
}

const CHECK_COMMAND = /^node verify\.mjs --check --draft-body=(\S+)$/;

function memoryVerify({ heads, stamps }: Memory, { command, cwd }: { command: string, cwd: string }) {
  const file = CHECK_COMMAND.exec(command)?.[1];
  const head = heads.get(cwd);
  if (file === undefined || head === undefined) return { status: 2, stdout: "", stderr: `the in-memory verify does not know: ${command} in ${cwd}` };
  const reasons = reasonsOf(stamps.get(cwd), head, readFileSync(file, "utf8"));
  if (reasons.length === 0) return { status: 0, stdout: "verify: GREEN\n", stderr: "" };
  return { status: 1, stdout: `verify: RED\n${reasons.map((reason) => `  - ${reason}`).join("\n")}\n`, stderr: "" };
}

function reasonsOf(stamp: Stamp | undefined, head: string, body: string): string[] {
  if (stamp === undefined) return ["no stamp: `pnpm run verify` has not run on this worktree"];
  const reasons = [];
  if (stamp.head !== head) reasons.push(`the stamp is for head ${stamp.head.slice(0, 9)}, this is ${head.slice(0, 9)}`);
  if (stamp.bodyHash !== sha256(body)) reasons.push("the stamp is for another body than the one now");
  for (const id of STEPS) if (stamp.steps[id]?.status !== "pass") reasons.push(`step ${id}: ${stamp.steps[id]?.status ?? "did not run"}`);
  return reasons;
}
