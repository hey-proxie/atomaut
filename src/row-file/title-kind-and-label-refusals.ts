import { flagValue } from "../lib/cli-flags.ts";
import { filedByLine } from "../row-claim.ts";
import { PROJECT_NUMBER } from "../board-snapshot.ts";
import { REPO } from "../project-identity.ts";
import { DEFECT_LABEL } from "../defect-class-line.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { boardItemOf } from "../ticket-port/project-membership.ts";
import { adopterRowKind } from "../work-gate/org-health.ts";
import { rows } from "../plugins/rows.ts";
import { READY_LABEL, STATE_LABELS } from "../claim-labels.ts";
import {
  BACKLOG_LABEL, OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE, OUT_OF_RELEASE_MILESTONE, LANE_PREFIX,
  LANES_FILE_PATH,
} from "../project-vocabulary.ts";
import {
  KIND_FLAG, KIND_LABELS, READY_FLAG, ROADMAP_FIELD, defaultRun, type Tracker,
} from "./issue-body-and-region-checks.ts";
import { kindValuesFromArgv } from "./title-kind-refusals.ts";
export { duplicateTitleRefusal, issueNumberFromUrl, kindRefusal, kindValuesFromArgv, laneLabelsFor, milestoneRefusal } from "./title-kind-refusals.ts";

/**
 * `argv` with `--kind` taken out (`gh issue create` would refuse it) and the label it means put in, once: a filer who also wrote
 * `--label defect` does not get it twice.
 * @returns
 */
export function withKindLabel(argv: string[]): string[] {
  const labels = kindValuesFromArgv(argv).map((value) => KIND_LABELS[(value as keyof typeof KIND_LABELS)]).filter(Boolean);
  if (labels.length === 0) return argv;
  const kept = argv.filter((arg, i) => arg !== KIND_FLAG && argv[i - 1] !== KIND_FLAG && !arg.startsWith(`${KIND_FLAG}=`));
  const given = labelValuesFromArgv(kept).map((label) => label.toLowerCase());
  return [...kept, ...labels.filter((label) => !given.includes(label)).flatMap((label) => ["--label", label])];
}
/** #4378: the declaration `primaryMilestoneRefusal` reads: the trackers (which one has milestones) and the `code` and `dora` lists `adopterRowKind` judges a Region by */
export type AdopterDeclaration = Parameters<typeof adopterRowKind>[1] & { tracker: Tracker[]; };

/**
 * #4078: THE PROJECT'S OWN TRACKER -- the first declared, which is also what `REPO`, `PROJECT_OWNER` and `PROJECT_NUMBER` name. Promotion
 * (`--promote=`) and `--board=` act on a row that ALREADY EXISTS, found by its number in this tracker, and take it; filing takes the one
 * `rowTracker` names.
 * @returns
 */
export const homeTracker = (): Tracker => homeProjectDeclaration().tracker[0];

/** @param a @param {Tracker} b @returns {boolean} */
export const sameTracker = (a: Tracker, b: Tracker): boolean => a.repo === b.repo && a.board.owner === b.board.owner && a.board.number === b.board.number;

/**
 * Is this the milestone that says "outside every release"? Case is folded for the same reason
 * `labelsOutOfRelease` folds it -- one fact, and a filer's capitalisation is not a second one.
 *
 * EXPORTED WITH `outOfReleaseMilestone` INJECTABLE (#2619, child 3d of #69): a11ign's own value is the
 * default, and a test states a fixture project's DIFFERENT milestone title to show this same comparison,
 * unchanged, would refuse (or not) by that project's own word rather than a11ign's.
 * @param milestone @param {string} [outOfReleaseMilestone] @returns {boolean}
 */
export const saysOutOfRelease = (milestone: string | null, outOfReleaseMilestone: string = OUT_OF_RELEASE_MILESTONE): boolean =>
  milestone !== null && sameLabel(milestone, outOfReleaseMilestone);

/**
 * The argv to file with: unchanged, unless this row declares itself out of release by ONE of the two
 * facts that say so, in which case the other is added beside it. Either door, both fields.
 *
 * #1962: THE REVERSE DIRECTION, WHICH #1130 LEFT OPEN ON PURPOSE AND WHICH FILED ITS OWN FINDING.
 * #1130 added the milestone to the label path and stopped, reasoning that "adding labels a caller did not
 * ask for is a wider change" and that the tracker-level assertion would catch the other side. It did catch
 * it -- as RELEASE DRIFT, minted by this tool. Measured 2026-09-22: `row-file --milestone "Out of release"`
 * filed #1960 with no `out-of-release` label, and `ready-label-audit.ts` reads the LABEL, so that row was
 * about to be counted out of the board's own out-of-release figure by the next run. The mirror case (#1740)
 * came from the same audit. Both were repaired by hand, which is what a tool writing one of two fields
 * costs every time.
 *
 * So the label is no longer "a label the caller did not ask for": a caller who names this milestone HAS
 * asked to be outside every release, and the label is the other spelling of that same answer. A caller who
 * names a REAL milestone still gets no label -- only this one is two-faced.
 *
 * @param argv @returns {string[]}
 */
export function outOfReleaseArgv(argv: string[]): string[] {
  const byLabel = labelsOutOfRelease(argv);
  const milestone = milestoneFromArgv(argv);
  if (byLabel && milestone === null) return [...argv, "--milestone", OUT_OF_RELEASE_MILESTONE];
  if (!byLabel && saysOutOfRelease(milestone)) return [...argv, "--label", OUT_OF_RELEASE];
  return argv;
}

/**
 * #1962: WHAT THE READ-BACK EXPECTS OF THE RELEASE PAIR -- taken from what was FILED, never from what was
 * TYPED. Read from the caller's own `argv`, the half this tool ADDS beside the filer's is the one field
 * nothing confirms: a `--label out-of-release` filing expects no milestone and so never checks the
 * milestone `outOfReleaseArgv` just asked for. That leaves the remedy for the drift unverified, which is
 * the drift wearing the remedy's clothes.
 * @param filedArgv the argv that reached `gh issue create`
 * @returns
 */
export function releaseExpectation(filedArgv: string[]): { milestone: string | null; releaseLabel: string | null; kindLabel: string | null; } {
  return { milestone: milestoneFromArgv(filedArgv),
    releaseLabel: labelsOutOfRelease(filedArgv) ? OUT_OF_RELEASE : null, kindLabel: kindLabelOf(filedArgv) };
}

/**
 * #4123: the `defect` label the filing carries, read from what was FILED (as `releaseExpectation` is), so the read-back asks for it.
 * @returns
 */
export function kindLabelOf(filedArgv: string[]): string | null {
  return labelValuesFromArgv(filedArgv).some((label) => sameLabel(label, DEFECT_LABEL)) ? DEFECT_LABEL : null;
}

/**
 * #1011: A ROW NEEDS A MILESTONE, OR `out-of-release` -- AND `row-file` WAS THE ONE TOOL NOT ASKING.
 *
 * `--milestone`/`-m` sits in the passthrough allowlist and nowhere else: this tool accepted one, never
 * asked for one, and never confirmed one. Meanwhile the org's health check reads a row carrying neither a
 * milestone nor `out-of-release` as a finding, every thirty minutes. **Two rules about the same row with
 * nothing comparing them**, which is this repository's most-recorded shape.
 *
 * Three rows landed milestone-less on 2026-09-11. One of them, #1003, also reached the tracker off Project
 * 2 entirely and blocked every Status move in the org until product-manager boarded it by hand.
 *
 * REFUSED BEFORE `gh issue create` RUNS, so a refusal leaves nothing behind: no row, nothing half-filed,
 * nothing for the board to trip over. The read-back below is the other half and is not redundant with it --
 * `gh` ACCEPTING a flag is not evidence the field is set, which is this repo's own recorded defect
 * (silently discarded, the default runs, success reported).
 * The milestone this filing asked for, or `null` -- what the read-back expects to find on the filed row.
 * @param argv @returns {string | null}
 */
export function milestoneFromArgv(argv: string[]): string | null {
  for (let argIndex = 0; argIndex < argv.length; argIndex += 1) {
    const value = milestoneAt(argv, argIndex);
    if (value !== undefined) return value || null;
  }
  return null;
}

/** The milestone the argument at `argIndex` of `argv` names, empty for a bare `--milestone=`, or `undefined` when it is no milestone argument. */
function milestoneAt(argv: string[], argIndex: number): string | undefined {
  const arg = argv[argIndex];
  if (arg.startsWith("--milestone=")) return arg.slice("--milestone=".length);
  const isMilestoneWithValue = (arg === "--milestone" || arg === "-m") && (argv[argIndex + 1] ?? "").length > 0;
  return isMilestoneWithValue ? argv[argIndex + 1] : undefined;
}

/**
 * #1393: DOES THIS FILING SAY `out-of-release` BY LABEL, in any spelling `gh issue create` takes -- `--label X`,
 * `--label=X`, `-l X`, `-l=X`, a comma list, any case (gh folds it). The ONE predicate `declaresRelease` and
 * `outOfReleaseArgv` both ask: each carried its own exact-spelling copy, so `--label out-of-release,docs` was
 * refused as declaring "no release", and fixing only the refusal would have filed the row with no milestone.
 *
 * `outOfReleaseLabel` INJECTABLE for the same reason `saysOutOfRelease`'s `outOfReleaseMilestone` is
 * (#2619, child 3d of #69): a11ign's own value by default, a fixture project's own label in a test.
 * @param argv @param {string} [outOfReleaseLabel] @returns {boolean}
 */
export function labelsOutOfRelease(argv: string[], outOfReleaseLabel: string = OUT_OF_RELEASE): boolean {
  return labelValuesFromArgv(argv).some((label) => sameLabel(label, outOfReleaseLabel));
}

/** @param argv @returns {boolean} */
export function declaresRelease(argv: string[]): boolean {
  if (labelsOutOfRelease(argv)) return true;
  // `--milestone=X`, `--milestone X`, `-m X`: a flag with no value declares nothing, which is why the
  // VALUE is checked rather than the flag's presence. An empty `--milestone=` is the same as none.
  return argv.some((_arg, argIndex) => Boolean(milestoneAt(argv, argIndex)));
}

/**
 * The repository's own open milestones, FETCHED rather than listed here -- a literal list is a second copy
 * of something GitHub already holds, and the day it drifts the refusal names milestones that do not exist.
 * `null` when the list could not be read: the RULE still stands, only the SUGGESTION degrades.
 * @param [deps] `repo` is the tracker the row is filed in (#4078) @returns {string[] | null}
 * @param deps.run the run
 * @param deps.repo `repo` is the tracker the row is filed in (#4078) @returns {string[] | null}
 */
export function openMilestones({ run = defaultRun, repo = REPO }: { run?: typeof defaultRun; repo?: string; } = {}): string[] | null {
  try {
    const titles = milestoneTitlesIn(repo, run);
    return titles.length > 0 ? titles : null;
  } catch {
    return null; // CANNOT_ASK on the suggestion, never on the rule
  }
}

function milestoneTitlesIn(repo: string, run: typeof defaultRun): string[] {
  const { argumentsRunOf, milestoneTitlesOf } = rows();
  return milestoneTitlesOf({ repo, run: argumentsRunOf(run) });
}

/**
 * #1322 review (worker-capture): `gh` resolves a `--label` name CASE-INSENSITIVELY (`strings.EqualFold`,
 * api/queries_repo.go at v2.100.0), so `--label=Ready` IS the `ready` label. Every comparison here folds case,
 * or `Ready` boards Backlog and `Lane:Orchestrator` files unrefused.
 * @param a @param {string} b
 */
export const sameLabel = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * #2111: the OTHER board label. IMPORTED FROM `project-vocabulary.ts` (#2619, child 3d of #69) rather
 * than declared locally: `READY_LABEL` still comes from `claim-labels.ts`, the pinned leaf that owns it
 * (`backlog` is not one of that file's four claim-lifecycle labels), and both now name the fact once.
 */

/** The Project Status option a promoted row must end on -- the same name as its label, by #844's rule. */
export const READY_STATUS = "Ready";

/** #4456: an `epic` is never claimable (no Region, Acceptance or Open-check), so `--board=` boards it at Backlog and never `ready`. */
export const EPIC_LABEL = "epic";
export const BACKLOG_STATUS = "Backlog";

/** The two board labels, which `boardAndVerify` applies after the Status move (#844) and nothing else may. */
export const BOARD_LABELS = Object.freeze([BACKLOG_LABEL, READY_LABEL]);

/** One comma list, split the way `gh` splits it. @param {string} value */
const splitLabels = (value: string) => value.split(",").map((label) => label.trim()).filter(Boolean);

/**
 * #1322: EVERY LABEL THE FILER GAVE, in any spelling. `row-file` composed its own labels beside these without
 * reading them, so every filer who said what they meant got both meanings.
 * @returns
 */
export function labelValuesFromArgv(argv: string[]): string[] {
  return labelOccurrences(argv).flatMap((occurrence) => occurrence.values);
}

/**
 * Where each `--label` sits in argv, in every spelling `gh issue create` takes: `--label X`, `--label=X`,
 * `-l X`, `-l=X`. `span` is how many argv entries the occurrence occupies.
 * @returns
 */
function labelOccurrences(argv: string[]): { start: number; span: 1 | 2; values: string[]; }[] {
  const found: { start: number; span: 1 | 2; values: string[]; }[] = [];
  for (let argIndex = 0; argIndex < argv.length; argIndex += 1) {
    const inline = /^(?:--label|-l)=(.*)$/s.exec(argv[argIndex]);
    if (inline) {
      found.push({ start: argIndex, span: 1, values: splitLabels(inline[1]) });
    } else if (labelFlagWith(argv, argIndex)) {
      found.push({ start: argIndex, span: 2, values: splitLabels(argv[argIndex + 1]) });
      argIndex += 1;
    }
  }
  return found;
}

/**
 * Whether `argv[argIndex]` is a `--label`/`-l` flag with a value after it to read.
 * @param argv the arguments as they were given
 * @param argIndex the index of the argument to judge
 * @returns whether the argument is a label flag with a value to read
 */
function labelFlagWith(argv: string[], argIndex: number): boolean {
  return (argv[argIndex] === "--label" || argv[argIndex] === "-l") && argIndex + 1 < argv.length;
}

/**
 * #1322: argv with `drop`'s labels taken out of every `--label`, in place. An occurrence left with no value is
 * removed whole, so `gh` is never handed an empty `--label`; one left untouched keeps its original spelling.
 * @param argv @param {readonly string[]} drop
 * @returns
 */
export function withoutLabels(argv: string[], drop: readonly string[]): string[] {
  const out = [];
  let next = 0;
  for (const occurrence of labelOccurrences(argv)) {
    out.push(...argv.slice(next, occurrence.start), ...occurrenceWithout(argv, occurrence, drop));
    next = occurrence.start + occurrence.span;
  }
  out.push(...argv.slice(next));
  return out;
}

function occurrenceWithout(argv: string[], { start, span, values }: ReturnType<typeof labelOccurrences>[number], drop: readonly string[]): string[] {
  const kept = values.filter((value) => !drop.some((dropped) => sameLabel(dropped, value)));
  if (kept.length === values.length) return argv.slice(start, start + span);
  return kept.length > 0 ? ["--label", kept.join(",")] : [];
}

/**
 * #1322: REFUSED BEFORE ANYTHING IS FILED, when the filer's own labels contradict the ones `row-file` applies.
 *
 * - **A lane the Region does not derive.** The lane label is derived from the file the merge guard reads (#883),
 *   so a typed lane that differs is a row telling a lane it may take work the guard will refuse. Measured: #1313
 *   was filed `--label lane:orchestrator` and came out `lane:any, lane:orchestrator`; #1306 `--label=lane:any`
 *   came out `lane:any, lane:ceo`. Both names are printed, so the filer fixes the Region or drops the label.
 * - **`ready` and `backlog` together**, in any mix of `--ready` and `--label`. There is no reading of both.
 *
 * A typed lane EQUAL to a derived one is not refused; it is dropped from the create call, and the derived set
 * is applied once, after the Status.
 * @param argv @param {readonly string[]} laneLabels the derived set
 * @returns
 */
export function labelRefusal(argv: string[], laneLabels: readonly string[]): string | null {
  const given = labelValuesFromArgv(argv);
  const stray = given.filter((label) => sameLabel(label.slice(0, LANE_PREFIX.length), LANE_PREFIX)
    && !laneLabels.some((derived) => sameLabel(derived, label)));
  if (stray.length > 0) {
    return `row-file: REFUSING to file -- --label ${stray.join(", ")} is not the lane this row's Region derives `
      + `(${laneLabels.join(", ")}). The lane label is derived from ${LANES_FILE_PATH}, the file the merge `
      + "guard reads (#883), so a typed lane that differs would send the row to a lane that cannot merge it. Fix "
      + "the Region, or drop the --label. Nothing was filed.";
  }
  if (boardingFor(argv).label === READY_LABEL && given.some((label) => sameLabel(label, BACKLOG_LABEL))) {
    return `row-file: REFUSING to file -- this filing says both \`${READY_LABEL}\` and \`${BACKLOG_LABEL}\`. \`--ready\` (or `
      + `\`--label ${READY_LABEL}\`) boards it Ready; no board flag boards it Backlog. Give one. Nothing was filed.`;
  }
  return secondStateRefusal(argv, given);
}

/**
 * #844: which label -- and which Project 2 Status option, by the SAME name -- this filing gets.
 * `backlog` unless `--ready` is explicitly given: a row filed with everything a claimant needs (Region,
 * Acceptance, Open-check already checked above) can go straight to the Ready lane; every other row
 * starts in Backlog, matching this repo's own convention that `ready` is a judgement about pickability
 * a filer states on purpose, never a default.
 * @returns
 */
export function boardingFor(argv: string[]): { label: string; status: "Backlog" | "Ready"; } {
  // #1322: a filer who writes `--label=ready` means `--ready`. Read as anything else it came out `backlog`
  // AND `ready` (#1315), a row saying "take me" and "not yet" at once.
  const ready = argv.includes(READY_FLAG)
    || labelValuesFromArgv(argv).some((label) => sameLabel(label, READY_LABEL));
  return ready ? { label: READY_LABEL, status: "Ready" } : { label: BACKLOG_LABEL, status: "Backlog" };
}

/**
 * #3942: A FILING GETS EXACTLY ONE STATE LABEL, and `boardingFor` already gives it `backlog` or `ready`, so a `--label` naming ANOTHER of
 * `STATE_LABELS` (`parked`, `epic`, `blocked`, `in-progress`) is a second one: eight open rows carry `backlog` beside `parked` or `epic`
 * that way. A state that is not the board label is set by the act that means it (a claim, a hold, a parking) once the row exists.
 * @param argv @param {string[]} given the filer's own labels
 * @returns
 */
function secondStateRefusal(argv: string[], given: string[]): string | null {
  const boarding = boardingFor(argv).label;
  const second = given.filter((label) => STATE_LABELS.some((state) => sameLabel(state, label)) && !sameLabel(label, boarding));
  if (second.length === 0) return null;
  return `row-file: REFUSING to file -- --label ${second.join(", ")} would give this row a SECOND state label beside \`${boarding}\`, which the filing writes itself. `
    + `A row is in exactly one of ${STATE_LABELS.join(", ")}; \`parked\` and \`epic\` REPLACE \`${BACKLOG_LABEL}\`, and the state that means it is set once the row exists. Drop the --label. Nothing was filed.`;
}

/**
 * #844/#883: does a FRESH read-back confirm every record this filing wrote -- the board label, the
 * `lane:<owner>` label(s), the Filed-by line, and the Project Status? Named, not just a boolean: a
 * reader fixing a half-boarded row needs to know WHICH did not stick, not merely that something did not.
 * @param after the object with `labels`, `body`, `boardStatus`, and 1 more
 * @param after.labels the list of string
 * @param after.body the string or literal
 * @param after.boardStatus the string or literal
 * @param after.milestone the string or literal
 * @param expected `projectNumber` is the
 *   board the filing was added to (#4078), the home board by default; `session: null` is a
 *   row someone else filed (`--board=`), whose Filed-by line this act did not write and does not assert
 * @param expected.session the string or literal
 * @param expected.label the string
 * @param expected.status the string
 * @param expected.laneLabels the list of string
 * @param expected.milestone the string or literal
 * @param expected.releaseLabel the string or literal
 * @param expected.kindLabel the string or literal
 * @param expected.projectNumber `projectNumber` is the board the filing was added to (#4078), the home board by default
 * @returns empty when everything is confirmed
 */
export function unverifiedFilingFields(after: {
        labels: string[]; body: string | null; boardStatus: string | null;
        milestone?: string | null;
    }, expected: {
        session: string | null; label: string; status: string; laneLabels: string[];
        milestone?: string | null; releaseLabel?: string | null; kindLabel?: string | null; projectNumber?: number;
    }): string[] {
  const missing = [];
  if (!after.labels.includes(expected.label)) missing.push(`the \`${expected.label}\` label`);
  // #1962: the out-of-release LABEL is read back for the same reason #1011 reads the milestone back --
  // `gh` accepting `--label` is not evidence the label is on the row, and this pair is exactly the pair
  // the tracker compares. Half of it landing silently is the drift, not a smaller version of it.
  if (!labelLanded(after.labels, expected.releaseLabel)) missing.push(`the \`${expected.releaseLabel}\` label`);
  if (!labelLanded(after.labels, expected.kindLabel)) missing.push(`the \`${expected.kindLabel}\` label`); // #4123: the mark that makes the closing pull request owe a `Class:` line
  const missingLanes = expected.laneLabels.filter((label) => !after.labels.includes(label));
  if (missingLanes.length > 0) missing.push(`${missingLanes.map((label) => `\`${label}\``).join("/")} label(s)`);
  const sessionMissing = expected.session !== null && (after.body === null || filedByLine(after.body) !== expected.session);
  if (sessionMissing) {
    missing.push("the Filed-by line");
  }
  // #1011: `gh` ACCEPTING `--milestone` is not evidence the field is set -- a flag nobody reads is this
  // repo's own recorded defect. Only a fresh read of the filed row says whether it landed.
  if (expected.milestone !== null && after.milestone !== expected.milestone) {
    missing.push(after.milestone === null
      ? "the milestone"
      : `the milestone (reads "${after.milestone}", not "${expected.milestone}")`);
  }
  if (after.boardStatus !== expected.status) {
    const board = expected.projectNumber ?? PROJECT_NUMBER;
    missing.push(after.boardStatus === null
      ? `Project ${board} membership`
      : `Project ${board} Status (reads "${after.boardStatus}", not "${expected.status}")`);
  }
  return missing;
}

/**
 * Whether a label the filing was to write is on the read-back row; an absent label (null or undefined) is nothing to confirm, so it counts as landed.
 * @param labels the read-back row's labels
 * @param label the label the filing was to write, if any
 * @returns whether it is on the row
 */
function labelLanded(labels: string[], label: string | null | undefined): boolean {
  if (typeof label !== "string") return true;
  return labels.some((each) => sameLabel(each, label));
}

/**
 * #844: is issue `issueNumber` on Project `PROJECT_NUMBER`, and what Status does it carry? A single
 * targeted GraphQL read of the one issue this filing just created -- never `board-snapshot.ts`'s whole
 * `fetchBoardItems()` walk, which answers a different, much larger question (every item on the board) at
 * a cost this one-row check does not need to pay.
 *
 * #3330: PAGED. `null` means "not among ALL the issue's project items", because `--board=` writes on it: a
 * `first: 10` read returned `null` for an issue on Project 1 at position 11, and boarding on that
 * duplicated the item. Stops at the first page that holds Project 1.
 *
 * #4078: THE BOARD IS THE TRACKER'S, and a read of the OTHER tracker's board does not satisfy it. A board is its owner AND its number: two
 * trackers may each have a Project 1, so the number alone would read the wrong board's item as this one's. (The owner is compared when the
 * response carries one, which GitHub's always does.)
 * @param issueNumber the number
 * @param [deps]
 * @param deps.run the run
 * @param deps.tracker the Tracker
 * @returns the Status option name, or `null` if the issue is not on this tracker's Project at all
 */
export function fetchIssueBoardStatus(issueNumber: number, { run = defaultRun, tracker = homeTracker() }: { run?: typeof defaultRun; tracker?: Tracker; } = {}): string | null {
  return boardItemOf(issueNumber, rows().argumentsRunOf(run), tracker)?.fieldValueByName?.name ?? null;
}

/**
 * #516: THE ROADMAP VALUE, which the chairman's direction (a11ign#928, 2026-10-09) makes `row-file`'s to enforce: every row filed under a roadmap
 * epic is linked to it AND given the epic's `Roadmap` value on the project it is boarded to, in any repository. `--parent=` was passed straight
 * to `gh issue create` and no project field was read or written, so the next row filed under an epic landed with no value.
 *
 * EVERY READ GOES THROUGH `run` (or the injected `roadmapItems` / `roadmapField`), so a test needs no token. A read that FAILS is a refusal, never
 * "the epic has no value": absence is not proof, and a filing that guessed would file the row without the value this exists to give it.
 */
export type RoadmapItem = { id: string; number: number; owner: string; value: string | null };
export type RoadmapField = { projectId: string; fieldId: string; options: { id: string; name: string }[] };

/** @param parent a `--parent` value: `516`, `#516`, a GitHub issue URL or `owner/repo#516` @param {string} repo the tracker the row is filed in @returns {{ repo: string, number: number } | null} */
export function parentRef(parent: string, repo: string): { repo: string; number: number } | null {
  const value = parent.trim();
  const bare = /^#?(\d+)$/.exec(value);
  if (bare) return { repo, number: Number(bare[1]) };
  const url = /^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\/?$/.exec(value);
  if (url) return { repo: url[1], number: Number(url[2]) };
  const qualified = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(value);
  return qualified ? { repo: qualified[1], number: Number(qualified[2]) } : null;
}

/** The `--parent` value in either spelling `gh` takes (`--parent=X`, `--parent X`), or `null`; the last one given wins, as `gh` takes it. @param {string[]} argv @returns {string | null} */
export function parentFromArgv(argv: string[]): string | null {
  let found: string | null = null;
  argv.forEach((arg, argIndex) => {
    if (arg.startsWith("--parent=")) found = arg.slice("--parent=".length);
    else if (arg === "--parent") found = argv[argIndex + 1] ?? "";
  });
  return found;
}

/** @param argv @returns {string | null} the `--roadmap=` value, `null` when the flag is absent */
export function roadmapFromArgv(argv: string[]): string | null {
  return flagValue(argv, "roadmap") ?? null;
}

/**
 * Every project item of one issue with its `Roadmap` value, paged. THROWS on a failed call or an unexpected shape.
 * @param issue @param {typeof defaultRun} run @returns {RoadmapItem[]}
 * @param issue.repo the string
 * @param issue.number the number
 */
export function roadmapItemsOf(issue: { repo: string; number: number }, run: typeof defaultRun): RoadmapItem[] {
  const { argumentsRunOf, roadmapItemsOf: itemsOf } = rows();
  return itemsOf({ repo: issue.repo, number: issue.number, field: ROADMAP_FIELD, run: argumentsRunOf(run) });
}

/**
 * The `Roadmap` field of a tracker's board, with the ids a write needs and the OPTIONS the project holds now (`ceo` adds options, so none is
 * copied into this file). `null` when the board has no such single-select field; THROWS when the board cannot be read.
 * @param tracker @param {typeof defaultRun} run @returns {RoadmapField | null}
 */
export function roadmapFieldOf(tracker: Tracker, run: typeof defaultRun): RoadmapField | null {
  const { argumentsRunOf, roadmapFieldOf: fieldOf } = rows();
  return fieldOf({ owner: tracker.board.owner, boardNumber: tracker.board.number, field: ROADMAP_FIELD, run: argumentsRunOf(run) });
}

/** The epic's value: the one on the row's own board when it has one, else the first value on any project it is boarded to. @param {RoadmapItem[]} items @param {Tracker} tracker @returns {string | null} */
export function epicRoadmapValue(items: RoadmapItem[], tracker: Tracker): string | null {
  const own = items.find((item) => item.number === tracker.board.number && item.owner.toLowerCase() === tracker.board.owner.toLowerCase());
  return own?.value ?? items.find((item) => item.value !== null)?.value ?? null;
}

export type RoadmapPlan = { refusal: string } | { set: { field: RoadmapField; option: { id: string; name: string } } | null; warning: string | null };
