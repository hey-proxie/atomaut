#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: rescue one file's change off a stranded branch WITHOUT reverting what main gained since
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import type { MergeFileFailure, MergeResult, RescueRequest, ThreeCopies, Verdict, VerdictInput } from "./rescue-hunk.types.ts";

/** `git merge-file` returns >127 for a real error; anything up to it is the conflict count. */
const GIT_ERROR_STATUS = 128;

/** Enough to recognise a redaction or a rename; the full list is the diff. */
const GAINED_SHOWN = 12;

/** Long enough to recognise a redaction or an import; the full line is in the file. */
const GAINED_LINE_WIDTH = 110;

/**
 * A rescue reads the published branch and `origin/main`, never a local copy, which may be stale.
 * The gained lines print before the verdict, even on a clean merge, because a clean merge still means main moved.
 */
function main() {
  refuseUnknownFlags(["--from=", "--file=", "--apply"],
    { entry: import.meta.url, command: "pnpm run rescue:hunk" });
  const from = flagValue(process.argv, "from");
  const file = flagValue(process.argv, "file");
  if (!from || !file) {
    process.stderr.write("rescue:hunk needs --from=<branch> and --file=<path>.\n");
    process.exit(2);
  }
  rescueFile({ from, file, apply: process.argv.includes("--apply") });
}

/**
 * Reports the rescue of `file` from `from`, and writes the merged copy only when `apply` says so.
 * @param request the branch, the file and whether to write it
 * @param request.from the branch the change is rescued from
 * @param request.file the file to rescue
 * @param request.apply whether the merged copy is written
 */
function rescueFile({ from, file, apply }: RescueRequest): void {
  const { branchRef, baseSha, texts } = readRescueSources(from, file);
  process.stdout.write(`\n  rescue:hunk  ${file}\n  from ${branchRef}   base ${baseSha.slice(0, 12)}\n\n`);
  reportGained(texts);
  const { merged, conflicts } = mergeAndShow(texts);
  const verdict = decide({ conflicts, reason: process.env.A11Y_RESCUE_REASON });
  process.stdout.write(`  ${verdict.apply ? "OK" : "REFUSING"} — ${verdict.why}\n`);
  if (!verdict.apply) process.exit(1);
  if (apply) writeMerged(file, merged);
  else process.stdout.write("  (report only; pass --apply to write the file)\n");
}

/**
 * The branch's ref, its merge base with main, and the file at the base, on main and on the branch.
 * @param from the branch the change is rescued from
 * @param file the file to rescue
 */
function readRescueSources(from: string, file: string) {
  const branchRef = from.startsWith("origin/") ? from : `origin/${from}`;
  const baseSha = git(["merge-base", "origin/main", branchRef]).trim();
  const texts: ThreeCopies = {
    base: git(["show", `${baseSha}:${file}`]),
    main: git(["show", `origin/main:${file}`]),
    branch: git(["show", `${branchRef}:${file}`]),
  };
  return { branchRef, baseSha, texts };
}

/**
 * Prints the lines main gained in the file since the base, up to `GAINED_SHOWN` of them.
 * @param texts the file at the common base, on main, and on the branch
 * @param texts.base the file at the common base
 * @param texts.main the file on main
 * @param texts.branch the file on the branch
 */
function reportGained(texts: ThreeCopies): void {
  const gained = linesGained(texts.base, texts.main);
  process.stdout.write(`  main has gained ${gained.length} line(s) in this file since the base`
    + `${gained.length > 0 ? ":" : "."}\n`);
  for (const line of gained.slice(0, GAINED_SHOWN)) process.stdout.write(`    + ${line.slice(0, GAINED_LINE_WIDTH)}\n`);
  if (gained.length > GAINED_SHOWN) process.stdout.write(`    ... and ${gained.length - GAINED_SHOWN} more\n`);
  process.stdout.write("\n");
}

/**
 * Merges the three copies and prints each conflicted region.
 * @param texts the file at the common base, on main, and on the branch
 * @param texts.base the file at the common base
 * @param texts.main the file on main
 * @param texts.branch the file on the branch
 */
function mergeAndShow(texts: ThreeCopies): MergeResult {
  const result = mergeThreeWay(texts);
  for (const region of conflictRegions(result.merged)) process.stdout.write(`${region}\n\n`);
  return result;
}

/**
 * Writes the merged copy over `file`, and says so.
 * @param file the file to rescue
 * @param merged the merged text
 */
function writeMerged(file: string, merged: string): void {
  writeFileSync(file, merged);
  process.stdout.write(`  wrote ${file}\n`);
}

/**
 * Lines present in `after` and not in `before`, ignoring order and whitespace-only difference.
 *
 * Deliberately a SET comparison rather than a diff: the question a rescue asks is "what did main gain
 * that I am about to overwrite", not "where". A moved line is not a loss and would be noise here.
 * Reverts that change no behaviour raise no conflict and no build error, so these lines are reported even on a clean merge.
 * @param before the file at the common base
 * @param after the file on main
 */
export function linesGained(before: string, after: string): string[] {
  const seen = new Set(before.split("\n").map((line) => line.trim()));
  return after.split("\n").map((line) => line.trim()).filter((line) => line.length > 0 && !seen.has(line));
}

/**
 * The three-way merge, and the count of hunks that could not be applied without overwriting main.
 * A checkout of the branch's file would revert every edit main made since the base, and no hook catches that, so the branch's edits are merged onto main's copy instead.
 * @param texts the file at the common base, on main, and on the branch
 * @param texts.base the file at the common base
 * @param texts.main the file on main
 * @param texts.branch the file on the branch
 */
export function mergeThreeWay({ base, main, branch }: ThreeCopies): MergeResult {
  const directory = mkdtempSync(join(tmpdir(), "rescue-hunk-"));
  try {
    return mergeCopiesIn(directory, { base, main, branch });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Writes the three copies into `directory` and merges them there.
 * @param directory the directory the copies are written to
 * @param texts the file at the common base, on main, and on the branch
 * @param texts.base the file at the common base
 * @param texts.main the file on main
 * @param texts.branch the file on the branch
 */
function mergeCopiesIn(directory: string, texts: ThreeCopies): MergeResult {
  const paths: ThreeCopies = { base: join(directory, "base"), main: join(directory, "main"), branch: join(directory, "branch") };
  writeFileSync(paths.base, texts.base);
  writeFileSync(paths.main, texts.main);
  writeFileSync(paths.branch, texts.branch);
  return mergeFile(paths);
}

/**
 * `git merge-file` exits with the conflict count, so the refusal is read from its status rather than from a three-way diff re-derived here.
 * `-p` prints the merge instead of editing the main copy in place, so the working tree is written only on `--apply`.
 * @param paths the main, base and branch copies on disk
 * @param paths.base the file at the common base
 * @param paths.main the file on main
 * @param paths.branch the file on the branch
 */
function mergeFile(paths: ThreeCopies): MergeResult {
  try {
    const merged = execFileSync("git",
      ["merge-file", "-p", "--diff3", "-L", "main", "-L", "base", "-L", "branch",
        paths.main, paths.base, paths.branch],
      { encoding: "utf8", env: sandboxGitEnvironment() });
    return { merged, conflicts: 0 };
  } catch (error) {
    return mergeOfFailedStatus(error);
  }
}

/**
 * The merge `git merge-file` left behind when it exited with the conflict count, or the error itself when git failed.
 * @param error what `git merge-file` threw
 */
function mergeOfFailedStatus(error: unknown): MergeResult {
  const failed = error as MergeFileFailure;
  const status = failed.status ?? GIT_ERROR_STATUS;
  if (status >= GIT_ERROR_STATUS) throw error;
  return { merged: failed.stdout, conflicts: status };
}

// eslint-disable-next-line unicorn/name-replacements -- the census test in src/packaging matches this call by its text, "git", args, and that test file is held
function git(args: string[]) {
  return execFileSync("git", args, { encoding: "utf8", env: sandboxGitEnvironment() });
}

/**
 * May this rescue be applied? Pure, so the refusal is testable without a repository.
 *
 * A conflict is not an error to be worked around -- it IS the finding, and the reason this tool exists.
 * `reason` does not make it safe; it makes it ATTRIBUTABLE.
 * @param input the conflict count and the override reason
 * @param input.conflicts the hunks that would replace a line main changed since the base
 * @param input.reason the override reason from the environment, or none
 */
export function decide({ conflicts, reason }: VerdictInput): Verdict {
  if (conflicts === 0) return { apply: true, why: "no hunk touches a line main changed since the base" };
  if (reason) return { apply: true, why: `overridden: ${reason}` };
  return {
    apply: false,
    why: `${conflicts} hunk(s) would replace a line main changed since the base. Read the region(s) above: `
      + "if main's side is a redaction, a rename or a correction, the branch's line is STALE and must not "
      + "win. To take the branch's side anyway, name why:\n"
      + '  A11Y_RESCUE_REASON="<why>" pnpm run rescue:hunk --from=<branch> --file=<path> --apply',
  };
}

/**
 * The conflicted regions of a `--diff3` merge, as text, so a refusal can SHOW what it refused rather than
 * counting it. "3 conflicts" sends the reader to open the file; the region tells them whether main's line
 * is a redaction they must keep or a rename the branch predates.
 * @param merged the merged text, with its conflict markers
 */
export function conflictRegions(merged: string): string[] {
  const regions: string[] = [];
  let current: string[] | null = null;
  for (const line of merged.split("\n")) {
    current = advanceRegion(current, line, regions);
  }
  return regions;
}

/**
 * Takes one line of a merge into the region being read, and returns the region still open after it.
 * @param current the region open before this line, or null when none is
 * @param line the line of the merge
 * @param regions the finished regions, which a closing line adds its region to
 */
function advanceRegion(current: string[] | null, line: string, regions: string[]): string[] | null {
  if (line.startsWith("<<<<<<<")) return [line];
  if (current === null) return null;
  current.push(line);
  if (!line.startsWith(">>>>>>>")) return current;
  regions.push(current.join("\n"));
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
