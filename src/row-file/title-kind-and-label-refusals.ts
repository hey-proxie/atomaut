/**
 * `BACKLOG_LABEL` is imported from `project-vocabulary.ts`, not `claim-labels.ts`: `backlog` is not one of that file's four claim-lifecycle labels, and `READY_LABEL` stays there.
 */
import { flagValue } from "../lib/cli-flags.ts";
import { filedByLine } from "../row-claim.ts";
import { PROJECT_NUMBER } from "../board-snapshot.ts";
import { REPO } from "../project-identity.ts";
import { DEFECT_LABEL } from "../defect-class-line.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { boardItemOf } from "../ticket-port/project-membership.ts";
import { adopterRowKind } from "../work-gate/org-health.ts";
import { rows } from "../plugins/rows.ts";
import { inLane } from "../lane-ownership.ts";
import { READY_LABEL, STATE_LABELS } from "../claims/claim-labels.ts";
import { BACKLOG_LABEL, OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE, OUT_OF_RELEASE_MILESTONE, LANE_PREFIX, LANE_ANY_LABEL, LANES_FILE_PATH } from "../project-vocabulary.ts";
import { ALLOW_SAME_TITLE_FLAG, KIND_FLAG, KIND_LABELS, READY_FLAG, ROADMAP_FIELD, defaultRun, openRowTitled, titleFromArgv, type Tracker } from "./issue-body-and-region-checks.ts";

/**
 * The refusal at the door for a title an open row in the same tracker already carries, the second copy of a filing run launched twice. `null` lets the filing go on: no title, the override given, or no open row has it. A read that failed refuses, since it cannot say there is no twin.
 * @param argv the arguments the filing was asked with
 * @param tracker the tracker the row is filed in
 * @param run the runner that reads the open rows
 */
export function duplicateTitleRefusal(argv: string[], tracker: Tracker, run: (cmd: string, args: string[]) => string): string | null {
  const title = titleFromArgv(argv);
  if (title === null || argv.includes(ALLOW_SAME_TITLE_FLAG)) return null;
  const found = openRowTitled(title, tracker.repo, run);
  if (found === null) return null;
  if (found === "unreadable") {
    return `row-file: REFUSING to file -- the open rows of ${tracker.repo} could not be read, so whether one already has the title "${title.trim()}" is unknown. `
      + `Nothing was filed. Run it again; to file without the check, pass \`${ALLOW_SAME_TITLE_FLAG}\` (#4294).`;
  }
  return `row-file: REFUSING to file -- an open row #${found.number} already has this title ("${title.trim()}") in ${tracker.repo}. If this is a retry, `
    + `#${found.number} is the row you filed. To file a second row on purpose, change the title or pass \`${ALLOW_SAME_TITLE_FLAG}\`. Nothing was filed (#4294).`;
}

/**
 * The refusal for a `--kind` this tool does not know, or null. It runs before anything is filed.
 * @param argv the arguments the filing was asked with
 */
export function kindRefusal(argv: string[]): string | null {
  const unknown = kindValuesFromArgv(argv).filter((value) => !Object.hasOwn(KIND_LABELS, value));
  if (unknown.length === 0) return null;
  return `row-file: REFUSING to file -- \`--kind ${unknown.join(", ")}\` is not a kind this tool knows (${Object.keys(KIND_LABELS).join(", ")}). `
    + "Nothing was filed (#4123).";
}

/**
 * Every `--kind` value given, in either spelling (`--kind X`, `--kind=X`); a `--kind` with nothing after it is the empty string.
 * @param argv the arguments the filing was asked with
 */
export function kindValuesFromArgv(argv: string[]): string[] {
  return argv.flatMap((arg, i) => arg === KIND_FLAG ? [argv[i + 1] ?? ""] : arg.startsWith(`${KIND_FLAG}=`) ? [arg.slice(KIND_FLAG.length + 1)] : []);
}

/**
 * `argv` with `--kind` taken out (`gh issue create` would refuse it) and the label it means put in, once: a filer who also wrote
 * `--label defect` does not get it twice.
 * @param argv the arguments the filing was asked with
 */
export function withKindLabel(argv: string[]): string[] {
  const labels = kindValuesFromArgv(argv).map((value) => KIND_LABELS[(value as keyof typeof KIND_LABELS)]).filter(Boolean);
  if (labels.length === 0) return argv;
  const kept = argv.filter((arg, i) => arg !== KIND_FLAG && argv[i - 1] !== KIND_FLAG && !arg.startsWith(`${KIND_FLAG}=`));
  const given = labelValuesFromArgv(kept).map((label) => label.toLowerCase());
  return [...kept, ...labels.filter((label) => !given.includes(label)).flatMap((label) => ["--label", label])];
}
/** The declaration `primaryMilestoneRefusal` reads: the trackers (which one has milestones) and the `code` and `dora` lists `adopterRowKind` judges a Region by */
export type AdopterDeclaration = Parameters<typeof adopterRowKind>[1] & { tracker: Tracker[]; };

/**
 * The project's own tracker, the first declared, which is also what `REPO`, `PROJECT_OWNER` and `PROJECT_NUMBER` name. Promotion
 * (`--promote=`) and `--board=` act on a row that already exists, found by its number in this tracker; filing takes the one
 * `rowTracker` names.
 */
export const homeTracker = (): Tracker => homeProjectDeclaration().tracker[0];

/**
 * Whether two trackers name the same repository and the same board.
 * @param a the first tracker
 * @param b the second tracker
 */
export const sameTracker = (a: Tracker, b: Tracker): boolean => a.repo === b.repo && a.board.owner === b.board.owner && a.board.number === b.board.number;

/**
 * Is this the milestone that says "outside every release"? Case is folded, as `labelsOutOfRelease` folds it, since a filer's
 * capitalisation is not a second fact. `outOfReleaseMilestone` is injectable so a test can compare against a fixture project's own title.
 * @param milestone the milestone the filing names, or null for none
 * @param outOfReleaseMilestone the title that means outside every release, a11ign's own by default
 */
export const saysOutOfRelease = (milestone: string | null, outOfReleaseMilestone: string = OUT_OF_RELEASE_MILESTONE): boolean =>
  milestone !== null && sameLabel(milestone, outOfReleaseMilestone);

/**
 * The argv to file with: unchanged, unless this row declares itself out of release by one of the two facts that say so, in which case the other is added beside it.
 * Naming the out-of-release milestone asks to be outside every release, so the label is the other spelling of that same answer; a real milestone still gets no label, since only this one is two-faced.
 * @param argv the arguments the filing was asked with
 * @returns the arguments to file with
 */
export function outOfReleaseArgv(argv: string[]): string[] {
  const byLabel = labelsOutOfRelease(argv);
  const milestone = milestoneFromArgv(argv);
  if (byLabel && milestone === null) return [...argv, "--milestone", OUT_OF_RELEASE_MILESTONE];
  if (!byLabel && saysOutOfRelease(milestone)) return [...argv, "--label", OUT_OF_RELEASE];
  return argv;
}

/**
 * What the read-back expects of the release pair, taken from what was filed and never from what was typed: read from the filer's own argv, the half this tool adds is a field nothing confirms.
 * @param filedArgv the argv that reached `gh issue create`
 * @returns the milestone, release label and kind label the filed row should carry
 */
export function releaseExpectation(filedArgv: string[]): { milestone: string | null; releaseLabel: string | null; kindLabel: string | null; } {
  return { milestone: milestoneFromArgv(filedArgv),
    releaseLabel: labelsOutOfRelease(filedArgv) ? OUT_OF_RELEASE : null, kindLabel: kindLabelOf(filedArgv) };
}

/**
 * The `defect` label the filing carries, read from what was filed as `releaseExpectation` reads it, so the read-back asks for it.
 * @param filedArgv the argv that reached `gh issue create`
 */
export function kindLabelOf(filedArgv: string[]): string | null {
  return labelValuesFromArgv(filedArgv).some((label) => sameLabel(label, DEFECT_LABEL)) ? DEFECT_LABEL : null;
}

/**
 * The milestone this filing asked for, or `null`: what the read-back expects to find on the filed row.
 * @param argv the arguments the filing was asked with
 * @returns the milestone title, or null when none was asked for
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
 * Whether this filing says `out-of-release` by label, in any spelling `gh issue create` takes (`--label X`, `--label=X`, `-l X`, `-l=X`, a comma list, any case).
 * One predicate serves both `declaresRelease` and `outOfReleaseArgv`, since each carrying its own exact-spelling copy let `--label out-of-release,docs` be refused as declaring no release.
 * `outOfReleaseLabel` is injectable so a test can use a fixture project's own label.
 * @param argv the arguments the filing was asked with
 * @param outOfReleaseLabel the label that means outside every release, a11ign's own by default
 * @returns whether the filing carries that label
 */
export function labelsOutOfRelease(argv: string[], outOfReleaseLabel: string = OUT_OF_RELEASE): boolean {
  return labelValuesFromArgv(argv).some((label) => sameLabel(label, outOfReleaseLabel));
}

/**
 * Whether the filing declares a release: by the out-of-release label, or by a milestone with a value. A `--milestone` flag with no value declares nothing, so the value is checked rather than the flag's presence.
 * @param argv the arguments the filing was asked with
 * @returns whether the filing declares a release
 */
export function declaresRelease(argv: string[]): boolean {
  if (labelsOutOfRelease(argv)) return true;
  return argv.some((_arg, argIndex) => Boolean(milestoneAt(argv, argIndex)));
}


/**
 * The repository's own open milestones, FETCHED rather than listed here: a literal list is a second copy of something GitHub already holds, and the day it drifts the refusal names milestones that do not exist. `null` when the list could not be read: the rule still stands, only the suggestion degrades.
 * @param deps the runner and the tracker the row is filed in
 * @param deps.run the runner that reads the milestones
 * @param deps.repo the tracker the row is filed in, the home repository by default
 * @returns the open milestone titles, or null when they could not be read
 */
export function openMilestones({ run = defaultRun, repo = REPO }: { run?: typeof defaultRun; repo?: string; } = {}): string[] | null {
  try {
    const titles = milestoneTitlesIn(repo, run);
    return titles.length > 0 ? titles : null;
  } catch {
    return null;
  }
}

function milestoneTitlesIn(repo: string, run: typeof defaultRun): string[] {
  const { argumentsRunOf, milestoneTitlesOf } = rows();
  return milestoneTitlesOf({ repo, run: argumentsRunOf(run) });
}

/**
 * The refusal is followable: it names both doors and, where it can, the exact milestones to choose from, and it never guesses one, since a tool's pick looks decided and a wrong one is worse than an absent one. It refuses before `gh issue create` runs, so a refusal leaves nothing behind; an unreadable list gets its own line, since inside the angle brackets it would read as garbage.
 * @param milestones the open milestone titles, or null when they could not be read
 * @param repo the tracker whose milestones these are, the home repository by default
 * @returns the refusal message
 */
export function milestoneRefusal(milestones: string[] | null, repo: string = REPO): string {
  const either = milestones === null
    ? `  Either: --milestone <a milestone> -- the list could not be read from here; \`gh api repos/${repo}`
      + "/milestones --jq '.[].title'` prints it"
    : `  Either: --milestone <one of ${milestones.map((m) => `"${m}"`).join(", ")}>`;
  return "row-file: REFUSING to file a row that declares no release -- nothing was sent to GitHub.\n"
    + "  The org's health check reads a row with neither a milestone nor `" + OUT_OF_RELEASE + "` as a "
    + "finding within thirty minutes, so a row filed without one is incomplete the moment it lands.\n"
    + `${either}\n`
    + `  Or:     --label ${OUT_OF_RELEASE}, if this row is genuinely outside the release.`;
}

/**
 * `gh` resolves a `--label` name case-insensitively, so `--label=Ready` is the `ready` label. Every comparison here folds case,
 * or `Ready` boards Backlog and `Lane:Orchestrator` files unrefused.
 * @param a the first label
 * @param b the second label
 */
export const sameLabel = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The Project Status option a promoted row must end on, named the same as its label. */
export const READY_STATUS = "Ready";

/** An `epic` is never claimable (no Region, Acceptance or Open-check), so `--board=` boards it at Backlog and never `ready`. */
export const EPIC_LABEL = "epic";
export const BACKLOG_STATUS = "Backlog";

/** The two board labels, which `boardAndVerify` applies after the Status move and nothing else may. */
export const BOARD_LABELS = Object.freeze([BACKLOG_LABEL, READY_LABEL]);

/**
 * One comma list, split the way `gh` splits it.
 * @param value the list as the filer wrote it
 */
const splitLabels = (value: string) => value.split(",").map((label) => label.trim()).filter(Boolean);

/**
 * Every label the filer gave, in any spelling. `row-file` composed its own labels beside these without
 * reading them, so a filer who said what they meant got both meanings.
 * @param argv the arguments the filing was asked with
 * @returns the label names given
 */
export function labelValuesFromArgv(argv: string[]): string[] {
  return labelOccurrences(argv).flatMap((occurrence) => occurrence.values);
}

/**
 * Where each `--label` sits in argv, in every spelling `gh issue create` takes: `--label X`, `--label=X`,
 * `-l X`, `-l=X`. `span` is how many argv entries the occurrence occupies.
 * @param argv the arguments the filing was asked with
 * @returns each occurrence, with its position, span and label values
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
 * Argv with `drop`'s labels taken out of every `--label`. An occurrence left with no value is
 * removed whole, so `gh` is never handed an empty `--label`; one left untouched keeps its original spelling.
 * @param argv the arguments the filing was asked with
 * @param drop the labels to take out
 * @returns the arguments without those labels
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
 * Refused before anything is filed, when the filer's own labels contradict the ones `row-file` applies: a typed lane that differs from the lane the Region derives,
 * since the merge guard would refuse the work that lane takes; and `ready` with `backlog` in any mix of `--ready` and `--label`, which has no reading.
 * A typed lane equal to a derived one is not refused; it is dropped from the create call, and the derived set is applied once, after the Status.
 * @param argv the arguments the filing was asked with
 * @param laneLabels the lane labels the Region derives
 * @returns the refusal, or null when the labels agree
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
 * Which label, and which Project Status option of the same name, this filing gets: `backlog` unless `--ready` is given. A row filed with everything a claimant needs
 * can go straight to Ready; every other row starts in Backlog, since `ready` is a judgement a filer states on purpose, never a default. A `--label=ready` means `--ready`,
 * since read as anything else the row would carry both labels.
 * @param argv the arguments the filing was asked with
 * @returns the board label and its Project Status
 */
export function boardingFor(argv: string[]): { label: string; status: "Backlog" | "Ready"; } {
  const ready = argv.includes(READY_FLAG)
    || labelValuesFromArgv(argv).some((label) => sameLabel(label, READY_LABEL));
  return ready ? { label: READY_LABEL, status: "Ready" } : { label: BACKLOG_LABEL, status: "Backlog" };
}

/**
 * A filing gets exactly one state label, and `boardingFor` already gives it `backlog` or `ready`, so a `--label` naming another of
 * `STATE_LABELS` (`parked`, `epic`, `blocked`, `in-progress`) would be a second one. A state that is not the board label is set by the act that means it
 * (a claim, a hold, a parking) once the row exists.
 * @param argv the arguments the filing was asked with
 * @param given the filer's own labels
 * @returns the refusal, or null when there is no second state label
 */
function secondStateRefusal(argv: string[], given: string[]): string | null {
  const boarding = boardingFor(argv).label;
  const second = given.filter((label) => STATE_LABELS.some((state) => sameLabel(state, label)) && !sameLabel(label, boarding));
  if (second.length === 0) return null;
  return `row-file: REFUSING to file -- --label ${second.join(", ")} would give this row a SECOND state label beside \`${boarding}\`, which the filing writes itself. `
    + `A row is in exactly one of ${STATE_LABELS.join(", ")}; \`parked\` and \`epic\` REPLACE \`${BACKLOG_LABEL}\`, and the state that means it is set once the row exists. Drop the --label. Nothing was filed.`;
}

/**
 * Which `lane:<owner>` labels this row's Region touches, read from the same lane file the merge guard reads, through its `inLane` predicate, so a hand-typed label
 * cannot disagree with the refusal. A review-only lane protects its owner's review, not the right to author, so it derives no label. A Region touching several lanes
 * names all of them, one touching none gets `lane:any`, and a path excepted from a lane does not pull that lane's label onto the row.
 * @param regionFiles the files and directories the Region names
 * @param lanes the lane ownership file, as read
 * @param lanes.lanes the lanes the file lists
 * @returns the lane labels the Region derives
 */
export function laneLabelsFor(regionFiles: string[], lanes: { lanes: import("../lane-ownership.ts").Lane[]; }): string[] {
  const owners = lanes.lanes
    .filter((lane) => lane.reviewOnly !== true)
    .filter((lane) => regionFiles.some((f) => (f.endsWith("/") ? directoryTouchesLane(f, lane.paths)
      : inLane(f, lane.paths) && !inLane(f, lane.except ?? []))))
    .map((lane) => lane.owner);
  return owners.length > 0 ? owners.map((owner) => `${LANE_PREFIX}${owner}`) : [LANE_ANY_LABEL];
}

/**
 * A Region directory (`.github/`) touches a lane whose paths lie inside it, or that it lies inside. Read as a file, `.github/` is in no lane's prefix, and the row
 * would be labelled `lane:any` by omission. An `except` names a file, so it cannot cover a directory.
 * @param directory the Region's directory, ending in `/`
 * @param paths the lane's own prefixes and files
 */
function directoryTouchesLane(directory: string, paths: string[]) {
  return paths.some((path) => path.startsWith(directory) || (path.endsWith("/") && directory.startsWith(path)));
}

/**
 * The issue number from `gh issue create`'s own stdout, a bare URL, on success. `null` for anything that does not end in `/issues/<digits>`, so a caller can tell
 * "filed, but I could not read back what number it got" from a genuine number, rather than guessing.
 * @param output the command's stdout
 * @returns the issue number, or null when the output does not end in one
 */
export function issueNumberFromUrl(output: string): number | null {
  const match = /\/issues\/(\d+)\s*$/.exec(output.trim());
  return match ? Number(match[1]) : null;
}

/**
 * Whether a fresh read-back confirms every record this filing wrote: the board label, the lane labels, the Filed-by line, the milestone and the Project Status.
 * Named, not just a boolean, since a reader fixing a half-boarded row needs to know which did not stick. A flag `gh` accepts is not evidence the field is set, so only a fresh read of the filed row says whether it landed.
 * @param after the filed row as read back
 * @param after.labels the labels the row has now
 * @param after.body the row's body, or null
 * @param after.boardStatus the row's Project Status, or null when it is not on the board
 * @param after.milestone the row's milestone, or null
 * @param expected what the filing was meant to write
 * @param expected.session the session the Filed-by line names, or null for a row someone else filed (`--board=`), whose Filed-by line this act did not write
 * @param expected.label the board label
 * @param expected.status the Project Status option name
 * @param expected.laneLabels the lane labels the Region derives
 * @param expected.milestone the milestone, or null when none was set
 * @param expected.releaseLabel the out-of-release label, if the filing wrote one
 * @param expected.kindLabel the defect label, if the filing wrote one; it is the mark that makes the closing pull request owe a `Class:` line
 * @param expected.projectNumber the board the filing was added to, the home board by default
 * @returns the fields that did not land, empty when everything is confirmed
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
  if (!labelLanded(after.labels, expected.releaseLabel)) missing.push(`the \`${expected.releaseLabel}\` label`);
  if (!labelLanded(after.labels, expected.kindLabel)) missing.push(`the \`${expected.kindLabel}\` label`);
  const missingLanes = expected.laneLabels.filter((label) => !after.labels.includes(label));
  if (missingLanes.length > 0) missing.push(`${missingLanes.map((label) => `\`${label}\``).join("/")} label(s)`);
  const sessionMissing = expected.session !== null && (after.body === null || filedByLine(after.body) !== expected.session);
  if (sessionMissing) {
    missing.push("the Filed-by line");
  }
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
 * Is the issue on this tracker's board, and what Status does it carry? A single targeted GraphQL read of the one issue this filing just created, not a walk of the whole board.
 * The read pages through all the issue's project items, since `--board=` writes on it and a first page of ten once missed an item at position eleven; the board is its owner and its number together, since two trackers may each have a Project 1.
 * @param issueNumber the number of the issue just created
 * @param deps the runner and the tracker whose board is read
 * @param deps.run the runner that reads the board
 * @param deps.tracker the tracker whose board is read, the home tracker by default
 * @returns the Status option name, or `null` if the issue is not on this tracker's Project at all
 */
export function fetchIssueBoardStatus(issueNumber: number, { run = defaultRun, tracker = homeTracker() }: { run?: typeof defaultRun; tracker?: Tracker; } = {}): string | null {
  return boardItemOf(issueNumber, rows().argumentsRunOf(run), tracker)?.fieldValueByName?.name ?? null;
}

/**
 * The roadmap value: every row filed under a roadmap epic is linked to it and given the epic's `Roadmap` value on the project it is boarded to, in any repository.
 * A read that fails is a refusal, never "the epic has no value": absence is not proof, and a filing that guessed would file the row without the value it exists to give.
 * Every read goes through `run` (or the injected readers), so a test needs no token.
 */
export type RoadmapItem = { id: string; number: number; owner: string; value: string | null };
export type RoadmapField = { projectId: string; fieldId: string; options: { id: string; name: string }[] };

/**
 * @param parent a `--parent` value: `516`, `#516`, a GitHub issue URL or `owner/repo#516`
 * @param repo the tracker the row is filed in
 * @returns the repository and number the parent names, or null
 */
export function parentRef(parent: string, repo: string): { repo: string; number: number } | null {
  const value = parent.trim();
  const bare = /^#?(\d+)$/.exec(value);
  if (bare) return { repo, number: Number(bare[1]) };
  const url = /^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\/?$/.exec(value);
  if (url) return { repo: url[1], number: Number(url[2]) };
  const qualified = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(value);
  return qualified ? { repo: qualified[1], number: Number(qualified[2]) } : null;
}

/**
 * The `--parent` value in either spelling `gh` takes (`--parent=X`, `--parent X`), or `null`; the last one given wins, as `gh` takes it.
 * @param argv the arguments the filing was asked with
 * @returns the parent value, or null when none was given
 */
export function parentFromArgv(argv: string[]): string | null {
  let found: string | null = null;
  argv.forEach((arg, argIndex) => {
    if (arg.startsWith("--parent=")) found = arg.slice("--parent=".length);
    else if (arg === "--parent") found = argv[argIndex + 1] ?? "";
  });
  return found;
}

/**
 * @param argv the arguments the filing was asked with
 * @returns the `--roadmap=` value, `null` when the flag is absent
 */
export function roadmapFromArgv(argv: string[]): string | null {
  return flagValue(argv, "roadmap") ?? null;
}

/**
 * Every project item of one issue with its `Roadmap` value, paged. THROWS on a failed call or an unexpected shape.
 * @param issue the issue whose items are read
 * @param issue.repo the repository the issue is in
 * @param issue.number the issue's number
 * @param run the runner that reads the items
 * @returns the issue's project items, each with its Roadmap value
 */
export function roadmapItemsOf(issue: { repo: string; number: number }, run: typeof defaultRun): RoadmapItem[] {
  const { argumentsRunOf, roadmapItemsOf: itemsOf } = rows();
  return itemsOf({ repo: issue.repo, number: issue.number, field: ROADMAP_FIELD, run: argumentsRunOf(run) });
}

/**
 * The `Roadmap` field of a tracker's board, with the ids a write needs and the OPTIONS the project holds now, read live since others add options. `null` when the board has no such single-select field; THROWS when the board cannot be read.
 * @param tracker the tracker whose board is read
 * @param run the runner that reads the field
 * @returns the field, or null when the board has none
 */
export function roadmapFieldOf(tracker: Tracker, run: typeof defaultRun): RoadmapField | null {
  const { argumentsRunOf, roadmapFieldOf: fieldOf } = rows();
  return fieldOf({ owner: tracker.board.owner, boardNumber: tracker.board.number, field: ROADMAP_FIELD, run: argumentsRunOf(run) });
}

/**
 * The epic's value: the one on the row's own board when it has one, else the first value on any project it is boarded to.
 * @param items the epic's project items, each with its Roadmap value
 * @param tracker the tracker the row is filed in
 * @returns the value, or null when no project holds one
 */
export function epicRoadmapValue(items: RoadmapItem[], tracker: Tracker): string | null {
  const own = items.find((item) => item.number === tracker.board.number && item.owner.toLowerCase() === tracker.board.owner.toLowerCase());
  return own?.value ?? items.find((item) => item.value !== null)?.value ?? null;
}

export type RoadmapPlan = { refusal: string } | { set: { field: RoadmapField; option: { id: string; name: string } } | null; warning: string | null };
