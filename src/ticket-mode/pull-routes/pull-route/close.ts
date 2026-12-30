// @ts-check
/** `POST /api/pulls/close`: the checks, the decision, the carry-over recorded and only then the pull request closed. */

import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { hasFeatures } from "../../../plugins/has-features.ts";
import { commonRefusal, whoOf } from "../../board-routes/tracker-write-route/request-checks.ts";
import { firstLine,recordDecision } from "../../decisions/decision-route.ts";
import type { Answer, Body, PullRef,PullRouteDependencies } from "../index.types.ts";
import { closeDecisionOf } from "../pull-close-decision.ts";
import type { CloseSaid } from "../pull-route.types.ts";
import type { CarryOverResult, CloseInput, ClosingDependencies, ClosingHost, OpenWork,RecordedHeading } from "./close.types.ts";
import { carryOverText, closeComment } from "./close-words.ts";
import { resolved } from "./pull-reference.ts";
import { refuse } from "./refusal.ts";
import { descriptionOf } from "./ticket-description.ts";

const TICKET_KEY = /^[A-Za-z0-9_-]+$/;

/** What the code host must be able to do for a close. */
const CLOSE_FEATURES = ["readPullRecord", "readOpenWork", "closePull"] as const;

/**
 * `POST /api/pulls/close` with `{ pull, key, successor?, who?, confirm }`: the decision found, the carry-over recorded, then the pull request closed with its comment. A close is salvaged
 * first and only a decided one is made: each step stops everything after it when it fails, so the close is the last step. The branch is never deleted: `closePull` changes the pull
 * request's state and posts the comment, nothing else.
 * @param dependencies what the routes read and write through
 * @param body the request's body, as parsed
 */
export async function closeSalvaged(dependencies: PullRouteDependencies, body: Body): Promise<Answer> {
  const refusal = closeRequestRefusal(body);
  if (refusal !== null) return refuse(400, refusal);
  const { codeHost, source } = dependencies;
  if (!hasFeatures(codeHost, ...CLOSE_FEATURES)) return refuse(400, cannotClose(codeHost));
  if (source.updateTicketText === undefined) return refuse(400, "this instance's tracker cannot edit a ticket's text, so the carry-over cannot be recorded: nothing was closed");
  return closeNamed({ ...dependencies, codeHost }, body, body.key as string);
}

/**
 * The close of the pull request `body` names, for the ticket `key`, once the request and the operations it needs are checked.
 * @param dependencies what the routes read and write through, with a code host that can close
 * @param body the request's body, as parsed
 * @param key the ticket's key
 */
async function closeNamed(dependencies: ClosingDependencies, body: Body, key: string): Promise<Answer> {
  const named = await resolved(dependencies, body.pull);
  if ("error" in named) return refuse(400, named.error);
  const successor = await successorOf(dependencies, body.successor);
  if (Array.isArray(successor)) return successor;
  return closeDecided({ deps: dependencies, body, key, pull: named.pull, successor });
}

async function successorOf(dependencies: PullRouteDependencies, successor: unknown): Promise<PullRef | null | Answer> {
  if (successor === undefined) return null;
  const next = await resolved(dependencies, successor);
  return "error" in next ? refuse(400, `successor: ${next.error}`) : next.pull;
}

async function closeDecided(input: CloseInput): Promise<Answer> {
  const decision = await decisionToClose(input.deps.source, input.key, input.pull);
  if (Array.isArray(decision)) return decision;
  const carried = await recordCarryOver(input);
  if (Array.isArray(carried)) return carried;
  const refused = await closeOnHost(input.deps.codeHost, input.pull, { key: input.key, decision, heading: carried.heading, work: carried.work, successor: input.successor });
  if (refused !== null) return refused;
  return [200, { url: input.pull.url, key: input.key, heading: carried.heading, branch: carried.work.branch, commits: carried.work.commits.length, files: carried.work.files.length, filesComplete: carried.work.filesComplete, ...(input.successor !== null && { successor: input.successor.url }) }];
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

async function recordCarryOver(input: CloseInput): Promise<Answer | CarryOverResult> {
  const held = await openWorkOf(input.deps.codeHost, input.pull);
  if (Array.isArray(held)) return held;
  const [status, written] = await recordDecision(input.deps, input.key, { text: carryOverText(held.work, input.pull), ...whoOf(input.body) });
  if (status !== 200) return [status, written];
  const { heading } = written as RecordedHeading;
  return { work: held.work, heading };
}

async function closeOnHost(codeHost: ClosingHost, pull: PullRef, said: CloseSaid): Promise<Answer | null> {
  try {
    await codeHost.closePull(pull.url, closeComment(said));
    return null;
  } catch (error) {
    return refuse(502, `the carry-over was recorded in ${said.key}'s Decisions under "${said.heading}", but the code host did not close ${pull.short}: ${firstLine(error)}`);
  }
}

/**
 * Why a close request is refused before anything is read: `confirm`, `who` and the key. Null when none. PURE.
 * @param body the request's body, as parsed
 */
function closeRequestRefusal(body: Body): string | null {
  const refusal = commonRefusal(body, "closing a pull request");
  if (refusal !== null) return refusal;
  if (typeof body.key !== "string" || !TICKET_KEY.test(body.key)) return "key must be the ticket's key, such as A11-477, whose Decisions hold the decision to close";
  return null;
}

/**
 * The refusal that names the operations of a close that `codeHost` lacks. PURE.
 * @param codeHost a code host that cannot close a pull request
 */
function cannotClose(codeHost: CodeHost): string {
  const missing = CLOSE_FEATURES.filter((name) => codeHost[name] === undefined);
  return `this instance's code host cannot ${missing.join(", ")} (code host contract 4.4): nothing was recorded or closed`;
}

/**
 * What only the open pull request's branch holds, or the refusal: 409 for one that is not open, 503 for either read the host could not make. Nothing is written.
 * @param codeHost the code host the pull request is read through
 * @param pull the pull request to read
 */
async function openWorkOf(codeHost: ClosingHost, pull: PullRef): Promise<OpenWork | Answer> {
  const record = await codeHost.readPullRecord(pull.url);
  if (record === null) return refuse(503, `could not read ${pull.short} from the code host: nothing was recorded or closed`);
  if (record.state !== "open") return refuse(409, `${pull.short} is already ${record.state}: nothing was recorded or closed`);
  const work = await codeHost.readOpenWork(pull.url);
  return work === null ? refuse(503, `could not list what ${pull.short} holds: nothing was recorded or closed`) : { work };
}
