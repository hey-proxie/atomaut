// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the token is a fixture string, the chat ids are made up, and no process is started
/**
 * Nothing here reaches the network, `gh`, `herdr` or `git`. An ask names a row or declares why it has none, so without `rowLess` the core refuses it before the destination is in question.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { forgetActivation, substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakeRow } from "./plugins/fakes/code-host-rows.ts";
import { createFakeProvider } from "./messaging/providers/fake-provider.ts";
import { createLedger } from "./messaging/ledger/ledger.ts";
import { AUDIENCE } from "./messaging/providers/provider-contract.ts";
import { temporaryDirectoryForFile } from "./lib/temporary-fixture.ts";
import { confidenceReading } from "./decisions/provider-confidence-program.ts";
import {
  CONFIDENCE_CONFIG, LOW_CONFIDENCE_LINE, POST_KIND, TRACKER_EPIC, postConfidenceReading, questionsOverTheLine, renderConfidencePost,
} from "./decision-confidence-post-program.ts";
import type { Answer, ChatOptions, Delivery, MessengerDelivery, PostResult, TrackerDelivery } from "./decision-confidence-post.types.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-10-10T08:00:00Z");
/** A day's marker is that day's: a comment with yesterday's marker does not count as today's. */
const DAYS_MARKER = "<!-- decision-confidence-post: 2026-10-10 -->";

afterEach(() => forgetActivation());

const scratch = temporaryDirectoryForFile("decision-confidence-post-");
const ledgerCount = { next: 0 };
const ledgerPath = () => join(scratch, `ledger-${(ledgerCount.next += 1)}.jsonl`);

const given = (confidence: number): Answer => ({ value: "yes", confidence, fellBack: false });
const underFloor = (confidence: number): Answer => ({ value: "no", confidence, fellBack: true, asked: "yes", reason: `yes at ${confidence}, under the floor 0.7` });
const refused = (): Answer => ({ value: "no", fellBack: true, reason: "the API answered HTTP 422" });
const decision = (answers: Record<string, Answer>) =>
  ({ use: "model-routing", id: "row-1", fields: ["title"], questions: Object.keys(answers), answers, via: "jev", fellBack: false, at: NOW - HOUR });
const readingOf = (lines: unknown[]) => confidenceReading(lines, { now: NOW, windowMs: DAY });
/**
 * `asked` decisions of one question, `held` of them under the floor.
 * @param question the question the decisions are for
 * @param asked how many decisions were asked
 * @param held how many of them were under the floor
 */
const askedOf = (question: string, asked: number, held: number): unknown[] =>
  Array.from({ length: asked }, (_, index) => decision({ [question]: index < held ? underFloor(0.5) : given(0.9) }));
const SOME_READING = readingOf([...askedOf("score", 20, 7), ...askedOf("subsystems", 10, 1), decision({ covered: refused() })]);
const EMPTY = readingOf([]);

/**
 * The in-memory provider with a channel of its own (two destinations) or only the chairman's chat (one); `requests` is what it was sent.
 * @param options the provider's destinations
 * @param options.channel whether the provider has the announcements channel as well as the chairman's chat
 */
function chats({ channel }: ChatOptions) {
  const provider = createFakeProvider({ capabilities: { destinations: channel ? 2 : 1 } });
  return { provider, requests: provider.sent };
}

const messenger = (provider: any, config?: MessengerDelivery["config"]): MessengerDelivery =>
  ({ via: "messenger", provider, ledger: createLedger({ path: ledgerPath(), now: () => NOW }), config });

const run = (): string => { throw new Error("the fake code host runs nothing"); };

/**
 * The fake code host in place with the epic as a row of its world (A11-160, step 9: the day's comment is the code host's, and a test reads the epic's comments). `marked` puts the day's marker comment on it
 * already. The delivery's `run` is the runner the live tool hands the code host; the fake acts on its world and never calls it.
 */
function trackerWorld({ marked = false } = {}) {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  const epic = fakeRow(host.rowsWorld, TRACKER_EPIC, { title: "the provider epic" });
  if (marked) epic.comments.push({ id: 6100000001, body: `${DAYS_MARKER}\nthe reading of earlier today`, createdAt: new Date(NOW).toISOString() });
  host.rowsWorld.rows.set(TRACKER_EPIC, epic);
  return { delivery: { via: "tracker", repo: host.rowsWorld.repo, run } as TrackerDelivery, epic, world: host.rowsWorld };
}

const post = (delivery: Delivery, { reading = SOME_READING, providerDeclared = true, now = NOW } = {}): Promise<PostResult> =>
  postConfidenceReading({ reading, providerDeclared, delivery, now });
function posted(result: PostResult) {
  assert.ok(result.posted, `not posted: ${JSON.stringify(result)}`);
  return result;
}
/**
 * THE DESTINATION ASSERTION the control turns: the one message went to the channel and not to the chairman's chat.
 * @param requests the messages the provider was sent
 */
function assertWentToTheChannel(requests: Record<string, any>[]): void {
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.destination, AUDIENCE.announcement, "the reading was not sent to the announcements channel");
}

test("with the channel configured, the reading goes to the channel and returns its message id", async () => {
  const { provider, requests } = chats({ channel: true });
  const result = posted(await post(messenger(provider)));
  assertWentToTheChannel(requests);
  assert.equal(result.destination, "channel");
  assert.equal(result.ref, "fake-1");
  assert.equal(requests[0]?.text, result.text);
});

test("with only the chairman chat configured, the announcement audience sends it there", async () => {
  const { provider, requests } = chats({ channel: false });
  const result = posted(await post(messenger(provider)));
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.destination, AUDIENCE.ask);
  assert.equal(result.destination, "chairman-chat");
});

test("with no messaging configured, it is one comment on the epic, carrying the day's marker", async () => {
  const { delivery, epic } = trackerWorld();
  const result = posted(await post(delivery));
  assert.equal(result.destination, "tracker-comment");
  assert.equal(epic.comments.length, 1, "one comment, on the epic");
  assert.equal(result.ref, String(epic.comments[0]!.id), "the reference is the posted comment's id");
  const body = epic.comments[0]!.body;
  assert.ok(body.startsWith(`${DAYS_MARKER}\n`), body);
  assert.ok(body.endsWith(result.text), "the comment is the same text the channel would have been sent");
});

test("CONTROL: the destination assertion fails when the kind is declared ask", async () => {
  const declaredAsk = { kinds: { [POST_KIND]: { audience: AUDIENCE.ask, rowLess: "a daily reading belongs to no one row" } } };
  const wired = chats({ channel: true });
  const { requests } = wired;
  const provider = { ...wired.provider, capabilities: { ...wired.provider.capabilities, edit: false, pin: false } };
  const result = posted(await post(messenger(provider, declaredAsk)));
  assert.throws(() => assertWentToTheChannel(requests), /not sent to the announcements channel/);
  assert.equal(requests[0]?.destination, AUDIENCE.ask, "declared ask, it lands in the chairman's chat even with the channel configured");
  assert.equal(result.destination, "chairman-chat");
  assert.equal(CONFIDENCE_CONFIG.kinds[POST_KIND].audience, AUDIENCE.announcement);
});

test("one post per day through the messenger: a second run the same day sends nothing, the next day sends again", async () => {
  const { provider, requests } = chats({ channel: true });
  const delivery = messenger(provider);
  posted(await post(delivery));
  const again = await post(delivery, { now: NOW + HOUR });
  assert.deepEqual(again, { posted: false, why: "already-posted" });
  assert.equal(requests.length, 1);
  posted(await post(delivery, { now: NOW + DAY }));
  assert.equal(requests.length, 2);
});

test("one post per day on the epic: a day whose marker comment is there posts nothing", async () => {
  const present = trackerWorld({ marked: true });
  assert.deepEqual(await post(present.delivery), { posted: false, why: "already-posted" });
  assert.equal(present.epic.comments.length, 1, "the ask is made and no comment is");
  const absent = trackerWorld();
  posted(await post(absent.delivery));
  assert.equal(absent.epic.comments.length, 1);
  const yesterday = trackerWorld();
  yesterday.epic.comments.push({ id: 6100000002, body: "<!-- decision-confidence-post: 2026-10-09 -->\nyesterday", createdAt: new Date(NOW - DAY).toISOString() });
  posted(await post(yesterday.delivery));
  assert.equal(yesterday.epic.comments.length, 2);
});

test("a quiet day is still one message, saying so", async () => {
  const { provider, requests } = chats({ channel: true });
  const result = posted(await post(messenger(provider), { reading: EMPTY }));
  assert.equal(requests.length, 1);
  assert.match(result.text, /no provider decisions in the window/);
});

test("no provider declared posts nothing: no message, no ledger line, no comment, and the delivery is never asked", async () => {
  const { provider, requests } = chats({ channel: true });
  const viaMessenger = messenger(provider);
  assert.deepEqual(await post(viaMessenger, { providerDeclared: false }), { posted: false, why: "no-provider" });
  assert.equal(requests.length, 0);
  assert.deepEqual(viaMessenger.ledger.read(), []);
  const tracker = trackerWorld();
  assert.deepEqual(await post(tracker.delivery, { providerDeclared: false }), { posted: false, why: "no-provider" });
  assert.deepEqual(tracker.epic.comments, []);
  assert.deepEqual(tracker.world.calls, []);
});

test("the text asks the chairman nothing: no question mark, even from a question named with one", async () => {
  const reading = readingOf([decision({ "is it routed?": given(0.9) }), decision({ score: underFloor(0.4) })]);
  const text = renderConfidencePost(reading);
  assert.ok(!text.includes("?"), text);
  assert.ok(reading.rows.some((row) => row.question.includes("?")));
  assert.match(text, /is it routed/);
  const { provider, requests } = chats({ channel: true });
  await post(messenger(provider), { reading });
  assert.ok(!String(requests[0]?.text).includes("?"));
  assert.equal(requests[0]?.actions, undefined, "an announcement carries no button");
});

test("per use and question: the decisions asked, the share under the floor, the mean and the median", () => {
  const reading = readingOf([decision({ score: given(0.9) }), decision({ score: underFloor(0.5) }), decision({ score: given(0.7) }), decision({ score: refused() })]);
  const text = renderConfidencePost(reading);
  assert.match(text, /model-routing\/score: 4 asked, 25% under floor 0\.7, mean 0\.70, median 0\.70, 1 other fallback/);
  assert.match(text, /4 decisions asked in the window\./);
});

test("the names over #4750's line are the ones past 30% of at least 20, and the edges are on both sides", () => {
  const over = (...parts: unknown[][]) => questionsOverTheLine(readingOf(parts.flat()));
  assert.deepEqual(LOW_CONFIDENCE_LINE, { minDecisions: 20, share: 0.3 });
  assert.deepEqual(over(askedOf("a", 20, 7)), ["model-routing/a"], "20 at 35%: over");
  assert.deepEqual(over(askedOf("a", 20, 6)), [], "20 at exactly 30%: not over");
  assert.deepEqual(over(askedOf("a", 19, 19)), [], "19 at 100%: too few decisions to say");
  assert.match(renderConfidencePost(SOME_READING), /Over the line \(more than 30% under the floor on at least 20 asked\): model-routing\/score\./);
  assert.match(renderConfidencePost(EMPTY), /Told, not asked/);
  const fiveUnderFloor = readingOf(askedOf("a", 5, 5));
  assert.match(renderConfidencePost(fiveUnderFloor), /No question is over the line/);
});

test("a send the provider could not make is not a post, and says what happened", async () => {
  const fake = createFakeProvider();
  fake.failNext(new Error("the provider is down"));
  const result = await post(messenger(fake));
  assert.deepEqual(result, { posted: false, why: "not-sent", detail: "failed" });
  assert.equal(fake.sent.length, 0);
});

test("lines the reading could not read are said in the post and are not dropped", () => {
  const answered = JSON.stringify(decision({ score: given(0.9) }));
  const reading = readingOf(["not json", answered]);
  const text = renderConfidencePost(reading);
  assert.match(text, /1 log line could not be read and is not in this reading\./);
});
