/**
 * A waiting condition is data, not prose: the gate is a pure function of what GitHub records, and sessions write their conclusions as sentences, so the org can act on what it is told but not on what it learns.
 * A bare `answer:` label is not a wait, because a wait on nobody would be `blocked` under a new name.
 * An answer wait clears itself when its label is removed, which the `blocked` label never did.
 * A `Not-before:` hour is compared as a parsed time, not as text, because a text comparison would keep a row shelved for the whole day, and `Date` silently rolls an impossible date over.
 * Every field in this repository's rows is written as a `## <Field>` heading, so a match on bare lines alone would read those rows as having nothing stopping them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { waitingOn, notBeforeDate, todayIso, describeWaiting, proseBlockers, answerOwedBy, answersOwedBy, fleetWaitingOn,
  bareAnswerLabel, ANSWER_LABEL_GRACE_MS, answersGiven, ANSWER_GIVEN_WINDOW_MS }
  from "../holds/waiting-condition.ts";
import { bareAnswerLabelOrders, answerGivenOrders } from "../work-gate/causes/rows-answers.ts";
import { decide } from "../work-gate/tick/tick-decisions-and-flags.ts";
import { JUDGMENT_CAUSES, CAUSES, START_CAUSES } from "../failures/cause-declaration.ts";
import { readLedger } from "../wake/session-endings.ts";
import { JUDGMENT_TTL_MS } from "../wake/seat-reset.ts";

test("an OPEN blocker is a wait; a CLOSED one is a wait that has cleared", () => {
  const blocked = { blockedBy: { nodes: [{ number: 1772, state: "OPEN" }] } };
  assert.deepEqual(waitingOn(blocked, "2026-09-19"), { kind: "row", numbers: [1772] });

  const cleared = { blockedBy: { nodes: [{ number: 1772, state: "CLOSED" }] } };
  assert.equal(waitingOn(cleared, "2026-09-19"), null,
    "a closed blocker is a condition that HAS cleared -- reading it as still blocking is the rot");
});

test("a future date is a wait; today and the past are not", () => {
  const row = { body: "## What it is\n\nNot-before: 2026-09-21\n\nmore text" };
  assert.deepEqual(waitingOn(row, "2026-09-19"), { kind: "date", date: "2026-09-21" });
  assert.equal(waitingOn(row, "2026-09-21"), null, "the day itself is not 'before' it");
  assert.equal(waitingOn(row, "2026-09-22"), null);
});

test("a MALFORMED date fails OPEN -- a typo must not hide a row silently", () => {
  for (const bad of ["Not-before: tomorrow", "Not-before: 21-09-2026", "Not-before:", "Not-before: 2026-9-1"]) {
    assert.equal(notBeforeDate(`x\n${bad}\ny`), null, `"${bad}" must not parse`);
    assert.equal(waitingOn({ body: `x\n${bad}\ny` }, "2026-09-19"), null);
  }
});

test("the field is anchored to its own line, so prose ABOUT it is not a declaration", () => {
  assert.equal(notBeforeDate("we should add a `Not-before: 2026-09-21` line to this row"), null,
    "mentioned mid-sentence is a discussion, not a declaration");
  assert.equal(notBeforeDate("Not-before: 2026-09-21"), "2026-09-21");
  assert.equal(notBeforeDate("not-before: 2026-09-21"), "2026-09-21", "case-insensitive on the key");
});

test("a heading-style Not-before is read the same as a bare line (#1822)", () => {
  assert.equal(notBeforeDate("## Not-before: 2026-09-23"), "2026-09-23");
  assert.equal(notBeforeDate("### Not-before: 2026-09-23"), "2026-09-23", "any heading level, not just h2");
  const row = { body: "## Not-before: 2026-09-23" };
  assert.deepEqual(waitingOn(row, "2026-09-20"), { kind: "date", date: "2026-09-23" });
});

test("a row with NEITHER waits on nothing", () => {
  assert.equal(waitingOn({}, "2026-09-19"), null);
  assert.equal(waitingOn({ blockedBy: { nodes: [] }, body: "no field here" }, "2026-09-19"), null);
});

test("an open blocker outranks a date, because it is the nearer answer", () => {
  const both = { blockedBy: { nodes: [{ number: 9, state: "OPEN" }] }, body: "Not-before: 2026-12-01" };
  assert.deepEqual(waitingOn(both, "2026-09-19"), { kind: "row", numbers: [9] },
    "report the blocker a reader can act on, not the date they cannot");
});

test("every wait says what it waits on, in words a person can check", () => {
  assert.equal(describeWaiting({ kind: "row", numbers: [1772, 9] }), "blocked by #1772, #9");
  assert.equal(describeWaiting({ kind: "date", date: "2026-09-21" }), "not before 2026-09-21");
});

test("today is the alphabet the field is written in", () => {
  assert.match(todayIso(new Date("2026-09-19T23:59:00Z")), /^2026-09-19$/);
  assert.match(todayIso(), /^\d{4}-\d{2}-\d{2}$/);
});

test("a row stating a wait only in prose is named", () => {
  const rows = [{ number: 72, body: "Blocked on npmjs granting the scope.", blockedBy: { totalCount: 0 } }];
  assert.deepEqual(proseBlockers(rows), [{ number: 72, quote: "Blocked on npmjs granting the scope" }]);
});

test("a row that records it as DATA is not named -- either mechanism satisfies the rule", () => {
  const byEdge = [{ number: 68, body: "Blocked on ADR 0036 (#67)", blockedBy: { totalCount: 1 } }];
  const byDate = [{ number: 1234, body: "Not-before: 2026-09-21\nblocked by this until then",
    blockedBy: { totalCount: 0 } }];
  assert.deepEqual(proseBlockers(byEdge), []);
  assert.deepEqual(proseBlockers(byDate), []);
});

test("a row that says nothing about waiting is not named", () => {
  assert.deepEqual(proseBlockers([{ number: 1, body: "Ordinary row.", blockedBy: { totalCount: 0 } }]), []);
  assert.deepEqual(proseBlockers([]), []);
  assert.deepEqual(proseBlockers(undefined as never), []);
});

test("it is a SMELL, not a verdict, and the quote is what makes that usable", () => {
  const discussing = [{ number: 2, blockedBy: { totalCount: 0 },
    body: "This row is about rows that are blocked by other rows and how we record that." }];
  const [found] = proseBlockers(discussing);
  assert.equal(found.number, 2);
  assert.match(found.quote, /blocked by other rows/,
    "the quote must carry enough for the reader to dismiss it without opening the row");
});

test("#2005: an answer:<session> label is a wait, and it names the session that clears it", () => {
  const held = { labels: [{ name: "ready" }, { name: "answer:ceo" }] };
  assert.deepEqual(waitingOn(held, "2026-09-23"), { kind: "answer", session: "ceo" });
  assert.equal(describeWaiting({ kind: "answer", session: "ceo" }), "waiting on ceo to answer");

  assert.equal(waitingOn({ labels: [{ name: "ready" }] }, "2026-09-23"), null);
});

test("#2005: a bare `answer:` names nobody, so it is not a wait -- it FAILS OPEN", () => {
  assert.equal(waitingOn({ labels: [{ name: "answer:" }] }, "2026-09-23"), null);
  assert.equal(waitingOn({ labels: [{ name: "answer:   " }] }, "2026-09-23"), null,
    "whitespace is not a session name either -- it would wake a session herdr reports as unknown");
  assert.equal(answerOwedBy({ labels: [{ name: "answer:" }, { name: "answer:ceo" }] }), "ceo",
    "and a real name later in the list is still found past an empty one");
});

test("#2005: the existing two conditions are asked FIRST, so no row changes the answer it already gave", () => {
  const both = { labels: [{ name: "answer:ceo" }],
    blockedBy: { nodes: [{ number: 1772, state: "OPEN" }] } };
  assert.deepEqual(waitingOn(both, "2026-09-23"), { kind: "row", numbers: [1772] });
  const dated = { labels: [{ name: "answer:ceo" }], body: "Not-before: 2099-01-01" };
  assert.deepEqual(waitingOn(dated, "2026-09-23"), { kind: "date", date: "2099-01-01" });

  const cleared = { labels: [{ name: "answer:ceo" }],
    blockedBy: { nodes: [{ number: 1772, state: "CLOSED" }] } };
  assert.deepEqual(waitingOn(cleared, "2026-09-23"), { kind: "answer", session: "ceo" });
});

test("#2005: a row that carries the label has ALREADY done what proseBlockers asks, so it is not nagged", () => {
  const complied = [{ number: 2002, labels: [{ name: "answer:ceo" }],
    body: "This is waiting on a ruling from ceo about which account the dispatch spends." }];
  assert.deepEqual(proseBlockers(complied), []);

  const prose = [{ number: 2002, body: complied[0].body }];
  assert.deepEqual(proseBlockers(prose).map((f) => f.number), [2002]);
});

test("#2113: a `Not-before:` hour that has not arrived is a wait, and one that has passed is not", () => {
  const row = { body: "## Not-before: 2026-09-23T06:10:00Z" };
  const at = (iso: string) => Date.parse(iso);

  assert.deepEqual(waitingOn(row, "2026-09-23", at("2026-09-23T00:20:00Z")),
    { kind: "date", date: "2026-09-23T06:10:00Z" },
    "00:20Z on the named date is BEFORE the named hour -- today's defect read this as waiting on nothing");

  assert.equal(waitingOn(row, "2026-09-23", at("2026-09-23T07:14:00Z")), null,
    "07:14Z is past the named hour ON THE NAMED DATE: the wait has cleared and the row is startable");

  assert.equal(describeWaiting({ kind: "date", date: "2026-09-23T06:10:00Z" }),
    "not before 2026-09-23T06:10:00Z",
    "a reader deciding whether to wait needs the hour, not the day it falls in");
});

test("#2113: every date-only value reports exactly what the lexical rule reported", () => {
  const dates = ["2026-09-19", "2026-09-21", "2026-09-22", "2026-12-01", "2099-01-01", "2024-02-29"];
  const todays = ["2026-09-19", "2026-09-21", "2026-09-22", "2026-09-23", "2027-01-01"];
  const clocks = ["2026-09-23T00:00:00Z", "2026-09-23T12:00:00Z", "2026-09-23T23:59:59Z"];
  for (const date of dates) {
    for (const today of todays) {
      const lexical = date > today ? { kind: "date", date } : null;
      clocks.forEach((clock) => {
        assert.deepEqual(waitingOn({ body: `Not-before: ${date}` }, today, Date.parse(clock)), lexical,
          `${date} against ${today} must answer as it did before #2113, whatever the clock reads`);
      });
    }
  }
});

test("#2113: a time is only accepted with SECONDS and a `Z`, and anything else fails OPEN", () => {
  for (const bad of ["2026-09-23T06:10Z", "2026-09-23T06:10:00", "2026-09-23T06:10:00+01:00",
    "2026-09-23 06:10:00Z", "2026-09-23T6:10:00Z"]) {
    assert.equal(notBeforeDate(`Not-before: ${bad}`), null, `"${bad}" must not parse`);
    assert.equal(waitingOn({ body: `Not-before: ${bad}` }, "2026-09-23", 0), null,
      `"${bad}" must leave the row visible rather than hiding it on a value we could not read`);
  }
  assert.equal(notBeforeDate("Not-before: 2026-09-23T06:10:00Z"), "2026-09-23T06:10:00Z",
    "the positive control: the one spelling this field accepts");
});

test("#2113: a calendar-invalid value is REFUSED rather than silently rolled over", () => {
  for (const bad of ["2026-02-31", "2026-02-29", "2026-04-31", "2026-13-01", "2026-00-10",
    "2026-02-31T04:00:00Z", "2026-09-23T25:00:00Z"]) {
    assert.equal(notBeforeDate(`Not-before: ${bad}`), null, `"${bad}" is not a moment the calendar has`);
    assert.equal(waitingOn({ body: `Not-before: ${bad}` }, "2026-01-01", 0), null,
      "and it fails OPEN, the same direction a malformed value does");
  }
  assert.equal(notBeforeDate("Not-before: 2026-03-01"), "2026-03-01");
  assert.equal(notBeforeDate("Not-before: 2024-02-29"), "2024-02-29", "2024 IS a leap year");
  assert.equal(notBeforeDate("Not-before: 2026-04-30"), "2026-04-30");
  assert.equal(notBeforeDate("Not-before: 2026-09-23T23:59:59Z"), "2026-09-23T23:59:59Z");
});

test("#2113: the other conditions still outrank the date, whatever granularity it is written at", () => {
  const blocked = { blockedBy: { nodes: [{ number: 9, state: "OPEN" }] },
    body: "Not-before: 2099-01-01T06:10:00Z" };
  assert.deepEqual(waitingOn(blocked, "2026-09-23", 0), { kind: "row", numbers: [9] });

  const answered = { labels: [{ name: "answer:ceo" }], body: "Not-before: 2026-09-23T06:10:00Z" };
  assert.deepEqual(waitingOn(answered, "2026-09-23", Date.parse("2026-09-23T07:14:00Z")),
    { kind: "answer", session: "ceo" });
});

test("#2113: a row declaring the sub-day form has recorded it as DATA, so it is not nagged", () => {
  const declared = [{ number: 2002, blockedBy: { totalCount: 0 },
    body: "Not-before: 2026-09-23T06:10:00Z\nwaiting on the 06:10Z dispatch before the last done-when" }];
  assert.deepEqual(proseBlockers(declared), []);

  const malformed = [{ number: 2002, blockedBy: { totalCount: 0 },
    body: "Not-before: 2026-09-23T06:10Z\nwaiting on the 06:10Z dispatch before the last done-when" }];
  assert.deepEqual(proseBlockers(malformed).map((f) => f.number), [2002]);
});

test("#2113: a fleet-gated row's two conditions are read against the SAME clock", () => {
  const row = { body: "Not-before: 2026-09-23T06:10:00Z\nFleet-hold-until: 2026-09-23T04:00:00Z" };
  assert.deepEqual(fleetWaitingOn(row, "2026-09-23", Date.parse("2026-09-23T00:20:00Z")),
    { kind: "date", date: "2026-09-23T06:10:00Z" },
    "the general conditions are asked first, and the injected clock is what decides this one");

  assert.equal(fleetWaitingOn(row, "2026-09-23", Date.parse("2026-09-23T07:14:00Z")), null);

  const heldOnly = { body: "Fleet-hold-until: 2026-09-23T08:00:00Z" };
  assert.deepEqual(fleetWaitingOn(heldOnly, "2026-09-23", Date.parse("2026-09-23T07:14:00Z")),
    { kind: "fleet-hold", until: "2026-09-23T08:00:00Z" });
});

test("#2711: a label with nothing posted since is bare, and names when it was applied", () => {
  const timeline = [{ event: "labeled", label: { name: "answer:ceo" }, created_at: "2026-09-26T12:42:47Z" }];
  assert.deepEqual(bareAnswerLabel(timeline, "ceo"), { labelledAt: "2026-09-26T12:42:47Z" });
});

test("#2711: a comment posted AT OR AFTER the label answers it -- presence, not content", () => {
  for (const commentAt of ["2026-09-26T12:42:47Z", "2026-09-26T15:00:00Z"]) {
    const timeline = [
      { event: "labeled", label: { name: "answer:ceo" }, created_at: "2026-09-26T12:42:47Z" },
      { event: "commented", created_at: commentAt },
    ];
    assert.equal(bareAnswerLabel(timeline, "ceo"), null, `a comment at ${commentAt} must clear it`);
  }
});

test("#2711: a comment BEFORE the label does not answer it", () => {
  const timeline = [
    { event: "commented", created_at: "2026-09-26T10:00:00Z" },
    { event: "labeled", label: { name: "answer:ceo" }, created_at: "2026-09-26T12:42:47Z" },
  ];
  assert.deepEqual(bareAnswerLabel(timeline, "ceo"), { labelledAt: "2026-09-26T12:42:47Z" });
});

test("#2711: a label removed and reapplied is a NEW wait -- the LAST application is what counts", () => {
  const timeline = [
    { event: "labeled", label: { name: "answer:ceo" }, created_at: "2026-09-26T12:42:47Z" },
    { event: "unlabeled", label: { name: "answer:ceo" }, created_at: "2026-09-26T12:45:31Z" },
    { event: "labeled", label: { name: "answer:ceo" }, created_at: "2026-09-26T15:00:19Z" },
  ];
  assert.deepEqual(bareAnswerLabel(timeline, "ceo"), { labelledAt: "2026-09-26T15:00:19Z" },
    "the second application is a new wait even though the first was never answered either");
});

test("#2711: never applied, or a different session's label, is not bare -- there is nothing to be bare", () => {
  assert.equal(bareAnswerLabel([], "ceo"), null);
  assert.equal(bareAnswerLabel(undefined, "ceo"), null);
  const forSomeoneElse = [{ event: "labeled", label: { name: "answer:orchestrator" }, created_at: "2026-09-26T12:42:47Z" }];
  assert.equal(bareAnswerLabel(forSomeoneElse, "ceo"), null);
});

/** #3566's own timeline: labelled 06:32:28Z, and the order to the labeller went out at 06:34:23Z, 7 s before the question. */
const LABELLED_AT = "2026-10-05T06:32:28Z";
const LABEL_EVENT = { event: "labeled", label: { name: "answer:product-manager" }, created_at: LABELLED_AT };
const at = (offsetMs: number) => Date.parse(LABELLED_AT) + offsetMs;

test("a label one minute old with no comment yet is NOT bare -- the labeller is still typing the question", () => {
  assert.equal(bareAnswerLabel([LABEL_EVENT], "product-manager", at(60_000)), null);
  assert.equal(bareAnswerLabel([LABEL_EVENT], "product-manager", at(0)), null, "nor is one the instant it is applied");
});

test("POSITIVE CONTROL: the same label past the window with no comment IS bare, and the boundary is the constant", () => {
  assert.deepEqual(bareAnswerLabel([LABEL_EVENT], "product-manager", at(ANSWER_LABEL_GRACE_MS)), { labelledAt: LABELLED_AT },
    "a label exactly one window old has had its whole window");
  assert.equal(bareAnswerLabel([LABEL_EVENT], "product-manager", at(ANSWER_LABEL_GRACE_MS - 1)), null);
  assert.deepEqual(bareAnswerLabel([LABEL_EVENT], "product-manager", at(ANSWER_LABEL_GRACE_MS * 12)), { labelledAt: LABELLED_AT });
});

test("a comment after the label inside the window is not bare either, and neither is one after the window", () => {
  const commented = [LABEL_EVENT, { event: "commented", created_at: "2026-10-05T06:34:30Z" }];
  assert.equal(bareAnswerLabel(commented, "product-manager", at(60_000)), null);
  assert.equal(bareAnswerLabel(commented, "product-manager", at(ANSWER_LABEL_GRACE_MS * 12)), null);
});

test("an unparseable label time stays bare rather than being excused by the window", () => {
  const broken = [{ ...LABEL_EVENT, created_at: "not-a-time" }];
  assert.deepEqual(bareAnswerLabel(broken, "product-manager", at(0)), { labelledAt: "not-a-time" });
});

test("the gate hands its own clock through: the same row is silent inside the window and ordered after it", () => {
  const row = { number: 3566, labels: [{ name: "session:worker-3566" }, { name: "answer:product-manager" }] };
  const timeline = () => JSON.stringify(LABEL_EVENT);
  assert.deepEqual(bareAnswerLabelOrders([row], timeline as never, at(60_000)), []);
  const [order] = bareAnswerLabelOrders([row], timeline as never, at(ANSWER_LABEL_GRACE_MS)) as { session: string }[];
  assert.equal(order.session, "worker-3566", "past the window it is the labeller who is ordered, as before");
});

test("#2202: answersOwedBy lists EVERY owing session and answerOwedBy is its first -- one decision about a name", () => {
  const row = { labels: [{ name: "backlog" }, { name: "answer:" }, { name: "answer:ceo" }, "answer:orchestrator"] };
  assert.deepEqual(answersOwedBy(row), ["ceo", "orchestrator"], "a bare `answer:` names nobody; strings and label objects both read");
  assert.equal(answerOwedBy(row), answersOwedBy(row)[0]);
  assert.deepEqual(answersOwedBy({ labels: [{ name: "backlog" }] }), [], "a row owing nobody is the control");
  assert.equal(answerOwedBy({}), null);
});

const T0 = Date.parse("2026-10-05T07:14:32Z");
const ANSWERER = "a11ign-ai-leads";
const claimedRow = (n: number, claimant: string) => ({ number: n, updatedAt: "2026-10-05T07:14:32Z",
  labels: [{ name: `session:${claimant}` }, { name: "in-progress" }] });
/** #3566's shape: claimed 06:00, asked 06:32, answered by a comment at 07:14:20 and the label off at 07:14:32. */
const answeredTimeline = [
  { event: "labeled", label: { name: "session:worker-3566" }, actor: "a11ign-ai-workers", created_at: "2026-10-05T06:00:00Z" },
  { event: "labeled", label: { name: "answer:product-manager" }, actor: "a11ign-ai-workers", created_at: "2026-10-05T06:32:28Z" },
  { event: "commented", actor: ANSWERER, id: 111, created_at: "2026-10-05T07:10:00Z" },
  { event: "commented", actor: "a11ign-ai-workers", id: 222, created_at: "2026-10-05T07:12:00Z" },
  { event: "commented", actor: ANSWERER, id: 333, created_at: "2026-10-05T07:14:20Z" },
  { event: "unlabeled", label: { name: "answer:product-manager" }, actor: ANSWERER, created_at: "2026-10-05T07:14:32Z" },
];
const ndjson = (events: unknown[]) => () => events.map((e) => JSON.stringify(e)).join("\n");
const live = (...names: string[]) => () => names;

test("answered-and-claimed orders the claimant, with who removed the label and the comment that carries the answer", () => {
  const orders = answerGivenOrders({ openRows: [claimedRow(3566, "worker-3566")], run: ndjson(answeredTimeline) as never, nowMs: T0 + 60_000, agents: live("worker-3566") }) as { session: string, cause: string, subject: string, causeKey: string, prompt: string }[];
  assert.equal(orders.length, 1);
  const [order] = orders;
  assert.equal(order.session, "worker-3566", "the claimant, never the answerer");
  assert.equal(order.cause, "answer-given");
  assert.equal(order.subject, "row-3566");
  assert.equal(order.causeKey, "worker-3566/answer-given/row-3566/product-manager/2026-10-05T07:14:32Z", "keyed on the removal's time");
  assert.match(order.prompt, /answer:product-manager.*2026-10-05T07:14:32Z.*a11ign-ai-leads/s);
  assert.match(order.prompt, /comment 333\b/, "the newest comment by the REMOVING account at or before the removal -- not 111, not the claimant's 222");
});

test("a removal with no earlier comment by the remover still orders, and says there is no comment to quote", () => {
  const silent = answeredTimeline.filter((e) => e.id !== 111 && e.id !== 333);
  const [order] = answerGivenOrders({ openRows: [claimedRow(3566, "worker-3566")], run: ndjson(silent) as never, nowMs: T0, agents: live("worker-3566") }) as { prompt: string }[];
  assert.match(order.prompt, /posted no comment before removing it/);
});

test("one answer is one order: the next tick re-builds the same key, and the ledger already holds it", () => {
  const read = (at: number) => answerGivenOrders({ openRows: [claimedRow(3566, "worker-3566")], run: ndjson(answeredTimeline) as never, nowMs: at, agents: live("worker-3566") }) as { causeKey: string }[];
  const first = read(T0 + 60_000), next = read(T0 + 25 * 60_000);
  assert.deepEqual(next.map((o) => o.causeKey), first.map((o) => o.causeKey), "byte-identical, which is what lets the ledger dedupe");
  const delivered = readLedger("/ledger", { read: (() => `${T0 + 61_000}\t${first[0].causeKey}\n`) as never, now: T0 + 25 * 60_000, judgment: new Set(JUDGMENT_CAUSES) });
  assert.ok(delivered.has(first[0].causeKey), "25 minutes on, past a plain action cause's TTL: only the judgment TTL keeps it quiet");
  assert.ok(!readLedger("/ledger", { read: (() => `${T0 + 61_000}\t${first[0].causeKey}\n`) as never, now: T0 + 25 * 60_000, judgment: new Set() }).has(first[0].causeKey),
    "as an ACTION cause it would be re-sent: the group is what makes this ONE order");
});

test("the window closes before the ledger's TTL does, so a removal can never be re-sent", () => {
  assert.ok(JUDGMENT_CAUSES.includes("answer-given") && CAUSES.includes("answer-given"));
  assert.ok(!START_CAUSES.includes("answer-given"), "its subject is a row the claimant already holds, which a drain exists to land");
  assert.ok(ANSWER_GIVEN_WINDOW_MS < JUDGMENT_TTL_MS);
  const past = T0 + ANSWER_GIVEN_WINDOW_MS + 1;
  const row = { ...claimedRow(3566, "worker-3566"), updatedAt: "2026-10-05T07:14:32Z" };
  assert.deepEqual(answerGivenOrders({ openRows: [row], run: ndjson(answeredTimeline) as never, nowMs: past, agents: live("worker-3566") }), []);
  assert.deepEqual(answersGiven(answeredTimeline, "worker-3566", past), [], "and the pure reader agrees");
  assert.equal(answersGiven(answeredTimeline, "worker-3566", T0 + ANSWER_GIVEN_WINDOW_MS).length, 1, "the last instant inside it still counts");
});

test("a label re-applied and removed again is a SECOND order; a label re-applied and still on is none", () => {
  const second = [...answeredTimeline,
    { event: "labeled", label: { name: "answer:product-manager" }, actor: "a11ign-ai-workers", created_at: "2026-10-05T07:30:00Z" },
    { event: "commented", actor: ANSWERER, id: 444, created_at: "2026-10-05T07:40:00Z" },
    { event: "unlabeled", label: { name: "answer:product-manager" }, actor: ANSWERER, created_at: "2026-10-05T07:40:05Z" }];
  const now = Date.parse("2026-10-05T07:41:00Z");
  const [again] = answersGiven(second, "worker-3566", now);
  assert.equal(again.removedAt, "2026-10-05T07:40:05Z");
  assert.equal(again.commentId, 444);
  assert.notEqual(again.removedAt, answersGiven(answeredTimeline, "worker-3566", T0)[0].removedAt, "a different key, so the ledger orders it afresh");
  assert.deepEqual(answersGiven(second.slice(0, -1), "worker-3566", now), [], "put back and not yet answered: the first removal is no answer to THIS question");
});

test("no claimant, a claimant that is not live, or an answer that is not the claimant's: nobody is woken", () => {
  const read = ndjson(answeredTimeline) as never;
  const unclaimed = { number: 3566, updatedAt: "2026-10-05T07:14:32Z", labels: [{ name: "in-progress" }] };
  assert.deepEqual(answerGivenOrders({ openRows: [unclaimed], run: read, nowMs: T0, agents: live("worker-3566") }), [], "no claimant");
  assert.deepEqual(answerGivenOrders({ openRows: [claimedRow(3566, "worker-3566")], run: read, nowMs: T0, agents: live("worker-1") }), [], "not live");
  assert.equal(answerGivenOrders({ openRows: [claimedRow(3566, "worker-3566")], run: read, nowMs: T0, agents: (() => null) }).length, 1,
    "herdr silent is not 'nobody is live': the order is made, as `withoutEndedAnswerSessions` does");
  const own = answeredTimeline.map((e) => e.label?.name === "answer:product-manager" ? { ...e, label: { name: "answer:worker-3566" } } : e);
  assert.deepEqual(answerGivenOrders({ openRows: [claimedRow(3566, "worker-3566")], run: ndjson(own) as never, nowMs: T0, agents: live("worker-3566") }), [], "the claimant is not waiting on itself");
  const before = answeredTimeline.map((e) => e.label?.name === "session:worker-3566" ? { ...e, created_at: "2026-10-05T07:20:00Z" } : e);
  assert.deepEqual(answersGiven(before, "worker-3566", T0), [], "taken after the removal: the question was somebody else's");
});

test("a claimed row not touched inside the window is never read, and a refused read is no order", () => {
  let calls = 0;
  const counting = (() => { calls += 1; return ndjson(answeredTimeline)(); }) as never;
  const stale = { ...claimedRow(3566, "worker-3566"), updatedAt: "2026-10-05T01:00:00Z" };
  assert.deepEqual(answerGivenOrders({ openRows: [stale], run: counting, nowMs: T0, agents: live("worker-3566") }), []);
  assert.equal(calls, 0, "removing a label writes `updatedAt`, so a quiet row costs no call");
  assert.deepEqual(answerGivenOrders({ openRows: [claimedRow(3566, "worker-3566")], run: (() => { throw new Error("HTTP 502"); }) as never, nowMs: T0, agents: live("worker-3566") }), []);
  assert.equal(answerGivenOrders({ openRows: [claimedRow(3566, "worker-3566")], run: counting, nowMs: T0, agents: live("worker-3566") }).length, 1);
  assert.equal(calls, 1, "and the touched row pays exactly one");
});

test("`decide` delivers the order ahead of any offer of new work, and with none given it adds nothing", () => {
  const [order] = answerGivenOrders({ openRows: [claimedRow(3566, "worker-3566")], run: ndjson(answeredTimeline) as never, nowMs: T0, agents: live("worker-3566") });
  const base = { prs: [], readyRows: [] };
  assert.ok((decide({ ...base, answerGiven: [order] } as never) as { cause: string }[]).some((o) => o.cause === "answer-given"));
  assert.ok(!(decide(base as never) as { cause: string }[]).some((o) => o.cause === "answer-given"));
});
