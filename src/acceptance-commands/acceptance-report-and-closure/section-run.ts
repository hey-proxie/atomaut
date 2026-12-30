/**
 * Every command of one section run, and what the section as a whole is worth: nothing executed, or only hand-runs, is not a pass.
 */
import type { CommandRunner, SectionReport } from "../acceptance-report-and-closure.types.ts";
import { runOneCommand } from "./command-line-run.ts";
import type { HandRunReportOptions, SectionRunOptions } from "./section-run.types.ts";

/**
 * Runs every command in a `{ kind: "commands" }` section and reports each line, folding failures into `ok`.
 * It is split out of `acceptanceReport` to keep that function within the lint complexity budget.
 * A `History: full` with no historical fixture gets a warning, never a refusal, since the cost is only time: the one thing it must not become is a flag that turns a red check green.
 * A declared hand-run never silences a refusal beside it, or the declaration would become the line that turns a red check green.
 * A hand-run is the one positive claim here, so its `ok` stays true only when its run is pasted into the body: nothing else required the pasted run to exist.
 * A section that executed nothing is not a section that passed, and a refused line passes only beside a line that ran.
 * The check applies to Acceptance only: a Refutation may declare `pnpm run mutate`, which the classifier refuses by design, because its exit 0 means the guard bites.
 * @param commands the command lines of the section
 * @param run runs one command and returns its exit code
 * @param options the section's prefix and pass test, the job's capabilities, and the hand-run declarations
 * @param options.prefix which section the lines belong to
 * @param options.isPass whether an exit code counts as a pass
 * @param options.commandExists whether a token is an executable
 * @param options.capabilities the job's capabilities
 * @param options.handRun the body's `Hand-run:` declaration, or null
 * @param options.handRunEvidence the body's pasted hand-run output, or null
 */
export function runSectionCommands(commands: string[], run: CommandRunner, options: SectionRunOptions): SectionReport {
  const results = commands.map((command) => runOneCommand(command, run, options));
  const lines = results.map((result) => result.line);
  const ran = results.filter((result) => result.executed).length;
  const handRun = results.filter((result) => result.handRun).length;
  const ok = results.every((result) => result.ok);
  const isAllHandRun = options.prefix === "ACCEPTANCE" && commands.length > 0 && ran === 0 && handRun === commands.length;
  if (isAllHandRun) return allHandRunReport({ lines, ok }, options);
  if (ran === 0 && options.prefix === "ACCEPTANCE" && commands.length > 0) return { lines: [...lines, executedNothingLine(options.prefix)], ok: false };
  return { lines, ok };
}

function executedNothingLine(prefix: "ACCEPTANCE" | "REFUTATION"): string {
  return `${prefix}: EXECUTED NOTHING -- every command above was refused, so this job `
    + "verified nothing and must not report success. Declare at least one command this job can "
    + "actually run: it has no token, no fleet and no corpus, and it runs commands taken from a PR "
    + "body. A refusal beside a command that RAN is a partial answer; a refusal beside no command at "
    + "all is the absence of one.";
}

function allHandRunReport({ lines, ok }: SectionReport,
  { prefix, handRunEvidence }: HandRunReportOptions): SectionReport {
  const loud = [...lines, `${prefix}: NOTHING RAN HERE -- every command above is a declared hand-run, so `
    + "this job verified NOTHING and is not claiming otherwise. The verdict is the output pasted into "
    + "the PR body by whoever holds the credential, read by a human; this line is not a pass."];
  if (handRunEvidence) return { lines: loud, ok };
  return { lines: [...loud, missingHandRunOutputLine(prefix)], ok: false };
}

/**
 * The refusal for a hand-run with no pasted output. It says what it checked and what it did not, since a reader who takes only the first sentence must not think more was verified. It names the heading to add, since a refusal whose remedy must be inferred gets routed around, by deleting the `Hand-run:` line that made the row honest.
 * @param prefix the section the line belongs to
 */
function missingHandRunOutputLine(prefix: "ACCEPTANCE" | "REFUTATION"): string {
  return `${prefix}: NO HAND-RUN OUTPUT -- every command above is a declared hand-run and this body `
    + "pastes no output, so the only thing asserting the run happened is the line declaring that it "
    + "should. Add a `## Hand-run output` heading (or a `**Hand-run output:**` line) and paste under it "
    + "what you ran and what it printed.\n"
    + "  WHAT THIS CHECKED: that such a section exists and is not empty -- that a human wrote something "
    + "there. WHAT IT DID NOT CHECK: whether that text is this command's output. Nothing in this job "
    + "holds the credential, so nothing here can re-run the command and compare; a human reads it.";
}
