// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearContext -- every herdr call is the injected `run` or a stand-in in this process; nothing here reaches gh
/**
 * #3562 (chairman, 2026-10-04): AN FYI NEVER WAKES OR CLEARS A LEAD SEAT.
 *
 * An order that asks nothing of `ceo`, `product-manager`, `orchestrator` or `liaison` used to be delivered the moment the seat was idle, and a
 * delivery clears the window first: a whole starting-context write (~30k tokens, measured by `trace -- --wake-cache`) to say nothing was asked.
 * Now it waits in the queue, rides in the seat's next REAL order (a declared decision, a gate cause) and is dropped if it is still waiting after
 * `FYI_STALE_MS`.
 *
 * THE POSITIVE CONTROLS ARE IN THIS FILE, NOT ASSUMED: a decision to an idle seat still wakes it at once (a hold applied to everything would pass
 * every "does not wake" test below), a `reviewer-<n>` still gets an undeclared re-review request at once, and the same FYI that is held with
 * nothing to ride DOES arrive when a real order comes.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FYI_STALE_MS, handoffQueuePath, isLeadSeat, readHandoffs } from "../../wake/seat-reset.ts";
import { foldFyis, retireRiddenFyis, ridingGateOrders } from "../../wake/fyi-queue.ts";
import { holdsAsFyi, SETTLE_TEST_CLOCK_ENV } from "../../wake/fyi-delivery-and-limits.ts";
import { EXIT, STANCE, directRecordPath, promptOrQueue } from "../../sessions/prompt-session-program.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { answeringPrograms, standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type {
  EntryOptions, HandoffId, InDirectoryBody, QuietBody, Queued, SavedWrites, SendOptions, TickOptions, TickRunInput,
} from "./fyi-does-not-wake-a-seat.types.ts";

const WAKE_ENTRY = new URL("../../commands/wake-cli.ts", import.meta.url);
/** The tick reads the project at load, so it is imported only once the runner has named one. */
const { main } = await import("../../wake.ts");
/** A delivery from this process fetches before it types; the fetch succeeds and says nothing. */
const quietGit = standInForFile(({ file }) => (file === "git" ? {} : undefined));
after(quietGit);
const HOUR = 3_600_000;
const FYI_TEXT = "the liaison cleared for ceo: no decision owed; I will say when it has merged";
const GATE_TEXT = "row #3562 is ready and unclaimed";

const noSettle = () => {};
/** An EMPTY transcript root: a seat's own live transcript on a shared host must not decide whether this test's delivery clears or keeps. */
const NO_TRANSCRIPTS = join(tmpdir(), "a11y-3562-no-transcripts");
const agents = (labels: string[]) => labels.map((label) => ({ label, status: "idle" }));

/** A `run` that records every herdr call; `prompts()` is what was TYPED into a session, `/clear` included. */
function recorder() {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (commandArguments: string[]) => {
    calls.push(commandArguments);
    return pane(commandArguments) ?? "{}";
  };
  const prompts = () => calls.filter((c) => c[2] === "agent" && c[3] === "prompt");
  return { run, prompts, cleared: () => prompts().filter((c) => c[5] === "/clear").map((c) => c[4]),
    ordered: (label: string) => prompts().filter((c) => c[4] === label && c[5] !== "/clear").map((c) => c[5]) };
}

function inDirectory<T>(body: InDirectoryBody<T>): T {
  const directory = temporaryDirectory("a11y-3562-");
  return body(directory, join(directory, "queue"));
}

const quietly = <T>(body: QuietBody<T>): T => {
  const saved = muteStdio();
  try {
    return body();
  } finally {
    restoreStdio(saved);
  }
};

function muteStdio(): SavedWrites {
  const saved = { out: process.stdout.write.bind(process.stdout), err: process.stderr.write.bind(process.stderr) };
  process.stdout.write = (() => true) as never;
  process.stderr.write = (() => true) as never;
  return saved;
}

function restoreStdio(saved: SavedWrites): void {
  process.stdout.write = saved.out;
  process.stderr.write = saved.err;
}

const send = ({ label, stance, queue, run, labels = [label] }: SendOptions) => quietly(() => promptOrQueue({
  run, label, text: FYI_TEXT, agents: agents(labels), path: queue, stance: stance as never, sender: "liaison", sleep: noSettle, contextRoot: NO_TRANSCRIPTS }));

test("#3562 (b) an UNDECLARED order to an IDLE lead seat is queued and nothing is typed: no wake, no /clear", () => {
  inDirectory((directory, queue) => {
    const recording = recorder();
    assert.equal(send({ label: "ceo", stance: STANCE.UNDECLARED, queue, run: recording.run }), EXIT.QUEUED);
    assert.deepEqual(recording.prompts(), [], "not a single `agent prompt`: the seat was neither woken nor cleared");
    const held = readHandoffs(queue);
    assert.equal(held.length, 1, "the order is HELD, not lost");
    assert.equal(held[0].decision, false);
    assert.equal(held[0].fyi, true, "and MARKED as held, so the tick holds it and nothing queued before this shipped");
    assert.ok(existsSync(directory));
  });
});

test("#3562 (b) a DECLARED --fyi to an idle lead seat is held the same way", () => {
  inDirectory((_directory, queue) => {
    const recording = recorder();
    assert.equal(send({ label: "product-manager", stance: STANCE.FYI, queue, run: recording.run }), EXIT.QUEUED);
    assert.deepEqual(recording.prompts(), []);
    assert.equal(readHandoffs(queue).length, 1);
  });
});

test("#3562 (d) the positive control: a --decision order to the same idle seat WAKES it at once, behind a /clear", () => {
  inDirectory((_directory, queue) => {
    const recording = recorder();
    assert.equal(send({ label: "ceo", stance: STANCE.DECISION, queue, run: recording.run }), EXIT.OK);
    assert.deepEqual(recording.cleared(), ["ceo"], "a real order clears a seat that is not recent: this is what an FYI no longer pays for");
    assert.equal(recording.ordered("ceo").length, 1);
    assert.deepEqual(readHandoffs(queue), [], "a delivered order leaves no queue entry");
    const [line] = readFileSync(directRecordPath(queue), "utf8").trim().split("\n").map((record) => JSON.parse(record));
    assert.equal(line.decision, true, "the direct record carries the declaration, so a later reading can tell a wake an FYI caused from one a decision did");
  });
});

test("#3562 the chairman's path: STANCE.ORDER wakes an idle lead seat at once, and for a BUSY one queues a real order the tick delivers, never holds", () => {
  inDirectory((_directory, queue) => {
    const recording = recorder();
    assert.equal(send({ label: "liaison", stance: STANCE.ORDER, queue, run: recording.run }), EXIT.OK);
    assert.equal(recording.ordered("liaison").length, 1, "the chairman's message is not an FYI");
    const busy = quietly(() => promptOrQueue({ run: recording.run, label: "liaison", text: FYI_TEXT, agents: [{ label: "liaison", status: "working" }], path: queue,
      stance: STANCE.ORDER as never, sender: "chairman via Telegram", sleep: noSettle, contextRoot: NO_TRANSCRIPTS }));
    assert.equal(busy, EXIT.QUEUED);
    const [queued] = readHandoffs(queue);
    assert.equal(queued.fyi, false, "queued as a REAL order: the tick will deliver it when the seat is between tasks");
    assert.equal(holdsAsFyi(queued), false);
  });
});

test("#3562 a reviewer instance still gets an UNDECLARED order at once: it is the re-review request, not an FYI", () => {
  inDirectory((_directory, queue) => {
    const recording = recorder();
    assert.equal(send({ label: "reviewer-4321", stance: STANCE.UNDECLARED, queue, run: recording.run }), EXIT.OK);
    assert.equal(recording.ordered("reviewer-4321").length, 1, "holding this would stall the one order that seat exists to receive");
    assert.deepEqual(readHandoffs(queue), []);
    const recordText = readFileSync(directRecordPath(queue), "utf8");
    assert.equal(JSON.parse(recordText.trim()).decision, false, "and the record says it was NOT declared a decision");
  });
});

test("#3562 an unknown seat name is still refused, not held: a typo is not a seat that will have a next order", () => {
  inDirectory((_directory, queue) => {
    const recording = recorder();
    assert.equal(send({ label: "ceo", stance: STANCE.UNDECLARED, queue, run: recording.run, labels: ["liaison"] }), EXIT.REFUSED);
    assert.deepEqual(readHandoffs(queue), []);
  });
});

test("#3562 only a lead seat holds an FYI, and only an order that declares no decision", () => {
  for (const seat of ["ceo", "product-manager", "orchestrator", "liaison"]) assert.equal(isLeadSeat(seat), true, seat);
  for (const other of ["reviewer-12", "worker-9", "engineers", "nobody"]) assert.equal(isLeadSeat(other), false, other);
  assert.equal(holdsAsFyi({ session: "ceo", decision: false, fyi: true }), true);
  assert.equal(holdsAsFyi({ session: "ceo", decision: false }), false, "an entry written before the field existed is delivered as it always was: shipping this holds and expires nothing already queued");
  assert.equal(holdsAsFyi({ session: "ceo", decision: false, fyi: false }), false, "a real order queued for a busy seat (the chairman's message, `STANCE.ORDER`) is never held");
  assert.equal(holdsAsFyi({ session: "ceo", decision: true, fyi: true }), false);
  assert.equal(holdsAsFyi({ session: "ceo", decision: false, fyi: true, resume: true }), false, "a re-send of an order a restart killed is already a delivery");
  assert.equal(holdsAsFyi({ session: "reviewer-12", decision: false, fyi: true }), false);
});

test("#3562 (c) foldFyis: held with nothing to ride, carried by a seat's real handoff, expired past the bound", () => {
  const now = Date.now();
  const fyi = (id: string, session: string, ageMs: number) => ({ id, session, prompt: id, queuedAt: now - ageMs, decision: false, fyi: true });
  const real = { id: "d1", session: "ceo", prompt: "d1", queuedAt: now - HOUR, decision: true };
  const alone = foldFyis([fyi("a", "ceo", HOUR), fyi("b", "product-manager", HOUR)], { now });
  assert.deepEqual([alone.deliver.length, alone.held.map((h) => h.id), alone.expired.length], [0, ["a", "b"], 0]);
  const riding = foldFyis([real, fyi("a", "ceo", HOUR), fyi("b", "product-manager", HOUR)], { now });
  assert.deepEqual(riding.deliver.map((h) => h.id).toSorted(compareCodeUnits), ["a", "d1"], "ceo's FYI rides ceo's decision; product-manager's has no order to ride");
  assert.deepEqual(riding.held.map((h) => h.id), ["b"]);
  const stale = foldFyis([real, fyi("old", "ceo", FYI_STALE_MS), fyi("fresh", "ceo", FYI_STALE_MS - 1)], { now });
  assert.deepEqual(stale.expired.map((h) => h.id), ["old"], "the bound is inclusive at FYI_STALE_MS exactly, as HANDOFF_STALE_MS is");
  assert.deepEqual(stale.deliver.map((h) => h.id).toSorted(compareCodeUnits), ["d1", "fresh"], "an expired FYI does not ride even when a real order is going");
});

/**
 * The calls `retireRiddenFyis` makes for the FYIs that rode an order, given the seat it was re-routed to.
 *
 * @param ids the identifiers of the FYIs that rode the order, if any
 * @param recipient the seat the order was addressed to, or `undefined` when it was not re-routed
 */
const retired = (ids: string[] | undefined, recipient: string | undefined): string[][] => {
  const calls: string[][] = [];
  retireRiddenFyis(ids, recipient, { queuePath: "q", drop: (_path, dropping) => { calls.push([...dropping]); } });
  return calls;
};

test("#3562 ridingGateOrders: the FYI is added to the order for ITS seat only, and retired only when `deliver` records that order as sent", () => {
  const now = Date.now();
  const held = [{ id: "f1", session: "ceo", prompt: FYI_TEXT, queuedAt: now - HOUR }];
  const orders = [{ session: "ceo", causeKey: "ceo/k", prompt: GATE_TEXT }, { session: "orchestrator", causeKey: "orchestrator/k", prompt: "other" }];
  const { orders: carrying, rides } = ridingGateOrders(orders, held, now);
  assert.ok(carrying[0].prompt.startsWith(GATE_TEXT) && carrying[0].prompt.includes(FYI_TEXT), "the order's own text first, the FYI after it");
  assert.equal(carrying[1].prompt, "other", "another seat's order carries nothing");
  assert.deepEqual([...rides], [["ceo/k", ["f1"]]]);

  assert.deepEqual(retired(rides.get("ceo/k"), "worker-3"), [], "re-routed to ANOTHER seat: the addressed seat never received it, so it stays held");
  assert.deepEqual(retired(rides.get("ceo/k"), undefined), [["f1"]]);
  assert.deepEqual(retired(undefined, undefined), [], "an order that carried nothing retires nothing");
});

const answer = (result: object) => ({ stdout: JSON.stringify({ result }) });

/**
 * herdr with `ceo` idle and ready; every call's words are kept in `calls`, so a MULTI-LINE order stays one record. The tick's one `git` call succeeds and says nothing.
 * @param calls where each herdr call is kept
 */
const idleCeo = (calls: string[][]): StandIn => ({ file, args }) => {
  if (file === "git") return {};
  if (file !== "herdr") return undefined;
  calls.push(args);
  const line = args.join(" ");
  if (line.endsWith("workspace list")) return answer({ workspaces: [{ label: "ceo", agent_status: "idle" }] });
  return line.includes("agent get") ? answer({ agent: { agent_status: "idle", interactive_ready: true, state_change_seq: 1 } }) : {};
};

const entry = (id: string, ageMs: number, { decision, prompt = FYI_TEXT }: EntryOptions): Queued =>
  ({ id: `handoff/ceo/${id}`, session: "ceo", prompt, queuedAt: Date.now() - ageMs, decision, fyi: !decision });

async function tick({ queued, stdin = "" }: TickOptions) {
  const directory = temporaryDirectory("a11y-3562-tick-");
  return runTick(directory, { queued, stdin });
}

async function runTick(directory: string, { queued, stdin }: TickRunInput) {
  const ledger = join(directory, "wake-ledger");
  writeFileSync(handoffQueuePath(ledger), queued.map((h) => JSON.stringify(h)).join("\n") + (queued.length > 0 ? "\n" : ""));
  const calls: string[][] = [];
  const environment = { HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), [SETTLE_TEST_CLOCK_ENV]: "0" };
  const ran = await answeringPrograms(idleCeo(calls), () => inProcess(asProgram(WAKE_ENTRY, [`--ledger=${ledger}`], () => main(() => stdin)), environment));
  const typed = calls.filter((c) => c[2] === "agent" && c[3] === "prompt").map((c) => c.slice(5).join(" "));
  return { ran, typed, left: readHandoffs(handoffQueuePath(ledger)).map((h: HandoffId) => h.id) };
}

const gateOrder = JSON.stringify({ session: "ceo", cause: "pr-ready", causeKey: "ceo/pr-ready/1", prompt: GATE_TEXT });

test("#3562 (b) a tick over a held FYI and NOTHING ELSE delivers nothing and leaves the queue holding it", async () => {
  const { ran, typed, left } = await tick({ queued: [entry("0001", HOUR, { decision: false })] });
  assert.equal(ran.status, 0, ran.stderr);
  assert.deepEqual(typed, [], "no herdr prompt of any kind: not the order and not a /clear");
  assert.deepEqual(left, ["handoff/ceo/0001"], "the FYI is still in the queue after the tick");
});

test("#3562 (c) the SAME FYI rides the seat's next real order -- a gate cause -- and is retired by it", async () => {
  const { ran, typed, left } = await tick({ queued: [entry("0001", HOUR, { decision: false })], stdin: `${gateOrder}\n` });
  assert.equal(ran.status, 0, ran.stderr);
  const ordered = typed.filter((text) => text !== "/clear");
  assert.equal(ordered.length, 1, `one order was typed (got ${JSON.stringify(typed)})`);
  assert.ok(ordered[0].includes(GATE_TEXT) && ordered[0].includes(FYI_TEXT), "the gate's order and the FYI are in ONE delivery");
  assert.deepEqual(left, [], "delivered, so retired");
});

test("#3562 (c) the SAME FYI rides a declared decision handoff, in its batch, and both are retired", async () => {
  const { ran, typed, left } = await tick({ queued: [entry("0001", 2 * HOUR, { decision: false }), entry("0002", HOUR, { decision: true, prompt: "a ruling is needed on the freeze" })] });
  assert.equal(ran.status, 0, ran.stderr);
  const ordered = typed.filter((text) => text !== "/clear");
  assert.equal(ordered.length, 1);
  assert.ok(ordered[0].includes(FYI_TEXT) && ordered[0].includes("a ruling is needed on the freeze"));
  assert.deepEqual(left, []);
});

test("#3562 (d) the positive control at the tick: a queued DECISION alone wakes an idle seat", async () => {
  const { typed, left } = await tick({ queued: [entry("0002", HOUR, { decision: true, prompt: "a ruling is needed on the freeze" })] });
  assert.equal(typed.filter((text) => text !== "/clear").length, 1, "so the held-FYI tests above are not a tick that never delivers anything");
  assert.deepEqual(left, []);
});

test("#3562 (c) an FYI older than the bound is DROPPED with a line, never delivered -- on a quiet tick and when a real order goes", async () => {
  const old = entry("0003", FYI_STALE_MS + HOUR, { decision: false });
  const quiet = await tick({ queued: [old] });
  assert.deepEqual(quiet.typed, []);
  assert.deepEqual(quiet.left, [], "expired and retired");
  assert.match(quiet.ran.stderr, /DROPPED FYI handoff\/ceo\/0003 to ceo: queued 5\.0h ago/);

  const busy = await tick({ queued: [old, entry("0004", HOUR, { decision: false, prompt: "a fresh notice" })], stdin: `${gateOrder}\n` });
  const ordered = busy.typed.filter((text) => text !== "/clear");
  assert.equal(ordered.length, 1);
  assert.ok(ordered[0].includes("a fresh notice") && !ordered[0].includes(FYI_TEXT), "the fresh one rides; the stale one does not");
  assert.match(busy.ran.stderr, /DROPPED FYI handoff\/ceo\/0003/);
  assert.deepEqual(busy.left, []);
});
