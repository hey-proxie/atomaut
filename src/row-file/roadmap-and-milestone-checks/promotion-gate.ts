/**
 * What must be true of a row before it is promoted or boarded: it is open and unclaimed, its body is one a session could claim, and the spec lint and the Region directories accept it. Also the spec lint flag that switches the lint on.
 */
import { existsSync, readFileSync } from "node:fs";
import { HOME_SETTINGS, homeProjectDeclaration } from "../../project/project-config.ts";
import { projectRootOrRefuse } from "../../lib/settings-root.ts";
import { attempt } from "../../lib/attempt.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { fetchLabels as fetchIssueLabels } from "../../row-claim.ts";
import { templateFieldsReason } from "../../row-claim/template-fields-rule.ts";
import { CLAIM_LABEL, READY_LABEL } from "../../claims/claim-labels.ts";
import { testsFirstOf } from "../../pulls/merge-guard.ts";
import { regionPathTokens, splitRegionEntry } from "../../specs/region-paths.ts";
import { stateEntryPath } from "../../host/host-config.ts";
import { FAILURE_LEDGER_FILE, SPEC_LINT_REFUSED_KIND, recordFailure } from "../../failures/failure-ledger.ts";
import { lintRowBody, machineDeps, specLintFlagOf, specLintRefusalReason, type LintDeps } from "../../specs/spec-lint.ts";
import { absentRegionTopDirReason, checkoutOfKey, defaultRun, fileRefusalReason, repoHasTopLevelDir } from "../issue-body-and-region-checks.ts";

/** What a promotion asks of the lint. Every field is injectable; absent, it is this machine's. */
export type SpecLintAtPromotion = {
  /** `rows.specLint`. Absent, this checkout's declaration says ({@link readSpecLintFlag}). */
  enabled?: boolean;
  /** The lint's three machine questions. Absent, {@link specLintDeps}. */
  deps?: LintDeps;
  /** Told each refusal's findings. The act sites pass {@link recordSpecLintRefusals}; a bare verdict records nothing. */
  record?: (issueNumber: number, findings: readonly { field: string; rule: string; }[]) => void;
};

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|go|rs|sh)$/i;
const TEST_FILE_NAME = /(?:\.(?:test|spec)\.[a-z]+$|(?:^|\/)test_[^/]+$|_test\.[a-z]+$)/i;
/** A row that says it carries a spec: the fence's opening (a block never closed included, so it is refused as missing and not read as none), a `Spec` heading, or `Spec:`. */
const SPEC_MARKER = /^[ \t]*(?:```spec\b|#{1,6}[ \t]*spec\b|(?:\*\*|__)?spec:)/im;

/**
 * #2111: everything that must be true BEFORE anything is written -- the row exists, is open, is not
 * already claimed, and its body is still claimable. Every refusal here leaves the row untouched.
 * @param issueNumber the number
 * @param deps
 * The labels it reads are NOT handed on: `writePromotionLabels` reads them again immediately before the
 * write, because a set write computed from a read this old could erase a label added since (#2111 rework).
 * @param deps.run the run
 * @param deps.fetchLabels the fetchLabels
 * @param deps.specLint the SpecLintAtPromotion
 * @returns
 */
export function promoteGate(issueNumber: number, deps: { run: typeof defaultRun; fetchLabels: typeof fetchIssueLabels; specLint?: SpecLintAtPromotion; }): { refusal: string | null; } {
  const state = openUnclaimedGate(issueNumber, deps);
  return state.refusal === null ? { refusal: claimableBodyRefusal(issueNumber, deps.run, deps.specLint) } : { refusal: state.refusal };
}

/**
 * The half of `promoteGate` about the row's state (readable, open, not claimed), split out so `--board=` can apply it to an epic without the body check an epic can never pass. `labels` is what the read saw, for the caller that routes on it.
 * A missing `state` is not verified closed, so a fixture that omits it reads as an open row.
 * @param issueNumber the row's issue number
 * @param deps the label reader
 * @param deps.fetchLabels the reader of the row's labels
 * @returns the refusal, or `null` when the row is open and unclaimed, with the labels read
 */
export function openUnclaimedGate(issueNumber: number, { fetchLabels }: { fetchLabels: typeof fetchIssueLabels; }): { refusal: string | null; labels: string[]; } {
  const read = attempt(() => fetchLabels(issueNumber));
  if (!read.ok) return { labels: [], refusal: unreadRowLabelsRefusal(issueNumber, read.error) };
  const before = read.value;
  if (before.state === "CLOSED") return { labels: before.labels, refusal: closedRowRefusal(issueNumber) };
  if (before.labels.includes(CLAIM_LABEL)) return { labels: before.labels, refusal: claimedRowRefusal(issueNumber) };
  return { refusal: null, labels: before.labels };
}

function unreadRowLabelsRefusal(issueNumber: number, error: unknown): string {
  return `row-file: REFUSING to promote -- #${issueNumber}'s labels could not be read, and a `
    + `promotion that cannot see what the row already carries cannot know what to write. `
    + `${(error as Error).message}`;
}

function closedRowRefusal(issueNumber: number): string {
  return `row-file: REFUSING to promote -- #${issueNumber} is CLOSED. Ready means a session `
    + "may pick it up now, and nothing may pick up a closed row. Reopen it first if it is still work.";
}

function claimedRowRefusal(issueNumber: number): string {
  return `row-file: REFUSING to promote -- #${issueNumber} is already claimed (\`${CLAIM_LABEL}\`). `
    + `Promoting it would leave \`${READY_LABEL}\` beside \`${CLAIM_LABEL}\`, which \`ready-label-audit\` `
    + "reports as a HAND CLAIM: a claim made outside `row-claim.ts`. That reading is strong evidence "
    + `rather than proof -- the claim path removes \`${READY_LABEL}\` in a SECOND call (#749), so a claim whose `
    + "removal did not land leaves the same pair -- but a promote act that MINTED the state deliberately "
    + "would point the audit at the mechanism for something this command did. Decline the claim first "
    + "(`row-claim.ts decline "
    + `${issueNumber} --session=<whoever holds it>\`), which restores \`${READY_LABEL}\` by itself.`;
}

/**
 * Whether the row's body is one a session could claim. `null` is yes. A promotion records what the spec lint refused; a bare call to `promoteRefusalReason` records nothing.
 * @param issueNumber the row's issue number
 * @param run the `gh` call
 * @param specLint the spec lint's settings at promotion
 * @returns the refusal, or `null` when the body is claimable
 */
export function claimableBodyRefusal(issueNumber: number, run: typeof defaultRun, specLint: SpecLintAtPromotion = {}): string | null {
  const body = attempt(() => rowBodyOf(issueNumber, run));
  if (!body.ok) {
    return `row-file: REFUSING to promote -- #${issueNumber}'s body could not be read, so the `
      + `claimability check below could not be asked. ${(body.error as Error).message}`;
  }
  return promoteRefusalReason(body.value, issueNumber, { absentDeps: {}, specLint: { record: recordSpecLintRefusals, ...specLint } });
}

/**
 * A row's body, as the code host prints it. This is the one read of it on the promotion path: the claimability check and Jev's reading of the spec both go through it.
 * @param issueNumber the row's issue number
 * @param run the `gh` call, the real one unless a test hands it another
 * @returns the body text
 */
export function rowBodyOf(issueNumber: number, run: typeof defaultRun): string {
  const code = rows();
  return code.bodyTextOfRowIn({ repo: REPO, number: issueNumber, run: code.argumentsRunOf(run) });
}

/**
 * One ledger line per finding (row, field, rule). Never throws: `recordFailure` says an append it could not make on stderr, and the refusal is what it was.
 * @param issueNumber the row's issue number
 * @param findings the lint's findings for the row
 * @param given the ledger's path and clock, both optional
 * @param given.logPath the failure ledger's path, the state directory's by default
 * @param given.now the time of the record, now by default
 */
export function recordSpecLintRefusals(issueNumber: number, findings: readonly { field: string; rule: string; }[],
  { logPath = stateEntryPath(FAILURE_LEDGER_FILE), now = Date.now() }: { logPath?: string; now?: number; } = {}): void {
  for (const { field, rule } of findings) recordFailure({ logPath, classKey: SPEC_LINT_REFUSED_KIND, ref: `#${issueNumber} ${field} ${rule}`, now });
}

/**
 * Asked of the row's existing body, through the two rules that already own this question: `templateFieldsReason` (the claim side's) and `fileRefusalReason` (the filing side's), never a third copy that could drift from either.
 * A promote act that skipped these would publish an unclaimable Ready row, which is worse than the unpromoted one it came from: the gate offers it, a session claims it, and `row-claim` refuses after the round trip.
 * @param body the row's existing body, or `null`
 * @param issueNumber the row's issue number
 * @param options the seams of the Region directory check, and the spec lint's settings at promotion
 * @param options.absentDeps the seams of the Region directory check
 * @param options.specLint the spec lint's settings at promotion
 * @returns the refusal, or `null` when the body is claimable
 */
export function promoteRefusalReason(body: string | null, issueNumber: number,
  { absentDeps = {}, specLint = {} }: { absentDeps?: Parameters<typeof absentRegionTopDirReason>[1]; specLint?: SpecLintAtPromotion; } = {}): string | null {
  const fields = templateFieldsReason(body ?? "", issueNumber);
  if (fields) return `row-file: REFUSING to promote -- ${fields}`;
  const filing = fileRefusalReason(body);
  if (!filing) return fileableBodyRefusal(body ?? "", issueNumber, { absentDeps, specLint });
  return `${filing}\n  Asked of #${issueNumber}'s EXISTING body at promotion time, in the filing rule's own `
    + "wording: a body that could not be FILED as it stands must not be made Ready either, because Ready "
    + "is where a claimant meets it. Nothing was changed.";
}

/**
 * The `--ready` filing refusal for a Region directory the repository lacks, which a backlog row promoted here never met. The lint runs last, so a row that fails the cheap rules is not also linted.
 * @param body the row's existing body
 * @param issueNumber the row's issue number
 * @param deps the seams of the Region directory check and the lint
 * @param deps.absentDeps the seams of the Region directory check
 * @param deps.specLint the spec lint's settings at promotion
 */
function fileableBodyRefusal(body: string, issueNumber: number,
  { absentDeps, specLint }: { absentDeps: Parameters<typeof absentRegionTopDirReason>[1]; specLint: SpecLintAtPromotion }): string | null {
  const absent = absentRegionTopDirReason(body, { ...absentDeps, act: "promote" });
  if (absent !== null) return `row-file: ${absent}\n  Asked of #${issueNumber}'s EXISTING body at promotion time. Nothing was changed.`;
  return specLintPromotionReason(body, issueNumber, specLint);
}

/**
 * The lint's verdict at promotion, `null` meaning proceed. Off, it is `null` without reading anything.
 * @param body the row's body
 * @param issueNumber the row's issue number
 * @param specLint the spec lint's settings at promotion
 * @param specLint.enabled whether the lint runs, the declaration's answer by default
 * @param specLint.deps the lint's machine questions, this machine's by default
 * @param specLint.record told each refusal's findings
 * @returns the refusal, or `null` to proceed
 */
function specLintPromotionReason(body: string, issueNumber: number, { enabled = readSpecLintFlag(), deps, record }: SpecLintAtPromotion): string | null {
  if (!enabled) return null;
  const lintDeps = deps ?? specLintDeps();
  const reason = specLintRefusalReason(body, issueNumber, { deps: lintDeps, requireBlock: requiresSpecBlock(body) });
  if (reason !== null) record?.(issueNumber, refusedFindings(body, lintDeps));
  return reason;
}

/** `rows.specLint` as the declaration under `settings` (the project's settings root) says it. A root with no declaration is a project that never declared it: OFF. */
export function readSpecLintFlag(settings: string = HOME_SETTINGS): boolean {
  const declarationPath = `${projectRootOrRefuse(settings, "the spec-lint flag (rows.specLint in .agent-org/project.json)")}/.agent-org/project.json`;
  try {
    return specLintFlagOf(readFileSync(declarationPath, "utf8"));
  } catch (cause) {
    void cause;
    return false;
  }
}

/**
 * Whether this is a build row, which is the caller's question: `specLintRefusalReason` takes it as `requireBlock`. A Region that names a source file, with a body that says `Tests-first:` or carries a spec marker, is a build row. A decomposition, investigation or fleet row names no source file or no marker, and is exempt by saying nothing.
 * @param body the row's body
 * @returns whether the lint requires a spec block
 */
function requiresSpecBlock(body: string): boolean {
  const names = regionPathTokens(body).map((token) => splitRegionEntry(token).path);
  const buildsSource = names.some((path) => SOURCE_FILE.test(path) && !TEST_FILE_NAME.test(path));
  return buildsSource && (testsFirstOf(body).marked || SPEC_MARKER.test(body));
}

/**
 * The lint's three questions from this machine, with one change from `machineDeps`: a file is looked for on `origin/main` of the repository's checkout, as `absentRegionTopDirReason` does, and not in its working tree, which lags `origin/main` on a host nobody pulls in. A refusal for a file that exists is the failure this lint cannot afford. A repository with no checkout on this disk has no root, so its prefix is `null` (could not tell), never a refusal.
 * `repoHasTopLevelDir` answers for any path, and `null` means git could not say.
 * @param roots the checkout on this disk of each repository prefix
 */
export function specLintDeps(roots: Record<string, string> = machineRoots()): LintDeps {
  return {
    ...machineDeps(roots),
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
 * The (field, rule) of each finding of a body the lint refused. A row refused for having no block has no finding of the lint's, and is `spec` / `no-block`.
 * @param body the row's body
 * @param deps the lint's machine questions
 * @returns the findings
 */
function refusedFindings(body: string, deps: LintDeps): { field: string; rule: string; }[] {
  const linted = lintRowBody(body, deps);
  return linted.status === "linted" ? linted.findings.map(({ field, rule }) => ({ field, rule })) : [{ field: "spec", rule: "no-block" }];
}
