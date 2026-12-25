// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git and the launcher are all injected; nothing is spawned
/** HEY-397: the port starts each review on the engine Codex's limit asks for, with a fake launcher. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { reviewingHelpers } from "../../../src/plugins/reviewing-helpers.ts";
import { readCodexLimits } from "../../../src/ticket-mode/review-limits/codex-limits.ts";
import type { CodexLimits } from "../../../src/ticket-mode/review-limits/codex-limits.types.ts";
import { holdEngine, readEngines } from "../engine/engine-state.ts";
import { atomicReviewerPort } from "../port.ts";
import type { ReviewerSettings } from "./port-context.types.ts";
import { answeredReviewDiff } from "../review-diff.test.support.ts";
import type { CodeHost } from "../../../src/plugins/contracts/code-host.ts";
import { at, ghFor, herdr, PR_URL, refusalOf, verdictTree, verdictLine, H1 } from "./port-fixture.ts";
import type { Status } from "./port-fixture.types.ts";
import type { EngineLook, EngineStartPortOptions, HerdrRunAsync, Order, StartBrief } from "./engine-start.types.ts";

const WEEK_RESET = 1798322557000;
const DURING = Date.parse("2026-12-25T02:00:00Z");

/** The reading of the recorded session file `name`. */
async function recorded(name: "under-the-limit" | "over-the-limit" | "old"): Promise<CodexLimits> {
  const day = join(temporaryDirectory("engine-sessions-"), "2026", "12", "25");
  mkdirSync(day, { recursive: true });
  copyFileSync(new URL(`../../../src/ticket-mode/review-limits/fixtures/${name}.jsonl`, import.meta.url), join(day, "rollout.jsonl"));
  return readCodexLimits(join(day, "..", "..", ".."));
}

const start = (run: Awaited<ReturnType<typeof port>>, brief?: StartBrief) => run.port.start({ pr: PR_URL, head: "h1" }, brief);

/**
 * A port over a ready pull request whose launcher only records its orders.
 * @param with what the port is built with
 * @param with.limits what Codex's session files say
 * @param with.settings the reviewer's settings
 * @param with.head the pull request's head
 * @param with.now the clock's time
 * @param with.seams more of the port's seams
 */
async function port({ limits, settings = { fallbackEngine: "claude" }, head = "h1", now = DURING, seams = {} }: EngineStartPortOptions) {
  await loadReviewerGate();
  const orders: Order[] = [];
  const trusted: string[] = [];
  const statuses: Status[] = [];
  const listed = new Map<string, string>();
  const herd = herdr(listed);
  const stateDirectory = temporaryDirectory("engine-state-");
  const clock = { now };
  const stamped = (): CodeHost => ({ ...ghFor({ head, statuses }).codeHost,
    writeReviewClaim: async ({ description }) => { statuses.push({ id: statuses.length + 1, context: "agent-org/review", created_at: at(clock.now), description }); return null; } });
  const reviewing = reviewingHelpers({ session: "tickets", run: herd.run, runAsync: async (commandArguments) => herd.run(commandArguments), codeHost: () => stamped(), clones: {}, instance: "work", heads: new Map() });
  const made = atomicReviewerPort(reviewing, {
    mint: async () => null,
    now: () => clock.now,
    reviewDiff: answeredReviewDiff().reviewDiff,
    checkout: async () => ({ path: "/work/pr-7", head }),
    codexTrust: { rootOf: async (tree) => tree, ensure: (root) => { trusted.push(root); return { kind: "present", file: "c", root, level: "trusted" }; }, log: () => {} },
    spawn: async (order) => { orders.push(order as Order); return { label: order.session, workspace: "w7", profile: { kind: order.engine ?? "codex", model: order.model ?? "gpt-5.6-luna", effort: "e" } }; },
    engines: { readLimits: async () => limits, file: { stateDir: stateDirectory, log: () => {} } },
    ...seams,
  }, settings);
  const prompted = (): string => herd.calls.filter((commandArguments) => commandArguments.includes("prompt")).map((commandArguments) => commandArguments.at(-1)!).at(-1) ?? "";
  return { port: made, orders, trusted, herd, listed, stateDir: stateDirectory, clock, prompted };
}

for (const name of ["under-the-limit", "old"] as const) {
  test(`${name}: the review starts on Codex, and says so in its prompt`, async () => {
    const run = await port({ limits: await recorded(name) });
    assert.deepEqual(await start(run), { label: "reviewer-7" });
    assert.equal(run.orders[0]?.engine, undefined);
    assert.deepEqual(run.trusted, ["/work/pr-7"]);
    assert.match(run.prompted(), /`Reviewed by: Codex \(gpt-5\.6-luna\)`/);
    assert.doesNotMatch(run.prompted(), /AGENTS\.md` at the top of your checkout first/);
  });
}

test("missing: the review starts on Codex", async () => {
  const run = await port({ limits: { kind: "missing" } });
  await start(run);
  assert.equal(run.orders[0]?.engine, undefined);
});

test("over the limit with the setting: Claude Code, on a model that did not write the change, with no Codex trust step", async () => {
  const run = await port({ limits: await recorded("over-the-limit") });
  assert.deepEqual(await start(run, { doneWhen: null, authorModels: ["opus"] }), { label: "reviewer-7" });
  assert.deepEqual([run.orders[0]?.engine, run.orders[0]?.model, run.orders[0]?.hidden], ["claude", "sonnet", join(run.stateDir, "tickets")]);
  assert.deepEqual(run.trusted, []);
  assert.match(run.prompted(), /Read the `AGENTS\.md` at the top of your checkout first/);
  assert.match(run.prompted(), /`Reviewed by: Claude Code \(sonnet\)`/);
  assert.deepEqual(readEngines({ stateDir: run.stateDir, log: () => {} }).seats["reviewer-7"], { head: "h1", engine: "claude", model: "sonnet" });
});

test("over the limit without the setting: refused with the reason and the reset, before anything is claimed or started", async () => {
  const run = await port({ limits: await recorded("over-the-limit"), settings: {} });
  assert.match(refusalOf(await start(run)), /Codex's weekly limit is spent until 2026-12-26 22:02Z/);
  assert.deepEqual([run.orders, run.herd.calls], [[], []]);
});

test("both spent: refused, naming both", async () => {
  const run = await port({ limits: await recorded("over-the-limit") });
  holdEngine({ stateDir: run.stateDir, log: () => {} }, "claude", { until: DURING + 3_600_000 });
  assert.match(refusalOf(await start(run)), /Codex's weekly limit .* Claude Code's limit is spent until/);
  assert.deepEqual(run.orders, []);
});

test("the return at the reset: Claude before it, Codex after", async () => {
  const run = await port({ limits: await recorded("over-the-limit"), now: WEEK_RESET - 1000 });
  assert.deepEqual(await start(run), { label: "reviewer-7" });
  run.clock.now = WEEK_RESET + 1000;
  await start(run);
  assert.deepEqual(run.orders.map((order) => order.engine), ["claude", undefined]);
});

/** A started Codex review whose pane, read by a port with `settings`, then shows the usage limit line, and what that look says. */
async function cutOff(settings: ReviewerSettings) {
  const run = await port({ limits: { kind: "missing" }, settings });
  await start(run);
  run.listed.set("reviewer-7", "idle");
  const reviewing = reviewingWith(async (commandArguments) => (commandArguments.includes("read") ? "■ You've hit your usage limit.\n\n› Ask Codex\n" : run.herd.run(commandArguments)));
  const looking = atomicReviewerPort(reviewing, { now: () => DURING, engines: { readLimits: async () => ({ kind: "missing" }), file: { stateDir: run.stateDir, log: () => {} } } }, settings);
  const look = await looking.progress!({ pr: PR_URL, head: "h1" }) as EngineLook;
  const held = readEngines({ stateDir: run.stateDir, log: () => {} }).holds.codex;
  run.listed.clear();
  return { limited: look.limited, held, run };
}

/** The reviewing helpers of a board that holds the seat `reviewer-7` at `h1` and asks herdr through `runAsync`. */
const reviewingWith = (runAsync: HerdrRunAsync) =>
  reviewingHelpers({ session: "tickets", run: () => "", runAsync, codeHost: () => ghFor({ head: "h1" }).codeHost, clones: {}, instance: "work", heads: new Map([["reviewer-7", "h1"]]) });

test("with a second engine a limit message marks the look limited, holds Codex for an hour, and the next start is on Claude Code", async () => {
  const { limited, held, run } = await cutOff({ fallbackEngine: "claude" });
  assert.deepEqual([limited, held], [true, DURING + 3_600_000]);
  await start(run);
  assert.equal(run.orders.at(-1)?.engine, "claude");
});

test("without one the look is not marked limited, and the next start is refused until the hold ends", async () => {
  const { limited, held, run } = await cutOff({});
  assert.deepEqual([limited, held], [undefined, DURING + 3_600_000]);
  assert.match(refusalOf(await start(run)), /Codex's usage limit is spent until 2026-12-25 03:00Z/);
});

test("a dialog in a Claude reviewer's pane is stuck and no key is pressed", async () => {
  const run = await port({ limits: await recorded("over-the-limit") });
  await start(run);
  const keys: string[][] = [];
  const reviewing = reviewingWith(async (commandArguments) => {
    if (commandArguments.includes("send-keys")) keys.push(commandArguments);
    return commandArguments.includes("read") ? "Trust this folder?\n\nrepository root: /work/pr-7\n\n❯ 1. Trust and continue\n  2. Exit\n" : run.herd.run(commandArguments);
  });
  run.listed.set("reviewer-7", "blocked");
  const looking = atomicReviewerPort(reviewing, { engines: { readLimits: async () => ({ kind: "missing" }), file: { stateDir: run.stateDir, log: () => {} } } });
  const seen = await looking.unblock!({ pr: PR_URL, head: "h1" });
  assert.ok(seen !== null && "stuck" in seen, JSON.stringify(seen));
  assert.deepEqual(keys, []);
});

test("a reposted verdict that names no engine gets the line of the reviewer that wrote it", async () => {
  const { tree, file } = verdictTree("engine-repost-", `${verdictLine(H1, "convinced")}\n\nFine.\n`);
  const run = await port({ limits: await recorded("over-the-limit"), head: H1, seams: { checkoutOf: () => tree, door: async () => {}, checkout: async () => ({ path: tree, head: H1 }) } });
  await run.port.start({ pr: PR_URL, head: H1 });
  assert.deepEqual(await run.port.repostVerdict({ pr: PR_URL, head: H1 }, file), { posted: true });
  await run.port.repostVerdict({ pr: PR_URL, head: H1 }, file);
  assert.equal(readFileSync(file, "utf8").split("Reviewed by: Claude Code (opus)").length, 2, "added once");
});
