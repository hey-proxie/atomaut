/**
 * The project the verify-stamp tests open from, twice: a real one (a git repository, a linked worktree and a `verify.mjs` run as a process) and
 * one held in memory, whose `git` and `spawn` answer as the real ones do. `verify-stamp-project.e2e.test.ts` runs one list of cases against both.
 * The author's tree is a linked worktree, as the gate meets it: the stamp lives in git's per-worktree file, and the gate reads one it did not write.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readVerifyStamp } from "../../specs/verify-stamp.ts";
import type { Manifest, Memory, Stamp, StampOver, StampProject, VerifyCommand } from "./verify-stamp-project.test.support.types.ts";

export const STEPS = ["changed", "ts", "agentOrg"];
const ACCEPTANCE = 'Acceptance: node -e "process.exit(0)"';
const CLOSES = "Closes: none — a reason";
export const BODY = [ACCEPTANCE, CLOSES, "Mutation: none -- the fixture changes no test"].join("\n\n");
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * @param directory where `package.json` is written
 * @param settings what it holds
 * @param settings.declares whether it has a `verify` script
 */
function writeManifest(directory: string, { declares }: Manifest): void {
  writeFileSync(join(directory, "package.json"), JSON.stringify({ name: "fixture-project", scripts: declares ? { verify: "node verify.mjs" } : {} }));
}

/**
 * The stamp `verify` writes for `head`: every step passed, unless `over` says otherwise. A step given as `""` did not run.
 * @param head the commit the stamp is written for
 * @param over the stamp's overrides
 */
function stampOf(head: string, over: StampOver): Stamp {
  const steps = Object.fromEntries(STEPS.map((id) => [id, { status: over.steps?.[id] ?? "pass", ms: 1 }]));
  const overridden = Object.entries(over.steps ?? {});
  for (const [id, status] of overridden) if (status === "") delete steps[id];
  return { head, dirty: false, bodyHash: over.bodyHash ?? sha256(over.body ?? BODY), steps };
}

/**
 * The same project with no repository and no process: two folders holding a real `package.json`, and each tree's head and stamp as data.
 * @param options the fixture's settings
 * @param options.declares whether `package.json` has a `verify` script
 */
export function memoryProject({ declares = true } = {}): StampProject {
  const root = temporaryDirectory("verify-stamp-memory-");
  const [checkout, author] = [join(root, "project"), join(root, "wt-author")];
  for (const directory of [checkout, author]) {
    mkdirSync(directory);
    writeManifest(directory, { declares });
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
    git: (commandArguments) => memoryGit(memory, checkout, commandArguments),
    read: (given) => readVerifyStamp({ ...given, spawn: (command, cwd) => memoryVerify(memory, { command, cwd }) }),
  };
}

function memoryGit({ heads }: Memory, checkout: string, commandArguments: string[]): string {
  if (commandArguments.join("\0") !== ["-C", checkout, "worktree", "list", "--porcelain"].join("\0")) throw new Error(`the in-memory git does not know: git ${commandArguments.join(" ")}`);
  return [...heads].map(([directory, head]) => `worktree ${directory}\nHEAD ${head}\n`).join("\n");
}

const CHECK_COMMAND = /^node verify\.mjs --check --draft-body=(\S+)$/;

function memoryVerify({ heads, stamps }: Memory, { command, cwd }: VerifyCommand) {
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
