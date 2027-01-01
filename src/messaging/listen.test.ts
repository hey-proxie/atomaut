// @ts-check

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { ASK_REF, fixtureGithub, KEY, press, ROW } from "./answers/answers-fixture.test.support.ts";
import { actionData } from "./inbound/button-data.ts";
import { deliveryLine, STATUS } from "./ledger/ledger.ts";
import type { AsyncEnding, DrainWait, FlagRun, ListenOverOptions } from "./listen.types.ts";
import { CHAIRMAN, checkMessage, core, createConverse, createFakeProvider, createInbound, createIntentHandler, createLedger, defaultLedgerPath, directoryWithoutProject, environment, EXIT, github, main, messageUpdate, nextDirectory, notReached, pressUpdate, readLedgerLines, recordingQueue, scratch, tellingWhenUndelivered, USAGE, verifyApproval } from "./listen/listen-fixture.test.support.ts";
import { listenerDependencies, wireListener } from "./listen/listen-program.ts";
import type { MessagingProvider } from "./providers/provider-contract.types.ts";

const UNIT = readFileSync(fileURLToPath(new URL("../../host/chairman-listen.service.in", import.meta.url)), "utf8");

/** A Telegram reply carrying `result`. */
const reply = (result: unknown) => Response.json({ ok: true, result });

/** A fetch that serves `updates` to the first getUpdates, stops the listener on the second, and records each sendMessage's text. */
function telegram(updates: unknown[]) {
  const controller = new AbortController();
  const said: string[] = [];
  let polls = 0;
  const nextPoll = () => {
    polls += 1;
    if (polls > 1) controller.abort();
    return polls === 1 ? updates : [];
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith("/getUpdates")) return reply(nextPoll());
    if (url.endsWith("/sendMessage")) said.push(JSON.parse(String(init?.body)).text);
    return reply(url.endsWith("/sendMessage") ? { message_id: 700 + said.length } : true);
  };
  return { fetch, signal: controller.signal, said };
}

describe("the default onForward, through main() (done-when 1 and 2, running)", () => {
  test("an accepted message reaches converse, and a press reaches answers (which says so to the chairman) and not converse", async () => {
    const { home, root } = installation();
    const toConverse: string[] = [];
    const wire = telegram([messageUpdate(10, "to ceo"), pressUpdate(11)]);
    const lines: string[] = [];
    const converse = async (accepted: Record<string, unknown>) => { toConverse.push(String(accepted.text)); };
    const code = await main({ root, home, env: environment, github, converse, fetch: wire.fetch, signal: wire.signal, sleep: async () => {}, err: (line) => { lines.push(line); } });
    assert.equal(code, EXIT.ok, lines.join("\n"));
    assert.deepEqual(toConverse, ["to ceo"]);
    assert.equal(wire.said.length, 1, "the press was answered: the message was conversation, and converse is a recorder here that says nothing");
    assert.match(wire.said[0], /not a request I can resolve/);
    assert.deepEqual(lines.filter((line) => /consumer/.test(line)), []);
  });

  test("a11ign/agent-org#513: --help and an unknown flag print and exit before the config is read, a lock is taken or Telegram is asked; a plain run reaches the fake", async () => {
    const { home, root } = installation();
    const requested: string[] = [];
    const run = async (argv: string[]) => {
      requested.length = 0;
      const out: string[] = [];
      const error: string[] = [];
      const controller = new AbortController();
      const fetch: typeof globalThis.fetch = async (input) => {
        requested.push(String(input));
        controller.abort();
        return Response.json({ ok: true, result: [] });
      };
      const code = await main({ argv, root, home, env: environment, github, fetch, signal: controller.signal, sleep: async () => {}, out: (line) => { out.push(line); }, err: (line) => { error.push(line); } });
      return { code, out, err: error, reached: requested.length };
    };

    const control = await run([]);
    assert.ok(control.reached > 0, `a plain run never reached the fake: ${control.err.join("\n")}`);

    for (const argv of [["--help"], ["-h"]]) assertHelpOnly(argv, await run(argv));
    for (const argv of [["--no-such-flag"], ["--root=/elsewhere"], ["stray"], ["--no-such-flag", "--help"]]) assertFlagRefused(argv, await run(argv));
  });

});

const throwingConverse = async () => { throw new Error("the declaration cannot be read: set ATOMAUT_HOST"); };

function assertHelpOnly(argv: string[], help: FlagRun) {
  assert.equal(help.reached, 0, `${argv.join(" ")} reached Telegram`);
  assert.deepEqual(help.out, [USAGE]);
  assert.deepEqual(help.err, []);
  assert.equal(help.code, EXIT.ok);
}

function assertFlagRefused(argv: string[], refused: FlagRun) {
  assert.equal(refused.reached, 0, `${argv.join(" ")} reached Telegram`);
  assert.deepEqual(refused.out, []);
  assert.match(refused.err.join("\n"), new RegExp(argv[0].replace(/^-+/, "").replace(/=.*/, "")));
  assert.match(refused.err.join("\n"), /usage: messaging:listen/);
  assert.equal(refused.code, EXIT.refused, `${argv.join(" ")} did not exit with the refused code`);
}

describe("the default onForward, through main() (done-when 1 and 2, running)", () => {
  test("a queue that will not load is told to the chairman through the running listener, and the next update is still handled", async () => {
    const { home, root } = installation();
    const wire = telegram([messageUpdate(20, "first"), pressUpdate(21)]);
    const lines: string[] = [];
    await main({ root, home, env: environment, github, converse: throwingConverse, fetch: wire.fetch, signal: wire.signal, sleep: async () => {}, err: (line) => { lines.push(line); } });
    assert.equal(wire.said[0], notReached());
    assert.match(wire.said[1], /not a request I can resolve/, "the press after the refused message was still handled");
    assert.ok(lines.some((line) => /forward failed: the queue could not be reached/.test(line)), lines.join("\n"));
  });
});

describe("the unit and the source", () => {
  test("the chairman-listen unit sets ATOMAUT_HOST to the project's host.json (done-when 3)", () => {
    const lines = UNIT.split("\n").filter((line) => line.startsWith("Environment=ATOMAUT_HOST="));
    assert.deepEqual(lines, ["Environment=ATOMAUT_HOST=@@checkout@@/.agent-org/host.json"]);
  });

  test("the entry point hands main the command line (a11ign/agent-org#513), so the flag test above is of the program that runs", async () => {
    const entry = new URL("listen.ts", import.meta.url);
    const nowhere = { HOME: directoryWithoutProject(), ATOMAUT_HOST: "" };
    const ran = await inProcess(asProgram(entry, ["--no-such-flag"], async () => { await import("./listen.ts"); }), nowhere);
    assert.equal(ran.status, EXIT.refused);
    assert.match(ran.stderr, /no-such-flag/);
  });
});

describe("a message that can no longer be answered has its keyboard taken off (a11ign/a11ign#3423 done-when 6)", () => {
  test("the program wires the liaison's order to the answers", async () => {
    const place = installation();
    const ledger = createLedger({ path: defaultLedgerPath(place.home, environment), now: Date.now });
    ledger.append(deliveryLine({ key: KEY, provider: "fake", status: STATUS.sent, providerMessageId: ASK_REF, kind: "request", stateHash: "h", text: `row ${ROW} needs you` }));
    const provider = createFakeProvider();
    provider.receive(press(31, { data: actionData("explain") }));
    const { queue } = await listenOver(provider, { place, github: fixtureGithub() });
    assert.deepEqual(queue.calls.map((call) => call.label), ["liaison"]);
    assert.match(String(queue.calls[0].text), /the chairman asked for more on a11ign\/a11ign#2885/);
    assert.match(provider.sent[0].text, /^Asked the liaison for more on/);
  });
});

/**
 * What the queue is told of a message heard in a project: the seat, and whether it is typed into while it works.
 * @param liveDelivery the project's setting
 */
async function deliveriesWith(liveDelivery: string[]): Promise<unknown[]> {
  const provider = createFakeProvider();
  provider.receive(messageUpdate(40, "what is ready"));
  const { queue } = await listenOver(provider, { place: installation(liveDelivery) });
  return queue.calls.map((call) => [call.label, call.live]);
}

/**
 * A project root and home with messaging on, and the two secret files `listen` reads.
 * @param liveDelivery the seats the project has typed into while they work
 */
function installation(liveDelivery: string[] = []) {
  const directory = nextDirectory();
  const home = join(scratch, `home-${directory}`);
  const root = join(scratch, `root-${directory}`);
  const secrets = join(home, ".config", "agent-org");
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  writeFileSync(join(secrets, "telegram-token"), "123456:fixture-token\n", { mode: 0o600 });
  writeFileSync(join(secrets, "chairman.json"), JSON.stringify(CHAIRMAN), { mode: 0o600 });
  const messaging = { provider: "telegram", tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/chairman.json", liveDelivery };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, messaging }));
  return { home, root };
}

/**
 * Runs the listener over `provider` until it has nothing more to say, with a queue that only records.
 * @param provider the provider the listener hears and sends through
 * @param given what the run is given besides
 * @param given.place the project root and home it runs in, a new installation when none is given
 */
async function listenOver(provider: MessagingProvider, { place = installation(), ...more }: ListenOverOptions = {}) {
  const queue = drainedQueue();
  const lines: string[] = [];
  const given = { env: environment, github, ...place, ...more, provider, conversePorts: queue.conversePorts, err: (line: string) => { lines.push(line); } };
  const code = await main(given);
  return { code, lines, queue, ledger: readLedgerLines(defaultLedgerPath(place.home, environment)) };
}

/** A queue that keeps what it was given, and each wait it was asked to start with whether that wait had ended already. */
function drainedQueue() {
  const queue = recordingQueue();
  const waits: DrainWait[] = [];
  const drainWhenFree = (_recipient: string, _path: string, until?: AbortSignal) => { waits.push({ until, endedAtStart: until?.aborted }); };
  return { calls: queue.calls, waits, conversePorts: { queue: { ...queue.port, drainWhenFree }, queuePath: "/nowhere/queue.jsonl", agents: () => [{ label: "liaison", status: "idle" }] } };
}

/**
 * A wait the queue started while the listener polled has ended once the listener has.
 * @param ending how the polling ends
 * @param code the listener's exit code for it
 */
async function assertWaitEnded(ending: AsyncEnding, code: number): Promise<void> {
  const fake = createFakeProvider();
  fake.receive(messageUpdate(41, "what is ready"));
  const listen: MessagingProvider["listen"] = async (options) => { await fake.listen(options); await ending(); };
  const ran = await listenOver({ ...fake, listen });
  assert.equal(ran.code, code, ran.lines.join("\n"));
  assert.deepEqual(ran.queue.waits.map((wait) => [wait.endedAtStart, wait.until?.aborted]), [[false, true]]);
}

describe("HEY-69: what the listener wires", () => {
  test("converse gets the project's `liveDelivery`, and the listener's default seat port is `interrupt:session` for the liaison", async () => {
    assert.deepEqual(await deliveriesWith(["liaison"]), [["liaison", true]]);
    assert.deepEqual(await deliveriesWith([]), [["liaison", false]]);
    await inProcess(() => {
      const { outcome, error } = listenerDependencies({}).interruptSeat();
      assert.equal(outcome, "failed", "no herdr is in reach here; a seat other than the liaison is refused before herdr is looked for");
      assert.match(String(error), /herdr/);
    }, { PATH: "", ATOMAUT_HOST: "/nowhere/host.json" });
  });

  test("the drain's waits are ended when the listener ends, however the polling ended", async () => {
    await assertWaitEnded(async () => {}, EXIT.ok);
    await assertWaitEnded(async () => { throw new Error("the wire broke"); }, EXIT.failed);
  });
});

describe("HEY-68: messaging contract 1.2 in the running listener", () => {
  test("HEY-68: intents reach onIntent and never the queue", async () => {
    const { ledger, inbound } = core();
    const provider = createFakeProvider({ interruptible: true });
    const queue = recordingQueue();
    const forwarded: unknown[] = [];
    for (const kind of ["stop", "wake", "sleep"] as const) provider.receiveIntent(kind);
    const offsets = { read: () => undefined, write: () => {} };
    let seatInterrupts = 0;
    const onIntent = createIntentHandler({ provider, ledger, log: () => {}, interruptSeat: () => { seatInterrupts += 1; return { outcome: "interrupted" }; } });
    await provider.listen({ inbound, offsets, chairman: CHAIRMAN, sleep: async () => {}, onForward: (accepted) => { forwarded.push(accepted); }, onIntent });
    assert.deepEqual(ledger.read().map((line) => [line.direction, line.kind, line.intent]), [["in", "intent", "stop"], ["in", "intent", "wake"], ["in", "intent", "sleep"]]);
    assert.equal(provider.interrupts, 1);
    assert.equal(seatInterrupts, 1);
    assert.deepEqual([queue.calls, forwarded, provider.sent], [[], [], []]);
  });

  test("an inbound event from the provider's identity is queued for the liaison, saying nobody verified who spoke", async () => {
    const { ledger } = core();
    const provider = createFakeProvider({ identity: { from: "room" } });
    const inbound = createInbound({ ledger, chairman: CHAIRMAN, identity: provider.identity });
    const queue = recordingQueue();
    const conversation = createConverse({ chairman: CHAIRMAN, ledger, send: (message) => provider.send(message), queue: queue.port, queuePath: "/nowhere/queue.jsonl", agents: () => [{ label: "liaison", status: "idle" }] });
    provider.receiveEvent({ id: 1, from: "room", kind: "message", text: "what is ready" });
    const offsets = { read: () => undefined, write: () => {} };
    await provider.listen({ inbound, offsets, chairman: CHAIRMAN, sleep: async () => {}, onForward: async (accepted) => { await conversation.forward(accepted); } });
    assert.equal(queue.calls.length, 1);
    assert.equal(queue.calls[0].sender, "chairman via room");
    const queued = String(queue.calls[0].text);
    assert.match(queued, /NOT verified/);
    assert.match(queued, /^Message: event-1 \(event 1\)$/m);
    assert.doesNotMatch(queued, /Telegram/);
    assert.equal(provider.sent[0].replyTo, "event-1");

    const lines = ledger.read();
    for (const text of ["what is ready", null]) {
      const refused = checkMessage(lines, { ref: "event-1", text });
      assert.match(refused.ok ? "accepted" : refused.why, /nobody verified who spoke/);
    }
    assert.equal(verifyApproval(lines, { ref: "event-1", words: "what is ready" }).ok, false, "it approves nothing in the chairman's queue");
    const asked = checkMessage(lines, { ref: "event-1", text: null, unverified: "accept" });
    assert.equal(asked.ok && asked.from, "room", "and ceo can still be asked about it");
    assert.equal(checkMessage(lines, { ref: "1", text: null }).ok, false, "no Telegram ref names it");
  });

  test("an identity's message the queue could not take is ledgered under its own ref, as unverified", async () => {
    const { ledger } = core();
    const inbound = createInbound({ ledger, chairman: CHAIRMAN, identity: { from: "room" } });
    const action = inbound.accept({ id: 2, from: "room", kind: "message", text: "what is ready" });
    assert.ok(action.action === "forward");
    const told: unknown[] = [];
    const forward = tellingWhenUndelivered({ ledger, send: async (message) => { told.push(message.replyTo); return { messageRef: "n-1" }; }, converse: () => { throw new Error("no queue"); } });
    await assert.rejects(forward(action.accepted), /could not be reached/);
    const line = ledger.read().at(-1);
    assert.deepEqual([line?.messageRef, line?.from, told], ["event-2", "room", ["event-2"]]);
  });

  test("the listener hands its provider the intent handler, checks events against its identity, and sends a spoken one the spoken form", async () => {
    const provider = createFakeProvider({ identity: { from: "room" }, interruptible: true, capabilities: { spoken: true } });
    provider.receiveIntent("stop");
    for (const from of ["room", "stranger"]) provider.receiveEvent({ id: 1, from, kind: "message", text: `${from} asks` });
    let seatInterrupts = 0;
    const { queue, ledger } = await listenOver(provider, { interruptSeat: () => { seatInterrupts += 1; return { outcome: "interrupted" }; } });
    assert.deepEqual([provider.interrupts, seatInterrupts, ledger.filter((line) => line.kind === "intent").map((line) => line.intent)], [1, 1, ["stop"]]);
    assert.deepEqual(queue.calls.map((call) => call.sender), ["chairman via room"], "an event from anybody else is not taken");

    const config = { enabled: true, provider: "fake", tokenFile: null, chairmanFile: null, announcementsFile: null, summary: null, milestones: null, liveDelivery: [], plugin: {} } as const;
    const wired = await wireListener({ config, paired: null }, listenerDependencies({ provider, home: installation().home, env: environment, github }));
    await wired.send({ text: "It is ready. https://example.test/1\nas of 10:00Z" });
    assert.equal(provider.sent.at(-1)?.text, "It is ready.");
  });
});
