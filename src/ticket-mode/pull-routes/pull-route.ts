// @ts-check
import type { ClosedWork, CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { checkFailuresOf, EXCERPT_CHARS, FULL_EXCERPT_CHARS } from "../check-failures/read-failures.ts";
import { bodyDigest } from "../pool-reviewers/body-digest.ts";
import { paperworkHoldsNow } from "../paperwork/held-now.ts";
import { recordsOfPull } from "../unacquired-jobs/pull.ts";
import { waitSentences } from "../unacquired-jobs/words.ts";
import { reviewGateWords } from "../pull-reading/check-verdict.ts";
import { firstLine, recordDecision } from "../decisions/decision-route.ts";
import { ANSWER_CHARS } from "../pool/pool-answer.ts";
import { closeDecisionOf, type ClosingPull } from "./pull-close-decision.ts";
import { pullReviewRoute, type ReviewByHand } from "./pull-review-route.ts";
import { queueRunAsked } from "./queue-run.ts";
import { oldEnough } from "./unchecked-head.ts";
import { unqueuedRoute } from "./unqueued-route.ts";
import type { TicketSource } from "../ticket-source/source.ts";
import { commonRefusal, whoOf } from "../board-routes/tracker-write-route.ts";

/**
 * What the routes read and write through: the tracker's source, the board's clock, its code host, the repositories (`owner/name`) a bare `repo#n` is resolved against, and the pool's review by hand (HEY-5), absent on a board whose pool reviews nothing. `stateDir` is the board's state directory, where the paperwork holds are read (HEY-393). The routes read and close through the board's code host, never a `gh` of their own: every call is the workers' GitHub App identity, never a person's login.
 */
export type PullRouteDependencies = Readonly<{ source: TicketSource; now: () => number; codeHost: CodeHost; repositories: () => Promise<readonly string[]>; review?: ReviewByHand; stateDir?: string }>;

type Body = Readonly<Record<string, unknown>>;
type Answer = [number, unknown];

/** A pull request a reference names: its address, repository and number, and `owner/repo#n`, the way an answer names it. */
export type PullRef = ClosingPull & Readonly<{ short: string }>;

const TICKET_KEY = /^[A-Za-z0-9_-]+$/;
const ADDRESS = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\/?$/;
const OWNER_REPO = /^([\w.-]+)\/([\w.-]+)#(\d+)$/;
const REPO_ONLY = /^([\w.-]+)#(\d+)$/;
const FORMS = "a pull request's address (https://github.com/owner/repo/pull/5740), owner/repo#5740, or repo#5740";

/** The most characters of the decision line a close's comment quotes, and of a commit's subject in a carry-over. */
const QUOTED_CHARS = 300;
const SUBJECT_CHARS = 120;

const refuse = (status: number, error: string): Answer => [status, { error }];

/**
 * The pull request `owner/repository#number`. PURE.
 * @param repository the repository, as `owner/name`
 * @param number the pull request's number, as the reference wrote it
 */
const refOf = (repository: string, number: string): PullRef =>
  ({ url: `https://github.com/${repository}/pull/${Number(number)}`, repository, number: Number(number), short: `${repository}#${Number(number)}` });

/** The first `shown` of `items` joined by `separator`, with `and k more` for the rest. PURE. */
const listed = (items: readonly string[], shown: number, separator: string): string =>
  [...items.slice(0, shown), ...(shown < items.length ? [`and ${items.length - shown} more`] : [])].join(separator);

const short = (sha: string): string => sha.slice(0, 7);
const subjectOf = (subject: string): string => (subject.length > SUBJECT_CHARS ? `${subject.slice(0, SUBJECT_CHARS - 1)}…` : subject);

/**
 * The pull request routes: `GET /api/pulls/record?pull=<ref>` reads one in full, `GET /api/pulls/unqueued` lists the approved ones that are neither armed nor queued, `POST /api/pulls/close` closes one after salvaging it, and `POST /api/pulls/review` starts or restarts its reviewer. Undefined for any other request. A malformed request, a missing `confirm: true` or a code host or tracker
 * without the operation is a 400, a ticket the tracker does not have a 404, no decision to close or a pull request that is not open a 409 (and a ticket whose Decisions another write holds), a close the code host refuses a 502 with its own
 * sentence, and a read that could not be made a 503. The ticket hook refuses these paths to every run (`BOARD_PULL_ROUTE_REFUSAL`), so runs never close, review, arm, rerun or rebase a pull request this way.
 * @param deps what the routes read and write through
 * @param method the request's method
 * @param given the request's path, body and query
 * @param given.path the request's path
 * @param given.body the request's body, as parsed
 * @param given.query the request's query string
 */
export async function pullRoute(deps: PullRouteDependencies, method: string, given: { path: string; body: Body; query: URLSearchParams }): Promise<Answer | undefined> {
  const { path, body, query } = given;
  if (method === "GET" && path === "/api/pulls/record") return readRecord(deps, query);
  if (method === "GET" && path === "/api/pulls/unqueued") return unqueuedRoute(deps);
  if (method === "POST" && path === "/api/pulls/close") return closeSalvaged(deps, body);
  if (method === "POST" && path === "/api/pulls/review") return pullReviewRoute({ review: deps.review, resolve: (ref) => resolved(deps, ref) }, body);
  return undefined;
}

/**
 * `POST /api/pulls/close` with `{ pull, key, successor?, who?, confirm }`: the decision found, the carry-over recorded, then the pull request closed with its comment. A close is salvaged
 * first and only a decided one is made: each step stops everything after it when it fails, so the close is the last step. The branch is never deleted: `closePull` changes the pull
 * request's state and posts the comment, nothing else.
 * @param deps what the routes read and write through
 * @param body the request's body, as parsed
 */
async function closeSalvaged(deps: PullRouteDependencies, body: Body): Promise<Answer> {
  const refusal = closeRequestRefusal(deps, body);
  if (refusal !== null) return refuse(400, refusal);
  const key = body.key as string;
  const named = await resolved(deps, body.pull);
  if ("error" in named) return refuse(400, named.error);
  const successor = await successorOf(deps, body.successor);
  if (Array.isArray(successor)) return successor;
  return closeDecided({ deps, body, key, pull: named.pull, successor });
}

type CloseInput = Readonly<{ deps: PullRouteDependencies; body: Body; key: string; pull: PullRef; successor: PullRef | null }>;

async function successorOf(deps: PullRouteDependencies, successor: unknown): Promise<PullRef | null | Answer> {
  if (successor === undefined) return null;
  const next = await resolved(deps, successor);
  return "error" in next ? refuse(400, `successor: ${next.error}`) : next.pull;
}

async function closeDecided(input: CloseInput): Promise<Answer> {
  const decision = await decisionToClose(input.deps.source, input.key, input.pull);
  if (Array.isArray(decision)) return decision;
  const carried = await recordCarryOver(input);
  if (Array.isArray(carried)) return carried;
  const refused = await closeOnHost(input.deps.codeHost, input.pull, { key: input.key, decision, heading: carried.heading, work: carried.work, successor: input.successor });
  if (refused !== null) return refused;
  return [200, { url: input.pull.url, key: input.key, heading: carried.heading, branch: carried.work.branch, commits: carried.work.commits.length, files: carried.work.files.length, filesComplete: carried.work.filesComplete, ...(input.successor === null ? {} : { successor: input.successor.url }) }];
}

async function decisionToClose(source: TicketSource, key: string, pull: PullRef): Promise<string | Answer> {
  const ticket = await descriptionOf(source, key);
  if (Array.isArray(ticket)) return ticket;
  const decision = closeDecisionOf(ticket.description, pull);
  if (decision === null) {
    return refuse(409, `${key}'s Decisions record no decision to close ${pull.short}: record one first, for example with add_decision "Close ${pull.short}: superseded by …", then call close_pr again`);
  }
  return decision;
}

async function recordCarryOver(input: CloseInput): Promise<Answer | Readonly<{ work: ClosedWork; heading: string }>> {
  const held = await openWorkOf(input.deps.codeHost, input.pull);
  if (Array.isArray(held)) return held;
  const [status, written] = await recordDecision(input.deps, input.key, { text: carryOverText(held.work, input.pull), ...whoOf(input.body) });
  if (status !== 200) return [status, written];
  const { heading } = written as { heading: string };
  return { work: held.work, heading };
}

async function closeOnHost(codeHost: CodeHost, pull: PullRef, said: Parameters<typeof closeComment>[0]): Promise<Answer | null> {
  try {
    await codeHost.closePull!(pull.url, closeComment(said));
    return null;
  } catch (err) {
    return refuse(502, `the carry-over was recorded in ${said.key}'s Decisions under "${said.heading}", but the code host did not close ${pull.short}: ${firstLine(err)}`);
  }
}

/**
 * The pull request `ref` names, against the board's repositories, read only when the reference is a bare `repo#n`.
 * @param deps what the routes read and write through
 * @param ref the pull request reference the request sent
 */
export async function resolved(deps: PullRouteDependencies, ref: unknown): Promise<ReturnType<typeof pullRefOf>> {
  const bare = typeof ref === "string" && REPO_ONLY.test(ref.trim());
  return pullRefOf(ref, bare ? await deps.repositories() : []);
}

/**
 * The pull request `ref` names, given `repositories` to resolve a bare `repo#n` against by the name after the slash (in any case), or why it names none: a form that is none of the three, or a bare name that matches no repository or more
 * than one, which lists the candidates rather than guess. PURE.
 */
export function pullRefOf(ref: unknown, repositories: readonly string[]): Readonly<{ pull: PullRef }> | Readonly<{ error: string }> {
  const text = typeof ref === "string" ? ref.trim() : "";
  const address = ADDRESS.exec(text) ?? OWNER_REPO.exec(text);
  if (address !== null) return { pull: refOf(`${address[1]}/${address[2]}`, address[3]) };
  const bare = REPO_ONLY.exec(text);
  if (bare === null) return { error: `pull must be ${FORMS}, not ${JSON.stringify(text.slice(0, 80))}` };
  const matches = repositories.filter((repository) => repository.slice(repository.indexOf("/") + 1).toLowerCase() === bare[1].toLowerCase());
  if (matches.length === 1) return { pull: refOf(matches[0], bare[2]) };
  const known = repositories.length === 0 ? "the board names no repositories" : `the board's repositories are ${repositories.join(", ")}`;
  return { error: matches.length === 0 ? `no repository of the board is named ${bare[1]} (${known}): name it as owner/repo#${bare[2]}`
    : `${bare[1]} names ${matches.length} of the board's repositories (${matches.join(", ")}): name it as owner/repo#${bare[2]}` };
}

/**
 * The carry-over recorded in the ticket's Decisions before the close: the commits and files only the branch has, with the compare link by SHA, which outlives the branch and holds every item. Within {@link ANSWER_CHARS}: lists that do not
 * fit are cut by whole items, files first, then commits, each cut saying `and k more`. PURE.
 * @param work what only the branch holds, as the code host read it
 * @param pull the pull request being closed
 */
export function carryOverText(work: ClosedWork, pull: PullRef): string {
  const shown = { commits: work.commits.length, files: work.files.length };
  let text = carryOverWith(work, pull, shown);
  while (text.length > ANSWER_CHARS && cuttable(shown)) {
    if (shown.files > 0) shown.files -= 1;
    else shown.commits -= 1;
    text = carryOverWith(work, pull, shown);
  }
  return text;
}

/**
 * Whether the carry-over still has whole items to cut: it lists files, or it lists commits. PURE.
 * @param shown the items the carry-over text still lists
 * @returns whether there is an item to cut
 */
function cuttable(shown: Readonly<{ commits: number; files: number }>): boolean {
  return shown.files > 0 || shown.commits > 0;
}

/**
 * The carry-over with the first `commits` commits and `files` files listed. PURE.
 * @param work what only the branch holds, as the code host read it
 * @param pull the pull request being closed
 * @param shown how many commits and files the text lists
 */
function carryOverWith(work: ClosedWork, pull: PullRef, shown: Readonly<{ commits: number; files: number }>): string {
  const opening = `Closing ${pull.url} unmerged.`;
  const compare = `Compare: https://github.com/${pull.repository}/compare/${work.base}...${work.head}.`;
  if (work.commits.length === 0) return `${opening} Carry-over: none, every commit is on \`${work.base}\`. The branch \`${work.branch}\` is left in place.`;
  const commits = listed(work.commits.map(({ sha, subject }) => `${short(sha)} ${subjectOf(subject)}`), shown.commits, "; ");
  const part = work.filesComplete ? "" : " (the host listed part of the files)";
  return `${opening} Carry-over, the work only its branch \`${work.branch}\` has over \`${work.base}\` at ${short(work.head)}: ${work.commits.length} commits (${commits}) changing ${work.files.length} files (${listed(work.files, shown.files, ", ")})${part}. ${compare} The branch is left in place.`;
}

/**
 * The comment the pull request is closed with: the decision it was closed by, where its work went, and that its branch is left. PURE.
 * @param said the ticket's key, the decision line, the heading of the carry-over, the work, and the successor pull request when there is one
 */
export function closeComment(said: Readonly<{ key: string; decision: string; heading: string; work: ClosedWork; successor: PullRef | null }>): string {
  const { key, decision, heading, work, successor } = said;
  const continues = successor === null ? "" : `, and continues in ${successor.url}`;
  return `Closed unmerged by atomaut, as decided in ${key}: "${quotedDecision(decision)}". The work only this branch held (${work.commits.length} commits, ${work.files.length} files) is carried over in ${key}'s Decisions under "${heading}"${continues}. `
    + `The branch \`${work.branch}\` is left in place.`;
}

/**
 * The decision line as a comment quotes it: its bullet and label dropped, one line, at most {@link QUOTED_CHARS} characters. PURE.
 * @param line the decision line, as the ticket's Decisions holds it
 */
function quotedDecision(line: string): string {
  const said = line.replace(/^[*-]\s+(?:\*\*Decision:\*\*\s*)?/, "").trim();
  return said.length > QUOTED_CHARS ? `${said.slice(0, QUOTED_CHARS - 1)}…` : said;
}

/**
 * Why a close request is refused before anything is read: `confirm`, `who`, the key, and the operations the code host and tracker must have. Null when none.
 * @param deps what the routes read and write through
 * @param body the request's body, as parsed
 */
function closeRequestRefusal(deps: PullRouteDependencies, body: Body): string | null {
  const refusal = commonRefusal(body, "closing a pull request");
  if (refusal !== null) return refusal;
  if (typeof body.key !== "string" || !TICKET_KEY.test(body.key)) return "key must be the ticket's key, such as A11-477, whose Decisions hold the decision to close";
  const missing = [deps.codeHost.readPullRecord === undefined ? "readPullRecord" : null, deps.codeHost.readOpenWork === undefined ? "readOpenWork" : null, deps.codeHost.closePull === undefined ? "closePull" : null]
    .filter((name): name is string => name !== null);
  if (missing.length > 0) return `this instance's code host cannot ${missing.join(", ")} (code host contract 4.4): nothing was recorded or closed`;
  if (deps.source.updateTicketText === undefined) return "this instance's tracker cannot edit a ticket's text, so the carry-over cannot be recorded: nothing was closed";
  return null;
}

/**
 * The ticket's description, or the refusal, which ends with `then`: 404 for a ticket the tracker lacks, 503 for a tracker that cannot be read.
 * @param source the tracker's source for tickets
 * @param key the ticket's key
 * @param then what the refusal says became of the close, by default that nothing was closed
 */
export async function descriptionOf(source: TicketSource, key: string, then = "nothing was closed"): Promise<Readonly<{ description: string }> | Answer> {
  try {
    const ticket = await source.read(key);
    return ticket === null ? refuse(404, `the tracker has no ticket ${key}: ${then}`) : { description: ticket.description ?? "" };
  } catch (err) {
    return refuse(503, `could not read ${key} from the tracker (${firstLine(err)}): ${then}`);
  }
}

/**
 * What only the open pull request's branch holds, or the refusal: 409 for one that is not open, 503 for either read the host could not make. Nothing is written.
 * @param codeHost the code host the pull request is read through
 * @param pull the pull request to read
 */
async function openWorkOf(codeHost: CodeHost, pull: PullRef): Promise<Readonly<{ work: ClosedWork }> | Answer> {
  const record = await codeHost.readPullRecord!(pull.url);
  if (record === null) return refuse(503, `could not read ${pull.short} from the code host: nothing was recorded or closed`);
  if (record.state !== "open") return refuse(409, `${pull.short} is already ${record.state}: nothing was recorded or closed`);
  const work = await codeHost.readOpenWork!(pull.url);
  return work === null ? refuse(503, `could not list what ${pull.short} holds: nothing was recorded or closed`) : { work };
}

/**
 * `GET /api/pulls/record?pull=<ref>`: the pull request read in full, with `reviewGate` for an open one: what `review` would judge its checks as, and with `failures=1` (or `all`, longer) why each red check failed. With `queue=1`, `queueRun` is the merge queue run that last removed it for a failed check.
 * @param deps what the routes read and write through
 * @param query the request's query string, with the pull request named by `pull`, and `failures` when asked
 */
async function readRecord(deps: PullRouteDependencies, query: URLSearchParams): Promise<Answer> {
  const named = await resolved(deps, query.get("pull"));
  if ("error" in named) return refuse(400, named.error);
  const { codeHost } = deps;
  if (codeHost.readPullRecord === undefined) return refuse(400, "this instance's code host cannot read a pull request in full (its plugin does not implement readPullRecord, code host contract 4.4)");
  const record = await codeHost.readPullRecord(named.pull.url);
  if (record === null) return refuse(503, `could not read ${named.pull.short} from the code host: it may not exist, or the host did not answer`);
  const reviewGate = await reviewGateOf(codeHost, record);
  return [200, { ...record, uncheckedSince: oldEnough(record.uncheckedSince, deps.now()), ...(reviewGate === null ? {} : { reviewGate }), ...paperworkHoldAt(deps.stateDir, record), ...waitsForRunnerAt(deps, record), ...(await failuresAsked(codeHost, record, query.get("failures"))), ...(await queueRunAsked(codeHost, record, query)) }];
}

/** The `waitsForRunner` field of the answer for `record` (HEY-394): what its runs in `stateDir` wait for from GitHub at its head, or nothing. `codeHost` and `now` are the board's. */
function waitsForRunnerAt({ stateDir, codeHost, now }: PullRouteDependencies, record: PullRecord): Readonly<{ waitsForRunner?: string }> {
  if (stateDir === undefined || record.state !== "open") return {};
  const held = recordsOfPull({ codeHost, now, settings: { stateDir } }, record.url).filter(({ head }) => head === record.head);
  const waitsForRunner = waitSentences(held);
  return waitsForRunner === null ? {} : { waitsForRunner };
}

/** What holds an open pull request for its paperwork at the record's head (HEY-393): the misses, since when, and whether the description was edited since they were read. */
export type RecordHold = Readonly<{ misses: readonly string[]; since: number; edited: boolean }>;

/**
 * The `paperworkHold` field of a record's answer, or nothing when it is not held or the hold cannot be read.
 * @param stateDir the board's state directory, absent on a board that keeps none
 * @param record the pull request read
 */
function paperworkHoldAt(stateDir: string | undefined, record: PullRecord): Readonly<{ paperworkHold?: RecordHold }> {
  if (stateDir === undefined || record.state !== "open") return {};
  const hold = paperworkHoldsNow(stateDir)?.find(({ url, head }) => url === record.url && head === record.head);
  if (hold === undefined) return {};
  const { misses, since, body } = hold;
  return { paperworkHold: { misses, since, edited: body !== undefined && body !== bodyDigest(record.body) } };
}

/**
 * The `failures` field of a record's answer, or nothing when the request did not ask.
 * @param codeHost the host the logs are read through
 * @param record the pull request whose red checks are explained
 * @param asked the request's `failures`: `1`, `all` for longer excerpts, or null
 */
async function failuresAsked(codeHost: CodeHost, record: PullRecord, asked: string | null) {
  return asked === null ? {} : { failures: await checkFailuresOf(codeHost, record.checks, asked === "all" ? FULL_EXCERPT_CHARS : EXCERPT_CHARS) };
}

/** What the reviewer's judgement of the pull request `record`, read through `codeHost`, says, or null when it is not open: the record stands without it. */
async function reviewGateOf(codeHost: CodeHost, record: PullRecord): Promise<string | null> {
  return record.state === "open" ? gateAtHead(codeHost, record) : null;
}

/** {@link reviewGateOf} of the open pull request `record`: null when `codeHost` cannot read its review state, or reads it at another head than the record's. */
async function gateAtHead(codeHost: CodeHost, record: PullRecord): Promise<string | null> {
  try {
    const state = await codeHost.readReviewState(record.url);
    return state?.head === record.head ? reviewGateWords(state) : null;
  } catch {
    return null;
  }
}
