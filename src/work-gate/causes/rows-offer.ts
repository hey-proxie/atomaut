import { subjectMention, subjectRef } from "../../review/review-attribution.ts";
import { REPO } from "../../project/project-identity.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { recordEmergencyPriority } from "../../failures/failure-recorders.ts";
import { defaultRun } from "../reads/read-memo-and-exit.ts";
import type { Yielding } from "../vocabulary.types.ts";
import { CHAIRMAN_LOGINS, CHAIRMAN_PRIORITY_LABEL, LAUNCH_PLACEHOLDER, MAX_ROW_ORDERS_PER_TICK, PRIORITY_LABEL,
  isChairmanRow, labelsOf, laneOwnerOf, sessionOf } from "../vocabulary.ts";
import { EMERGENCY_PRIORITY_LABEL, newestLabeller, readEmergencyPriority, removeExpiredEmergencyLabels } from "../cause-parts/emergency-priority-reading.ts";
import type { EmergencyIgnored, EmergencyPriorityOption } from "../cause-parts/emergency-priority-reading.types.ts";

export { EMERGENCY_PRIORITY_LABEL, EMERGENCY_PRIORITY_OFF, EMERGENCY_SETTER_LOGINS, ORG_BLOCKING_INCIDENT_KEYS, parseEmergencyPriorityOption, readEmergencyPriority, readEmergencyPriorityOption } from "../cause-parts/emergency-priority-reading.ts";
export type { EmergencyHonoured, EmergencyIgnored, EmergencyPriorityOption, EmergencyReading } from "../cause-parts/emergency-priority-reading.types.ts";
export { ENGINEER_STARTS_FILE, PRODUCT_SHARE_FLOOR, PRODUCT_SHARE_WINDOW, SHARE_LINE_FILE, SHARE_LINE_REMINDER_MS, engineerShareReads, offeredByShare, productRegionsOf, productShare, recordEngineerStarts, rowKind } from "../cause-parts/product-share-floor.ts";

/** What the offer hierarchy needs beyond the rows: who the chairman's rows are, whose label was refused, and the milestone ranking. EVERY FIELD IS OPTIONAL: absent is not asked. */
export type OfferHierarchy = {
  chairmanRows?: ReadonlySet<number>;
  /** `recorded` (#730): the gate wrote this label's ledger line, or found it written. Absent is not recorded: the order then asks `ceo` to type it. */
  ignored?: { number: number; actor: string | null; recorded?: boolean; }[];
  milestoneRanking?: readonly string[];
  /** #5032: the rows whose `priority:emergency` is HONOURED this tick -- ahead of the chairman's -- and the labels that were not. Absent is not asked. */
  emergencyRows?: ReadonlySet<number>;
  emergencyIgnored?: EmergencyIgnored[];
};

export const chairmanRowsOf = (hierarchy?: OfferHierarchy) => hierarchy?.chairmanRows;

/**
 * WHO PUT `priority:chairman` ON EACH ROW THAT CARRIES IT, read from the tracker's own history and not from the label (#4524). The newest `labeled` event decides:
 * a label taken off and put on again is a new ask, as `needs:chairman` is. Added by a login in `CHAIRMAN_LOGINS` the row is the chairman's; by anyone else it is
 * IGNORED -- said on stderr and returned for `decide` to report to `ceo`, never offered ahead of other work. A history that cannot be read FAILS CLOSED (the row is
 * not the chairman's this tick) and is said, which costs one tick on a genuine label and cannot be forged by an outage.
 * @param rows the Ready rows
 * @param run runs a tracker command and returns its text
 */
export function readChairmanPriority(rows: any[], run: (args: string[]) => string = defaultRun): { chairmanRows: Set<number>; ignored: { number: number; actor: string | null; }[]; unread: number[]; } {
  const chairmanRows = new Set<number>();
  const ignored: { number: number; actor: string | null; }[] = [];
  const unread: number[] = [];
  rows.filter((candidate) => labelsOf(candidate).includes(CHAIRMAN_PRIORITY_LABEL)).forEach((row) => recordChairmanRow(Number(row.number), run, { chairmanRows, ignored, unread }));
  for (const { number, actor } of ignored) {
    process.stderr.write(`chairman-priority: IGNORED the \`${CHAIRMAN_PRIORITY_LABEL}\` on #${number}: ${actor === null ? "no event shows who added it" : `${actor} added it, and only ${CHAIRMAN_LOGINS.join(", ")} counts`}\n`);
  }
  return { chairmanRows, ignored, unread };
}

function recordChairmanRow(number: number, run: (args: string[]) => string, { chairmanRows, ignored, unread }: { chairmanRows: Set<number>; ignored: { number: number; actor: string | null; }[]; unread: number[]; }): void {
  const reading = chairmanLabelOrUnread(number, run);
  if (reading === null) unread.push(number);
  else if (reading.actor !== null && CHAIRMAN_LOGINS.includes(reading.actor)) chairmanRows.add(number);
  else ignored.push({ number, actor: reading.actor });
}

function chairmanLabelOrUnread(number: number, run: (args: string[]) => string): { actor: string | null; } | null {
  try {
    return { actor: newestLabeller(number, run) };
  } catch (err: any) {
    process.stderr.write(`chairman-priority: could not read the history of #${number} (${String(err?.message ?? err).split("\n")[0]}); its \`${CHAIRMAN_PRIORITY_LABEL}\` is NOT honoured this tick\n`);
    return null;
  }
}

/**
 * `offerHierarchyNow`'s emergency half: the rows (Ready AND claimed, as the chairman's are, so a claimed holder's label expires too) read, the expired labels taken off, and the
 * misuse and the uses written to the ledger HERE, where the tick builds them, and never in `readEmergencyPriority`. The chairman is not told here: `messaging/sources/emergency-priority.ts` tells the chairman from the ledger line this writes.
 * @param rows the Ready rows
 * @param openRows every open row, for the claimed holders not among `rows`
 * @param options what the emergency reading takes
 * @param options.emergency the option from the host declaration
 * @param options.run runs a tracker command and returns its text
 * @param options.stateDir the directory the ledger is written in
 * @param options.now the tick's time
 */
export function emergencyHierarchyNow(rows: any[], openRows: any[], { emergency, run, stateDir, now }: { emergency: EmergencyPriorityOption; run?: (args: string[]) => string; stateDir: string; now: number; }): Pick<OfferHierarchy, "emergencyRows" | "emergencyIgnored"> {
  if (!emergency.enabled) return {};
  const seen = new Set(rows.map((row) => Number(row.number)));
  const candidates = [...rows, ...openRows.filter((row) => !seen.has(Number(row.number)))];
  const read = run ?? defaultRun;
  const reading = readEmergencyPriority(candidates, emergency, read);
  removeExpiredEmergencyLabels(reading.expired, read);
  const recorded = recordEmergencyPriority({ ignored: reading.ignored, honoured: reading.honoured, repo: REPO, stateDir, now });
  return { emergencyRows: reading.emergencyRows, emergencyIgnored: recorded.ignored };
}

/**
 * One order per unclaimed Ready row, priority rows first then oldest first, capped.
 *
 * SPLIT OUT OF `decide` for the same reason `laneBacklogOrders` was: adding lane routing took that
 * function past `local/max-physical-lines-per-function` 90. `decide` asks what the queue needs;
 * this asks which rows are on offer and to whom.
 *
 * A candidate, not a grant: `row-claim.ts` is the authority, since a gate that claimed rows would be a second writer of the claim state. One order per row lets `wake` fan several out across free engineers, and a row already woken for has a spent `causeKey`, so the same row cannot recruit a second engineer on the next tick.
 * The order names no session, because only `herdr agent list` knows who is idle, so `wake.ts` picks the body; a row routed to a lane goes to that lane's session, and `lane:any` and no lane are the engineers' pool.
 * The discriminator is the row, not the queue depth, so a claim does not rewrite the other orders' keys and re-wake an engineer for a row already offered. The spawner names the branch from the title.
 *
 * @param unclaimed the unclaimed Ready rows `partitionUnclaimed` judged actually claimable --
 *   the CLAIM_LABEL filter and the B4 filter both live there now, because the caller needs the rows
 *   this one discards (a shelved row is reported, not forgotten)
 * @param [replacing] (#3892) `branchesToReplace`'s answer. A row in it is offered with the
 *   branches named and the `--adopt` claim, and the order carries them as `replaces` for the spawner (`claimTarget`).
 * @param [hierarchy] (#4524) the order rows are offered in, and which are the chairman's. A chairman row's order carries `startFresh: true`: the spawner
 *   starts ONE fresh engineer for it above the usual pool limit when none is idle, and never more than one per such row.
 */
export function rowOrders(unclaimed: any[], replacing: Map<number, { branch: string; head: string; prs: number[]; }[]> = new Map(), hierarchy?: OfferHierarchy) {
  const orders = offerOrder(unclaimed, hierarchy).slice(0, MAX_ROW_ORDERS_PER_TICK).map((row) => rowOrderOf({ row, branches: replacing.get(Number(row.number)), hierarchy }));

  return orders;
}

function rowOrderOf({ row, branches, hierarchy }: { row: any; branches: { branch: string; head: string; prs: number[]; }[] | undefined; hierarchy?: OfferHierarchy; }) {
  const { owner, emergency, chairman } = rowTiersOf(row, hierarchy);
  return {
    ...orderHeadOf({ owner, emergency, chairman, branches }),
    subject: `row-${subjectRef(row.repoKey, row.number)}`,
    title: row.title ?? "",
    discriminator: subjectRef(row.repoKey, row.number),
    prompt: rowPrompt({ row, emergency, chairman, branches }),
    causeKey: `${owner ?? "engineers"}/ready-row-unclaimed/${subjectRef(row.repoKey, row.number)}`,
  };
}

function rowTiersOf(row: any, hierarchy?: OfferHierarchy) {
  const owner = laneOwnerOf(row);
  return { owner, emergency: owner === null && isChairmanRow(row, hierarchy?.emergencyRows), chairman: owner === null && isChairmanRow(row, chairmanRowsOf(hierarchy)) };
}

function orderHeadOf({ owner, emergency, chairman, branches }: { owner: string | null; emergency: boolean; chairman: boolean; branches: { branch: string; head: string; prs: number[]; }[] | undefined; }) {
  return {
    session: owner ?? "engineers",
    cause: "ready-row-unclaimed",
    ...(chairman || emergency ? { startFresh: true } : {}),
    ...(branches === undefined ? {} : { replaces: branches.map(({ branch, head }) => ({ branch, head })) }),
  };
}

/**
 * The order's prompt for one unclaimed row: the banner an emergency or chairman row carries, the row's title, and the claim sentence for it -- the plain claim, or the replacement's. PURE.
 * The claim names both `--branch` and `--worktree`, because the claim refuses either alone and the primary checkout refuses the work. The launch directory is filled in at delivery, not here: the gate cannot know whether the recipient has a worktree, so `wake.ts` fills `LAUNCH_PLACEHOLDER` in once it knows the recipient.
 * @param prompt what the prompt is built from
 * @param prompt.row the row on offer
 * @param prompt.emergency whether the row is an emergency row
 * @param prompt.chairman whether the row is the chairman's
 * @param prompt.branches the branches a replacement names, when `replacing` holds any
 */
function rowPrompt({ row, emergency, chairman, branches }: { row: any; emergency: boolean; chairman: boolean; branches: { branch: string; head: string; prs: number[]; }[] | undefined; }): string {
  const banner = emergency ? EMERGENCY_ROW_BANNER : chairman ? CHAIRMAN_ROW_BANNER : "";
  const title = row.title ? `: ${row.title}` : "";
  const claim = branches === undefined ? claimSentence(row) : replacementSentence(row, branches);
  return `${banner}Ready row ${subjectMention(row)} is unclaimed${title}. ${claim}\n`
    + `The claim creates that worktree for you. ${LAUNCH_PLACEHOLDER}\n`
    + "If the claim is refused because someone took it first, that is an answer: stop and say so.";
}

/**
 * How a Ready row is CLAIMED, in words. The primary project's is exactly the sentence it always was.
 *
 * A row in another tracker is NOT claimable with a bare number: `row-claim.ts claim 7` reads row 7 of the PRIMARY's tracker, so an
 * engineer that ran it for `agent-org#7` would claim the wrong row. The claim-side readers of a non-primary key are child 3b (#2617),
 * and until they exist this says so rather than handing over a command that does the wrong thing. The NAMES the claim must produce are
 * ADR 0040 decision 2's, and are given here so 3b's command and this order cannot disagree about them.
 * @param row the row on offer
 * @param row.number the row's number
 * @param row.repoKey the key of the row's tracker, empty for the primary one
 * @param row.repo the repository the row is in
 */
function claimSentence(row: { number: number; repoKey?: string; repo?: string; }) {
  if (row.repoKey === undefined || row.repoKey === "") {
    return "Claim it with "
      + `\`node packages/agent-org/src/row-claim.ts claim ${row.number} --session=<you> `
      + `--branch=agent/<slug>-${row.number} --worktree=../wt-${row.number}\` and build it there.`;
  }
  return `It is row ${row.number} of \`${row.repo}\` (key \`${row.repoKey}\`), and \`row-claim.ts claim ${row.number}\` would claim the PRIMARY's row ${row.number}, `
    + "so do NOT run it: the claim for a non-primary tracker is child 3b (#2617) of #69. When it exists the names are "
    + `\`agent/<slug>-${row.repoKey}-${row.number}\`, \`../wt-${row.repoKey}-${row.number}\` and \`${SESSION_PREFIX}<you>\`.`;
}

/**
 * #3892: WHAT A REPLACEMENT'S ORDER SAYS INSTEAD OF "claim it". The plain claim is refused for as long as the branch is on `origin` (#2014), so the
 * order that offered it would end in a refusal the engineer then has to reason out. The branches, their shas and the pull requests that were closed are
 * named; the claim is `--adopt`, which is the exit #2014 leaves, and which `row-claim` still checks (the tree must exist, stamped by the session named, on that branch).
 * @param row the row on offer
 * @param row.number the row's number
 * @param row.repoKey the key of the row's tracker, empty for the primary one
 * @param row.repo the repository the row is in
 * @param branches the branches a replacement names, with their heads and pull requests
 */
function replacementSentence(row: { number: number; repoKey?: string; repo?: string; }, branches: { branch: string; head: string; prs: number[]; }[]) {
  const named = branches.map(({ branch, head, prs }) => `\`${branch}\` at ${head.slice(0, 12)} (closed unmerged: ${prs.map((n) => `#${n}`).join(", ")})`).join("; ");
  return `ITS BRANCH IS FINISHED WORK WHOSE PULL REQUEST WAS CLOSED UNMERGED, and a replacement has to be opened from your own workspace: origin holds ${named}. `
    + `DO NOT delete or rename it, and read on the row why the pull request was closed before you build.\n`
    + `A plain claim is refused for as long as the branch is on \`origin\` (#2014), so take the previous holder's worktree in place, from your own linked worktree: `
    + `\`node packages/agent-org/src/row-claim.ts claim ${row.number} --session=<you> --branch=${branches[0].branch} `
    + "--worktree=<its path, from `git worktree list`> --adopt=<the session in its `.a11y-owner`>`, then open the pull request with `atomaut pr:open`."
    + (row.repoKey === undefined || row.repoKey === "" ? "" : `\n${claimSentence(row)}`);
}

/**
 * ONE OFFER HIERARCHY (#4524, the chairman's direction of 2026-10-09: "there should also be a 'chairman wants' priority ... that trumps everything else ... I don't
 * want to have to wait"). The order rows are offered in, each tier before the next:
 *
 *   1. `priority:chairman` -- ONLY when the chairman's own login added the label (`readChairmanPriority`), which is why this reads the VERIFIED set and never the label.
 *   2. `priority` (#2296), which also overrides the product-share floor (`offeredByShare`).
 *   3. the declared milestone ranking, primary first (`offerMilestones`); a row in no ranked milestone, or in none, goes last.
 *   4. oldest first -- the number is a row number, so ascending IS oldest, and a queue that hands out its newest rows first starves its oldest.
 *
 * Tiers 3 and 4 order WITHIN tiers 1 and 2 as well as among plain rows: a primary-milestone row beats a later-milestone row of the SAME tier. This runs BEFORE the
 * per-tick slice, or a high-numbered priority row would be cut by the very cap it exists to beat. A row `partitionUnclaimed` shelved never reaches here, so a label
 * cannot walk a row past a claim label or a template gap -- the one thing the hierarchy changes about eligibility is B4 against a NON-chairman holder (see there).
 *
 * @param unclaimed the unclaimed rows the hierarchy orders
 * @param hierarchy ABSENT MEANS NOT ASKED: `priority` first, then the lowest row number, exactly as before this existed
 */
function offerOrder(unclaimed: any[], hierarchy?: OfferHierarchy) {
  const tier = (row: any) => (isChairmanRow(row, hierarchy?.emergencyRows) ? -1 : isChairmanRow(row, hierarchy?.chairmanRows) ? 0 : labelsOf(row).includes(PRIORITY_LABEL) ? 1 : 2);
  const rank = (row: any) => milestoneRank(row, hierarchy?.milestoneRanking);
  return [...unclaimed].sort((a, b) => tier(a) - tier(b) || rank(a) - rank(b) || Number(a.number) - Number(b.number));
}

/**
 * A row's place in the declared milestone ranking: its index, or `ranking.length` -- LAST -- for a row in no milestone and for one in a milestone nobody ranked.
 * A ranking entry names a milestone by its number or its title, so a later tracker's project identifier fits the same list.
 * @param row the row whose milestone is looked up
 * @param ranking the milestone numbers or titles, primary first
 */
export function milestoneRank(row: any, ranking: readonly string[] = []): number {
  const milestone = row?.milestone;
  if (!milestone) return ranking.length;
  const found = ranking.findIndex((entry) => entry === String(milestone.number) || entry === milestone.title);
  return found === -1 ? ranking.length : found;
}

/** The first line of a chairman row's order: what it is, and that nothing the engineer is told elsewhere outranks it (#4524). */
const CHAIRMAN_ROW_BANNER = `CHAIRMAN PRIORITY (the label was added by ${CHAIRMAN_LOGINS.join(", ")}): this row is to be picked up NEXT, ahead of every other row.\n`;

/** The first line of an emergency row's order (#5032): what it is, who may have put it there, and that it outranks the chairman's own. */
const EMERGENCY_ROW_BANNER = `EMERGENCY PRIORITY (\`${EMERGENCY_PRIORITY_LABEL}\`, set by ceo while an org-blocking incident is open): this row is to be picked up NEXT, ahead of every other row INCLUDING a \`${CHAIRMAN_PRIORITY_LABEL}\` one. The label removes itself when the incident closes.\n`;

type HierarchyOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/**
 * #4524: EVERYTHING THE OFFER HIERARCHY SAYS TO SOMEBODY OTHER THAN THE ENGINEER IT OFFERS A ROW TO -- each one order per fact:
 *   - a `priority:chairman` (or `priority:emergency`) label the gate ignores goes to `ceo`: an actor forging the chairman's mark is an incident;
 *   - a holder the chairman row was offered OVER is told to keep off its files and rebase after it lands.
 * A11-499: a chairman row the gate REFUSED is no longer told to `ceo` to pass on to the chairman: only the retired row-mode tick reached that path.
 * They reuse declared causes (`ready-row-unclaimable` for the labels, `claimed-row-amended` for the holder) rather than add more to `cause-declaration.ts`: the
 * recipient and the words are what differ, the profile asked of the woken session does not. All are idempotent on their `causeKey`.
 * @param hierarchy the offer hierarchy, absent when it is not asked
 * @param facts what the holders and the rows are read from
 * @param facts.yielding the rows whose holders must yield
 * @param facts.openRows the open rows
 * @param facts.prs the open pull requests
 */
export function hierarchyOrders(hierarchy: OfferHierarchy | undefined, { yielding, openRows, prs }: { yielding: Yielding[]; openRows: any[]; prs: any[]; }): HierarchyOrder[] {
  if (hierarchy === undefined) return [];
  return [
    ...(hierarchy.ignored ?? []).map(ignoredLabelOrder),
    ...(hierarchy.emergencyIgnored ?? []).map(emergencyIgnoredOrder),
    ...yielding.flatMap((entry) => entry.holders.flatMap((holder) => yieldOrder(entry.row, holder, { openRows, prs }))),
  ];
}

/** #1456: the machinery flag that switched the refused chairman row's ledger. A11-499 removed the order it switched (only the retired row-mode tick reached it); the name stays because `FLAG_REGISTRY` and the switch ledger still list it. */
export const CHAIRMAN_REFUSAL_FLAG = "chairman.refusedOnce";

/**
 * @param ignored #5032: a `priority:emergency` the gate did NOT honour -- told to `ceo`, who is the only setter the label admits
 * @param ignored.number the number
 * @param ignored.actor the actor
 * @param ignored.why the why
 * @param ignored.detail the detail
 * @param ignored.recorded the recorded
 */
function emergencyIgnoredOrder({ number, actor, why, detail, recorded }: EmergencyIgnored): HierarchyOrder {
  const discriminator = `${number}-${actor ?? "unknown"}-${why}`;
  return { session: "ceo", cause: "ready-row-unclaimable", subject: `row-${number}`, discriminator,
    prompt: `\`${EMERGENCY_PRIORITY_LABEL}\` ON #${number} IS NOT HONOURED: ${detail}. `
      + "The gate IGNORES it and offers the row as its other labels say. The label is for an org-blocking emergency only, set by `ceo`, on a row whose body names the open incident it fixes "
      + "(an `Incident: <ref>` line) -- misuse of it is an incident, as a `priority:chairman` nobody but the chairman added is. "
      + (recorded === true
        ? "The gate has ALREADY RECORDED it (class `emergency-priority-not-honoured`, once for this row, actor and reason): do not type a ledger line. Take the label off if it should not stand."
        : "It could not be written to the ledger: record it as an incident, and take the label off if it should not stand."),
    causeKey: `ceo/emergency-priority-ignored/${discriminator}` };
}

function ignoredLabelOrder({ number, actor, recorded }: { number: number; actor: string | null; recorded?: boolean; }): HierarchyOrder {
  const discriminator = `${number}-${actor ?? "unknown"}`;
  return { session: "ceo", cause: "ready-row-unclaimable", subject: `row-${number}`, discriminator,
    prompt: `\`${CHAIRMAN_PRIORITY_LABEL}\` ON #${number} WAS NOT PUT THERE BY THE CHAIRMAN (${actor === null ? "no event in the row's history shows who added it" : `${actor} added it`}). `
      + "The gate IGNORES it: the row is offered as its other labels say, and nothing is started for it. A label only the chairman's login may add, added by anyone else, "
      + (recorded === true
        ? "is a ledger incident (#4437), and the gate has ALREADY RECORDED it (class `chairman-label-not-chairman`, once for this row and actor): do not type a ledger line. Take the label off if it should not stand."
        : "is a ledger incident (#4437): record it as one, and take the label off if it should not stand."),
    causeKey: `ceo/chairman-label-ignored/${discriminator}` };
}

/**
 * The session holding `holder`, if the tick can name one.
 * @param row the chairman row that lands first
 * @param holder the row or pull request that holds files it needs, by number
 * @param holder.kind whether the holder is a row or a pull request
 * @param holder.number the holder's number
 * @param facts what the holder is found in
 * @param facts.openRows the open rows
 * @param facts.prs the open pull requests
 */
function yieldOrder(row: number, holder: { kind: "row" | "pr"; number: number; }, { openRows, prs }: { openRows: any[]; prs: any[]; }): HierarchyOrder[] {
  const found = (holder.kind === "row" ? openRows : prs).find((candidate) => Number(candidate?.number) === holder.number);
  const session = found === undefined ? null : sessionOf(found);
  if (session === null) return [];
  const noun = holder.kind === "row" ? "row" : "pull request";
  return [{ session, cause: "claimed-row-amended", subject: `row-${row}`, discriminator: `${row}-over-${holder.kind}-${holder.number}`,
    prompt: `CHAIRMAN ROW #${row} LANDS FIRST: it shares files with your ${noun} #${holder.number}. The chairman's direction is that a \`${CHAIRMAN_PRIORITY_LABEL}\` row `
      + "is not held back by another row's Region, so the engineer on it is working in those files now. Keep off them until it merges, then rebase onto `main` (the merge queue "
      + "serialises the merges, and yours follows). Nothing to answer.",
    causeKey: `${session}/chairman-row-lands-first/${row}/${holder.kind}-${holder.number}` }];
}
