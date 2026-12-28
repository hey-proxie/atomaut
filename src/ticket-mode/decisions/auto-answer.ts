// @ts-check
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { AUTOMATIC_RANK, withoutAutomaticAnswers } from "../auto-answers/entry.ts";
import type { AutoAnswer } from "../queue/auto-answer-record.types.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { AutoAnswerSettings } from "../settings/index.types.ts";
import type { Answerer, Decided, NeedsHuman, Reply, ReplyFields, ResultFields, Source, SourceReads, WrittenEntry } from "./auto-answer.types.ts";
import { ESCALATION_ITEMS, escalationItem } from "./escalation.ts";
import { decisionsOf } from "./ticket-decisions.ts";

/** The most characters of one source the model is given, and of all of them together. */
export const SOURCE_CHARS = 12_000;
export const SOURCES_CHARS = 60_000;

/** The repository files read as its docs, in each worktree the run made. */
const REPO_DOCS = ["AGENTS.md", "CLAUDE.md", "README.md"] as const;

/** The longest the model is waited for: a question it has not answered by then is parked for a person. */
export const ANSWER_TIMEOUT_MS = 120_000;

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
const hasAgentToTell = (entry: Entry): boolean => entry.talk !== true && entry.batch === undefined && entry.workspace !== undefined;

/**
 * Whether a stop under `escalation` may be answered automatically: it names no item of the escalation list (HEY-52). PURE.
 * @param escalation the escalation item the run stopped under, if any
 */
export const isAnswerableItem = (escalation: string | undefined): boolean => escalationItem(escalation) === undefined;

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
export class UnreadableSource extends Error {}

/**
 * The first line of an error, for a message. PURE.
 * @param error the error, or anything thrown
 */
export const firstLine = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0];

/**
 * The sources the model is given, in the order it should trust them: the ticket, its parent, the files attached to each (the plan among them), the docs of each repository the run made a worktree in, and the Decisions
 * entries of the other tickets on the board, which are past answers a person gave. Automatic answers are taken out of every ticket's text, so the answerer never answers from its own earlier answers. Each is cut to {@link SOURCE_CHARS}, and the list ends before {@link SOURCES_CHARS} in all. Reads files only. A folder or file that is
 * not there is no source; one that is there and cannot be read throws {@link UnreadableSource}, never a silent skip.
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
  return markdownIn(directory).filter((path) => basename(path) !== "brief.md").map((path) => ({ label: `${owner}'s file ${basename(path)}`, text: textOf(path) }));
}

/**
 * The docs of each repository the run made a worktree in, the ones that exist, in the order of the repositories and of {@link REPO_DOCS}. Throws {@link UnreadableSource} when one exists and cannot be read.
 * @param repos the repositories the run made a worktree in
 * @param folder the run's folder of worktrees
 */
function repositoryDocumentationOf(repos: Entry["repos"], folder: string): Source[] {
  const documentation: Source[] = [];
  for (const repository of repos) documentation.push(...documentsIn(folder, repository));
  return documentation;
}

/**
 * The docs of one repository in the run's folder that exist. Throws {@link UnreadableSource} when one exists and cannot be read.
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
    if (spent > SOURCES_CHARS) break;
    else kept.push(source);
  }
  return kept;
}

/**
 * The text of a file. Throws {@link UnreadableSource} when it cannot be read.
 * @param path the file to read
 */
function textOf(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new UnreadableSource(`${path} could not be read (${firstLine(error)})`);
  }
}

/**
 * The markdown files of a folder, by name; none when the folder is not there. Throws {@link UnreadableSource} when it is there and cannot be listed.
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
    throw new UnreadableSource(`${directory} could not be listed (${firstLine(error)})`);
  }
}

/** What Decision (2) of HEY-52 adds to the escalation list, each under the item it falls on. */
const NEVER_ADDITIONS = [
  "- access: money; signing in, or a new access between hosts",
  "- outward: publishing or announcing",
  "- discard: deleting data",
  "- frozen: a pinned version of the fleet or its workers; switching the fleet to another screen reader stack",
  "- contradicts: a decision the ticket marks as the person's",
];

/** What the model is told before the question and its sources. */
const ANSWER_RULES = [
  "An unattended software worker stopped to ask a person the question below. Answer it ONLY if the sources below already settle it: a decision written down, a name stated, a rule given.",
  "Do not guess, do not reason from what is usual, and do not decide anything the sources leave open: then answer with confidence 0.",
  "Some things are never answered without a person. \"never\" is the id of the item below that the question or your answer falls on, or null when it falls on none:",
  ...ESCALATION_ITEMS.map(({ id, words }) => `- ${id}: ${words}`),
  ...NEVER_ADDITIONS,
  "Reply with ONE JSON object and nothing else: {\"answer\": \"<the answer, in one or two sentences>\", \"confidence\": <0 to 1, how sure you are the sources settle it>, \"sources\": [\"<the label of each source that says so>\"], \"never\": <null, or the id of the item>}.",
];

/**
 * The prompt: the question, every source under its label, what is never answered without a person, and the one JSON object the model answers with. PURE.
 * @param question the question the run stopped to ask
 * @param sources the sources the model is given
 */
export function answerPrompt(question: string, sources: readonly Source[]): string {
  const inTags = sources.map(({ label, text }) => `<source label="${label}">\n${text}\n</source>`).join("\n\n");
  return [...ANSWER_RULES, "", `<question>\n${question.trim()}\n</question>`, "", inTags].join("\n");
}

/**
 * Whether a reply's answer is text with something in it. PURE.
 * @param answer the answer field of the reply
 */
const isAnswerText = (answer: unknown): answer is string => typeof answer === "string" && answer.trim() !== "";

/**
 * Whether a reply's confidence is a number from 0 to 1. PURE.
 * @param confidence the confidence field of the reply
 */
const isConfidence = (confidence: unknown): confidence is number => typeof confidence === "number" && confidence >= 0 && confidence <= 1;

/**
 * Whether a reply's sources are a list of labels. PURE.
 * @param sources the sources field of the reply
 */
const isLabelList = (sources: unknown): sources is string[] => Array.isArray(sources) && sources.every((label) => typeof label === "string");

/**
 * Whether a reply's `never` is there: an item's id, or null for none. PURE.
 * @param never the never field of the reply
 */
const isNever = (never: unknown): never is string | null => never === null || typeof never === "string";

/**
 * What the reply comes to at `threshold`: answered, with the sources it cites that it was given (their addresses kept), or parked with why: it could not be read, it says the question falls on something never answered without a person, it is under the threshold, or it cites none of the sources.
 * A wrong confident answer is worse than a wait.
 * PURE.
 * @param text the answerer's reply
 * @param sources the sources the answerer was given
 * @param threshold the confidence a reply needs to be answered
 */
export function decide(text: string, sources: readonly Source[], threshold: number): Decided {
  const reply = replyOf(text);
  if (reply === null) return { parked: "the answerer's reply could not be read" };
  if (reply.never !== null) return { parked: `the answerer says it falls on \`${reply.never}\`, which a person answers` };
  if (reply.confidence < threshold) return { parked: `the answerer was ${percent(reply.confidence)} sure, under the ${percent(threshold)} it needs` };
  const cited = sources.filter(({ label }) => reply.sources.includes(label)).map(({ label, url }) => (url === undefined ? { label } : { label, url }));
  if (cited.length === 0) return { parked: "the answerer cited none of the sources it was given" };
  return { answered: { answer: reply.answer, confidence: reply.confidence, sources: cited } };
}

/**
 * The reply read, or null when it is not the object the prompt asks for: a non-empty answer, a confidence from 0 to 1, a list of labels, and `never`. PURE.
 * @param text the answerer's reply
 */
export function replyOf(text: string): Reply | null {
  const read = objectIn(text) as ReplyFields | null;
  if (read === null || typeof read !== "object") return null;
  const { answer, confidence, sources, never } = read;
  const isWhole = isAnswerText(answer) && isConfidence(confidence) && isLabelList(sources);
  if (!isWhole || !isNever(never)) return null;
  return { answer: answer.trim(), confidence, sources, never };
}

/**
 * The JSON object in a reply: the reply itself, or the first `{` to the last `}`, which drops a fence or a sentence around it. Null when there is none. PURE.
 * @param text the answerer's reply
 */
export function objectIn(text: string): unknown {
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  if (from === -1 || to < from) return null;
  return parseOrNull(text.slice(from, to + 1));
}

function parseOrNull(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * A confidence from 0 to 1 as a whole percentage, such as `95%`. PURE.
 * @param confidence the confidence to show
 */
export const percent = (confidence: number): string => `${Math.round(confidence * 100)}%`;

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

/**
 * The text of an answer in quotes, each line marked as a quote. PURE.
 * @param text the text to quote
 */
const quoted = (text: string): string => text.trim().split("\n").map((line) => `> ${line}`.trimEnd()).join("\n");

/**
 * The message the run is sent: the question, the automatic answer with its sources, where the ticket records it, and what to do with it. PURE.
 * The entry is headed as automatic, so it is never read as a person's word.
 * @param question the question the run stopped to ask
 * @param automatic the automatic answer
 * @param automatic.answer the answer, in the model's words
 * @param automatic.confidence how sure the model was, from 0 to 1
 * @param automatic.sources the sources the answer cites
 * @param entry where the ticket records the answer
 * @param entry.heading the heading the entry stands under
 * @param entry.url the ticket's address
 */
export function messageOf(question: string, { answer, confidence, sources }: Omit<AutoAnswer, "question" | "at">, { heading, url }: WrittenEntry): string {
  const cited = sources.map(({ label, url }) => `- ${label}${url === undefined ? "" : ` (${url})`}`).join("\n");
  return `The board answered your question automatically, from what is already written down (${percent(confidence)} sure). No person has seen it yet.\n\nYour question:\n\n${quoted(question)}\n\n`
    + `The answer:\n\n${quoted(answer)}\n\nIts sources:\n\n${cited}\n\n`
    + `The board recorded it in the ticket's Decisions, under the heading \`${heading}\`, at ${url}. ${AUTOMATIC_RANK}\n\n`
    + "Carry on with this answer. It is not a person's decision: list it under \"Decisions made without a person\" in your pull request body, with these sources, and never write that a person decided it. "
    + "A person may still overrule it through the board, and you will be told. Write the outcome file again as the last thing you do.";
}
