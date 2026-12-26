// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: defaultGh -- `wake.ts`'s only `execFileSync("gh", ...)` (the escalation half's runner, `escalateStuck`'s default `run`) lives at a private, unexported binding this file never calls: every herdr seam here is handed an injected `run`, including the subprocess ticks at the foot of this file, whose stuck array is always empty so `escalateStuck` never iterates into it. What row mode asks of GitHub (the escalation's label, the drop's comment, the rows an engineer holds) is the fake code host's world (A11-160, step 9).
/**
 * The stand-ins the wake tests share: the delivery wrappers that skip the clear's settle, the agent list, a recording herdr, the handoff and order fixtures, and the fake code host.
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { deliver as settlingDeliver } from "../../wake/fyi-queue.ts";
import { handoffId } from "../../wake/seat-reset.ts";
import { deliverHandoffs as settlingDeliverHandoffs } from "../../wake/session-endings.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import type { RouteRefusal } from "../index.types.ts";
import type { BacklogOptions, QueuedOrder, RecordingRunner, RefusalCheck } from "./index.types.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRowsWorld } from "../../plugins/fakes/code-host-rows.ts";

/**
 * #2546: a test that is not ABOUT the clear's five-second settle does not wait it; `wake-clear-settle.test.ts` pins the delay.
 * The settle exists because `agent prompt` returns before the agent consumes the text, and `/clear` moves nothing observable, so it is a fixed delay rather than a wait.
 */
export const noSettle = () => {};

export const deliver: typeof settlingDeliver = (orders, targets, seams) => settlingDeliver(orders, targets, { ...seams, sleep: noSettle });

export const deliverHandoffs: typeof settlingDeliverHandoffs = (handoffs, seats, dependencies) =>
  settlingDeliverHandoffs(handoffs, seats, { ...dependencies, sleep: noSettle });

/**
 * Builds the agent list `route` reads. `route` picks an engineer by liveness alone: whether a row is yours is `row-claim.ts`'s question, so the pool only picks someone free to go and ask it.
 * @param spec a map of session label to the status herdr reports for it
 */
export const agents = (spec: Record<string, string>) =>
  Object.entries(spec).map(([label, status]) => ({ label, status }));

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

export const ROW_ORDER = {
  session: "engineers",
  cause: "ready-row-unclaimed",
  causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed. Claim it with `--session=<you>`.",
};

/**
 * A handoff's identity is its target and text, since there is no GitHub state to derive a causeKey from, so the same words sent twice share an id. A refused handoff stays queued, because the author is gone and nothing else holds a copy.
 */
export const HANDOFF = { id: handoffId("reviewer", "Draft #1963"), session: "reviewer",
  prompt: "Draft #1963", queuedAt: 1_000 };

/** A `run` that records every herdr invocation and never refuses. */
export function recorder(): RecordingRunner {
  const calls: string[][] = [];
  return { run: (a: string[]) => { calls.push(a); return ""; }, calls };
}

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

export const WAKE_ENTRY = fileURLToPath(new URL("../../commands/wake-cli.ts", import.meta.url));

/** The tick invokes `herdr` as a command, so the stub has to be runnable. */
export const STUB_MODE = 0o755;

/**
 * herdr answering with one session in `status`, or refusing outright when `status` is null.
 * @param status the state herdr reports for the one session, or null to refuse outright
 */
export const herdrStub = (status: string | null) => (status === null
  ? "#!/bin/sh\nexit 1\n"
  : "#!/bin/sh\ncase \"$*\" in\n  *'workspace list') printf '%s' "
    + `'{"result":{"workspaces":[{"label":"product-manager","agent_status":"${status}"}]}}'`
    + " ;;\n  *) : ;;\nesac\n");

/**
 * The fake code host the escalation and the drop ask (A11-160, step 9): the rows of `numbers`, open and bare. The label and the comment are written to the world, and the run a caller hands is not consulted, so a test says nothing of GitHub's own answers.
 * @param numbers the row numbers to create, each open and bare
 */
export function forge(...numbers: number[]): FakeRowsWorld {
  const host = createFakeCodeHost();
  for (const number of numbers) host.rowsWorld.rows.set(number, fakeRow(host.rowsWorld, number));
  substituteCodeHost(host);
  return host.rowsWorld;
}
