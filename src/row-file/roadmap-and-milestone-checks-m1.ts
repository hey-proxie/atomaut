/**
 * Split out of `src/row-file/roadmap-and-milestone-checks.ts` so every part stays within 500 lines (max-lines burndown, module 25 declarations).,Moved: SpecLintAtPromotion, SpecReviewDeps, boardFromArgv, boardLane, chooseTracker, disagreementLine, ensureLabelsOn, ensureReleaseLabel, failedLabelWrite, labelSetForPromotion, laneLabelsOrRefusal, machineRoots, openUnclaimedGate, primaryMilestoneRefusal, primaryMilestoneTitles, primaryTitlesAmong, promoteFromArgv, promotionLabelsSettled, readSpecLintFlag, reportAcceptanceRouting, reportNothingFiled, specLintDeps, unverifiedPromotionFields, usesMilestones, withAcceptanceLane. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  fleetOrLabAcceptance, untrimmedFleetMention, declarationDisagreement,
} from "../acceptance-commands/command-classes-and-declarations.ts";
import { existsSync, readFileSync } from "node:fs";
import { flagValue } from "../lib/cli-flags.ts";
import { fetchLabels as fetchIssueLabels, ensureLabelsExist } from "../row-claim.ts";
import { PROJECT_NUMBER } from "../board-snapshot.ts";
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project-identity.ts";
import { declaredRegionFiles, splitRegionEntry } from "../region-paths.ts";
import { HOME_SETTINGS, homeProjectDeclaration } from "../project-config.ts";
import { projectRootOrRefuse } from "../lib/settings-root.ts";
import { rowTracker, trackerNamed } from "../row-tracker.ts";
import { adopterFacingDeclared, adopterRowKind } from "../work-gate/org-health.ts";
import { PRIMARY_MILESTONE_LINE } from "../org-health/thresholds.ts";
import { loadLanes } from "../lane-ownership.ts";
import { type DecisionDeps } from "../decision-provider.ts";
import { attempt } from "../lib/attempt.ts";
import { machineDeps, reviewSpec } from "../spec-lint.ts";
import { specLintFlagOf, type LintDeps } from "../spec-lint-promotion.ts";
import { CLAIM_LABEL, READY_LABEL } from "../claim-labels.ts";
import {
  BACKLOG_LABEL, OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE, OUT_OF_RELEASE_MILESTONE, LANE_PREFIX,
  LANE_ANY_LABEL, LANES_FILE_PATH, FLEET_QUESTION,
} from "../project-vocabulary.ts";
import {
  READY_STATUS, labelRefusal, labelsOutOfRelease, laneLabelsFor, milestoneFromArgv, sameLabel,
  sameTracker, type AdopterDeclaration,
} from "./title-kind-and-label-refusals.ts";
import {
  TRACKER_FLAG, checkoutOfKey, defaultRun, repoHasTopLevelDir, type Tracker,
} from "./issue-body-and-region-checks.ts";

/**
 * #4078: THE TRACKER THIS ROW IS FILED IN -- `--tracker=<key>` when given, else the one `rowTracker` reads off its Region. A key the
 * project does not declare is refused before anything is filed, naming the keys it does.
 *
 * `note` is the one line printed when the Region COULD NOT BE READ and a choice was actually made: with one declared tracker there is no
 * choice and nothing to say, and an explicit `--tracker=` has not read the Region at all.
 * @param argv @param {string} body @param {Parameters<typeof rowTracker>[1] & { tracker: Tracker[] }} declaration
 * @returns
 */
export function chooseTracker(argv: string[], body: string, declaration: Parameters<typeof rowTracker>[1] & { tracker: Tracker[]; }): { tracker: Tracker; note: string | null; } | { refusal: string; } {
  const key = flagValue(argv, "tracker");
  if (key !== undefined) {
    const named = trackerNamed(declaration.tracker, key);
    return "refusal" in named ? named : { tracker: named.tracker, note: null };
  }
  const { tracker, unreadable } = rowTracker(declaredRegionFiles(body), declaration, declaration.tracker);
  const note = unreadable && declaration.tracker.length > 1
    ? `row-file: the Region could not be read (it names no path), so the row went to the org tracker, ${tracker.repo}. `
      + `Name the tracker with \`${TRACKER_FLAG}<key>\` if that is wrong.`
    : null;
  return { tracker, note };
}

/**
 * #4378: AN ORG ROW IS NOT FILED INTO THE PRIMARY MILESTONE. The milestone's open-row count was read as progress, and org rows filed into it hid a product stall (the chairman, 2026-10-09). The row is judged by
 * `adopterRowKind`, #3820's `rowKind` over the repositories not declared `adopterFacing: false`; the refusal names the Region entry that made it org and the two ways out. A Region that cannot be read is org by
 * `rowKind`'s own word and is refused saying so. (An `epic` never reaches this: it takes its state label after filing, and the clock does not judge one.) DORMANT until the declaration names `adopterFacing` once, and for a tracker with no
 * milestones of its own. A milestone list that cannot be read files the row with a warning: the clock (`milestoneClockFact`) does not count an org row either way.
 * @param argv the filing's arguments, from which the milestone is read
 * @param body the row's body, read for its `## Region` section
 * @param tracker the tracker the row is filed into
 * @param declaration the adopter declaration, which judges the row's kind
 * @param deps @returns {string | null}
 * @param deps.primaryMilestones the reader of the tracker's primary milestone titles
 * @param deps.run the `gh` call, the real one unless a test hands it another
 */
export function primaryMilestoneRefusal(argv: string[], body: string, tracker: Tracker, declaration: AdopterDeclaration, { primaryMilestones, run }: { primaryMilestones: typeof primaryMilestoneTitles; run: typeof defaultRun; }): string | null {
  const milestone = milestoneFromArgv(argv);
  if (milestone === null || !usesMilestones(tracker, declaration) || !adopterFacingDeclared(declaration)) return null;
  const primaries = primaryMilestones({ run, repo: tracker.repo });
  if (primaries === null) {
    process.stderr.write(`row-file: warning: could not read ${tracker.repo}'s milestones, so whether "${milestone}" is the primary one was not checked.\n`);
    return null;
  }
  if (!primaries.some((title) => sameLabel(title, milestone))) return null;
  const { kind, because } = adopterRowKind(declaredRegionFiles(body), declaration);
  if (kind === "adopter") return null;
  return `row-file: REFUSING to file an org row into the primary milestone "${milestone}" -- nothing was sent to GitHub.\n`
    + `  The milestone holds adopter-facing rows only (#4378), and this row is not one: ${because}.\n`
    + `  Either: --milestone "${OUT_OF_RELEASE_MILESTONE}" --label ${OUT_OF_RELEASE} -- the row is org work and is outside the release\n`
    + "  Or:     the tracker the row belongs in (`--tracker=<key>`), if it is not this project's work at all";
}

/**
 * #4378: THE TITLES OF THE TRACKER'S OPEN MILESTONES WHOSE DESCRIPTION CARRIES THE `Primary: yes` LINE -- the milestone is data `ceo` sets (#4231), never a title this file knows. `null` when the list
 * could not be read, which is "could not say" and not "none".
 * @param [deps] @returns {string[] | null}
 * @param deps.run the run
 * @param deps.repo the string
 */
export function primaryMilestoneTitles({ run = defaultRun, repo = REPO }: { run?: typeof defaultRun; repo?: string; } = {}): string[] | null {
  try {
    const code = rows();
    return primaryTitlesAmong(code.milestonesOf({ repo, run: code.argumentsRunOf(run) }));
  } catch {
    return null; // CANNOT_ASK: `primaryMilestoneRefusal` says so and files, rather than refusing on a read it could not make
  }
}

function primaryTitlesAmong(listed: ReturnType<ReturnType<typeof rows>["milestonesOf"]>): string[] {
  return listed.filter((milestone) => PRIMARY_MILESTONE_LINE.test(String(milestone.description ?? ""))).map((milestone) => String(milestone.title ?? ""));
}

/**
 * #883: the lane label(s) for this row, or the refusal to print -- pulled out of `createIssue` to keep
 * that function's own complexity under this repo's gate, same shape as `boardAndVerify`'s own extraction:
 * one concept (derive from the file the merge guard reads, or refuse rather than guess) written out
 * rather than a genuinely separate responsibility. A missing or malformed `docs/lane-ownership.json` is
 * CANNOT_ASK, never "nothing has a lane" (the rule the retired `workflow-lane-check.mjs`'s `laneVerdict`
 * applies to the merge guard's side of the same file) -- refused BEFORE `gh issue create` runs, so
 * nothing is filed on a guess. `body` is assumed to already carry a `## Region` section: the only caller,
 * `createIssue`, checks that via `fileRefusalReason` first, so `declaredRegionFiles` cannot return `null`
 * here.
 * #1322: and the filer's own `--label` values are READ against the lanes it derives, before anything is filed --
 * see `labelRefusal`. Here rather than in `createIssue` because it is the same question: which labels this row gets.
 * @param body @param {typeof loadLanes} loadLanesConfig @param {string[]} argv
 * @returns
 */
export function laneLabelsOrRefusal(body: string, loadLanesConfig: typeof loadLanes, argv: string[]): { ok: true; laneLabels: string[]; } | { ok: false; message: string; } {
  const lanes = loadLanesConfig();
  if (lanes === null) {
    return { ok: false, message: `row-file: could not read ${LANES_FILE_PATH} (absent, empty or `
      + "malformed) -- refusing to guess which lane this row belongs to. Nothing was filed." };
  }
  const regionFiles = (declaredRegionFiles(body) as string[]);
  const laneLabels = laneLabelsFor(regionFiles, lanes);
  // #1241: THE ACCEPTANCE ANSWERS WHAT THE REGION CANNOT. `laneLabelsFor` derives a lane from PATHS, so a
  // row whose deliverable is not a commit carries none -- #1042 and #1234 both reached `ready`/`lane:any`
  // with an acceptance naming a specific session, and an engineer had to read the body to find out the
  // row was not theirs. Twice. A command that reaches the fleet or the lab names its owner directly.
  //
  // ADDED, never substituted: a row can have BOTH paths and a fleet acceptance (a code half plus a run
  // against real boxes), and dropping the path lane would route it away from the engineer who must write
  // the code. The two lanes answer different questions and a row may need both answers.
  const fleetReason = fleetOrLabAcceptance(body);
  reportAcceptanceRouting(fleetReason, untrimmedFleetMention(body), declarationDisagreement(body));
  const routed = withAcceptanceLane(laneLabels, fleetReason);
  const labelProblem = labelRefusal(argv, routed);
  return labelProblem ? { ok: false, message: labelProblem } : { ok: true, laneLabels: routed };
}

/**
 * #1912: SAY WHICH PATTERN ROUTED THE ROW, or which one a trim swallowed without routing it. #1911 came
 * out `lane:orchestrator` with nothing saying why, and the filer found the cause by reading this module.
 *
 * #1988: THE SECOND TRIM IS NAMED IN THE SAME LINE. A scope-disclaiming paragraph now stops a NAMED
 * pattern routing the row, and a second silent trim would have re-made exactly the defect #1912 closed --
 * so the line says which of the two it was, and what to do about each.
 *
 * #2175: THE ROW'S OWN ANSWER IS THE THIRD THING A LANE CAN BE DECIDED BY, and where it and a pattern
 * disagree the line says so -- it was resolved in the pattern's favour, silently, before. It comes first:
 * it says everything the two lines below would, and says which side won.
 */
function reportAcceptanceRouting(fleetReason: string | null, untrimmed: { reason: string; form: "bullet" | "scope disclaimer"; } | null, disagreement: { declared: "no" | "yes"; routed: boolean; reason: string | null; } | null) {
  if (disagreement) {
    process.stderr.write(`${disagreementLine(disagreement)}\n`);
    return;
  }
  if (fleetReason) {
    process.stderr.write(`row-file: lane:orchestrator added -- the Acceptance ${fleetReason}.\n`);
  } else if (untrimmed) {
    const remedy = untrimmed.form === "bullet"
      ? "bullets are read as describing a test (#1912). If the row DOES it, write that step as a numbered clause"
      : "a paragraph declaring work OUT is read as disclaiming it (#1988). If the row DOES it, say so outside "
        + "that paragraph";
    process.stderr.write("row-file: NOT routed to orchestrator -- a "
      + `${untrimmed.form} in the Acceptance names something that ${untrimmed.reason}, and ${remedy}.\n`);
  }
}

/**
 * #2175: the one stderr line for a declaration that disagrees with the patterns. Each shape names the
 * question it quotes, which side won, and the one thing the filer can do about it.
 * @returns
 */
function disagreementLine({ declared, routed, reason }: { declared: "no" | "yes"; routed: boolean; reason: string | null; }): string {
  const question = `"${FLEET_QUESTION}?"`;
  if (declared === "yes") {
    return `row-file: lane:orchestrator added -- the row declares "Yes" to ${question}, though no pattern in `
      + "the Acceptance names the fleet or the lab. A declaration outranks a pattern (#2175); if the answer "
      + "is wrong, change it.";
  }
  if (routed) {
    return `row-file: lane:orchestrator added although the row declares "No" to ${question} -- the Acceptance `
      + `${reason}. A declaration silences only the named patterns, never an invocation (#2175); if the row `
      + "does not run it, say so without the command, and if it does, change the answer.";
  }
  return `row-file: NOT routed to orchestrator -- the row declares "No" to ${question}, and the Acceptance `
    + `names something that ${reason}. A declaration outranks a pattern (#2175). If the row DOES need it, `
    + "change the answer.";
}

/**
 * #1912: the derived lanes plus `lane:orchestrator` when the Acceptance reaches the fleet or lab -- and
 * `lane:any` DROPPED when it does. `lane:any` means "no lane owns this"; beside `lane:orchestrator` it
 * contradicts it, and #1911 was filed carrying both. A path lane (`lane:ceo`) is kept: that pair is two
 * real answers (#1241), this one was an answer and its negation.
 * @param laneLabels from `laneLabelsFor` @param {string | null} fleetReason
 * @returns
 */
export function withAcceptanceLane(laneLabels: readonly string[], fleetReason: string | null): string[] {
  if (!fleetReason) return [...laneLabels];
  const owned = laneLabels.filter((label) => label !== LANE_ANY_LABEL);
  const orchestratorLane = `${LANE_PREFIX}orchestrator`;
  return owned.includes(orchestratorLane) ? owned : [...owned, orchestratorLane];
}

export function reportNothingFiled(error: unknown): number {
  process.stderr.write(`row-file: gh issue create failed -- nothing was filed. `
    + `${(error as Error).message}\n`);
  return (error as { status?: number }).status ?? 1;
}

/**
 * #4078: THE LABEL THE CREATE ITSELF CARRIES MUST EXIST IN THE TARGET before `gh issue create` names it, which refuses an unknown one. The
 * board and lane labels are made later by `boardAndVerify`; this is the one this tool writes at creation. Only for another tracker: the
 * home tracker has it, and creating the filer's OTHER labels would turn a typo into a new label.
 * @param filedArgv the arguments the create itself carries
 * @param tracker the tracker the row was filed into
 * @param declaration the declaration, whose `tracker` list says whether this tracker uses milestones
 * @param declaration.tracker the declared trackers, of which this tracker is the first when the row uses milestones
 * @param deps the run and the label ensurement this call injects
 * @param deps.run the `gh` call, the real one unless a test hands it another
 * @param deps.ensureLabels the label ensurement, as `ensureLabelsOn` says it
 */
export function ensureReleaseLabel(filedArgv: string[], tracker: Tracker, declaration: { tracker: Tracker[]; }, { run, ensureLabels }: { run: typeof defaultRun; ensureLabels: typeof ensureLabelsOn; }) {
  if (usesMilestones(tracker, declaration) || !labelsOutOfRelease(filedArgv)) return;
  ensureLabels([OUT_OF_RELEASE], { run, repo: tracker.repo });
}

/**
 * #4078: A TRACKER'S MILESTONES ARE THE HOME TRACKER'S ALONE (the declaration's first). The release the milestone names is the product's, and an org row's release is
 * `--label out-of-release` and nothing else: the atomaut tracker has no "Out of release" milestone, so asking `gh` for one fails the
 * filing. So the home tracker keeps the milestone rule exactly as it was and any other tracker NEITHER reads its milestones NOR writes one.
 * @param tracker @param {{ tracker: Tracker[] }} declaration @returns {boolean}
 */
export const usesMilestones = (tracker: Tracker, { tracker: trackers }: { tracker: Tracker[]; }): boolean => sameTracker(tracker, trackers[0]);

/**
 * #4078: THE LABELS, ENSURED IN THE REPOSITORY THE ROW IS FILED IN. `ensureLabelsExist` creates them in the home repository only, so a row
 * filed elsewhere would be refused its `lane:*` and `ready`/`backlog` by `gh issue edit --add-label` (#749). The home repository keeps
 * `ensureLabelsExist` exactly as it was.
 * @param labels @param {{ run?: typeof defaultRun, repo?: string }} [deps]
 */
export function ensureLabelsOn(labels: string[], { run = defaultRun, repo = REPO }: { run?: typeof defaultRun; repo?: string; } = {}) {
  if (repo === REPO) return ensureLabelsExist(labels);
  const code = rows();
  for (const label of labels) code.ensureLabelIn({ repo, name: label, run: code.argumentsRunOf(run) });
}

/** What a promotion asks of the lint. Every field is injectable; absent, it is this machine's. */
export type SpecLintAtPromotion = {
  /** `rows.specLint`. Absent, this checkout's declaration says ({@link readSpecLintFlag}). */
  enabled?: boolean;
  /** The lint's three machine questions. Absent, {@link specLintDeps}. */
  deps?: LintDeps;
  /** Told each refusal's findings. The act sites pass {@link recordSpecLintRefusals}; a bare verdict records nothing. */
  record?: (issueNumber: number, findings: readonly { field: string; rule: string; }[]) => void;
};

export type SpecReviewDeps = {
  /** `rows.specLint`. Absent, this checkout's declaration says. */
  enabled?: boolean;
  run?: typeof defaultRun;
  fetchLabels?: typeof fetchIssueLabels;
  ensureLabels?: typeof ensureLabelsOn;
  /** Jev as `reviewSpec` asks it. Absent, `decide("spec-review", ...)`. */
  ask?: Parameters<typeof reviewSpec>[1];
  /** The decision seam's own deps (a test's fake network). Absent, this host's provider, switches and log. */
  decision?: DecisionDeps;
};

/** `rows.specLint` as the declaration under `settings` (the project's settings root) says it. A root with no declaration is a project that never declared it: OFF. */
export function readSpecLintFlag(settings: string = HOME_SETTINGS): boolean {
  const declarationPath = `${projectRootOrRefuse(settings, "the spec-lint flag (rows.specLint in .agent-org/project.json)")}/.agent-org/project.json`;
  try {
    return specLintFlagOf(readFileSync(declarationPath, "utf8"));
  } catch (cause) {
    void cause; // no declaration at this checkout is a project that never declared the flag: OFF
    return false;
  }
}

/**
 * The row this invocation promotes, or `null` when `--promote=` is absent, empty, or names something
 * that is not a positive integer. Read through `flagValue`, the shared extractor `cli-flags.ts` owns,
 * rather than a sixteenth hand-rolled copy of the same three lines -- that file's own header records
 * what the one copy that drifted did.
 *
 * `null` for BOTH "absent" and "malformed" on purpose: `main` routes on the flag's PRESENCE, so by the
 * time this is asked the flag is known to be there and `null` can only mean the value is unusable.
 * @returns
 */
export function promoteFromArgv(argv: string[]): number | null {
  const value = (flagValue(argv, "promote") ?? "").trim();
  return /^[1-9]\d*$/.test(value) ? Number(value) : null;
}

/**
 * #2111: what a FRESH read fails to confirm about a promotion -- named, never a boolean, for the reason
 * `unverifiedFilingFields` gives: a reader repairing a half-promoted row needs to know WHICH of the three
 * did not stick.
 *
 * THE MIDDLE CLAUSE IS AN ABSENCE, and it is the one the rest of this row is about. The other two ask
 * whether something landed; this asks whether something LEFT, and it is the only one of the three that
 * was never checked by anything before today.
 * @returns empty when the promotion is confirmed
 */
export function unverifiedPromotionFields(after: { labels: string[]; boardStatus: string | null; }): string[] {
  const missing = [];
  if (!after.labels.some((label) => sameLabel(label, READY_LABEL))) missing.push(`the \`${READY_LABEL}\` label`);
  if (after.labels.some((label) => sameLabel(label, BACKLOG_LABEL))) {
    missing.push(`the REMOVAL of \`${BACKLOG_LABEL}\` -- it is still on the row, which is exactly the `
      + "double-counted stock #2111 is about, reported here rather than passed over");
  }
  if (after.boardStatus !== READY_STATUS) {
    missing.push(after.boardStatus === null
      ? `Project ${PROJECT_NUMBER} membership`
      : `Project ${PROJECT_NUMBER} Status (reads "${after.boardStatus}", not "${READY_STATUS}")`);
  }
  return missing;
}

export function failedLabelWrite(issueNumber: number, error: unknown): string {
  return `row-file: #${issueNumber}'s Status is now "${READY_STATUS}" but `
    + `the label write FAILED -- ${(error as Error).message}\n  The labels are UNTOUCHED: one `
    + `PUT sets the whole list, so there is no half-applied add or remove to unpick -- the row still `
    + `reads \`${BACKLOG_LABEL}\` and is still counted as promotable stock, exactly as before this ran. `
    + `It is NOT in the both-labels state this row is about. What is now inconsistent is the board: `
    + `Status "${READY_STATUS}" beside a \`${BACKLOG_LABEL}\` label.\n  The repair is this act: run `
    + `\`pnpm run row-file --promote=${issueNumber} --session=<you>\` again. It is idempotent -- the `
    + "Status move is a no-op and the label write is the same one request.";
}

/**
 * #2111: whether the labels ALREADY say what a promotion would write, so nothing need be written at all.
 *
 * Asked because a set write that changes nothing is still a WRITE, and a write can still clobber: an
 * already-Ready row must cost no label request, and still have all three facts verified below. The
 * measured half-promoted state (both labels) is NOT settled and is repaired by the one write.
 */
export function promotionLabelsSettled(labels: string[]) {
  return labels.some((label) => sameLabel(label, READY_LABEL)) && !labels.some((label) => sameLabel(label, BACKLOG_LABEL));
}

/**
 * #2111 REWORK (reviewer's blocker on `3de784b0`, 2026-09-23): THE LABEL WRITE IS ONE SET REPLACEMENT,
 * AND IT IS NOT `gh issue edit --add-label … --remove-label …`.
 *
 * The first version of this act packed the add and the remove into a single `gh issue edit` and claimed
 * that one INVOCATION made them one WRITE. **This repository already records that it does not.**
 * `row-claim.ts`'s #749 comment carries #677's own live reproduction (13:23:15Z): the SAME command's
 * `--remove-label` applied while every `--add-label` in it did not. `gh` resolves label names and applies
 * the halves separately, so a half that fails leaves the other standing -- an invocation count is not an
 * atomicity proof, and a read-back can REPORT the wrong state but never stop it being observed. The
 * reviewer read that comment against this file's claim and was right to refuse it.
 *
 * `PUT /repos/{repo}/issues/{n}/labels` -- GitHub's "Set labels for an issue" -- sets the whole list in
 * ONE request: no add half and no remove half to come apart, so either the row's labels are exactly this
 * list or the request failed and they are UNTOUCHED. Verified at the wire on 2026-09-23 with `GH_DEBUG=api`
 * against a nonexistent row (404, so nothing was written): `-f 'labels[]=<name>'` repeated builds
 * `{"labels":[…]}` and `gh` sends exactly one PUT.
 *
 * **The replacement semantics are not taken on trust.** If this endpoint turned out to be additive,
 * `backlog` would survive the write, and `unverifiedPromotionFields`' middle clause -- the one that asks
 * whether something LEFT -- refuses to report success. The first real run MEASURES the assumption instead
 * of resting on it, and `row-file.test.ts` drives an additive fake to pin that refusal.
 *
 * **What the set form costs, stated rather than hidden.** A full-set write carries every OTHER label the
 * row holds, so a label added by somebody else between the read and the write is ERASED rather than merely
 * outraced. That is why the set is computed from `freshLabelsForWrite`'s read -- one request older, not a
 * Project round trip older -- and why a claim found in that read is refused rather than written over.
 * GitHub offers no compare-and-set on labels (no `If-Match`), so the window narrows and never closes. A
 * delta write has no such window and is not atomic; between erasing a label on a row twice verified
 * unclaimed and silently double-counting a row for 25 minutes, this row's own measurement is what picks.
 *
 * @param labels the row's labels as read immediately before the write
 * @returns the whole list the row must carry after it: `ready` in, `backlog` out, all else kept
 */
export function labelSetForPromotion(labels: string[]): string[] {
  const kept = labels.filter((label) => !sameLabel(label, BACKLOG_LABEL) && !sameLabel(label, READY_LABEL));
  return [READY_LABEL, ...kept];
}

/**
 * The lint's three questions from this machine, with ONE change from `machineDeps`: a file is looked for on `origin/main` of the repository's checkout, as
 * `absentRegionTopDirReason` does, and not in its working tree, which lags `origin/main` on a host nobody pulls in. A refusal for a file that exists is the failure
 * this lint cannot afford. A repository with no checkout on this disk has no root, so its prefix is `null` (could not tell), never a refusal.
 */
export function specLintDeps(roots: Record<string, string> = machineRoots()): LintDeps {
  return {
    ...machineDeps(roots),
    // `repoHasTopLevelDir` is `git ls-tree origin/main -- <path>`, and answers for any path; `null` when git cannot say.
    fileExists: (entry) => {
      const { key, path } = splitRegionEntry(entry);
      const root = roots[key];
      return root === undefined ? null : repoHasTopLevelDir(root, path);
    },
  };
}

/** The checkout on this disk of each repository prefix (`""` is the row's own) a Region can name; a repository with none is absent. */
function machineRoots(): Record<string, string> {
  const roots: Record<string, string> = {};
  for (const key of ["", ...homeProjectDeclaration().code.map((entry) => entry.key)]) {
    const checkout = checkoutOfKey(key);
    if (checkout !== null && existsSync(checkout)) roots[key] = checkout;
  }
  return roots;
}

/**
 * #4456: the half of `promoteGate` that is about the ROW'S STATE (readable, open, not claimed), split out so `--board=` can apply it to an
 * `epic` without the claimability body check an epic can never pass. `labels` is what the read saw, for the caller that routes on it.
 * @returns
 */
export function openUnclaimedGate(issueNumber: number, { fetchLabels }: { fetchLabels: typeof fetchIssueLabels; }): { refusal: string | null; labels: string[]; } {
  const read = attempt(() => fetchLabels(issueNumber));
  if (!read.ok) {
    return { labels: [], refusal: `row-file: REFUSING to promote -- #${issueNumber}'s labels could not be read, and a `
      + `promotion that cannot see what the row already carries cannot know what to write. `
      + `${(read.error as Error).message}` };
  }
  const before = read.value;
  // `state` is OPTIONAL on `fetchLabels`' own contract (#752) -- absent reads as "not verified closed",
  // never as closed, so a caller's fixture that omits it behaves exactly as an open row does.
  if (before.state === "CLOSED") {
    return { labels: before.labels, refusal: `row-file: REFUSING to promote -- #${issueNumber} is CLOSED. Ready means a session `
      + "may pick it up now, and nothing may pick up a closed row. Reopen it first if it is still work." };
  }
  if (before.labels.includes(CLAIM_LABEL)) {
    return { labels: before.labels, refusal: `row-file: REFUSING to promote -- #${issueNumber} is already claimed (\`${CLAIM_LABEL}\`). `
      + `Promoting it would leave \`${READY_LABEL}\` beside \`${CLAIM_LABEL}\`, which \`ready-label-audit\` `
      + "reports as a HAND CLAIM: a claim made outside `row-claim.ts`. That reading is strong evidence "
      + `rather than proof -- the claim path removes \`${READY_LABEL}\` in a SECOND call (#749), so a claim whose `
      + "removal did not land leaves the same pair -- but a promote act that MINTED the state deliberately "
      + "would point the audit at the mechanism for something this command did. Decline the claim first "
      + "(`row-claim.ts decline "
      + `${issueNumber} --session=<whoever holds it>\`), which restores \`${READY_LABEL}\` by itself.` };
  }
  return { refusal: null, labels: before.labels };
}

/**
 * The `lane:<owner>` label `--lane=` names, or a refusal. Checked against the lanes file (`any` is always
 * a lane) because `ensureLabels` would otherwise MINT `lane:typo` and board the row under it.
 * @param argv @param {typeof loadLanes} loadLanesConfig
 * @returns
 */
export function boardLane(argv: string[], loadLanesConfig: typeof loadLanes): { label: string; } | { refusal: string; } {
  const owner = (flagValue(argv, "lane") ?? "").trim();
  if (owner === "") {
    return { refusal: "row-file: REFUSING to board -- `--lane=<owner>` is required: a Ready row with no lane "
      + "is the state this act exists to end. Use `--lane=any` for a row no lane owns. Nothing was changed." };
  }
  const lanes = loadLanesConfig();
  const known = lanes === null ? null : lanes.lanes.map((lane) => lane.owner);
  const laneRefused = lanes === null || (owner !== "any" && !known?.includes(owner));
  if (laneRefused) {
    return { refusal: lanes === null
      ? `row-file: could not read ${LANES_FILE_PATH} -- refusing to guess whether \`${owner}\` is a lane. `
        + "Nothing was changed."
      : `row-file: REFUSING to board -- \`${owner}\` is not a lane owner in ${LANES_FILE_PATH} `
        + `(${["any", ...(known ?? [])].join(", ")}). Nothing was changed.` };
  }
  return { label: `${LANE_PREFIX}${owner}` };
}

/**
 * The row to board, or `null` when `--board=` is empty or not a positive integer. `main` routes on the
 * flag's PRESENCE, so `null` can only mean the value is unusable -- and must refuse, never file.
 * @returns
 */
export function boardFromArgv(argv: string[]): number | null {
  const value = (flagValue(argv, "board") ?? "").trim();
  return /^[1-9]\d*$/.test(value) ? Number(value) : null;
}
