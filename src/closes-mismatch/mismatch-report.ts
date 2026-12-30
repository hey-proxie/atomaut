/**
 * What the body declared against what GitHub resolved, each difference named, with the line that causes an accidental closure.
 */

import { closesReferences } from "../acceptance-commands/acceptance-report-and-closure.ts";
import type { ClosesDeclaration } from "../acceptance-commands/command-classes-and-declarations.ts";
import type { AccidentalReasonInput, ClosingPhrase, DeclaredKey, MismatchReport, MismatchReportOptions, ReasonsOfMismatchInput, ResolvedIssue, RowKey } from "../closes-mismatch-check.types.ts";
import { REPO } from "../project/project-identity.ts";

/**
 * GitHub's closing keywords. They are used only to locate the phrase in a refusal message, never to decide the verdict: GitHub's own `closingIssuesReferences` answer decides, and it applies this matching and more.
 */
const CLOSING_KEYWORDS = "close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved";

/**
 * Pure. Compares what `declaration` DECLARED against what `resolved` GitHub actually RESOLVED, and
 * reports the difference named -- never just that one exists. `resolved: null` means the lookup itself
 * failed (this repo's own rule throughout `merge-guard/lookups.ts`: "could not ask" and "asked and got
 * nothing" are different states) and is reported as `ok: null`, distinct from a real, examined mismatch.
 *
 * `declaration.kind` of `"missing"`/`"malformed"` is treated as declaring NOTHING for this comparison --
 * see this file's own header for why those are `closesDeclarationReport`'s question, not this one's.
 *
 * #2995: A ROW IS A REPOSITORY AND A NUMBER: both sides are compared as `owner/repo#N`, a bare `#N` taking `prRepo` (the tracker's by default).
 * A bare `#N` in a PR of any other repository is refused even when GitHub resolved it: it names an issue of THAT repository, never the row.
 * @param declaration the Closes declaration the body wrote
 * @param resolved the issues GitHub resolved, or `null` when the lookup failed
 * @param options the pull request's body, and the repository a bare `#N` takes
 * @param options.body the pull request's body
 * @param options.prRepo the repository a bare `#N` takes
 */
export function closesMismatchReport(declaration: ClosesDeclaration, resolved: ResolvedIssue[] | null, options: MismatchReportOptions): MismatchReport {
  const { body, prRepo: prRepository = REPO } = options;
  if (resolved === null) return { ok: null, reason: "could not ask GitHub which issues this PR would close (the closingIssuesReferences lookup failed)" };
  const declared = declaredRefsOf(declaration, prRepository);
  const got = resolvedRefsOf(resolved, prRepository);
  const wrongRepository = prRepository === REPO ? [] : declared.filter((ref) => ref.bare);
  const accidentalClosures = got.filter((issue) => declared.every((ref) => !isSameRow(issue, ref)));
  const unresolvedDeclarations = declared.filter((ref) => got.every((issue) => !isSameRow(ref, issue)) && !wrongRepository.includes(ref));
  if (accidentalClosures.length === 0 && unresolvedDeclarations.length === 0 && wrongRepository.length === 0) return { ok: true };
  return { ok: false, reasons: reasonsOfMismatch({ accidentalClosures, unresolvedDeclarations, wrongRepository, declared, body, prRepo: prRepository }) };
}

function declaredRefsOf(declaration: ClosesDeclaration, prRepository: string): DeclaredKey[] {
  return declaration.kind === "closes" ? closesReferences(declaration).map((ref) => ({ repo: ref.repo ?? prRepository, number: ref.number, bare: ref.repo === null })) : [];
}

function resolvedRefsOf(resolved: ResolvedIssue[], prRepository: string): RowKey[] {
  return resolved.map((issue) => (typeof issue === "number" ? { repo: prRepository, number: issue } : { repo: issue.repo ?? prRepository, number: issue.number }));
}

function isSameRow(a: RowKey, b: RowKey): boolean {
  return a.repo === b.repo && a.number === b.number;
}

function reasonsOfMismatch({ accidentalClosures, unresolvedDeclarations, wrongRepository, declared, body, prRepo }: ReasonsOfMismatchInput): string[] {
  const declaredLabel = declared.length === 0 ? "none" : declared.map((ref) => namedRow(ref, prRepo)).join(", ");
  return [
    ...accidentalClosures.map((issue) => accidentalReason({ issue, declaredLabel, body, prRepo })),
    ...unresolvedDeclarations.map((ref) => unresolvedReason(ref, prRepo)),
    ...wrongRepository.map((ref) => wrongRepositoryReason(ref, prRepo)),
  ];
}

function namedRow(ref: RowKey, prRepository: string): string {
  return ref.repo === prRepository ? `#${ref.number}` : `${ref.repo}#${ref.number}`;
}

function accidentalReason({ issue, declaredLabel, body, prRepo }: AccidentalReasonInput): string {
  const phrase = findClosingPhrase(body, issue.number, issue.repo === prRepo ? null : issue.repo);
  return phrase
    ? `you declared ${declaredLabel}, but GitHub will close ${namedRow(issue, prRepo)} anyway -- the phrase "${phrase.text}" `
      + `on line ${phrase.line} is what does it`
    : `you declared ${declaredLabel}, but GitHub will close ${namedRow(issue, prRepo)} anyway, for a phrase this scan could `
      + "not locate in the body text (check for a cross-reference to a commit, or a different repo)";
}

function unresolvedReason(ref: DeclaredKey, prRepository: string): string {
  return `you declared ${namedRow(ref, prRepository)}, but GitHub will NOT close it -- the declaration did not produce a `
    + `real closing reference (confirm ${namedRow(ref, prRepository)} exists in ${ref.repo === prRepository ? "this repo" : ref.repo}, and that the line reads exactly `
    + `"Closes ${namedRow(ref, prRepository)}")`;
}

function wrongRepositoryReason(ref: DeclaredKey, prRepository: string): string {
  return `you wrote \`Closes #${ref.number}\`, which names issue ${ref.number} of ${prRepository}, not a row of ${REPO} -- write \`Closes ${REPO}#${ref.number}\``;
}

/**
 * Which line of `body` contains the phrase that makes GitHub close issue `number` -- so a refusal can
 * point an author at the line, not just the number. `null` when no line matches this scan's own (slightly
 * narrower, single-repo) view of GitHub's keyword grammar -- the closure can still be real; it may be a
 * cross-reference this scan does not model (a linked commit, a different repo). Named as such in the
 * caller's message rather than treated as "not found, so nothing to report".
 * @param body the pull request's body
 * @param number the issue number to find
 * @param repository (#2995) when set, looks for the FULL form (`owner/name#N`)
 */
export function findClosingPhrase(body: string, number: number, repository: string | null = null): ClosingPhrase | null {
  const pattern = new RegExp(String.raw`\b(?:${CLOSING_KEYWORDS})\s+${(repository ?? "").replaceAll('.', String.raw`\.`)}#${number}\b`, "i");
  const lines = (body ?? "").split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (pattern.test(line)) return { line: i + 1, text: line.trim() };
  }
  return null;
}
