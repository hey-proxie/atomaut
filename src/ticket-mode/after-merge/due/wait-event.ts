// @ts-check
/**
 * The event a postponed After-merge check waits for (HEY-469): how a verifier run names it, the words it is told in, and which checks it makes due before their `dueAt`. All PURE.
 */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { canonicalPull, isSamePull } from "../../board-view/pull-url.ts";
import { PULL_REQUEST_URL } from "../../wait-on/wait-parse.ts";
import type { CheckRecord, ChecksFile } from "../check-record.types.ts";
import type { Merge } from "./installed.types.ts";
import type { EventFacts, WaitingOnEvent, WaitsFor } from "./wait-event.types.ts";

/** The sentence a `waitsFor` that is not one is refused with. */
export const WAITS_FOR_SHAPE = 'its read-again outcome\'s `waitsFor` is not one: give { "pullRequest": "https://github.com/<owner>/<repo>/pull/<n>", "until": "merged" } (or "released"), or leave it out';

const UNTILS: ReadonlySet<unknown> = new Set(["merged", "released"]);

const isAddress = (url: unknown): url is string => typeof url === "string" && PULL_REQUEST_URL.test(url);

/** The `waitsFor` an outcome wrote as `raw`, or null when it is not one. */
export function waitsForOf(raw: unknown): WaitsFor | null {
  const { pullRequest, until } = (raw ?? {}) as Readonly<Record<string, unknown>>;
  return isAddress(pullRequest) && UNTILS.has(until) ? { pullRequest, until: until as WaitsFor["until"] } : null;
}

/** The key an event is remembered under once it has made a check due: the `pullRequest` in one spelling, and what was waited for (`until`). */
export const waitKey = ({ pullRequest, until }: WaitsFor): string => `${canonicalPull(pullRequest)} ${until}`;

/** What is waited for (`until`, of the `pullRequest`), in words: `a11ign/screenreader-worker#232 to merge`. */
export function waitWords({ pullRequest, until }: WaitsFor): string {
  const [, repository, number] = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(pullRequest) ?? [];
  return until === "merged" ? `${repository}#${number} to merge` : `a release of ${repository} that holds #${number}`;
}

/** Whether `check` is an open `agent` check that waits for an event before its `dueAt` at `now`. */
export const isAwaitingEvent = (check: CheckRecord, now: number): check is WaitingOnEvent =>
  check.state === "open" && check.runner === "agent" && check.waitsFor !== undefined && check.dueAt !== undefined && check.dueAt > now;

/** The merge of the pull request at `url` among `merges`, one that names its commit before one that does not. */
export function mergeAmong(merges: readonly Merge[], url: string): Merge | undefined {
  const same = merges.filter((merge) => isSamePull(merge.url, url));
  return same.find((merge) => merge.commit !== undefined) ?? same[0];
}

/** The merges, as `mergeOf` finds them, whose release a check of `file` waits for at `now`, which the release reading is asked about. */
export const awaitedReleases = (file: ChecksFile, mergeOf: EventFacts["mergeOf"], now: number): Merge[] =>
  Object.values(file.checks).filter((check) => isAwaitingEvent(check, now)).flatMap((check) => {
    const merge = check.waitsFor.until === "released" ? mergeOf(check.waitsFor.pullRequest) : undefined;
    return merge === undefined ? [] : [merge];
  });

/** `file` with each check whose event has happened, by `facts`, due at `now`; `file` itself when none has. */
export function dueByEvent(file: ChecksFile, facts: EventFacts, now: number): ChecksFile {
  const due = Object.values(file.checks).filter((check) => isAwaitingEvent(check, now)).filter((check) => hasHappened(check.waitsFor, facts));
  if (due.length === 0) return file;
  return { checks: { ...file.checks, ...Object.fromEntries(due.map((check) => [check.id, woken(check, now)])) } };
}

/** Whether the event has happened: the `pullRequest` merged, as `mergeOf` finds it, and for a `released` wait (`until`) `isReleased` says a release holds it. */
function hasHappened({ pullRequest, until }: WaitsFor, { mergeOf, isReleased }: EventFacts): boolean {
  const merge = mergeOf(pullRequest);
  return merge !== undefined && (until === "merged" || isReleased(merge));
}

/** `check` due at `now` because its event happened, which is remembered so the same event never does it twice. */
function woken(check: WaitingOnEvent, now: number): CheckRecord {
  const { times = 0, why = "", woke = [] } = check.readAgain ?? {};
  return { ...withoutKeys(check, "waitsFor"), dueAt: now, readAgain: { times, why, woke: [...woke, waitKey(check.waitsFor)] } };
}
