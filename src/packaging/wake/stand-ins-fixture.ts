/**
 * The stand-ins the wake tests share: the delivery wrappers that skip the clear's settle, the agent list, a recording herdr, the handoff and order fixtures, and the fake code host.
 */
import assert from "node:assert/strict";

import { handoffId } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import type { RouteRefusal } from "../index.types.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import type { BacklogOptions, QueuedOrder, RefusalCheck } from "./index.types.ts";

/**
 * #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay.
 * The settle exists because `agent prompt` returns before the agent consumes the text, and `/clear` moves nothing observable, so it is a fixed delay rather than a wait.
 */
export const noSettle = () => {};

export const ROSTER = ["worker-capture", "worker-judge", "worker-tooling"];

/**
 * Narrowing that ASSERTS rather than casts -- a wrong shape fails here with the value, not at a cast.
 * @param got the value `route` or a spawn returned, expected to be a refusal
 */
export function refusalText(got: unknown): string {
  assert.ok(got && typeof got === "object" && "refusal" in got, `expected a refusal, got ${JSON.stringify(got)}`);
  return (got as RouteRefusal).refusal;
}

/**
 * A `herdr` that records every call and answers `workspace create` with a pane id.
 * @param shouldRefuse decides which command lines fail; a failure carries a second line, so a test can tell an excerpt from the whole message
 */
export function recordingHerdr(shouldRefuse: RefusalCheck = () => false) {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    return herdrAnswer(pane, shouldRefuse, arguments_);
  };
  return { calls, run, said: (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb)) };
}

function herdrAnswer(pane: ReturnType<typeof startedPanes>, shouldRefuse: RefusalCheck, arguments_: string[]): string {
  const answered = pane(arguments_);
  if (answered !== null) return answered;
  const said = arguments_.join(" ");
  if (shouldRefuse(said)) throw new Error(`herdr: refused\nstack frame nobody needs`);
  if (said.includes("workspace create")) {
    return JSON.stringify({
      result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } },
    });
  }
  return "{}";
}

/**
 * A handoff's identity is its target and text, since there is no GitHub state to derive a causeKey from, so the same words sent twice share an id. A refused handoff stays queued, because the author is gone and nothing else holds a copy.
 */
export const HANDOFF = { id: handoffId("reviewer", "Draft #1963"), session: "reviewer",
  prompt: "Draft #1963", queuedAt: 1000 };

/** `count` orders for one session, `gap` minutes apart, oldest first.
 * @param session the session every order is addressed to
 * @param count how many orders to make
 * @param options the clock the orders' ages are measured from, and the gap between them
 * Orders for one session go out as one delivery, because `deliver` marks a session working once it accepts a prompt, so one order per tick would starve the rest.
 * @param options.now the clock the orders' ages are measured from, in milliseconds
 * @param options.gap minutes between consecutive orders, the newest being one gap old
 */
export function backlogOf(session: string, count: number, { now, gap = 10 }: BacklogOptions): QueuedOrder[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `handoff/${session}/${String(index).padStart(4, "0")}`,
    session,
    prompt: `report ${index}`,
    queuedAt: now - (count - index) * gap * 60_000,
  }));
}
