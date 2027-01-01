// @ts-check
/**
 * What `trial-main.ts` reads (HEY-675): the notes and the hand sorting of one folder, and the code of each clone as it was at one time.
 */
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { HandSorting } from "./comparison.types.ts";
import type { MergedPull, Note, Repository } from "./triage.types.ts";
import type { HandVerdict, StoredNote } from "./trial-inputs.types.ts";

const run = promisify(execFile);

/** A line of `merged.txt`: `name#number time title`. */
const MERGED_LINE = /^([\w.-]+)#(\d+) (\S+) (.*)$/;
/** A line of an `applied-*.txt` that names a ticket that was filed, which went to the queue or the backlog: one that only records a decision names a ticket there was. */
const FILED_LINE = /^[A-Z][A-Z0-9]*-\d+ (?:queued|backlog)\b/;

/**
 * The notes of `batch-*.json` in `folder`, a member's missing repository as null.
 * @param folder the folder of the sorting by hand
 */
export async function notesIn(folder: string): Promise<Note[]> {
  const stored = await listsOf<StoredNote>(folder, /^batch-.*\.json$/);
  return stored.map(({ id, severity, members }) => ({
    id, ...(severity && { severity }), members: members.map(({ title, description, from = null, repository = null }) => ({ title, description, from, repository })),
  }));
}

async function listsOf<Item>(folder: string, pattern: RegExp): Promise<Item[]> {
  const texts = await textsOf(folder, pattern);
  return texts.flatMap((text) => JSON.parse(text) as Item[]);
}

async function textsOf(folder: string, pattern: RegExp): Promise<string[]> {
  const names = await readdir(folder);
  const matching = names.filter((name) => pattern.test(name)).toSorted((a, b) => a.localeCompare(b));
  return Promise.all(matching.map((name) => readFile(join(folder, name), "utf8")));
}

/**
 * The verdicts of `out-*.json` and the tickets of `applied-*.txt` in `folder`.
 * @param folder the folder of the sorting by hand
 */
export async function handSortingIn(folder: string): Promise<HandSorting> {
  const verdicts = await listsOf<HandVerdict>(folder, /^out-.*\.json$/);
  const applied = await textsOf(folder, /^applied-.*\.txt$/);
  const filed = applied.flatMap((text) => text.split("\n")).filter((line) => FILED_LINE.test(line));
  return { verdicts: new Map(verdicts.map(({ id, verdict }) => [id, verdict])), tickets: filed.length };
}

/**
 * Each clone in `folder`, at its last commit on `origin/main` before `at`, named as its `origin` says.
 * @param folder the folder that holds the clones
 * @param at the time the code is read as of
 */
export async function repositoriesIn(folder: string, at: string): Promise<Repository[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  return Promise.all(entries.filter((entry) => entry.isDirectory()).map(({ name }) => repositoryAt(join(folder, name), at)));
}

async function repositoryAt(clone: string, at: string): Promise<Repository> {
  const url = await git(clone, ["remote", "get-url", "origin"]);
  const slug = url.replace(/\.git$/, "").split(/[/:]/).slice(-2).join("/");
  const commit = await git(clone, ["rev-list", "-1", `--before=${at}`, "origin/main"]);
  if (commit === "") throw new Error(`${slug} has no commit on origin/main before ${at}`);
  return { slug, clone, commit };
}

async function git(clone: string, commandArguments: readonly string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", clone, ...commandArguments], { env: sandboxGitEnvironment() });
  return stdout.trim();
}

/**
 * The pull requests of `merged.txt` that had merged by `at`, of the repositories the run reads.
 * @param text the file's text
 * @param repositories the repositories the run reads
 * @param at the time the code is read as of
 */
export function mergedIn(text: string, repositories: readonly Repository[], at: string): MergedPull[] {
  return text.split("\n").flatMap((line) => {
    const [, name, number, mergedAt, title] = MERGED_LINE.exec(line) ?? [];
    const repository = repositories.find(({ slug }) => slug.endsWith(`/${name}`))?.slug;
    const isInTime = repository !== undefined && Date.parse(mergedAt) <= Date.parse(at);
    return isInTime ? { repository, number: Number(number), title, mergedAt } : [];
  });
}
