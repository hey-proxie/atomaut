// @ts-check
/**
 * A leaf that imports nothing, so nothing that depends on it can form a cycle through it. `close-rows-for-merged-pr.ts` runs with no `pnpm install` or build and imports it directly.
 */
export const READY_LABEL = "ready";

/**
 * Records a fact about the row's history, which only `declineRow` (`row-claim.ts`) writes, in the same edit that restores `ready`. A row carrying it while neither `ready` nor claimed is a decline whose restore did not happen, which `strandedByIncompleteDecline` (`ready-label-audit.ts`) finds.
 */
export const WAS_READY_LABEL = "was-ready";

export const CLAIM_LABEL = "in-progress";
export const STARTED_LABEL = "started";

/**
 * An HTML comment, because a 50-character label cannot hold a worktree path and the rendered thread must stay clean. `work-gate.ts` also finds it, since a comment posted after the newest record came after the claim, which tells a constraint added under a holder from one the row already had.
 */
export const CLAIM_RECORD_MARKER = "<!-- row-claim: claim record -->";

/**
 * A row is in exactly one of these, and a claim removes `ready` in the same edit that adds `in-progress`. The decline path re-reads this rule, which is why it lives in this leaf; `backlog` and `blocked` also live in `.agent-org/project.json`, which a leaf cannot read, so `state-label-exactly-one.test.ts` pins their spellings.
 */
export const STATE_LABELS = Object.freeze([READY_LABEL, CLAIM_LABEL, "backlog", "parked", "epic", "blocked"]);

/**
 * A row younger than this is BEING FILED, not stateless -- #4048. `row-file` adds the state label LAST on purpose (an unfinished row must never be
 * offered), so every filing has a 12 to 13 second gap with no state label, and a tick that read in it tripped `row-without-exactly-one-state` and
 * `board-disagrees-with-reality` three times on 2026-10-08 (#4043, #4044, #4047), each clearing itself and costing two sessions a turn. Five minutes is
 * longer than a filing and shorter than a tick pair, so a row that really lacks a state is found by the second tick. The ORDER of `row-file` stays;
 * the reader learns that a row is new.
 */
export const FILING_GRACE_MS = 5 * 60 * 1000;

/**
 * Pure: the open rows that are not in exactly one state. `NONE` is the row no state-keyed check can see (the Ready lane, the claim
 * pool, every label-keyed count); `MANY` is two states at once, which each reader resolves its own way. A CLOSED row is skipped:
 * it has no lane to be in, and a row whose `state` is not given is read as open (the gate's own `--state open` list carries none).
 * `labels` may be names or `{ name }` objects, as `gh` returns them.
 * #4048: GIVEN `now`, a `NONE` row younger than `FILING_GRACE_MS` is not a finding (see `rowsBeingFiled`, which names those). `MANY` is a finding at any age: a
 * row `row-file` is still filing holds no state, never two. A caller that gives no `now` excuses nothing, which is every caller that asks about ONE row it just wrote.
 * @param openRows the list of object with `number`, `state`, `createdAt`, and 1 more
 * @param when the options: `now` is the clock, in epoch ms
 * @param when.now #4048: GIVEN `now`, a `NONE` row younger than `FILING_GRACE_MS` is not a finding (see `rowsBeingFiled`, which names those).
 * @returns the held state labels, in `STATE_LABELS` order
 */
export function stateLabelFindings(openRows: { number: number; state?: string; createdAt?: string; labels?: (string | { name?: string; })[]; }[], { now }: { now?: number; } = {}): { number: number; labels: string[]; kind: "NONE" | "MANY"; }[] {
  return openRows.filter((row) => row.state !== "CLOSED").flatMap((row) => {
    const held = heldStatesOf(row);
    const nothingToReport = held.length === 1 || (held.length === 0 && isBeingFiled(row, now));
    if (nothingToReport) return [];
    return [{ number: row.number, labels: held, kind: held.length === 0 ? ("NONE" as const) : ("MANY" as const) }];
  });
}

/**
 * ABSENCE IS NOT PROOF: a `createdAt` that is missing or does not parse is NOT "new", so a malformed read judges the row and never hides it. The age is read as
 * a distance, so a host clock a few seconds behind GitHub's does not turn a filing into a finding; a `createdAt` further than the grace from `now` either way is judged.
 * @param row the open row being judged
 * @param row.createdAt ABSENCE IS NOT PROOF: a `createdAt` that is missing or does not parse is NOT "new", so a malformed read judges the row and never hides it.
 * @param now epoch ms; absent means no row is excused
 */
function isBeingFiled(row: { createdAt?: string; }, now: number | undefined) {
  if (now === undefined) return false;
  const created = Date.parse(row.createdAt ?? "");
  return Number.isFinite(created) && Math.abs(now - created) < FILING_GRACE_MS;
}

/**
 * @param row the open row, read for its labels
 * @param row.labels the list of string or object with `name`
 * @returns the held state labels, in `STATE_LABELS` order
 */
function heldStatesOf(row: { labels?: (string | { name?: string; })[]; }): string[] {
  const names = new Set((row.labels ?? []).map((label) => (typeof label === "string" ? label : String(label?.name))));
  return STATE_LABELS.filter((state) => names.has(state));
}

/**
 * Pure: the open rows `stateLabelFindings` excuses at `now` -- no state label and younger than the grace. A reader that excuses a row says so (#4048): the daily table
 * counts them as `N filing, not judged`, so the exclusion is stated and never silent.
 * @param openRows the open rows to check, with their state, labels and createdAt
 * @param when the options: `now` is the clock, in epoch ms
 * @param when.now the clock a row's age is measured against
 * @returns the row numbers
 */
export function rowsBeingFiled(openRows: { number: number; state?: string; createdAt?: string; labels?: (string | { name?: string; })[]; }[], { now }: { now: number; }): number[] {
  return openRows.filter((row) => row.state !== "CLOSED" && heldStatesOf(row).length === 0 && isBeingFiled(row, now)).map((row) => row.number);
}
