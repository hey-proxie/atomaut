/**
 * Pure: the orders come from the list handed in, and nothing here reads gh, git or herdr.
 */
import { createHash } from "node:crypto";
import { subjectMention, subjectRef } from "../review/review-attribution.ts";
import { holdersOf } from "../pulls/pr-hold-state.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { isAcceptancePath } from "../specs/acceptance-file.ts";
import { waitItemOf, declaredWaitsOf } from "../holds/wait-condition.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { labelsOf, sessionOf } from "./vocabulary.ts";
import { ownerOfPr, DEAD_OWNER_FALLBACK } from "./pr-orders/pr-gate-readings.ts";
import { mergeCandidates, reviewStateOf, REVIEW_STATE } from "./pr-state.ts";
import type { Compared, Overlap, OrderSay, OwnerFlags, RecheckFlag, SharedFileOrder, SharedFileOrdersOptions, WhatItSaysOptions } from "./shared-file-orders.types.ts";

/** Where an order goes when nobody can be named as the later pull request's owner (the row's ruling; `ownerOfPr`'s own last rung is `ceo`). */
const NO_OWNER_SESSION = "product-manager";
/**
 * The flag for the three re-checks below. The caller reads it from `machinery-canary.json` and passes it as `recheck`; off, the default, keeps the ordering exactly as it was.
 */
export const RECHECK_FLAG = "holds.recheck";
/**
 * Changeset and acceptance files are excluded on both sides: every pull request adds its own, so a shared name is no shared change.
 *
 * @param path the changed file's path
 */
const isChangeset = (path: string) => path.startsWith(".changeset/") || isAcceptancePath(path);
const HASH_LENGTH = 10;

/**
 * @param prs the pull requests whose changed files are compared for overlap
 * @param say the diagnostic for a pull request left out; the gate's stderr by default
 * @param options the recheck choice, handed to `ordersWithin`
 * @param options.recheck `RECHECK_FLAG` is on: the sequencing is read against the pull requests' current state, see `ordersWithin`
 */
// eslint-disable-next-line unicorn/prefer-options-parameter, unicorn/prefer-default-parameters -- `say` stays positional because `pr-orders.ts` passes `undefined` in its slot (outside this chunk), and `prs` falls back with `??` because a null list must read as empty, which a default parameter does not do
export function sharedFileOrders(prs: any[], say: OrderSay = (line) => process.stderr.write(line), { recheck = false }: SharedFileOrdersOptions = {}): SharedFileOrder[] {
  const compared = (prs ?? []).flatMap((pr) => comparedOf(pr, say));
  return groupByRepository(compared).values().toArray().flatMap((group) => ordersWithin(group, { recheck }));
}

/**
 * A pull request whose file list is not the whole of its files is left out and said so, because an overlap hidden in the files that did not come back must never read as a clean pair. A pull request that `readPrs` never read is left out without a word, since nothing was asked of it.
 *
 * @param pr the pull request, as `readPrs` gives it
 * @param say the diagnostic for a pull request left out
 * @returns none when the list is not the whole of the pull request's files
 */
function comparedOf(pr: any, say: OrderSay): Compared[] {
  if (!pr || !Number.isSafeInteger(Number(pr.number)) || !Array.isArray(pr.files)) return [];
  const paths = pr.files.map((f: any) => String(f?.path ?? f));
  if (!Number.isSafeInteger(Number(pr.changedFiles)) || paths.length !== Number(pr.changedFiles)) {
    say(`work-gate: ${subjectMention(pr)} lists ${paths.length} files, not the ${pr.changedFiles} it reports -- left out of the shared-file comparison, which is NOT a reading of "no overlap" (#3480)\n`);
    return [];
  }
  return [{ pr, files: new Set(paths.filter((p: string) => !isChangeset(p))) }];
}

function groupByRepository(compared: Compared[]) {
  const groups: Map<string, Compared[]> = new Map();
  for (const entry of compared) {
    const key = String(entry.pr.repoKey ?? "");
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  return groups;
}

/**
 * Ahead is the lower number: a pull request number is handed out at creation and only grows, so it needs no timestamp that an edit could move.
 *
 * @param group one repository's pull requests
 * @param options the one choice this pass makes
 * @param options.recheck `RECHECK_FLAG` on: the sequencing is read against the current state every tick, so it cannot go stale. (2) an approved, green pull request is ahead of an overlapping one whatever its number; (1) a hold whose overlap has gone is released; and (3) a DIRTY pull request is told to rebase, which `orderFor` says. Off: ahead is the lower number, and a hold is never looked at again.
 */
function ordersWithin(group: Compared[], { recheck }: RecheckFlag) {
  const ascending = group.toSorted((a, b) => rankOf(a, { recheck }) - rankOf(b, { recheck }) || Number(a.pr.number) - Number(b.pr.number));
  return ascending.flatMap((later, index) => sequenceOrdersFor(later, ascending.slice(0, index), { recheck }));
}

function sequenceOrdersFor(later: Compared, earlier: Compared[], { recheck }: RecheckFlag) {
  const overlaps = earlier.map((ahead) => overlapOf(ahead, later)).filter((o) => o !== null);
  const unsequenced = (overlaps as Overlap[]).filter((o) => !sequencedBehind(later.pr, o.ahead.pr));
  const released = recheck ? earlier.filter((ahead) => overlapOf(ahead, later) === null && sequencedBehind(later.pr, ahead.pr)) : [];
  return [
    ...(unsequenced.length === 0 ? [] : [orderFor(later.pr, unsequenced, { recheck })]),
    ...(released.length === 0 ? [] : [releaseOrderFor(later.pr, released)]),
  ];
}

/**
 * 0 sorts ahead: with the flag on, an approved, green pull request; otherwise every pull request is one rank and the number decides.
 *
 * @param entry the pull request and its files
 * @param options the one choice this pass makes
 * @param options.recheck whether `RECHECK_FLAG` is on
 */
const rankOf = (entry: Compared, { recheck }: RecheckFlag) => (recheck && isApprovedAndGreen(entry.pr) ? 0 : 1);

/**
 * GitHub's approval, and the gate's own "can go first" reading of this pull request (`mergeCandidates`: not a draft, not held, its checks
 * settled green, not conflicting). The rollup is read in `pr-state.ts`, not here, because the red-state rule asks for it there.
 *
 * @param pr the pull request
 */
function isApprovedAndGreen(pr: any): boolean {
  return reviewStateOf(pr).code === REVIEW_STATE.APPROVED && mergeCandidates([pr]).length === 1;
}

function overlapOf(ahead: Compared, later: Compared): Overlap | null {
  const shared = [...later.files].filter((path) => ahead.files.has(path)).toSorted(compareCodeUnits);
  return shared.length === 0 ? null : { ahead, shared };
}

/**
 * Whether `pr` is held AND declares it waits for `ahead` to merge. A bare `#n` names the pull request's OWN repository (`declaredWaitsOf`). Both facts are needed, because a label with no wait is a hold nobody can lift, and a wait with no label holds nothing.
 *
 * @param pr the pull request that may be held
 * @param ahead the pull request it may be waiting for
 */
function sequencedBehind(pr: any, ahead: any) {
  if (holdersOf(labelsOf(pr)).length === 0) return false;
  const { waits } = declaredWaitsOf(waitItemOf(pr, "pr"));
  return waits.some((w) => w.state === "merged" && w.number === Number(ahead.number) && (w.repo ?? null) === (ahead.repo ?? null));
}

/**
 * It is filed under `pr-merge-conflict`, since its audience and its remedy, a rebase, are that cause's; the key says `shares`, so it never collides with a conflicted head's. An ownerless pull request is held by the session that takes it, so its remedy names `<its-owner>`.
 *
 * @param pr the pull request the order is for
 * @param overlaps the overlaps with the pull requests ahead, each with the ahead one and the files they share
 * @param options the sequencing's options
 * @param options.recheck a DIRTY pull request is told to rebase NOW, not to hold, and an approved one ahead of it is named as such
 */
function orderFor(pr: any, overlaps: Overlap[], { recheck }: RecheckFlag) {
  const { session: labelled, source } = ownerOfPr(pr);
  const owner = ownerFlagsOf(source);
  const session = owner.unowned ? NO_OWNER_SESSION : labelled;
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const digest = createHash("sha1").update(overlaps.map(keyPart).join(";")).digest("hex").slice(0, HASH_LENGTH);
  const dirty = recheck && pr.mergeStateStatus === "DIRTY";
  const what = whatItSays(pr, overlaps, { recheck, dirty });
  const then = dirty ? rebaseNow(pr, overlaps) : remedy(pr, overlaps, owner.unowned ? "<its-owner>" : session);
  return { session, ...fallbackOf(session, what, then), cause: "pr-merge-conflict", subject: ref, discriminator: `shares-${digest}`,
    prompt: `${what}${ownerSentence(pr, owner)} ${then}`, causeKey: `${session}/pr-merge-conflict/${ref}/shares/${digest}` };
}

function ownerFlagsOf(source: string) {
  return { unowned: source === "ceo", byBot: source === "dependency-bot", byChairman: source === "chairman-author", ownerGone: source === "owner-gone" };
}

/**
 * A hold whose overlap has gone: the hold and its `Waiting-for: merged` were written for files the two pull requests shared, and they no longer share one, so the owner releases the hold. This order does not hold anything itself: only the session that put the label and the wait on lifts them.
 *
 * @param pr the held pull request
 * @param aheads the pull requests it was held behind, with no overlap left
 */
function releaseOrderFor(pr: any, aheads: Compared[]) {
  const { session: labelled, source } = ownerOfPr(pr);
  const session = source === "ceo" ? NO_OWNER_SESSION : labelled;
  const ref = `pr-${subjectRef(pr.repoKey, pr.number)}`;
  const digest = createHash("sha1").update(aheads.map(({ pr: ahead }) => `released:${ahead.number}`).join(";")).digest("hex").slice(0, HASH_LENGTH);
  const named = aheads.map(({ pr: ahead }) => subjectMention(ahead)).join(", ");
  const what = `${subjectMention(pr)} is held behind ${named} (\`Waiting-for: merged\`), but it no longer shares an open file with ${aheads.length === 1 ? "it" : "them"}, so the hold is not a sequence any more. `;
  const then = `Release the hold: \`pnpm run pr:release ${pr.number}${pr.repoKey ? ` --repo-key=${pr.repoKey}` : ""} --session=${session}\`, and write on the pull request that the files it shared are no longer shared, which a release by another session needs.`;
  return { session, ...fallbackOf(session, what, then), cause: "pr-merge-conflict", subject: ref, discriminator: `released-${digest}`,
    prompt: `${what}${then}`, causeKey: `${session}/pr-merge-conflict/${ref}/released/${digest}` };
}

/**
 * The fallback an order to a session that may have ENDED carries: a dead owner's order reaches a live reader, once, as the other orders do.
 *
 * @param session the session the order goes to
 * @param what the order's account of the pull requests
 * @param then the remedy the order ends in
 */
function fallbackOf(session: string, what: string, then: string) {
  return session === DEAD_OWNER_FALLBACK ? {}
    : { fallback: DEAD_OWNER_FALLBACK, fallbackOnlyIfAbsent: true,
      fallbackPrompt: `${what}Its owner, \`${session}\`, NO LONGER EXISTS (no workspace carries that label), so this order reached you: put the label of a session that can act on it, then ${then}` };
}

/**
 * @param overlap what the key is made of: the pull request ahead and the files, so a file the later one adds is a new order
 * @param overlap.ahead the pull request ahead in the sequence
 * @param overlap.shared the files the two pull requests share
 */
const keyPart = ({ ahead, shared }: Overlap) => `${ahead.pr.number}:${shared.join(",")}`;

/**
 * An ahead pull request that is ahead because it is approved and green says so; the number is not the reason then.
 *
 * @param pr the pull request the order is for
 * @param overlaps the overlaps with the pull requests ahead
 * @param options the flags the text depends on
 * @param options.recheck whether `RECHECK_FLAG` is on
 * @param options.dirty whether GitHub reports the pull request `DIRTY`
 */
function whatItSays(pr: any, overlaps: Overlap[], { recheck, dirty }: WhatItSaysOptions) {
  const why = (ahead: any) => (recheck && isApprovedAndGreen(ahead) !== isApprovedAndGreen(pr) ? "approved and green, so it goes first" : "opened first");
  const lines = overlaps.map(({ ahead, shared }) => `  ${subjectMention(ahead.pr)}, which is ahead of it (${why(ahead.pr)}), on ${shared.map((p) => `\`${p}\``).join(", ")}`);
  return `${subjectMention(pr)} changes files that ${overlaps.length === 1 ? "another open pull request also changes" : `${overlaps.length} open pull requests also change`}:\n${lines.join("\n")}\n`
    + (dirty ? "" : "Whichever merges second conflicts with the first, and today nothing says so until GitHub reports `DIRTY`, after the first has merged. ");
}

/**
 * A pull request GitHub reports DIRTY against `main` is already conflicting, and holding it never saves its rebase, so the order says
 * rebase now. It names the files it shares with the pull requests ahead, which are where the rebase will meet them.
 *
 * @param pr the DIRTY pull request
 * @param overlaps the overlaps with the pull requests ahead
 */
function rebaseNow(pr: any, overlaps: Overlap[]) {
  const files = [...new Set(overlaps.flatMap(({ shared }) => shared))].map((p) => `\`${p}\``).join(", ");
  const ahead = overlaps.map(({ ahead }) => subjectMention(ahead.pr)).join(", ");
  return `Rebase onto \`main\` now and push: GitHub reports ${subjectMention(pr)} \`DIRTY\` against \`main\`, and a hold behind ${ahead} would not save that rebase, so do not hold it. `
    + `Resolve ${files} as you go, the files it shares with ${ahead}.`;
}

function ownerSentence(pr: any, { unowned, byBot, byChairman, ownerGone }: OwnerFlags) {
  if (byBot) return "A dependency bot opened it and no session works such a pull request, so the sequencing is yours (#4624).";
  if (byChairman) return "The chairman opened it and no session works it, so the sequencing is yours (agent-org#950).";
  if (ownerGone) return `Its \`${SESSION_PREFIX}\` label names \`${sessionOf(pr)}\`, which has ENDED, and the row it closed is closed, so the sequencing is yours to route: re-lane it (\`${SESSION_PREFIX}<name>\` on the PR), or close it (#4644).`;
  if (!unowned) return "It is yours (its session label, or the row it closes, names you), so the sequencing is yours.";
  return `IT HAS NO OWNER: no \`${SESSION_PREFIX}\` label of a live session, no live session holding a row it closes or its branch \`${pr.headRefName}\` names, and no live session stamped its worktree. `
    + `You are the first reader for process, so put the label of a session that can act on it (\`${SESSION_PREFIX}<name>\`), then take the remedy below.`;
}

function remedy(pr: any, overlaps: Overlap[], session: string) {
  const waits = overlaps.map(({ ahead }) => `\`Waiting-for: merged ${subjectMention(ahead.pr)}\``).join(", ");
  const key = pr.repoKey ? ` --repo-key=${pr.repoKey}` : "";
  const hold = `pnpm run pr:hold ${pr.number}${key} --session=${session} --until="merged ${subjectMention(overlaps[0].ahead.pr)}"`;
  const more = overlaps.length === 1 ? "" : ` \`pr:hold\` takes one \`--until\`, so for the rest edit the hold's marker comment to carry one \`Waiting-for:\` line per pull request ahead (${waits}).`;
  return "Do not rebase onto `main` yet and do not ask for a review; hold behind it "
    + `(${waits}) and rebase once, after it merges: \`${hold}\`.${more} A hold with the label and the wait is sequenced and is not reported again.`;
}
