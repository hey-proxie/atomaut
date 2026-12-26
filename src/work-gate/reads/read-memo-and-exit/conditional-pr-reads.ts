/** The open pull requests read through the kept details, so that only the ones that changed are asked of GraphQL. */
import { partitionUnchanged, seenOf } from "../../../gh/gh-conditional.ts";
import { pullViewArguments } from "../../../ticket-port/conditional-reads.ts";
import { listOpenPrs, listPoints } from "./conditional-reads.ts";
import type { Listed } from "./conditional-reads.types.ts";
import type { GhRun } from "../../index.types.ts";
import type { KeptOrAskedInput, PrReadsInput, ReadWholeInput } from "./conditional-pr-reads.types.ts";
import { KEPT_READ_MAX_AGE_MS, readKept, saveKept, said } from "./kept-reads-store.ts";
import type { KeptPr, KeptRepository } from "./kept-reads-store.types.ts";
import { prFields, readPrsAsListed, withChecksPending } from "./open-pr-listing.ts";
import { withPagedFiles } from "./paged-pr-files.ts";

/**
 * `true` when a kept detail can no longer be trusted: a check still running, or old enough that nothing but time could have changed it.
 * @param kept the kept pull request, with the time it was read
 * @param now the clock in milliseconds
 */
const isStillMoving = (kept: KeptPr, now: number): boolean => now - kept.readAt >= KEPT_READ_MAX_AGE_MS || withChecksPending([kept.pr])[0].checksPending;

const isDetailOf = (kept: KeptPr | undefined): kept is KeptPr =>
  kept !== undefined && typeof kept.pr?.number === "number" && typeof kept.pr.headRefOid === "string" && typeof kept.pr.updatedAt === "string" && Number.isFinite(kept.readAt);

/**
 * The open pull requests, asked of GraphQL only for those that CHANGED. A read that cannot be made conditionally is read as the gate always has; `null` is REFUSED, never empty (#1286).
 * Reading the changed ones one by one costs a point each, so a list that would cost no more than that is read whole (`listPoints`): below twenty open
 * pull requests that is any change at all, and the saving is the tick on which NOTHING changed.
 * @param options the run and the conditional reader of the read, one field each below
 * @param options.run how `gh` is run
 * @param options.conditional the conditional reader for the repository
 */
export function conditionalPrs({ run, conditional }: PrReadsInput): any[] | null {
  try {
    return conditionalListedPrs({ run, conditional });
  } catch (error) {
    process.stderr.write(`NOTE: the conditional read of ${conditional.repo}'s pull requests failed (${said(error)}); read as the gate always has\n`);
    return readPrsAsListed(run);
  }
}

function conditionalListedPrs({ run, conditional }: PrReadsInput): ReturnType<typeof conditionalPrs> {
  const listed = listOpenPrs(conditional);
  if (listed === null) return readPrsAsListed(run);
  return listed.length === 0 ? [] : keptOrAsked({ run, conditional, listed });
}

/**
 * Asks the views of the pull requests that moved and keeps them. Every view is asked before any is kept, so a rehearsal names them all for the batch; a stand-in view
 * has no value to keep or to return, so the read answers `[]` and keeps nothing.
 * @param options the run, the conditional reader and the open pull requests read from the listing
 * @param options.run how `gh` is run
 * @param options.conditional the conditional reader for the repository
 * @param options.listed the open pull requests' number, head and `updatedAt`, from the listing
 */
function keptOrAsked({ run, conditional, listed }: KeptOrAskedInput): any[] | null {
  const { dir, now, repo } = conditional;
  const all = readKept(dir);
  const held = Object.fromEntries(Object.entries(all[repo]?.prs ?? {}).filter(([, kept]) => isDetailOf(kept)));
  const mustRead = mustReadOf(listed, held, now);
  if (mustRead.size >= listPoints(listed.length)) return readWholeAndKeep({ run, conditional, all });
  const fresh = viewsOf(mustRead, run);
  if (fresh.values().toArray().includes(null)) return [];
  const prs = listed.map(({ number }) => fresh.get(number) ?? held[number].pr);
  keepPrs({ dir, now, repo, all, held, fresh, prs });
  return withPagedFiles(prs, { run });
}

function mustReadOf(listed: Listed[], held: Record<string, KeptPr>, now: number): Set<number> {
  const { reread, unchanged } = partitionUnchanged(listed, seenOf(Object.values(held).map((kept) => kept.pr)));
  return new Set([...reread, ...unchanged.filter((pr) => isStillMoving(held[pr.number], now))].map((pr) => pr.number));
}

function viewsOf(numbers: Set<number>, run: GhRun): Map<number, ReturnType<typeof viewPr>> {
  const fresh = new Map<number, ReturnType<typeof viewPr>>();
  for (const number of numbers) fresh.set(number, viewPr(number, run));
  return fresh;
}

function keepPrs({ dir, now, repo, all, held, fresh, prs }: { dir: string; now: number; repo: string; all: Record<string, KeptRepository>; held: Record<string, KeptPr>; fresh: Map<number, ReturnType<typeof viewPr>>; prs: ReturnType<typeof viewPr>[]; }): void {
  saveKept(dir, { ...all, [repo]: { ...all[repo], prs: Object.fromEntries(prs.map((pr) => [pr.number, { readAt: fresh.has(pr.number) ? now : held[pr.number].readAt, pr }])) } });
}

/**
 * One pull request's detail, with the fields the open list asks (so a view and a list can never disagree about shape). `gh pr view` answers an object, so a list is a
 * stand-in (the first wave's `[]`) and reads as no answer.
 * @param number the pull request's number
 * @param run how `gh` is run
 */
function viewPr(number: number, run: GhRun): any {
  const pullArguments = pullViewArguments(number, prFields());
  const pr = JSON.parse(run(pullArguments));
  if (Array.isArray(pr)) return null;
  if (pr?.number !== number) throw new Error(`gh pr view ${number} answered something else`);
  return pr;
}

/**
 * The whole list, as always asked, and kept unless it came back EMPTY: it is reached only when the REST listing named pull requests, so an empty answer
 * is a refusal's cousin or the rehearsal's `[]`, and keeping it would erase every detail already held. A partial one is safe to keep, because each kept
 * detail is checked against the listing by number, head and `updatedAt` before it is trusted.
 * @param input the run, the conditional reader and every repository's kept details, one field each below
 * @param input.run how `gh` is run
 * @param input.conditional the conditional reader for the repository
 * @param input.conditional.dir the state directory the validators are kept in
 * @param input.conditional.now the clock in milliseconds
 * @param input.conditional.repo the repository
 * @param input.all every repository's kept details, as `readKept` returned them
 */
function readWholeAndKeep(input: ReadWholeInput): any[] | null {
  const { run, conditional: { dir, now, repo }, all } = input;
  const whole = readPrsAsListed(run);
  if (whole !== null && whole.length > 0) {
    saveKept(dir, { ...all, [repo]: { ...all[repo], prs: Object.fromEntries(whole.map((pr) => [pr.number, { readAt: now, pr }])) } });
  }
  return whole;
}
