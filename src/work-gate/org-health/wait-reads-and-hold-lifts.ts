/**
 * The wait reads of the org-health tick (the states of the items a wait names, and the stale waits) and the lifts the gate makes on a hold whose wait is now true.
 */
import { MAX_ROW_ORDERS_PER_TICK } from "../vocabulary.ts";
import { defaultRun, repoNow, forgetReads } from "../reads/read-memo-and-exit.ts";
import { holdExcused } from "../../pulls/pr-hold-state.ts";
import { subjectRef, subjectMention } from "../../review/review-attribution.ts";
import { readReleaseFacts, registryDistTags, remoteTagExists, umbrellaEdges } from "../held-on-satisfied-orders.ts";
import { referencesOf, waitItemOf, staleWaits, bareWaits, manualWaits, liftableHolds } from "../../holds/wait-condition.ts";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { rows } from "../../plugins/rows.ts";
import { epochOrNull, declaredRepoKeys } from "./tick-read-scope.ts";

/**
 * THE SETTER'S ORDER, one per stale wait (capped like every row order): the item, the condition that is now true, and the exact fields to
 * remove. IT IS THE `org-health` CAUSE, addressed to the setter and not to `ceo`: a cause of its own would be declared in
 * `cause-declaration.ts`, outside #2996's Region, and the profile (judgment, high) is the right one for an order to look and remove.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * chairman, 2026-10-02: a freeze ended at 06:50Z and the waits it caused stood four hours.
 * @param stale the stale waits to order, one each
 */
export function staleWaitOrders(stale: import("../../holds/wait-condition.types.ts").StaleWait[]) {
  return stale.slice(0, MAX_ROW_ORDERS_PER_TICK).map(({ item, wait, setter, remove }) => {
    const discriminator = `${subjectRef(item.repoKey, item.number)}:${wait.key}`;
    return { session: setter, cause: "org-health", subject: `stale-wait-${subjectRef(item.repoKey, item.number)}`, discriminator,
      prompt: `A WAIT YOU SET HAS OUTLIVED ITS REASON. ${subjectMention(item)} declares \`Waiting-for: ${wait.text}\` and that condition is now TRUE, `
        + `so nothing is being waited for -- and the wait still stands. REMOVE: ${remove.join("; ")}. A wait whose reason is gone is a stall, not `
        + "proof of health. If the wait should stand for "
        + "a different reason, say so by writing the new `Waiting-for:` condition on it. Unanswered, `ceo` is told after 30 minutes.",
      causeKey: `${setter}/org-health/stale-wait-order@${discriminator}` };
  });
}

/**
 * #3364: THE WAIT READ AFTER THE GATE HAS LIFTED WHAT IT CAN, so the readings and the orders see only the stale waits a session still owes. `null` stays `null`.
 * @param waits the wait read, `null` when refused
 * @param opts the clock and the release seam
 * @param opts.now the tick's clock, in epoch milliseconds
 * @param opts.release releases a hold, `releaseHoldViaModule` by default
 */
export function liftedWaits(waits: ReturnType<typeof waitTickFacts>, { now, release }: { now: number; release?: typeof releaseHoldViaModule; }) {
  return waits === null ? null : { ...waits, stale: liftResolvedHolds(waits.stale, { now, release }) };
}

/**
 * #3364: THE GATE LIFTS A HOLD WHOSE `Waiting-for: merged|closed` IS TRUE, instead of ordering a session to remove one label. Returns the stale waits that STILL
 * need a session: those `liftableHolds` leaves, and those whose release failed (so a failure falls back to today's order, as `performActions` does for a
 * refused `gh pr ready`, and says so on stderr). A lifted hold carries no label, so the next tick finds no stale wait for it.
 * #3479: a pull request of a repository the project declares is lifted too, released WITH its key; `declared` is the test's seam for which keys those are.
 * @param stale the stale waits
 * @param opts the clock and the seams
 * @param opts.now the tick's clock, in epoch milliseconds
 * @param opts.release releases one session's hold
 * @param opts.log writes a line for each lift
 * @param opts.declared the repository keys the project declares
 */
export function liftResolvedHolds(stale: import("../../holds/wait-condition.types.ts").StaleWait[], { now, release = releaseHoldViaModule, log = (line) => process.stderr.write(line), declared = declaredRepoKeys() }: { now: number; release?: typeof releaseHoldViaModule; log?: (line: string) => void; declared?: ReadonlySet<string>; }): import("../../holds/wait-condition.types.ts").StaleWait[] {
  return applyHoldLifts(liftableWaits(stale, now, declared), { release, log });
}

/**
 * agent-org#1209 (effect step): RELEASE THE HOLDS `liftableWaits` NAMED, each through `release`, and log the lifts that held. Returns the stale waits that STILL
 * need a session, which is what `liftResolvedHolds` always returned: the ones `liftableWaits` left, and the lifts whose release failed.
 * @param input the lifts to make and the waits that remain
 * @param input.lifts the holds `liftableWaits` named
 * @param input.remaining the stale waits that still need a session
 * @param opts the release and log seams
 * @param opts.release releases one session's hold
 * @param opts.log writes a line for each lift that held
 */
export function applyHoldLifts({ lifts, remaining }: { lifts: import("../../holds/wait-condition.types.ts").HoldLift[]; remaining: import("../../holds/wait-condition.types.ts").StaleWait[]; }, { release = releaseHoldViaModule, log = (line) => process.stderr.write(line) }: { release?: typeof releaseHoldViaModule; log?: (line: string) => void; } = {}): import("../../holds/wait-condition.types.ts").StaleWait[] {
  const failed = lifts.filter(({ item, holders }) => !holders.map((session) => release(item.number, session, item.repoKey)).every(Boolean));
  for (const { item, holders } of lifts.filter((lift) => !failed.includes(lift))) log(`DID lift-hold pr-${subjectRef(item.repoKey, item.number)} (${holders.join(", ")}) -- its Waiting-for is true; no session woken\n`);
  return [...remaining, ...failed.flatMap((failedLift) => failedLift.stale)];
}

/**
 * #3364: RELEASE ONE SESSION'S HOLD THROUGH THE MODULE THAT OWNS IT, `pr-hold.ts --release`, which removes the label AND re-arms a pull request that carried
 * `rearm-on-release` (a bare label removal leaves it unarmed: "Lifting a hold does not arm"). A child process rather than an import, because the module is a
 * CLI whose `main` runs on load. Exit `0` is DONE; `2` (released but the re-arm could not be proven) is NOT done, so the order still goes to a session.
 * #3479: `repoKey` AIMS IT at the pull request's repository, and the first repository's call is exactly what it was (no flag).
 * agent-org#1145: the child's `gh` writes are not seen by the read memo (`defaultRun` forgets only the writes it makes itself), so a read of this pull request
 * after the release is asked again. The memo is forgotten whether the release exited `0` or not: a `2` or a crash may still have written the label.
 * @param number the pull request's number
 * @param session the session whose hold is released
 * @param repoKey the pull request's repository key, when it is not the primary's
 * @returns whether the release reported done
 */
export function releaseHoldViaModule(number: number, session: string, repoKey?: string): boolean {
  const aim = repoKey ? [`--repo-key=${repoKey}`] : [];
  const result = spawnSync(process.execPath, [PR_HOLD_ENTRY, String(number), `--session=${session}`, "--release", ...aim], { encoding: "utf8" });
  forgetReads();
  if (result.status !== 0) process.stderr.write(`COULD NOT lift hold:${session} on pr-${subjectRef(repoKey, number)} (exit ${result.status}): ${String(result.stderr).trim()}\n`);
  return result.status === 0;
}

const PR_HOLD_ENTRY = fileURLToPath(new URL("../../pulls/pr-hold.ts", import.meta.url));

/**
 * agent-org#1209 (read step): WHICH STALE WAITS THE GATE MAY LIFT, from the wait read alone. Nothing is released here, so a rehearsal that reads tells nothing
 * to the pull requests; `applyHoldLifts` is the step that releases what this names.
 * @param stale the stale waits
 * @param now the tick's clock, in epoch milliseconds
 * @param declared the repository keys the project declares
 */
export function liftableWaits(stale: import("../../holds/wait-condition.types.ts").StaleWait[], now: number, declared: ReadonlySet<string> = declaredRepoKeys()): { lifts: import("../../holds/wait-condition.types.ts").HoldLift[]; remaining: import("../../holds/wait-condition.types.ts").StaleWait[]; } {
  return liftableHolds(stale, now, declared);
}

/**
 * WHAT THE TICK'S WAIT READ SAYS TO THE REST OF IT: whether a hold still excuses (`undefined` when the read was refused, which leaves the label's own excuse
 * as it was) and the waits that stand although their condition is true.
 * @param waits the wait read, `null` when refused
 * @param now the tick's clock, in epoch milliseconds
 */
export function waitStanding(waits: ReturnType<typeof waitTickFacts>, now: number) {
  if (waits === null) return { holdStands: undefined, stale: [] };
  return { holdStands: (pr: any) => holdExcused(pr, { facts: waits.facts, now }), stale: waits.stale };
}

/**
 * #2996: EVERY WAIT THE OPEN ROWS AND PULL REQUESTS DECLARE, RE-READ AGAINST WHAT THEY WAIT FOR: the facts, the waits that stand although
 * their condition is true, the ones that name no reason, and the count that say `manual`. `null` when either list was refused.
 * #4005: THE RELEASE FACTS a wait names (a dist-tag, a tag) ARE READ HERE TOO, once each, and `umbrella` is the `ready` rows held by an edge onto a multi-done-when row that
 * names no condition. `readers` is the test's seam for the registry and the remote.
 * @param input the reads and the clock
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.run runs a `gh` command
 * @param input.readers the registry and remote seams for release facts
 */
export function waitTickFacts({ prsRead, openRowsRead, now, run = defaultRun, readers = { distTags: registryDistTags, tagExists: (tag) => remoteTagExists(tag, { run, repo: repoNow }) } }: {
        prsRead: any[] | null; openRowsRead: any[] | null; now: number; run?: (args: string[]) => string;
        readers?: import("../held-on-satisfied-orders.ts").ReleaseReaders;
    }) {
  if (prsRead === null || openRowsRead === null) return null;
  const items = [...prsRead.map((pr) => waitItemOf(pr, "pr")), ...openRowsRead.map((row) => waitItemOf(row, "row"))];
  const facts = { ...readWaitFacts({ items, open: [...prsRead, ...openRowsRead], run }), releases: readReleaseFacts({ items, readers }) };
  return { facts, stale: staleWaits({ items, facts, now }), bare: bareWaits({ items, now }), manual: manualWaits({ items, now }), umbrella: umbrellaEdges({ items }) };
}

/**
 * WHAT THE WAITS' CONDITIONS REFER TO. An item in the open lists the tick already holds is read from them (open, with its labels); any other is
 * one `gh api` call, up to `MAX_WAIT_READS`. A reference neither held nor read is left OUT of the facts, which `conditionHolds` calls unknown.
 * @param input the wait items, the open lists and the runner
 * @param input.items the wait items to read the conditions of
 * @param input.open the open pull requests and rows the tick holds
 * @param input.run runs a `gh` command
 * @param input.limit the most references read with one `gh api` call each
 */
export function readWaitFacts({ items, open, run, limit = MAX_WAIT_READS }: { items: import("../../holds/wait-condition.types.ts").WaitItem[]; open: any[]; run: (args: string[]) => string; limit?: number; }): import("../../holds/wait-condition.types.ts").WaitFacts {
  return readRefFacts({ refs: referencesOf(items), open, run, limit });
}

/**
 * #2997: THE FACTS FOR A LIST OF REFERENCES, whoever named them -- a wait (#2996) or a ruling's check. The lookup is `readWaitFacts`'s own: the open lists first,
 * then one `gh api` call each up to `limit`; a reference neither held nor read is left OUT, which `conditionHolds` calls unknown.
 * An item of another repository is keyed `owner/repo#n`, so `#148` of one repository cannot answer for `#148` of another.
 * @param input the references to read and the lists the tick holds
 * @param input.refs the references, each with its key, repository and number
 * @param input.open the open pull requests and rows the tick holds
 * @param input.run runs a `gh` command
 * @param input.limit the most references read with one `gh api` call each
 */
export function readRefFacts({ refs, open, run, limit = MAX_WAIT_READS }: { refs: { key: string; repo: string | null; number: number; }[]; open: any[]; run: (args: string[]) => string; limit?: number; }): import("../../holds/wait-condition.types.ts").WaitFacts {
  const factOf = refFactReader(knownRefsOf(open), { run, limit });
  const items_: Record<string, import("../../holds/wait-condition.types.ts").RefFact> = {};
  for (const ref of refs) {
    const fact = factOf(ref);
    if (fact) items_[ref.key] = fact;
  }
  return { items: items_ };
}

/**
 * How many referenced items one tick reads that the open lists do not already hold. A BOUND ON THE API SPEND, NOT A TARGET: a wait cites a
 * few anchors, and the incident that filed #2996 had about ten. A reference past the bound is simply unread -- an unknown, never closed.
 */
export const MAX_WAIT_READS = 30;

type OpenRefs = Parameters<typeof readRefFacts>[0]["open"];

function knownRefsOf(open: OpenRefs): Record<string, import("../../holds/wait-condition.types.ts").RefFact> {
  const known: Record<string, import("../../holds/wait-condition.types.ts").RefFact> = {};
  for (const raw of open) known[raw.repoKey && raw.repo ? `${raw.repo}#${Number(raw.number)}` : `#${Number(raw.number)}`] = { state: "open", labels: (raw.labels ?? []).map((label: any) => String(label?.name ?? label)),
    resolvedAt: null, changedAt: epochOrNull(raw.updatedAt) };
  return known;
}

function refFactReader(known: Record<string, import("../../holds/wait-condition.types.ts").RefFact>, { run, limit }: { run: (args: string[]) => string; limit: number; }) {
  let spent = 0;
  return (ref: { key: string; repo: string | null; number: number; }): import("../../holds/wait-condition.types.ts").RefFact | null => {
    if (Object.hasOwn(known, ref.key)) return known[ref.key];
    return spent++ < limit ? readWaitRef(ref, run) : null;
  };
}

/**
 * ONE REFERENCED ITEM'S STATE, or `null` when it could not be read: NEVER "closed" -- a refused read says nothing about the item.
 * @param ref the referenced item: its repository, `null` for the home one, and its number
 * @param ref.repo the repository, `null` for the home one
 * @param ref.number the item's number
 * @param run runs a `gh` command
 */
export function readWaitRef(ref: { repo: string | null; number: number; }, run: (args: string[]) => string = defaultRun) {
  try {
    return refFactOf(rows().waitRefOf({ repo: ref.repo ?? repoNow(), number: ref.number, run }));
  } catch {
    return null;
  }
}

/**
 * One item as `gh api repos/<r>/issues/<n>` states it, as a `RefFact`, or `null` for a state it does not know. `merged_at` is on a PULL
 * REQUEST's issue record only, and it is what tells a merge from a close.
 * @param raw the item's record as `gh api` returns it
 */
export function refFactOf(raw: any): import("../../holds/wait-condition.types.ts").RefFact | null {
  const labels = (raw?.labels ?? []).map((label: any) => String(label?.name ?? label));
  const changedAt = epochOrNull(raw?.updated_at);
  if (raw?.state === "open") return { state: "open", labels, resolvedAt: null, changedAt };
  if (raw?.state !== "closed") return null;
  return { state: raw.merged_at ? "merged" : "closed", labels, resolvedAt: epochOrNull(raw.merged_at) ?? epochOrNull(raw.closed_at), changedAt };
}
