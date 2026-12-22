/**
 * Split out of `src/closes-mismatch-check.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CLOSING_KEYWORDS, ClaimedBranchReport, ClaimedRow, ClaimedRows, ConsumerDeclarationReport, MismatchReport, claimedBranchVerdict, consumerDeclarationVerdict, findClosingPhrase, lookupConsumerFile, refusal, trackerReposFor. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { gh, lookup } from "./merge-guard/lookups.ts";
import { type RowComment } from "./claim-record.ts";
import { homeProjectDeclaration } from "./project-config.ts";
import { rows } from "./plugins/rows.ts";

// GitHub's own documented closing keywords -- close/closes/closed, fix/fixes/fixed, resolve/resolves/
// resolved -- immediately followed by `#<number>`. Used only to LOCATE the phrase in the body for a
// refusal message, never to decide the verdict: the verdict is GitHub's own `closingIssuesReferences`
// answer, which already applies this exact matching (and more GitHub does not document) authoritatively.
const CLOSING_KEYWORDS = "close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved";

export type MismatchReport = { ok: true } | { ok: false, reasons: string[] } | { ok: null, reason: string };

/**
 * An open claimed row as the lookup read it. `unreadable` is true when the row has more comments than the window read and the claim
 * record is not among them: the record may exist, so the row can be neither matched nor ruled out.
 */
export type ClaimedRow = { number: number, repo?: string, comments: RowComment[], unreadable: boolean };

/**
 * The open claimed rows of every tracker asked, and the trackers that could not be read at all. A bare array of rows is the one-tracker shorthand
 * `claimedBranchReport` takes (`repo` absent: the default tracker's).
 */
export type ClaimedRows = { rows: ClaimedRow[], unreadTrackers: string[] };

export type ClaimedBranchReport =
  | { ok: true, note: string | null }
  | { ok: false, reasons: string[] }
  | { ok: null, reason: string };

export type ConsumerDeclarationReport =
  | { ok: true, note: string | null }
  | { ok: false, reasons: string[] };

/**
 * THE ONE FILE READ THIS DIRECTION ADDS (agent-org#873, `ceo` ruling on agent-org#838): ONE file of the consumer's default branch, with no `ref` so GitHub answers from
 * the default branch, raw. It is the code host's `consumerFileTextOf` now (A11-160, step 9); it is not a fifth ticket operation (ADR 0046 decision 3). The parser's
 * closed character set for `repo` and `path` is what lets them into the address. `ref` (agent-org#839) names a commit; absent is the default branch. `null` on any
 * failure: "could not read" is never "read, and it held it".
 * @param repo @param {string} path @returns {string | null}
 */
export function lookupConsumerFile(repo: string, path: string, ref?: string): string | null {
  // agent-org#839: the detector reads a file AS A MERGE LEFT IT; a caller's `ref` is a validated commit oid
  return lookup(() => rows().consumerFileTextOf({ repo, path, ...(ref === undefined ? {} : { ref }), run: gh }));
}

/**
 * Pure. The trackers a pull request of `prRepo` can close a row of: the one its repository files into (the tracker of the same key, when the
 * project declares one) first, then EVERY declared tracker -- a layer repository's pull request closes a row of the primary tracker by the full
 * form of `Closes`, so the tracker its own key names is not the only place its branch can be claimed.
 * @param prRepo the string
 * @param [declaration]
 * @returns
 */
export function trackerReposFor(prRepo: string, declaration: Pick<ReturnType<typeof homeProjectDeclaration>, "tracker" | "code"> = homeProjectDeclaration()): string[] {
  const key = declaration.code.find((entry) => entry.repo === prRepo)?.key;
  const own = declaration.tracker.filter((tracker) => tracker.key === key);
  return [...new Set([...own, ...declaration.tracker].map((tracker) => tracker.repo))];
}

/**
 * Which line of `body` contains the phrase that makes GitHub close issue `number` -- so a refusal can
 * point an author at the line, not just the number. `null` when no line matches this scan's own (slightly
 * narrower, single-repo) view of GitHub's keyword grammar -- the closure can still be real; it may be a
 * cross-reference this scan does not model (a linked commit, a different repo). Named as such in the
 * caller's message rather than treated as "not found, so nothing to report".
 * @param body the string
 * @param number the number value
 * @param [repo] (#2995) set, looks for the FULL form (`owner/name#N`)
 * @returns
 */
export function findClosingPhrase(body: string, number: number, repo: string | null = null): { line: number; text: string; } | null {
  const pattern = new RegExp(`\\b(?:${CLOSING_KEYWORDS})\\s+${(repo ?? "").replace(/\./g, "\\.")}#${number}\\b`, "i");
  const lines = (body ?? "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (pattern.test(lines[i])) return { line: i + 1, text: lines[i].trim() };
  }
  return null;
}

/**
 * Pure. What a REFUSED report prints and exits with. The exit is the literal 1 for every refusal, and the words
 * are today's for every one of them (#2810). The repo-wide case is not refused any more (#2822) -- see
 * `repoWideWarning` -- so `refusal` is never asked about it and cannot turn a refusal into a pass.
 * @returns
 */
export function refusal(report: { ok: false; reasons: string[]; }): { exit: 1; lines: string[]; } {
  const head = "CLOSES MISMATCH: REFUSED -- what you declared and what GitHub will actually close disagree:";
  return { exit: 1, lines: [head, ...report.reasons.map((reason) => `  ${reason}`)] };
}

/**
 * Pure. What the third direction prints and exits with. Only a refusal exits 1: a skip prints its reason and exits 0 so the check's two other
 * directions still run after it; `null` when the declaration is not `none` and this direction has nothing to say.
 * @returns
 */
export function claimedBranchVerdict(report: ClaimedBranchReport): { exit: 0 | 1; lines: string[]; } | null {
  if (report.ok === null) return { exit: 0, lines: [`CLOSES MISMATCH: skipped the claimed-branch comparison -- ${report.reason}`] };
  if (report.ok) return report.note === null ? null : { exit: 0, lines: [`CLOSES MISMATCH: claimed branch ok -- ${report.note}`] };
  return { exit: 1, lines: ["CLOSES MISMATCH: REFUSED -- a claimed row's own pull request cannot keep the row open:", ...report.reasons.map((reason) => `  ${reason}`)] };
}

/**
 * Pure. What the fourth direction prints and exits with: a refusal exits 1 and names both ways out; `null` when nothing was declared.
 * @returns
 */
export function consumerDeclarationVerdict(report: ConsumerDeclarationReport): { exit: 0 | 1; lines: string[]; } | null {
  if (report.ok) return report.note === null ? null : { exit: 0, lines: [`CLOSES MISMATCH: consumer declaration ok -- ${report.note}`] };
  return { exit: 1, lines: [
    "CLOSES MISMATCH: REFUSED -- this PR says a consumer's declaration must carry a value and closes a row while it does not (class closed-on-merge-not-outcome):",
    ...report.reasons.map((reason) => `  ${reason}`),
    "  Either (a) write `Closes: none -- <reason>`: the directing row then stays open and the consumer's switch row closes it; or (b) land the consumer's declaration first.",
  ] };
}
