// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: clearBeforeOrder -- every consumer here is injected (a recording `converse`, a recording queue port, a recording `answers`); the real queue is never reached, so nothing here clears or prompts a session
// @ts-check

import assert from "node:assert/strict";
import type { Answered } from "./answers.types.ts";
import type { AnswerStub, FlagRun, Read } from "./listen.types.ts";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { CHAIRMAN, checkMessage, core, createConverse, createFakeProvider, createIntentHandler, createInbound, github, mint, messageUpdate, notReached, pressUpdate, recordingQueue, REQUEST_MESSAGE, scratch, TICKET_ONLY_CHECKOUT, verifyApproval, clearKeyboardOf, createForwarder, EXIT, main, tellingWhenUndelivered, USAGE, verifyingReaders, requiredReaders, nextDirectory, directoryWithoutProject, environment } from "./listen/listen-fixture.test.support.ts";

const SOURCE = readFileSync(fileURLToPath(new URL("./listen-program.ts", import.meta.url)), "utf8");
const UNIT = readFileSync(fileURLToPath(new URL("../../host/chairman-listen.service.in", import.meta.url)), "utf8");

/**
 * @param consumers the recorders the forwarder routes to
 * @param provider the fake provider the forwarder's replies go to
 */
const forwarderOver = (consumers: ReturnType<typeof recorders>, provider: ReturnType<typeof createFakeProvider>) => createForwarder({
  answers: consumers.answers, converse: consumers.converse, send: (message) => provider.send(message), log: () => {},
});

/**
 * Recorders for the two consumers. `answers` takes a press and a reply to REQUEST_MESSAGE, as the real one does, and calls the rest not an answer.
 * The `answers` recorder is a deliberately partial `Answered`, with only the fields the forwarder reads.
 */
function recorders() {
  const toConverse: Record<string, unknown>[] = [];
  const toAnswers: Record<string, unknown>[] = [];
  const answers = {
    answer: async (accepted: Record<string, unknown>): Promise<Answered> => {
      toAnswers.push(accepted);
      const isTakes = accepted.kind === "button" || accepted.replyToMessageId === REQUEST_MESSAGE;
      return isTakes ? { action: "reply", reason: "answered", request: null, text: "Recorded on a11ign/a11ign#2885: ceo has it.", chatId: CHAIRMAN.chatId, callbackQueryId: null, clearKeyboard: null } : { action: "not-an-answer" };
    },
  };
  const converse = async (accepted: Record<string, unknown>) => { toConverse.push(accepted); };
  return { toConverse, toAnswers, answers, converse };
}

/**
 * What a read gives: its value, or the error it threw.
 * @param read the read to make
 */
async function outcomeOf(read: Read): Promise<unknown> {
  try {
    return await read();
  } catch (error: unknown) {
    return error;
  }
}

describe("routing (done-when 1)", () => {
  test("a message that is not an answer reaches converse with the minted value", async () => {
    const { inbound } = core();
    const consumers = recorders();
    const provider = createFakeProvider();
    const accepted = mint(inbound, messageUpdate(1, "how is the queue today?"));
    await forwarderOver(consumers, provider)(accepted);
    assert.deepEqual(consumers.toConverse, [accepted], "converse did not get the very value the core minted");
    assert.deepEqual(provider.sent, [], "converse speaks for itself; the listener says nothing");
  });

  test("a button press reaches answers with the minted value, converse is not called, and what answers says is sent to the chairman", async () => {
    const { inbound } = core();
    const consumers = recorders();
    const provider = createFakeProvider();
    const accepted = mint(inbound, pressUpdate(2));
    await forwarderOver(consumers, provider)(accepted);
    assert.deepEqual(consumers.toAnswers, [accepted]);
    assert.deepEqual(consumers.toConverse, []);
    assert.deepEqual(provider.sent.map((message) => message.text), ["Recorded on a11ign/a11ign#2885: ceo has it."]);
  });

  test("a reply to a request reaches answers and NEVER converse (routing by kind alone would send it to conversation)", async () => {
    const { inbound } = core();
    const consumers = recorders();
    const provider = createFakeProvider();
    const accepted = mint(inbound, messageUpdate(3, "hold it until Monday", REQUEST_MESSAGE));
    await forwarderOver(consumers, provider)(accepted);
    assert.deepEqual(consumers.toAnswers, [accepted]);
    assert.deepEqual(consumers.toConverse, [], "an answer the chairman gave was also queued for ceo as conversation");
    assert.equal(provider.sent.length, 1);
  });
});

/** A project root and home with messaging on, and the two secret files `listen` reads. */
function installation() {
  const directory = nextDirectory();
  const home = join(scratch, `home-${directory}`);
  const root = join(scratch, `root-${directory}`);
  const secrets = join(home, ".config", "agent-org");
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  writeFileSync(join(secrets, "telegram-token"), "123456:fixture-token\n", { mode: 0o600 });
  writeFileSync(join(secrets, "chairman.json"), JSON.stringify(CHAIRMAN), { mode: 0o600 });
  const messaging = { provider: "telegram", tokenFile: "~/.config/agent-org/telegram-token", chairmanFile: "~/.config/agent-org/chairman.json" };
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, messaging }));
  return { home, root };
}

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

  test("the default onForward no longer says nothing consumes the update (done-when 4)", () => {
    assert.ok(!/has no consumer yet/.test(SOURCE), "listen.ts went back to dropping accepted updates with a log line");
    assert.match(SOURCE, /onForward \?\? createForwarder\(/, "the default onForward is no longer the forwarder, so this test would pass on a listener that forwards nothing");
    assert.match(SOURCE, /converse: tellingWhenUndelivered\(/, "the converse path is no longer wrapped, so a queue that will not load is dropped again");
  });

  test("the entry point hands main the command line (a11ign/agent-org#513), so the flag test above is of the program that runs", () => {
    const entry = readFileSync(new URL("./listen.ts", import.meta.url), "utf8");
    assert.match(entry, /await main\(\{ argv: process\.argv\.slice\(2\) \}\)/, "the entry calls main without its argv: --help would run the poller again");
  });
});

/** An answers port whose every answer is the same reply, with the keyboard `clear` names taken off. */
const replying = (clear: string | null): AnswerStub => ({ answer: async () => ({ action: "reply", reason: "already-answered", request: null, text: "That was already answered.", chatId: CHAIRMAN.chatId, callbackQueryId: null, clearKeyboard: clear }) });

describe("a message that can no longer be answered has its keyboard taken off (a11ign/a11ign#3423 done-when 6)", () => {

  test("the keyboard comes off BEFORE the reply goes, and the control: with nothing to clear no call is made", async () => {
    const { inbound } = core();
    const order: unknown[] = [];
    const forward = createForwarder({
      answers: replying(String(REQUEST_MESSAGE)), converse: async () => {}, log: () => {},
      send: async ({ text }) => { order.push(`send ${text}`); }, clearKeyboard: async (ref) => { order.push(`clear ${ref}`); },
    });
    await forward(mint(inbound, pressUpdate(60)));
    assert.deepEqual(order, [`clear ${REQUEST_MESSAGE}`, "send That was already answered."]);

    const quiet: unknown[] = [];
    const none = createForwarder({ answers: replying(null), converse: async () => {}, log: () => {}, send: async () => {}, clearKeyboard: async (ref) => { quiet.push(ref); } });
    await none(mint(inbound, pressUpdate(61)));
    assert.deepEqual(quiet, []);
  });

  test("a keyboard that cannot be taken off is logged, and the reply still goes", async () => {
    const { inbound } = core();
    const logged: string[] = ([]);
    const sent: unknown[] = [];
    const forward = createForwarder({
      answers: replying("501"), converse: async () => {}, log: (line) => { logged.push(line); },
      send: async ({ text }) => { sent.push(text); }, clearKeyboard: async () => { throw new Error("message to edit not found"); },
    });
    await forward(mint(inbound, pressUpdate(62)));
    assert.deepEqual(sent, ["That was already answered."]);
    assert.match(logged.join("\n"), /could not take the keyboard off message 501: message to edit not found/);
  });

  test("the program takes a keyboard off through the provider's own clearKeyboard (messaging contract 1.1), and a provider without one has no keyboard to clear", async () => {
    const cleared: string[] = [];
    await clearKeyboardOf({ clearKeyboard: async (ref: string) => { cleared.push(ref); } })("501");
    assert.deepEqual(cleared, ["501"], "the positive control: the provider that offers it was asked");
    await assert.doesNotReject(() => clearKeyboardOf({})("501"));
    await assert.rejects(() => clearKeyboardOf({ clearKeyboard: async () => { throw new Error("message to edit not found"); } })("501"), /message to edit not found/, "its failure reaches the forwarder, which logs it and still replies");
  });

  test("the program wires the liaison's order to the answers", () => {
    assert.match(SOURCE, /orders: \{ liaison: \(order\) => conversation\.orderLiaison\(order\) \}/);
  });
});

/** A project checkout with a tracker and the fleet-watch files the walk-through reads. */
function projectWithFleet() {
  const root = join(scratch, `walk-root-${nextDirectory()}`);
  mkdirSync(join(root, ".agent-org"), { recursive: true });
  mkdirSync(join(root, "runs"), { recursive: true });
  writeFileSync(join(root, ".agent-org", "project.json"), JSON.stringify({ schema: 1, tracker: [{ repo: "a11ign/a11ign" }] }));
  const at = Date.now() - 1_000;
  writeFileSync(join(root, "runs", "fleet-watch-state.json"), "{}");
  writeFileSync(join(root, "runs", "fleet-captures-state.json"), JSON.stringify({ since: 1, workers: { "worker-a": { captures: 0, seenAt: at, lastRoseAt: null, rises: [] } } }));
  return root;
}

describe("(#3646) the walk-through's readers are handed the fleet-watch files and the gate record", () => {
  test("{{fleet.workers-up}} is read from the project's runs/, and the gate is not 'named no record': its path is the host's", async () => {
    const lines: unknown[] = [];
    const readers = requiredReaders(await verifyingReaders({ root: projectWithFleet(), now: Date.now, err: (line) => { lines.push(line); } }));
    const fleet = await readers.fleet();
    assert.deepEqual(fleet.up, ["worker-a"]);
    const gate = await outcomeOf(() => readers.gate());
    assert.doesNotMatch(String(gate), /named no work-tick completion record/);
    assert.deepEqual(lines, []);
  });

  test("CONTROL: the program passes what `hostFiles` named, and not nothing (the readers above would refuse if it did not)", () => {
    assert.match(SOURCE, /createWatchReaders\(trackerRepository\(root\), \{ now, files: await hostFiles\(/);
  });

  test("a ticket-only host has no walk-through readers and says nothing about them: it has no project.json to name a tracker, and no rows to walk", async () => {
    const lines: string[] = [];
    assert.equal(await verifyingReaders({ root: TICKET_ONLY_CHECKOUT, now: Date.now, err: (line) => { lines.push(line); } }), undefined);
    assert.deepEqual(lines, [], "no line at every start blaming a missing .agent-org/project.json");
  });

  test("CONTROL: a project checkout with no project.json still says on the journal that walk-throughs are off", async () => {
    const root = directoryWithoutProject();
    const lines: string[] = [];
    assert.equal(await verifyingReaders({ root, now: Date.now, err: (line) => { lines.push(line); } }), undefined);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^messaging:listen: walk-throughs are off, so a procedure brief is refused: .*ENOENT/);
  });
});

describe("HEY-69: what the listener wires", () => {
  test("converse gets the project's `liveDelivery`, and the listener's default seat port is `interrupt:session` for the liaison", () => {
    assert.match(SOURCE, /converseFor\(provider\.capabilities, \{[^}]*live: config\.liveDelivery, until: ending\.signal[,} ]/);
    assert.match(SOURCE, /interruptSeat: \(\) => interruptSession\(\{ label: RECIPIENT \}\)/);
  });

  test("the drain's waits are ended when the listener ends, however the polling ended", () => {
    assert.match(SOURCE, /keepStop\(endingWaits\(ending, startNoticeRetries\(/);
    assert.match(SOURCE, /ending\.abort\(\);\s*return stop\(\);/);
    assert.match(SOURCE, /until: ending\.signal/);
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

  test("the listener hands its provider the intent handler, checks events against its identity, and sends a spoken one the spoken form", () => {
    assert.match(SOURCE, /onIntent: createIntentHandler\(\{ provider, ledger, log: err, interruptSeat: dependencies\.interruptSeat \}\)/);
    assert.match(SOURCE, /createInbound\(\{ ledger, chairman, identity: provider\.identity \}\)/);
    assert.match(SOURCE, /const send = speaking\(provider\.capabilities, /);
  });
});
