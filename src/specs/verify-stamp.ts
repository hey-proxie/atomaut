import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
/** Kept for the packaging test support, which imports the type from here; the type lives in verify-stamp.types.ts. */
export type { VerifyReading } from "./verify-stamp.types.ts";
import { homeHostConfig } from "../host/host-config.ts";
import { cloneOfDeclared } from "../project/declared-clone.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { HOME_CHECKOUT, declaredCodeOrNone, homeProjectDeclaration } from "../project/project-config.ts";
import type { CheckOutcome, CloneHostReader, CodeRepositoryReader, GitRunner, ManifestReader, RefusalWhere, VerifyDeclaration, VerifyReading, WorktreeQuery } from "./verify-stamp.types.ts";

export const VERIFY_STATE = Object.freeze({ GREEN: "green", RED: "red", NO_VERIFY: "no-verify" });

/** What `verify --check` prints for each reason: `  - <reason>`. */
const REASON_LINE = /^\s+- (.+)$/;
const SHORT_SHA = 9;
const CHECK_TIMEOUT_MS = 60_000;

/**
 * @param command the shell command to run
 * @param cwd the directory it runs in
 */
const defaultSpawn = (command: string, cwd: string): CheckOutcome => {
  const done = spawnSync(command, { cwd, shell: true, encoding: "utf8", env: sandboxGitEnvironment(), timeout: CHECK_TIMEOUT_MS });
  return { status: done.status, stdout: done.stdout ?? "", stderr: done.stderr ?? "" };
};

/**
 * The checkout whose worktrees the stamps of a scope's pull requests live in: the tick's own for the primary (`key` ""), the host's
 * declared clone for a keyed repository, and `undefined` -- never a guess -- for a key the host gives none or a host it cannot read.
 * A11-292: found by the key, else by the declared repository's name (`.github` for the key `github`), as {@link cloneOfDeclared} says.
 * An unreadable host declaration leaves the pull requests unstamped, which accuses nobody.
 * @param key the scope's key: `""` for the primary, else the declared repository's key
 * @param host reads the host's declared clones, `homeHostConfig` by default
 * @param code reads the declared code repositories, `declaredCodeOrNone` by default
 */
export function verifyCheckoutOf(key: string, host: CloneHostReader = homeHostConfig, code: CodeRepositoryReader = declaredCodeOrNone): string | undefined {
  if (key === "") return HOME_CHECKOUT;
  return declaredCloneOf(key, host, code);
}

function declaredCloneOf(key: string, host: CloneHostReader, code: CodeRepositoryReader): string | undefined {
  try {
    const found = cloneOfDeclared(host().clones, key, code());
    return "clone" in found ? found.clone : undefined;
  } catch {
    return undefined;
  }
}

/**
 * THE GATE'S SIDE: stamp `verifyStamp` on each DRAFT, the only pull requests the ready action reaches, so `settledVerdictOrder`
 * -- which reads only the pull request -- can withhold it. A pull request nobody read stays unstamped and is NOT accused
 * (`stallReasonOf`'s rule for `armed` and `ejection`), and a project with no verify script is stamped `no-verify`.
 * `body` is the pull request's body from the list the gate already holds, so an edited body reads stale.
 * An unreadable manifest or failed `git` is red with its reason and never thrown: the tick must survive it, and "could not read" is not "green".
 * @param prs the pull requests the gate holds
 * @param given what the stamps are read with
 * @param given.checkout the checkout the stamps are read from, `undefined` when there is none
 * @param given.git runs a git command and returns its output
 * @param given.read reads the stamp in a worktree
 */
export function withVerifyStamps(prs: any[], { checkout, git = defaultGit, read = readVerifyStamp }: { checkout: string | undefined; git?: GitRunner; read?: typeof readVerifyStamp; }) {
  if (checkout === undefined || prs.every((pr) => pr?.isDraft !== true)) return prs;
  return prs.map((pr) => (pr?.isDraft === true ? { ...pr, verifyStamp: pullRequestStamp(pr, { checkout, git, read }) } : pr));
}

type VerifyGiven = { checkout: string; git: GitRunner; read: typeof readVerifyStamp; };

function pullRequestStamp(pr: any, given: VerifyGiven): VerifyReading {
  try {
    return stampOfPullRequest(pr, given);
  } catch (error) {
    return { state: VERIFY_STATE.RED, project: basename(given.checkout), reasons: [`the stamp could not be read: ${(error as any)?.message ?? error}`] };
  }
}

function stampOfPullRequest(pr: any, { checkout, git, read }: VerifyGiven): VerifyReading {
  const head = String(pr.headRefOid ?? "");
  const { script, project } = verifyDeclaration(checkout);
  if (script === null) return { state: VERIFY_STATE.NO_VERIFY, reasons: [], project };
  const directory = head === "" ? null : worktreeAtHead({ checkout, head, git });
  if (directory === null) {
    return { state: VERIFY_STATE.RED, project, reasons: [`no worktree of ${project} is at head ${head.slice(0, SHORT_SHA)}, so there is no stamp for it`] };
  }
  return read({ dir: directory, body: String(pr.body ?? "") });
}

/**
 * The worktree of `checkout`'s repository whose HEAD is `head`, or null when none is. `git worktree list` names every linked
 * tree and the primary one, so the author's tree is found wherever it lives.
 * A stamp is keyed by the head it was made for, so a push after it leaves no worktree at the new head until verified again: the thing marked ready is the thing that was verified.
 * The stamp lives in each worktree's own git directory, so it is never shared between worktrees.
 * @param given the checkout, the head and the git runner
 * @param given.checkout the checkout whose worktrees are listed
 * @param given.head the commit the worktree must be at
 * @param given.git runs a git command and returns its output
 */
export function worktreeAtHead({ checkout, head, git }: WorktreeQuery): string | null {
  const listing = git(["-C", checkout, "worktree", "list", "--porcelain"]);
  for (const entry of listing.split("\n\n")) {
    const directory = /^worktree (.+)$/m.exec(entry)?.[1];
    if (directory !== undefined && /^HEAD (\S+)$/m.exec(entry)?.[1] === head) return directory;
  }
  return null;
}

/**
 * The project's `verify` script and its name, or `script: null` when it declares none. A `package.json` that is missing
 * declares none; one that cannot be parsed THROWS, since reading it as "none" would let every pull request through.
 * A project with no verify script is not refused, and the caller is told so by name (`no-verify`), since a silent pass is how a gap stays invisible.
 * @param directory the checkout whose `package.json` is read
 * @param read reads a file's text, `readFileSync` by default
 */
export function verifyDeclaration(directory: string, read: ManifestReader = readFileSync): VerifyDeclaration {
  const text = packageJsonText(directory, read);
  if (text === null) return { script: null, project: basename(directory) };
  const manifest = JSON.parse(text);
  const script = manifest?.scripts?.verify;
  return { script: typeof script === "string" && script !== "" ? script : null, project: String(manifest?.name ?? basename(directory)) };
}

function packageJsonText(directory: string, read: ManifestReader): string | null {
  try {
    return read(join(directory, "package.json"), "utf8");
  } catch (error) {
    if ((error as any)?.code === "ENOENT") return null;
    throw new Error(`${join(directory, "package.json")} cannot be read: ${(error as any)?.message ?? error}`, { cause: error });
  }
}

/**
 * THE STAMP IN `dir` READ AGAINST `body`, through the project's own `verify --check`.
 * It never re-runs `verify` nor re-implements its verdict, since a second copy of its rule would drift; the body reaches the check as `--draft-body`, because the stamp holds the body's hash.
 * @param given the worktree, the body and the means to run and read
 * @param given.dir the worktree whose stamp is read
 * @param given.body the body being sent
 * @param given.spawn runs the check, `defaultSpawn` by default
 * @param given.read reads the `package.json`, `readFileSync` by default
 */
export function readVerifyStamp({ dir, body, spawn = defaultSpawn, read }: { dir: string; body: string; spawn?: typeof defaultSpawn; read?: Parameters<typeof verifyDeclaration>[1]; }): VerifyReading {
  const { script, project } = verifyDeclaration(dir, read);
  if (script === null) return { state: VERIFY_STATE.NO_VERIFY, reasons: [], project };
  return checkBodyInScratch({ dir, body, script, project, spawn });
}

function checkBodyInScratch({ dir, body, script, project, spawn }: { dir: string; body: string; script: string; project: string; spawn: typeof defaultSpawn; }): VerifyReading {
  const scratch = mkdtempSync(join(tmpdir(), "verify-stamp-"));
  try {
    const bodyFile = writeBodyFile(scratch, body);
    return readingFromCheck(spawn(`${script} --check --draft-body=${bodyFile}`, dir), project);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function writeBodyFile(scratch: string, body: string): string {
  const bodyFile = join(scratch, "body.md");
  writeFileSync(bodyFile, body);
  return bodyFile;
}

/**
 * PURE. The reading a `verify --check` run amounts to. A check that did not answer in its own words (exit 2, a missing command, a timeout) is red and says so, never green.
 * @param result the check's exit status and its output
 * @param result.status the exit status, `null` when there is none
 * @param result.stdout the check's standard output
 * @param result.stderr the check's standard error
 * @param project the repository's name
 */
export function readingFromCheck({ status, stdout, stderr }: CheckOutcome, project: string): VerifyReading {
  if (status === 0) return { state: VERIFY_STATE.GREEN, reasons: [], project };
  const reasons = stdout.split("\n").map((line) => REASON_LINE.exec(line)?.[1]).filter((reason) => reason !== undefined);
  if (status === 1 && reasons.length > 0) return { state: VERIFY_STATE.RED, reasons: (reasons as string[]), project };
  const said = `${stderr}${stdout}`.trim().split("\n").at(-1) ?? "";
  return { state: VERIFY_STATE.RED, project, reasons: [`the project's verify check did not answer (exit ${status ?? "none"})${said ? `: ${said}` : ""}`] };
}

function defaultGit(arguments_: string[]) {
  const done = spawnSync("git", arguments_, { encoding: "utf8", env: sandboxGitEnvironment() });
  if (done.status !== 0) throw new Error(`git ${arguments_.join(" ")} failed: ${done.stderr.trim()}`);
  return done.stdout;
}

/**
 * The one line a reading is reported in, for the door that refuses on it (`pr:open`).
 * @param reading the reading that refused the pull request
 * @param where the body file the caller is sending
 * @param where.bodyFile the body file, `null` when the caller has none
 */
export function verifyRefusalLine(reading: VerifyReading, { bodyFile }: RefusalWhere) {
  return `pr-open: REFUSED -- a READY pull request needs a green verify stamp for this head and this body, and ${reading.reasons.join("; ")}. `
    + `Run \`${verifyCommand(bodyFile)}\`, then open again; a DRAFT opens without one. Nothing was sent (${homeProjectDeclaration().tracker[0].repo}#3215).`;
}

/**
 * THE COMMAND THAT MAKES A STAMP GREEN, as a refusal must name it.
 * @param bodyFile the body file the caller is sending, when it has one
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a refusal with no body file, which a default parameter does not take
export function verifyCommand(bodyFile: string | null) {
  return `pnpm run verify -- --draft-body=${bodyFile || "<the body file>"}`;
}
