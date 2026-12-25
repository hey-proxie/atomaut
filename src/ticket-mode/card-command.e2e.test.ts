// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the queue is a file in a temporary directory; the one real process is `node` running `bin.ts ticket:card`, which reads it
/** HEY-15: a run without the board key reads what a ticket's card shows, `atomaut ticket:card <KEY>`, so an After-merge check about a card can be verified. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import type { Entry, PublishRun, Queue } from "./queue/queue-entries-and-outcomes.ts";

const HEAD = "abcdef1234567890";
const AT = "abcdef12";

const urlOf = (key: string): string => `https://github.com/hey-proxie/atomaut/pull/${key.split("-")[1]}`;
const ticketOf = (key: string) => ({ key, title: `title of ${key}`, url: `https://linear.app/x/issue/${key}`, branch: key.toLowerCase() });

/** A finished `reviewed` run of `key` with one open pull request, read at {@link HEAD} as `head` says. */
const reviewed = (key: string, head: Readonly<{ review: string; red?: string[]; pending?: string[] }>): Entry => ({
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

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));

/** A host file in a temporary directory whose state directory holds `queue` (none when undefined), beside an answers file and a publish file. */
function instance(queue: Queue | string | undefined): Readonly<{ host: string; state: string }> {
  const dir = tmpDir("ticket-card-");
  const state = join(dir, "state");
  mkdirSync(join(state, "tickets"), { recursive: true });
  writeFileSync(join(state, "tickets", "answers.json"), "{\"answers\":[]}\n");
  writeFileSync(join(state, "tickets", "publish.json"), "{\"published\":[]}\n");
  if (queue !== undefined) writeFileSync(join(state, "tickets", "queue.json"), typeof queue === "string" ? queue : JSON.stringify(queue));
  const host = join(dir, "host.json");
  writeFileSync(host, JSON.stringify({ clones: { atomaut: dir }, stateDir: state }));
  return { host, state };
}

/** The command of the host `host` refuses the arguments `args` with its usage, and prints no card. */
function assertRefusedWithUsage(host: string, args: readonly string[]): void {
  const refused = ticketCard(host, args);
  assert.deepEqual([refused.code, refused.out], [2, ""]);
  assert.match(refused.err, /usage: atomaut ticket:card <KEY> \[--json\]/);
}

/** `atomaut ticket:card` with the arguments `args`, for a run whose ticket host is `host`; `env` overrides what its shell holds. */
function ticketCard(host: string, args: readonly string[], env: Record<string, string> = {}) {
  const ran = spawnSync(process.execPath, [BIN, "ticket:card", ...args], { encoding: "utf8", env: { ...process.env, ATOMAUT_TICKET_HOST: host, ...env } });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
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

test("HEY-15: a missing key, a second key and an unknown flag are refused, naming what the command takes", () => {
  const { host } = instance(QUEUE);
  for (const args of [[], ["HEY-1", "HEY-2"]]) assertRefusedWithUsage(host, args);
  const flag = ticketCard(host, ["HEY-1", "--jsn"]);
  assert.deepEqual([flag.code, flag.out], [2, ""]);
  assert.match(flag.err, /unknown flag --jsn/);
});
