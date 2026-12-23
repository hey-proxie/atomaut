// @ts-check
/**
 * Each question is a pure function of rows the caller already read, so the rules are testable without a tracker; `readBoardFacts` is the only part that spends a call.
 * The file is a leaf, as `org-health.ts` (which imports it) is: relative imports of leaves only, never `close-rows-for-merged-pr.ts`, `row-claim.ts` or anything that reaches `wake.ts`.
 */
import { STATE_LABELS, CLAIM_LABEL, CLAIM_RECORD_MARKER, STARTED_LABEL, stateLabelFindings, rowsBeingFiled } from "./claims/claim-labels.ts";
import { conditionHolds, declaredWaitsOf, waitItemOf } from "./wait-condition.ts";
import { notBeforeDate, notBeforeIso } from "./waiting-condition.ts";
import { ANSWER_PREFIX, BACKLOG_LABEL, LANE_ANY_LABEL, LANE_PREFIX, NEEDS_CHAIRMAN_LABEL, SESSION_PREFIX } from "./project-vocabulary.ts";
import { readAgents, listingIsComplete } from "./herdr-agents.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { rows } from "./plugins/rows.ts";
import { declaredRegionFiles } from "./region-paths.ts";
import { TRACKER, githubTicketAdapter } from "./ticket-port/github-adapter.ts";
import type { TicketItem } from "./ticket-port/port.ts";

export const QUESTIONS = Object.freeze({
  EPIC_DONE: "epic-all-closed",
  CLOSER_MERGED: "closing-pr-merged",
  NO_CLAIMANT: "no-live-claimant",
  WAIT_TRUE: "wait-already-true",
  STATE_LABEL: "state-label",
  DUPLICATE: "duplicate-or-superseded",
  PARKED_BARE: "parked-without-condition",
  ROADMAP: "roadmap-value",
});

/**
 * A row its closing PR merged less than this ago is MERGING, not disagreeing: GitHub closes the row a second or so after the merge, so a tick that read in that gap would flag a merge already made.
 * Five minutes is longer than that gap and shorter than a tick pair, so a row a merge really failed to close is found by the second tick.
 */
export const MERGE_GRACE_MS = 5 * 60 * 1000;

export const NO_CODE_LEFT_LABEL = "no-code-left";
/**
 * Labels only a claimed row has: `started`, `session:*` (the strip list of `claim-label-strip.ts`) and the holder's `no-code-left`.
 * @param label one label of the row
 */
const CLAIM_ONLY = (label: string) => label === STARTED_LABEL || label === NO_CODE_LEFT_LABEL || label.startsWith(SESSION_PREFIX);

/** A claim record newer than this keeps a row claimed: the claim-stall's untold-release bound (4 h), pinned equal by the test. */
export const CLAIM_FRESH_MS = 240 * 60 * 1000;
/** Title words in common, over all words, at or above which two rows are the same row. */
export const DUPLICATE_SIMILARITY = 0.8;
/** The fewest words a title needs before the similarity above can make two rows the same. */
const DUPLICATE_MIN_WORDS = 6;
const PARKED_LABEL = "parked";
const PARKED_STATES = Object.freeze([PARKED_LABEL, BACKLOG_LABEL]);
const PRODUCT_MANAGER = "product-manager";
const DAY_MS = 24 * 60 * 60 * 1000;
/** The time an author has to turn a handoff sentence into a row or an `answer:` label; a comment younger than this is not judged yet. */
export const HANDOFF_GRACE_MS = 15 * 60 * 1000;

export type BoardRow = { number: number, title?: string, body?: string, state?: string, stateReason?: string, labels?: (string | { name?: string })[], comments?: RowComment[], subIssuesSummary?: { total: number, completed: number } | null, createdAt?: string };
/** `mergedAt` is absent when a read omitted it */
export type MergedPr = { number: number, body?: string, mergedAt?: string | null };
/**
 * `repo` is the tracker's `owner/name`, the repository a qualified `Closes owner/name#n` must name to close one of its rows. `others` is what each keyed tracker answered; absent with one declared tracker.
 * `epicChildrenWhy` is what made `epicChildren` `null`, so the question it leaves unread names its cause.
 */
export type BoardFacts = { now: number, repo?: string, openRows: BoardRow[], closedRows: BoardRow[] | null, mergedPrs: MergedPr[] | null, liveSessions: string[] | null, waitFacts: import("./wait-condition.ts").WaitFacts | null, others?: OtherTracker[], proseEvidence?: ProseEvidence | null, roadmaps?: RowRoadmaps | null, epicChildren?: EpicChildren | null, epicChildrenWhy?: string };
/**
 * The closed children of each open epic whose children are all closed, `byEpic` by the epic's number, each with its body. `rulings` is the login that posted each
 * `Chairman-ruling:` URL a non-build child carries, `null` for a URL that is not a comment's own, so a ruling that cannot be verified does not count.
 */
export type EpicChildren = { byEpic: Record<number, BoardRow[]>, rulings: Record<string, string | null> };
/**
 * One row's `Roadmap` value on one Project it is boarded to. `project` is `owner/number`, so two Projects' values are never mixed: the field is the Project's, and a row
 * boarded to two carries two. `value` is `null` for an item with the field unset.
 */
export type RoadmapItem = { project: string, value: string | null };
/** A row's `Roadmap` items and its parent's, read as far as two levels up (the backfill's depth). `ref` is `owner/name#n`, so a parent in another repository is named whole. */
export type RoadmapNode = { ref: string, items: RoadmapItem[], parent: RoadmapNode | null };
/** by row number; `undefined` on `BoardFacts` is a caller that does not ask, `null` is a read that failed (UNREAD), and a row with no entry was not read */
export type RowRoadmaps = Record<number, RoadmapNode>;
/**
 * `codeRepo` is the code repository of the same key, where the pull requests that close this tracker's rows are
 */
export type DeclaredTracker = { key: string, repo: string, codeRepo?: string };
/** `facts` is `null` when its open rows could not be read, and `why` says what the read said */
export type OtherTracker = { key: string, repo: string, facts: BoardFacts | null, why?: string };
export type RowComment = { author?: { login?: string } | null, body?: string, createdAt?: string, url?: string };
/**
 * the rows filed and the labels added in the last day, by whom and when; `undefined` on `BoardFacts` is a caller that does not ask, `null` is a read that failed
 */
export type ProseEvidence = { rows: { author: string, createdAt: string, text?: string }[], labelEvents: { number: number, label: string, actor: string, createdAt: string }[] };
/** `key` is the tracker's, absent for the first tracker's own rows */
export type Finding = { question: string, number: number, field: string, detail: string, route: string, key?: string };

/**
 * @param row the row whose labels are read
 * @returns the label names
 */
const labelsOf = (row: BoardRow): string[] => (row.labels ?? []).map((label) => (typeof label === "string" ? label : String(label?.name)));

/**
 * @param row the row the finding is about
 * @param question the question it answers
 * @param field the field the row disagrees in
 * @param detail what disagrees, in words
 * @param route the session that must act, `product-manager` when none is given
 */
const finding = (row: BoardRow, question: string, field: string, detail: string, route: string = PRODUCT_MANAGER): Finding => ({ question, number: row.number, field, detail, route });

/**
 * An `epic` with children, every one of them closed.
 * @param row the open row
 */
const epicAllClosed = (row: BoardRow): boolean => labelsOf(row).includes("epic") && (row.subIssuesSummary?.total ?? 0) > 0
  && row.subIssuesSummary?.completed === row.subIssuesSummary?.total;

/**
 * @param facts the board's facts
 */
function epicsDone(facts: BoardFacts): Finding[] {
  return facts.openRows.filter((row) => epicAllClosed(row) && !epicHeldByWait(row, facts)).map((row) => finding(row, QUESTIONS.EPIC_DONE, "state (open)",
    `an epic whose ${row.subIssuesSummary?.completed} of ${row.subIssuesSummary?.total} children are closed`));
}

/**
 * AN EPIC A WAIT STILL HOLDS IS NOT DONE, whatever its children say: its owner left it open for a `Not-before:` or `Waiting-for:` line that was not yet true.
 * `epicsDone` reads only the sub-issue count, so nothing reads a comment that says more children are coming; the line is the DATA. The parser is `waitsTrueOf`'s, and this is its mirror:
 * when the wait comes true the epic is flagged again. A condition that cannot be read is NOT held, so it still flags and is never silence.
 * @param row the open epic
 * @param facts the board's facts, for the clock and the wait reads
 * @param facts.now the clock, in epoch ms
 * @param facts.waitFacts the wait facts, or `null` when they were not read
 */
function epicHeldByWait(row: BoardRow, { now, waitFacts }: BoardFacts): boolean {
  const notBefore = notBeforeDate(row.body);
  if (notBefore !== null && Date.parse(notBeforeIso(notBefore)) > now) return true;
  const waits = declaredWaitsOf(waitItemOf({ ...row, labels: labelsOf(row) }, "row")).waits;
  return waitFacts !== null && waits.some((w) => conditionHolds(w, waitFacts) === false);
}

/**
 * It is kept out of `QUESTIONS` so a caller that does not read the children is not asked it: an `epicChildren` of `undefined` is that caller, and `null` is a read that failed.
 */
export const CHILD_QUESTIONS = Object.freeze({
  OUTCOME_CLOSED: "outcome-closed-by-non-build-row",
});
/** A title that makes a child a non-build row: the spike, decision and measurement kinds. */
const NON_BUILD_TITLE = /^(SPIKE|Decision|Measure)\b/;
const CHAIRMAN_LOGIN = "DanBeckDev";
const CHAIRMAN_RULING_LINE = /^[ \t]*Chairman-ruling:[ \t]*(\S+)/gim;
/** A comment's own URL, as the chairman's ruling line names it: `https://github.com/<owner>/<repo>/issues/<n>#issuecomment-<id>`. */
const COMMENT_URL = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:issues|pull)\/\d+#issuecomment-(\d+)$/;
/** The sub-issues the ticket port's item read asks (`ITEM_QUERY`, `subIssues(first: 50)`), with no total. A list of exactly this many may be cut short, so it is UNREAD. */
const PORT_CHILDREN_CAP = 50;

/**
 * A child is ruled when one of its `Chairman-ruling:` URLs was posted by the chairman.
 * @param child the closed child row
 * @param rulings the login that posted each ruling URL, by URL, `null` when it is not a comment's own
 */
const rulingHolds = (child: BoardRow, rulings: Record<string, string | null>): boolean => rulingUrlsOf(child.body).some((url) => rulings[url] === CHAIRMAN_LOGIN);

/**
 * The URLs on a row's `Chairman-ruling:` lines.
 * @param body the row's body, or `undefined`
 */
export function rulingUrlsOf(body: string | undefined): string[] {
  return [...String(body ?? "").matchAll(CHAIRMAN_RULING_LINE)].map((m) => m[1]);
}

/**
 * @param epic the open epic
 * @param child the closed child
 * @param kind what the child is, as `nonBuildKindOf` names it
 * @returns the brief's lines, one line for the table
 */
const outcomeBrief = (epic: BoardRow, child: BoardRow, kind: string): string => `closed #${child.number} "${child.title}" is ${kind} with no chairman ruling on it, and epic #${epic.number}`
  + ` has all of its children closed. BRIEF for the chairman: epic #${epic.number}'s outcome may have closed by being redefined into ${kind}, not by shipped work.`
  + " What is happening: the children are all closed and none of the closed ones is a build. The ask: rule whether the outcome is met, and say so in a comment with a Chairman-ruling: line on"
  + ` #${child.number}. Why only him: only the chairman rules that an outcome is met.`;

/**
 * THE OUTCOME QUESTION, over the facts `readEpicChildren` built: each open epic whose children are all closed, and each closed child of it that is not a build row and carries no ruling
 * the chairman posted. An absent `epicChildren` is asked of nobody (`askAll` does not run it); a `null` one answers nothing, and its question is named unread.
 * @param facts the board's facts
 * @param facts.openRows the open rows, each asked as an epic
 * @param facts.epicChildren the closed children of each open epic, or `null` when they could not be read
 */
function outcomesClosedByNonBuild({ openRows, epicChildren }: BoardFacts): Finding[] {
  if (!epicChildren) return [];
  return openRows.flatMap((epic) => (epicChildren.byEpic[epic.number] ?? []).flatMap((child) => {
    const kind = nonBuildKindOf(child);
    return kind === null || rulingHolds(child, epicChildren.rulings) ? [] : [finding(epic, CHILD_QUESTIONS.OUTCOME_CLOSED, `\`Chairman-ruling:\` line on #${child.number}`, outcomeBrief(epic, child, kind))];
  }));
}

/**
 * Why a closed child is not a build row, or `null` when it is one: its title says spike, decision or measure, or its Region is declared and every path in it is under `docs/`.
 * The Region is read by the gate's own grammar (`declaredRegionFiles`), whose `<repo>:` prefix is removed first. Its root-level files are not declared here (`rootFiles` is empty,
 * so the read needs no git), which reads a Region of docs and a root file as docs-only: the error is toward a finding the chairman can close with one ruling, never away from one.
 * @param child the closed child row
 * @returns the kind, for the brief
 */
function nonBuildKindOf(child: BoardRow): string | null {
  const title = NON_BUILD_TITLE.exec(child.title ?? "");
  if (title) return title[1].toLowerCase() === "measure" ? "a measure" : `a ${title[1].toLowerCase()}`;
  const paths = (declaredRegionFiles(child.body ?? "", { rootFiles: new Set() }) ?? []).map((path) => path.replace(/^[A-Za-z0-9._-]+:/, ""));
  return paths.length > 0 && paths.every((path) => path.startsWith("docs/")) ? "a docs row" : null;
}

/** The child question, asked only when the children were asked for (`epicChildren` not `undefined`, see `askAll`); its read is `null` when they could not be read. */
const CHILD_READERS: [string, (f: BoardFacts) => Finding[], (f: BoardFacts) => boolean][] = [
  [CHILD_QUESTIONS.OUTCOME_CLOSED, outcomesClosedByNonBuild, (f) => f.epicChildren !== null],
];

/**
 * THE ROWS A PULL REQUEST BODY CLOSES: `close-rows-for-merged-pr.ts`'s `declaredRowsFromBody`, COPIED because that module's graph reaches `wake.ts`, which imports
 * `org-health.ts`, which imports this: a cycle that left test files unable to load (`Cannot access 'ORDER_STALL_MINUTES' before initialization`). The test pins the
 * two equal on the same fixtures. It stays unqualified-only for that reason: `closedRefsOf` reads the qualified form too.
 * @param body the pull request's body
 */
export function closesOf(body: string | null | undefined): number[] {
  const numbers = (body ?? "").split(/\r?\n/).flatMap((line) => {
    const match = /^\s*closes:?\s*(#\d+(?:\s*(?:,|and)\s*#\d+)*)(.*)$/i.exec(line);
    if (!match || /^\s*(?:,|and)\s*[A-Za-z0-9_./-]*#/i.test(match[2])) return [];
    return [...match[1].matchAll(/#(\d+)/g)].map((m) => Number(m[1]));
  });
  return [...new Set(numbers)];
}

/**
 * @param prs the merged pull requests
 * @param repo the tracker's `owner/name`
 * @returns row number to the PR that says it closes it: an unqualified `Closes #n` always, a qualified one only when it names `repo`
 */
const closersOf = (prs: MergedPr[], repo: string | undefined): Map<number, number> => new Map(prs.flatMap((pr) => closedRefsOf(pr.body)
  .filter((ref) => ref.repo === null || ref.repo === repo?.toLowerCase())
  .map((ref) => [ref.number, pr.number])));

/**
 * THE ROWS A PULL REQUEST BODY CLOSES, each with the repository it names: `Closes #n` names `repo` null (the tracker the pull request is read for), and
 * `Closes owner/name#n` names that repository. A line may mix the two in one list, as `closesOf`'s grammar does for the unqualified form. The name is lower-cased, since GitHub reads it so.
 * @param body the pull request's body
 */
export function closedRefsOf(body: string | null | undefined): { repo: string | null; number: number; }[] {
  return (body ?? "").split(/\r?\n/).flatMap((line) => {
    const match = /^\s*closes:?\s*((?:[\w.-]+\/[\w.-]+)?#\d+(?:\s*(?:,|and)\s*(?:[\w.-]+\/[\w.-]+)?#\d+)*)(.*)$/i.exec(line);
    if (!match || /^\s*(?:,|and)\s*[A-Za-z0-9_./-]*#/i.test(match[2])) return [];
    return [...match[1].matchAll(/([\w.-]+\/[\w.-]+)?#(\d+)/g)].map((m) => ({ repo: m[1]?.toLowerCase() ?? null, number: Number(m[2]) }));
  });
}

/**
 * @param facts the board's facts
 */
function closersMerged(facts: BoardFacts): Finding[] {
  const { settled } = mergedClosers(facts);
  return facts.openRows.filter((row) => settled.has(row.number)).map((row) => finding(row, QUESTIONS.CLOSER_MERGED, "state (open)",
    `merged PR #${settled.get(row.number)} says \`Closes #${row.number}\``));
}

/**
 * The open rows a merged PR closes, split by how long ago it merged: a row ANY settled PR closes is a disagreement, and one only a just-merged PR closes is `merging`.
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.mergedPrs the merged pull requests, `null` when they were not read
 * @param facts.now the clock, in epoch ms
 * @param facts.repo the tracker's `owner/name`
 */
function mergedClosers({ openRows, mergedPrs, now, repo }: BoardFacts): { settled: Map<number, number>; merging: BoardRow[]; } {
  const prs = mergedPrs ?? [];
  const settled = closersOf(prs.filter((pr) => !justMerged(pr, now)), repo);
  const recent = closersOf(prs.filter((pr) => justMerged(pr, now)), repo);
  return { settled, merging: openRows.filter((row) => !settled.has(row.number) && recent.has(row.number)) };
}

/**
 * ABSENCE IS NOT PROOF: a `mergedAt` that is missing or does not parse is NOT "just merged", so a read that omitted it judges the row and never hides it. The age is read as a
 * distance (as `isBeingFiled` does), so a host clock a few seconds behind GitHub's does not turn a fresh merge into a finding.
 * @param pr the merged pull request
 * @param now the clock, in epoch ms
 */
function justMerged(pr: MergedPr, now: number) {
  const merged = Date.parse(pr.mergedAt ?? "");
  return Number.isFinite(merged) && Math.abs(now - merged) < MERGE_GRACE_MS;
}

/**
 * @param facts the board's facts
 */
function noClaimants(facts: BoardFacts): Finding[] {
  return facts.openRows.flatMap((row) => claimantOf(row, facts));
}

/**
 * @param row the open row
 * @param facts the board's facts
 * @param facts.now the clock, in epoch ms
 * @param facts.liveSessions the live sessions, or `null` when they were not read
 */
function claimantOf(row: BoardRow, { now, liveSessions }: BoardFacts): Finding[] {
  const labels = labelsOf(row);
  if (!labels.includes(CLAIM_LABEL)) {
    const stray = labels.filter(CLAIM_ONLY);
    return stray.length === 0 ? [] : [finding(row, QUESTIONS.NO_CLAIMANT, `label ${stray.map((label) => `\`${label}\``).join(", ")}`,
      `${stray.join(", ")} on a row that is not \`${CLAIM_LABEL}\`: a claim's leftover`, ownerOf(row))];
  }
  if (liveSessions === null) return [];
  const holders = labels.filter((label) => label.startsWith(SESSION_PREFIX)).map((label) => label.slice(SESSION_PREFIX.length));
  const recordAt = newestClaimRecord(row);
  const claimHeld = holders.some((h) => liveSessions.includes(h)) || (recordAt !== null && now - recordAt < CLAIM_FRESH_MS);
  if (claimHeld) return [];
  return [finding(row, QUESTIONS.NO_CLAIMANT, `label \`${CLAIM_LABEL}\``,
    `claimed by ${holders.length === 0 ? `no \`${SESSION_PREFIX}\` label` : holders.join(", ")}, not live, and no claim record inside ${CLAIM_FRESH_MS / 60000} min`, ownerOf(row))];
}

/**
 * The session that must act on a row the gate cannot fix with a field: its holder, else its lane owner, else `product-manager`.
 * @param row the row that needs an owner
 */
function ownerOf(row: BoardRow) {
  const labels = labelsOf(row);
  const holder = labels.find((label) => label.startsWith(SESSION_PREFIX));
  if (holder) return holder.slice(SESSION_PREFIX.length);
  const lane = labels.find((label) => label.startsWith(LANE_PREFIX) && label !== LANE_ANY_LABEL);
  return lane ? lane.slice(LANE_PREFIX.length) : PRODUCT_MANAGER;
}

/**
 * @param row the row, with its comments
 * @returns the newest claim record's time, epoch ms
 */
function newestClaimRecord(row: BoardRow): number | null {
  const times = (row.comments ?? []).filter((c) => String(c.body ?? "").includes(CLAIM_RECORD_MARKER)).map((c) => Date.parse(c.createdAt ?? ""));
  const known = times.filter(Number.isFinite);
  return known.length === 0 ? null : Math.max(...known);
}

/**
 * @param facts the board's facts
 */
function waitsTrue(facts: BoardFacts): Finding[] {
  return facts.openRows.flatMap((row) => waitsTrueOf(row, facts));
}

/**
 * @param row the open row
 * @param facts the board's facts
 * @param facts.now the clock, in epoch ms
 * @param facts.waitFacts the wait facts, or `null` when they were not read
 */
function waitsTrueOf(row: BoardRow, { now, waitFacts }: BoardFacts): Finding[] {
  if (!labelsOf(row).some((label) => PARKED_STATES.includes(label))) return [];
  const notBefore = notBeforeDate(row.body);
  const passed = notBefore !== null && Date.parse(notBeforeIso(notBefore)) <= now ? [finding(row, QUESTIONS.WAIT_TRUE, `\`Not-before: ${notBefore}\` line`, `the date has passed, so the row waits on nothing`)] : [];
  const items = waitItemOf({ ...row, labels: labelsOf(row) }, "row");
  const true_ = waitFacts === null ? [] : declaredWaitsOf(items).waits.filter((w) => conditionHolds(w, waitFacts) === true)
    .map((w) => finding(row, QUESTIONS.WAIT_TRUE, `\`Waiting-for: ${w.text}\` line`, `the condition is already true, so the row waits on nothing`));
  return [...passed, ...true_];
}

/**
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.now the clock, in epoch ms
 */
function stateLabels({ openRows, now }: BoardFacts): Finding[] {
  const byNumber = new Map(openRows.map((row) => [row.number, row]));
  return stateLabelFindings(openRows, { now }).map((f) => finding((byNumber.get(f.number) as BoardRow), QUESTIONS.STATE_LABEL, "labels",
    f.kind === "NONE" ? `carries none of ${STATE_LABELS.join(", ")}` : `carries ${f.labels.join(" and ")}: keep the one that is true`));
}

/**
 * @param title the row's title, or `undefined`
 * @returns the words of the title, lower-cased
 */
export const wordsOf = (title: string | undefined): Set<string> => new Set(String(title ?? "").toLowerCase().match(/[a-z0-9][a-z0-9-]*/g) ?? []);

/**
 * Only the `a11ign/<name>` form is a repository: free prose is not read for one. A trailing `.` is the sentence's, `:` and `,` are not in a name.
 * @param title the row's title, or `undefined`
 */
const reposNamedBy = (title: string | undefined): Set<string> => new Set([...String(title ?? "").toLowerCase().matchAll(/\ba11ign\/([a-z0-9][a-z0-9._-]*)/g)].map((m) => m[1].replace(/\.+$/, "")));

/**
 * The class id of a title of the work gate's one template, `Failure class <id> repeated: ...` (`class-repeat.ts`), lower-cased; `undefined` for any other title.
 * @param title the row's title, or `undefined`
 */
const classRepeatIdOf = (title: string | undefined): string | undefined => /^\s*failure class (\S+) repeated\b/i.exec(String(title ?? ""))?.[1].toLowerCase();

/**
 * The `<repo>#<n>` a switch row's title names after `Switch on the flag of`, lower-cased; `undefined` for any other title.
 * @param title the row's title, or `undefined`
 */
const switchRowRefOf = (title: string | undefined): string | undefined => /^\s*switch on the flag of ([^\s()]+#\d+)/i.exec(String(title ?? ""))?.[1].toLowerCase();

/**
 * The `<function>` a sibling row of the `agent-org stands alone` epic names in `agent-org stands alone (<function>): ...`, lower-cased; `undefined` for any other title.
 * @param title the row's title, or `undefined`
 */
const standsAloneFunctionOf = (title: string | undefined): string | undefined => /^\s*agent-org stands alone \(([^()]+)\):/i.exec(String(title ?? ""))?.[1].trim().toLowerCase();

/**
 * The build a pipeline verify row names: its `Verifies: #n` line or its `<!-- verify-row: build #n -->` marker (`verify-row.ts` writes both). A reader of the body, so a row that names no build is `[]`.
 * @param body the row's body, or `undefined`
 */
const buildsVerifiedBy = (body: string | undefined): number[] => [...String(body ?? "").matchAll(/^\s*Verifies:\s*#(\d+)\b|<!--\s*verify-row:\s*build\s+#(\d+)\s*-->/gim)].map((m) => Number(m[1] ?? m[2]));

/**
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.closedRows the closed rows, or `null` when they were not read
 * @returns the findings
 */
function duplicates({ openRows, closedRows }: BoardFacts): Finding[] {
  const all = [...openRows, ...(closedRows ?? [])];
  const known = new Map(all.map((row) => [row.number, row]));
  return openRows.flatMap((row) => [...(closedRows === null ? [] : supersededOf(row, known)), ...duplicateOf(row, all)]);
}

/**
 * @param row the open row
 * @param others the rows to compare it with
 */
function duplicateOf(row: BoardRow, others: BoardRow[]): Finding[] {
  const twin = others.find((other) => other.number < row.number && nearDuplicates(row, other));
  return twin ? [finding(row, QUESTIONS.DUPLICATE, "state (open)", `title is a near-duplicate of ${twin.state === "CLOSED" ? "closed" : "open"} #${twin.number}`, ownerOf(row))] : [];
}

/**
 * @param row the open row
 * @param other the row it is compared with
 */
function nearDuplicates(row: BoardRow, other: BoardRow): boolean {
  const [rowWords, otherWords] = [wordsOf(row.title), wordsOf(other.title)];
  return rowWords.size >= DUPLICATE_MIN_WORDS && otherWords.size >= DUPLICATE_MIN_WORDS && similarity(rowWords, otherWords) >= DUPLICATE_SIMILARITY && !namesDifferentRepos(row, other) && !namesDifferentFailureClasses(row, other) && !namesDifferentFlags(row, other) && !namesDifferentFunctions(row, other) && !verifiesOrVerifiedBy(row, other);
}

/**
 * A verify row and the build it verifies are two rows: the pipeline files `Verify <build title>` the moment a build closes, with its reading 24 hours out, so its title is the build's plus one word.
 * Closing it as a twin would drop that reading. Either row may be the one that names the other; two rows that merely read alike are compared by words alone.
 * @param row the open row
 * @param other the row it is compared with
 */
function verifiesOrVerifiedBy(row: BoardRow, other: BoardRow): boolean {
  return buildsVerifiedBy(row.body).includes(other.number) || buildsVerifiedBy(other.body).includes(row.number);
}

/**
 * Two `agent-org stands alone` titles that name different functions are two rows: the epic's rows are filed from two templates, and the function is one or two words of a
 * ~14-word title, so `(trunk)` and `(board report)` share 12 of 15 words (0.80, over `DUPLICATE_SIMILARITY`) and each new sibling re-trips the audit. A title not of the form, or two naming the
 * same function, are compared by words alone.
 * @param row the open row
 * @param other the row it is compared with
 */
function namesDifferentFunctions(row: BoardRow, other: BoardRow): boolean {
  const [rowFunction, otherFunction] = [standsAloneFunctionOf(row.title), standsAloneFunctionOf(other.title)];
  return rowFunction !== undefined && otherFunction !== undefined && rowFunction !== otherFunction;
}

/**
 * Two switch-row titles that name different flags are two rows: the org files every switch row from one template, so `Switch on the flag of agent-org#1166` and
 * `... of agent-org#1167` share 9 of 11 words (0.82, over `DUPLICATE_SIMILARITY`). Closing one as a twin leaves a shipped flag OFF.
 * A title not of the form, or two naming the same flag, are compared by words alone.
 * @param row the open row
 * @param other the row it is compared with
 */
function namesDifferentFlags(row: BoardRow, other: BoardRow): boolean {
  const [rowFlag, otherFlag] = [switchRowRefOf(row.title), switchRowRefOf(other.title)];
  return rowFlag !== undefined && otherFlag !== undefined && rowFlag !== otherFlag;
}

/**
 * Two class-repeat titles that carry different class ids are two rows: the gate files every class's row from one template, so `main-red` and `hand-reroute` share 10 of 12
 * words (0.83, over `DUPLICATE_SIMILARITY`). A title not of the form, or two of the same id, are compared by words alone.
 * @param row the open row
 * @param other the row it is compared with
 */
function namesDifferentFailureClasses(row: BoardRow, other: BoardRow): boolean {
  const [rowClass, otherClass] = [classRepeatIdOf(row.title), classRepeatIdOf(other.title)];
  return rowClass !== undefined && otherClass !== undefined && rowClass !== otherClass;
}

/**
 * Two titles that each name a repository and name different ones are two rows (the six per-repository adoption rows differ in one word of thirty). A title naming none,
 * or two naming the same set, are compared by words alone: a real twin filed twice under one epic is the case the question exists for.
 * @param row the open row
 * @param other the row it is compared with
 */
export function namesDifferentRepos(row: BoardRow, other: BoardRow): boolean {
  const [rowRepos, otherRepos] = [reposNamedBy(row.title), reposNamedBy(other.title)];
  return rowRepos.size > 0 && otherRepos.size > 0 && (rowRepos.size !== otherRepos.size || [...rowRepos].some((name) => !otherRepos.has(name)));
}

/**
 * @param left the words of one title
 * @param right the words of the other
 * @returns words in common over all words
 */
export function similarity(left: Set<string>, right: Set<string>): number {
  const shared = [...left].filter((w) => right.has(w)).length;
  return shared / (left.size + right.size - shared);
}

/**
 * @param row the open row
 * @param known the rows by number
 */
function supersededOf(row: BoardRow, known: Map<number, BoardRow>): Finding[] {
  const named = /^\s*Superseded by\s+#(\d+)/im.exec(row.body ?? "");
  const by = named ? known.get(Number(named[1])) : undefined;
  const isUncompletedClose = !by || by.state !== "CLOSED" || String(by.stateReason ?? "").toUpperCase() !== "COMPLETED";
  if (isUncompletedClose) return [];
  return [finding(row, QUESTIONS.DUPLICATE, "state (open)", `\`Superseded by #${by.number}\`, and #${by.number} is closed completed`, ownerOf(row))];
}

/**
 * ABSENCE IS NOT PROOF: a row read without its `blockedBy` edges cannot be called condition-less.
 * @param row the row, with its `blockedBy` edges when they were read
 */
const blockersRead = (row: BoardRow & { blockedBy?: unknown; }): boolean => row.blockedBy !== undefined && row.blockedBy !== null;

/**
 * The parked rows that would be findings on the label and the body alone, and need the edge read to be sure.
 * @param facts the board's facts
 * @param facts.openRows the open rows
 */
const parkedBare = ({ openRows }: BoardFacts): BoardRow[] => openRows.filter(parkedWithoutCondition);

/**
 * RULE 1: `parked` REQUIRES A CONDITION THE GATE CAN READ. "Condition" is what the gate means by it: a `Not-before:` line, a `Waiting-for:` line
 * (`declaredWaitsOf`, even one outside the grammar: that is `wait-without-reason`'s defect, not this one), an OPEN native `blockedBy` edge, or an `answer:<session>` label.
 * `needs:chairman` is rule 2's answer (the label plus its brief; whether the brief is well formed is a separate check). A `backlog` row is not asked: the rule is about `parked`.
 * @param row the open row
 */
function parkedWithoutCondition(row: BoardRow): boolean {
  const labels = labelsOf(row);
  if (!labels.includes(PARKED_LABEL) || labels.includes(NEEDS_CHAIRMAN_LABEL) || labels.some((label) => label.startsWith(ANSWER_PREFIX))) return false;
  const item = waitItemOf({ ...row, labels }, "row");
  return notBeforeDate(row.body) === null && declaredWaitsOf(item).waits.length === 0 && item.openBlockers === 0;
}

/**
 * @param facts the board's facts
 */
function parkedWithoutConditions(facts: BoardFacts): Finding[] {
  return parkedBare(facts).filter(blockersRead).map((row) => finding(row, QUESTIONS.PARKED_BARE, `\`Not-before:\` or \`Waiting-for:\` line`,
    `parked with no \`Not-before:\`, no \`Waiting-for:\`, no open \`blockedBy\` edge and no \`${ANSWER_PREFIX}<session>\`: give it one`));
}

/**
 * A ROW UNDER A ROADMAP EPIC CARRIES ITS EPIC'S `Roadmap` VALUE. `row-file` enforces it at filing and cannot see a row boarded by hand, linked as a sub-issue afterwards, or
 * whose epic's value changed; this is the net under it. The comparison is PER PROJECT, because the field is the Project's: a row is held to the value its epic has on a Project THE ROW IS BOARDED TO,
 * so an epic that has one on Project 2 and none on Project 1 asks nothing of a row on Project 1. A row boarded to no
 * Project at all, or not to the epic's, has no item to read and is NOT JUDGED here: that is a different disagreement (a row off the board), and calling it a missing value would be a guess.
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.roadmaps each open row's roadmap node, `null` when they were not read
 */
function roadmapMismatches({ openRows, roadmaps }: BoardFacts): Finding[] {
  if (!roadmaps) return [];
  return openRows.flatMap((row) => {
    const node = roadmaps[row.number];
    if (!node) return [];
    return node.items.flatMap((item) => {
      const held = epicValueOn(node, item.project);
      if (!held || held.value === item.value) return [];
      const via = held.epic === node.parent ? "" : ` (through ${node.parent?.ref})`;
      const own = item.value === null || item.value === "" ? "no `Roadmap` value" : `\`Roadmap\` \`${item.value}\``;
      return [finding(row, QUESTIONS.ROADMAP, `\`Roadmap\` on project ${item.project}`,
        `${own}, and its epic ${held.epic.ref}${via} has \`${held.value}\`: \`gh project item-edit\` it to \`${held.value}\``)];
    });
  });
}

/**
 * The epic whose value a row is held to: its parent's on a Project, else its parent's parent's (two levels, as the backfill was).
 * @param node the row's roadmap node
 * @param project the Project, as `owner/number`
 */
function epicValueOn(node: RoadmapNode, project: string): { epic: RoadmapNode; value: string; } | null {
  for (const epic of [node.parent, node.parent?.parent ?? null]) {
    const value = epic?.items.find((item) => item.project === project)?.value;
    if (epic && value) return { epic, value };
  }
  return null;
}

/**
 * ABSENCE IS NOT PROOF: a row the read has no entry for was not judged, so the question is UNREAD, never "agrees". `undefined` is a caller that does not ask.
 * @param facts the board's facts
 * @param facts.roadmaps each open row's roadmap node, `null` when they were not read, `undefined` when they were not asked
 * @param facts.openRows the open rows
 */
const roadmapsRead = ({ roadmaps, openRows }: BoardFacts): boolean => roadmaps === undefined || (roadmaps !== null && openRows.every((row) => roadmaps[row.number] !== undefined));

/**
 * A handoff written as a sentence moves nobody, so it is a finding unless its author filed a row or labelled `answer:<session>` within the grace.
 * These are kept out of `QUESTIONS` so a caller that does not hand in `proseEvidence` is not asked.
 */
export const PROSE_QUESTIONS = Object.freeze({
  HANDOFF: "handoff-in-prose",
  READING_FIELD: "reading-without-defect-row",
});

/** The sessions a sentence can hand off to; a `goes to <word>` that is not one of these is a function or a file, not a handoff. */
const SESSION_NAME = "[`*]*(product-manager|orchestrator|ceo|(?:worker|reviewer|engineer)-\\d+)(?![\\w-])[`*]*";
const HANDOFF_PHRASES = [`goes to ${SESSION_NAME}`, `${SESSION_NAME}\\s+will file`, `${SESSION_NAME}\\s+to file`, `for ${SESSION_NAME}\\s+to\\b`, `I will ask ${SESSION_NAME}`,
  `Asked of ${SESSION_NAME}`].map((source) => new RegExp(source, "i"));
const READING_COMMENT = /\breading \d+ of \d+\b|^\W*ruling\b/im;
const DEFECT_ROW_LINE = /^[ \t]*\**Defect-row\**:[ \t]*(?:#\d+|none[ \t]+(?:--|—)[ \t]*\S)/im;
const ORG_ACCOUNT = /^a11ign-/;
/** A fenced block, closed or running to the end of the comment (markdown's own rule), so a comment that QUOTES a phrase is not one that hands off. */
const FENCED_BLOCK = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|(?![\s\S]))/gm;

/**
 * @param text the comment's body
 * @returns the text outside its fenced blocks
 */
const outsideFences = (text: string): string => text.replace(FENCED_BLOCK, "");

export type JudgedComment = { row: BoardRow, comment: RowComment, author: string, at: number, text: string };

/**
 * @param judged the judged comment
 * @param judged.row the row
 * @param judged.comment the comment
 * @param judged.author the author
 * @param question the question it answers
 * @param field the field to fix
 * @param detail what disagrees, in words
 */
const proseFinding = ({ row, comment, author }: JudgedComment, question: string, field: string, detail: string): Finding =>
  finding(row, question, field, `${detail} (${author}, ${comment.createdAt}${comment.url ? `, ${comment.url}` : ""})`, authorSessionOf(comment.body ?? "", row));

/**
 * The session a comment speaks for: its first words name it (`ceo, reading 2 of 2`), else the row's owner reads it.
 * @param body the comment's body
 * @param row the row the comment is on
 */
function authorSessionOf(body: string, row: BoardRow) {
  const named = /^\W*(product-manager|orchestrator|ceo|(?:worker|reviewer|engineer)-\d+)\b/i.exec(body);
  return named ? named[1].toLowerCase() : ownerOf(row);
}

/**
 * @param facts the board's facts
 */
function handoffsInProse(facts: BoardFacts): Finding[] {
  const evidence = facts.proseEvidence;
  if (!evidence) return [];
  return commentsToJudge(facts).flatMap((judged) => handoffsIn(judged.text).filter((h) => !followedUp(judged, h.session, evidence)).map((h) => proseFinding(judged,
    PROSE_QUESTIONS.HANDOFF, `a row filed, or \`${ANSWER_PREFIX}${h.session}\`, in the same turn`, `a handoff written as a sentence, "${h.phrase}", and no row or order followed within 15 minutes`)));
}

/**
 * A row the author filed THAT NAMES THE ROW THE COMMENT IS ON, or the `answer:<session>` label the author added, inside the grace after the comment. The account is shared by every session of a
 * lane (`a11ign-ai-leads` is `ceo` and its peers), so a row by the same author is not enough to count.
 * A row counts when its title or body cites `#<n>` of the row commented on; a filed row that does not is the author's to add the citation to.
 * @param judged the judged comment
 * @param judged.row the row the comment is on
 * @param judged.author the comment's author
 * @param judged.at when the comment was made, in epoch ms
 * @param session the session the comment hands off to
 * @param evidence what was filed and labelled in the day
 */
function followedUp({ row, author, at }: JudgedComment, session: string, evidence: ProseEvidence) {
  const within = (when: string) => { const t = Date.parse(when) - at; return t >= 0 && t <= HANDOFF_GRACE_MS; };
  const cites = (text: string | undefined) => new RegExp(`#${row.number}(?!\\d)`).test(text ?? "");
  return evidence.rows.some((filed) => filed.author === author && within(filed.createdAt) && cites(filed.text))
    || evidence.labelEvents.some((e) => e.number === row.number && e.actor === author && e.label === `${ANSWER_PREFIX}${session}` && within(e.createdAt));
}

/**
 * @param text the comment's body, outside its fenced blocks
 * @returns one per session the comment hands off to, by the first phrase naming it
 */
function handoffsIn(text: string): { phrase: string; session: string; }[] {
  const found = HANDOFF_PHRASES.flatMap((pattern) => { const m = pattern.exec(text); return m ? [{ phrase: m[0].trim(), session: m[1].toLowerCase() }] : []; });
  return found.filter((h, i) => found.findIndex((other) => other.session === h.session) === i);
}

/**
 * The comments by org accounts in the last day, old enough that the author has had the grace (a younger one is not judged yet). A row whose `state` is `CLOSED` is not judged: the day's comment read
 * is `state=all`, and a handoff sentence under a row that has closed was either done or is a follow-up its author must file, so the flag (and the `answer:<route>` order it becomes) reaches nobody who can act
 * on it. A row with NO `state` is judged as before.
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.now the clock, in epoch ms
 */
function commentsToJudge({ openRows, now }: BoardFacts): JudgedComment[] {
  return openRows.filter((row) => row.state !== "CLOSED").flatMap((row) => (row.comments ?? []).flatMap((comment) => {
    const at = Date.parse(comment.createdAt ?? "");
    const author = comment.author?.login ?? "";
    const aged = Number.isFinite(at) && now - at >= HANDOFF_GRACE_MS && now - at <= DAY_MS;
    return aged && ORG_ACCOUNT.test(author) ? [{ row, comment, author, at, text: outsideFences(comment.body ?? "") }] : [];
  }));
}

/**
 * @param text the comment's body, outside its fenced blocks
 * @returns a reading comment carrying no `Defect-row:` line
 */
const readingWithoutField = (text: string): boolean => READING_COMMENT.test(text) && !DEFECT_ROW_LINE.test(text);

/**
 * @param facts the board's facts
 */
function readingsWithoutField(facts: BoardFacts): Finding[] {
  if (facts.proseEvidence === undefined) return [];
  return commentsToJudge(facts).filter(({ text }) => readingWithoutField(text)).map((judged) => proseFinding(judged,
    PROSE_QUESTIONS.READING_FIELD, "`Defect-row: #N` or `Defect-row: none -- <reason>` line", "a reading with no `Defect-row:` field, which the org cannot read as prose"));
}

const PROSE_READERS: [string, (f: BoardFacts) => Finding[], (f: BoardFacts) => boolean][] = [
  [PROSE_QUESTIONS.HANDOFF, handoffsInProse, (f) => f.proseEvidence !== null],
  [PROSE_QUESTIONS.READING_FIELD, readingsWithoutField, () => true],
];

/** The questions and the fact each needs that may be unread, `null`. */
const READERS: [string, (f: BoardFacts) => Finding[], (f: BoardFacts) => boolean][] = [
  [QUESTIONS.EPIC_DONE, epicsDone, () => true],
  [QUESTIONS.CLOSER_MERGED, closersMerged, (f) => f.mergedPrs !== null],
  [QUESTIONS.NO_CLAIMANT, noClaimants, (f) => f.liveSessions !== null],
  [QUESTIONS.WAIT_TRUE, waitsTrue, (f) => f.waitFacts !== null],
  [QUESTIONS.STATE_LABEL, stateLabels, () => true],
  [QUESTIONS.DUPLICATE, duplicates, (f) => f.closedRows !== null],
  [QUESTIONS.PARKED_BARE, parkedWithoutConditions, (f) => parkedBare(f).every(blockersRead)],
  [QUESTIONS.ROADMAP, roadmapMismatches, roadmapsRead],
  ...PROSE_READERS,
];

/**
 * ASK ALL EIGHT QUESTIONS. A question whose fact was not read still answers what it can from the rest (a `Not-before` date needs no fact) and is named in `unread`, so the table never states health it did not read.
 * @param facts the board's facts
 * `filing` is how many rows were EXCUSED from the state-label question because they are being filed, so the table can say it rather than read them as agreeing.
 * EVERY KEYED TRACKER IS ASKED THE SAME QUESTIONS (`facts.others`), its findings tagged with its key. `notAsked` is what a keyed tracker is not asked on purpose: the wait facts are the gate's, read for the
 * first tracker's rows only, so that question is said NOT ASKED rather than listed unread (which would stop the day's table ever being posted).
 * `merging` is how many open rows were EXCUSED from `closing-pr-merged` because their PR merged inside `MERGE_GRACE_MS`, counted for the same reason.
 * @returns `notAsked` is absent with one declared tracker, so its audit is the one it always was
 */
export function boardTruthAudit(facts: BoardFacts): { findings: Finding[]; unread: string[]; filing: number; merging: number; notAsked?: string[]; } {
  const own = askAll(facts);
  const others = (facts.others ?? []).map(askOther);
  const findings = [...own.findings, ...others.flatMap((o) => o.findings)];
  const unread = [...own.unread, ...others.flatMap((o) => o.unread)];
  const notAsked = others.flatMap((o) => o.notAsked);
  const total = (field: "filing" | "merging") => own[field] + others.reduce((sum, o) => sum + o[field], 0);
  return { findings, unread, filing: total("filing"), merging: total("merging"), ...(notAsked.length > 0 && { notAsked }) };
}

/**
 * @param facts the board's facts
 * @returns one tracker's own answers
 */
function askAll(facts: BoardFacts): { findings: Finding[]; unread: string[]; filing: number; merging: number; } {
  const readers = facts.epicChildren === undefined ? READERS : [...READERS, ...CHILD_READERS];
  const findings = readers.flatMap(([, ask]) => ask(facts)).sort((a, b) => a.number - b.number || a.question.localeCompare(b.question));
  const unread = readers.filter(([, , read]) => !read(facts)).map(([question]) => question === CHILD_QUESTIONS.OUTCOME_CLOSED && facts.epicChildrenWhy ? `${question} (${facts.epicChildrenWhy})` : question);
  return { findings, unread, filing: rowsBeingFiled(facts.openRows, facts).length,
    merging: mergedClosers(facts).merging.length };
}

/**
 * @param other one keyed tracker and its read
 * @param other.key the tracker's key
 * @param other.facts the tracker's facts, or `null` when its open rows were refused
 * @param other.why what the read said when it was refused
 */
function askOther({ key, facts, why }: OtherTracker): { findings: Finding[]; unread: string[]; filing: number; merging: number; notAsked: string[]; } {
  if (facts === null) return { findings: [], unread: [`${key}: the open rows (${why})`], filing: 0, merging: 0, notAsked: [] };
  const answered = askAll(facts);
  const notWaits = (question: string) => question !== QUESTIONS.WAIT_TRUE;
  return { findings: answered.findings.map((f) => ({ ...f, key })), unread: answered.unread.filter(notWaits).map((q) => `${key}: ${q}`), filing: answered.filing, merging: answered.merging,
    notAsked: answered.unread.filter((q) => !notWaits(q)).map((q) => `${key}: ${q}`) };
}

/**
 * A row's name in a table two trackers share: `agent-org#7` beside the first tracker's `#7`, because both trackers have a row 7.
 * @param f the finding
 */
const rowName = (f: Finding) => `${f.key ? `${f.key}#` : "#"}${f.number}`;

/**
 * The first line of a table, which is what a second tick looks for on #928.
 * @param day the edition day, `YYYY-MM-DD`
 */
const tableHeading = (day: string) => `### Board against reality, ${day}`;

/**
 * @param args the arguments of the `gh` call
 * @returns gh's stdout, started by the code host with the 256 MiB this audit has always allowed
 */
const gh = (args: string[]): string => rows().runnerWith({ maxBuffer: 256 * 1024 * 1024 })(args);

/**
 * THE READS THE NINE QUESTIONS NEED; one that fails is `null` (UNREAD), never an empty list. Live sessions come from `herdr`'s workspace list, and a partial listing is
 * UNREAD too (it would read every holder as gone). Merged PRs are the newest 200 and closed rows the newest 500, which cover a day's closers and the rows a duplicate is
 * likely to repeat. The closed rows ask for no body, since no question reads it.
 * THE TICK HANDS ITS OWN READS IN. `openRows` is the open list the gate already holds (so the 1000-row read, comments and all, is not made a second time) and `waitFacts` the
 * facts its wait pass built; a caller that gives neither gets the old behaviour, the open rows read here and the wait facts `null` (unread).
 * THE `Roadmap` VALUES are one more read per tracker, `readRoadmaps`: the rows' own and their parents' (`gh issue list` carries neither), in ONE aliased GraphQL request per 50 rows.
 * EVERY KEYED TRACKER IS READ TOO, by the same three reads aimed at its own repository (its merged PRs from the code repository of the same key). `repo` stays the first tracker's: the
 * tick hands its rows in and the table is posted there. A tracker whose open rows are refused is `facts: null` with what `gh` said, so it is named unread and the first tracker's rows still stand.
 * @param repo the tracker's `owner/name`
 * @param io the reads and inputs, all optional
 * @param io.run the function that runs `gh`, by default the code host's
 * @param io.agents the function that lists the live herdr agents
 * @param io.now the clock, in epoch ms
 * @param io.openRows the open rows the gate already holds, so the 1000-row read, comments and all, is not made a second time; absent, they are read here
 * @param io.waitFacts the wait facts the gate's wait pass built, or `null`
 * @param io.trackers the declared trackers, by default the home project's
 * @returns `openRows` is not guarded: a refused open-row read throws, because there is no board to read without it
 */
export function readBoardFacts(repo: string, { run = gh, agents = readAgents, now = Date.now(), openRows: given, waitFacts = null, trackers = declaredTrackers() }: { run?: (args: string[]) => string; agents?: typeof readAgents; now?: number; openRows?: BoardRow[]; waitFacts?: BoardFacts["waitFacts"]; trackers?: DeclaredTracker[]; } = {}): BoardFacts {
  const orUnread = <T>(read: () => T): T | null => { try { return read(); } catch { return null; } };
  const openRows = given ?? rows().rowsListedIn({ repo, state: "open", limit: OPEN_ROWS_LIMIT, fields: OPEN_ROW_FIELDS, run });
  const closedRows = orUnread(() => rows().rowsListedIn({ repo, state: "closed", limit: CLOSED_ROWS_LIMIT, fields: CLOSED_ROW_FIELDS, run }));
  const mergedPrs = orUnread(() => rows().pullsListedIn({ repo, state: "merged", limit: MERGED_PRS_LIMIT, fields: MERGED_PR_FIELDS, run }));
  const listed = agents();
  const liveSessions = listed !== null && listingIsComplete(listed) ? listed.map((a) => a.label) : null;
  const roadmaps = readRoadmaps(repo, openRows, run);
  const epicChildren = readEpicChildren(repo, openRows, run);
  const others = trackers.filter((tracker) => tracker.key !== "").map((tracker) => readOtherTracker(tracker, { run, now, liveSessions }));
  return { now, repo, openRows, closedRows, mergedPrs, liveSessions, waitFacts, roadmaps, ...epicChildren, ...(others.length > 0 && { others }) };
}

const OPEN_ROW_FIELDS = "number,title,body,labels,state,comments,subIssuesSummary,createdAt,blockedBy";
/** What the audit asks of the tracker: the open rows it judges, the newest closed rows (no body: 2.4 MB of the 2.5 MB the read measured) and the newest merged pull requests. */
const OPEN_ROWS_LIMIT = 1000;
const CLOSED_ROWS_LIMIT = 500;
const CLOSED_ROW_FIELDS = "number,title,state,stateReason";
const MERGED_PRS_LIMIT = 200;
const MERGED_PR_FIELDS = "number,body,mergedAt";

/** The declared trackers with the code repository of the same key beside each. Read on use, so a file that never reads a second tracker never needs the declaration. */
function declaredTrackers(): DeclaredTracker[] {
  const { tracker, code } = homeProjectDeclaration();
  return tracker.map(({ key, repo }) => ({ key, repo, ...(code.some((c) => c.key === key) && { codeRepo: code.find((c) => c.key === key)?.repo }) }));
}

/**
 * ONE KEYED TRACKER'S FACTS. Its open rows are read with their comments (nobody hands them in), its sessions are the org's, and its wait facts are `null`: they are built by the gate for the first tracker's rows.
 * @param tracker the declared tracker
 * @param tracker.key the tracker's key
 * @param tracker.repo the tracker's `owner/name`
 * @param tracker.codeRepo the code repository of the same key, when one is declared
 * @param io the reads and the clock
 * @param io.run the function that runs `gh`
 * @param io.now the clock, in epoch ms
 * @param io.liveSessions the live sessions, or `null` when they were not read
 */
function readOtherTracker({ key, repo, codeRepo }: DeclaredTracker, { run, now, liveSessions }: { run: (args: string[]) => string; now: number; liveSessions: string[] | null; }): OtherTracker {
  const orUnread = <T>(read: () => T): T | null => { try { return read(); } catch { return null; } };
  let openRows: BoardRow[];
  try {
    openRows = rows().rowsListedIn({ repo, state: "open", limit: OPEN_ROWS_LIMIT, fields: OPEN_ROW_FIELDS, run });
  } catch (error) {
    return { key, repo, facts: null, why: (error instanceof Error ? error.message : String(error)).split("\n")[0] };
  }
  const closedRows = orUnread(() => rows().rowsListedIn({ repo, state: "closed", limit: CLOSED_ROWS_LIMIT, fields: CLOSED_ROW_FIELDS, run }));
  const mergedPrs = codeRepo === undefined ? null : orUnread(() => rows().pullsListedIn({ repo: codeRepo, state: "merged", limit: MERGED_PRS_LIMIT, fields: MERGED_PR_FIELDS, run }));
  return { key, repo, facts: { now, repo, openRows, closedRows, mergedPrs, liveSessions, waitFacts: null, roadmaps: readRoadmaps(repo, openRows, run) } };
}

const ROADMAP_ROWS_PER_REQUEST = 50;

/**
 * THE `Roadmap` FACTS: each open row's items and its parent's and grandparent's, ONE aliased request per 50 rows (a board of 65 is two requests, about two points of GraphQL, each tick).
 * It is aliased by row number rather than a project-items walk because the walk pages every row the board ever held, closed ones included, and this asks only for the rows the audit judges.
 * A refused or misshapen answer is `null` (UNREAD), never an empty map: an empty map would say every row agrees.
 * @param repo the tracker's `owner/name`
 * @param openRows the open rows, each read for its roadmap items
 * @param run the function that runs `gh`
 */
function readRoadmaps(repo: string, openRows: BoardRow[], run: (args: string[]) => string): RowRoadmaps | null {
  const found: RowRoadmaps = {};
  try {
    for (let from = 0; from < openRows.length; from += ROADMAP_ROWS_PER_REQUEST) {
      const answer = rows().roadmapFactsOf({ repo, numbers: openRows.slice(from, from + ROADMAP_ROWS_PER_REQUEST).map((row) => row.number), run });
      openRows.slice(from, from + ROADMAP_ROWS_PER_REQUEST).forEach((row) => { if (answer[`r${row.number}`]) found[row.number] = roadmapNodeOf(answer[`r${row.number}`]); });
    }
  } catch {
    return null;
  }
  return found;
}

/**
 * @param issue a GraphQL `Issue` node with the fields `plugins/github/rows/board-rows.ts`'s `ROADMAP_ISSUE_FIELDS` asks for, and up to two `parent` levels
 * @returns THROWS on a node that is not shaped so, or whose items were cut short
 */
function roadmapNodeOf(issue: any): RoadmapNode {
  const items = issue?.projectItems;
  const isMalformedItems = typeof issue?.number !== "number" || !Array.isArray(items?.nodes) || (items.totalCount ?? items.nodes.length) > items.nodes.length;
  if (isMalformedItems) {
    throw new Error(`roadmap read: #${issue?.number} came back without all of its project items`);
  }
  return { ref: `${issue.repository?.nameWithOwner}#${issue.number}`,
    items: items.nodes.map((node: any) => ({ project: `${node.project.owner.login}/${node.project.number}`, value: node.value?.name ?? node.value?.text ?? null })),
    parent: issue.parent ? roadmapNodeOf(issue.parent) : null };
}

/**
 * THE CHILDREN OF EACH OPEN EPIC WHOSE CHILDREN ARE ALL CLOSED, read through the ticket port (ADR 0046): one `readItem` for the epic, one per child for its title,
 * body and state (`done` is a closed child), and one `gh api` read per `Chairman-ruling:` URL that a non-build child carries, for its author. Nothing is read for an epic that is not all
 * closed, or for a build row's ruling lines (no question asks them). A refused read, or a child list of exactly the port's cap (it may be cut short), THROWS inside and is `null` (UNREAD):
 * an empty list would say the outcome agrees with its children, and a ruling that could not be read is not a ruling that is missing. The null carries the thrown message as `epicChildrenWhy`, so the
 * question it leaves unread says what failed.
 * A CHILD IS READ THROUGH THE PORT SCOPED TO ITS OWN REPOSITORY: the port answers only for the scope it was built for, so a child of an epic in another repository
 * is `null` through the epic's port, and the whole question went unread every tick.
 * @param repo the tracker's `owner/name`
 * @param openRows the open rows, each asked for its closed children when all of them are closed
 * @param run the function that runs `gh`
 */
function readEpicChildren(repo: string, openRows: BoardRow[], run: (args: string[]) => string): { epicChildren: EpicChildren } | { epicChildren: null, epicChildrenWhy: string } {
  const port = githubTicketAdapter({ run, scope: repo }); const byEpic: Record<number, BoardRow[]> = {}; const rulings: Record<string, string | null> = {};
  try {
    for (const epic of openRows.filter(epicAllClosed)) { const read = epicChildrenOf({ epic, port, repo, run }); byEpic[epic.number] = read.closed; read.rulingUrls.forEach((url) => { rulings[url] ??= authorOfComment(url, run); }); }
  } catch (error) {
    return { epicChildren: null, epicChildrenWhy: (error instanceof Error ? error.message : String(error)).split("\n")[0] };
  }
  return { epicChildren: { byEpic, rulings } };
}

type EpicPr = Readonly<{ epic: BoardRow; port: ReturnType<typeof githubTicketAdapter>; repo: string; run: (args: string[]) => string; }>;

function epicChildrenOf({ epic, port, repo, run }: EpicPr): { closed: BoardRow[]; rulingUrls: string[] } {
  const parent = port.readItem({ tracker: TRACKER, scope: repo, id: epic.number });
  if (parent === null || parent.relations.children.length >= PORT_CHILDREN_CAP) throw new Error(`#${epic.number} came back without all of its children`);
  const items: TicketItem[] = [];
  parent.relations.children.forEach((ref) => { const item = githubTicketAdapter({ run, scope: ref.scope }).readItem(ref); if (item === null) throw new Error(`a child of #${epic.number}, ${ref.scope}#${ref.id}, was not returned by the ticket port`); items.push(item); });
  const closed: BoardRow[] = items.filter((item) => item.state === "done").map((item) => ({ number: item.ref.id, title: item.title, body: item.body, state: "CLOSED" }));
  return { closed, rulingUrls: closed.filter((c) => nonBuildKindOf(c) !== null).flatMap((child) => rulingUrlsOf(child.body)) };
}

/**
 * THE LOGIN THAT POSTED THE COMMENT A `Chairman-ruling:` URL NAMES. A URL that is not a comment's own (`.../issues/<n>#issuecomment-<id>` or the pull-request form) is `null`: it cannot be
 * verified, so it does not count. A failed `gh api` read THROWS, as the rest of `readEpicChildren` does.
 * @param url the `Chairman-ruling:` URL
 * @param run the function that runs `gh`
 */
function authorOfComment(url: string, run: (args: string[]) => string): string | null {
  const match = COMMENT_URL.exec(url);
  if (match === null) return null;
  const [, owner, name, id] = match;
  return rows().commentAuthorOf({ repo: `${owner}/${name}`, id, run }) || null;
}

/** The record the day's table is posted on. A row the org owns, not a pull request: it is `ceo`'s and the chairman's reading place. */
export const TABLE_ROW = "928";
/**
 * Comments on the record from the day before, so the look-back is one page whatever the row's length; the heading carries the exact day.
 * @param day the edition day, `YYYY-MM-DD`
 */
const lookBackFrom = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().replace(/\.\d+Z$/, "Z");

/**
 * ONE TABLE PER EDITION DAY ON #928, posted by the tick. A day is posted once: the record is asked first (a REST `since=` page, so a long row costs one call), and a
 * table whose heading is already there is not posted again, so a restart, a second host or a tick a minute later posts nothing. The ask is the whole state: nothing is
 * kept locally to disagree with the row.
 * ONLY A COMPLETE READING IS POSTED: the day's table cannot be replaced, and a table carrying `NOT READ` at 00:02 because one call was refused would stand for the day. The
 * unread audit is the org-health signal's to say (`unknown`), so it is not posted and the next tick reads again. A failed ask posts nothing for the same reason in the other
 * direction: it could not tell whether the table is there.
 * THE DAY'S TABLE ALSO CARRIES THE COMMENT QUESTIONS, read here and nowhere else (`readProseFacts`: a day's comments is one paginated read, not a tick's). They are read AFTER the ask
 * above finds the table absent, so a tick that posts nothing spends none of it, and an unreadable comment list is `"unread"` for the same reason a table carrying `NOT READ` is not posted.
 * @param given the day's audit and where it is posted
 * @param given.audit the audit to post, or `null` when none was made
 * @param given.day the edition day, `YYYY-MM-DD`
 * @param given.repo the tracker's `owner/name`
 * @param given.run the function that runs `gh`
 * @param given.now the clock, in epoch ms
 * @param given.readProse the reader of the day's comments
 * @returns what was done; a failed ask or post THROWS, and the caller says so
 */
export function postDaysTable({ audit, day, repo, run = gh, now = Date.now(), readProse = readProseFacts }: { audit: { findings: Finding[]; unread: string[]; } | null; day: string; repo: string; run?: (args: string[]) => string; now?: number; readProse?: typeof readProseFacts; }): "posted" | "already-posted" | "unread" | "no-audit" {
  if (audit === null) return "no-audit";
  if (audit.unread.length > 0) return "unread";
  const ids = rows().headedCommentIdsText({ repo, row: TABLE_ROW, since: lookBackFrom(day), heading: tableHeading(day), run }).trim();
  if (ids !== "") return "already-posted";
  const prose = readProse({ repo, run, now });
  if (prose === null) return "unread";
  const comments = proseAudit(prose);
  if (comments.unread.length > 0) return "unread";
  const whole = { ...audit, findings: [...audit.findings, ...comments.findings] };
  rows().commentOnIssue({ repo, issue: TABLE_ROW, run, body: `${boardTruthTable(whole, day)}\n\n_Read by the work-gate tick, once per edition day (${homeProjectDeclaration().tracker[0].repo}#4045)._` });
  return "posted";
}

/**
 * THE DAY'S COMMENTS AND THE EVIDENCE THEY NEED, read once per edition day by `postDaysTable` and never by the tick: the tick's open rows carry comments for CLAIMED rows only, and a
 * handoff is as likely on a parked or closed one. ONE paginated REST call lists every comment of the last day in the repository (measured: 899 comments, 9 pages, 1.0 MB, so it is not a per-tick read); the org accounts' are kept and grouped by row. Then ONE call for the issues created in the day (who filed what, when) and ONE per row
 * holding a handoff comment, for its `labeled` events. REST spends the core pool, not GraphQL's. A refused read is `null` (UNREAD), never "no evidence", which would flag every handoff.
 * THE ROWS CARRY THEIR STATE: the comment list has none, so the issues read (made whenever a comment could raise a finding, and then also the evidence) marks a row it lists as closed `CLOSED`, which
 * `commentsToJudge` skips, and the events are read for open rows only. A row the list does not hold keeps no `state` and is judged as before.
 * Orders are not evidence here: the queue is local state the audit cannot see, so a handoff answered ONLY by an order is flagged, and the label the order also needs is the remedy.
 * @param input the repository, the reader and the clock
 * @param input.repo the tracker's `owner/name`
 * @param input.run the function that runs `gh`
 * @param input.now the clock, in epoch ms
 * @returns facts for `proseAudit` alone: only `openRows` and `proseEvidence` mean anything
 */
export function readProseFacts({ repo, run, now }: { repo: string; run: (args: string[]) => string; now: number; }): BoardFacts | null {
  const since = new Date(now - DAY_MS).toISOString().replace(/\.\d+Z$/, "Z");
  try {
    const comments = rows().orgCommentsSinceOf({ repo, since, loginPrefix: "a11ign-", run });
    const byRow = new Map();
    for (const c of comments) byRow.set(c.number, [...(byRow.get(c.number) ?? []), c]);
    const openRows = [...byRow].map(([number, rowComments]) => ({ number, labels: [], comments: rowComments }));
    const facts: BoardFacts = { now, openRows, closedRows: null, mergedPrs: null, liveSessions: null, waitFacts: null };
    const askable = commentsToJudge(facts).some(({ text }) => handoffsIn(text).length > 0 || readingWithoutField(text));
    if (!askable) return { ...facts, proseEvidence: { rows: [], labelEvents: [] } };
    const issues = rows().issuesSinceOf({ repo, since, run });
    const closed = new Set(issues.filter((issue) => issue.state === "closed").map((issue) => issue.number));
    const stated = { ...facts, openRows: openRows.map((row) => closed.has(row.number) ? { ...row, state: "CLOSED" } : row) };
    const issueRows = issues.map(({ author, createdAt, text }) => ({ author, createdAt, text }));
    const needing = [...new Set(commentsToJudge(stated).filter(({ text }) => handoffsIn(text).length > 0).map(({ row }) => row.number))];
    const labelEvents = needing.flatMap((n) => rows().labeledEventsOfRow({ repo, number: n, run }));
    return { ...stated, proseEvidence: { rows: issueRows, labelEvents } };
  } catch {
    return null;
  }
}

/**
 * THE DAY'S TABLE: the count first, then one line per finding with the field to fix and who reads it. `0 disagree` is stated when it is true.
 * A row EXCUSED as being filed is named `N filing, not judged` beside the count: it is neither a disagreement nor an agreement. So is one EXCUSED as merging,
 * `N merging, not judged`, and with both at 0 the line is the one it always was.
 * @param audit the audit to print
 * @param audit.findings the findings, one per disagreement
 * @param audit.unread the questions that were not read
 * @param audit.filing the rows excused as being filed
 * @param audit.merging the rows excused as merging
 * @param audit.notAsked the keyed-tracker questions that are not asked
 * @param day the edition day, `YYYY-MM-DD`
 */
export function boardTruthTable({ findings, unread, filing = 0, merging = 0, notAsked = [] }: { findings: Finding[]; unread: string[]; filing?: number; merging?: number; notAsked?: string[]; }, day: string): string {
  const filingNote = (filing === 0 ? "" : `, ${filing} filing, not judged`) + (merging === 0 ? "" : `, ${merging} merging, not judged`);
  const unreadNote = unread.length === 0 ? "" : ` -- NOT READ, so not counted as agreeing: ${unread.join(", ")}`;
  const notAskedNote = notAsked.length === 0 ? "" : ` -- NOT ASKED: ${notAsked.join(", ")}`;
  const head = [tableHeading(day), "", `**${findings.length} disagree**${filingNote}${unreadNote}${notAskedNote}`];
  if (findings.length === 0) return head.join("\n");
  const rows = findings.map((f) => `| ${rowName(f)} | ${f.question} | ${f.field} | ${f.detail} | ${f.route} |`);
  return [...head, "", "| row | question | field to fix | what disagrees | to |", "|---|---|---|---|---|", ...rows].join("\n");
}

/**
 * THE TWO COMMENT QUESTIONS ALONE, over the facts `readProseFacts` built: the day's table adds them to the tick's audit, because asking them of the tick's rows would run the other eight over rows made of comments.
 * @param facts the facts `readProseFacts` built
 */
export function proseAudit(facts: BoardFacts): { findings: Finding[]; unread: string[]; } {
  const findings = PROSE_READERS.flatMap(([, ask]) => ask(facts)).sort((a, b) => a.number - b.number || a.question.localeCompare(b.question));
  return { findings, unread: PROSE_READERS.filter(([, , read]) => !read(facts)).map(([question]) => question) };
}
