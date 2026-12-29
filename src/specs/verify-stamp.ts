import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { thrownFields } from "../lib/thrown.ts";
/** Kept for the packaging test support, which imports the type from here; the type lives in verify-stamp.types.ts. */
export type { VerifyReading } from "./verify-stamp.types.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import type { CheckOutcome, ManifestReader, RefusalWhere, VerifyDeclaration, VerifyReading } from "./verify-stamp.types.ts";

export const VERIFY_STATE = Object.freeze({ GREEN: "green", RED: "red", NO_VERIFY: "no-verify" });

/** What `verify --check` prints for each reason: `  - <reason>`. */
const REASON_LINE = /^\s+- (.+)$/;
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
    if (thrownFields(error).code === "ENOENT") return null;
    throw new Error(`${join(directory, "package.json")} cannot be read: ${thrownFields(error).message ?? error}`, { cause: error });
  }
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
export function verifyCommand(bodyFile: string | null) {
  return `pnpm run verify -- --draft-body=${bodyFile || "<the body file>"}`;
}
