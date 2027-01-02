/**
 * What the last review saw, as the log holds it, against what the run's checkouts hold now (HEY-678). A review is needed again only for a file whose own
 * change is not the one it saw, so a commit, a clean merge of the default branch or a release note asks for none. PURE.
 */
import { resolve } from "node:path";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { gitSubcommands, pushSendsOf } from "../../shell-reading/git-commands.ts";
import type { Sent } from "../../shell-reading/git-commands.types.ts";
import type { CheckoutContent, Content, Unreviewed } from "./review-record.types.ts";

/** The git subcommands that move no branch and change no commit. */
const LEAVES_COMMITS: ReadonlySet<string> = new Set(["add", "diff", "fetch", "log", "push", "rev-parse", "show", "status"]);
/** An option or a variable that points git at another repository, or changes what a bare push sends. */
const REDIRECTS_GIT = /--git-dir|--work-tree|--config-env|\s-c\s|\bGIT_\w+=/;

/** What a review's line of the log starts with; the content it saw follows as JSON, when the hook could read it. */
export const REVIEW = "review";

/** Whether the change of `path` needs no second review: the reviewer's own paperwork, and the text under `docs/`. Other markdown is read, since a skill or a brief is markdown. */
export const isExempt = (path: string): boolean => /^\.(?:acceptance|changeset)\//.test(path) || /^docs\/.*\.md$/.test(path);

/** What stands for the patch id of a file git shows no lines of, which its blobs alone then tell apart. */
export const NO_PATCH = "-";

export const isReviewLine = (line: string | undefined): boolean => line === REVIEW || line?.startsWith(`${REVIEW} `) === true;

export const reviewLine = (content: Content | null): string => (content === null ? REVIEW : `${REVIEW} ${JSON.stringify(content)}`);

/** What the `log`'s last review saw, or null when there is none or it recorded nothing that can be read. */
export function lastReviewed(log: readonly string[]): Content | null {
  const line = log.findLast((each) => isReviewLine(each));
  return line === undefined || line === REVIEW ? null : contentOf(line);
}

function contentOf(line: string): Content | null {
  try {
    return JSON.parse(line.slice(REVIEW.length + 1)) as Content;
  } catch {
    return null;
  }
}

/** Each checkout of `now` with files the push may not send yet, by what the review that saw `seen` read. */
export function unreviewed(seen: Content, now: Content): Unreviewed[] {
  return Object.entries(now).map(([folder, content]) => ({ folder, files: unreviewedFiles(seen[folder], content) })).filter(({ files }) => files.length > 0);
}

/** The files the commit of `now` would send that `seen` did not see as they are, and those `seen` saw changed that are no longer changed at all. */
function unreviewedFiles(seen: CheckoutContent | undefined, now: CheckoutContent): string[] {
  const reviewed = { head: seen?.head ?? {}, working: seen?.working ?? {} };
  const changed = Object.entries(now.head).filter(([path, print]) => !isSameChange(reviewed.head[path], print) && !isSameChange(reviewed.working[path], print)).map(([path]) => path);
  const gone = Object.keys({ ...reviewed.head, ...reviewed.working }).filter((path) => !Object.hasOwn(now.head, path) && !Object.hasOwn(now.working, path));
  return [...changed, ...gone].toSorted(compareCodeUnits);
}

/**
 * Whether the fingerprints `seen` and `now` are of one change. Over the same file before it, the file after it must be the same one: a patch's id alone cannot tell where
 * in the file its lines stand. Over a file the default branch has moved since, the patch's id is what can be compared.
 */
function isSameChange(seen: string | undefined, now: string): boolean {
  if (seen === undefined) return false;
  const [mode, before, after, patch] = seen.split(" ", 4);
  const [nowMode, nowBefore, nowAfter, nowPatch] = now.split(" ", 4);
  if (mode !== nowMode) return false;
  return before === nowBefore ? after === nowAfter : patch === nowPatch && patch !== NO_PATCH;
}

/**
 * Whether every push in `command` sends only what the gate compares: the checked-out commit of one of the run's checkouts. Another branch, a push from
 * elsewhere or one the text does not show is judged by the log alone, as before.
 * @param command the Bash command
 * @param cwd the folder it runs in
 * @param now the run's checkouts
 */
export function doesSendComparedContent(command: string, cwd: string | undefined, now: Content): boolean {
  if (!doesOnlySend(command)) return false;
  return pushSendsOf(command, cwd).every((push) => isComparedPush(push, now));
}

/**
 * Whether nothing in `command` can change what its push sends after the gate has read the checkouts: every git call only reads or sends, and none is pointed
 * at another repository or given settings of its own.
 */
const doesOnlySend = (command: string): boolean => gitSubcommands(command).every((subcommand) => LEAVES_COMMITS.has(subcommand)) && !REDIRECTS_GIT.test(command);

function isComparedPush({ directory, sources }: Sent, now: Content): boolean {
  const checkout = directory === undefined ? undefined : now[resolve(directory)];
  if (checkout === undefined) return false;
  const current = new Set(["HEAD", checkout.branch, `refs/heads/${checkout.branch}`]);
  return sources.every((source) => current.has(source));
}

const named = (entries: readonly Unreviewed[]): string => entries.map(({ folder, files }) => `${files.join(", ")} (in ${folder})`).join("; ");

export const unreviewedWhy = (entries: readonly Unreviewed[]): string => `these files are not as it last reviewed them: ${named(entries)}`;

/**
 * What a later review is told to read: the files that changed since the last one and the tree it saw, or that nothing changed.
 * @param seen what the last review saw
 * @param now the run's checkouts
 */
export function reviewScope(seen: Content, now: Content): string {
  const changed = Object.entries(now).map(([folder, content]) => ({ folder, files: scopeFiles(seen[folder], content) })).filter(({ files }) => files.length > 0);
  if (changed.length === 0) return "ticket-mode: nothing changed since your last review, so there is nothing to review again and the push may go ahead.";
  const diffs = changed.map(({ folder, files }) => {
    const tree = seen[folder]?.tree;
    const from = tree === undefined ? "the default branch (this checkout is new to the review)" : `\`git -C ${folder} diff ${tree} ${now[folder].tree} -- ${files.join(" ")}\``;
    return `${files.join(", ")} in ${folder}: read ${from}`;
  });
  return `ticket-mode: you reviewed this change before. Review only what changed since that review, and read the callers of what changed. ${diffs.join("; ")}. The rest is reviewed as it stands.`;
}

/** The files of the checkout `now` changed since the review saw `seen`, by the working files or by the commit. */
function scopeFiles(seen: CheckoutContent | undefined, now: CheckoutContent): string[] {
  const committed = unreviewedFiles(seen, now);
  const working = Object.entries(now.working).filter(([path, print]) => !isSameChange(seen?.working[path], print) && !isSameChange(seen?.head[path], print)).map(([path]) => path);
  const dropped = Object.keys(seen?.working ?? {}).filter((path) => !Object.hasOwn(now.working, path));
  return [...new Set([...committed, ...working, ...dropped])].toSorted(compareCodeUnits);
}
