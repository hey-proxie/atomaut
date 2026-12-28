/**
 * Closing a seat's reviewer, and retiring it: closing its workspaces, removing its checkout once nothing reads it, and reporting the uncommitted changes that were discarded with it.
 */
import { join } from "node:path";

import type { CloseAnswer, RetireAnswer, ReviewerRef } from "../../../src/plugins/contracts/reviewer.types.ts";
import { forgetReady } from "./checkout-ready.ts";
import { herdrOf, listedOf } from "./herdr-reads.ts";
import { boardOf, checkoutPathOf, existsOf, gateOf, onClone, removeCheckoutOf, uncommittedPathsOf } from "./port-context.ts";
import type { Context, Seat } from "./port-context.types.ts";
import type { PortRefusal } from "./review-start.types.ts";
import type { CheckoutChanges, CheckoutRemovalOptions, ClosedAnswer, DiscardReportOptions, RetireOptions, UncommittedRead, WorkspacesFirstOptions } from "./seat-teardown.types.ts";
import { rootOf } from "./seats.ts";
import { isVerdictFileFor } from "./verdict-files.ts";

/** How many changed paths a discard report names before it says how many more there were. */
const REPORTED_PATHS = 20;

/**
 * Closes the seat's reviewer for `pr` at `head` once it is not working: a reviewer posts its verdict and then finishes its turn, so closing it mid-turn would cut that turn off, and it waits for the next look.
 * The checkout is kept: a head that moves re-points it, and the next reviewer for this seat uses it. `context` is the port's, and `seat` the seat.
 */
export async function closeHeld(context: Context, seat: Seat, { pr, head }: ReviewerRef): Promise<CloseAnswer> {
  const board = boardOf(context);
  if (board.heads.get(seat.label) !== head) return { refusal: `no close for ${pr}: ${seat.label} was not started for ${head}` };
  const agents = await listedOf(context);
  if (agents === null) return { refusal: `no close for ${pr}: herdr did not list the ${board.session} session` };
  const holders = agents.filter((agent) => agent.label === seat.label);
  if (holders.length === 0) return { state: "gone" };
  if (holders.some((agent) => agent.status === "working")) return { state: "busy" };
  return closeAll(context, pr, seat.label);
}

/**
 * Closes every workspace under a seat's label, as the gate's teardown does; a refusal names what would not close. `context` is the port's, `pr` the pull request's url, and `label` the seat's.
 */
async function closeAll(context: Context, pr: string, label: string): Promise<ClosedAnswer | PortRefusal> {
  const problems: string[] = [];
  const closed = await gateOf(context).wake.didCloseReviewerAsync(label, { run: herdrOf(context), warn: (line) => { problems.push(line); } });
  return closed ? { state: "closed" } : { refusal: `no close for ${pr}: ${problems.join(" ") || `${label} would not close`}` };
}

/**
 * Retires the seat's reviewer and its checkout for `pr`: `stalled` retires it even while it is working. The workspaces go first, since nothing may be reading the tree when it goes; the checkout only once every
 * workspace under the label has closed. `context` is the port's, and `seat` the seat.
 */
export async function retireHeld(context: Context, seat: Seat, { pr, stalled }: RetireOptions): Promise<RetireAnswer> {
  const board = boardOf(context);
  const agents = await listedOf(context);
  if (agents === null) return { refusal: `no retire for ${pr}: herdr did not list the ${board.session} session` };
  const holders = agents.filter((agent) => agent.label === seat.label);
  if (!stalled && holders.some((agent) => agent.status === "working")) return { refusal: `no retire for ${pr}: ${seat.label} is still working, and is retired once it is not` };
  const closed = await closeWorkspacesFirst(context, { pr, seat, holders });
  if (closed !== null) return closed;
  return removeCheckout(context, { pr, seat, board });
}

async function closeWorkspacesFirst(context: Context, { pr, seat, holders }: WorkspacesFirstOptions): Promise<RetireAnswer | null> {
  if (holders.length === 0) return null;
  const closed = await closeAll(context, pr, seat.label);
  return "refusal" in closed ? closed : null;
}

/**
 * Removes the seat's checkout once nothing reads it, and reports what was discarded with it, but for the reviewer's own verdict files: every review leaves one, and it is on the pull request. The discard is reported only once it has happened: a removal that fails keeps the tree and says nothing was discarded.
 * `context` is the port's, `pr` the pull request's url, `seat` the seat, and `board` the board the seat's head is read from.
 */
async function removeCheckout(context: Context, { pr, seat, board }: CheckoutRemovalOptions): Promise<RetireAnswer> {
  const path = checkoutPathOf(context, seat.label);
  const uncommitted = await uncommittedOf(context, path);
  if ("refusal" in uncommitted) return { refusal: `no retire for ${pr}: ${uncommitted.refusal}` };
  const paths = await discardedOf(context, { path, changed: uncommitted.paths, number: seat.number });
  const head = board.heads.get(seat.label) ?? "an unrecorded head";
  const left = await onClone(context, seat, () => removeCheckoutOf(context)({ pr: seat.number, session: seat.label, key: seat.key, ...rootOf(seat) }));
  if (left !== null) return { refusal: `no retire for ${pr}: ${left}` };
  await forgetCheckout(context, seat.label, path);
  return { retired: true, report: discardReport({ label: seat.label, pr, head, path, paths }) };
}

/** The uncommitted paths `changed` in the checkout at `path` that are no verdict of pull request `number`, as `context`'s reader reads them. */
async function discardedOf(context: Context, { path, changed, number }: CheckoutChanges): Promise<string[]> {
  const discarded: string[] = [];
  for (const each of changed) if (!await isVerdictFileFor(context.verdicts, join(path, each), number)) discarded.push(each);
  return discarded;
}

/** Forgets what `context` kept of the removed checkout of the seat `label` at `path`: its head, its trust answers, when it was ready, and what its files said. */
async function forgetCheckout(context: Context, label: string, path: string): Promise<void> {
  boardOf(context).heads.delete(label);
  forgetTrustAnswers(context, label);
  if (context.seams.ready !== undefined) await forgetReady(context.seams.ready, label);
  context.verdicts.forget(path);
}

/** Forgets how often a trust dialog was answered for the seat `label`, in `context`: the reviewer started after a retire has its own (HEY-5). */
function forgetTrustAnswers(context: Context, label: string): void {
  for (const key of context.trustAnswers.keys()) if (key.startsWith(`${label}@`)) context.trustAnswers.delete(key);
}

/** The uncommitted paths in a checkout, none when it is gone. A `status` that fails is a refusal: a tree that could not be read is kept, never removed. `context` is the port's, and `path` the checkout's. */
async function uncommittedOf(context: Context, path: string): Promise<UncommittedRead> {
  if (!existsOf(context)(path)) return { paths: [] };
  return readUncommittedPaths(context, path);
}

/** The uncommitted paths in the checkout at `path`, asked through `context`, or the refusal when `status` fails. */
async function readUncommittedPaths(context: Context, path: string): Promise<UncommittedRead> {
  try {
    return { paths: await uncommittedPathsOf(context)(path) };
  } catch (error) {
    return { refusal: `the changes in ${path} could not be read, so it is kept (${boardOf(context).herdr.firstLine(error)})` };
  }
}

/**
 * The log line a retire writes for the uncommitted changes its checkout is removed with: the first {@link REPORTED_PATHS} paths, then how many more there were. Null when there were none.
 * `label`, `pr`, `head` and `path` say what was retired, and `paths` are its uncommitted paths.
 */
function discardReport({ label, pr, head, path, paths }: DiscardReportOptions): string | null {
  if (paths.length === 0) return null;
  const shown = paths.slice(0, REPORTED_PATHS).join(", ");
  const more = paths.length > REPORTED_PATHS ? ` and ${paths.length - REPORTED_PATHS} more` : "";
  return `reviewer teardown: ${label} for ${pr} at ${head} had ${paths.length} uncommitted change(s) in ${path}, discarded with the checkout: ${shown}${more}`;
}
