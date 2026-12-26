/** Test support: the board and pull request the two `sweep` test files of the review checkouts share. */
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { loadSignals } from "../board-signals/store.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import type { ContextOverrides } from "./sweep.types.ts";

export const REPO = "a11ign/nbl-ui-netbox";
export const HEAD = "a".repeat(40);
export const URL_1 = `https://github.com/${REPO}/pull/1`;
export const MINUTE = 60_000;

export const signalsOf = (context: PoolContext) => loadSignals(context.settings.stateDir);

/** A pool context over a queue holding no run of the pull request, a clock the test moves, and `over`. */
export async function contextOf(over: ContextOverrides = {}) {
  await loadReviewerGate();
  const clock = { ms: 0 };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => clock.ms });
  const tracker = createFakeTracker();
  const context = newPoolContext(fixture.store, { settings: fixture.settings, source: tracker, ...programStandIns(), hook: { node: "/node", bin: "/bin.ts" }, herdr: fixture.herdr.run, hostFile: "/work/.agent-org/host.json", now: () => clock.ms,
    codeHost: over.codeHost ?? createFakeCodeHost(), restartReads: { bootId: () => "boot-1", herdrStart: () => "1" }, ...(over.reviewer === undefined ? {} : { reviewer: over.reviewer }) });
  return { ctx: context, clock, fixture };
}
