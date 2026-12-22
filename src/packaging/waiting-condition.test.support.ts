/**
 * Split out of `src/packaging/waiting-condition.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ANSWERER, LABELLED_AT, LABEL_EVENT, T0, answeredTimeline, at, claimedRow, live, ndjson.
 */
// @ts-check

export /** #3566's own timeline: labelled 06:32:28Z, and the order to the labeller went out at 06:34:23Z, 7 s before the question. */
const LABELLED_AT = "2026-10-05T06:32:28Z";

export const LABEL_EVENT = { event: "labeled", label: { name: "answer:product-manager" }, created_at: LABELLED_AT };

export const at = (offsetMs: number) => Date.parse(LABELLED_AT) + offsetMs;

export // #3632: AN ANSWERED QUESTION WAKES ITS CLAIMANT. `answer-owed` wakes the ANSWERER while the label stands; removing it
// woke nobody, and `claim-stalled`'s 120-minute nudge was the only thing that reached an idle answered claimant.
const T0 = Date.parse("2026-10-05T07:14:32Z");

export const ANSWERER = "a11ign-ai-leads";

export const claimedRow = (n: number, claimant: string) => ({ number: n, updatedAt: "2026-10-05T07:14:32Z",
  labels: [{ name: `session:${claimant}` }, { name: "in-progress" }] });

export /** #3566's shape: claimed 06:00, asked 06:32, answered by a comment at 07:14:20 and the label off at 07:14:32. */
const answeredTimeline = [
  { event: "labeled", label: { name: "session:worker-3566" }, actor: "a11ign-ai-workers", created_at: "2026-10-05T06:00:00Z" },
  { event: "labeled", label: { name: "answer:product-manager" }, actor: "a11ign-ai-workers", created_at: "2026-10-05T06:32:28Z" },
  { event: "commented", actor: ANSWERER, id: 111, created_at: "2026-10-05T07:10:00Z" },
  { event: "commented", actor: "a11ign-ai-workers", id: 222, created_at: "2026-10-05T07:12:00Z" },
  { event: "commented", actor: ANSWERER, id: 333, created_at: "2026-10-05T07:14:20Z" },
  { event: "unlabeled", label: { name: "answer:product-manager" }, actor: ANSWERER, created_at: "2026-10-05T07:14:32Z" },
];

export const ndjson = (events: unknown[]) => () => events.map((e) => JSON.stringify(e)).join("\n");

export const live = (...names: string[]) => () => names;
