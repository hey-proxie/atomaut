// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the queue port, the roster and the ledger are injected, so no call here reaches the GitHub account lookup, which is only in the import graph
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { buttonOrderText, converseFor, createConverse, provenanceText, spokenProvenanceText } from "../converse.ts";
import { createFakeProvider } from "../providers/fake-provider.ts";
import { createInbound } from "../inbound.ts";
import { createLedger } from "../ledger/ledger.ts";
import { listenerDependencies, wireListener } from "../listen-program.ts";
import { ACKNOWLEDGED_LINE, SPOKEN_PERSONA } from "./spoken.ts";
import type { TextMessage } from "./spoken.types.ts";
import type { OrderOptions } from "./spoken-persona.types.ts";


const CHAIRMAN = Object.freeze({ userId: 4242, chatId: 4242 });
const WORDS = "what is ready";
const LISTENER_SOURCE = readFileSync(fileURLToPath(new URL("../listen-program.ts", import.meta.url)), "utf8");
const scratch = mkdtempSync(join(tmpdir(), "spoken-persona-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const ledgerOf = () => createLedger({ path: join(scratch, `${randomUUID()}.jsonl`), now: () => 0 });

/** What a voice room says, and the order the liaison reads for it from a converse made with `options`. */
async function orderFor(options: OrderOptions = {}): Promise<string> {
  const ledger = ledgerOf();
  const inbound = createInbound({ ledger, chairman: CHAIRMAN, identity: { from: "room" } });
  const queue = recordingQueue();
  const converse = createConverse({ chairman: CHAIRMAN, ledger, send: async () => ({ messageRef: "n-1" }), queue: queue.port, queuePath: "/nowhere/queue.jsonl", agents: () => [{ label: "liaison", status: "idle" }], now: () => 0, ...options });
  const action = inbound.accept({ id: 1, from: "room", kind: "message", text: WORDS });
  assert.ok(action.action === "forward");
  await converse.forward(action.accepted);
  assert.equal(queue.orders.length, 1);
  return queue.orders[0];
}

async function orderThroughConverseFor(capabilities: OrderOptions): Promise<string> {
  const ledger = ledgerOf();
  const inbound = createInbound({ ledger, chairman: CHAIRMAN, identity: { from: "room" } });
  const queue = recordingQueue();
  const converse = converseFor(capabilities, { chairman: CHAIRMAN, ledger, send: async () => ({ messageRef: "n-1" }), queue: queue.port, queuePath: "/nowhere/queue.jsonl", agents: () => [{ label: "liaison", status: "idle" }], now: () => 0 });
  const action = inbound.accept({ id: 1, from: "room", kind: "message", text: WORDS });
  assert.ok(action.action === "forward");
  await converse.forward(action.accepted);
  return queue.orders[0];
}

async function orderThroughListener(capabilities: OrderOptions): Promise<string> {
  const queue = recordingQueue();
  const config = { enabled: true, provider: "fake", tokenFile: null, chairmanFile: null, announcementsFile: null, summary: null, milestones: null, liveDelivery: [], plugin: {} } as const;
  const dependencies = listenerDependencies({
    home: mkdtempSync(join(scratch, "home-")), now: () => 0, err: () => {}, github: { readRow: async () => null, comment: async () => {}, removeLabel: async () => {}, addLabel: async () => {} } as never, readers: {} as never,
    provider: createFakeProvider({ capabilities, identity: { from: "room" } }) as never,
    conversePorts: { queue: queue.port as never, queuePath: "/nowhere/queue.jsonl", agents: () => [{ label: "liaison", status: "idle" }] },
  });
  const { inbound, conversation } = await wireListener({ config, paired: CHAIRMAN }, dependencies);
  const action = inbound.accept({ id: 1, from: "room", kind: "message", text: WORDS });
  assert.ok(action.action === "forward");
  await conversation.forward(action.accepted);
  return queue.orders[0];
}

/** The orders a converse hands the queue, from a recording port that takes each one at once. */
function recordingQueue() {
  const orders: string[] = [];
  return {
    orders,
    port: {
      EXIT: { OK: 0, REFUSED: 1, QUEUED: 2 }, STANCE: { DECISION: "decision", FYI: "fyi", UNDECLARED: "undeclared", ORDER: "order" } as never, attributed: (text: string) => text,
      handoffId: () => "handoff/liaison/recorded", readHandoffs: () => [{ id: "handoff/liaison/recorded", session: "liaison", prompt: "" }],
      run: () => "", NOT_QUEUED_PREFIX: "NOT PROMPTED, AND NOT QUEUED: ",
      promptOrQueue(order: TextMessage) { orders.push(order.text); return 0; },
    },
  };
}

describe("HEY-73: a spoken message's order tells the liaison to answer for the ear", () => {
  test("with `spoken`, the order holds every line of the addendum, between the origin lines and `Received:`, and the words stay last", async () => {
    const order = await orderFor({ spoken: true });
    const lines = order.split("\n");
    const first = lines.indexOf(SPOKEN_PERSONA[0]);
    assert.ok(first > 0, "the addendum comes after the origin lines");
    assert.deepEqual(lines.slice(first, first + SPOKEN_PERSONA.length), [...SPOKEN_PERSONA]);
    assert.match(lines[first - 1], /^Message: event-1 \(event 1\)$/);
    assert.match(lines[first + SPOKEN_PERSONA.length], /^Received: /);
    assert.equal(lines.at(-1), WORDS);
  });

  test("the addendum asks for short answers, a list one item at a time, and no tables, paths or time stamps", () => {
    const text = SPOKEN_PERSONA.join("\n");
    for (const asked of [/will be heard, not read/, /one to three sentences/, /One thing at a time: .* give the first item and say there are more, then wait/, /No tables/, /no paths/, /No time stamps/]) assert.match(text, asked);
  });

  test("a spoken order asks for a one-line reply saying what will be checked before any read, so the person is not left in silence", async () => {
    const order = await orderFor({ spoken: true });
    assert.match(order, /Before you read or check anything, send a one-line reply saying what you are about to check/);
    assert.match(order, /then the answer as a second reply/);
    assert.match(order, /Send that first line in the background \(run_in_background\) and start the work at once/);
  });

  test("without `spoken`, the order holds none of the lines and is what `provenanceText` wrote before", async () => {
    const order = await orderFor();
    for (const line of SPOKEN_PERSONA) assert.equal(order.includes(line), false, line);
    const inbound = createInbound({ ledger: ledgerOf(), chairman: CHAIRMAN, identity: { from: "room" } });
    const action = inbound.accept({ id: 1, from: "room", kind: "message", text: WORDS });
    assert.ok(action.action === "forward");
    assert.equal(order, provenanceText(action.accepted, 0));
    assert.equal(spokenProvenanceText(action.accepted, 0).replace(SPOKEN_PERSONA.join("\n") + "\n", ""), order);
    assert.equal(await orderFor({ spoken: false }), order);
  });

  test("a button's order carries none of the lines, even from a converse with `spoken`", async () => {
    const queue = recordingQueue();
    const ledger = ledgerOf();
    const converse = createConverse({ chairman: CHAIRMAN, ledger, send: async () => ({ messageRef: "n-1" }), queue: queue.port, queuePath: "/nowhere/queue.jsonl", agents: () => [{ label: "liaison", status: "idle" }], now: () => 0, spoken: true });
    await converse.orderLiaison({ text: "Explain this", messageRef: "7" });
    assert.deepEqual(queue.orders, [buttonOrderText({ text: "Explain this", messageRef: "7" }, 0)]);
    assert.equal(queue.orders[0].includes(SPOKEN_PERSONA[0]), false);
  });
});

describe("HEY-73: the listener says which messages are spoken", () => {
  test("it builds converse from the provider's own capabilities, through `converseFor`, and sends in the spoken form", () => {
    assert.match(LISTENER_SOURCE, /converseFor\(provider\.capabilities, \{/);
    assert.match(LISTENER_SOURCE, /const send = speaking\(provider\.capabilities, /);
  });

  test("the fake provider declares `spoken` only when asked to, as the listener reads it", () => {
    assert.equal(createFakeProvider({ capabilities: { spoken: true } }).capabilities.spoken === true, true);
    assert.equal(createFakeProvider().capabilities.spoken === true, false);
  });
});

describe("a provider that acknowledges each spoken message aloud", () => {
  test("its orders swap the holding-line rule for being told the person already heard an acknowledgement; without it, the holding-line rule stays", () => {
    const accepted = { kind: "message", updateId: 1, userId: 1, chatId: 1, from: null, text: WORDS };
    const acknowledged = spokenProvenanceText(accepted, 0, { note: null, acknowledges: true });
    const plain = spokenProvenanceText(accepted, 0);
    assert.ok(acknowledged.includes(ACKNOWLEDGED_LINE));
    assert.equal(acknowledged.includes(SPOKEN_PERSONA.at(-1) as string), false);
    assert.ok(plain.includes(SPOKEN_PERSONA.at(-1) as string));
    assert.equal(plain.includes(ACKNOWLEDGED_LINE), false);
  });

  test("the acknowledged addendum asks for the answer only, with no second acknowledgement and no line announcing the work, and for progress in the background only past a minute", () => {
    const acknowledged = spokenProvenanceText({ kind: "message", updateId: 1, userId: 1, chatId: 1, from: null, text: WORDS }, 0, { note: null, acknowledges: true });
    assert.match(acknowledged, /do not acknowledge it or announce the work again/);
    assert.match(acknowledged, /Send the answer, once, when you have it\./);
    assert.match(acknowledged, /Only if the work runs past a minute, send one short line in the background \(run_in_background\)/);
    assert.doesNotMatch(acknowledged, /first send a one-line reply naming what you are doing/, "the front already named the work");
  });

  test("createConverse with `acknowledges` sends the liaison that order", async () => {
    const acknowledged = await orderFor({ spoken: true, acknowledges: true });
    assert.ok(acknowledged.includes(ACKNOWLEDGED_LINE));
    const spoken = await orderFor({ spoken: true });
    assert.equal(spoken.includes(ACKNOWLEDGED_LINE), false);
  });
});

describe("converseFor: the listener's converse, from the provider's capabilities", () => {
  test("a spoken provider that acknowledges aloud gets the acknowledged addendum; one that does not keeps the holding-line rule; a written one gets neither", async () => {
    const acknowledged = await orderThroughConverseFor({ spoken: true, acknowledges: true });
    const spoken = await orderThroughConverseFor({ spoken: true });
    const written = await orderThroughConverseFor({});
    assert.ok(acknowledged.includes(ACKNOWLEDGED_LINE));
    assert.equal(acknowledged.includes(SPOKEN_PERSONA.at(-1) as string), false);
    assert.ok(spoken.includes(SPOKEN_PERSONA.at(-1) as string));
    assert.equal(spoken.includes(ACKNOWLEDGED_LINE), false);
    assert.equal(written.includes(SPOKEN_PERSONA[0]), false);
  });
});

describe("the listener wires converse from its provider's own capabilities", () => {
  test("a provider that acknowledges aloud gets the acknowledged addendum, and one that does not keeps the holding-line rule", async () => {
    const acknowledged = await orderThroughListener({ spoken: true, acknowledges: true });
    const spoken = await orderThroughListener({ spoken: true });
    assert.ok(acknowledged.includes(ACKNOWLEDGED_LINE));
    assert.equal(acknowledged.includes(SPOKEN_PERSONA.at(-1) as string), false);
    assert.ok(spoken.includes(SPOKEN_PERSONA.at(-1) as string));
    assert.equal(spoken.includes(ACKNOWLEDGED_LINE), false);
  });
});
