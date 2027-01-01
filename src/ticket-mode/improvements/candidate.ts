/**
 * The candidate of a proposal (HEY-642): a commit in a throwaway clone, so the checkout it is read from, its branches and its remotes are never written. Both versions then write a brief for
 * one made-up ticket, since a passage the brief of an evaluation never shows can only tie.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import type { ArmRequest } from "../../ticket-eval/run/arm-brief.types.ts";
import { ARM_ENTRY } from "../../ticket-eval/run/arms.ts";
import { git } from "../../ticket-eval/run/task-tree.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import type { Addition, BriefAsk, CandidateAsk, CloneAsk, GitFailure, MadeCandidate, OpenClone } from "./candidate.types.ts";
import { CHANGEABLE, checkedPassage } from "./patch-check.ts";

const BRIEF_MS = 120_000;
const run = promisify(execFile);
/** A regular file that was changed and neither renamed, linked nor given another mode, as `git diff --raw` writes it, with its path. */
const PLAIN_CHANGE = /^:100644 100644 \S+ \S+ M\t(?<path>.+)$/;

/** Makes the commit that `patch` is on the commit `at` of `source`, its `HEAD` when not given, in a clone under `work`. THROWS on a patch that may not be proposed. */
export function makeCandidate({ source, patch, work, at }: CandidateAsk): MadeCandidate {
  const clone = join(work, "repo");
  const base = cloneAtHead(source, clone, at);
  applyTo(clone, resolve(patch));
  return committed({ clone, base });
}

/** A clone of `source` under `work` at its `HEAD`, with the brief's source there. */
export function openClone({ source, work }: CloneAsk): OpenClone {
  const clone = join(work, "repo");
  const base = cloneAtHead(source, clone);
  return { clone, base, brief: git(["show", `${base}:${CHANGEABLE[0]}`], clone) };
}

/** Makes the commit on `base` that adds `add` to the `brief` in `clone`, right after the one place `after` is at. THROWS when it is there twice or never, or the passage may not be proposed. */
export function insertedCandidate({ clone, base, brief }: OpenClone, { after, add }: Addition): MadeCandidate {
  const found = brief.split(after).length - 1;
  if (found !== 1) throw new Error(`the sentence to insert after is in the brief ${found === 0 ? "never" : `${found} times`}, and must be there once`);
  const end = brief.indexOf(after) + after.length;
  writeFileSync(join(clone, CHANGEABLE[0]), `${brief.slice(0, end)} ${add}${brief.slice(end)}`);
  git(["add", "--", CHANGEABLE[0]], clone);
  return committed({ clone, base });
}

/** The candidate that what is staged in `clone` makes on `base`. */
function committed({ clone, base }: Pick<OpenClone, "clone" | "base">): MadeCandidate {
  git(["commit", "--quiet", "--message", "the proposed passage"], clone);
  const candidate = git(["rev-parse", "HEAD"], clone).trim();
  const path = changedPath(git(["diff", "--raw", "--no-renames", base, candidate], clone));
  const checked = checkedPassage({ before: git(["show", `${base}:${path}`], clone), after: git(["show", `${candidate}:${path}`], clone) });
  if (checked.refusal !== null) throw new Error(checked.refusal);
  return { clone, base, candidate, path, passage: checked.passage, diff: git(["diff", base, candidate], clone) };
}

/** Makes `clone` a repository of its own at `at`, the `HEAD` of `source` when not given, and answers that commit. */
function cloneAtHead(source: string, clone: string, at?: string): string {
  mkdirSync(clone, { recursive: true });
  const base = at ?? headOf(source);
  git(["init", "--quiet", "."], clone);
  git(["fetch", "--quiet", "--no-tags", resolve(source), base], clone);
  git(["checkout", "--quiet", "-B", "candidate", base], clone);
  return base;
}

/** The commit `source` is at. An installed release is no checkout, so the refusal says what to name. */
function headOf(source: string): string {
  try {
    return git(["rev-parse", "HEAD"], source).trim();
  } catch (error) {
    throw new Error(`${source} is not a git checkout with a commit: name an atomaut checkout with --repo`, { cause: error });
  }
}

function applyTo(clone: string, patch: string): void {
  try {
    git(["apply", "--index", "--whitespace=nowarn", patch], clone);
  } catch (error) {
    throw new Error(`the patch does not apply: ${String((error as GitFailure).stderr ?? error).trim()}`, { cause: error });
  }
}

/** The one file `raw` names as changed. THROWS unless it is exactly one a proposal may change, and only its text changed. */
function changedPath(raw: string): string {
  const lines = raw.split("\n").filter(Boolean);
  const path = lines.length === 1 ? PLAIN_CHANGE.exec(lines[0])?.groups?.path : undefined;
  if (path === undefined || !CHANGEABLE.includes(path)) throw new Error(`a proposal changes the text of ${CHANGEABLE.join(", ")} and nothing else: no other file, rename, link or mode`);
  return path;
}

/** Whether the base and the candidate of `made` write different briefs for one made-up ticket, in the folder `work`, reading the dependencies at `modules`. */
export async function writesAnotherBrief({ made, work, modules }: BriefAsk): Promise<boolean> {
  const { clone, base, candidate } = made;
  if (existsSync(modules) && !existsSync(join(clone, "node_modules"))) symlinkSync(modules, join(clone, "node_modules"));
  const unchanged = await briefAt(clone, base, join(work, "brief"));
  return unchanged !== await briefAt(clone, candidate, join(work, "brief"));
}

/** The brief the version `revision` of `clone` writes, in the folder `box`. */
async function briefAt(clone: string, revision: string, box: string): Promise<string> {
  git(["checkout", "--quiet", "--detach", revision], clone);
  rmSync(box, { recursive: true, force: true });
  const ticketDirectory = join(box, "ticket");
  mkdirSync(ticketDirectory, { recursive: true });
  const requestFile = join(box, "request.json");
  writeFileSync(requestFile, JSON.stringify(madeUpRequest(box, ticketDirectory)));
  await run(process.execPath, [join(clone, ARM_ENTRY), requestFile], { env: { ...process.env, ATOMAUT_HOST: join(box, "no-host.json") }, timeout: BRIEF_MS });
  return readFileSync(join(ticketDirectory, BRIEF_FILE), "utf8");
}

const madeUpRequest = (box: string, ticketDirectory: string): ArmRequest => ({
  version: 1, ticket: { key: "EXAMPLE-1", title: "An example ticket", description: "Do the example.", branch: "example" }, repo: "app",
  place: { folder: join(box, "folder"), ticketDir: ticketDirectory, clones: { app: join(box, "app") }, standIns: join(box, "bin") },
  attachments: [], now: 0,
});
