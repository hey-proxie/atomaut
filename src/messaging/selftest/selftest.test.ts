// @ts-check
import assert from "node:assert/strict";
import type { SpawnSyncReturns } from "node:child_process";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { ACKNOWLEDGEMENT, FALLBACK_RECIPIENT, PASSED_SEAT_ABSENT, RECIPIENT } from "../converse.ts";
import type { QueuePort } from "../converse.types.ts";
import { readLedgerLines } from "../ledger/ledger.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import { defaultLedgerPath } from "../ledger/state.ts";
import { judge, judgeWaiting, TAKEN_WITHIN_MS } from "./judge.ts";
import { measure } from "./measure-program.ts";
import { attributed, DEEP, entries, EXIT, fillQueue, freshHome, handoffId, IDLE, NOT_QUEUED_PREFIX, START, take, WORKING } from "./selftest.test.support.ts";
import { main } from "./selftest.ts";
import type { FakePortOptions, QueueLoad, SeatLabel, TypedLine } from "./selftest.types.ts";
import { selftestLedgerPath } from "./selftest-ledger.ts";
import { createRecorder, sendSelftest } from "./send.ts";


/** A fresh harness built with `options`, the self-test sent through it, and the verdict once the seat has had its wait. */
export async function judgeHarness(options?: Parameters<typeof harness>[0]) {
  const rig = harness(options);
  return judgeWaiting(await sendSelftest(rig.deps), { now: rig.now, sleep: rig.sleep });
}

export function harness({ roster = WORKING, port = fakePort(), recorder = createRecorder(), prefill = {} }: { roster?: { label: string; status: string; }[]; port?: ReturnType<typeof fakePort>; recorder?: ReturnType<typeof createRecorder>; prefill?: Record<string, number>; } = {}) {
  const home = freshHome("home");
  const queuePath = join(home, "queue");
  mkdirSync(home, { recursive: true });
  for (const [session, count] of Object.entries(prefill)) fillQueue(queuePath, count, session);
  port.useQueue(queuePath);
  const clock = { at: START };
  const now = () => clock.at;
  const sleep = async (ms: number) =>{ clock.at += ms; };
  const dependencies = { home, env: {}, now, queue: port.port, queuePath, agents: () => roster, recorder };
  return { home, queuePath, clock, now, sleep, deps: dependencies, port, recorder, ledgerLines: () => readLedgerLines(selftestLedgerPath(home, {})) };
}

/**
 * The fake queue port: `promptOrQueue` reduced to its branches (an idle seat is typed into, a seat that is not on the roster or whose inbox is full is refused, anything else is queued). It writes the same entry shape and prints the same refusal as `prompt-session.ts`, because the real port cannot be driven to a full inbox without filling a real one.
 * `lies` makes it print QUEUED and write nothing, which is the "queue says it held the message and holds nothing" case.
 *
 * @param [options]
 * @param options.lies `lies` makes it print QUEUED and write nothing, which is the "queue says it held the message and holds nothing" case.
 */
export function fakePort({ lies = false }: FakePortOptions = {}) {
  const typed: TypedLine[] = [];
  const port = (({
    EXIT, NOT_QUEUED_PREFIX, run: () => "", STANCE: { DECISION: "decision", FYI: "fyi", UNDECLARED: "undeclared", ORDER: "order" }, attributed, handoffId,
    readHandoffs: (path: string) => entries(path),
    promptOrQueue({ label, text, path, agents, sender }: Parameters<QueuePort["promptOrQueue"]>[0]) {
      const seat = agents?.find((agent: SeatLabel) => agent.label === label);
      if (seat && ["idle", "done"].includes(seat.status)) {
        typed.push({ label, text: attributed(text, sender) });
        return EXIT.OK;
      }
      if (!seat) {
        process.stderr.write(`${NOT_QUEUED_PREFIX}no session named "${label}". Fix the name and run it again.\n`);
        return EXIT.REFUSED;
      }
      const waiting = entries(path).filter((entry) => entry.session === label).length;
      if (waiting >= DEEP) {
        process.stderr.write(`${NOT_QUEUED_PREFIX}"${label}" already has ${waiting} order(s) waiting.\n`);
        return EXIT.REFUSED;
      }
      if (!lies) {
        const prompt = attributed(text, sender);
        appendFileSync(path, `${JSON.stringify({ id: handoffId(label, prompt), session: label, prompt, queuedAt: START })}\n`);
      }
      process.stderr.write("QUEUED\n");
      return EXIT.QUEUED;
    },
  }));
  return { port, typed, useQueue: (path: string) => { port.defaultQueuePath = () => path; } };
}

describe("done-when 1: a green path is read, from the ledger file", () => {
  test("a busy liaison: queued, the entry is taken, the acknowledgement came back -> pass, and the line holds the verdict, the ack and the handoff", async () => {
    const rig = harness();
    const reading = await sendSelftest(rig.deps);
    const handoff = reading.line?.handoff;
    assert.match(String(handoff), /^handoff\/liaison\//);
    const verdict = await judgeWaiting(reading, { now: rig.now, sleep: async (ms) => { rig.clock.at += ms; take(rig.queuePath, handoff); } });
    assert.equal(verdict.result, "pass", JSON.stringify(verdict.stages));
    assert.deepEqual(verdict.stages.map((stage) => [stage.name, stage.ok]), [["listen", true], ["queue", true], ["seat", true], ["back", true]]);
    const [inbound, converse] = rig.ledgerLines();
    assert.equal(inbound.direction, "in");
    assert.equal(converse.origin, "converse");
    assert.equal(converse.verdict, "queued");
    assert.equal(converse.taker, RECIPIENT);
    assert.equal(converse.handoff, handoff);
    assert.equal(converse.ackRef, "selftest-1");
    assert.deepEqual(rig.recorder.sent.map((message) => message.text), [ACKNOWLEDGEMENT]);
  });

  test("an idle liaison is typed into at once: nothing to wait for, pass", async () => {
    const rig = harness({ roster: IDLE });
    const verdict = await judgeWaiting(await sendSelftest(rig.deps), { now: rig.now, sleep: rig.sleep });
    assert.equal(verdict.result, "pass");
    assert.equal(verdict.waitedMs, 0);
  });

  test("the order the seat reads says it is synthetic and asks for no action and nothing sent to the chat", async () => {
    const rig = harness({ roster: IDLE });
    await sendSelftest(rig.deps);
    const [order] = rig.port.typed;
    assert.equal(order.label, RECIPIENT);
    assert.match(order.text, /SYNTHETIC SELF-TEST \d+, NOT THE CHAIRMAN/);
    assert.match(order.text, /Take no action, send nothing to the chat/);
  });

  test("two runs are two updates and two orders: the update id is the ledger's next, so a replay is not mistaken for the first", async () => {
    const rig = harness({ roster: IDLE });
    await sendSelftest(rig.deps);
    const second = await sendSelftest(rig.deps);
    assert.equal(second.updateId, 2);
    assert.equal(second.line?.verdict, "delivered");
    assert.equal(rig.port.typed.length, 2);
  });
});

describe("done-when 2: each stage's failure is named, and the absent seat is the positive control", () => {
  test("POSITIVE CONTROL, the failure of 19:44Z: the liaison is absent -> degraded, naming ceo, never green and never red", async () => {
    const rig = harness({ roster: [{ label: "ceo", status: "working" }] });
    const reading = await sendSelftest(rig.deps);
    const verdict = await judgeWaiting(reading, { now: rig.now, sleep: async (ms) => { rig.clock.at += ms; take(rig.queuePath, reading.line?.handoff); } });
    assert.equal(verdict.result, "degraded");
    assert.match(verdict.detail, /ceo did \(/);
    assert.match(verdict.detail, /no session named "liaison"/);
    assert.equal(reading.line?.taker, FALLBACK_RECIPIENT);
    assert.ok(rig.recorder.sent.some((message) => message.text === PASSED_SEAT_ABSENT), "the chairman's would-be explanation was recorded, not sent");
  });

  test("the absent seat with ceo absent too is RED at queue: the message would have been lost", async () => {
    const verdict = await judgeHarness({ roster: [] });
    assert.equal(verdict.result, "red");
    assert.equal(verdict.stage, "queue");
    assert.match(verdict.detail, /neither liaison's queue nor ceo's took it/);
  });

  test("a full inbox: both inboxes full is RED at queue, and the full liaison inbox alone is only degraded", async () => {
    const red = await judgeHarness({ prefill: { liaison: DEEP, ceo: DEEP } });
    assert.equal(red.result, "red");
    assert.equal(red.stage, "queue");
    assert.match(red.detail, /already has 10 order/);
    const one = harness({ prefill: { liaison: DEEP } });
    const reading = await sendSelftest(one.deps);
    const verdict = await judgeWaiting(reading, { now: one.now, sleep: async (ms) => { one.clock.at += ms; take(one.queuePath, reading.line?.handoff); } });
    assert.equal(verdict.result, "degraded");
  });

  test("an acknowledgement that never came back is RED at back, with the provider's own error as the reason", async () => {
    const recorder = { sent: [], send: async () => { throw new Error("the recorder refuses"); } };
    const rig = harness({ roster: IDLE, recorder: (recorder) });
    const reading = await sendSelftest(rig.deps);
    assert.match(String(reading.thrown), /acknowledgement could not be sent/);
    const verdict = await judgeWaiting(reading, { now: rig.now, sleep: rig.sleep });
    assert.equal(verdict.result, "red");
    assert.equal(verdict.stage, "back");
    assert.match(verdict.detail, /the recorder refuses/);
  });

  test("a queue that says it held the message and holds nothing is RED at queue", async () => {
    const verdict = await judgeHarness({ port: fakePort({ lies: true }) });
    assert.equal(verdict.result, "red");
    assert.equal(verdict.stage, "queue");
    assert.match(verdict.detail, /its entry is not in the queue file/);
  });

  test("an entry nobody takes within the bound is RED at seat, and the wait was the bound and no longer", async () => {
    const verdict = await judgeHarness();
    assert.equal(verdict.result, "red");
    assert.equal(verdict.stage, "seat");
    assert.match(verdict.detail, /was still in liaison's queue after 600 s/);
    assert.ok(verdict.waitedMs >= TAKEN_WITHIN_MS && verdict.waitedMs < TAKEN_WITHIN_MS + 10_000);
  });

  test("an update the inbound core does not forward is RED at listen, and the later stages are not blamed", () => {
    const reading = ({ handled: { action: "ignore", reason: "wrong-user" }, thrown: null, line: null, recorded: [] });
    const verdict = judge(reading, null);
    assert.equal(verdict.result, "red");
    assert.equal(verdict.stage, "listen");
    assert.match(verdict.detail, /answered "ignore" \(wrong-user\)/);
  });
});

const tripwire = () => {
  const calls: string[] = ([]);
  const trap = async (message: unknown) => { calls.push(JSON.stringify(message)); throw new Error("a real provider was sent to"); };
  return { calls, deps: { provider: { send: trap, id: "telegram" }, send: trap, fetch: trap, telegram: { send: trap } } };
};

describe("done-when 3: it never reaches the chat, and its line is not a message", () => {

  test("a provider handed in under any name is never sent through: the run still passes and the recorder holds the acknowledgement", async () => {
    const rig = harness({ roster: IDLE });
    const trap = tripwire();
    const reading = await sendSelftest({ ...rig.deps, ...trap.deps });
    assert.deepEqual(trap.calls, []);
    assert.deepEqual(rig.recorder.sent.map((message) => message.text), [ACKNOWLEDGEMENT]);
    assert.equal(reading.line?.ackRef, "selftest-1");
  });

  test("the command's main refuses the same way: no send leaves the recorder", async () => {
    const trap = tripwire();
    const rig = harness({ roster: IDLE });
    await main([], { home: rig.home, env: {}, now: rig.now, queue: rig.port.port, agents: () => IDLE, out: () => {}, ...trap.deps });
    assert.deepEqual(trap.calls, []);
  });

  test("the source imports no provider and never calls fetch (the positive control is that it DOES import the converse module it drives)", () => {
    const modules = ["selftest.ts", "send.ts", "judge.ts", "format-reading.ts"];
    const source = modules.map((file) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8")).join("\n").split("\n").filter((line) => !/^\s*(\/\/|\/?\*)/.test(line)).join("\n");
    assert.match(source, /from "\.\.\/converse\.ts"/);
    assert.doesNotMatch(source, /providers\/|\bfetch\s*\(|telegram/i);
  });

  test("the synthetic line is absent from measure.ts's count for a window containing it, and would not be if it had landed in the chairman's ledger", async () => {
    const rig = harness({ roster: IDLE });
    const chairmanPath = defaultLedgerPath(rig.home, {});
    mkdirSync(dirname(chairmanPath), { recursive: true });
    const real = [
      { direction: "in", updateId: 500, verdict: "forward", kind: "message", ts: new Date(START).toISOString() },
      { direction: "in", origin: "converse", updateId: 500, messageRef: "77", verdict: "queued", ackRef: "9", ackAt: new Date(START + 1000).toISOString(), ts: new Date(START + 2000).toISOString() },
    ];
    writeFileSync(chairmanPath, real.map((line) => `${JSON.stringify(line)}\n`).join(""));
    await sendSelftest(rig.deps);
    const window = { since: START - 60_000, until: START + 60_000 };
    const counted = (lines: LedgerLine[]) => { const report = measure(lines, window); return report.empty ? 0 : report.messages.length; };
    assert.notEqual(selftestLedgerPath(rig.home, {}), chairmanPath);
    assert.equal(counted(readLedgerLines(chairmanPath)), 1, "only the chairman's own message is counted");
    assert.equal(counted(rig.ledgerLines()), 1, "POSITIVE CONTROL: the synthetic line IS countable, so its absence above is the file it is in and not a blind measure");
    assert.deepEqual(readLedgerLines(chairmanPath), real, "the chairman's ledger was not written to");
  });
});

const run = async (options: Parameters<typeof harness>[0]) => {
  const rig = harness(options);
  const out: string[] = ([]);
  const code = await main([], { home: rig.home, env: {}, now: rig.now, sleep: rig.sleep, queue: rig.port.port, agents: () => (options?.roster ?? WORKING), out: (text) => { out.push(text); }, err: (text) => { out.push(text); } });
  return { code, out };
};

describe("the command", () => {
  test("prints the four stages, the ledger path and the line, and exits 0 / 3 / 1 for pass / degraded / red", async () => {
    const pass = await run({ roster: IDLE });
    assert.equal(pass.code, 0);
    assert.match(pass.out[0], /^messaging:selftest PASS/);
    assert.deepEqual(pass.out.slice(1, 5).map((text) => text.trim().split(/\s+/, 1)[0]), ["listen", "queue", "seat", "back"]);
    assert.ok(pass.out.some((text) => text.startsWith("ledger: ")) && pass.out.some((text) => text.startsWith("line: {")));
    const degraded = await run({ roster: [{ label: "ceo", status: "idle" }] });
    assert.equal(degraded.code, 3);
    const red = await run({ roster: [] });
    assert.equal(red.code, 1);
  });

  test("a flag it does not read is refused and nothing is sent", async () => {
    const rig = harness({ roster: IDLE });
    const send = (flag: string) => main([flag], { home: rig.home, env: {}, now: rig.now, queue: rig.port.port, agents: () => IDLE, err: () => {} });
    assert.deepEqual([await send("--send-to-chat"), await send("--tick")], [2, 2]);
    assert.deepEqual(rig.port.typed, []);
  });
});

/** Reads the project's declaration at import, so it loads only where `ATOMAUT_HOST` finds one. */
let queue: QueueLoad;

try {
  queue = { module: await import("../../sessions/prompt-session-program.ts") };
} catch (error) {
  queue = { reason: String((error as Error).message).split("\n", 1)[0] };
}

/** Where the queue does not load, the case below that needs its queue skips with the refusal as the reason. */
const skipUnlessLoaded = "reason" in queue ? `the queue cannot load here: ${queue.reason}` : false;

/** Node exits 13 when a top-level await closes an import cycle on a module still waiting. */
const UNSETTLED_TOP_LEVEL_AWAIT = 13;

/** The command is run as a process here; the cases above inject a queue, so they skip `realQueue()` and its `import()`. */
const ENTRY = fileURLToPath(new URL("../../commands/messaging/selftest/selftest-cli.ts", import.meta.url));

/** Runs the command with `flags` in a home of its own, with no seat to ask. */
function runEntry(...flags: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [ENTRY, ...flags], { env: { ...process.env, HOME: freshHome("entry-home"), PATH: folderWithNoSeats(), ATOMAUT_HOST: hostFileWithoutStateDirectory() }, encoding: "utf8", timeout: 60_000 });
}

/** A folder whose only program is a `herdr` that lists no seats: the command run with it as its `PATH` reaches no live session, and no queue takes its order. */
function folderWithNoSeats(): string {
  const folder = freshHome("programs");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "herdr"), `#!/bin/sh\necho '{"result":{"workspaces":[]}}'\n`, { mode: 0o755 });
  return folder;
}

describe("the entry run as a process", () => {

  test("a run through the real queue port ends with a verdict: no import cycle leaves the command waiting on itself, which Node ends with 13", { skip: skipUnlessLoaded }, () => {
    const child = runEntry();
    assert.notEqual(child.status, UNSETTLED_TOP_LEVEL_AWAIT, child.stderr);
    assert.equal(child.status, 1, child.stderr);
    assert.match(child.stdout, /^messaging:selftest RED at the queue stage: neither liaison's queue nor ceo's took it/);
  });

  test("the entry sets the exit code: a flag it refuses exits 2", () => {
    const child = runEntry("--send-to-chat");
    assert.equal(child.status, 2, child.stderr);
    assert.match(child.stderr, /^messaging:selftest: /);
  });
});
