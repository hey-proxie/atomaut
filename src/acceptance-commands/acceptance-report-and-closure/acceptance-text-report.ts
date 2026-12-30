/**
 * The acceptance text once its source is known: the two refusals that come before anything runs, the run, and the note on a suite CI already runs.
 */
import type { CommandRunner, SectionReport } from "../acceptance-report-and-closure.types.ts";
import { primaryCheckoutCdReason, tsxAcceptanceReason } from "../suite-and-checkout-commands/checkout-tsx-and-token-refusals.ts";
import { extractAcceptanceSection } from "../suite-and-checkout-commands/pr-body-section-reading.ts";
import { acceptanceReport } from "./body-sections-report.ts";

export function acceptanceTextReport(named: string, text: string, run: CommandRunner): SectionReport {
  const primary = primaryCheckoutCdReason(text, "ACCEPTANCE");
  if (primary) return { ok: false, lines: [named, primary] };
  const tsx = tsxAcceptanceReason(text, "ACCEPTANCE");
  if (tsx) return { ok: false, lines: [named, tsx] };
  const report = acceptanceReport(text, run);
  const declared = extractAcceptanceSection(text);
  const notes = declared.kind === "commands" ? wholeSuiteNote(declared.commands) : [];
  return { ok: report.ok, lines: [named, ...report.lines, ...notes] };
}

/**
 * A NOTE, NEVER A REFUSAL, when a PR's Acceptance re-runs what `ts` is already running.
 *
 * `ci.yml`'s `ts` job runs every test the diff reaches, IN PARALLEL WITH THIS JOB, on the same tree. So a
 * suite-wide command here runs tests that are already running. Measured 2026-09-19 over four runs: `ts`
 * 154-176 s beside `acceptance` 186-193 s for one change -- roughly half the wall clock of landing
 * anything, and it was the chairman's own habit in every PR written that day.
 *
 * IT IS A NOTE AND NOT A REFUSAL ON PURPOSE. A suite-wide command is genuinely right for a runner
 * upgrade, a dependency bump, or a config change with no single owner, and nothing here can tell those
 * from a habit. Guessing at intent is the defect this file warns about elsewhere, so it states the cost
 * and leaves the judgment with the author -- the way `no-magic-numbers` is a warning in this repo rather
 * than an error.
 *
 * @param commands the Acceptance commands as declared
 * @returns zero or one note line
 */
export function wholeSuiteNote(commands: string[]): string[] {
  const offenders = commands.filter((command) => doesDuplicateTheTsJob(command));
  if (offenders.length === 0) return [];
  return [`NOTE: Acceptance re-runs a suite ci.yml's \`ts\` job is already running in parallel on this `
    + `same tree (${offenders.join("; ")}) -- about 190s paid twice. Name what proves THIS row instead, `
    + "unless the row's claim really is \"the whole suite still passes\" (a runner or dependency "
    + "change), in which case say so on the row."];
}

/**
 * Does this command re-run a suite that `ci.yml`'s `ts` job is already running?
 *
 * NOT `runsTheWholeSuite`, AND THE DIFFERENCE IS THE POINT -- the first version of this reused it and
 * silently missed the case it was written for. That predicate asks "what population does this command
 * execute", to decide which CAPABILITIES it needs, and its own comment explains why it deliberately
 * excludes `test:python`: a pytest tree is not the `.test.ts` glob its callers walk. This asks a
 * different question -- "is this work `ts` has already done" -- and `test:org` and `test:all` answer yes
 * to it while answering no to the other. Two questions, two predicates; widening the capability one to
 * serve this would break the gate it exists for.
 * @param command the Acceptance command line
 */
function doesDuplicateTheTsJob(command: string) {
  return /(?:^|&&|\|\||;)\s*p?npm\s+(?:run\s+)?(?:test|test:ts|test:org|test:all)(?![:\w-])/
    .test(command.trim());
}
