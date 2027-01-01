/**
 * Reads one past ticket: what a builder may see of it, what is held out, and what is missing. Nothing is written here.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import type { Builder, BuilderAsk, CaptureDependencies, Flag, Found, HeldOut, Pull, RunFiles, SavedTicket, StartTicket, TicketAsk, Work } from "./case.types.ts";
import { laterFixes, readPull, recipeAt, unstatedEnvironment } from "./code-host.ts";
import { acceptanceOf, savedTicket, timeBudgetOf } from "./saved-ticket.ts";

/** The limit of one trial, as a worker of `run-eval` has (`scripts/evals/run-eval.ts`). */
const TRIAL_MINUTES = 120;
const TEST_FILE = /\.(?:test|spec)\.|(?:^|\/)tests?\//;

/**
 * What is known of the ticket. THROWS on a ticket neither the board nor the tracker has, and on a read that fails.
 * @param key the ticket's key
 * @param files what the board saved of its runs
 * @param dependencies the tracker and the code host
 */
export async function readCase(key: string, files: RunFiles, dependencies: CaptureDependencies): Promise<Found> {
  const flags: Flag[] = [];
  const pulls = files.pullUrls.map((url) => readPull(dependencies.codeHost, url)).toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  const ticket = await startTicket(key, { files, dependencies, firstPull: pulls[0], flags });
  const work = workOf(pulls, dependencies, flags);
  const heldOut = heldOutOf(key, work.pulls, dependencies);
  flagReference(heldOut, flags);
  return { ticket, builder: builderOf(key, { ticket, files, work, flags }), heldOut, flags };
}

function flagReference({ mergedDiff }: HeldOut, flags: Flag[]): void {
  if (mergedDiff === "") flags.push("no-merged-pull-request");
  else if (testsOf(mergedDiff) === "") flags.push("no-hidden-tests");
}

/** The ticket `key` names, as `ask` finds it: the text the board saved when a run started, else the tracker's of now, flagged. */
async function startTicket(key: string, ask: TicketAsk): Promise<StartTicket> {
  const saved = ask.files.brief === null ? null : savedTicket(ask.files.brief);
  return saved === null ? ticketAsNow(key, ask) : ticketAsSaved(saved, ask);
}

/** The `saved` ticket, as `ask` finds it. What was read after the work began can hold its result, so a later text loses its comments and files. */
function ticketAsSaved(saved: SavedTicket, ask: TicketAsk): StartTicket {
  const isLater = flagSavedTime(saved, ask);
  const text = [saved.description, isLater ? "" : saved.comments, saved.parent].filter(Boolean).join("\n\n");
  if (isLater || saved.hasParentFiles) ask.flags.push("attachments-left-out");
  return { source: isLater ? "saved-later" : "as-started", title: saved.title, text, readAt: saved.readAt, attachments: isLater ? [] : attachmentsOf(saved, ask) };
}

/** Puts in `flags` that a text read at `readAt` was not, or cannot be told to have been, read before `firstPull` was opened, and answers whether it was read later. */
function flagSavedTime({ readAt }: SavedTicket, { firstPull, flags }: TicketAsk): boolean {
  if (firstPull === undefined || readAt === null) {
    flags.push("ticket-time-unchecked");
    return false;
  }
  const isLater = Date.parse(readAt) > Date.parse(firstPull.createdAt);
  if (isLater) flags.push("ticket-saved-later");
  return isLater;
}

/**
 * The files the brief `named` by full path, looked up by name in the ticket's folder of `files`, so nothing outside it is read and a moved state directory loses none.
 * One that is gone, or is not text and so cannot be redacted, is left out and noted in `flags`.
 */
function attachmentsOf({ files: named }: SavedTicket, { files, flags }: TicketAsk): string[] {
  const found = named.map((path) => join(files.ticketDirectory, basename(path))).filter((path) => existsSync(path) && isText(path));
  if (found.length < named.length) flags.push("attachments-left-out");
  return found;
}

/** Whether the file at `path` reads as UTF-8 text. */
const isText = (path: string): boolean => !/[\0\u{FFFD}]/u.test(readFileSync(path, "utf8"));

/**
 * The ticket `key` names as the tracker of `dependencies` has it now, noted in `flags`. A file attached since the work began can be its result, so none of today's is taken.
 */
async function ticketAsNow(key: string, { dependencies, flags }: TicketAsk): Promise<StartTicket> {
  const ticket = await dependencies.readTicket(key);
  if (ticket === null) throw new Error(`the tracker has no ticket ${key}, and the board saved none`);
  flags.push("ticket-as-now", "attachments-left-out");
  return { source: "as-now", title: ticket.title, text: ticket.description.trim(), readAt: null, attachments: [] };
}

/** Out of `all` the ticket's pull requests: the repository the work started in, those there and the commit it started from. What `dependencies` cannot say is put in `flags`. */
function workOf(all: readonly Pull[], dependencies: CaptureDependencies, flags: Flag[]): Work {
  const [first] = all;
  if (first === undefined) {
    flags.push("no-pull-request", "no-pre-work-commit", "no-check-recipe");
    return { pulls: [], repository: null, sha: null, environment: unstatedEnvironment(), check: null };
  }
  const pulls = all.filter(({ repository }) => repository === first.repository);
  if (pulls.length < all.length) flags.push("other-repositories");
  return { pulls, repository: first.repository, sha: first.startSha, ...recipeOf(first, dependencies, flags) };
}

function recipeOf({ repository, startSha }: Pull, { codeHost }: CaptureDependencies, flags: Flag[]): Pick<Work, "environment" | "check"> {
  if (startSha === null) flags.push("no-pre-work-commit");
  const recipe = startSha === null ? { environment: unstatedEnvironment(), check: null } : recipeAt(codeHost, repository, startSha);
  if (recipe.check === null) flags.push("no-check-recipe");
  return recipe;
}

function heldOutOf(key: string, pulls: readonly Pull[], { codeHost }: CaptureDependencies): HeldOut {
  const merged = pulls.filter(({ mergedAt }) => mergedAt !== null);
  return {
    pulls: pulls.map(({ url, repository, number, createdAt, mergedAt }) => ({ url, repository, number, createdAt, mergedAt })),
    mergedDiff: merged.map(({ diff }) => diff).join(""),
    reviewComments: pulls.flatMap(({ url, comments }) => comments.map((comment) => ({ pull: url, ...comment }))),
    laterFixes: merged.length === 0 ? [] : laterFixes(codeHost, merged, key),
  };
}

/** The parts of a `diff` that change tests: what a builder's work is held to and never shown. PURE. */
export function testsOf(diff: string): string {
  return diff.split(/^(?=diff --git )/m).filter((part) => TEST_FILE.test(/^diff --git a\/\S+ b\/(\S+)/.exec(part)?.[1] ?? "")).join("");
}

function builderOf(key: string, { ticket, files, work, flags }: BuilderAsk): Builder {
  const acceptance = acceptanceOf(ticket.text);
  const settings = settingsOf(files, flags);
  if (acceptance === "") flags.push("no-acceptance-criteria");
  return {
    ticket: { key, title: ticket.title }, acceptance, repository: work.repository, preWorkCommit: work.sha, environment: work.environment, ...settings,
    budgets: { trialMinutes: TRIAL_MINUTES, timeBudget: timeBudgetOf(ticket.text) }, check: work.check,
    attachments: ticket.attachments.map((path) => basename(path)),
  };
}

/**
 * The provider, model and effort of the first of `runs` that opened a pull request, or a note in `flags` that none is on record.
 * A model id in angle brackets is the harness's placeholder for a turn no model answered.
 */
function settingsOf({ runs }: RunFiles, flags: Flag[]): Pick<Builder, "provider" | "model" | "modelIds" | "effort"> {
  const run = runs.find(({ prs = [] }) => prs.length > 0) ?? runs.at(-1);
  if (run === undefined) flags.push("no-run-record");
  const modelIds = Object.keys(run?.tokens ?? {}).filter((id) => !id.startsWith("<"));
  return { provider: providerOf(modelIds), model: run?.model ?? null, modelIds, effort: run?.effort ?? null };
}

function providerOf(modelIds: readonly string[]): string | null {
  if (modelIds.some((id) => id.startsWith("claude-"))) return "anthropic";
  return modelIds.some((id) => id.startsWith("gpt-")) ? "openai" : null;
}
