/**
 * The paths of the org's own machinery and the three lines a change to them must declare (flag, health signals, revert), checked before anything is sent (a11ign#5100).
 */
import type { DiffReading } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { STANDARD_MACHINERY_SIGNALS } from "../org-health/fleet-build-readings.ts";

/**
 * a11ign#5100: THE PATHS OF THE ORG'S OWN MACHINERY -- the gate, claims, the tick, arming, releases and identities. A change to one ships behind a flag the gate can turn off
 * (`org-health.ts`'s machinery canary), so the pull request must say which flag, what it could hurt and how to undo it. Tests, docs, acceptance records and changesets are not machinery:
 * they change no behaviour a tick can show. A change to the canary, this file, or the diff base it reads is the one most worth a flag.
 */
export const MACHINERY_PATHS: readonly RegExp[] = Object.freeze([
  /^src\/work-gate(\.ts|\/)/, /^src\/row-claim(\.ts|\/)/, /^src\/claim-[^/]+\.ts$/,
  /^src\/work-tick[^/]*\.ts$/, /^host\/work-tick\./,
  /^src\/pulls\/(arm-pr|auto-arm-sweep|pr-hold|merge-queue|merge-guard)(-program)?(\.ts$|\/)/, /^src\/pulls\/pr-state\/pr-(armed|hold)-state\.ts$/, /^src\/pr-hold\//, /^src\/commands\/pulls\//, /^src\/merge-guard\//, /^\.github\/workflows\/auto-arm\.yml$/,
  /^src\/release-[^/]+\.ts$/, /^src\/update-tool(-program)?(\.ts$|\/)/, /^\.github\/workflows\/release\.yml$/,
  /^src\/host\/host-config\.ts$/, /^src\/host-config\//, /^host\/gh$/,
  /^src\/org-health\/org-health\.ts$/, /^src\/(pulls\/pr-open|lib\/git\/diff-base)\.ts$/, /^src\/pulls\/pr-open\//,
]);

const MACHINERY_EXEMPT = /\.test\.[cm]?[jt]sx?$|\.md$|^docs\/|^\.acceptance\/|^\.changeset\//;

/**
 * @param files the changed paths of a diff
 * @returns the files of a diff that are machinery
 */
export const machineryFilesIn = (files: readonly string[]): string[] => files.filter((file) => !MACHINERY_EXEMPT.test(file) && MACHINERY_PATHS.some((path) => path.test(file)));

const MACHINERY_MAX_SIGNALS = 3;
const FLAG_LINE = /^[ \t]*Flag:[ \t]*(.*)$/m;
const SIGNALS_LINE = /^[ \t]*Health-signals:[ \t]*(.*)$/m;
const REVERT_LINE = /^[ \t]*Revert:[ \t]*(.*)$/m;
const NONE_WITH_REASON = /^none[ \t]*(?:—|--)[ \t]*\S.*$/;

/**
 * a11ign#5100: A PULL REQUEST THAT TOUCHES THE MACHINERY IS REFUSED WITHOUT ITS FLAG, SIGNALS AND REVERT, before anything is sent. `null` is "go on": no machinery in the diff, or a whole declaration.
 * AN UNREADABLE DIFF IS `null` TOO, and not a refusal: `checkBody`'s own read of it says `UNCHECKED` loudly, and a git hiccup is not the author's to fix (the rule `localDiffReading` documents).
 * @param diff the local diff reading, which is skipped when it is unreadable
 * @param body the pull request body
 */
export function machineryRefusal(diff: DiffReading, body: string): string | null {
  if (!diff.ok) return null;
  const touched = machineryFilesIn(diff.files);
  if (touched.length === 0) return null;
  const problems = machineryDeclarationProblems(body);
  if (problems.length === 0) return null;
  return `pr-open: REFUSED -- this change touches the org's machinery (${touched.slice(0, 3).join(", ")}${touched.length > 3 ? `, and ${touched.length - 3} more` : ""}), which ships behind a flag the gate `
    + "watches for an hour and turns off if a named signal degrades (a11ign#5100). Four of the chairman's 2026-10-11 regressions were fixes green in tests and broken live. Missing:\n"
    + `${problems.map((problem) => `  - ${problem}`).join("\n")}\n`
    + "Add them to the body as lines of their own:\n  Flag: <name>\n  Health-signals: claims-refused, wakes-held\n  Revert: <turn the flag off, or revert this PR>\nNothing was sent.";
}

/**
 * a11ign#5100: THE THREE LINES A MACHINERY CHANGE NAMES. `Flag: <name>` (the key it reads in `machinery-canary.json`; `Flag: none -- <reason>` for a change that cannot be gated, such as a fix whose OLD
 * behaviour is the defect, which a reviewer may argue with as with `Closes: none`), `Health-signals:` one to three of the gate's standard signals (the ones it records, so a promise it cannot watch is
 * refused), and `Revert:` how to undo it. PURE.
 * @param body the pull request body
 * @returns what is wrong, one string each; empty when the declaration is whole
 */
export function machineryDeclarationProblems(body: string): string[] {
  const problems: string[] = [];
  const flag = FLAG_LINE.exec(body)?.[1].trim() ?? "";
  if (flag === "") problems.push("`Flag: <name>` is missing (or `Flag: none -- <reason>`)");
  else if (/^none\b/i.test(flag) && !NONE_WITH_REASON.test(flag)) problems.push("`Flag: none` needs its reason: `Flag: none -- <reason>`");
  problems.push(...signalProblems(body));
  if ((REVERT_LINE.exec(body)?.[1].trim() ?? "").length < 3) problems.push("`Revert: <how it is undone>` is missing");
  return problems;
}

/**
 * What is wrong with the `Health-signals:` line: missing, more than the ceiling, or naming a signal the gate does not record.
 * @param body the pull request body
 */
function signalProblems(body: string): string[] {
  const problems: string[] = [];
  const named = (SIGNALS_LINE.exec(body)?.[1] ?? "").split(",").map((signal) => signal.trim()).filter(Boolean);
  if (named.length === 0) problems.push(`\`Health-signals: <one to ${MACHINERY_MAX_SIGNALS} of the standard signals>\` is missing`);
  if (named.length > MACHINERY_MAX_SIGNALS) problems.push(`\`Health-signals:\` names ${named.length}; name the ${MACHINERY_MAX_SIGNALS} it could hurt most`);
  const foreign = named.filter((signal) => !STANDARD_MACHINERY_SIGNALS.includes(signal));
  if (foreign.length > 0) problems.push(`\`Health-signals:\` names ${foreign.map((signal) => `\`${signal}\``).join(", ")}, which the gate does not record (${STANDARD_MACHINERY_SIGNALS.join(", ")})`);
  return problems;
}
