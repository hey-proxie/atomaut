#!/usr/bin/env node
/**
 * Rebuilds the set `replay-auto-answer.ts` replays (HEY-52), from what the host and its organisations hold: the reviewers' `needs a decision` reviews, and the questions a person answered in tickets' Decisions and in
 * the session's queue. Every read of the tracker and the code host is read-only. The set holds tickets' text, so it is written into the state directory alone, never into this public checkout. It can be run again as the history grows.
 * `--org <name>` (repeatable) names an organisation whose repositories are read, beside the owners of the host file's clones.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reviewVerdict } from "../src/review/review-verdict.ts";
import { isReviewerAuthor, loadReviewerGate } from "../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { sourcesFor } from "../src/ticket-mode/decisions/auto-answer.ts";
import { planTexts } from "../src/ticket-mode/pool-ticket-text/pool-ticket-text.ts";
import type { PoolContext } from "../src/ticket-mode/pool/pool-context.types.ts";
import type { SourceReads } from "../src/ticket-mode/decisions/auto-answer.types.ts";
import { planDecisionsOf } from "../src/ticket-mode/plan-claims/plan-decisions.ts";
import { answeredQuestions, answerToReview, bodyAt, dayOf, firstAsks, withoutDecisionsFrom } from "../src/ticket-mode/auto-answers/past-cases.ts";
import type { BodyRead, PastPull, PostedAsk } from "../src/ticket-mode/auto-answers/past-cases.types.ts";
import type { ReplayCase } from "../src/ticket-mode/decisions/auto-answer-replay.types.ts";
import { trackerOf } from "../src/ticket-mode/pull-opening/pr-open-ticket.ts";
import { readTicketSettings } from "../src/ticket-mode/settings/settings.ts";
import type { Ticket } from "../src/ticket-mode/ticket-source/source.ts";
import type { LeftOut, PastQuestion, SessionFile, SourcesAsked, SourcesThen, TicketsThen } from "./collect-auto-answers.types.ts";

const DOCUMENTS = ["AGENTS.md", "CLAUDE.md", "README.md"] as const;

const CODE_HOST_READS = fileURLToPath(new URL("../plugins/github/past-reviews-program.ts", import.meta.url));

const run = (command: string, arguments_: readonly string[], cwd?: string): string => execFileSync(command, arguments_, { cwd, encoding: "utf8", maxBuffer: 512 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

const readCodeHost = <Read>(...arguments_: string[]): Read => JSON.parse(run(process.execPath, [CODE_HOST_READS, ...arguments_])) as Read;

const settings = readTicketSettings();
const tickets = join(settings.stateDir, "tickets");
const tracker = await trackerOf(settings);
await loadReviewerGate();
const read = new Map<string, Promise<Ticket | null>>();
const left: LeftOut[] = [];

const readOrNull = async (key: string): Promise<Ticket | null> => {
  try {
    return await tracker.read(key);
  } catch {
    return null;
  }
};

/**
 * A ticket read once, or null when the tracker cannot give it.
 * @param key the ticket's key
 */
const ticketOf = (key: string): Promise<Ticket | null> => {
  const held = read.get(key) ?? readOrNull(key);
  read.set(key, held);
  return held;
};

const listed = (directory: string): readonly string[] => (existsSync(directory) ? readdirSync(directory) : []);

/** The files attached to the ticket `key`, which the answerer reads. */
const attachedFiles = (key: string): readonly string[] => listed(join(tickets, key)).filter((name) => name.startsWith("attachment-") && name.endsWith(".md")).map((name) => join(tickets, key, name));

/** The plans of the ticket `key`, read as the live gate reads them. */
const plansOf = (key: string): readonly string[] => [...planTexts({ settings } as PoolContext, key)];

const planDecisionsFor = (key: string): string | null => {
  const found = plansOf(key).map((text) => planDecisionsOf(text)).filter((text) => text !== null);
  return found.length === 0 ? null : found.join("\n\n");
};

const remoteOf = (clone: string): readonly string[] => /github\.com[/:]([^/]+)\/(.+?)(?:\.git)?\s*$/.exec(run("git", ["remote", "get-url", "origin"], clone))?.slice(1) ?? [];

/**
 * The owner and name of each repository the host file's clones are of, by the clone's name.
 */
const remotes = new Map(Object.entries(settings.clones).map(([name, path]) => [name, remoteOf(path)]));

const owners = remotes.values().map(([owner]) => owner).filter((owner) => owner !== undefined).toArray();
const named = process.argv.flatMap((each, at) => (each === "--org" ? [process.argv[at + 1]] : []));
const organisations = [...new Set([...owners, ...named])];

const sessionsFile = join(tickets, "session-answers.json");
const sessions = existsSync(sessionsFile) ? (JSON.parse(readFileSync(sessionsFile, "utf8")) as SessionFile).answers.filter((each) => typeof each.result === "string") : [];
const keys = [...new Set([...listed(tickets).filter((name) => /^(?:HEY|A11)-\d+$/.test(name)), ...sessions.map((each) => each.key)])];

const known: Ticket[] = [];
for (const key of keys) {
  const ticket = await ticketOf(key);
  if (ticket === null) left.push({ ticket: key, kind: "run", why: "the ticket cannot be read, so its questions are not known" });
  else known.push(ticket);
}

const asks = readCodeHost<PastPull[]>("pulls", ...organisations).flatMap((pull) => asksOn(pull));
const cases: ReplayCase[] = [];
for (const ask of firstAsks(asks, planDecisionsFor)) cases.push(...(await reviewCaseOf(ask)));
for (const asked of pastQuestions()) cases.push(...(await runCaseOf(asked)));
write();

/**
 * The reviewer's asks on one pull request, of the ticket its branch (`headRefName`) or `title` names.
 * @param pull the pull request and its reviews
 * @param pull.url its address
 * @param pull.headRefName its branch
 * @param pull.title its title
 * @param pull.reviews its reviews
 */
function asksOn({ url, headRefName, title, reviews }: PastPull): PostedAsk[] {
  const ticket = /\b(?:hey|a11)-\d+\b/i.exec(`${headRefName} ${title}`)?.[0].toUpperCase();
  if (ticket === undefined) return [];
  const posted = reviews.nodes.filter(({ body, author }) => isReviewerAuthor(author?.login ?? "") && reviewVerdict(body).verdict === "needs-decision");
  return posted.flatMap(({ body, submittedAt }) => (submittedAt === null ? [] : { ticket, url, at: Date.parse(submittedAt), verdict: body }));
}

async function reviewCaseOf(ask: PostedAsk): Promise<readonly ReplayCase[]> {
  const ticket = await ticketOf(ask.ticket);
  if (ticket === null) return leftOut(ask.ticket, "the ticket cannot be read");
  if (plansOf(ask.ticket).length === 0) return leftOut(ask.ticket, "the plan cannot be read: this host holds no plan file for the ticket");
  const answered = answerToReview(ticket.description, ask, sessions);
  if (answered === null) return leftOut(ask.ticket, "no answer of a person's can be told from the ticket's Decisions or the session's queue");
  return reviewCaseAnswered(ask, answered.answer);
}

function leftOut(ticket: string, why: string): readonly ReplayCase[] {
  left.push({ ticket, kind: "review", why });
  return [];
}

async function reviewCaseAnswered(ask: PostedAsk, personAnswer: string): Promise<readonly ReplayCase[]> {
  const then = await sourcesThen({ key: ask.ticket, day: dayOf(ask.at), repository: repositoryOfPull(ask.url) });
  if ("left" in then) return leftOut(ask.ticket, then.left);
  const { body, edits } = readCodeHost<BodyRead>("body", ask.url);
  const extra = [{ label: "the reviewer's verdict", url: ask.url, text: ask.verdict }, { label: "the pull request's description", url: ask.url, text: bodyAt(body, edits, ask.at) }];
  return [{
    kind: "review", ticket: ask.ticket, askedAt: new Date(ask.at).toISOString(), url: ask.url, verdict: ask.verdict, planDecisions: planDecisionsFor(ask.ticket), personAnswer,
    description: then.description, sources: [...extra.filter(({ text }) => text.trim() !== ""), ...then.sources],
  }];
}

function repositoryOfPull(url: string): string | undefined {
  const [, owner, name] = /github\.com\/([^/]+)\/([^/]+)\//.exec(url) ?? [];
  return [...remotes].find(([, [remoteOwner, remoteName]]) => remoteOwner === owner && remoteName === name)?.[0];
}

/** The runs' questions a person answered: those the tickets' Decisions record, then those the session's queue holds. */
function pastQuestions(): readonly PastQuestion[] {
  const written = known.flatMap(({ key, description }) => answeredQuestions(description).map(({ question, answer, day }) => ({ key, question, answer, day, askedAt: day })));
  const queued = sessions.map(({ key, ask, at, result }) => ({ key, question: ask, answer: result, day: dayOf(at), askedAt: new Date(at).toISOString() }));
  return [...written, ...queued];
}

async function runCaseOf({ key, question, answer, day, askedAt }: PastQuestion): Promise<readonly ReplayCase[]> {
  const ticket = await ticketOf(key);
  const repository = /\*\*Repository:\*\*\s*`?([\w-]+)/.exec(ticket?.description ?? "")?.[1];
  const then = await sourcesThen({ key, day, repository });
  if ("left" in then) {
    left.push({ ticket: key, kind: "run", why: then.left });
    return [];
  }
  return [{ kind: "run", ticket: key, askedAt, question, personAnswer: answer, ...then }];
}

/**
 * The ticket and the sources of one past question as they stood on its day, built by the live answerer's own `sourcesFor`, so the budget and the order are the live ones.
 * @param asked the past question's ticket, day and repository
 * @param asked.key the ticket's key
 * @param asked.day the day it was asked
 * @param asked.repository the repository asked about, when one is known
 */
async function sourcesThen({ key, day, repository }: SourcesAsked): Promise<SourcesThen> {
  const ticket = await ticketOf(key);
  if (ticket === null) return { left: "the ticket cannot be read" };
  const parent = ticket.parent ? await ticketOf(ticket.parent) : null;
  if (parent === null && ticket.parent) return { left: "the parent ticket cannot be read" };
  const then = asAt(ticket, day);
  const reads = readsAt({ ticket: then, parent: parent === null ? null : asAt(parent, day) }, day, repository);
  return { description: then.description, sources: sourcesAndRemove(reads) };
}

/** The sources read from `reads`, whose laid folder, which holds tickets' text, is then removed. */
function sourcesAndRemove(reads: SourceReads): ReturnType<typeof sourcesFor> {
  const sources = sourcesFor(reads);
  rmSync(dirname(reads.ticketDir), { recursive: true, force: true });
  return sources;
}

function asAt(ticket: Ticket, day: string): Ticket {
  return { ...ticket, description: withoutDecisionsFrom(ticket.description, day) };
}

/**
 * What `sourcesFor` reads for a past question, laid in a folder of its own: the plan files and the repository's docs as they stood on `day`.
 * @param held the ticket and its parent as they stood
 * @param held.ticket the ticket
 * @param held.parent its parent, or null
 * @param day the day the question was asked
 * @param repository the repository asked about, when one is known
 */
function readsAt({ ticket, parent }: TicketsThen, day: string, repository: string | undefined): SourceReads {
  const scratch = mkdtempSync(join(tmpdir(), "auto-answer-set-"));
  const directory = join(scratch, "ticket");
  writePlansBefore(directory, ticket.key, day);
  if (parent !== null) writePlansBefore(join(directory, "parent"), parent.key, day);
  const repos = repository === undefined ? [] : [repository];
  const documents = join(scratch, "docs");
  for (const each of repos) writeDocumentsBefore(documents, each, day);
  const others = known.filter((other) => other.key !== ticket.key).map((other) => ({ ticket: asAt(other, day) }));
  return { entry: { ticket, repos }, parent, ticketDir: directory, folder: documents, others } as unknown as SourceReads;
}

function writePlansBefore(directory: string, key: string, day: string): void {
  mkdirSync(directory, { recursive: true });
  for (const path of attachedFiles(key)) {
    const before = withoutDecisionsFrom(readFileSync(path, "utf8"), day);
    writeFileSync(join(directory, basename(path)), before);
  }
}

/** Each repository doc of the clone of `repository` as it stood before `day`, written under `folder`; none when this host has no clone of it. */
function writeDocumentsBefore(folder: string, repository: string, day: string): void {
  const clone = settings.clones[repository];
  if (clone === undefined) return;
  const commit = run("git", ["rev-list", "-1", `--before=${day}T00:00:00Z`, "origin/HEAD"], clone).trim();
  if (commit === "") return;
  mkdirSync(join(folder, repository), { recursive: true });
  const held = new Set(run("git", ["ls-tree", "--name-only", commit], clone).split("\n"));
  for (const name of DOCUMENTS) {
    if (held.has(name)) writeFileSync(join(folder, repository, name), run("git", ["show", `${commit}:${name}`], clone));
  }
}

function write(): void {
  const folder = join(settings.stateDir, "evals", "auto-answer");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "answered.json"), `${JSON.stringify(cases, null, 2)}\n`);
  writeFileSync(join(folder, "left-out.json"), `${JSON.stringify(left, null, 2)}\n`);
  const reviews = cases.filter(({ kind }) => kind === "review").length;
  process.stdout.write(`${cases.length} past questions: ${reviews} reviewers' asks, ${cases.length - reviews} runs' questions, from ${organisations.join(", ")}.\n`);
  const counts = Object.entries(Object.groupBy(left, ({ kind, why }) => `${kind}: ${why}`));
  for (const [why, each] of counts) process.stdout.write(`Left out ${each?.length}, ${why}\n`);
}
