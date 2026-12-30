// @ts-check
/**
 * A person's ask to the arm bot for an approved, green pull request, through the board (A11-506): `POST /api/pulls/arm`.
 *
 * THE ARM BOT ARMS, NEVER THE BOARD. `atomaut mcp`'s `arm` sends here when an approved, green pull request sits out of the merge queue (agent-org#2097, 2026-12-04, which a person's session dispatched over ssh). The one write to the code
 * host is `requestStackMerge` (contract 1.16), which dispatches `auto-arm.yml`'s `arm-approved` on the default branch: that job re-reads the pull request with its own token, and arms a plain one with auto-merge or merges a stacked one with
 * the stack merge, only when it is open, approved, unheld, of the same repository and into `main`. So this route never merges, and cannot bypass review even if one of its own checks were wrong.
 *
 * THE CHECKS, THEN THE RECORD, THEN THE DISPATCH. In this order, each step stopping everything after it when it fails, and nothing written before the record: `confirm: true` and the operations; the ticket read; the pull request read;
 * a pull request already queued, merged or armed answered as such, with nothing written; every condition checked and each unmet one named in ONE refusal (open, into the default branch, approved at its head or at an equal patch, green on
 * its required checks, no `hold:` label); the person's decision recorded in the ticket's Decisions (`recordDecision`, under its lock); and only then the arm bot asked.
 *
 * A HOLD `disarm` PLACED ENDS HERE (HEY-368). Its `hold:board` alone is no unmet condition, nor are required checks that the hold itself may keep from green; any other `hold:` label still is, and so is anything else that wants `hold:board`
 * ({@link otherHolderOf}). Once every condition holds and the decision is recorded, the label is lifted and the record dropped, and only then is the arm bot asked. A pull request found already queued or armed under such a hold has it ended
 * too, so `arm` recovers a disarm the host refused.
 *
 * A HEAD NOT APPROVED IS NOT REFUSED UNDER A HAND HOLD (HEY-468): the hand hold ends, after the decision, and the arm bot is asked for nothing. Only a closed pull request, another base and unreported labels refuse it. Whatever else holds the
 * pull request goes on holding it, and the answer names it.
 *
 * IT LIVES UNDER `/api/pulls/`, AND THE TICKET HOOK REFUSES IT TO EVERY RUN (`BOARD_PULL_ROUTE_REFUSAL`): runs never arm a pull request this way.
 */

import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import { commonRefusal } from "../board-routes/tracker-write-route/request-checks.ts";
import type { Answer, Body } from "./index.types.ts";
import type { ArmingDependencies, NamedPull,PullArmDependencies, PullArmRequest } from "./pull-arm-route.types.ts";
import { alreadyAnswer,alreadyOf } from "./pull-arm-route/already-armed.ts";
import { NOTHING_DONE,refuse } from "./pull-arm-route/answer-words.ts";
import { askRefusalOf } from "./pull-arm-route/ask-hold.ts";
import { conditionsOf } from "./pull-arm-route/conditions.ts";
import { handHeldOf } from "./pull-arm-route/hand-hold.ts";
import { recordThenAsk,recordThenEnd } from "./pull-arm-route/record-then-act.ts";
import { resolved } from "./pull-route/pull-reference.ts";
import { descriptionOf } from "./pull-route/ticket-description.ts";

const TICKET_KEY = /^[A-Za-z0-9_-]+$/;

/** What the code host must be able to do for an arm. */
const ARM_FEATURES = ["readPullRecord", "stackMergeFactsOf", "requestStackMerge"] as const;

/**
 * The arm route over `dependencies`, for `request`: `POST /api/pulls/arm` with `{ pull, key, who?, confirm }` checks the conditions, records the decision in `key`'s Decisions, then asks the arm bot; undefined for any other request. A malformed
 * request, a missing `confirm: true` or a code host or tracker without the operation is a 400, a ticket the tracker does not have a 404, an unmet condition a 409 that names each one (and a ticket whose Decisions another write holds), an
 * arm bot that could not be asked a 502 that says the decision was recorded, and a read that could not be made a 503.
 */
export async function pullArmRoute(dependencies: PullArmDependencies, request: PullArmRequest): Promise<Answer | undefined> {
  if (request.method !== "POST" || request.path !== "/api/pulls/arm") return undefined;
  return armPull(dependencies, request.body);
}

/** The arm `body` asks for, over `dependencies`, up to the read of the pull request: see the module's header. */
async function armPull(dependencies: PullArmDependencies, body: Body): Promise<Answer> {
  const refusal = armRequestRefusal(body);
  if (refusal !== null) return refuse(400, refusal);
  const { codeHost, source } = dependencies;
  if (!hasFeatures(codeHost, ...ARM_FEATURES)) return refuse(400, cannotArm(codeHost));
  if (source.updateTicketText === undefined) return refuse(400, `this instance's tracker cannot edit a ticket's text, so the decision cannot be recorded: ${NOTHING_DONE}`);
  return armNamed({ ...dependencies, codeHost }, body);
}

/** The arm of the pull request `body` names, over `dependencies`, once the request and the operations it needs are checked. */
async function armNamed(dependencies: ArmingDependencies, body: Body): Promise<Answer> {
  const named = await resolved(dependencies, body.pull);
  if ("error" in named) return refuse(400, named.error);
  const key = body.key as string;
  const ticket = await descriptionOf(dependencies.source, key, NOTHING_DONE);
  return Array.isArray(ticket) ? ticket : armRead(dependencies, { key, pull: named.pull }, body);
}

/** The arm `named` asks for (its pull request, for its ticket's key), over `dependencies`, from the read of the pull request on: already done, refused, or recorded and asked, with `body`'s `who` heading the decision. */
async function armRead(dependencies: ArmingDependencies, named: NamedPull, body: Body): Promise<Answer> {
  const { key, pull } = named;
  const record = await dependencies.codeHost.readPullRecord(pull.url);
  if (record === null) return refuse(503, `could not read ${pull.short} from the code host: ${NOTHING_DONE}`);
  const byHand = handHeldOf(dependencies, pull.url);
  const already = alreadyOf(record);
  if (already !== null) return alreadyAnswer({ key, pull, already, byHand, head: record.head });
  const checked = await conditionsOf(dependencies.codeHost, pull, { record, byHand, asked: askRefusalOf(dependencies, pull.url) });
  if ("status" in checked) return refuse(checked.status, checked.error);
  if ("waitsFor" in checked) return recordThenEnd(dependencies, { key, pull, record, ...checked }, body);
  return recordThenAsk(dependencies, { key, pull, record, byHand, ...checked }, body);
}

/** Why the arm `body` asks for is refused before anything is read: `confirm`, `who` and the key. Null when none. PURE. */
function armRequestRefusal(body: Body): string | null {
  const refusal = commonRefusal(body, "arming a pull request");
  if (refusal !== null) return refusal;
  if (typeof body.key !== "string" || !TICKET_KEY.test(body.key)) return "key must be the ticket's key, such as A11-506, whose Decisions receive the decision to arm";
  return null;
}

/** The refusal that names the operations of an arm that `codeHost` lacks. PURE. */
function cannotArm(codeHost: CodeHost): string {
  const missing = ARM_FEATURES.filter((name) => codeHost[name] === undefined);
  return `this instance's code host cannot ${missing.join(", ")} (code host contracts 1.16 and 4.4): ${NOTHING_DONE}`;
}
