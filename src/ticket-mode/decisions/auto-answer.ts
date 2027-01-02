// @ts-check
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync,readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { withoutAutomaticAnswers } from "../auto-answers/entry.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { AutoAnswerSettings } from "../settings/index.types.ts";
import type { Answerer, NeedsHuman, ResultFields,Source, SourceReads } from "./auto-answer.types.ts";
import { firstLine } from "./auto-answer/first-line.ts";
import { escalationItem } from "./escalation.ts";
import { decisionsOf } from "./ticket-decisions.ts";

/**
 * Whether the answerer may try `outcome` on `entry`'s run: the switch is on, the outcome is a `needs-human` the board could read that names no item of the escalation list, the run is not a
 * talk session or a batch and has a workspace whose agent can be sent the answer, and the same question was not answered automatically already (a run that asks it again after an automatic answer wants a person). PURE.
 * @param settings the automatic-answer settings, when the board has them
 * @param entry the run that stopped to ask
 * @param outcome the outcome the run stopped with
 */
export function canAutoAnswer(settings: AutoAnswerSettings | undefined, entry: Entry, outcome: Outcome): outcome is NeedsHuman {
  if (settings?.on !== true || outcome.kind !== "needs-human" || outcome.unreadable === true) return false;
  return hasAgentToTell(entry) && entry.autoAnswer?.question !== outcome.reason.trim() && isAnswerableItem(outcome.escalation);
}

/**
 * Whether a run has an agent of its own the answer can be sent to: not a talk session, whose person is in its terminal, nor a batch's run, and with its workspace open. PURE.
 * @param entry the run to check
 */
export const hasAgentToTell = (entry: Entry): boolean => entry.talk !== true && entry.batch === undefined && entry.workspace !== undefined;

/**
 * Whether a stop under `escalation` may be answered automatically: it names no item of the escalation list (HEY-52). PURE.
 * @param escalation the escalation item the run stopped under, if any
 */
export const isAnswerableItem = (escalation: string | undefined): boolean => escalationItem(escalation) === undefined;

/** The most characters of one source the model is given, and of all of them together. */
export const SOURCE_CHARS = 12_000;

export const SOURCES_CHARS = 60_000;

/** The repository files read as its docs, in each worktree the run made. */
const REPO_DOCS = ["AGENTS.md", "CLAUDE.md", "README.md"] as const;

/**
 * `text` cut to `max` characters, saying so when it was cut. PURE.
 * @param text the text to cut
 * @param max the most characters kept
 */
const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max)}\n[... cut at ${max} characters]`);

/**
 * A source the answerer was to read and could not (A11-438): the question is parked for a person rather than answered from what is left, since an answer from an incomplete set of sources can look as sure as one
 * from all of them.
 */
export class UnreadableSourceError extends Error {
  override name = "UnreadableSourceError";
}

/**
 * The sources the model is given, in the order it should trust them: the ticket, its parent, the files attached to each (the plan among them), the docs of each repository the run made a worktree in, and the Decisions
 * entries of the other tickets on the board, which are past answers a person gave. Automatic answers are taken out of every ticket's text, so the answerer never answers from its own earlier answers. Each is cut to {@link SOURCE_CHARS}, and the list ends before {@link SOURCES_CHARS} in all. Reads files only. A folder or file that is
 * not there is no source; one that is there and cannot be read throws {@link UnreadableSourceError}, never a silent skip.
 * @param reads what the sources are read from
 * @param reads.entry the run whose sources these are
 * @param reads.parent the parent ticket, or null when it has none
 * @param reads.ticketDir the ticket's folder of files
 * @param reads.folder the run's folder of worktrees
 * @param reads.others the other runs on the board
 */
export function sourcesFor({ entry, parent, ticketDir, folder, others }: SourceReads): readonly Source[] {
  const { ticket } = entry;
  const documentation = repositoryDocumentationOf(entry.repos, folder);
  const decided = decisionSourcesOf(others, ticket);
  const all: Source[] = [
    { label: `the ticket ${ticket.key}`, url: ticket.url, text: withoutAutomaticAnswers(ticket.description) },
    ...(parent === null ? [] : [{ label: `the parent ticket ${parent.key}`, url: parent.url, text: withoutAutomaticAnswers(parent.description) }]),
    ...sourceFilesIn(ticketDir, ticket.key), ...(parent === null ? [] : sourceFilesIn(join(ticketDir, "parent"), parent.key)), ...documentation, ...decided,
  ];
  return withinBudget(all.filter(({ text }) => text.trim() !== "").map((source) => ({ ...source, text: cut(source.text, SOURCE_CHARS) })));
}

function sourceFilesIn(directory: string, owner: string): Source[] {
  return markdownIn(directory).filter((path) => basename(path) !== "brief.md").map((path) => ({ label: `${owner}'s file ${labelSafe(basename(path))}`, text: textOf(path) }));
}

/**
 * `name`, a file's, which the prompt writes into its block's opening tag as it is. Throws {@link UnreadableSourceError} when it could end the label or open a block, so a run cannot name a file into another source.
 * @param name the file's name
 */
function labelSafe(name: string): string {
  if (/["<>]/.test(name)) throw new UnreadableSourceError(`${name} has a name that could open a block of the prompt`);
  return name;
}

/**
 * The docs of each repository the run made a worktree in, the ones that exist, in the order of the repositories and of {@link REPO_DOCS}. Throws {@link UnreadableSourceError} when one exists and cannot be read.
 * @param repos the repositories the run made a worktree in
 * @param folder the run's folder of worktrees
 */
function repositoryDocumentationOf(repos: Entry["repos"], folder: string): Source[] {
  const documentation: Source[] = [];
  for (const repository of repos) documentation.push(...documentsIn(folder, repository));
  return documentation;
}

/**
 * The docs of one repository in the run's folder that exist. Throws {@link UnreadableSourceError} when one exists and cannot be read.
 * @param folder the run's folder of worktrees
 * @param repository the repository the worktree is of
 */
function documentsIn(folder: string, repository: string): Source[] {
  return REPO_DOCS.filter((name) => existsSync(join(folder, repository, name))).map((name) => ({ label: `${repository}'s ${name}`, text: textOf(join(folder, repository, name)) }));
}

function decisionSourcesOf(others: readonly Entry[], ticket: Entry["ticket"]): Source[] {
  const sources: Source[] = [];
  for (const other of others) {
    const decisions = other.ticket.key === ticket.key ? null : decisionsOf(withoutAutomaticAnswers(other.ticket.description));
    if (decisions !== null) sources.push({ label: `the Decisions of ${other.ticket.key}`, url: other.ticket.url, text: decisions });
  }
  return sources;
}

/**
 * The sources kept, in order, while their texts add up to no more than {@link SOURCES_CHARS}. PURE.
 * @param sources the sources, in the order the model should trust them
 */
function withinBudget(sources: readonly Source[]): readonly Source[] {
  const kept: Source[] = [];
  let spent = 0;
  for (const source of sources) {
    spent += source.text.length;
    if (spent <= SOURCES_CHARS) kept.push(source);
  }
  return kept;
}

/**
 * The text of a file. Throws {@link UnreadableSourceError} when it cannot be read.
 * @param path the file to read
 */
function textOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new UnreadableSourceError(`${path} could not be read (${firstLine(error)})`);
  }
}

/**
 * The markdown files of a folder, by name; none when the folder is not there. Throws {@link UnreadableSourceError} when it is there and cannot be listed.
 * @param directory the folder to list
 */
function markdownIn(directory: string): readonly string[] {
  if (!existsSync(directory)) return [];
  return listMarkdown(directory);
}

function listMarkdown(directory: string): readonly string[] {
  try {
    return readdirSync(directory).filter((name) => name.endsWith(".md")).toSorted(compareCodeUnits).map((name) => join(directory, name));
  } catch (error) {
    throw new UnreadableSourceError(`${directory} could not be listed (${firstLine(error)})`);
  }
}

/** The longest the model is waited for: a question it has not answered by then is parked for a person. */
export const ANSWER_TIMEOUT_MS = 120_000;

/**
 * Ask the model through the `claude` command: headless, with no tools and no MCP server, in an empty folder of its own so no project's settings or hooks apply, the prompt on its stdin. Throws when it fails or runs past
 * {@link ANSWER_TIMEOUT_MS}.
 * @param prompt the prompt sent on stdin
 * @param model the model the command is asked to run
 */
export const askClaude: Answerer = (prompt, model) => {
  const cwd = mkdtempSync(join(tmpdir(), "auto-answer-"));
  return new Promise((resolve, reject) => {
    const child = execFile("claude", ["-p", "--model", model, "--output-format", "json", "--strict-mcp-config", "--no-session-persistence", "--tools", ""],
      { cwd, timeout: ANSWER_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => (error === null ? resolve(resultOf(stdout)) : reject(error)));
    child.stdin?.end(prompt);
  });
};

/**
 * The result text of a `claude -p --output-format json` run, or the output as it is when it is not that. PURE.
 * @param stdout the output of the command
 */
export function resultOf(stdout: string): string {
  try {
    const read = JSON.parse(stdout.trim().split("\n").pop() ?? "") as ResultFields;
    return typeof read?.result === "string" ? read.result : stdout;
  } catch {
    return stdout;
  }
}
