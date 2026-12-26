// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every port, `claude` and provider call is an injected stub; nothing here reaches a tracker or a model.
/**
 * The audit is read as text, since importing it resolves the host's checkout at load, which this file must not need.
 */
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadClasses, whyNotClass } from "../registry.ts";
import { serveByRun } from "../../readings/serve-by-run.ts";
import type { ServeOrder } from "../../readings/serve-by-run.types.ts";
import type { DecisionOrder } from "../registry.types.ts";
import type { CheckBlock } from "./org-health.types.ts";
import type { ItemRef, TicketItem, TicketPort } from "../../ticket-port/port.types.ts";
import assert from "node:assert/strict";
import orgHealth, {
  ALLOWED, ESCALATE, RECORD_ID, recordItem, recordRepository, ROLE_EXCERPT, ROLE_EXCERPT_CAP_BYTES, TIER_DEFAULT, TIER_LARGER, actionsFor, buildQuestion, itemOf, tierQuestion,
} from "./org-health.ts";

const ROOT = mkdtempSync(join(tmpdir(), "org-health-906-"));
after(() => rmSync(ROOT, { recursive: true, force: true }));
const made = { count: 0 };
const fresh = (): string => { const directory = join(ROOT, `case-${(made.count += 1)}`); mkdirSync(directory, { recursive: true }); return directory; };

/** The record repository is a fixture, since the declaration it is read from is a host file this test must not need. */
const declared = recordRepository.read;
recordRepository.read = () => "fixture-owner/record-repo";
after(() => { recordRepository.read = declared; });
const RECORD_ITEM = recordItem() as ItemRef;
const ORDER: ServeOrder = {
  session: "ceo", cause: "org-health", causeKey: "ceo/org-health/board-disagrees@2026-10-12",
  prompt: "THE BOARD DISAGREES WITH REALITY. Read the day's table and post it.",
};
const NOW = Date.parse("2026-10-12T10:00:00.000Z");
const TABLE = "### Board against reality, 2026-10-12\n0 disagree, 0 unread.";
const itemWith = (over: Partial<TicketItem> = {}): TicketItem => ({
  ref: RECORD_ITEM, title: "Org record", body: "The record.", state: "in-progress", flags: ["org-health:ceo"] as unknown as TicketItem["flags"],
  relations: { blockedBy: [], parent: null, children: [], linkedChanges: [], notBefore: null, waitingFor: [] },
  events: [{ at: "2026-10-12T09:00:00.000Z", actor: "gate", kind: "flag-added" }],
  ...over,
});
const portOf = (item: TicketItem | null) => ({ readItem: () => item });
const stubPort = (item: TicketItem | null) => {
  const log = { posts: [] as unknown[], changes: [] as unknown[] };
  const port = {
    readItem: () => item,
    postDecision: (_ref: unknown, d: unknown) => { log.posts.push(d); return "c-1"; },
    changeState: (_ref: unknown, c: unknown) => { log.changes.push(c); return true; },
  } as unknown as TicketPort;
  return { port, log };
};

test("POSITIVE CONTROL: the question holds the order, the default and the allowed answers, and each answer yields exactly its actions", () => {
  const question = buildQuestion(ORDER, portOf(itemWith()));
  assert.ok(question.text.includes(ORDER.prompt as string), "the order is in the question");
  assert.ok(question.text.includes("org-health:ceo"));
  assert.equal(question.default, ESCALATE);
  assert.deepEqual(question.allowed, [...ALLOWED]);
  assert.deepEqual(actionsFor({ answer: "posted", text: TABLE }, ORDER), [{ type: "post", item: RECORD_ITEM, kind: "board-truth", text: TABLE }]);
  assert.deepEqual(actionsFor({ answer: "escalate", text: "Row 7 needs a state label.", row: "#7" }, ORDER), []);
});

test("POSITIVE CONTROL: the file is a loadable class, the role excerpt is under its cap, and the tier question defaults to Haiku", async () => {
  assert.equal(whyNotClass(orgHealth), null);
  const classes = await loadClasses(import.meta.dirname);
  assert.equal(classes.get("org-health")?.cause, "org-health");
  assert.ok(Buffer.byteLength(ROLE_EXCERPT, "utf8") <= ROLE_EXCERPT_CAP_BYTES, "under the named cap");
  assert.match(ROLE_EXCERPT, /you never do/);
  assert.deepEqual(tierQuestion(), { text: tierQuestion().text, default: TIER_DEFAULT, allowed: [TIER_DEFAULT, TIER_LARGER] });
  const tableRow = /export const TABLE_ROW = "(\d+)"/.exec(readFileSync(join(import.meta.dirname, "../../board/board-truth-audit.ts"), "utf8"))?.[1];
  assert.equal(String(RECORD_ID), tableRow, "the record issue is the one the gate posts its table on");
  assert.equal(RECORD_ITEM.id, RECORD_ID);
  assert.deepEqual(itemOf(ORDER), RECORD_ITEM);
  assert.equal(itemOf({ causeKey: "ceo/answer-owed/row-12" }), null);
});

test("NEGATIVE CONTROL: an answer outside `allowed`, or a malformed one, yields no action", () => {
  buildQuestion(ORDER, portOf(itemWith()));
  for (const bad of [{ answer: "fixed", text: TABLE }, { answer: "POSTED", text: TABLE }, { answer: "posted" }, { answer: "posted", text: "  " }, { answer: "escalate", text: TABLE }, null, "posted", 3]) {
    assert.deepEqual(actionsFor(bad, ORDER), [], JSON.stringify(bad));
  }
});

test("NEGATIVE CONTROL: an item that no longer carries the order's flag yields no action, and only `escalate` is allowed", () => {
  const question = buildQuestion(ORDER, portOf(itemWith({ flags: [] })));
  assert.deepEqual(question.allowed, [ESCALATE]);
  assert.deepEqual(actionsFor({ answer: "posted", text: TABLE }, ORDER), []);
  buildQuestion(ORDER, portOf(null));
  assert.deepEqual(actionsFor({ answer: "posted", text: TABLE }, ORDER), [], "an unreadable item");
  const never: DecisionOrder = { causeKey: "ceo/org-health/never-asked", session: "ceo" };
  assert.deepEqual(actionsFor({ answer: "posted", text: TABLE }, never), [], "never asked");
});

test("NEGATIVE CONTROL: a `posted` that directs a per-row write yields no action", () => {
  buildQuestion(ORDER, portOf(itemWith()));
  for (const text of [`${TABLE}\nRun gh project item-edit on #7.`, `${TABLE}\nUse --add-label parked on #7.`, `${TABLE}\nClose the row.`]) {
    assert.deepEqual(actionsFor({ answer: "posted", text }, ORDER), [], text);
  }
});

/** Runs the order through `serveByRun` with a run that answers `structured`, against the record issue. */
async function runServed(structured: unknown) {
  const directory = fresh();
  writeFileSync(join(directory, "seats.json"), JSON.stringify({ "org-health": "run" }));
  const { port, log } = stubPort(itemWith());
  const result = await serveByRun(ORDER, {
    classes: new Map([["org-health", orgHealth]]), seats: { path: join(directory, "seats.json") }, itemOf: () => RECORD_ITEM, port: () => port, stateDir: fresh(),
    roleExcerpt: () => ROLE_EXCERPT, now: () => NOW,
    run: { cwd: directory, exec: async () => ({ exitCode: 0, stdout: JSON.stringify({ structured_output: structured, session_id: "run-1" }), timedOut: false }) },
  });
  return { result, log };
}

test("through serveByRun: the table is posted and nothing else is written; an escalate writes nothing and falls back to the seat", async () => {
  const posted = await runServed({ answer: "posted", text: TABLE });
  assert.equal(posted.result.outcome, "served");
  assert.equal(posted.log.posts.length, 1);
  assert.deepEqual(posted.log.changes, []);
  const escalated = await runServed({ answer: "escalate", text: "Row 7 needs a label.", row: "#7" });
  assert.deepEqual(escalated.result, { outcome: "fallback", reason: "no-action" });
  assert.deepEqual(escalated.log, { posts: [], changes: [] });
});

test("NEGATIVE CONTROL: the tier is Haiku with no provider configured and Sonnet for a low-confidence pick", async () => {
  const tierOf = async (decide?: NonNullable<Parameters<typeof serveByRun>[1]["decide"]>) => {
    const directory = fresh();
    writeFileSync(join(directory, "seats.json"), JSON.stringify({ "org-health": "run" }));
    const { port } = stubPort(itemWith());
    const result = await serveByRun(ORDER, {
      classes: new Map([["org-health", orgHealth]]), seats: { path: join(directory, "seats.json") }, itemOf: () => RECORD_ITEM, port: () => port, stateDir: fresh(),
      roleExcerpt: () => ROLE_EXCERPT, now: () => NOW, decisionDeps: { host: {} }, ...(decide === undefined ? {} : { decide }),
      run: { cwd: directory, exec: async () => ({ exitCode: 0, stdout: JSON.stringify({ structured_output: { answer: "posted", text: TABLE }, session_id: "r" }), timedOut: false }) },
    });
    assert.equal(result.outcome, "served");
    return result.outcome === "served" ? result.tier : "";
  };
  assert.equal(await tierOf(), "haiku", "no provider configured");
  assert.equal(await tierOf(async () => ({ use: "model-routing", via: "jev", fellBack: true, answers: { tier: { value: "haiku", fellBack: true, asked: "sonnet", confidence: 0.3 } } })), "sonnet", "low-confidence pick");
  assert.equal(await tierOf(async () => ({ use: "model-routing", via: "jev", fellBack: false, answers: { tier: { value: "sonnet", fellBack: false, confidence: 0.9 } } })), "sonnet", "the provider picks Sonnet");
  assert.equal(await tierOf(async () => ({ use: "model-routing", via: "jev", fellBack: false, answers: { tier: { value: "haiku", fellBack: false, confidence: 0.9 } } })), "haiku");
});

test("NEGATIVE CONTROL: a project whose declaration cannot be read has no record issue, so no item and no action", () => {
  withUnreadableRecordRepository(() => {
    assert.equal(recordItem(), null);
    assert.equal(itemOf(ORDER), null);
    const question = buildQuestion(ORDER, portOf(itemWith()));
    assert.deepEqual(question.allowed, [ESCALATE]);
    assert.deepEqual(actionsFor({ answer: "posted", text: TABLE }, ORDER), []);
  });
  withoutHostInEnvironment(() => assert.doesNotThrow(() => declared()));
});

function withUnreadableRecordRepository(check: CheckBlock): void {
  const was = recordRepository.read;
  try {
    recordRepository.read = () => null;
    check();
  } finally {
    recordRepository.read = was;
  }
}

/**
 * The real reader never throws, and answers `null` with no host in the environment.
 * @param check the assertions to run with the host removed from the environment
 */
function withoutHostInEnvironment(check: CheckBlock): void {
  const host = process.env.ATOMAUT_HOST;
  try {
    delete process.env.ATOMAUT_HOST;
    check();
  } finally {
    if (host !== undefined) process.env.ATOMAUT_HOST = host;
  }
}
