// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the queue is a file in a temporary directory; the command's entry is called in this process
/** HEY-15: a run without the board key reads what a ticket's card shows, `atomaut ticket:card <KEY>`, so an After-merge check about a card can be verified. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { cardOf, main, runCommand } from "./card-command.ts";
import type { Card, ReviewedHead, InstanceFiles } from "./card-command.types.ts";
import { openQueueFiles } from "./queue-store/files.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { listEntry } from "./queue-view/queue-view.ts";
import type { Entry, PublishRun, Queue } from "./queue/queue-entries-and-outcomes.ts";
import { statusWordOf } from "../../ui/src/run-detail/run-detail-model.ts";
import { noteOf } from "../../ui/src/runs/runs-model.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";

const NOW = 1_000_000;
const CARD = new URL("../commands/ticket-mode/card-cli.ts", import.meta.url);
const HEAD = "abcdef1234567890";
const AT = "abcdef12";

const urlOf = (key: string): string => `https://github.com/hey-proxie/atomaut/pull/${key.split("-", 2)[1]}`;
const ticketOf = (key: string) => ({ key, title: `title of ${key}`, url: `https://linear.app/x/issue/${key}`, branch: key.toLowerCase() });

/** A finished `reviewed` run of `key` with one open pull request, read at {@link HEAD} as `head` says. */
const reviewed = (key: string, head: ReviewedHead): Entry => ({
  ticket: ticketOf(key), phase: "finished", queuedAt: 1, startedAt: 2, finishedAt: 3, repos: [],
  outcome: { kind: "reviewed", prs: [{ repo: "hey-proxie/atomaut", url: urlOf(key) }], reason: "the round ended" },
  pullHeads: { [urlOf(key)]: { head: HEAD, approved: head.review === "approved", red: [], pending: [], ...head } },
}) as unknown as Entry;

const UNREVIEWED = reviewed("HEY-1", { review: "none" });
const CHANGES_REQUESTED = reviewed("HEY-2", { review: "changes-requested" });
const APPROVED = reviewed("HEY-3", { review: "approved" });
const RED = reviewed("HEY-4", { review: "approved", red: ["suite"] });
/** A queued run that waits for a ticket that blocks it: its card's wait line is not about a pull request. */
const BLOCKED = { ticket: ticketOf("HEY-5"), phase: "queued", queuedAt: 1, repos: [], blockers: [{ key: "HEY-99", status: "In Progress", state: "started" }] } as unknown as Entry;

/** An approved, green run the board has put to a person, since nothing merges it (A11-291). */
const NOT_MERGING = { ...reviewed("HEY-6", { review: "approved" }), mergeNote: "approved for an hour, and nothing merges it" } as Entry;
/** An approved, green run the merge queue removed (A11-264). */
const REMOVED = { ...reviewed("HEY-7", { review: "approved" }), queueHeads: { [urlOf("HEY-7")]: { note: "removed from the merge queue: merge_conflict" } } } as unknown as Entry;
/** A running run whose agent waits on a person at a dialog (A11-174). */
const ASKING = { ticket: ticketOf("HEY-8"), phase: "running", queuedAt: 1, startedAt: 2, repos: [], waiting: true, prompt: "Allow this command?" } as unknown as Entry;
/** `entry` as a run that ended `ready-pr`: its worker opened the pull request and its review round has not ended (HEY-105). */
const readyPr = (entry: Entry): Entry => ({ ...entry, outcome: { kind: "ready-pr", prs: [{ repo: "hey-proxie/atomaut", url: urlOf(entry.ticket.key) }], reason: "opened" } }) as unknown as Entry;
const READY_PR = readyPr(reviewed("HEY-9", { review: "none" }));
const READY_PR_CHANGES = readyPr(reviewed("HEY-10", { review: "changes-requested" }));
const READY_PR_RED = readyPr(reviewed("HEY-11", { review: "approved", red: ["gate"] }));
/** A `ready-pr` run the watch has not read: no head was recorded for its pull request. */
const READY_PR_UNREAD = { ...readyPr(reviewed("HEY-12", { review: "none" })), pullHeads: undefined } as unknown as Entry;
/** A draft the worker opened, which waits for its Approve and not for a review. */
const DRAFT = { ...readyPr(reviewed("HEY-13", { review: "none" })), outcome: { kind: "draft-pr", prs: [{ repo: "hey-proxie/atomaut", url: urlOf("HEY-13") }], reason: "opened" } } as unknown as Entry;
/** A `ready-pr` run on the critical path HEY-14 -> HEY-15, which a queued run waits on. */
const ON_PATH = readyPr(reviewed("HEY-14", { review: "none" }));
const AFTER_PATH = { ticket: ticketOf("HEY-15"), phase: "queued", queuedAt: 1, repos: [], blockers: [{ key: "HEY-14", status: "In Progress", state: "started" }] } as unknown as Entry;

const queueOf = (entries: Entry[], publish?: PublishRun): Queue => ({ entries, max: 3, paused: false, ...(publish === undefined ? {} : { publish }) });
const QUEUE = queueOf([UNREVIEWED, CHANGES_REQUESTED, APPROVED, RED, BLOCKED, NOT_MERGING, REMOVED, ASKING, READY_PR, READY_PR_CHANGES, READY_PR_RED, READY_PR_UNREAD, DRAFT, ON_PATH, AFTER_PATH]);
const PUBLISHING = queueOf([APPROVED], { phase: "running", keys: ["HEY-3"], prs: [], queuedAt: 1 } as unknown as PublishRun);

test("HEY-15: an unreviewed pull request reads Awaiting review, with the wait line naming the head it has no review at", () => {
  assert.deepEqual(cardOf(QUEUE, "HEY-1", NOW), { key: "HEY-1", status: "awaiting-review", label: "Awaiting review", line: `review: none yet at ${AT}` });
});

test("HEY-15: a pull request with changes requested does not read Ready to merge, and says changes requested at the head", () => {
  assert.deepEqual(cardOf(QUEUE, "HEY-2", NOW), { key: "HEY-2", status: "awaiting-review", label: "Awaiting review", line: `changes requested at ${AT}` });
});

test("HEY-15: an approved green pull request reads Ready to merge, with no wait line", () => {
  assert.deepEqual(cardOf(QUEUE, "HEY-3", NOW), { key: "HEY-3", status: "ready-to-merge", label: "Ready to merge", line: null });
});

test("HEY-15: a red required check does not read Ready to merge, and the wait line names it", () => {
  assert.deepEqual(cardOf(QUEUE, "HEY-4", NOW), { key: "HEY-4", status: "awaiting-review", label: "Awaiting review", line: "checks red: suite" });
});

test("HEY-15: a queued run held by a ticket reads Blocked, with the wait line its card shows", () => {
  assert.deepEqual(cardOf(QUEUE, "HEY-5", NOW), { key: "HEY-5", status: "blocked", label: "Blocked", line: "Waits on HEY-99 (In Progress) · Waits for HEY-99: no repository is planned for this ticket, so it cannot stack" });
});

test("HEY-15: an approved run nothing merges reads Needs you with the board's note, which the page is now sent too", () => {
  assert.deepEqual(cardOf(QUEUE, "HEY-6", NOW), { key: "HEY-6", status: "needs-you", label: "Needs you", line: "approved for an hour, and nothing merges it" });
});

test("HEY-15: the line holds what else the card says a run waits on: a removal from the merge queue, and a dialog only a person can answer", () => {
  assert.equal(cardOf(QUEUE, "HEY-7", NOW)?.line, "removed from the merge queue: merge_conflict");
  assert.equal(cardOf(QUEUE, "HEY-8", NOW)?.line, "Off the escalation list: Waiting on a person: Allow this command?");
});

test("HEY-105: a `ready-pr` run with no review at its head reads Awaiting review, and names the review it waits on", () => {
  assert.deepEqual(cardOf(QUEUE, "HEY-9", NOW), { key: "HEY-9", status: "awaiting-review", label: "Awaiting review", line: `review: none yet at ${AT}` });
});

test("HEY-105: a `ready-pr` run with changes requested, a red required check, or a pull request not read yet says which", () => {
  assert.equal(cardOf(QUEUE, "HEY-10", NOW)?.line, `changes requested at ${AT}`);
  assert.deepEqual(cardOf(QUEUE, "HEY-11", NOW), { key: "HEY-11", status: "awaiting-review", label: "Awaiting review", line: "checks red: gate" });
  assert.deepEqual(cardOf(QUEUE, "HEY-12", NOW), { key: "HEY-12", status: "awaiting-review", label: "Awaiting review", line: "not read yet" });
});

test("HEY-105: a draft waiting for its Approve is not told it has no review", () => {
  assert.deepEqual(cardOf(QUEUE, "HEY-13", NOW), { key: "HEY-13", status: "awaiting-review", label: "Awaiting review", line: null });
});

test("HEY-105: the wait comes before the critical path, and both are said", () => {
  assert.equal(cardOf(QUEUE, "HEY-14", NOW)?.line, `review: none yet at ${AT} · On the critical path: HEY-14 → HEY-15`);
});

test("HEY-15: a run a publish run is posting reads Publishing, as the page shows it, and not Ready to merge", () => {
  assert.deepEqual(cardOf(PUBLISHING, "HEY-3", NOW), { key: "HEY-3", status: "publishing", label: "Publishing", line: null });
});

test("HEY-15: the answer is the board's own: the status word and the line are the ones the page's own model draws from the queue it is sent", () => {
  for (const queue of [QUEUE, PUBLISHING]) assertEveryCardIsThePages(queue);
});

/** Each run of `queue` has the card the page draws for it, from the list the board sends the page. */
function assertEveryCardIsThePages(queue: Queue): void {
  const sent = queue.entries.map((entry) => listEntry(entry));
  const page = { entries: sent, pulls: {}, publish: queue.publish } as unknown as Parameters<typeof noteOf>[1]["queue"];
  for (const entry of sent) assertCardIsThePages(cardOf(queue, entry.ticket.key, NOW), entry as Parameters<typeof noteOf>[0], page);
}

/** `card` has the status word the `page` draws for `entry`, and its line is the note that `page` draws. */
function assertCardIsThePages(card: Card | null, entry: Parameters<typeof noteOf>[0], page: Parameters<typeof noteOf>[1]["queue"]): void {
  const key = entry.ticket.key;
  assert.equal(card?.label, statusWordOf(entry, page), `${key}: the status`);
  assert.equal(card?.line, noteOf(entry, { queue: page, publisher: undefined, now: NOW }), `${key}: the line`);
}

test("HEY-15: a key the board holds no run of has no card, and of two runs of one key the newest is the card", () => {
  assert.equal(cardOf(QUEUE, "HEY-404", NOW), null);
  const queue = queueOf([UNREVIEWED, reviewed("HEY-1", { review: "approved" })]);
  assert.equal(cardOf(queue, "HEY-1", NOW)?.status, "ready-to-merge");
});

/** A host file in a temporary directory whose state directory holds `queue` (none when undefined), beside an answers file and a publish file. */
function instance(queue: Queue | string | undefined): InstanceFiles {
  const directory = temporaryDirectory("ticket-card-");
  const state = join(directory, "state");
  mkdirSync(join(state, "tickets"), { recursive: true });
  writeFileSync(join(state, "tickets", "answers.json"), "{\"answers\":[]}\n");
  writeFileSync(join(state, "tickets", "publish.json"), "{\"published\":[]}\n");
  if (queue !== undefined) writeFileSync(join(state, "tickets", "queue.json"), typeof queue === "string" ? queue : JSON.stringify(queue));
  const host = join(directory, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { atomaut: directory }, stateDir: state }));
  return { host, state };
}

/** Every file under `directory`, with its bytes and its modification time. */
const snapshot = (directory: string): string[] => readdirSync(directory, { recursive: true, encoding: "utf8" }).toSorted(compareCodeUnits).flatMap((name) => {
  const stat = statSync(join(directory, name));
  return [stat.isFile() ? `${name} ${stat.mtimeMs} ${readFileSync(join(directory, name), "utf8")}` : name];
});

test("HEY-15: the read changes nothing: every file of the state directory keeps its bytes and its time, and none is added", () => {
  const { host, state } = instance(QUEUE);
  const before = snapshot(state);
  assert.equal(ticketCard(host, ["HEY-1"]).code, 0);
  assert.equal(ticketCard(host, ["HEY-404", "--json"]).code, 1);
  assert.deepEqual(snapshot(state), before);
});

test("HEY-274: the command reads a board whose state is in its database, and writes none of its files", () => {
  const { host, state } = instance(undefined);
  const files = openQueueFiles({ path: join(state, "tickets", "queue.json"), max: 1, log: assert.fail });
  files.save(QUEUE);
  const before = snapshot(state);
  assert.deepEqual(ticketCard(host, ["HEY-1"]), { code: 0, out: `HEY-1: Awaiting review\nreview: none yet at ${AT}\n`, err: "" });
  assert.deepEqual(snapshot(state).filter((file) => !file.startsWith("tickets/board.db-shm")), before.filter((file) => !file.startsWith("tickets/board.db-shm")), "but for the lock file SQLite shares between processes");
});

test("HEY-15: a key that is not on the board, and a board with no queue file, say so and exit 1", () => {
  assert.deepEqual(ticketCard(instance(QUEUE).host, ["HEY-404"]), { code: 1, out: "HEY-404: not on the board\n", err: "" });
  assert.deepEqual(ticketCard(instance(undefined).host, ["HEY-1"]), { code: 1, out: "HEY-1: not on the board\n", err: "" });
});

test("HEY-15: the command reads the board's own host file over the one the shell's profile names", () => {
  const board = instance(QUEUE);
  const profile = instance(queueOf([]));
  assert.deepEqual(ticketCard(board.host, ["HEY-1"], { ATOMAUT_HOST: profile.host }), { code: 0, out: `HEY-1: Awaiting review\nreview: none yet at ${AT}\n`, err: "" });
});

/**
 * The command of the host `host` refuses the arguments with its usage, and prints no card.
 * @param host the host file the command runs with
 * @param commandArguments the arguments the command is given
 */
function assertRefusedWithUsage(host: string, commandArguments: readonly string[]): void {
  const refused = ticketCard(host, commandArguments);
  assert.deepEqual([refused.code, refused.out], [2, ""]);
  assert.match(refused.err, /usage: atomaut ticket:card <KEY> \[--json\]/);
}

/**
 * `atomaut ticket:card` with the arguments given, for a run whose ticket host is `host`; the environment overrides what its shell holds.
 * @param host the host file the command runs with
 * @param commandArguments the arguments the command is given
 * @param environment the variables that override the shell's
 */
function ticketCard(host: string, commandArguments: readonly string[], environment: Record<string, string> = {}) {
  const { code, out, refused } = main(commandArguments, { ...process.env, ATOMAUT_TICKET_HOST: host, ...environment });
  return refused ? { code, out: "", err: `${out}\n` } : { code, out: `${out}\n`, err: "" };
}

test("HEY-15: the command prints the status and the wait line, or the card's fields with --json", () => {
  const { host } = instance(QUEUE);
  assert.deepEqual(ticketCard(host, ["HEY-1"]), { code: 0, out: `HEY-1: Awaiting review\nreview: none yet at ${AT}\n`, err: "" });
  assert.deepEqual(ticketCard(host, ["HEY-3"]), { code: 0, out: "HEY-3: Ready to merge\n(no line)\n", err: "" });
  const json = ticketCard(host, ["HEY-2", "--json"]);
  assert.equal(json.code, 0);
  assert.deepEqual(JSON.parse(json.out), { key: "HEY-2", status: "awaiting-review", label: "Awaiting review", line: `changes requested at ${AT}` });
});

test("HEY-15: a queue or a host file that cannot be read is said to be that, and never a key that is not on the board", () => {
  const broken = ticketCard(instance("{ half").host, ["HEY-1"]);
  assert.deepEqual([broken.code, broken.out], [1, ""]);
  assert.match(broken.err, /^ticket:card: /);
  const unknown = ticketCard("/nonexistent/host.json", ["HEY-1"]);
  assert.deepEqual([unknown.code, unknown.out], [1, ""]);
  assert.match(unknown.err, /^ticket:card: .*\/nonexistent\/host\.json/);
});

test("HEY-15: a missing key, a second key and an unknown flag are refused, naming what the command takes", async () => {
  const { host } = instance(QUEUE);
  for (const commandArguments of [[], ["HEY-1", "HEY-2"]]) assertRefusedWithUsage(host, commandArguments);
  const flag = await inProcess(asProgram(CARD, ["HEY-1", "--jsn"], runCommand), { ATOMAUT_TICKET_HOST: host });
  assert.deepEqual([flag.status, flag.stdout], [2, ""]);
  assert.match(flag.stderr, /unknown flag --jsn/);
});
